import { isDeepStrictEqual } from "node:util";
import { SeedSpecError } from "./errors.js";
import { compileConfigurationSchema, formatSchemaErrors } from "./schema.js";

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function matchesDeclaredType(value, type) {
  if (type === "integer") return Number.isInteger(value);
  if (type === "number") return typeof value === "number" && Number.isFinite(value);
  if (type === "boolean") return typeof value === "boolean";
  if (type === "string") return typeof value === "string";
  if (type === "object") return isPlainObject(value);
  if (type === "array") return Array.isArray(value);
  return false;
}

function schemaTypeCompatible(declaredType, schemaType) {
  if (schemaType === undefined) return true;
  const allowed = Array.isArray(schemaType) ? schemaType : [schemaType];
  if (allowed.includes(declaredType)) return true;
  if (declaredType === "integer" && allowed.includes("number")) return true;
  return false;
}

function compileSingleSchema(schema, label, declaredType) {
  if (!schemaTypeCompatible(declaredType, schema.type)) {
    throw new SeedSpecError(
      `${label} schema type ${JSON.stringify(schema.type)} conflicts with declared type ${declaredType}`,
      { code: "INVALID_CONFIGURATION_SCHEMA" }
    );
  }
  try {
    return compileConfigurationSchema(schema);
  } catch (error) {
    throw new SeedSpecError(`Invalid JSON Schema for ${label}`, {
      code: "INVALID_CONFIGURATION_SCHEMA",
      details: [error instanceof Error ? error.message : String(error)]
    });
  }
}

export function compileVariableSchema(variable) {
  const validateValue = variable.schema
    ? compileSingleSchema(variable.schema, `configuration variable ${variable.id}`, variable.type)
    : null;
  const validateItem = variable.items?.schema
    ? compileSingleSchema(
      variable.items.schema,
      `configuration variable ${variable.id} items`,
      variable.items.type
    )
    : null;
  return { validateValue, validateItem };
}

export function validateConfigurationValue(
  variable,
  value,
  compiled = compileVariableSchema(variable),
  { checkOptions = true } = {}
) {
  if (!matchesDeclaredType(value, variable.type)) {
    return {
      valid: false,
      reason: `does not match type ${variable.type}`,
      details: []
    };
  }

  if (variable.type === "array" && variable.items) {
    for (const [index, item] of value.entries()) {
      if (!matchesDeclaredType(item, variable.items.type)) {
        return {
          valid: false,
          reason: `does not match type array<${variable.items.type}>`,
          details: [`/${index} must be ${variable.items.type}`]
        };
      }
      if (compiled.validateItem && !compiled.validateItem(item)) {
        return {
          valid: false,
          reason: `item ${index} does not satisfy its schema`,
          details: formatSchemaErrors(compiled.validateItem.errors)
            .map((message) => `/${index}${message.startsWith("/") ? message : ` ${message}`}`)
        };
      }
    }
  }

  if (compiled.validateValue && !compiled.validateValue(value)) {
    return {
      valid: false,
      reason: "does not satisfy its schema",
      details: formatSchemaErrors(compiled.validateValue.errors)
    };
  }

  if (
    checkOptions
    && variable.options
    && !variable.options.some((option) => isDeepStrictEqual(option, value))
  ) {
    return {
      valid: false,
      reason: "is not one of its options",
      details: []
    };
  }

  return { valid: true, reason: null, details: [] };
}
