'use strict';

/**
 * NEW IMPLEMENTATION — NODE.JS PROJECT
 * Email verification OTP through MSG91 Email: POST /send-email-otp and POST /verify-email.
 * User and OtpVerification are stubbed in memory; the MSG91 HTTP call is stubbed too.
 */

const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

mongoose.set('bufferCommands', false);

const request = require('supertest');
const logger = require('../../src/config/logger');
const config = require('../../src/config/env');
const User = require('../../src/models/user.model');
const OtpVerification = require('../../src/models/otp-verification.model');
const Notification = require('../../src/models/notification.model');
const msg91Service = require('../../src/services/msg91.service');
const app = require('../../src/app');

logger.silent = true;

let users;
let otps;
let sent;

const one = (rows) => {
  const q = { sort: () => q, select: () => q, lean: () => q, then: (a, b) => Promise.resolve(rows[0] || null).then(a, b) };
  return q;
};
const originals = {
  userFindOne: User.findOne, userUpdateOne: User.updateOne,
  otpFindOne: OtpVerification.findOne, otpDeleteMany: OtpVerification.deleteMany,
  otpDeleteOne: OtpVerification.deleteOne, otpCreate: OtpVerification.create,
  otpFindOneAndUpdate: OtpVerification.findOneAndUpdate, notifCount: Notification.countDocuments,
  msg91: { ...config.MSG91 },
};

function setUp() {
  users = [{ _id: 'u1', old_id: 7, name: 'Asha', mobile: '9876543210', email: 'Asha@Gmail.com', email_verified_at: null }];
  otps = [];
  sent = [];
  User.findOne = (f) => one(users.filter((u) => u.old_id === f.old_id));
  User.updateOne = async (f, u) => { Object.assign(users.find((x) => x._id === f._id), u.$set); return {}; };
  OtpVerification.findOne = (f) => {
    const rows = otps.filter((o) => o.mobile === f.mobile && o.purpose === f.purpose && !o.consumed_at && (!f.expires_at || o.expires_at > new Date()));
    return one(rows.reverse());
  };
  OtpVerification.deleteMany = async (f) => { otps = otps.filter((o) => !(o.mobile === f.mobile && o.purpose === f.purpose)); };
  OtpVerification.deleteOne = async (f) => { otps = otps.filter((o) => o._id !== f._id); };
  OtpVerification.create = async (doc) => {
    const r = { _id: otps.length + 1, attempts: 0, consumed_at: null, created_at: new Date(), ...doc };
    r.save = async () => r;
    otps.push(r);
    return r;
  };
  OtpVerification.findOneAndUpdate = async (f, u) => { const r = otps.find((o) => o._id === f._id && !o.consumed_at); if (r) Object.assign(r, u); return r || null; };
  Notification.countDocuments = async () => 0;
  Object.assign(config.MSG91, {
    authKey: 'AK', emailEnabled: true, emailDomain: 'mail.probtrade.com', emailFrom: 'noreply@mail.probtrade.com',
    emailTemplateId: 'TPL-EMAIL', emailOtpVariable: 'otp',
  });
  msg91Service.setHttpPost(async (url, body, opts) => { sent.push({ url, body, opts }); return { data: { status: 'success', hasError: false, data: { unique_id: 'u-1' } } }; });
}

function tearDown() {
  User.findOne = originals.userFindOne;
  User.updateOne = originals.userUpdateOne;
  Object.assign(OtpVerification, {
    findOne: originals.otpFindOne, deleteMany: originals.otpDeleteMany, deleteOne: originals.otpDeleteOne,
    create: originals.otpCreate, findOneAndUpdate: originals.otpFindOneAndUpdate,
  });
  Notification.countDocuments = originals.notifCount;
  Object.assign(config.MSG91, originals.msg91);
  msg91Service.setHttpPost(null);
}

const post = (path, body) => request(app).post(`/api/v1${path}`).send(body);

describe('MSG91 email OTP for email verification', () => {
  beforeEach(setUp);
  afterEach(tearDown);

  test('sends a random 6-digit code by MSG91 Email and verifies the email with it', async () => {
    let res = await post('/send-email-otp', { user_id: '7' });
    assert.equal(res.status, 200, res.text);
    assert.equal(sent.length, 1);
    const body = sent[0].body;
    assert.equal(sent[0].opts.headers.authkey, 'AK');
    assert.equal(body.template_id, 'TPL-EMAIL');
    assert.equal(body.domain, 'mail.probtrade.com');
    assert.equal(body.recipients[0].to[0].email, 'asha@gmail.com');
    const code = body.recipients[0].variables.otp;
    assert.match(code, /^\d{6}$/);

    res = await post('/verify-email', { user_id: '7', otp: '000000' === code ? '111111' : '000000' });
    assert.equal(res.status, 400);
    assert.equal(res.body.otp_invalid, true);
    assert.equal(users[0].email_verified_at, null);

    res = await post('/verify-email', { user_id: '7', otp: code });
    assert.equal(res.status, 200, res.text);
    assert.ok(users[0].email_verified_at instanceof Date);
  });

  test('never accepts the static OTP, and is unavailable until MSG91 email is on', async () => {
    config.MSG91.emailEnabled = false;
    let res = await post('/send-email-otp', { user_id: '7' });
    assert.equal(res.status, 503);
    assert.equal(sent.length, 0);
    res = await post('/verify-email', { user_id: '7', otp: config.OTP_STATIC_CODE });
    assert.equal(res.status, 400);
    assert.equal(users[0].email_verified_at, null);
  });

  test('a failed MSG91 email send returns 502 and keeps no code', async () => {
    msg91Service.setHttpPost(async () => ({ data: { status: 'fail', hasError: true, errors: { domain: 'not verified' } } }));
    const res = await post('/send-email-otp', { user_id: '7' });
    assert.equal(res.status, 502);
    assert.equal(otps.length, 0);
  });

  test('an already verified email and an unknown user are refused', async () => {
    users[0].email_verified_at = new Date();
    assert.equal((await post('/send-email-otp', { user_id: '7' })).status, 409);
    assert.equal((await post('/send-email-otp', { user_id: '99' })).status, 404);
  });

  test('widget access_token verifies only when it proves the email, not the mobile', async () => {
    msg91Service.setHttpPost(async () => ({ data: { type: 'success', message: '919876543210' } }));
    let res = await post('/verify-email', { user_id: '7', access_token: 'tok' });
    assert.equal(res.status, 400);
    assert.equal(users[0].email_verified_at, null);
    msg91Service.setHttpPost(async () => ({ data: { type: 'success', message: 'Asha@gmail.com' } }));
    res = await post('/verify-email', { user_id: '7', access_token: 'tok' });
    assert.equal(res.status, 200, res.text);
    assert.ok(users[0].email_verified_at instanceof Date);
  });
});
