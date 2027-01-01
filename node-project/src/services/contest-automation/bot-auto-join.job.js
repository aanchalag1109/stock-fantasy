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
const { basketLimits } = require('../session-assets.service');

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

function shuffleCopy(items) {
  const arr = items.slice();
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function buildRandomBasketPayload(sessionOrAssets, maxStocks) {
  const isArray = Array.isArray(sessionOrAssets);
  const session = isArray ? { assets: sessionOrAssets, categories: [] } : (sessionOrAssets || {});
  const rawAssets = isArray ? sessionOrAssets : (Array.isArray(session.assets) ? session.assets : []);

  const dedupedAssets = [];
  const dedupeSeen = new Set();
  rawAssets.forEach((a) => {
    if (!a || !a.asset_symbol) return;
    const key = String(a.asset_symbol).trim().toUpperCase();
    if (!key || dedupeSeen.has(key)) return;
    dedupeSeen.add(key);
    dedupedAssets.push(a);
  });

  const targetCount = Math.min(
    Math.max(0, Number(maxStocks != null ? maxStocks : session.max_stocks) || 5),
    dedupedAssets.length,
  );

  const selected = [];
  const seen = new Set();
  const counts = new Map();

  const addPick = (asset) => {
    const key = String(asset.asset_symbol).trim().toUpperCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    const catKey = String(asset.category_id != null ? asset.category_id : (asset.category_name || 'default'));
    counts.set(catKey, (counts.get(catKey) || 0) + 1);
    selected.push({ ...asset, prediction: Math.random() > 0.5 ? 'UP' : 'DOWN' });
    return true;
  };

  const limits = basketLimits(session);
  if (limits.length > 0) {
    const byCategory = new Map();
    dedupedAssets.forEach((a) => {
      if (a.category_id == null) return;
      const catKey = String(a.category_id);
      if (!byCategory.has(catKey)) byCategory.set(catKey, []);
      byCategory.get(catKey).push(a);
    });
    for (const [catKey, arr] of byCategory.entries()) {
      byCategory.set(catKey, shuffleCopy(arr));
    }

    // 1. Satisfy each category's min_select first
    for (const limit of limits) {
      const catKey = String(limit.category_id);
      const pool = byCategory.get(catKey) || [];
      while ((counts.get(catKey) || 0) < limit.min_select && pool.length && selected.length < targetCount) {
        addPick(pool.pop());
      }
    }

    // 2. Fill remaining slots up to targetCount without exceeding any category's max_select
    while (selected.length < targetCount) {
      const eligible = [];
      for (const limit of limits) {
        const catKey = String(limit.category_id);
        const pool = byCategory.get(catKey);
        if (!pool || !pool.length) continue;
        const maxAllowed = limit.max_select == null ? Infinity : limit.max_select;
        if ((counts.get(catKey) || 0) < maxAllowed) {
          eligible.push(pool);
        }
      }
      if (!eligible.length) break;
      const chosenPool = eligible[Math.floor(Math.random() * eligible.length)];
      addPick(chosenPool.pop());
    }
  } else {
    const byCategory = new Map();
    dedupedAssets.forEach((a) => {
      const cat = String(a.category_id || a.category_name || 'default');
      if (!byCategory.has(cat)) byCategory.set(cat, []);
      byCategory.get(cat).push(a);
    });

    for (const arr of byCategory.values()) {
      if (selected.length >= targetCount || !arr.length) continue;
      addPick(arr[Math.floor(Math.random() * arr.length)]);
    }

    const pool = shuffleCopy(dedupedAssets.filter((a) => !seen.has(String(a.asset_symbol).trim().toUpperCase())));
    while (selected.length < targetCount && pool.length) {
      addPick(pool.pop());
    }
  }

  const ordered = shuffleCopy(selected);
  const alphaIdx = ordered.length > 0 ? Math.floor(Math.random() * ordered.length) : -1;
  const betaIdx = ordered.length > 1 ? (alphaIdx + 1) % ordered.length : -1;

  const multipliers = ordered.map((a, i) => ({
    index: i,
    asset_name: a.asset_symbol,
    multiplier: i === alphaIdx ? 2 : (i === betaIdx ? 1.5 : 1),
    prediction: a.prediction,
    selected: true,
  }));

  const assets = ordered.map((a) => ({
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

    const { assets, multipliers } = buildRandomBasketPayload(session, maxStocks);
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
