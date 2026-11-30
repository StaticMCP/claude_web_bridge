import { describe, it, expect, afterAll } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// NOTE: This e2e test spawns the bridge as a child process on purpose.
// tests/setup.ts replaces global.fetch with vi.fn(), and tests/bridge.test.ts
// mocks fs/express/sdk modules; importing src/bridge.ts in-process would be
// poisoned. We therefore exercise the real built-from-source CLI over HTTP,
// and use node:http (not fetch) for the client.

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BRIDGE_PATH = path.resolve(__dirname, '..', 'src', 'bridge.ts');
const FIXTURE_DIR = path.resolve(__dirname, 'fixtures', 'local-folder');
const DISCOVERY_FIXTURE_DIR = path.resolve(__dirname, 'fixtures', 'local-folder-discovery');

const FIXTURE_SERVER_NAME = 'fixture';
const FIXTURE_TOOLS: ToolExpectation[] = [
  { name: 'greet', propertyTypes: { name: 'string' }, required: ['name'] },
  { name: 'add' }
];
const FIXTURE_CALLS: CallExpectation[] = [
  { name: 'greet', arguments: { name: 'Alice' }, expectedText: 'Hello, Alice!' },
  { name: 'add', arguments: { a: 2, b: 3 }, expectedText: '5' }
];
const FIXTURE_SCENARIO: ScenarioOptions = {
  serverName: FIXTURE_SERVER_NAME,
  tools: FIXTURE_TOOLS,
  calls: FIXTURE_CALLS
};

const children: ChildProcess[] = [];
const servers: http.Server[] = [];

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

interface HttpResponse {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

function httpRequest(
  url: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {}
): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const req = http.request(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: `${parsed.pathname}${parsed.search}`,
        method: options.method || 'GET',
        headers: options.headers
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () =>
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8')
          })
        );
      }
    );
    req.on('error', reject);
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

async function waitForServer(port: number, timeoutMs = 10000, getDebug?: () => string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const res = await httpRequest(`http://127.0.0.1:${port}/`, { method: 'GET' });
      if (res.statusCode === 200) return;
      lastError = new Error(`status ${res.statusCode}`);
    } catch (err) {
      lastError = err;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const debug = getDebug ? getDebug() : '';
  throw new Error(`Server on port ${port} did not start within ${timeoutMs}ms: ${String(lastError)}\n${debug}`);
}

function parseMessage(body: string, contentType?: string | string[]): any {
  const trimmed = body.trim();
  if (trimmed.length === 0) return undefined;
  const ct = Array.isArray(contentType) ? contentType.join(',') : contentType || '';
  const isSse = ct.includes('text/event-stream') || trimmed.startsWith('event:') || trimmed.startsWith('data:');
  if (isSse) {
    // Group `data:` lines per event; events are separated by a blank line.
    // Multiple data lines within one event are joined with "\n".
    const events: string[][] = [];
    let currentDataLines: string[] = [];
    const flushEvent = () => {
      events.push(currentDataLines);
      currentDataLines = [];
    };
    for (const line of trimmed.split(/\r\n|\r|\n/)) {
      if (line.trim().length === 0) {
        flushEvent(); // blank line separates events
        continue;
      }
      if (line.startsWith('data:')) {
        currentDataLines.push(line.slice(5).replace(/^ /, ''));
      }
      // ignore `event:`, `id:`, `retry:` and comment lines
    }
    flushEvent();

    // Skip events whose data is empty or not JSON; return the last JSON-RPC
    // message that has an `id`.
    const messages: any[] = [];
    for (const dataLines of events) {
      if (dataLines.length === 0) continue;
      const data = dataLines.join('\n');
      if (data.trim().length === 0) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(data);
      } catch {
        continue; // not JSON -> skip
      }
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) && 'id' in parsed) {
        messages.push(parsed);
      }
    }
    return messages.length > 0 ? messages[messages.length - 1] : undefined;
  }
  return JSON.parse(trimmed);
}

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

async function mcpPost(url: string, body: unknown, sessionId?: string): Promise<HttpResponse> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream'
  };
  if (sessionId) headers['mcp-session-id'] = sessionId;
  return httpRequest(url, { method: 'POST', headers, body: JSON.stringify(body) });
}

async function spawnBridge(source: string | undefined, port: number): Promise<ChildProcess> {
  const args = ['--import', 'tsx', BRIDGE_PATH];
  if (source !== undefined) args.push(source);
  const child = spawn(process.execPath, args, {
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stderr = '';
  child.stderr?.on('data', (d) => {
    stderr += d.toString();
  });
  child.stdout?.on('data', () => {});
  children.push(child);
  await waitForServer(port, 10000, () => stderr);
  return child;
}

// Tiny static file server over a folder: GET + HEAD, 404 for missing files
// and directories.
function createStaticServer(rootDir: string): http.Server {
  const resolvedRoot = path.resolve(rootDir);
  return http.createServer((req, res) => {
    const method = req.method || 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      res.statusCode = 405;
      res.end();
      return;
    }
    let urlPath: string;
    try {
      urlPath = decodeURIComponent(new URL(req.url || '/', 'http://localhost').pathname);
    } catch {
      res.statusCode = 400;
      res.end();
      return;
    }
    const rel = urlPath.replace(/^[/\\]+/, '');
    const filePath = path.resolve(resolvedRoot, rel);
    if (filePath !== resolvedRoot && !filePath.startsWith(resolvedRoot + path.sep)) {
      res.statusCode = 404;
      res.end();
      return;
    }
    fs.stat(filePath, (err, stat) => {
      if (err || !stat.isFile()) {
        res.statusCode = 404;
        res.end();
        return;
      }
      const headers: Record<string, string> = {
        'content-length': String(stat.size),
        'content-type': filePath.endsWith('.json') ? 'application/json' : 'application/octet-stream'
      };
      res.writeHead(200, headers);
      if (method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(filePath).pipe(res);
    });
  });
}

async function startStaticServer(rootDir: string): Promise<{ server: http.Server; port: number; url: string }> {
  const server = createStaticServer(rootDir);
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return { server, port, url: `http://127.0.0.1:${port}` };
}

interface ToolExpectation {
  name: string;
  /** property name -> expected JSON Schema `type` on inputSchema.properties */
  propertyTypes?: Record<string, string>;
  /** expected `required` list (order-insensitive exact match) */
  required?: string[];
}

interface CallExpectation {
  name: string;
  arguments: Record<string, unknown>;
  expectedText: string;
}

interface ScenarioOptions {
  serverName: string;
  tools: ToolExpectation[];
  calls: CallExpectation[];
}

async function runMcpScenario(mcpUrl: string, options: ScenarioOptions): Promise<void> {
  // initialize
  const initRes = await mcpPost(mcpUrl, {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'e2e-client', version: '1.0.0' }
    }
  });
  expect(initRes.statusCode).toBe(200);
  const initMsg = parseMessage(initRes.body, initRes.headers['content-type']);
  expect(initMsg.result.serverInfo.name).toBe(options.serverName);
  const sessionId = headerValue(initRes.headers['mcp-session-id']);
  expect(sessionId).toBeTruthy();

  // notifications/initialized
  const notifRes = await mcpPost(mcpUrl, { jsonrpc: '2.0', method: 'notifications/initialized' }, sessionId);
  expect(notifRes.statusCode).toBeGreaterThanOrEqual(200);
  expect(notifRes.statusCode).toBeLessThan(300);

  // tools/list
  const listRes = await mcpPost(mcpUrl, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, sessionId);
  expect(listRes.statusCode).toBe(200);
  const listMsg = parseMessage(listRes.body, listRes.headers['content-type']);
  const tools: any[] = listMsg.result.tools;
  for (const expected of options.tools) {
    const tool = tools.find((t) => t.name === expected.name);
    expect(tool, `tool ${expected.name}`).toBeDefined();
    expect(tool.inputSchema.type).toBe('object');
    for (const [prop, type] of Object.entries(expected.propertyTypes ?? {})) {
      expect(tool.inputSchema.properties[prop].type).toBe(type);
    }
    if (expected.required !== undefined) {
      expect([...(tool.inputSchema.required ?? [])].sort()).toEqual([...expected.required].sort());
    }
  }

  // tools/call
  let id = 3;
  for (const call of options.calls) {
    const callRes = await mcpPost(
      mcpUrl,
      { jsonrpc: '2.0', id: id++, method: 'tools/call', params: { name: call.name, arguments: call.arguments } },
      sessionId
    );
    expect(callRes.statusCode).toBe(200);
    const callMsg = parseMessage(callRes.body, callRes.headers['content-type']);
    expect(callMsg.result.content[0].text).toBe(call.expectedText);
  }
}

describe(
  'StaticMCP bridge end-to-end (spawned child process, node:http client)',
  () => {
    it('local-folder mode serves mcp.json tools and static responses', async () => {
      const port = await getFreePort();
      await spawnBridge(FIXTURE_DIR, port);
      await runMcpScenario(`http://127.0.0.1:${port}/mcp`, FIXTURE_SCENARIO);
    });

    it('remote-URL mode serves tools from a remote static folder', async () => {
      const { url } = await startStaticServer(FIXTURE_DIR);
      const port = await getFreePort();
      await spawnBridge(url, port);
      await runMcpScenario(`http://127.0.0.1:${port}/mcp`, FIXTURE_SCENARIO);
    });

    it('hosted mode (?url=) serves tools from a remote static folder', async () => {
      const { url } = await startStaticServer(FIXTURE_DIR);
      const port = await getFreePort();
      await spawnBridge(undefined, port);
      await runMcpScenario(`http://127.0.0.1:${port}/mcp?url=${encodeURIComponent(url)}`, FIXTURE_SCENARIO);
    });

    it('directory-discovery mode serves tools discovered from _schema.json (root or inputSchema)', async () => {
      const port = await getFreePort();
      await spawnBridge(DISCOVERY_FIXTURE_DIR, port);
      await runMcpScenario(`http://127.0.0.1:${port}/mcp`, {
        serverName: 'discovery-fixture',
        tools: [
          { name: 'greet', propertyTypes: { name: 'string' }, required: ['name'] },
          { name: 'echo', required: ['word'] }
        ],
        calls: [
          { name: 'greet', arguments: { name: 'Alice' }, expectedText: 'Hello, Alice!' },
          { name: 'echo', arguments: { word: 'hi' }, expectedText: 'hi' }
        ]
      });
    });
  },
  30000
);

/**
 * SIGKILL a child and wait for its 'exit' event, with a 2s cap so a stuck
 * child can't hang teardown.
 */
function killAndWait(child: ChildProcess, timeoutMs = 2000): Promise<void> {
  return new Promise<void>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve();
      return;
    }
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve();
    };
    child.once('exit', finish);
    // Re-check in case the child exited between the first check and listening.
    if (child.exitCode !== null || child.signalCode !== null) {
      child.off('exit', finish);
      finish();
      return;
    }
    timer = setTimeout(finish, timeoutMs);
    timer.unref();
    try {
      child.kill('SIGKILL');
    } catch {
      finish();
    }
  });
}

afterAll(async () => {
  // Kill every spawned child and wait for 'exit' (2s cap) BEFORE closing servers.
  await Promise.all(children.map((child) => killAndWait(child, 2000)));
  children.length = 0;
  await Promise.all(
    servers.map(
      (server) =>
        new Promise<void>((resolve) => {
          try {
            server.close(() => resolve());
          } catch {
            resolve();
          }
        })
    )
  );
  servers.length = 0;
});
