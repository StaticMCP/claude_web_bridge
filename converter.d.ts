import { type ZodType } from 'zod';
export interface JsonSchema {
    type?: string | string[];
    properties?: Record<string, unknown>;
    required?: string[];
    items?: unknown;
    enum?: unknown[];
    nullable?: boolean;
    description?: string;
    [key: string]: any;
}
export declare class SchemaConverter {
    /**
     * Convert a JSON Schema object into a Zod raw shape suitable for
     * `McpServer.registerTool`'s `inputSchema`.
     *
     * Returns `{}` for null/undefined/non-object input or schemas without
     * properties. Non-required properties become `.optional()`. Descriptions
     * are preserved via `.describe()`, falling back to the property name.
     */
    static jsonSchemaToMcpInputSchema(jsonSchema: JsonSchema | null | undefined): Record<string, ZodType>;
    /** Build a Zod raw shape for an object schema's properties/required. */
    private static objectShape;
    /** Convert a single property schema into a Zod schema. Recursive. */
    private static propertyToZod;
    /** Build the base (non-optional, non-nullable-wrapped) Zod schema. */
    private static baseTypeToZod;
    /** Convert one JSON Schema `type` name into a Zod schema. */
    private static singleTypeToZod;
    /** Convert an array `items` schema recursively; missing items -> z.any(). */
    private static arrayItemsToZod;
    /** Convert a JSON Schema `enum` list into Zod. */
    private static enumToZod;
    /**
     * Convert `anyOf` / `oneOf` members recursively (no property-name
     * description fallback) and combine with z.union.
     * Single member -> that member; empty -> z.any().
     */
    private static unionToZod;
}
//# sourceMappingURL=converter.d.ts.map