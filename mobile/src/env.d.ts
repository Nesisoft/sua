// Expo injects EXPO_PUBLIC_* vars into process.env at build time. Declare a
// minimal `process` so the config module type-checks without @types/node.
declare const process: { env: Record<string, string | undefined> };
