import assert from 'node:assert/strict';
import test from 'node:test';
import { safeFailure } from './errors.js';

test('safeFailure redacts bearer and named credentials in common formats', () => {
  const samples = [
    'Authorization: Bearer abc.def-123',
    'request failed with bearer abc.def-123',
    'api_key=super-secret',
    '"access_token":"super-secret"',
    'https://example.test/path?token=super-secret&x=1'
  ];
  for (const sample of samples) {
    const result = safeFailure(new Error(sample));
    assert.doesNotMatch(result, /abc\.def-123|super-secret/);
    assert.match(result, /\[redacted\]/);
  }
});
