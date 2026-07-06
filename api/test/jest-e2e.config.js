/** Integration / e2e tests — require Postgres, Redis and an S3 mock. */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: '..',
  testRegex: 'test/.*\\.e2e-spec\\.ts$',
  moduleFileExtensions: ['ts', 'js', 'json'],
  setupFilesAfterEnv: ['<rootDir>/test/setup-e2e.ts'],
  testTimeout: 60000,
  moduleNameMapper: {
    '^@sua/shared$': '<rootDir>/../packages/shared/src/index.ts',
    '^@sua/shared/(.*)$': '<rootDir>/../packages/shared/src/$1',
  },
};
