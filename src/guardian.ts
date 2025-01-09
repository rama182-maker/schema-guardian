import Debug from "debug";
import { writeFile } from "fs/promises";
import { join } from "path";
import {
  Guardian,
  GuardianOptions,
  SchemaDefinition,
  SchemaField,
  ValidationError,
  ValidationResult,
  RecoveryStrategy,
  SchemaEvolution,
  SchemaType,
} from "./types";

const debug = Debug("schema-guardian");

export class SchemaGuardian<T = any> implements Guardian<T> {
  private schema: SchemaDefinition;
  private options: GuardianOptions;
  private recoveryStrategies: Map<string, RecoveryStrategy> = new Map();
  private schemaVersion: number = 1;
  private migrations: Map<number, SchemaEvolution> = new Map();

  constructor(schema: SchemaDefinition, options: GuardianOptions) {
    this.schema = schema;
    this.options = options;
    debug("Guardian initialized with schema", { schema, options });
  }

  public process(data: any): ValidationResult<T> {
    const errors: ValidationError[] = [];
    let recovered = false;

    // Handle lenient mode
    if (this.options.mode === "lenient") {
      data = this.stripUnknownFields(data);
    }

    const result = this.validateObject(data, this.schema, "", errors);

    if (errors.length > 0) {
      recovered = this.handleErrors(errors, result);

      if (this.options.logging) {
        debug("Validation errors:", errors);
      }
    }

    return {
      data: result as T,
      valid: errors.length === 0,
      errors,
      recovered,
      schemaVersion: this.schemaVersion,
    };
  }

  private stripUnknownFields(data: any): any {
    if (!data || typeof data !== "object") {
      return data;
    }

    const result: any = {};
    for (const key in data) {
      if (this.schema[key]) {
        result[key] = data[key];
      } else if (this.options.logging) {
        debug(`Stripping unknown field: ${key}`);
      }
    }
    return result;
  }

  private handleErrors(errors: ValidationError[], result: any): boolean {
    let recovered = false;

    if (this.options.errorHandling === "recover") {
      for (const error of errors) {
        const fieldPath = error.field.split(".");
        const fieldName = fieldPath[fieldPath.length - 1];
        const parentPath = fieldPath.slice(0, -1).join(".");

        const strategy = this.recoveryStrategies.get(error.field);
        if (strategy) {
          try {
            const recoveredValue = strategy(error.value);
            this.setNestedValue(result, error.field, recoveredValue);
            error.recovery = {
              attempted: true,
              success: true,
              value: recoveredValue,
            };
            recovered = true;
          } catch (e) {
            error.recovery = { attempted: true, success: false };
            debug(`Recovery strategy failed for field ${error.field}:`, e);
          }
        } else {
          const schema = this.getFieldSchema(error.field);
          if (schema?.fallback !== undefined) {
            this.setNestedValue(result, error.field, schema.fallback);
            error.recovery = {
              attempted: true,
              success: true,
              value: schema.fallback,
            };
            recovered = true;
          }
        }
      }
    }

    return recovered;
  }

  private setNestedValue(obj: any, path: string, value: any): void {
    const parts = path.split(".");
    let current = obj;

    for (let i = 0; i < parts.length - 1; i++) {
      if (!(parts[i] in current)) {
        current[parts[i]] = {};
      }
      current = current[parts[i]];
    }

    current[parts[parts.length - 1]] = value;
  }

  private validateField(
    value: any,
    field: SchemaField,
    path: string,
    errors: ValidationError[]
  ): any {
    // Handle undefined values
    if (value === undefined) {
      if (field.required) {
        return this.handleError(path, value, "Required field missing", errors);
      }
      return field.fallback;
    }

    // Handle null values
    if (value === null) {
      if (!field.allowNull) {
        return this.handleError(path, value, "Null value not allowed", errors);
      }
      return null;
    }

    // Validate type
    if (!this.validateType(value, field.type)) {
      return this.handleError(
        path,
        value,
        `Invalid type: expected ${field.type}`,
        errors
      );
    }

    // Apply transformation
    let transformedValue = field.transform ? field.transform(value) : value;

    // Validate string constraints
    if (field.type === "string") {
      if (
        field.minLength !== undefined &&
        transformedValue.length < field.minLength
      ) {
        return this.handleError(
          path,
          transformedValue,
          `String length must be at least ${field.minLength} characters`,
          errors
        );
      }
      if (
        field.maxLength !== undefined &&
        transformedValue.length > field.maxLength
      ) {
        return this.handleError(
          path,
          transformedValue,
          `String length must be at most ${field.maxLength} characters`,
          errors
        );
      }
      if (field.pattern && !field.pattern.test(transformedValue)) {
        return this.handleError(
          path,
          transformedValue,
          `String must match pattern ${field.pattern}`,
          errors
        );
      }
    }

    // Validate number constraints
    if (field.type === "number") {
      if (field.minimum !== undefined && transformedValue < field.minimum) {
        return this.handleError(
          path,
          transformedValue,
          `Number must be at least ${field.minimum}`,
          errors
        );
      }
      if (field.maximum !== undefined && transformedValue > field.maximum) {
        return this.handleError(
          path,
          transformedValue,
          `Number must be at most ${field.maximum}`,
          errors
        );
      }
    }

    // Validate allowed values
    if (
      field.allowedValues &&
      !field.allowedValues.includes(transformedValue)
    ) {
      return this.handleError(
        path,
        transformedValue,
        `Value must be one of: ${field.allowedValues.join(", ")}`,
        errors
      );
    }

    // Custom validation
    if (field.validate && !field.validate(transformedValue)) {
      return this.handleError(
        path,
        transformedValue,
        "Failed custom validation",
        errors
      );
    }

    // Handle nested objects
    if (field.type === "object" && field.schema) {
      if (typeof transformedValue !== "object" || transformedValue === null) {
        return this.handleError(
          path,
          transformedValue,
          "Expected object",
          errors
        );
      }
      transformedValue = this.validateObject(
        transformedValue,
        field.schema,
        path,
        errors
      );
    }

    // Handle arrays
    if (field.type === "array" && field.items) {
      if (!Array.isArray(transformedValue)) {
        return this.handleError(
          path,
          transformedValue,
          "Expected array",
          errors
        );
      }

      // Validate array length constraints
      if (
        field.minLength !== undefined &&
        transformedValue.length < field.minLength
      ) {
        return this.handleError(
          path,
          transformedValue,
          `Array must contain at least ${field.minLength} items`,
          errors
        );
      }
      if (
        field.maxLength !== undefined &&
        transformedValue.length > field.maxLength
      ) {
        return this.handleError(
          path,
          transformedValue,
          `Array must contain at most ${field.maxLength} items`,
          errors
        );
      }

      transformedValue = transformedValue.map((item, index) =>
        this.validateField(item, field.items!, `${path}[${index}]`, errors)
      );
    }

    return transformedValue;
  }

  private validateObject(
    data: any,
    schema: SchemaDefinition,
    path: string,
    errors: ValidationError[]
  ): any {
    if (!data || typeof data !== "object") {
      return this.handleError(path, data, "Invalid object", errors);
    }

    const result: any = {};

    // Check for required fields first
    for (const [key, field] of Object.entries(schema)) {
      const fieldPath = path ? `${path}.${key}` : key;
      if (field.required && !(key in data)) {
        this.handleError(
          fieldPath,
          undefined,
          "Required field missing",
          errors
        );
      }
    }

    // Then validate all fields
    for (const [key, field] of Object.entries(schema)) {
      const fieldPath = path ? `${path}.${key}` : key;
      const value = data[key];

      try {
        result[key] = this.validateField(value, field, fieldPath, errors);
      } catch (error) {
        if (this.options.errorHandling === "throw") {
          throw error;
        }
        result[key] = this.recoverField(fieldPath, value, field, errors);
      }
    }

    // In strict mode, check for unknown fields
    if (this.options.mode === "strict") {
      for (const key of Object.keys(data)) {
        if (!(key in schema)) {
          this.handleError(
            path ? `${path}.${key}` : key,
            data[key],
            "Unknown field",
            errors
          );
        }
      }
    }

    return result;
  }

  private validateType(value: any, type: SchemaType): boolean {
    switch (type) {
      case "string":
        return typeof value === "string";
      case "number":
        return typeof value === "number" && !isNaN(value);
      case "boolean":
        return typeof value === "boolean";
      case "object":
        return (
          typeof value === "object" && value !== null && !Array.isArray(value)
        );
      case "array":
        return Array.isArray(value);
      default:
        return false;
    }
  }

  private handleError(
    field: string,
    value: any,
    error: string,
    errors: ValidationError[]
  ): any {
    const errorObj: ValidationError = {
      field,
      value,
      error,
      recovery: { attempted: false, success: false },
    };

    errors.push(errorObj);

    if (this.options.errorHandling === "recover") {
      const recovered = this.recoverField(
        field,
        value,
        this.getFieldSchema(field),
        errors
      );
      errorObj.recovery = {
        attempted: true,
        success: !!recovered,
        value: recovered,
      };
      return recovered;
    }

    throw new Error(`Validation error at ${field}: ${error}`);
  }

  private getFieldSchema(field: string): SchemaField | undefined {
    const parts = field.split(".");
    let current: any = this.schema;

    for (const part of parts) {
      const arrayMatch = part.match(/^(.*)\[(\d+)\]$/);
      if (arrayMatch) {
        // Handle array indexing
        current = current[arrayMatch[1]]?.items;
      } else {
        current = current[part]?.schema || current[part];
      }

      if (!current) break;
    }

    return current;
  }

  private recoverField(
    field: string,
    value: any,
    schemaField?: SchemaField,
    errors: ValidationError[] = []
  ): any {
    const strategy = this.recoveryStrategies.get(field);
    if (strategy) {
      try {
        return strategy(value);
      } catch (error) {
        debug(`Recovery strategy failed for field ${field}:`, error);
      }
    }

    return schemaField?.fallback;
  }

  public setRecoveryStrategy(field: string, strategy: RecoveryStrategy): void {
    this.recoveryStrategies.set(field, strategy);
    debug(`Recovery strategy set for field ${field}`);
  }

  public evolve(evolution: SchemaEvolution): void {
    this.schemaVersion++;
    this.migrations.set(this.schemaVersion, evolution);

    for (const [key, value] of Object.entries(evolution)) {
      this.schema[key] = {
        type: value.type,
        required: value.required,
        transform: value.migration,
      };
    }

    debug("Schema evolved:", {
      version: this.schemaVersion,
      evolution,
    });
  }

  public async generateTypes(outputPath: string): Promise<void> {
    const typeContent = `export type GeneratedType = ${this.generateTypeDefinitions(
      this.schema
    )};\n`;
    await writeFile(join(process.cwd(), outputPath), typeContent);
    debug("Type definitions generated at", outputPath);
  }

  private generateTypeDefinitions(
    schema: SchemaDefinition,
    indent = ""
  ): string {
    let content = "{\n";

    for (const [key, field] of Object.entries(schema)) {
      const optional = field.required ? "" : "?";
      const type = this.getTypeScriptType(field, indent + "  ");
      content += `${indent}  ${key}${optional}: ${type};\n`;
    }

    content += `${indent}}`;
    return content;
  }

  private getTypeScriptType(field: SchemaField, indent: string): string {
    switch (field.type) {
      case "string":
        return "string";
      case "number":
        return "number";
      case "boolean":
        return "boolean";
      case "object":
        if (field.schema) {
          return this.generateTypeDefinitions(field.schema, indent);
        }
        return "Record<string, any>";
      case "array":
        if (field.items) {
          return `Array<${this.getTypeScriptType(field.items, indent)}>`;
        }
        return "any[]";
      default:
        return "any";
    }
  }
}

export const createGuardian = <T>(
  schema: SchemaDefinition,
  options: Partial<GuardianOptions> = {}
): Guardian<T> => {
  const defaultOptions: GuardianOptions = {
    mode: "strict",
    logging: true,
    errorHandling: "recover",
  };

  return new SchemaGuardian(schema, { ...defaultOptions, ...options });
};

export * from "./types";
