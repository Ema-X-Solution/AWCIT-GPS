// Tests never call the real geocoding provider; the geocoder's own unit
// tests re-enable it with a mocked fetch.
process.env.GEOCODE_ENABLED = '0';
