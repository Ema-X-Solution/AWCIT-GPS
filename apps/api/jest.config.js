// e2e suites share one database and clean it between tests, so they must not run in parallel.
module.exports = { preset: 'ts-jest', testEnvironment: 'node', roots: ['<rootDir>/test'], testTimeout: 30000, maxWorkers: 1 };
