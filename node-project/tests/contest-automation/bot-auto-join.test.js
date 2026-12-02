'use strict';

/**
 * NEW IMPLEMENTATION — NODE.JS PROJECT
 * Tests for Automated Bot Auto-Join (bot-auto-join.job.js).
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
const { runBotAutoJoin } = require('../../src/services/contest-automation/bot-auto-join.job');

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

describe('bot-auto-join.job', () => {
  beforeEach(() => {
    const now = Date.now();
    const sessionId = new ObjectId();
    db = {
      sessions: [{
        _id: sessionId,
        name: 'Morning Session',
        status: 'upcoming',
        active: true,
        start_time: new Date(now + 20 * 60000), // starts in 20 min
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
          participants: 10,
          bot_count: 3,
          bot_join_minutes_before: 30, // 20 min left < 30 min → should trigger now
          bots_joined: false,
        },
        {
          _id: new ObjectId(),
          league_session_id: sessionId,
          status: 'upcoming',
          category: 'mega',
          participants: 10,
          bot_count: 2,
          bot_join_minutes_before: 10, // 20 min left > 10 min → should NOT trigger yet
          bots_joined: false,
        },
      ],
      entries: [],
      baskets: [],
      users: [
        { _id: new ObjectId(), name: 'Bot 1', username: 'bot_1', is_test_user: true },
        { _id: new ObjectId(), name: 'Bot 2', username: 'bot_2', is_test_user: true },
        { _id: new ObjectId(), name: 'Bot 3', username: 'bot_3', is_test_user: true },
        { _id: new ObjectId(), name: 'Real User', username: 'real_user', is_test_user: false },
      ],
    };
  });

  test('joins bot_count bots when trigger time is reached, respects spots, and never runs twice', async () => {
    const res1 = await runBotAutoJoin(new Date());
    assert.deepEqual(res1, { contests: 1, bots_joined: 3 });
    assert.equal(db.entries.length, 3);
    assert.equal(db.baskets.length, 3);
    assert.equal(db.contests[0].bots_joined, true);
    assert.equal(db.contests[1].bots_joined, false);

    // Every entry belongs to a bot and has a 3-stock basket with alpha (2x) and beta (1.5x)
    const botIds = new Set(db.users.filter((u) => u.is_test_user).map((u) => String(u._id)));
    db.entries.forEach((e) => assert.ok(botIds.has(String(e.user_id))));
    db.baskets.forEach((b) => {
      assert.equal(b.assets.length, 3);
      const mults = b.multipliers.map((m) => m.multiplier).sort((a, b) => b - a);
      assert.deepEqual(mults, [2, 1.5, 1]);
    });

    // Running again does not double-join
    const res2 = await runBotAutoJoin(new Date());
    assert.deepEqual(res2, { contests: 0, bots_joined: 0 });
    assert.equal(db.entries.length, 3);
  });
});
