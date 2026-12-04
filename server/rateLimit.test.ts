import test from 'node:test';
import assert from 'node:assert/strict';
import { SlidingWindowRateLimiter } from './rateLimit';

test('SlidingWindowRateLimiter allows requests up to cap and blocks excess until window expires', () => {
  const limiter = new SlidingWindowRateLimiter(3, 10_000);
  const t0 = 1_000_000;

  assert.equal(limiter.check('ip:1', t0).allowed, true);
  assert.equal(limiter.check('ip:1', t0 + 1000).allowed, true);
  assert.equal(limiter.check('ip:1', t0 + 2000).allowed, true);

  const blocked = limiter.check('ip:1', t0 + 3000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds >= 7);

  // Different key remains allowed
  assert.equal(limiter.check('ip:2', t0 + 3000).allowed, true);

  // After window passes, key resets cleanly
  assert.equal(limiter.check('ip:1', t0 + 10_500).allowed, true);
});
