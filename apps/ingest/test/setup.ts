// Tests never call the real geocoding provider; the geocoder's own unit
// tests re-enable it with a mocked fetch.
process.env.GEOCODE_ENABLED = '0';
// The listener reads its port when the module is first imported, so this has to be set here, before
// any test file imports the app module. A fixed 5027 fails with EADDRINUSE whenever anything else
// on the machine holds that port (the first audit run lost 4 tests to a stray java.exe).
process.env.INGEST_PORT = '0';
// The sweeper is a timer that reads the whole fleet. A suite that builds the app module would otherwise
// start one and keep it running; the sweeper's own suites drive `tick()` by hand instead.
process.env.ALERT_SWEEP_ENABLED = '0';
