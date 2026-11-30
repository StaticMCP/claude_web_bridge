import { z } from 'zod';
function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
/** JSON Schema primitive: string, number, boolean, or null. */
function isJsonPrimitive(value) {
    return value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}
function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
}
export class SchemaConverter {
    /**
     * Convert a JSON Schema object into a Zod raw shape suitable for
     * `McpServer.registerTool`'s `inputSchema`.
     *
     * Returns `{}` for null/undefined/non-object input or schemas without
     * properties. Non-required properties become `.optional()`. Descriptions
     * are preserved via `.describe()`, falling back to the property name.
     */
    static jsonSchemaToMcpInputSchema(jsonSchema) {
        if (!isPlainObject(jsonSchema)) {
            return {};
        }
        return SchemaConverter.objectShape(jsonSchema);
    }
    /** Build a Zod raw shape for an object schema's properties/required. */
    static objectShape(schema) {
        const properties = isPlainObject(schema.properties) ? schema.properties : {};
        const required = Array.isArray(schema.required)
            ? schema.required.filter((name) => typeof name === 'string')
            : [];
        const shape = {};
        for (const [name, propSchema] of Object.entries(properties)) {
            let validator = SchemaConverter.propertyToZod(propSchema, name);
            if (!required.includes(name)) {
                validator = validator.optional();
            }
            shape[name] = validator;
        }
        return shape;
    }
    /** Convert a single property schema into a Zod schema. Recursive. */
    static propertyToZod(schema, propName) {
        const propSchema = isPlainObject(schema) ? schema : {};
        let validator = SchemaConverter.baseTypeToZod(propSchema);
        if (propSchema.nullable === true) {
            validator = validator.nullable();
        }
        const description = typeof propSchema.description === 'string' && propSchema.description.length > 0
            ? propSchema.description
            : propName;
        if (typeof description === 'string' && description.length > 0) {
            validator = validator.describe(description);
        }
        return validator;
    }
    /** Build the base (non-optional, non-nullable-wrapped) Zod schema. */
    static baseTypeToZod(propSchema) {
        // 1. enum / const first.
        const enumValues = Array.isArray(propSchema.enum) ? propSchema.enum : undefined;
        if (enumValues && enumValues.length > 0) {
            return SchemaConverter.enumToZod(enumValues);
        }
        if (hasOwn(propSchema, 'const')) {
            // A primitive const becomes z.literal(value); a non-primitive const -> z.any().
            return isJsonPrimitive(propSchema.const) ? z.literal(propSchema.const) : z.any();
        }
        // 2. anyOf / oneOf -> z.union of recursively converted sub-schemas.
        //    Members are converted WITHOUT the property-name description fallback.
        const anyOfMembers = Array.isArray(propSchema.anyOf) ? propSchema.anyOf : undefined;
        if (anyOfMembers) {
            return SchemaConverter.unionToZod(anyOfMembers);
        }
        const oneOfMembers = Array.isArray(propSchema.oneOf) ? propSchema.oneOf : undefined;
        if (oneOfMembers) {
            return SchemaConverter.unionToZod(oneOfMembers);
        }
        // 3. type. `allOf` and `$ref` are intentionally not converted -> z.any().
        const type = propSchema.type;
        if (Array.isArray(type)) {
            const typeNames = type.filter((name) => typeof name === 'string');
            if (typeNames.length === 0) {
                return z.any();
            }
            const members = typeNames.map((name) => SchemaConverter.singleTypeToZod(name, propSchema));
            if (members.length === 1) {
                return members[0];
            }
            return z.union(members);
        }
        if (typeof type === 'string') {
            return SchemaConverter.singleTypeToZod(type, propSchema);
        }
        return z.any();
    }
    /** Convert one JSON Schema `type` name into a Zod schema. */
    static singleTypeToZod(typeName, propSchema) {
        switch (typeName) {
            case 'string':
                return z.string();
            case 'number':
                return z.number();
            case 'integer':
                return z.number().int();
            case 'boolean':
                return z.boolean();
            case 'null':
                return z.null();
            case 'array':
                return z.array(SchemaConverter.arrayItemsToZod(propSchema.items));
            case 'object':
                return z.object(SchemaConverter.objectShape(propSchema));
            default:
                return z.any();
        }
    }
    /** Convert an array `items` schema recursively; missing items -> z.any(). */
    static arrayItemsToZod(items) {
        if (items === undefined || items === null) {
            return z.any();
        }
        return SchemaConverter.propertyToZod(items);
    }
    /** Convert a JSON Schema `enum` list into Zod. */
    static enumToZod(values) {
        // If any value is not a primitive (string, number, boolean, null) -> z.any().
        // (z.literal on objects uses reference equality and never matches.)
        if (!values.every(isJsonPrimitive)) {
            return z.any();
        }
        if (values.length === 1) {
            return z.literal(values[0]);
        }
        if (values.every((value) => typeof value === 'string')) {
            return z.enum(values);
        }
        const members = values.map((value) => z.literal(value));
        return z.union(members);
    }
    /**
     * Convert `anyOf` / `oneOf` members recursively (no property-name
     * description fallback) and combine with z.union.
     * Single member -> that member; empty -> z.any().
     */
    static unionToZod(members) {
        const converted = members.map((member) => SchemaConverter.propertyToZod(member));
        if (converted.length === 0) {
            return z.any();
        }
        if (converted.length === 1) {
            return converted[0];
        }
        return z.union(converted);
    }
}
//# sourceMappingURL=converter.js.map