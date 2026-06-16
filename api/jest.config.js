/** Unit tests — fast, no external services. @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: 'src',
  testRegex: '.*\\.spec\\.ts$',
  moduleFileExtensions: ['ts', 'js', 'json'],
  moduleNameMapper: {
    '^@sua/shared$': '<rootDir>/../../packages/shared/src/index.ts',
    '^@sua/shared/(.*)$': '<rootDir>/../../packages/shared/src/$1',
  },
};
