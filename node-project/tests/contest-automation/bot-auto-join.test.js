'use strict';

/**
 * NEW IMPLEMENTATION — NODE.JS PROJECT
 * Tests for Gradual / Time-Paced Automated Bot Auto-Join (bot-auto-join.job.js).
 */

const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

mongoose.set('bufferCommands', false);

const LeagueSession = require('../../src/models/league-session.model');
const Contest = require('../../src/models/contest.model');
const ContestEntry = require('../../src/models/contest-entry.model');
const SavedBasket = require('../../src/models/saved-basket.model');
const User = require('../../src/models/user.model');
const logger = require('../../src/config/logger');
const { runBotAutoJoin, buildRandomBasketPayload } = require('../../src/services/contest-automation/bot-auto-join.job');
const { checkBasket } = require('../../src/services/session-assets.service');

logger.silent = true;
const { ObjectId } = mongoose.Types;

let db;
const same = (a, b) => (a == null && b == null) || String(a) === String(b);
function matches(doc, f = {}) {
  return Object.entries(f).every(([k, c]) => {
    const v = doc[k];
    if (c && typeof c === 'object' && !(c instanceof ObjectId) && !(c instanceof Date)) {
      return Object.entries(c).every(([op, arg]) => {
        if (op === '$ne') return !same(v, arg);
        if (op === '$gt') return v != null && new Date(v) > new Date(arg);
        if (op === '$in') return arg.some((a) => same(v, a));
        throw new Error(`unsupported ${op}`);
      });
    }
    return same(v, c);
  });
}
const query = (getRows, one) => {
  const resolve = () => { const rows = getRows(); return one ? rows[0] || null : rows; };
  const q = { select: () => q, lean: () => q, then: (a, b) => Promise.resolve().then(resolve).then(a, b) };
  return q;
};

[[LeagueSession, 'sessions'], [Contest, 'contests'], [ContestEntry, 'entries'], [SavedBasket, 'baskets'], [User, 'users']].forEach(([M, name]) => {
  M.find = (f) => query(() => db[name].filter((d) => matches(d, f)));
  M.create = async (doc) => { const d = { _id: new ObjectId(), created_at: new Date(), ...doc }; db[name].push(d); return d; };
  M.updateOne = async (f, u) => { const d = db[name].find((x) => matches(x, f)); if (d) Object.assign(d, u.$set || u); return { matchedCount: d ? 1 : 0 }; };
});

describe('bot-auto-join.job (time-paced slow-then-fast)', () => {
  let startTime;

  beforeEach(() => {
    startTime = new Date(Date.now() + 30 * 60000); // starts at T+30m
    const sessionId = new ObjectId();
    db = {
      sessions: [{
        _id: sessionId,
        name: 'Morning Session',
        status: 'upcoming',
        active: true,
        start_time: startTime,
        max_stocks: 3,
        assets: [
          { asset_symbol: 'RELIANCE', category_id: 'c1', category_name: 'Large Cap' },
          { asset_symbol: 'TCS', category_id: 'c1', category_name: 'Large Cap' },
          { asset_symbol: 'INFY', category_id: 'c2', category_name: 'IT' },
          { asset_symbol: 'HDFCBANK', category_id: 'c3', category_name: 'Banking' },
        ],
      }],
      contests: [
        {
          _id: new ObjectId(),
          league_session_id: sessionId,
          status: 'upcoming',
          category: 'mega',
          participants: 20,
          bot_count: 10,
          bot_join_minutes_before: 30,
          bots_joined: false,
        },
      ],
      entries: [],
      baskets: [],
      users: [
        ...Array.from({ length: 12 }, (_, i) => ({
          _id: new ObjectId(), name: `Bot ${i + 1}`, username: `bot_${i + 1}`, is_test_user: true,
        })),
        { _id: new ObjectId(), name: 'Real User', username: 'real_user', is_test_user: false },
      ],
    };
  });

  test('joins gradually across the window without dumping at once, and finishes before start', async () => {
    // 35 min before start → before trigger window → 0 bots
    const before = await runBotAutoJoin(new Date(startTime.getTime() - 35 * 60000));
    assert.deepEqual(before, { contests: 0, bots_joined: 0 });

    // 25 min before start (5/30 = 16.7% of window) → 2 of 10 bots
    const early = await runBotAutoJoin(new Date(startTime.getTime() - 25 * 60000));
    assert.equal(early.bots_joined, 2);
    assert.equal(db.contests[0].bots_joined, false);

    // 15 min before start (15/30 = 50% of window) → 5 total (3 more)
    const mid = await runBotAutoJoin(new Date(startTime.getTime() - 15 * 60000));
    assert.equal(mid.bots_joined, 3);
    assert.equal(db.entries.length, 5);
    assert.equal(db.contests[0].bots_joined, false);

    // 5 min before start (25/30 = 83.3% of window) → 8 total (3 more)
    const late = await runBotAutoJoin(new Date(startTime.getTime() - 5 * 60000));
    assert.equal(late.bots_joined, 3);
    assert.equal(db.entries.length, 8);
    assert.equal(db.contests[0].bots_joined, false);

    // 10 sec before start (within the final flush window) → finishes remaining bots (2 more → 10/10) and marks bots_joined = true
    const final = await runBotAutoJoin(new Date(startTime.getTime() - 10 * 1000));
    assert.equal(final.bots_joined, 2);
    assert.equal(db.entries.length, 10);
    assert.equal(db.contests[0].bots_joined, true);

    // Every entry belongs to a bot and has a 3-stock basket with alpha (2x) and beta (1.5x)
    const botIds = new Set(db.users.filter((u) => u.is_test_user).map((u) => String(u._id)));
    db.entries.forEach((e) => assert.ok(botIds.has(String(e.user_id))));
    db.baskets.forEach((b) => {
      assert.equal(b.assets.length, 3);
      const mults = b.multipliers.map((m) => m.multiplier).sort((a, b) => b - a);
      assert.deepEqual(mults, [2, 1.5, 1]);
    });

    // Running again does not double-join
    const after = await runBotAutoJoin(new Date(startTime.getTime() - 5 * 1000));
    assert.deepEqual(after, { contests: 0, bots_joined: 0 });
    assert.equal(db.entries.length, 10);
  });

  test('fills every bot when 30 s ticks land exactly on the session start (no tick inside the last 15 s)', async () => {
    // Old 15 s flush left bot_count x 30 s / 30 m = 1/60 of the bots out, so use 120 bots (2 missing)
    for (let i = 0; i < 110; i += 1) db.users.push({ _id: new ObjectId(), name: `Extra bot ${i}`, is_test_user: true });
    db.contests[0].bot_count = 120;
    db.contests[0].participants = 122;
    // 2 real baskets already in the contest; they must not eat into the bot quota
    const real = db.users.find((u) => !u.is_test_user);
    db.entries.push({ _id: new ObjectId(), user_id: real._id, contest_id: db.contests[0]._id });
    db.entries.push({ _id: new ObjectId(), user_id: real._id, contest_id: db.contests[0]._id });
    // Ticks every 30 s from T-30m up to T-30 s; the tick at T is skipped because start_time > now is false
    for (let t = 30 * 60; t >= 30; t -= 30) {
      await runBotAutoJoin(new Date(startTime.getTime() - t * 1000));
    }
    const botIds = new Set(db.users.filter((u) => u.is_test_user).map((u) => String(u._id)));
    assert.equal(db.entries.filter((e) => botIds.has(String(e.user_id))).length, 120);
    assert.equal(db.entries.length, 122);
    assert.equal(db.contests[0].bots_joined, true);
  });

  test('contest created inside the X-minutes-before window paces from created_at instead of dumping at creation', async () => {
    // Contest created at startTime - 10m with default 30m-before setting
    db.contests[0].created_at = new Date(startTime.getTime() - 10 * 60000);
    const atCreation = await runBotAutoJoin(new Date(startTime.getTime() - 10 * 60000));
    assert.equal(atCreation.bots_joined, 0, '0 bots at exact moment of contest creation');
    const halfway = await runBotAutoJoin(new Date(startTime.getTime() - 5 * 60000));
    assert.equal(halfway.bots_joined, 5, '50% halfway through remaining window');
  });

  test('respects exact bot_join_at and session user_joining_start_time', async () => {
    db.sessions[0].user_joining_start_time = new Date(startTime.getTime() - 15 * 60000); // reg opens T-15m
    db.contests[0].bot_join_minutes_before = 30; // would be T-30m, but clamped to reg open T-15m

    const beforeReg = await runBotAutoJoin(new Date(startTime.getTime() - 20 * 60000));
    assert.deepEqual(beforeReg, { contests: 0, bots_joined: 0 });

    db.contests[0].bot_join_at = new Date(startTime.getTime() - 10 * 60000); // exact time T-10m
    const beforeExact = await runBotAutoJoin(new Date(startTime.getTime() - 12 * 60000));
    assert.deepEqual(beforeExact, { contests: 0, bots_joined: 0 });

    const atExact = await runBotAutoJoin(new Date(startTime.getTime() - 9 * 60000));
    assert.ok(atExact.bots_joined >= 1);
  });

  test('buildRandomBasketPayload enforces min_select, max_select, exact total, and no duplicate stocks', () => {
    const session = {
      max_stocks: 7,
      categories: [
        { category_id: 'cat1', category_name: 'Catalysts', min_assets: 1, max_assets: 2 },
        { category_id: 'cat2', category_name: 'Core', min_assets: 2, max_assets: 4 },
        { category_id: 'cat3', category_name: 'Momentum', min_assets: 1, max_assets: 3 },
      ],
      assets: [
        { asset_symbol: 'CAT_A', category_id: 'cat1', category_name: 'Catalysts' },
        { asset_symbol: 'CAT_B', category_id: 'cat1', category_name: 'Catalysts' },
        { asset_symbol: 'CAT_C', category_id: 'cat1', category_name: 'Catalysts' },
        { asset_symbol: 'CAT_D', category_id: 'cat1', category_name: 'Catalysts' },
        { asset_symbol: 'CAT_D', category_id: 'cat1', category_name: 'Catalysts' }, // duplicate in pool
        { asset_symbol: 'CORE_A', category_id: 'cat2', category_name: 'Core' },
        { asset_symbol: 'CORE_B', category_id: 'cat2', category_name: 'Core' },
        { asset_symbol: 'CORE_C', category_id: 'cat2', category_name: 'Core' },
        { asset_symbol: 'CORE_D', category_id: 'cat2', category_name: 'Core' },
        { asset_symbol: 'CORE_E', category_id: 'cat2', category_name: 'Core' },
        { asset_symbol: 'MOM_A', category_id: 'cat3', category_name: 'Momentum' },
        { asset_symbol: 'MOM_B', category_id: 'cat3', category_name: 'Momentum' },
        { asset_symbol: 'MOM_C', category_id: 'cat3', category_name: 'Momentum' },
        { asset_symbol: 'MOM_D', category_id: 'cat3', category_name: 'Momentum' },
      ],
    };

    for (let i = 0; i < 50; i += 1) {
      const { assets, multipliers } = buildRandomBasketPayload(session, session.max_stocks);
      assert.equal(assets.length, 7);
      assert.equal(multipliers.length, 7);
      const uniqueSymbols = new Set(assets.map((a) => a.symbol));
      assert.equal(uniqueSymbols.size, 7);
      assert.deepEqual(checkBasket(session, assets), []);
    }
  });

  test('runBotAutoJoin creates baskets respecting session category limits', async () => {
    db.sessions[0].max_stocks = 7;
    db.sessions[0].categories = [
      { category_id: 'c1', category_name: 'Large Cap', min_assets: 2, max_assets: 3 },
      { category_id: 'c2', category_name: 'Catalysts', min_assets: 1, max_assets: 2 },
      { category_id: 'c3', category_name: 'Banking', min_assets: 2, max_assets: 3 },
    ];
    db.sessions[0].assets = [
      { asset_symbol: 'RELIANCE', category_id: 'c1', category_name: 'Large Cap' },
      { asset_symbol: 'TCS', category_id: 'c1', category_name: 'Large Cap' },
      { asset_symbol: 'HDFC', category_id: 'c1', category_name: 'Large Cap' },
      { asset_symbol: 'LT', category_id: 'c1', category_name: 'Large Cap' },
      { asset_symbol: 'CAT1', category_id: 'c2', category_name: 'Catalysts' },
      { asset_symbol: 'CAT2', category_id: 'c2', category_name: 'Catalysts' },
      { asset_symbol: 'CAT3', category_id: 'c2', category_name: 'Catalysts' },
      { asset_symbol: 'CAT4', category_id: 'c2', category_name: 'Catalysts' },
      { asset_symbol: 'HDFCBANK', category_id: 'c3', category_name: 'Banking' },
      { asset_symbol: 'ICICIBANK', category_id: 'c3', category_name: 'Banking' },
      { asset_symbol: 'SBIN', category_id: 'c3', category_name: 'Banking' },
      { asset_symbol: 'AXISBANK', category_id: 'c3', category_name: 'Banking' },
    ];

    const res = await runBotAutoJoin(new Date(startTime.getTime() - 10 * 1000));
    assert.equal(res.bots_joined, 10);
    assert.equal(db.baskets.length, 10);
    db.baskets.forEach((b) => {
      assert.equal(b.assets.length, 7);
      assert.deepEqual(checkBasket(db.sessions[0], b.assets), []);
    });
  });
});
