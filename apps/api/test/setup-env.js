// Environment the api config reads at import time.
//
// `api.config.ts` builds its object when the module is first imported, so a suite that sets
// `process.env` in the file body only wins if nothing imported the config earlier. A static import of
// any service (which imports the config) runs before those assignments, which left `jwtSecret` empty
// and turned every authenticated request into a 401. Setting the defaults here — before any test
// module is loaded — keeps the suites independent of their import order.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-test-secret';
process.env.TRACCAR_URL = process.env.TRACCAR_URL || 'http://traccar.test:8082';
process.env.TRACCAR_TOKEN = process.env.TRACCAR_TOKEN || 'test-token';
