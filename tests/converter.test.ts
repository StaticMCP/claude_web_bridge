import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { SchemaConverter } from '../src/converter';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

describe('SchemaConverter', () => {
  describe('jsonSchemaToMcpInputSchema', () => {
    it('should return empty object for schema with no properties', () => {
      const schema = { type: 'object' };
      const result = SchemaConverter.jsonSchemaToMcpInputSchema(schema);
      expect(result).toEqual({});
    });

    it('should convert string property correctly', () => {
      const schema = {
        type: 'object',
        properties: {
          name: {
            type: 'string',
            description: 'User name'
          }
        },
        required: ['name']
      };

      const result = SchemaConverter.jsonSchemaToMcpInputSchema(schema);
      expect(result).toHaveProperty('name');
      expect(result.name).toBeInstanceOf(z.ZodString);
      expect(result.name.description).toBe('User name');
      expect(result.name.safeParse(undefined).success).toBe(false);
      expect(result.name.safeParse('Ada').success).toBe(true);
      expect(result.name.isOptional()).toBe(false);
    });

    it('should convert number property correctly', () => {
      const schema = {
        type: 'object',
        properties: {
          age: {
            type: 'number',
            description: 'User age'
          }
        }
      };

      const result = SchemaConverter.jsonSchemaToMcpInputSchema(schema);
      expect(result).toHaveProperty('age');
      expect(result.age).toBeInstanceOf(z.ZodOptional);
      expect(result.age.unwrap()).toBeInstanceOf(z.ZodNumber);
      expect(result.age.unwrap().description).toBe('User age');
      expect(result.age.safeParse(undefined).success).toBe(true);
      expect(result.age.safeParse(1.5).success).toBe(true);
      expect(result.age.safeParse('30').success).toBe(false);
      expect(result.age.isOptional()).toBe(true);
    });

    it('should convert integer property correctly', () => {
      const schema = {
        type: 'object',
        properties: {
          count: {
            type: 'integer',
            description: 'Item count'
          }
        },
        required: ['count']
      };

      const result = SchemaConverter.jsonSchemaToMcpInputSchema(schema);
      expect(result).toHaveProperty('count');
      expect(result.count).toBeInstanceOf(z.ZodNumber);
      expect(result.count.description).toBe('Item count');
      expect(result.count.safeParse(1.5).success).toBe(false);
      expect(result.count.safeParse(2).success).toBe(true);
      expect(result.count.safeParse(undefined).success).toBe(false);
      expect(result.count.isOptional()).toBe(false);
    });

    it('should convert boolean property correctly', () => {
      const schema = {
        type: 'object',
        properties: {
          active: {
            type: 'boolean',
            description: 'Is active'
          }
        }
      };

      const result = SchemaConverter.jsonSchemaToMcpInputSchema(schema);
      expect(result).toHaveProperty('active');
      expect(result.active).toBeInstanceOf(z.ZodOptional);
      expect(result.active.unwrap()).toBeInstanceOf(z.ZodBoolean);
      expect(result.active.unwrap().description).toBe('Is active');
      expect(result.active.safeParse(undefined).success).toBe(true);
      expect(result.active.safeParse(true).success).toBe(true);
      expect(result.active.safeParse('yes').success).toBe(false);
      expect(result.active.isOptional()).toBe(true);
    });

    it('should handle unknown types as any', () => {
      const schema = {
        type: 'object',
        properties: {
          data: {
            type: 'unknown-type',
            description: 'Some data'
          }
        }
      };

      const result = SchemaConverter.jsonSchemaToMcpInputSchema(schema);
      expect(result).toHaveProperty('data');
      expect(result.data).toBeInstanceOf(z.ZodOptional);
      expect(result.data.unwrap()).toBeInstanceOf(z.ZodAny);
      expect(result.data.unwrap().description).toBe('Some data');
      expect(result.data.safeParse(undefined).success).toBe(true);
      expect(result.data.safeParse({ anything: true }).success).toBe(true);
    });

    it('should handle mixed required and optional properties', () => {
      const schema = {
        type: 'object',
        properties: {
          required_field: {
            type: 'string',
            description: 'Required field'
          },
          optional_field: {
            type: 'string',
            description: 'Optional field'
          }
        },
        required: ['required_field']
      };

      const result = SchemaConverter.jsonSchemaToMcpInputSchema(schema);
      expect(result.required_field).toBeInstanceOf(z.ZodString);
      expect(result.required_field.description).toBe('Required field');
      expect(result.required_field.safeParse(undefined).success).toBe(false);
      expect(result.required_field.isOptional()).toBe(false);
      expect(result.optional_field).toBeInstanceOf(z.ZodOptional);
      expect(result.optional_field.unwrap()).toBeInstanceOf(z.ZodString);
      expect(result.optional_field.unwrap().description).toBe('Optional field');
      expect(result.optional_field.safeParse(undefined).success).toBe(true);
      expect(result.optional_field.isOptional()).toBe(true);
    });

    it('should not skip invalid or type-less property schemas', () => {
      const schema = {
        type: 'object',
        properties: {
          valid: {
            type: 'string',
            description: 'Valid field'
          },
          invalid: 'not an object',
          missing_type: {
            description: 'No type field'
          }
        },
        required: ['valid']
      };

      const result = SchemaConverter.jsonSchemaToMcpInputSchema(schema);
      expect(result).toHaveProperty('valid');
      // Properties without a usable `type` become z.any(), not skipped.
      expect(result).toHaveProperty('invalid');
      expect(result.invalid).toBeInstanceOf(z.ZodOptional);
      expect(result.invalid.unwrap()).toBeInstanceOf(z.ZodAny);
      expect(result).toHaveProperty('missing_type');
      expect(result.missing_type).toBeInstanceOf(z.ZodOptional);
      expect(result.missing_type.unwrap()).toBeInstanceOf(z.ZodAny);
      expect(result.missing_type.unwrap().description).toBe('No type field');
    });

    it('should convert array property recursively using items', () => {
      const schema = {
        type: 'object',
        properties: {
          tags: { type: 'array', items: { type: 'string' } },
          matrix: { type: 'array', items: { type: 'array', items: { type: 'number' } } },
          anything: { type: 'array' }
        },
        required: ['tags', 'matrix', 'anything']
      };

      const result = SchemaConverter.jsonSchemaToMcpInputSchema(schema);
      const obj = z.object(result);

      expect(obj.safeParse({ tags: ['a', 'b'], matrix: [[1, 2]], anything: [1, 'x', null] }).success).toBe(true);
      expect(obj.safeParse({ tags: ['a', 1], matrix: [], anything: [] }).success).toBe(false);
      expect(obj.safeParse({ tags: [], matrix: [[1, 'x']], anything: [] }).success).toBe(false);

      // no `items` -> z.array(z.any())
      expect(obj.safeParse({ tags: [], matrix: [], anything: [{ anything: true }, 42, null, 'x'] }).success).toBe(true);
    });

    it('should convert nested object property recursively', () => {
      const schema = {
        type: 'object',
        properties: {
          user: {
            type: 'object',
            description: 'Nested user',
            properties: {
              name: { type: 'string' },
              age: { type: 'integer' },
              address: {
                type: 'object',
                properties: { city: { type: 'string' } },
                required: ['city']
              }
            },
            required: ['name', 'address']
          }
        },
        required: ['user']
      };

      const result = SchemaConverter.jsonSchemaToMcpInputSchema(schema);
      const obj = z.object(result);

      expect(obj.safeParse({ user: { name: 'Ada', address: { city: 'London' } } }).success).toBe(true);
      expect(obj.safeParse({ user: { name: 'Ada', age: 36, address: { city: 'London' } } }).success).toBe(true);
      // nested required: `name` and `address` required; nested `city` required
      expect(obj.safeParse({ user: { address: { city: 'London' } } }).success).toBe(false);
      expect(obj.safeParse({ user: { name: 'Ada' } }).success).toBe(false);
      expect(obj.safeParse({ user: { name: 'Ada', address: {} } }).success).toBe(false);
      // nested optional: `age` optional
      expect(obj.safeParse({ user: { name: 'Ada', address: { city: 'X' } } }).success).toBe(true);
      // nested integer enforcement
      expect(obj.safeParse({ user: { name: 'Ada', age: 1.5, address: { city: 'X' } } }).success).toBe(false);
      expect(result.user.description).toBe('Nested user');
    });

    it('should convert enum of all strings to z.enum', () => {
      const schema = {
        type: 'object',
        properties: {
          color: { enum: ['red', 'green', 'blue'] }
        },
        required: ['color']
      };

      const result = SchemaConverter.jsonSchemaToMcpInputSchema(schema);
      expect(result.color).toBeInstanceOf(z.ZodEnum);
      const obj = z.object(result);
      expect(obj.safeParse({ color: 'red' }).success).toBe(true);
      expect(obj.safeParse({ color: 'yellow' }).success).toBe(false);
      // property with only `enum` (no `type`) still appears
      expect(obj.safeParse({ color: 'green' }).success).toBe(true);
    });

    it('should convert mixed enum to union of z.literal values', () => {
      const schema = {
        type: 'object',
        properties: {
          mixed: { enum: ['a', 1, true, null, 'b'] }
        },
        required: ['mixed']
      };

      const result = SchemaConverter.jsonSchemaToMcpInputSchema(schema);
      expect(result.mixed).toBeInstanceOf(z.ZodUnion);
      const obj = z.object(result);
      expect(obj.safeParse({ mixed: 'a' }).success).toBe(true);
      expect(obj.safeParse({ mixed: 1 }).success).toBe(true);
      expect(obj.safeParse({ mixed: true }).success).toBe(true);
      expect(obj.safeParse({ mixed: null }).success).toBe(true);
      expect(obj.safeParse({ mixed: 'b' }).success).toBe(true);
      expect(obj.safeParse({ mixed: 'c' }).success).toBe(false);
      expect(obj.safeParse({ mixed: 2 }).success).toBe(false);
    });

    it('should convert single-value enum to z.literal', () => {
      const schema = {
        type: 'object',
        properties: {
          kind: { enum: ['only'] },
          num: { enum: [42] }
        },
        required: ['kind', 'num']
      };

      const result = SchemaConverter.jsonSchemaToMcpInputSchema(schema);
      expect(result.kind).toBeInstanceOf(z.ZodLiteral);
      expect(result.num).toBeInstanceOf(z.ZodLiteral);
      const obj = z.object(result);
      expect(obj.safeParse({ kind: 'only', num: 42 }).success).toBe(true);
      expect(obj.safeParse({ kind: 'other', num: 42 }).success).toBe(false);
      expect(obj.safeParse({ kind: 'only', num: 43 }).success).toBe(false);
    });

    it('should convert integer property to z.number().int()', () => {
      const schema = {
        type: 'object',
        properties: {
          count: { type: 'integer' }
        },
        required: ['count']
      };

      const result = SchemaConverter.jsonSchemaToMcpInputSchema(schema);
      expect(result.count).toBeInstanceOf(z.ZodNumber);
      const obj = z.object(result);
      expect(obj.safeParse({ count: 2 }).success).toBe(true);
      expect(obj.safeParse({ count: 1.5 }).success).toBe(false);
      expect(obj.safeParse({ count: '2' }).success).toBe(false);
    });

    it('should support type given as an array, with null -> z.null()', () => {
      const schema = {
        type: 'object',
        properties: {
          maybeName: { type: ['string', 'null'] },
          stringOrNumber: { type: ['string', 'number'] },
          multi: { type: ['string', 'integer', 'null'] },
          single: { type: ['boolean'] }
        },
        required: ['maybeName', 'stringOrNumber', 'multi', 'single']
      };

      const result = SchemaConverter.jsonSchemaToMcpInputSchema(schema);
      const obj = z.object(result);

      expect(obj.safeParse({ maybeName: 'Ada', stringOrNumber: 'x', multi: 1, single: true }).success).toBe(true);
      expect(obj.safeParse({ maybeName: null, stringOrNumber: 'x', multi: null, single: false }).success).toBe(true);
      expect(obj.safeParse({ maybeName: null, stringOrNumber: 5, multi: 'x', single: true }).success).toBe(true);
      expect(obj.safeParse({ maybeName: 5, stringOrNumber: 'x', multi: 1, single: true }).success).toBe(false);
      expect(obj.safeParse({ maybeName: null, stringOrNumber: true, multi: 1, single: true }).success).toBe(false);
      // 'integer' inside a type array still enforces int
      expect(obj.safeParse({ maybeName: null, stringOrNumber: 1, multi: 1.5, single: true }).success).toBe(false);
      // single-element type array
      expect(obj.safeParse({ maybeName: null, stringOrNumber: 1, multi: 1, single: 'x' }).success).toBe(false);
    });

    it('should support standalone null type', () => {
      const schema = {
        type: 'object',
        properties: { nothing: { type: 'null' } },
        required: ['nothing']
      };
      const result = SchemaConverter.jsonSchemaToMcpInputSchema(schema);
      const obj = z.object(result);
      expect(obj.safeParse({ nothing: null }).success).toBe(true);
      expect(obj.safeParse({ nothing: 'x' }).success).toBe(false);
    });

    it('should support nullable', () => {
      const schema = {
        type: 'object',
        properties: {
          name: { type: 'string', nullable: true },
          flag: { type: 'boolean', nullable: true }
        },
        required: ['name', 'flag']
      };

      const result = SchemaConverter.jsonSchemaToMcpInputSchema(schema);
      const obj = z.object(result);
      expect(obj.safeParse({ name: 'Ada', flag: true }).success).toBe(true);
      expect(obj.safeParse({ name: null, flag: null }).success).toBe(true);
      expect(obj.safeParse({ name: 1, flag: null }).success).toBe(false);
    });

    it('should keep descriptions via .describe() with property-name fallback', () => {
      const schema = {
        type: 'object',
        properties: {
          withDesc: { type: 'string', description: 'A described field' },
          noDesc: { type: 'string' },
          noTypeDesc: { description: 'Only a description' },
          onlyEnum: { enum: ['a', 'b'] },
          noDescAtAll: { type: 'number' }
        },
        required: ['withDesc', 'noDesc', 'noTypeDesc', 'onlyEnum', 'noDescAtAll']
      };

      const result = SchemaConverter.jsonSchemaToMcpInputSchema(schema);
      expect(result.withDesc.description).toBe('A described field');
      // fallback: property name when no description
      expect(result.noDesc.description).toBe('noDesc');
      expect(result.noTypeDesc.description).toBe('Only a description');
      expect(result.onlyEnum.description).toBe('onlyEnum');
      expect(result.noDescAtAll.description).toBe('noDescAtAll');
    });

    it('should apply required vs optional (check with z.object(shape).safeParse)', () => {
      const schema = {
        type: 'object',
        properties: {
          req: { type: 'string' },
          opt: { type: 'string' }
        },
        required: ['req']
      };

      const result = SchemaConverter.jsonSchemaToMcpInputSchema(schema);
      expect(result.req.isOptional()).toBe(false);
      expect(result.opt.isOptional()).toBe(true);

      const obj = z.object(result);
      expect(obj.safeParse({ req: 'x' }).success).toBe(true); // optional omitted
      expect(obj.safeParse({ req: 'x', opt: 'y' }).success).toBe(true);
      expect(obj.safeParse({}).success).toBe(false); // required missing
      expect(obj.safeParse({ req: 'x', opt: undefined }).success).toBe(true);
    });

    it('should include properties without type as z.any() and not skip them', () => {
      const schema = {
        type: 'object',
        properties: {
          mystery: {},
          describedOnly: { description: 'No type here' },
          enumOnly: { enum: ['x', 1] },
          typed: { type: 'string' }
        }
      };

      const result = SchemaConverter.jsonSchemaToMcpInputSchema(schema);
      expect(Object.keys(result).sort()).toEqual(['describedOnly', 'enumOnly', 'mystery', 'typed']);

      const obj = z.object(result);
      // z.any() properties accept anything
      expect(obj.safeParse({ mystery: 42, describedOnly: 'x', enumOnly: 'x', typed: 'ok' }).success).toBe(true);
      expect(obj.safeParse({ mystery: { a: 1 }, describedOnly: null, enumOnly: 1, typed: 'ok' }).success).toBe(true);
      // enum-only property still validated against its enum
      expect(obj.safeParse({ enumOnly: 'nope', typed: 'ok' }).success).toBe(false);
      // unknown type
      const unknown = SchemaConverter.jsonSchemaToMcpInputSchema({
        type: 'object',
        properties: { weird: { type: 'unknown-type' } }
      });
      expect(z.object(unknown).safeParse({ weird: { anything: true } }).success).toBe(true);
    });

    it('should accept null, undefined, and non-object input safely and return {}', () => {
      expect(SchemaConverter.jsonSchemaToMcpInputSchema(null)).toEqual({});
      expect(SchemaConverter.jsonSchemaToMcpInputSchema(undefined)).toEqual({});
      expect(SchemaConverter.jsonSchemaToMcpInputSchema(null as any)).toEqual({});
      expect(SchemaConverter.jsonSchemaToMcpInputSchema('string' as any)).toEqual({});
      expect(SchemaConverter.jsonSchemaToMcpInputSchema(42 as any)).toEqual({});
      expect(SchemaConverter.jsonSchemaToMcpInputSchema(true as any)).toEqual({});
      expect(SchemaConverter.jsonSchemaToMcpInputSchema([] as any)).toEqual({});
      expect(SchemaConverter.jsonSchemaToMcpInputSchema('not json' as any)).toEqual({});
    });

    it('should return {} when there are no properties', () => {
      expect(SchemaConverter.jsonSchemaToMcpInputSchema({ type: 'object' })).toEqual({});
      expect(SchemaConverter.jsonSchemaToMcpInputSchema({ type: 'object', properties: {} })).toEqual({});
      expect(SchemaConverter.jsonSchemaToMcpInputSchema({})).toEqual({});
      expect(SchemaConverter.jsonSchemaToMcpInputSchema({ type: 'string' })).toEqual({});
      expect(SchemaConverter.jsonSchemaToMcpInputSchema({ type: 'object', properties: null } as any)).toEqual({});
    });

    it('should return z.any() when any enum value is not a primitive (object enum)', () => {
      const schemas = [
        { enum: [{ a: 1 }, { b: 2 }] },
        { enum: [{ a: 1 }] },
        { enum: ['a', { b: 1 }] },
        { enum: [1, 'two', null, { three: 3 }] },
        { enum: [[1, 2]] },
        { enum: [['nested']] },
        { enum: [{}, null] },
        { type: 'string', enum: [{ a: 1 }, { b: 2 }] }
      ];

      for (const propSchema of schemas) {
        const result = SchemaConverter.jsonSchemaToMcpInputSchema({
          type: 'object',
          properties: { pick: propSchema },
          required: ['pick']
        });
        expect(result.pick, JSON.stringify(propSchema)).toBeInstanceOf(z.ZodAny);
        // z.any() accepts anything, including objects (no reference-equality literal).
        expect(z.object(result).safeParse({ pick: { a: 1 } }).success).toBe(true);
        expect(z.object(result).safeParse({ pick: 'anything' }).success).toBe(true);
      }
    });

    it('should still convert enums whose values are all primitives', () => {
      const result = SchemaConverter.jsonSchemaToMcpInputSchema({
        type: 'object',
        properties: {
          str: { enum: ['a', 'b'] },
          mixed: { enum: ['a', 1, true, null] },
          nul: { enum: [null] }
        },
        required: ['str', 'mixed', 'nul']
      });
      expect(result.str).toBeInstanceOf(z.ZodEnum);
      expect(result.mixed).toBeInstanceOf(z.ZodUnion);
      expect(result.nul).toBeInstanceOf(z.ZodLiteral);
      expect(z.object(result).safeParse({ str: 'a', mixed: null, nul: null }).success).toBe(true);
    });

    it('should convert a primitive const to z.literal', () => {
      const cases: Array<[unknown, unknown]> = [
        ['fixed', 'fixed'],
        [42, 42],
        [0, 0],
        [-1.5, -1.5],
        [true, true],
        [false, false],
        [null, null]
      ];

      for (const [constValue, valid] of cases) {
        const result = SchemaConverter.jsonSchemaToMcpInputSchema({
          type: 'object',
          properties: { pinned: { const: constValue } },
          required: ['pinned']
        });
        expect(result.pinned, `const: ${JSON.stringify(constValue)}`).toBeInstanceOf(z.ZodLiteral);
        const obj = z.object(result);
        expect(obj.safeParse({ pinned: valid }).success).toBe(true);
        expect(obj.safeParse({ pinned: '__other__' }).success).toBe(false);
      }

      // exact matching for literal values
      const result = SchemaConverter.jsonSchemaToMcpInputSchema({
        type: 'object',
        properties: { kind: { const: 'only' }, num: { const: 42 }, flag: { const: true }, nil: { const: null } },
        required: ['kind', 'num', 'flag', 'nil']
      });
      const obj = z.object(result);
      expect(obj.safeParse({ kind: 'only', num: 42, flag: true, nil: null }).success).toBe(true);
      expect(obj.safeParse({ kind: 'other', num: 42, flag: true, nil: null }).success).toBe(false);
      expect(obj.safeParse({ kind: 'only', num: 43, flag: true, nil: null }).success).toBe(false);
      expect(obj.safeParse({ kind: 'only', num: 42, flag: false, nil: null }).success).toBe(false);
      expect(obj.safeParse({ kind: 'only', num: 42, flag: true, nil: 'x' }).success).toBe(false);
    });

    it('should convert a non-primitive const to z.any()', () => {
      for (const constValue of [{ a: 1 }, [1, 2], { nested: { x: true } }, ['a'], {}]) {
        const result = SchemaConverter.jsonSchemaToMcpInputSchema({
          type: 'object',
          properties: { payload: { const: constValue } },
          required: ['payload']
        });
        expect(result.payload, `const: ${JSON.stringify(constValue)}`).toBeInstanceOf(z.ZodAny);
        const obj = z.object(result);
        expect(obj.safeParse({ payload: constValue }).success).toBe(true);
        expect(obj.safeParse({ payload: { completely: 'different' } }).success).toBe(true);
      }
    });

    it('should check enum/const before anyOf/oneOf, and those before type', () => {
      // enum first
      const enumFirst = SchemaConverter.jsonSchemaToMcpInputSchema({
        type: 'object',
        properties: { p: { enum: ['a'], anyOf: [{ type: 'integer' }], type: 'integer' } },
        required: ['p']
      });
      expect(enumFirst.p.safeParse('a').success).toBe(true);
      expect(enumFirst.p.safeParse(1).success).toBe(false);

      // const first
      const constFirst = SchemaConverter.jsonSchemaToMcpInputSchema({
        type: 'object',
        properties: { p: { const: 'a', anyOf: [{ type: 'integer' }], type: 'integer' } },
        required: ['p']
      });
      expect(constFirst.p.safeParse('a').success).toBe(true);
      expect(constFirst.p.safeParse(1).success).toBe(false);

      // anyOf before type
      const anyOfFirst = SchemaConverter.jsonSchemaToMcpInputSchema({
        type: 'object',
        properties: { p: { anyOf: [{ type: 'integer' }], type: 'string' } },
        required: ['p']
      });
      expect(anyOfFirst.p.safeParse(1).success).toBe(true);
      expect(anyOfFirst.p.safeParse('x').success).toBe(false);
    });

    it('should convert anyOf to z.union of recursively converted sub-schemas', () => {
      const result = SchemaConverter.jsonSchemaToMcpInputSchema({
        type: 'object',
        properties: {
          value: {
            anyOf: [
              { type: 'string' },
              { type: 'integer' },
              { type: 'array', items: { type: 'string' } },
              { type: 'object', properties: { k: { type: 'boolean' } }, required: ['k'] },
              { type: 'string', enum: ['x', 'y'] }
            ]
          }
        },
        required: ['value']
      });

      expect(result.value).toBeInstanceOf(z.ZodUnion);
      const obj = z.object(result);
      expect(obj.safeParse({ value: 'hello' }).success).toBe(true);
      expect(obj.safeParse({ value: 'x' }).success).toBe(true);
      expect(obj.safeParse({ value: 3 }).success).toBe(true);
      expect(obj.safeParse({ value: 3.5 }).success).toBe(false); // integer member
      expect(obj.safeParse({ value: ['a', 'b'] }).success).toBe(true);
      expect(obj.safeParse({ value: ['a', 1] }).success).toBe(false);
      expect(obj.safeParse({ value: { k: true } }).success).toBe(true);
      expect(obj.safeParse({ value: { k: 'no' } }).success).toBe(false);
      expect(obj.safeParse({ value: true }).success).toBe(false);
      expect(obj.safeParse({ value: null }).success).toBe(false);
    });

    it('should map a single-member anyOf to that member and empty anyOf to z.any()', () => {
      const single = SchemaConverter.jsonSchemaToMcpInputSchema({
        type: 'object',
        properties: { p: { anyOf: [{ type: 'boolean' }] } },
        required: ['p']
      });
      expect(single.p).toBeInstanceOf(z.ZodBoolean);
      expect(z.object(single).safeParse({ p: true }).success).toBe(true);
      expect(z.object(single).safeParse({ p: 'x' }).success).toBe(false);

      const empty = SchemaConverter.jsonSchemaToMcpInputSchema({
        type: 'object',
        properties: { p: { anyOf: [] } },
        required: ['p']
      });
      expect(empty.p).toBeInstanceOf(z.ZodAny);
      expect(z.object(empty).safeParse({ p: 123 }).success).toBe(true);
    });

    it('should convert anyOf members WITHOUT the property-name description fallback', () => {
      const result = SchemaConverter.jsonSchemaToMcpInputSchema({
        type: 'object',
        properties: {
          myProp: {
            anyOf: [
              { type: 'string' },
              { type: 'integer', description: 'a number' },
              { const: 'fixed' }
            ]
          }
        },
        required: ['myProp']
      });

      const union = result.myProp as z.ZodUnion<[z.ZodType, z.ZodType, z.ZodType]>;
      expect(union).toBeInstanceOf(z.ZodUnion);
      const members = union.options;
      // members without their own description are NOT described with the property name
      expect(members[0].description).toBeFalsy();
      expect(members[1].description).toBe('a number');
      expect(members[2].description).toBeFalsy();
      // the outer property itself still gets the property-name fallback
      expect(union.description).toBe('myProp');
    });

    it('should convert oneOf to z.union of recursively converted sub-schemas', () => {
      const result = SchemaConverter.jsonSchemaToMcpInputSchema({
        type: 'object',
        properties: {
          value: { oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'null' }] }
        },
        required: ['value']
      });

      expect(result.value).toBeInstanceOf(z.ZodUnion);
      const obj = z.object(result);
      expect(obj.safeParse({ value: 'x' }).success).toBe(true);
      expect(obj.safeParse({ value: 1 }).success).toBe(true);
      expect(obj.safeParse({ value: null }).success).toBe(true);
      expect(obj.safeParse({ value: true }).success).toBe(false);
    });

    it('should map a single-member oneOf to that member and empty oneOf to z.any()', () => {
      const single = SchemaConverter.jsonSchemaToMcpInputSchema({
        type: 'object',
        properties: { p: { oneOf: [{ type: 'string' }] } },
        required: ['p']
      });
      expect(single.p).toBeInstanceOf(z.ZodString);

      const empty = SchemaConverter.jsonSchemaToMcpInputSchema({
        type: 'object',
        properties: { p: { oneOf: [] } },
        required: ['p']
      });
      expect(empty.p).toBeInstanceOf(z.ZodAny);
    });

    it('should leave allOf and $ref as z.any()', () => {
      const result = SchemaConverter.jsonSchemaToMcpInputSchema({
        type: 'object',
        properties: {
          combined: { allOf: [{ type: 'string' }, { minLength: 1 }] },
          referenced: { $ref: '#/definitions/other' },
          referencedWithSibling: { $ref: '#/definitions/other', description: 'a ref' }
        },
        required: ['combined', 'referenced']
      });

      const obj = z.object(result);
      expect(obj.safeParse({ combined: 'anything', referenced: 42 }).success).toBe(true);
      expect(obj.safeParse({ combined: { not: 'a string' }, referenced: null }).success).toBe(true);
    });

    it('should prove the real MCP SDK accepts converted shapes and publishes the expected inputSchema', async () => {
      // NOTE: no SDK mocking here — this test uses the REAL @modelcontextprotocol/sdk.
      const jsonSchema = {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Name' },
          age: { type: 'integer' },
          score: { type: 'number' },
          active: { type: 'boolean' },
          tags: { type: 'array', items: { type: 'string' } },
          address: {
            type: 'object',
            properties: { city: { type: 'string' }, zip: { type: 'string' } },
            required: ['city']
          },
          color: { type: 'string', enum: ['red', 'green', 'blue'] },
          mixed: { enum: ['a', 1, true, null] },
          nickname: { type: 'string', nullable: true },
          maybe: { type: ['string', 'null'] },
          kind: { const: 'fixed' },
          either: { anyOf: [{ type: 'string' }, { type: 'integer' }] },
          optional_note: { type: 'string' }
        },
        required: ['name', 'age', 'score', 'active', 'tags', 'address', 'color', 'mixed', 'nickname', 'maybe', 'kind', 'either']
      };

      const converted = SchemaConverter.jsonSchemaToMcpInputSchema(jsonSchema);

      const server = new McpServer({ name: 'converter-test-server', version: '1.0.0' });
      server.registerTool(
        'everything',
        { description: 'tool using every supported shape', inputSchema: converted },
        async () => ({ content: [] })
      );

      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: 'converter-test-client', version: '1.0.0' });
      await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

      try {
        const { tools } = await client.listTools();
        expect(tools).toHaveLength(1);
        const tool = tools[0];
        expect(tool.name).toBe('everything');

        const published = tool.inputSchema as any;
        expect(published.type).toBe('object');

        // expected property names
        expect(Object.keys(published.properties).sort()).toEqual(
          [
            'name', 'age', 'score', 'active', 'tags', 'address', 'color',
            'mixed', 'nickname', 'maybe', 'kind', 'either', 'optional_note'
          ].sort()
        );

        // `type` of a few properties
        expect(published.properties.name.type).toBe('string');
        expect(published.properties.age.type).toBe('integer');
        expect(published.properties.score.type).toBe('number');
        expect(published.properties.active.type).toBe('boolean');
        expect(published.properties.tags.type).toBe('array');
        expect(published.properties.tags.items.type).toBe('string');
        expect(published.properties.address.type).toBe('object');
        expect(published.properties.color.type).toBe('string');
        expect(published.properties.color.enum).toEqual(['red', 'green', 'blue']);
        expect(published.properties.kind.const).toBe('fixed');

        // required list: everything except the optional property
        expect([...published.required].sort()).toEqual(
          [
            'name', 'age', 'score', 'active', 'tags', 'address', 'color',
            'mixed', 'nickname', 'maybe', 'kind', 'either'
          ].sort()
        );
        expect(published.required).not.toContain('optional_note');
      } finally {
        await client.close();
        await server.close();
      }
    });
  });
});