// e2e suites share one database and clean it between tests, so they must not run in parallel.
// reflect-metadata has to load before any file that uses class-validator decorators.
// Nest 12 ships as ES modules. ts-jest compiles our tests to CommonJS, so those packages have to go
// through ts-jest as well; left alone, Jest parses their `export` syntax as CommonJS and the whole
// suite fails to load (SyntaxError: Unexpected token 'export').
const jsThroughTs = ['ts-jest', { diagnostics: false, tsconfig: { allowJs: true, module: 'commonjs', target: 'es2022', esModuleInterop: true, skipLibCheck: true } }];

module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/test'],
  setupFiles: ['reflect-metadata'],
  testTimeout: 30000,
  maxWorkers: 1,
  transform: { '^.+\\.ts$': ['ts-jest', {}], '^.+\\.js$': jsThroughTs },
  transformIgnorePatterns: ['/node_modules/(?!@nestjs/)'],
};
