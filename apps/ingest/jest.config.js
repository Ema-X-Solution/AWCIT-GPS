// Files in this suite share one database, and ingest.e2e.test.ts starts by clearing every
// vehicle, device, position and geofence ("the test database is cleared completely"). Run in a
// second worker, that wipe deletes the vehicle an in-flight test just created, and with it the
// cascade of trips, alerts and overspeed state - the test then sees zero alerts and no row. That
// is a race, not a real failure: it passed locally and failed on CI, and only under parallel
// workers. One worker at a time makes the suite deterministic.
module.exports = { preset: 'ts-jest', testEnvironment: 'node', roots: ['<rootDir>/test'], testTimeout: 30000, maxWorkers: 1, globalSetup: '<rootDir>/test/global-setup.js', setupFiles: ['<rootDir>/../../scripts/check-test-db.cjs', '<rootDir>/test/setup.ts'] };
