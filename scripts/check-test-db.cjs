// Integration suites clear entire tables. Never inherit the application's database implicitly.
const url = process.env.AWCIT_TEST_DATABASE_URL;
if (url) {
  const target = new URL(url);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) || target.search ||
      !/^\/\w+_test$/.test(target.pathname) || !['postgres:', 'postgresql:'].includes(target.protocol)) {
    throw new Error('Use a local PostgreSQL database ending in _test with no URL parameters.');
  }
  process.env.DATABASE_URL = url;
} else if (process.env.DATABASE_URL) {
  throw new Error('Set AWCIT_TEST_DATABASE_URL to a disposable local test database.');
}
