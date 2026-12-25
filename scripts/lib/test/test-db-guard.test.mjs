import test from 'node:test';
import assert from 'node:assert/strict';
import { assertTestDatabaseUrl } from '../test-db-guard.mjs';

test('a local _test database is accepted', () => {
  assert.equal(
    assertTestDatabaseUrl('postgresql://awcit:awcit@localhost:5433/awcit_test'),
    'postgresql://awcit:awcit@localhost:5433/awcit_test',
  );
  assertTestDatabaseUrl('postgres://awcit@127.0.0.1/awcit_load_test');
});

test('production-shaped URLs are refused', () => {
  for (const url of [
    'postgresql://awcit:awcit@localhost:5433/awcit', // local, but not _test
    'postgresql://awcit:awcit@db.example.com:5432/awcit_test', // _test name, remote host
    'postgresql://awcit:awcit@localhost:5433/awcit_test?host=db.example.com', // redirecting query
    'postgresql://awcit:awcit@localhost:5433/awcit_test_backup', // suffix is not _test
    'not a url',
    '',
  ]) {
    assert.throws(() => assertTestDatabaseUrl(url), /_test|not a valid URL/, url);
  }
});
