'use strict';

/**
 * NEW IMPLEMENTATION — NODE.JS PROJECT
 *
 * Feature: Automated Bot Auto-Join
 * Purpose: Automatically join `bot_count` bots (users with `is_test_user: true`) into upcoming
 *          contests when `now >= bot_join_at` (or `session.start_time - bot_join_minutes_before`).
 *          Runs under a lease lock in `src/scheduler.js` alongside the other contest automation jobs.
 */

const LeagueSession = require('../../models/league-session.model');
const Contest = require('../../models/contest.model');
const ContestEntry = require('../../models/contest-entry.model');
const SavedBasket = require('../../models/saved-basket.model');
const User = require('../../models/user.model');
const logger = require('../../config/logger');
const { keysOf } = require('../../helpers/mobile-compat');
const formats = require('../contest-formats');

function triggerTimeFor(contest, session) {
  if (contest.bot_join_at) return new Date(contest.bot_join_at);
  const mins = Number(contest.bot_join_minutes_before) > 0 ? Number(contest.bot_join_minutes_before) : 30;
  return new Date(new Date(session.start_time).getTime() - mins * 60000);
}

function buildRandomBasketPayload(sessionAssets, maxStocks) {
  const byCategory = {};
  sessionAssets.forEach((a) => {
    if (!a || !a.asset_symbol) return;
    const cat = String(a.category_id || a.category_name || 'default');
    if (!byCategory[cat]) byCategory[cat] = [];
    byCategory[cat].push(a);
  });

  const selected = [];
  const seen = new Set();
  Object.values(byCategory).forEach((arr) => {
    if (selected.length >= maxStocks || !arr.length) return;
    const pick = arr[Math.floor(Math.random() * arr.length)];
    if (!seen.has(pick.asset_symbol)) {
      seen.add(pick.asset_symbol);
      selected.push({ ...pick, prediction: Math.random() > 0.5 ? 'UP' : 'DOWN' });
    }
  });

  const pool = sessionAssets.filter((a) => a && a.asset_symbol && !seen.has(a.asset_symbol));
  while (selected.length < maxStocks && pool.length) {
    const idx = Math.floor(Math.random() * pool.length);
    const pick = pool.splice(idx, 1)[0];
    seen.add(pick.asset_symbol);
    selected.push({ ...pick, prediction: Math.random() > 0.5 ? 'UP' : 'DOWN' });
  }

  const alphaIdx = selected.length > 0 ? Math.floor(Math.random() * selected.length) : -1;
  const betaIdx = selected.length > 1 ? (alphaIdx + 1) % selected.length : -1;

  const multipliers = selected.map((a, i) => ({
    index: i,
    asset_name: a.asset_symbol,
    multiplier: i === alphaIdx ? 2 : (i === betaIdx ? 1.5 : 1),
    prediction: a.prediction,
    selected: true,
  }));

  const assets = selected.map((a) => ({
    name: a.asset_symbol,
    symbol: a.asset_symbol,
    sector: a.category_name || 'Other',
    category_id: a.category_id || null,
    prediction: a.prediction,
  }));

  return { assets, multipliers };
}

async function joinBotsForContest(contest, session) {
  const sessionAssets = Array.isArray(session.assets) ? session.assets.filter((a) => a && a.asset_symbol) : [];
  if (!sessionAssets.length) return 0;

  const existing = await ContestEntry.find({ contest_id: { $in: keysOf(contest) } }).select('user_id').lean();
  const spotsLeft = Math.max(0, (Number(contest.participants) || 0) - existing.length);
  const toJoin = Math.min(Number(contest.bot_count) || 0, spotsLeft);
  if (toJoin <= 0) return 0;

  const maxPerUser = formats.isNewFormat(contest) ? 1 : Math.max(1, Number(contest.max_entries_per_user) || 1);
  const userEntryCounts = new Map();
  existing.forEach((e) => {
    const k = String(e.user_id);
    userEntryCounts.set(k, (userEntryCounts.get(k) || 0) + 1);
  });

  const allBots = await User.find({ is_test_user: true }).select('_id old_id').lean();
  if (!allBots.length) return 0;

  // Shuffle bots so different contests get different bot players
  const shuffled = allBots.slice();
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  const maxStocks = Math.min(Number(session.max_stocks) || 5, sessionAssets.length);
  let joined = 0;

  for (const bot of shuffled) {
    if (joined >= toJoin) break;
    const botKeys = keysOf(bot).map(String);
    const currentCount = botKeys.reduce((sum, k) => sum + (userEntryCounts.get(k) || 0), 0);
    if (currentCount >= maxPerUser) continue;

    const { assets, multipliers } = buildRandomBasketPayload(sessionAssets, maxStocks);
    if (!assets.length) continue;

    const basket = await SavedBasket.create({
      user_id: bot._id,
      session_id: session._id,
      contest_id: null,
      serial_no: `B${currentCount + 1}`,
      assets,
      multipliers,
      total_score: 0,
      is_standalone: true,
    });

    await ContestEntry.create({
      user_id: bot._id,
      contest_id: contest._id,
      basket_id: basket._id,
      session_id: session._id,
      total_score: 0,
      rank: null,
    });

    userEntryCounts.set(String(bot._id), currentCount + 1);
    joined += 1;
  }

  return joined;
}

async function runBotAutoJoin(now = new Date()) {
  const sessions = await LeagueSession.find({
    status: 'upcoming',
    active: { $ne: false },
    start_time: { $gt: now },
  }).lean();

  let contestsProcessed = 0;
  let botsJoined = 0;

  for (const session of sessions) {
    const contests = await Contest.find({
      league_session_id: { $in: keysOf(session) },
      status: 'upcoming',
      bot_count: { $gt: 0 },
      bots_joined: { $ne: true },
    }).lean();

    for (const contest of contests) {
      const triggerAt = triggerTimeFor(contest, session);
      if (now < triggerAt) continue;

      const claimed = await Contest.findOneAndUpdate(
        { _id: contest._id, bots_joined: { $ne: true } },
        { $set: { bots_joined: true } },
        { new: true },
      ).lean();
      if (!claimed) continue;

      try {
        const added = await joinBotsForContest(claimed, session);
        contestsProcessed += 1;
        botsJoined += added;
        if (added > 0) {
          logger.info(`[bot-auto-join] Joined ${added} bots into contest ${claimed.old_id || claimed._id} (${session.name})`);
        }
      } catch (err) {
        logger.error(`[bot-auto-join] Contest ${claimed._id} failed: ${err.message}`);
      }
    }
  }

  return { contests: contestsProcessed, bots_joined: botsJoined };
}

module.exports = { runBotAutoJoin, triggerTimeFor, buildRandomBasketPayload };
