'use strict';

/**
 * NEW IMPLEMENTATION — NODE.JS PROJECT
 * Tests for usernames (validation, bad-word filter, auto-generation, edit),
 * public profiles (safe fields only), and bot username conversion.
 */

const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

mongoose.set('bufferCommands', false);

const request = require('supertest');
const logger = require('../../src/config/logger');
const config = require('../../src/config/env');
const User = require('../../src/models/user.model');
const OtpVerification = require('../../src/models/otp-verification.model');
const ContestEntry = require('../../src/models/contest-entry.model');
const Transaction = require('../../src/models/transaction.model');
const Contest = require('../../src/models/contest.model');
const LeagueSession = require('../../src/models/league-session.model');
const SavedBasket = require('../../src/models/saved-basket.model');
const Notification = require('../../src/models/notification.model');
const usernameService = require('../../src/services/username.service');
const app = require('../../src/app');

logger.silent = true;
config.SMS.enabled = false;
const OTP = config.OTP_STATIC_CODE;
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
        if (op === '$gt') return v != null && v > arg;
        if (op === '$type') return typeof v === 'number';
        if (op === '$in') return arg.some((a) => same(v, a));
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
  const resolve = () => {
    rows = getRows();
    if (sortSpec) {
      const [[key, dir]] = Object.entries(sortSpec);
      rows = [...rows].sort((a, b) => (a[key] > b[key] ? dir : a[key] < b[key] ? -dir : 0));
    }
    return one ? rows[0] || null : rows;
  };
  const q = {
    sort: (s) => { sortSpec = s; return q; }, select: () => q, lean: () => q, limit: () => q,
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

[[User, 'users'], [OtpVerification, 'otps']].forEach(([M, name]) => {
  M.find = (f) => query(() => db[name].filter((d) => matches(d, f)).map(hydrate));
  M.findOne = (f) => query(() => db[name].filter((d) => matches(d, f)).map(hydrate), true);
  M.findById = (id) => query(() => db[name].filter((d) => same(d._id, id)).map(hydrate), true);
  M.create = async (doc) => { const d = { _id: new ObjectId(), created_at: new Date(), consumed_at: null, attempts: 0, ...doc }; db[name].push(d); return hydrate(d); };
  M.updateOne = async (f, u) => { const d = db[name].find((x) => matches(x, f)); if (d) Object.assign(d, u.$set || u); return { matchedCount: d ? 1 : 0 }; };
  M.deleteMany = async (f) => { db[name] = db[name].filter((x) => !matches(x, f)); return {}; };
  M.deleteOne = async (f) => { db[name] = db[name].filter((x) => !matches(x, f)); return {}; };
  M.findOneAndUpdate = (f, u) => {
    const run = async () => {
      const d = db[name].find((x) => matches(x, f));
      if (!d) return null;
      Object.assign(d, u.$set || u);
      return { ...d };
    };
    return { lean: run, then: (a, b) => run().then(a, b) };
  };
});
ContestEntry.countDocuments = async (f) => db.entries.filter((e) => matches(e, f)).length;
ContestEntry.find = (f) => query(() => db.entries.filter((e) => matches(e, f)).map(hydrate));
Transaction.find = (f) => query(() => db.transactions.filter((t) => matches(t, f)).map(hydrate));
Contest.find = (f) => query(() => (db.contests || []).filter((c) => matches(c, f)).map(hydrate));
LeagueSession.find = (f) => query(() => (db.sessions || []).filter((s) => matches(s, f)).map(hydrate));
SavedBasket.find = (f) => query(() => (db.baskets || []).filter((b) => matches(b, f)).map(hydrate));
Notification.countDocuments = async () => 0;

const api = (path, body) => request(app).post(`/api/v1${path}`).send(body);

describe('username validation & bad-word filter', () => {
  test('blocks bad words, leet-speak bypasses, separator bypasses, and reserved words', () => {
    assert.match(usernameService.validateUsername('fuck_you'), /inappropriate/);
    assert.match(usernameService.validateUsername('f_u_c_k_12'), /inappropriate/);
    assert.match(usernameService.validateUsername('sh1t_trader'), /inappropriate/);
    assert.match(usernameService.validateUsername('chutiya_99'), /inappropriate/);
    assert.match(usernameService.validateUsername('madarchod'), /inappropriate/);
    assert.match(usernameService.validateUsername('superadmin'), /reserved/);
    assert.match(usernameService.validateUsername('probtrade'), /reserved/);
    assert.equal(usernameService.validateUsername('raj_thapar_07'), null);
    assert.equal(usernameService.validateUsername('vikram.vyas'), null);
  });
});

describe('signup, edit username, check-username, and public profile', () => {
  beforeEach(() => { db = { users: [], otps: [], entries: [], transactions: [], contests: [], sessions: [], baskets: [] }; });

  test('signup auto-generates a username when omitted and rejects bad words before consuming OTP', async () => {
    await api('/send-otp', { mobile: '9876543210', purpose: 'signup' });

    const badRes = await api('/register', {
      name: 'Asha', email: 'asha@x.com', mobile: '9876543210', otp: OTP, password: 'secret123', username: 'sh1t_user',
    });
    assert.equal(badRes.status, 400);
    assert.match(badRes.body.errors.username[0], /inappropriate/);
    assert.equal(db.users.length, 0);

    const okRes = await api('/register', {
      name: 'Raj Thapar', email: 'raj@x.com', mobile: '9876543210', otp: OTP, password: 'secret123',
    });
    assert.equal(okRes.status, 200, okRes.text);
    assert.equal(okRes.body.user.username, 'raj_thapar');
  });

  test('check-username and update-profile enforce uniqueness and bad-word rules', async () => {
    await api('/send-otp', { mobile: '9876543210', purpose: 'signup' });
    await api('/register', {
      name: 'Asha', email: 'asha@x.com', mobile: '9876543210', otp: OTP, password: 'secret123', username: 'asha_pro',
    });
    const uid = String(db.users[0].old_id);

    const avail = await request(app).get('/api/v1/check-username?username=asha_new');
    assert.equal(avail.status, 200);
    assert.equal(avail.body.available, true);

    const taken = await request(app).get('/api/v1/check-username?username=asha_pro');
    assert.equal(taken.status, 409);

    const badEdit = await request(app).post('/api/v1/update-profile')
      .field('user_id', uid).field('name', 'Asha').field('email', 'asha@x.com').field('mobile', '9876543210')
      .field('username', 'bhenchod_1');
    assert.equal(badEdit.status, 422);

    const goodEdit = await request(app).post('/api/v1/update-profile')
      .field('user_id', uid).field('name', 'Asha').field('email', 'asha@x.com').field('mobile', '9876543210')
      .field('username', 'asha_trader');
    assert.equal(goodEdit.status, 200, goodEdit.text);
    assert.equal(goodEdit.body.user.username, 'asha_trader');
  });

  test('public profile returns safe public fields only and never exposes private fields', async () => {
    const uId = new ObjectId();
    db.users.push({
      _id: uId,
      old_id: 42,
      name: 'Kapil Sanghavi',
      username: 'kapil_sanghavi',
      email: 'kapil@secret.com',
      mobile: '9999988888',
      deposit_balance: 5000,
      winnings_balance: 2500,
      aadhar: '123412341234',
      pan: 'ABCDE1234F',
      portfolio_score: 120,
      profile_image: 'uploads/profiles/kapil.jpg',
      created_at: new Date('2026-01-01T00:00:00Z'),
    });
    const sessId = new ObjectId();
    const contestId = new ObjectId();
    const contest2Id = new ObjectId();
    const b1Id = new ObjectId();
    const e1Id = new ObjectId();
    db.sessions.push({ _id: sessId, old_id: 595, name: 'Test us' });
    db.contests.push(
      { _id: contestId, old_id: 1170, category: 'mega', league_session_id: sessId },
      { _id: contest2Id, old_id: 1171, category: 'mega', league_session_id: 's2' },
    );
    db.baskets.push({ _id: b1Id, serial_no: 'B1' });
    db.entries.push(
      { _id: e1Id, old_id: 901, user_id: uId, contest_id: contestId, session_id: sessId, basket_id: b1Id, rank: 1, prize_amount: 0 },
      { _id: new ObjectId(), user_id: 42, contest_id: contest2Id, session_id: 's2', prize_amount: 0 },
    );
    db.transactions.push(
      { _id: new ObjectId(), user_id: uId, contest_id: 1170, entry_id: e1Id, basket_id: b1Id, basket_serial_no: 'B1', type: 'winnings', status: 'success', amount: 32, created_at: new Date('2026-12-03T14:32:00Z') },
      { _id: new ObjectId(), user_id: 42, contest_id: 1171, type: 'winnings', status: 'success', amount: 16, created_at: new Date('2026-12-03T14:30:00Z') },
    );

    const res = await request(app).get('/api/v1/profile/public/kapil_sanghavi');
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.profile.username, 'kapil_sanghavi');
    assert.equal(res.body.profile.name, 'Kapil Sanghavi');
    assert.equal(res.body.profile.country_code, 'IN');
    assert.equal(res.body.profile.contests_joined, 2);
    assert.equal(res.body.profile.total_contests_joined, 2);
    assert.equal(res.body.profile.contests_won, 2);
    assert.equal(res.body.profile.total_contests_won, 2);
    assert.equal(res.body.profile.total_seasons_played, 2);
    assert.equal(res.body.profile.total_winnings, 48);
    assert.ok(res.body.profile.member_since);
    assert.equal(res.body.profile.mobile, undefined);
    assert.equal(res.body.profile.email, undefined);
    assert.equal(res.body.profile.deposit_balance, undefined);
    assert.equal(res.body.profile.aadhar, undefined);
    assert.equal(res.body.profile.pan, undefined);

    const notFound = await request(app).get('/api/v1/profile/public/no_such_user_xyz');
    assert.equal(notFound.status, 404);

    const byId = await request(app).get('/api/v1/public-profile/42');
    assert.equal(byId.status, 200);
    assert.equal(byId.body.profile.username, 'kapil_sanghavi');

    const recentRes = await request(app).get('/api/v1/winners?type=recent');
    assert.equal(recentRes.status, 200, recentRes.text);
    assert.equal(recentRes.body.success, true);
    assert.equal(recentRes.body.winners.length, 2);
    assert.deepEqual(
      {
        user_id: recentRes.body.winners[0].user_id,
        username: recentRes.body.winners[0].username,
        amount: recentRes.body.winners[0].amount,
        rank: recentRes.body.winners[0].rank,
        contest_id: recentRes.body.winners[0].contest_id,
        contest_name: recentRes.body.winners[0].contest_name,
        session_id: recentRes.body.winners[0].session_id,
        session_name: recentRes.body.winners[0].session_name,
        basket_serial_no: recentRes.body.winners[0].basket_serial_no,
      },
      {
        user_id: 42,
        username: 'kapil_sanghavi',
        amount: 32,
        rank: 1,
        contest_id: 1170,
        contest_name: 'Mega',
        session_id: 595,
        session_name: 'Test us',
        basket_serial_no: 'B1',
      },
    );

    const topRes = await request(app).get('/api/v1/winners?type=top');
    assert.equal(topRes.status, 200, topRes.text);
    assert.equal(topRes.body.winners.length, 1);
    assert.match(topRes.body.winners[0].profile_image, /\/uploads\/profiles\/kapil\.jpg$/);
    assert.deepEqual({ ...topRes.body.winners[0], profile_image: 'ok' }, {
      user_id: 42,
      username: 'kapil_sanghavi',
      name: 'Kapil Sanghavi',
      profile_image: 'ok',
      total_winnings: 48,
      contests_won: 2,
      rank: 1,
    });

    // Bot public profile returns consistent realistic stats + win_rate + country_code
    const botId = new ObjectId();
    db.users.push({
      _id: botId,
      old_id: 777,
      name: 'Rohan Desai',
      username: 'rohan_desai_21',
      is_test_user: true,
      created_at: new Date('2025-11-15T00:00:00Z'),
    });
    const botRes1 = await request(app).get('/api/v1/profile/public/rohan_desai_21');
    const botRes2 = await request(app).get('/api/v1/profile/public/rohan_desai_21');
    assert.equal(botRes1.status, 200);
    assert.deepEqual(botRes1.body.profile, botRes2.body.profile, 'bot profile must stay consistent across views');
    assert.equal(botRes1.body.profile.country_code, 'IN');
    assert.ok(botRes1.body.profile.total_seasons_played >= 3 && botRes1.body.profile.total_seasons_played <= 40);
    assert.ok(botRes1.body.profile.total_contests_joined >= botRes1.body.profile.total_seasons_played);
    assert.ok(botRes1.body.profile.total_contests_won >= 1);
    assert.ok(botRes1.body.profile.win_rate > 0);

    // Signup and profile update block usernames already taken by bots or real users (case-insensitive)
    await api('/send-otp', { mobile: '9876543211', purpose: 'signup' });
    const dupBotSignup = await api('/register', {
      name: 'New User', email: 'new@x.com', mobile: '9876543211', otp: OTP, password: 'secret123', username: 'Rohan_Desai_21',
    });
    assert.equal(dupBotSignup.status, 409);

    const dupUpdate = await request(app).post('/api/v1/update-profile')
      .field('user_id', '42').field('name', 'Kapil Sanghavi').field('email', 'kapil@secret.com').field('mobile', '9999988888')
      .field('username', 'Rohan_Desai_21');
    assert.equal(dupUpdate.status, 409);
  });

  test('public profile deduplicates duplicate/orphan winnings transactions so win_rate never exceeds 100%', async () => {
    const uId = new ObjectId();
    db.users.push({ _id: uId, old_id: 99, name: 'Praveen', username: 'praveen_p17', mobile: '9111122222' });
    const c1 = new ObjectId();
    const e1 = new ObjectId();
    const e2 = new ObjectId();
    db.contests.push({ _id: c1, old_id: 2001 });
    db.entries.push(
      { _id: e1, user_id: uId, contest_id: c1, session_id: 's1', prize_amount: 0 },
      { _id: e2, user_id: uId, contest_id: new ObjectId(), session_id: 's2', prize_amount: 0 },
    );
    db.transactions.push(
      { _id: new ObjectId(), user_id: uId, contest_id: 2001, entry_id: e1, type: 'winnings', status: 'success', amount: 20 },
      { _id: new ObjectId(), user_id: uId, contest_id: 2001, entry_id: e1, type: 'winnings', status: 'success', amount: 20 },
      { _id: new ObjectId(), user_id: uId, contest_id: 9999, type: 'winnings', status: 'success', amount: 50 },
    );
    const res = await request(app).get('/api/v1/public-profile/praveen_p17');
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.profile.contests_joined, 2);
    assert.equal(res.body.profile.contests_won, 1);
    assert.equal(res.body.profile.win_rate, 50);
  });

  test('public profile counts distinct non-cancelled contests (multiple baskets = 1 contest, cancelled excluded)', async () => {
    const uId = new ObjectId();
    db.users.push({ _id: uId, old_id: 5057, name: 'Ram Sharma', username: 'ram_sharma', mobile: '9549965444' });
    const c1 = new ObjectId();
    const c2 = new ObjectId();
    const cCancelled = new ObjectId();
    db.contests.push(
      { _id: c1, old_id: 1164, status: 'completed', league_session_id: 's1' },
      { _id: c2, old_id: 1165, status: 'completed', league_session_id: 's1' },
      { _id: cCancelled, old_id: 1166, status: 'cancelled', league_session_id: 's_cancelled' },
    );
    const e1a = new ObjectId();
    const e1b = new ObjectId();
    db.entries.push(
      { _id: e1a, user_id: uId, contest_id: c1, session_id: 's1', prize_amount: 0 },
      { _id: e1b, user_id: uId, contest_id: 1164, session_id: 's1', prize_amount: 0 },
      { _id: new ObjectId(), user_id: uId, contest_id: c2, session_id: 's1', prize_amount: 0 },
      { _id: new ObjectId(), user_id: uId, contest_id: cCancelled, session_id: 's_cancelled', prize_amount: 0 },
    );
    db.transactions.push(
      { _id: new ObjectId(), user_id: uId, contest_id: 1164, entry_id: e1a, type: 'winnings', status: 'success', amount: 20 },
      { _id: new ObjectId(), user_id: uId, contest_id: 1164, entry_id: e1b, type: 'winnings', status: 'success', amount: 20 },
    );
    const res = await request(app).get('/api/v1/public-profile/ram_sharma');
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.profile.contests_joined, 2);
    assert.equal(res.body.profile.total_contests_joined, 2);
    assert.equal(res.body.profile.contests_won, 1);
    assert.equal(res.body.profile.total_contests_won, 1);
    assert.equal(res.body.profile.total_seasons_played, 1);
    assert.equal(res.body.profile.win_rate, 50);
  });

  test('public profile skips contests marked completed without results (session never priced)', async () => {
    const uId = new ObjectId();
    db.users.push({ _id: uId, old_id: 5058, name: 'Praveen Test', username: 'praveen_test', mobile: '9549965445' });
    const cDone = new ObjectId();
    const cNoResult = new ObjectId();
    db.contests.push(
      { _id: cDone, old_id: 1185, status: 'completed', is_calculated: true, league_session_id: 's614' },
      { _id: cNoResult, old_id: 1176, status: 'completed', is_calculated: false, league_session_id: 's612' },
    );
    const eDone = new ObjectId();
    db.entries.push(
      { _id: eDone, user_id: uId, contest_id: cDone, session_id: 's614', rank: 4, prize_amount: 0 },
      { _id: new ObjectId(), user_id: uId, contest_id: cNoResult, session_id: 's612', rank: null, prize_amount: 0 },
    );
    db.transactions.push(
      { _id: new ObjectId(), user_id: uId, contest_id: 1185, entry_id: eDone, type: 'winnings', status: 'success', amount: 20 },
    );
    const res = await request(app).get('/api/v1/public-profile/praveen_test');
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.profile.contests_joined, 1);
    assert.equal(res.body.profile.total_seasons_played, 2);
    assert.equal(res.body.profile.contests_won, 1);
    assert.equal(res.body.profile.win_rate, 100);
  });

  test('public profile counts a session with an unpriced contest but not one where every contest was cancelled', async () => {
    const uId = new ObjectId();
    db.users.push({ _id: uId, old_id: 5059, name: 'Session Rule', username: 'session_rule', mobile: '9549965446' });
    const cDone = new ObjectId();
    const cNoResult = new ObjectId();
    const cCancelled = new ObjectId();
    db.contests.push(
      { _id: cDone, old_id: 2185, status: 'completed', is_calculated: true, league_session_id: 't614' },
      { _id: cNoResult, old_id: 2176, status: 'completed', is_calculated: false, league_session_id: 't612' },
      { _id: cCancelled, old_id: 2120, status: 'cancelled', is_calculated: true, league_session_id: 't582' },
    );
    db.entries.push(
      { _id: new ObjectId(), user_id: uId, contest_id: cDone, session_id: 't614', rank: 40, prize_amount: 0 },
      { _id: new ObjectId(), user_id: uId, contest_id: cNoResult, session_id: 't612', rank: null, prize_amount: 0 },
      { _id: new ObjectId(), user_id: uId, contest_id: cCancelled, session_id: 't582', rank: null, prize_amount: 0 },
    );
    const res = await request(app).get('/api/v1/public-profile/session_rule');
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.profile.total_seasons_played, 2);
    assert.equal(res.body.profile.contests_joined, 1);
    assert.equal(res.body.profile.contests_won, 0);
  });

  test('public profile scales unlinked legacy winnings transactions by distinct contests so multi-entry users stay accurate', async () => {
    const uId = new ObjectId();
    db.users.push({ _id: uId, old_id: 519, name: 'Radhe Radhe', username: 'radhe_radhe', mobile: '9111133333' });
    const c1 = new ObjectId();
    const c2 = new ObjectId();
    db.contests.push(
      { _id: c1, old_id: 3001, status: 'completed', league_session_id: 's1' },
      { _id: c2, old_id: 3002, status: 'completed', league_session_id: 's1' },
    );
    db.entries.push(
      { _id: new ObjectId(), user_id: uId, contest_id: c1, session_id: 's1', prize_amount: 0 },
      { _id: new ObjectId(), user_id: uId, contest_id: c1, session_id: 's1', prize_amount: 0 },
      { _id: new ObjectId(), user_id: uId, contest_id: c1, session_id: 's1', prize_amount: 0 },
      { _id: new ObjectId(), user_id: uId, contest_id: c2, session_id: 's1', prize_amount: 0 },
      { _id: new ObjectId(), user_id: uId, contest_id: c2, session_id: 's1', prize_amount: 0 },
      { _id: new ObjectId(), user_id: uId, contest_id: c2, session_id: 's1', prize_amount: 0 },
    );
    db.transactions.push(
      { _id: new ObjectId(), user_id: uId, contest_id: null, entry_id: null, type: 'winnings', status: 'success', amount: 35 },
      { _id: new ObjectId(), user_id: uId, contest_id: null, entry_id: null, type: 'winnings', status: 'success', amount: 19 },
      { _id: new ObjectId(), user_id: uId, contest_id: null, entry_id: null, type: 'winnings', status: 'success', amount: 35 },
    );
    const res = await request(app).get('/api/v1/public-profile/radhe_radhe');
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.profile.contests_joined, 2);
    assert.equal(res.body.profile.contests_won, 1);
    assert.equal(res.body.profile.win_rate, 50);
  });
});
