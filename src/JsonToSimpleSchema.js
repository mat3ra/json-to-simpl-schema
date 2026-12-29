import SimpleSchema from "simpl-schema";

// import SimpleSchema from "./simpl-schema/package/dist/main";
import {
    convertAnyOfToOneOf,
    getAllowedValuesOption,
    getBlackboxOption,
    getJsonSchemaProperties,
    getOptionalOption,
    getPrimitivePropertyType,
    getRegExOption,
    translateOptions,
} from "./utils";

const schemaCache = new Map();

function getPropertyOptions(jsonProperty) {
    return {
        ...getBlackboxOption(jsonProperty),
        ...getAllowedValuesOption(jsonProperty),
        ...getRegExOption(jsonProperty),
        ...translateOptions(jsonProperty),
    };
}

function getAlternatives(jsonProperty) {
    const { anyOf, oneOf, ...base } = jsonProperty;
    if (!anyOf && !oneOf) {
        return [jsonProperty];
    }

    // Only object alternatives need the combinations of properties produced by allOf.
    if (anyOf?.every((schema) => getPrimitivePropertyType(schema) === Object)) {
        return convertAnyOfToOneOf(anyOf);
    }

    return (anyOf || oneOf).flatMap((schema) => {
        if (schema.oneOf || schema.anyOf) {
            return getAlternatives(schema);
        }
        return base.type === "array" ? { ...base, ...schema } : schema;
    });
}

export default class JsonToSimpleSchema {
    constructor(jsonSchema) {
        this.jsonSchema = jsonSchema;
    }

    toSimpleSchema() {
        const schemaId = this.jsonSchema?.$id;
        const properties = getJsonSchemaProperties(this.jsonSchema);

        const simpleSchemaEntries = Object.entries(properties).flatMap(
            ([propertyName, jsonProperty]) =>
                JsonToSimpleSchema.getPropertyEntries(
                    propertyName,
                    jsonProperty,
                    getOptionalOption(propertyName, this.jsonSchema),
                ),
        );

        const schema = new SimpleSchema(Object.fromEntries(simpleSchemaEntries));

        if (schemaId) {
            schemaCache.set(schemaId, schema);
        }

        return schema;
    }

    static getPropertyEntries(propertyName, jsonProperty, options = {}) {
        const schemas = getAlternatives(jsonProperty);
        const property = {
            ...this.getSimpleSchemaTypeOption(jsonProperty, schemas),
            ...getPropertyOptions(jsonProperty),
            ...options,
        };
        const entries = [[propertyName, property]];

        // All array alternatives share a single item key at each depth.
        const items = schemas
            .filter((schema) => getPrimitivePropertyType(schema) === Array)
            .map((schema) => schema.items);
        if (items.length) {
            const item = items.length === 1 ? items[0] : { oneOf: items };
            entries.push(...this.getPropertyEntries(`${propertyName}.$`, item));
        }

        return entries;
    }

    static getSimpleSchemaTypeOption(jsonProperty, oneOfSchemas = getAlternatives(jsonProperty)) {
        if (jsonProperty.oneOf || jsonProperty.anyOf) {
            const schemas = oneOfSchemas.map((schema) => {
                const primitiveType = getPrimitivePropertyType(schema);

                if (primitiveType === Object && !getBlackboxOption(schema).blackbox) {
                    const { oneOf, anyOf, ...restJsonProperty } = jsonProperty;
                    const baseSchema = new JsonToSimpleSchema(restJsonProperty).toSimpleSchema();
                    const oneOfSchema = new JsonToSimpleSchema(schema).toSimpleSchema();

                    return oneOfSchema.extend(baseSchema);
                }

                return {
                    type: primitiveType,
                    ...getPropertyOptions({ ...jsonProperty, ...schema }),
                };
            });

            return { type: SimpleSchema.oneOf(...schemas) };
        }

        const primitiveType = getPrimitivePropertyType(jsonProperty);

        const typeOption =
            primitiveType === Object &&
            ((jsonProperty.properties && !jsonProperty.additionalProperties) || jsonProperty.allOf)
                ? new JsonToSimpleSchema(jsonProperty).toSimpleSchema()
                : primitiveType;

        return { type: typeOption };
    }
}
