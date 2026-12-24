// e2e suites share one database and clean it between tests, so they must not run in parallel.
// reflect-metadata has to load before any file that uses class-validator decorators.
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/test'],
  globalSetup: '<rootDir>/test/global-setup.js',
  setupFiles: ['<rootDir>/test/setup-env.js', '<rootDir>/../../scripts/check-test-db.cjs', 'reflect-metadata'],
  testTimeout: 30000,
  maxWorkers: 1,
};
