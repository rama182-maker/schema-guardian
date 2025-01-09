export type SchemaType = "string" | "number" | "boolean" | "object" | "array";

export type SchemaField = {
  type: SchemaType;
  required?: boolean;
  fallback?: any;
  transform?: (value: any) => any;
  validate?: (value: any) => boolean;
  allowedValues?: any[];
  allowNull?: boolean;
  schema?: SchemaDefinition; // For nested objects
  items?: SchemaField; // For array items
  minLength?: number; // For strings and arrays
  maxLength?: number; // For strings and arrays
  pattern?: RegExp; // For strings
  minimum?: number; // For numbers
  maximum?: number; // For numbers
  multipleOf?: number; // For numbers
};

export type SchemaDefinition = {
  [key: string]: SchemaField;
};

export type GuardianOptions = {
  mode: "strict" | "lenient";
  logging: boolean;
  errorHandling: "recover" | "throw";
  preserveUnknown?: boolean; // In lenient mode, preserve unknown fields
  coerceTypes?: boolean; // Attempt to coerce types when possible
  trimStrings?: boolean; // Automatically trim strings
  removeNulls?: boolean; // Remove null values from objects
};

export type RecoveryStrategy = (invalidData: any) => any;

export type SchemaEvolution = {
  [key: string]: {
    type: SchemaType;
    required?: boolean;
    migration?: (oldData: any) => any;
  };
};

export type ValidationError = {
  field: string;
  value: any;
  error: string;
  recovery?: {
    attempted: boolean;
    success: boolean;
    value?: any;
  };
};

export type ValidationResult<T> = {
  data: T;
  valid: boolean;
  errors: ValidationError[];
  recovered: boolean;
  schemaVersion: number;
};

export type Guardian<T> = {
  process(data: any): ValidationResult<T>;
  evolve(evolution: SchemaEvolution): void;
  setRecoveryStrategy(field: string, strategy: RecoveryStrategy): void;
  generateTypes(outputPath: string): Promise<void>;
};
