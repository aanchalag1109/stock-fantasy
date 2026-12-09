'use strict';

/**
 * NEW IMPLEMENTATION — NODE.JS PROJECT
 *
 * Feature: Automated Notifications — FCM device tokens
 * Covers device-token.service and the /auth/fcm-token endpoints with the User
 * model stubbed in memory, so no database or network is needed.
 */

const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const User = require('../../src/models/user.model');
const deviceTokens = require('../../src/services/notifications/device-token.service');
const auth = require('../../src/controllers/auth.controller');

const originals = { find: User.find, updateMany: User.updateMany, updateOne: User.updateOne, findOne: User.findOne, findById: User.findById };
let users;

const matches = (doc, filter) => Object.entries(filter).every(([key, cond]) => {
  if (key === '$or') return cond.some((f) => matches(doc, f));
  if (cond && typeof cond === 'object' && '$ne' in cond) return String(doc[key]) !== String(cond.$ne);
  if (Array.isArray(doc[key])) return doc[key].includes(cond);
  return String(doc[key]) === String(cond);
});
// Awaitable like a mongoose query, with .select()/.lean() chaining.
const query = (value) => { const q = { select: () => q, lean: () => q, then: (ok, ko) => Promise.resolve(value).then(ok, ko) }; return q; };

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

function setUp() {
  users = [
    { _id: 'aaaaaaaaaaaaaaaaaaaaaaaa', old_id: 101, fcm_token: null },
    { _id: 'bbbbbbbbbbbbbbbbbbbbbbbb', old_id: 102, fcm_token: 'shared-phone-token' },
  ];
  User.updateMany = async (filter, update) => { users.filter((u) => matches(u, filter)).forEach((u) => Object.assign(u, update.$set)); };
  User.updateOne = async (filter, update) => { const u = users.find((d) => matches(d, filter)); if (u) Object.assign(u, update.$set); };
  User.find = (filter) => query(users.filter((u) => matches(u, filter)));
  User.findOne = (filter) => query(users.find((u) => matches(u, filter)) || null);
  User.findById = (id) => query(users.find((u) => u._id === String(id)) || null);
}
const tearDown = () => Object.assign(User, originals);

describe('device-token.service', () => {
  beforeEach(setUp);
  afterEach(tearDown);

  test('parseToken rejects empty, non-string and whitespace values', () => {
    assert.equal(deviceTokens.parseToken('  abc:DEF_123  '), 'abc:DEF_123');
    assert.equal(deviceTokens.parseToken(''), null);
    assert.equal(deviceTokens.parseToken('has space'), null);
    assert.equal(deviceTokens.parseToken(12345), null);
    assert.equal(deviceTokens.parseToken('x'.repeat(deviceTokens.MAX_TOKEN_LENGTH + 1)), null);
  });

  test('assignToken moves a token from the previous account to the new one', async () => {
    await deviceTokens.assignToken(users[0], 'shared-phone-token');
    assert.equal(users[0].fcm_token, 'shared-phone-token');
    assert.equal(users[1].fcm_token, null);
  });

  test('every device of a user keeps its token; the latest is fcm_token', async () => {
    await deviceTokens.assignToken(users[0], 'phone');
    await deviceTokens.assignToken(users[0], 'tablet');
    await deviceTokens.assignToken(users[0], 'phone'); // same phone logs in again: not duplicated
    assert.deepEqual(users[0].fcm_tokens, ['tablet', 'phone']);
    assert.equal(users[0].fcm_token, 'phone');
    assert.deepEqual(deviceTokens.tokensOf(users[0]), ['tablet', 'phone']);
  });

  test('a legacy single token is kept when a second device is added', async () => {
    await deviceTokens.assignToken(users[1], 'second-device');
    assert.deepEqual(users[1].fcm_tokens, ['shared-phone-token', 'second-device']);
  });

  test('only the latest MAX_DEVICES tokens are kept', async () => {
    for (let i = 0; i < deviceTokens.MAX_DEVICES + 3; i += 1) await deviceTokens.assignToken(users[0], `t${i}`);
    assert.equal(users[0].fcm_tokens.length, deviceTokens.MAX_DEVICES);
    assert.equal(users[0].fcm_tokens[0], 't3');
  });

  test('a shared phone moving accounts leaves the other account\'s devices alone', async () => {
    await deviceTokens.assignToken(users[1], 'ravi-laptop');
    await deviceTokens.assignToken(users[0], 'shared-phone-token');
    assert.deepEqual(users[1].fcm_tokens, ['ravi-laptop']);
    assert.equal(users[1].fcm_token, 'ravi-laptop');
  });

  test('logout on one device removes only that device', async () => {
    await deviceTokens.assignToken(users[0], 'phone');
    await deviceTokens.assignToken(users[0], 'tablet');
    await deviceTokens.clearToken(users[0], 'tablet');
    assert.deepEqual(users[0].fcm_tokens, ['phone']);
    assert.equal(users[0].fcm_token, 'phone');
    await deviceTokens.clearToken(users[0]);
    assert.deepEqual(users[0].fcm_tokens, []);
    assert.equal(users[0].fcm_token, null);
  });

  test('clearToken with a token only clears it while it still matches', async () => {
    await deviceTokens.clearToken(users[1], 'some-other-token');
    assert.equal(users[1].fcm_token, 'shared-phone-token');
    await deviceTokens.clearToken(users[1], 'shared-phone-token');
    assert.equal(users[1].fcm_token, null);
  });
});

describe('POST /api/v1/auth/fcm-token', () => {
  beforeEach(setUp);
  afterEach(tearDown);

  test('accepts the numeric user id returned by the mobile login', async () => {
    const res = mockRes();
    await auth.updateFcmToken({ body: { user_id: '101', fcm_token: 'new-token' } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(users[0].fcm_token, 'new-token');
  });

  test('accepts a Mongo id', async () => {
    const res = mockRes();
    await auth.updateFcmToken({ body: { user_id: 'aaaaaaaaaaaaaaaaaaaaaaaa', fcm_token: 'new-token' } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(users[0].fcm_token, 'new-token');
  });

  test('returns 404 for an unknown user and 400 without a token', async () => {
    const missing = mockRes();
    await auth.updateFcmToken({ body: { user_id: '999', fcm_token: 'new-token' } }, missing);
    assert.equal(missing.statusCode, 404);
    const invalid = mockRes();
    await auth.updateFcmToken({ body: { user_id: '101', fcm_token: '' } }, invalid);
    assert.equal(invalid.statusCode, 400);
  });

  test('remove clears the token on logout', async () => {
    const res = mockRes();
    await auth.removeFcmToken({ body: { user_id: '102', fcm_token: 'shared-phone-token' } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(users[1].fcm_token, null);
  });
});
