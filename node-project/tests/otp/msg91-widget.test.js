'use strict';

/**
 * NEW IMPLEMENTATION — NODE.JS PROJECT
 * MSG91 OTP Widget verification tests (Indian SMS, International SMS, and Gmail/Email OTP).
 */

const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

mongoose.set('bufferCommands', false);

const bcrypt = require('bcryptjs');
const request = require('supertest');
const logger = require('../../src/config/logger');
const config = require('../../src/config/env');
const User = require('../../src/models/user.model');
const Notification = require('../../src/models/notification.model');
const msg91Service = require('../../src/services/msg91.service');
const app = require('../../src/app');

logger.silent = true;
const { ObjectId } = mongoose.Types;

let db;
const same = (a, b) => (a == null && b == null) || String(a) === String(b);
function matches(doc, f = {}) {
  return Object.entries(f).every(([k, c]) => {
    if (k === '$or') return c.some((x) => matches(doc, x));
    const v = doc[k];
    if (c && typeof c === 'object' && !(c instanceof ObjectId) && !(c instanceof Date)) {
      return Object.entries(c).every(([op, arg]) => {
        if (op === '$ne') return !same(v, arg);
        if (op === '$type') return typeof v === 'number';
        if (op === '$regex') return new RegExp(arg).test(String(v ?? ''));
        throw new Error(`unsupported ${op}`);
      });
    }
    return same(v, c);
  });
}
const query = (getRows, one) => {
  let rows = null;
  let sortSpec = null;
  let lim = null;
  const resolve = () => {
    rows = getRows();
    if (sortSpec) {
      const [[key, dir]] = Object.entries(sortSpec);
      rows = [...rows].sort((a, b) => (a[key] > b[key] ? dir : a[key] < b[key] ? -dir : 0));
    }
    if (lim) rows = rows.slice(0, lim);
    return one ? rows[0] || null : rows;
  };
  const q = {
    sort: (s) => { sortSpec = s; return q; }, select: () => q, lean: () => q, limit: (n) => { lim = n; return q; },
    then: (a, b) => Promise.resolve().then(resolve).then(a, b),
  };
  return q;
};
const hydrate = (d) => {
  if (!d) return d;
  Object.defineProperty(d, 'save', { value: async function save() { return this; }, enumerable: false, configurable: true });
  Object.defineProperty(d, 'toObject', { value: function toObject() { return { ...this }; }, enumerable: false, configurable: true });
  return d;
};

User.find = (f) => query(() => db.users.filter((d) => matches(d, f)).map(hydrate));
User.findOne = (f) => query(() => db.users.filter((d) => matches(d, f)).map(hydrate), true);
User.findById = (id) => query(() => db.users.filter((d) => same(d._id, id)).map(hydrate), true);
User.create = async (doc) => { const d = { _id: new ObjectId(), created_at: new Date(), ...doc }; db.users.push(d); return hydrate(d); };
User.updateOne = async (f, u) => { const d = db.users.find((x) => matches(x, f)); if (d) Object.assign(d, u.$set || u); return { matchedCount: d ? 1 : 0 }; };
Notification.countDocuments = async () => 0;

const api = (path, body) => request(app).post(`/api/v1${path}`).send(body);

describe('MSG91 OTP Widget (Indian SMS, International SMS, Gmail OTP)', () => {
  const originalAuthKey = config.MSG91.authKey;

  beforeEach(() => {
    db = { users: [] };
    config.MSG91.authKey = 'test-msg91-auth-key';
  });

  afterEach(() => {
    config.MSG91.authKey = originalAuthKey;
    msg91Service.setHttpPost(null);
  });

  test('returns 503 when MSG91_AUTH_KEY is not configured', async () => {
    config.MSG91.authKey = '';
    const res = await api('/register', {
      name: 'Asha', email: 'asha@gmail.com', mobile: '9876543210', password: 'secret123', access_token: 'jwt-tok',
    });
    assert.equal(res.status, 503);
    assert.match(res.body.message, /MSG91_AUTH_KEY/);
  });

  test('signup with Gmail OTP (MSG91 access_token) sets email_verified_at and hashes password', async () => {
    msg91Service.setHttpPost(async (url, body, opts) => {
      assert.equal(opts.headers.authkey, 'test-msg91-auth-key');
      assert.equal(body['access-token'], 'gmail-jwt-token');
      return { data: { type: 'success', message: 'Asha@gmail.com' } };
    });

    const res = await api('/register', {
      name: 'Asha', email: 'asha@gmail.com', mobile: '9876543210', password: 'secret123', access_token: 'gmail-jwt-token',
    });
    assert.equal(res.status, 200, res.text);
    assert.equal(db.users.length, 1);
    assert.ok(db.users[0].email_verified_at instanceof Date);
    assert.ok(await bcrypt.compare('secret123', db.users[0].password));
  });

  test('signup with Indian and International mobile via MSG91 access_token', async () => {
    msg91Service.setHttpPost(async () => ({ data: { type: 'success', message: '919876543210' } }));
    const resIn = await api('/register', {
      name: 'Indian User', email: 'in@gmail.com', mobile: '9876543210', password: 'secret123', msg91_access_token: 'in-tok',
    });
    assert.equal(resIn.status, 200, resIn.text);
    assert.equal(db.users[0].email_verified_at, null);

    msg91Service.setHttpPost(async () => ({ data: { type: 'success', message: '14155552671' } }));
    const resIntl = await api('/register', {
      name: 'US User', email: 'us@gmail.com', mobile: '+14155552671', password: 'secret123', access_token: 'us-tok',
    });
    assert.equal(resIntl.status, 200, resIntl.text);
  });

  test('rejects mismatched identifier or invalid MSG91 token', async () => {
    msg91Service.setHttpPost(async () => ({ data: { type: 'success', message: 'other@gmail.com' } }));
    let res = await api('/register', {
      name: 'Asha', email: 'asha@gmail.com', mobile: '9876543210', password: 'secret123', access_token: 'tok',
    });
    assert.equal(res.status, 400);
    assert.match(res.body.message, /does not match/);

    msg91Service.setHttpPost(async () => ({ data: { type: 'error', message: 'Invalid Access Token' } }));
    res = await api('/register', {
      name: 'Asha', email: 'asha@gmail.com', mobile: '9876543210', password: 'secret123', access_token: 'bad-tok',
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.otp_invalid, true, 'app asks for a new code');
    assert.equal(db.users.length, 0);
  });

  test('login, set-password, change-email, and /auth/* routes work with Gmail MSG91 access_token', async () => {
    msg91Service.setHttpPost(async () => ({ data: { type: 'success', message: 'asha@gmail.com' } }));
    await api('/auth/register', {
      name: 'Asha', email: 'asha@gmail.com', mobile: '9876543210', password: 'secret123', access_token: 'tok-1',
    });
    assert.equal(db.users.length, 1);

    const loginRes = await api('/login', { email: 'asha@gmail.com', access_token: 'tok-2' });
    assert.equal(loginRes.status, 200, loginRes.text);

    const authLoginRes = await api('/auth/login', { email: 'asha@gmail.com', access_token: 'tok-3' });
    assert.equal(authLoginRes.status, 200, authLoginRes.text);

    const resetRes = await api('/set-password', { email: 'asha@gmail.com', password: 'newpass123', access_token: 'tok-4' });
    assert.equal(resetRes.status, 200, resetRes.text);
    assert.ok(await bcrypt.compare('newpass123', db.users[0].password));

    // change-email always needs proof of the CURRENT mobile: a token for the new email alone is rejected.
    msg91Service.setHttpPost(async () => ({ data: { type: 'success', message: 'newasha@gmail.com' } }));
    const emailOnly = await api('/change-email', {
      user_id: String(db.users[0]._id), new_email: 'newasha@gmail.com', access_token: 'tok-5',
    });
    assert.equal(emailOnly.status, 400, emailOnly.text);
    assert.equal(db.users[0].email, 'asha@gmail.com');

    msg91Service.setHttpPost(async () => ({ data: { type: 'success', message: '919876543210' } }));
    const changeEmailRes = await api('/change-email', {
      user_id: String(db.users[0]._id), new_email: 'newasha@gmail.com', access_token: 'tok-6',
    });
    assert.equal(changeEmailRes.status, 200, changeEmailRes.text);
    assert.equal(db.users[0].email, 'newasha@gmail.com');
    assert.ok(!db.users[0].email_verified_at, 'the new email still has to be verified');

    // check-user finds an account by email (used to return 500)
    const byEmail = await request(app).get('/api/v1/check-user?email=newasha@gmail.com');
    assert.equal(byEmail.status, 200, byEmail.text);
    assert.equal(byEmail.body.exists, true);
    const missing = await request(app).get('/api/v1/check-user?email=nobody@gmail.com');
    assert.equal(missing.status, 404);
    const bad = await request(app).get('/api/v1/check-user?email=a@b');
    assert.equal(bad.status, 422);
  });
});
