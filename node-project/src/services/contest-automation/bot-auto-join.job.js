'use strict';

/**
 * NEW IMPLEMENTATION — NODE.JS PROJECT
 *
 * Feature: Automated Bot Auto-Join (Gradual / Time-Paced)
 * Purpose: Gradually join `bot_count` bots (users with `is_test_user: true`) into upcoming
 *          contests starting at `bot_join_at` (or `session.start_time - bot_join_minutes_before`).
 *          - Joins slowly when there is plenty of time left before session start.
 *          - Accelerates (quadratic curve) as `session.start_time` approaches.
 *          - Finishes all remaining bots in the last FINAL_FLUSH_MS before start, then marks `bots_joined: true`.
 */

const LeagueSession = require('../../models/league-session.model');
const Contest = require('../../models/contest.model');
const ContestEntry = require('../../models/contest-entry.model');
const SavedBasket = require('../../models/saved-basket.model');
const User = require('../../models/user.model');
const logger = require('../../config/logger');
const { keysOf } = require('../../helpers/mobile-compat');
const formats = require('../contest-formats');

// The job ticks every 30 s (scheduler.js) and stops seeing a session once start_time <= now.
// The flush window must span several ticks: at 15 s, when start_time sat on a tick
// (e.g. 10:00:00) the last tick before start was at T-30 s, outside the window, so the
// final few bots (~bot_count x 30 s / window) never joined. 2 min = 4 ticks, so a slow
// or skipped tick still leaves later ones to finish.
const FINAL_FLUSH_MS = 2 * 60 * 1000;

function triggerTimeFor(contest, session) {
  const mins = Number(contest.bot_join_minutes_before) > 0 ? Number(contest.bot_join_minutes_before) : 30;
  let trigger = contest.bot_join_at
    ? new Date(contest.bot_join_at)
    : new Date(new Date(session.start_time).getTime() - mins * 60000);
  if (session && session.user_joining_start_time) {
    const regOpen = new Date(session.user_joining_start_time);
    if (!Number.isNaN(regOpen.getTime()) && regOpen > trigger) trigger = regOpen;
  }
  return trigger;
}

/**
 * Computes how many bots should be in the contest by `now` (linearly paced from triggerAt to startTime).
 */
function targetBotCountAt(botCount, triggerAt, startTime, now) {
  const total = Math.max(0, Math.floor(Number(botCount) || 0));
  if (total === 0) return 0;
  const startMs = new Date(startTime).getTime();
  const triggerMs = new Date(triggerAt).getTime();
  const nowMs = new Date(now).getTime();
  if (nowMs < triggerMs) return 0;
  if (startMs - nowMs <= FINAL_FLUSH_MS) return total;

  const windowMs = Math.max(1, startMs - triggerMs);
  const progress = Math.min(1, Math.max(0, (nowMs - triggerMs) / windowMs));
  // Linear pacing across the full window so bots trickle in evenly instead of dumping at creation/end
  return Math.min(total, Math.round(total * progress));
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

async function joinBotsForContest(contest, session, now, triggerAt) {
  const sessionAssets = Array.isArray(session.assets) ? session.assets.filter((a) => a && a.asset_symbol) : [];
  if (!sessionAssets.length) return { joined: 0, done: false };

  const allBots = await User.find({ is_test_user: true }).select('_id old_id').lean();
  if (!allBots.length) return { joined: 0, done: true };

  const botKeySet = new Set();
  allBots.forEach((b) => keysOf(b).forEach((k) => botKeySet.add(String(k))));

  const existing = await ContestEntry.find({ contest_id: { $in: keysOf(contest) } }).select('user_id').lean();
  const botsAlreadyJoined = existing.filter((e) => botKeySet.has(String(e.user_id))).length;
  const spotsLeft = Math.max(0, (Number(contest.participants) || 0) - existing.length);
  const botTarget = Number(contest.bot_count) || 0;
  const remainingNeeded = Math.max(0, botTarget - botsAlreadyJoined);
  const totalCanStillJoin = Math.min(remainingNeeded, spotsLeft);

  if (totalCanStillJoin <= 0) {
    return { joined: 0, done: true };
  }

  const paceFrom = contest.created_at && new Date(contest.created_at) > triggerAt ? new Date(contest.created_at) : triggerAt;
  const desiredCumulative = targetBotCountAt(botTarget, paceFrom, session.start_time, now);
  const toJoinNow = Math.min(totalCanStillJoin, Math.max(0, desiredCumulative - botsAlreadyJoined));
  if (toJoinNow <= 0) {
    return { joined: 0, done: false };
  }

  const maxPerUser = formats.isNewFormat(contest) ? 1 : Math.max(1, Number(contest.max_entries_per_user) || 1);
  const userEntryCounts = new Map();
  existing.forEach((e) => {
    const k = String(e.user_id);
    userEntryCounts.set(k, (userEntryCounts.get(k) || 0) + 1);
  });

  // Shuffle bots so different contests get different bot players
  const shuffled = allBots.slice();
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  const maxStocks = Math.min(Number(session.max_stocks) || 5, sessionAssets.length);
  let joined = 0;

  for (const bot of shuffled) {
    if (joined >= toJoinNow) break;
    const botKeys = keysOf(bot).map(String);
    const currentCount = botKeys.reduce((sum, k) => sum + (userEntryCounts.get(k) || 0), 0);
    if (currentCount >= maxPerUser) continue;

    const { assets, multipliers } = buildRandomBasketPayload(sessionAssets, maxStocks);
    if (!assets.length) continue;

    const basket = await SavedBasket.create({
      user_id: bot._id,
      session_id: session._id,
      contest_id: null,
      serial_no: `B${Math.max(currentCount + 1, 1 + Math.floor(Math.random() * 5))}`,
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

  const done = (botsAlreadyJoined + joined >= botTarget) || (spotsLeft - joined <= 0);
  return { joined, done };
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
      status: { $in: ['upcoming', 'active'] },
      bot_count: { $gt: 0 },
      bots_joined: { $ne: true },
    }).lean();

    for (const contest of contests) {
      const triggerAt = triggerTimeFor(contest, session);
      if (now < triggerAt) continue;

      try {
        const { joined, done } = await joinBotsForContest(contest, session, now, triggerAt);
        if (done) {
          await Contest.updateOne({ _id: contest._id }, { $set: { bots_joined: true } });
        }
        if (joined > 0) {
          contestsProcessed += 1;
          botsJoined += joined;
          logger.info(`[bot-auto-join] Joined ${joined} bots into contest ${contest.old_id || contest._id} (${session.name})${done ? ' [complete]' : ''}`);
        }
      } catch (err) {
        logger.error(`[bot-auto-join] Contest ${contest._id} failed: ${err.message}`);
      }
    }
  }

  return { contests: contestsProcessed, bots_joined: botsJoined };
}

module.exports = { runBotAutoJoin, triggerTimeFor, targetBotCountAt, buildRandomBasketPayload };
