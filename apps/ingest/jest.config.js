// Files in this suite share one database, and ingest.e2e.test.ts starts by clearing every
// vehicle, device, position and geofence ("the test database is cleared completely"). Run in a
// second worker, that wipe deletes the vehicle an in-flight test just created, and with it the
// cascade of trips, alerts and overspeed state - the test then sees zero alerts and no row. That
// is a race, not a real failure: it passed locally and failed on CI, and only under parallel
// workers. One worker at a time makes the suite deterministic.
// Nest 12 ships as ES modules, so those packages go through ts-jest too instead of being loaded as
// CommonJS (SyntaxError: Unexpected token 'export').
const jsThroughTs = ['ts-jest', { diagnostics: false, tsconfig: { allowJs: true, module: 'commonjs', target: 'es2022', esModuleInterop: true, skipLibCheck: true } }];

module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/test'],
  testTimeout: 30000,
  maxWorkers: 1,
  setupFiles: ['<rootDir>/test/setup.ts'],
  transform: { '^.+\\.ts$': ['ts-jest', {}], '^.+\\.js$': jsThroughTs },
  transformIgnorePatterns: ['/node_modules/(?!@nestjs/)'],
};
