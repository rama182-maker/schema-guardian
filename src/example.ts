import { createGuardian, SchemaDefinition, SchemaType } from "./guardian";

// Define complex user profile type
type UserProfile = {
  id: string;
  personalInfo: {
    firstName: string;
    lastName: string;
    email: string;
    age: number;
    phone?: string;
  };
  settings: {
    theme: "light" | "dark" | "system";
    notifications: boolean;
    displayName?: string;
  };
  security: {
    lastPasswordChange: Date;
    twoFactorEnabled: boolean;
    trustedDevices: string[];
  };
  preferences: {
    language: string;
    timezone: string;
    currency: string;
  };
};

// Create the schema
const userSchema: SchemaDefinition = {
  id: {
    type: "string" as SchemaType,
    required: true,
    validate: (v) => /^[A-Za-z0-9-]+$/.test(v),
    transform: (v) => v.toLowerCase(),
  },
  personalInfo: {
    type: "object" as SchemaType,
    required: true,
    schema: {
      firstName: {
        type: "string" as SchemaType,
        required: true,
        transform: (v) => v.trim(),
        minLength: 2,
      },
      lastName: {
        type: "string" as SchemaType,
        required: true,
        transform: (v) => v.trim(),
        minLength: 2,
      },
      email: {
        type: "string" as SchemaType,
        required: true,
        validate: (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),
        transform: (v) => v.toLowerCase(),
      },
      age: {
        type: "number" as SchemaType,
        required: true,
        validate: (v) => v >= 13 && v <= 120,
        transform: (v) => (typeof v === "string" ? parseInt(v, 10) : v),
      },
      phone: {
        type: "string" as SchemaType,
        required: false,
        pattern: /^\+?[\d\s-]+$/,
      },
    },
  },
  settings: {
    type: "object" as SchemaType,
    required: true,
    schema: {
      theme: {
        type: "string" as SchemaType,
        required: true,
        allowedValues: ["light", "dark", "system"],
        fallback: "system",
      },
      notifications: {
        type: "boolean" as SchemaType,
        required: true,
        fallback: false,
      },
      displayName: {
        type: "string" as SchemaType,
        required: false,
        transform: (v) => v?.trim(),
      },
    },
  },
  security: {
    type: "object" as SchemaType,
    required: true,
    schema: {
      lastPasswordChange: {
        type: "string" as SchemaType,
        required: true,
        transform: (v) => new Date(v),
      },
      twoFactorEnabled: {
        type: "boolean" as SchemaType,
        required: true,
        fallback: false,
      },
      trustedDevices: {
        type: "array" as SchemaType,
        required: true,
        items: {
          type: "string" as SchemaType,
          validate: (v) => /^[A-Za-z0-9-]+$/.test(v),
        },
        fallback: [],
      },
    },
  },
  preferences: {
    type: "object" as SchemaType,
    required: true,
    schema: {
      language: {
        type: "string" as SchemaType,
        required: true,
        allowedValues: ["en", "es", "fr", "de"],
        fallback: "en",
      },
      timezone: {
        type: "string" as SchemaType,
        required: true,
        fallback: "UTC",
      },
      currency: {
        type: "string" as SchemaType,
        required: true,
        allowedValues: ["USD", "EUR", "GBP"],
        fallback: "USD",
      },
    },
  },
};

// Create guardian instance with all features enabled
const guardian = createGuardian<UserProfile>(userSchema, {
  mode: "lenient",
  logging: true,
  errorHandling: "recover",
  preserveUnknown: false,
  coerceTypes: true,
  trimStrings: true,
  removeNulls: true,
});

// Test 1: Valid data
console.log("\n1. Testing valid data:");
const validData = {
  id: "user-123",
  personalInfo: {
    firstName: "John",
    lastName: "Doe",
    email: "JOHN@example.com",
    age: "25", // Test type coercion
    phone: "+1-555-123-4567",
  },
  settings: {
    theme: "dark",
    notifications: true,
    displayName: "  JohnD  ", // Test trimming
  },
  security: {
    lastPasswordChange: "2024-01-08T10:30:00Z",
    twoFactorEnabled: true,
    trustedDevices: ["device-1", "device-2"],
  },
  preferences: {
    language: "en",
    timezone: "UTC-5",
    currency: "USD",
  },
};

const validResult = guardian.process(validData);
console.log("Valid data result:", JSON.stringify(validResult, null, 2));

// Test 2: Invalid data with recovery
console.log("\n2. Testing invalid data with recovery:");
const invalidData = {
  id: "USER 123!", // Invalid format
  personalInfo: {
    firstName: "J", // Too short
    lastName: "D", // Too short
    email: "not-an-email",
    age: 150, // Too old
    phone: "invalid-phone",
  },
  settings: {
    theme: "invalid-theme",
    notifications: "yes", // Wrong type
    displayName: null,
  },
  security: {
    lastPasswordChange: "invalid-date",
    twoFactorEnabled: null,
    trustedDevices: "not-an-array", // Wrong type
  },
  preferences: {
    language: "invalid-lang",
    timezone: null,
    currency: "INVALID",
  },
  unknownField: "should be stripped in lenient mode",
};

const invalidResult = guardian.process(invalidData);
console.log("Invalid data result:", JSON.stringify(invalidResult, null, 2));

// Test 3: Custom recovery strategies
console.log("\n3. Testing custom recovery strategies:");

guardian.setRecoveryStrategy("personalInfo.firstName", (value) => {
  return value?.length < 2 ? "Anonymous" : value;
});

guardian.setRecoveryStrategy("personalInfo.email", (value) => {
  return "no-reply@example.com";
});

guardian.setRecoveryStrategy("security.trustedDevices", (value) => {
  return Array.isArray(value) ? value : ["default-device"];
});

const recoveryResult = guardian.process(invalidData);
console.log("Recovery result:", JSON.stringify(recoveryResult, null, 2));

// Test 4: Schema evolution
console.log("\n4. Testing schema evolution:");

guardian.evolve({
  metadata: {
    type: "object" as SchemaType,
    required: false,
    migration: () => ({
      created: new Date().toISOString(),
      version: 1,
    }),
  },
});

const evolvedData = {
  ...validData,
  metadata: {
    created: "2024-01-08T12:00:00Z",
    version: 1,
  },
};

const evolvedResult = guardian.process(evolvedData);
console.log("Evolved schema result:", JSON.stringify(evolvedResult, null, 2));

// Test 5: Nested array validation
console.log("\n5. Testing nested array validation:");

const dataWithArrays = {
  ...validData,
  security: {
    ...validData.security,
    trustedDevices: [
      "device-1",
      "invalid device!", // Invalid format
      "device-3",
      123, // Wrong type
    ],
  },
};

const arrayResult = guardian.process(dataWithArrays);
console.log("Array validation result:", JSON.stringify(arrayResult, null, 2));
