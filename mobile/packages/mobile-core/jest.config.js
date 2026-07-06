/**
 * Pure-TS unit tests for the RN-free core (API client, utils, query keys,
 * session logic). RN/Expo screens are device code and are not unit-tested here.
 * @type {import('ts-jest').JestConfigWithTsJest}
 */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/*.test.ts'],
};
