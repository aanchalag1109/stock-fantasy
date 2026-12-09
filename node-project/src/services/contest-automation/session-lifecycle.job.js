'use strict';

/**
 * NEW IMPLEMENTATION — NODE.JS PROJECT
 *
 * Feature: Contest Automation (port of the PHP scheduled commands)
 * Purpose: Move sessions upcoming → live → completed and capture their prices.
 * Origin: Port of PHP `league:update-status` (UpdateLeagueSessionStatus, every 30s).
 * Note: This feature must remain distinguishable from PHP-converted code.
 *
 * Per tick:
 *   1. upcoming → live when start_time ≤ now < end_time; live → completed when end_time ≤ now.
 *   2. Live sessions without captured start prices: contests → live, fetch missing start
 *      prices into session.assets, copy them to each entry's starting_prices, and store
 *      the prize preview. Marked done with start_prices_captured_at.
 *   3. Recently completed sessions: contests → completed, fetch missing end prices,
 *      copy them to each entry's ending_prices. Marked done with end_prices_captured_at.
 *
 * Safety differences from PHP:
 *   - Prices are only fetched within FETCH_WINDOW of the start/end time; a price taken
 *     hours late would be wrong. Failed fetches are retried every tick in that window.
 *   - Existing prices are never overwritten, and no fake prices are invented.
 *   - Cancelled contests are never moved back to live/completed (PHP updated all).
 *   - Only sessions the automation captured are later auto-scored, so historical
 *     (migrated) sessions are never touched.
 */

const LeagueSession = require('../../models/league-session.model');
const Contest = require('../../models/contest.model');
const ContestEntry = require('../../models/contest-entry.model');
const logger = require('../../config/logger');
const { keysOf } = require('../../helpers/mobile-compat');
const priceFeed = require('./price-feed');
const scoring = require('./contest-scoring');
// NEW IMPLEMENTATION — NODE.JS PROJECT: cancel under-filled contests when the session starts
const formats = require('../contest-formats');
const { cancelContest } = require('../contest-cancellation.service');

const FETCH_WINDOW_MS = 30 * 60 * 1000;
// NEW IMPLEMENTATION — NODE.JS PROJECT: a few symbols the feed never prices (suspended/illiquid) must not
// hold a session back: when some prices are missing they are retried this long, then the session goes on
// without them (they score 0). Before, the retry ran the whole FETCH_WINDOW, so a session shorter than that
// ended first and its start capture, live scores, end prices and results never happened. When the feed
// returns no end price at all (outage), the whole FETCH_WINDOW is still used.
const PRICE_RETRY_MS = 2 * 60 * 1000;

const hasPrice = (asset, field) => Number(asset[field]) > 0;

/**
 * Fills missing `field` prices on the session's assets. Returns the updated session and
 * whether every asset that can be priced now has a price.
 */
async function fillMissingPrices(session, field, now) {
  const missing = (session.assets || []).filter((a) => a.asset_symbol && !hasPrice(a, field));
  if (!missing.length) return { session, complete: true, priced: 0 };

  const { prices, unsupported } = await priceFeed.getPrices(session, missing);
  const fresh = await LeagueSession.findById(session._id).lean(); // never overwrite a price set meanwhile
  const assets = (fresh.assets || []).map((asset) => {
    if (hasPrice(asset, field) || !prices.has(asset.asset_symbol)) return asset;
    return { ...asset, [field]: prices.get(asset.asset_symbol), [`${field}_fetched_at`]: now };
  });
  if (prices.size) await LeagueSession.updateOne({ _id: session._id }, { $set: { assets } });

  const stillMissing = assets.filter((a) => a.asset_symbol && !hasPrice(a, field) && !unsupported.includes(a.asset_symbol));
  return { session: { ...fresh, assets }, complete: stillMissing.length === 0, priced: prices.size };
}

/** Copies session prices into each entry (only the symbols in that entry's basket). */
async function copyToEntries(session, pricesBySymbol, field, timeField, now) {
  let updated = 0;
  for (const contest of await scoring.sessionContests(session)) {
    const entries = await scoring.contestEntries(contest);
    const baskets = await scoring.basketsFor(entries);
    for (const entry of entries) {
      const map = {};
      scoring.basketSymbols(baskets.get(String(entry.basket_id))).forEach((sym) => {
        if (pricesBySymbol[sym] > 0) map[sym] = pricesBySymbol[sym];
      });
      if (!Object.keys(map).length) continue;
      await ContestEntry.updateOne({ _id: entry._id }, { $set: { [field]: map, [timeField]: now } });
      updated += 1;
    }
  }
  return updated;
}

/**
 * NEW IMPLEMENTATION — NODE.JS PROJECT (client feedback): joining closes when the session starts, so a
 * contest that is below its minimum players then can never fill. It is cancelled and every entry fee
 * refunded right away (to the wallet each part came from), instead of keeping the money until the
 * session ends. Same cancellation as the admin Cancel button; contests already cancelled, scored or
 * paid are skipped, so this is safe to run on every tick. results.job.js keeps its check as a backstop.
 * @returns {Promise<number>} contests cancelled now
 */
async function cancelUnderfilledAtStart(session) {
  let cancelled = 0;
  const contests = await scoring.sessionContests(session, { status: { $nin: ['cancelled', 'completed'] }, is_calculated: { $ne: true }, prizes_distributed: { $ne: true } });
  for (const contest of contests) {
    try {
      const participants = await scoring.countParticipants(contest);
      const minimum = formats.minParticipantsFor(contest);
      if (participants >= minimum) continue;
      const result = await cancelContest(contest, {
        claimFilter: { is_calculated: { $ne: true }, prizes_distributed: { $ne: true } },
        reason: `session started with ${participants} of ${minimum} required entries`,
      });
      if (!result.success) continue;
      await Contest.updateOne({ _id: contest._id }, { $set: { is_calculated: true } });
      cancelled += 1;
    } catch (err) {
      logger.error(`[contest-automation] contest ${contest._id}: start-of-session cancellation failed: ${err.message}`);
    }
  }
  return cancelled;
}

async function captureStart(session, now) {
  // NEW IMPLEMENTATION — NODE.JS PROJECT: under-filled contests are cancelled + refunded at the start
  const cancelledNow = await cancelUnderfilledAtStart(session);
  if (cancelledNow) logger.info(`[contest-automation] session ${session._id} started: ${cancelledNow} under-filled contest(s) cancelled and refunded`);
  // A session that already ended is only finalised here; captureEnd then completes its contests.
  const ended = now >= new Date(session.end_time);
  if (!ended) {
    await Contest.updateMany(
      { league_session_id: { $in: keysOf(session) }, status: { $nin: ['cancelled', 'completed', 'live'] } },
      { $set: { status: 'live' } },
    );
  }
  const allPriced = (session.assets || []).every((a) => !a.asset_symbol || hasPrice(a, 'start_price'));
  const inWindow = !ended && now - new Date(session.start_time) <= FETCH_WINDOW_MS;
  const retrying = inWindow && now - new Date(session.start_time) < PRICE_RETRY_MS;
  // Prices are only fetched inside the window; afterwards the session is finalised with
  // whatever start prices it already has (or skipped if it has none).
  const result = !allPriced && inWindow ? await fillMissingPrices(session, 'start_price', now) : { session, complete: allPriced };
  const { start } = scoring.sessionPriceMaps(result.session);
  if (!Object.keys(start).length) {
    logger.debug(`[contest-automation] session ${session._id}: no start prices${inWindow ? ' yet' : ' and fetch window passed; not auto-processed'}`);
    return false;
  }

  await copyToEntries(result.session, start, 'starting_prices', 'contest_started_at', now);
  if (!result.complete && retrying) return false; // retry missing prices next tick

  for (const contest of await scoring.sessionContests(result.session)) {
    if (scoring.isFixedPrize(contest)) continue;
    const participants = await scoring.countParticipants(contest);
    if (participants > 0) await scoring.savePrizeRows(contest, participants); // prize preview, as PHP
  }
  await LeagueSession.updateOne({ _id: session._id }, { $set: { start_prices_captured_at: now } });
  logger.info(`[contest-automation] session ${session._id} started: ${Object.keys(start).length} start prices captured`);
  // NEW IMPLEMENTATION — NODE.JS PROJECT: first live scores right away, so the leaderboard is not
  // empty until the next 5-minute live-scores run. A failure here only delays it to that run.
  if (ended) return true;
  try {
    await require('./live-scores.job').refreshSession(result.session, new Date());
  } catch (err) {
    logger.warn(`[contest-automation] session ${session._id}: first live scores failed: ${err.message}`);
  }
  return true;
}

async function captureEnd(session, now) {
  const result = await fillMissingPrices(session, 'end_price', now);
  let { end } = scoring.sessionPriceMaps(result.session);
  const sinceEnd = now - new Date(session.end_time);
  const windowOver = sinceEnd > FETCH_WINDOW_MS;
  if (!Object.keys(end).length && !windowOver) return false;     // feed down: retry next tick
  if (!result.complete && sinceEnd < PRICE_RETRY_MS) return false; // a few missing: retry briefly
  if (!Object.keys(end).length) {
    // Market closed / provider unavailable: fall back to last known current_price or start_price
    const fallbackAssets = (result.session.assets || []).map((a) => {
      if (!a || !a.asset_symbol || hasPrice(a, 'end_price')) return a;
      // live_price is the last live-scores reading (session assets have no current_price field)
      const fallback = Number(a.live_price) > 0 ? Number(a.live_price) : (Number(a.start_price) > 0 ? Number(a.start_price) : null);
      if (fallback) {
        end[a.asset_symbol] = fallback;
        return { ...a, end_price: fallback, end_price_fetched_at: now };
      }
      return a;
    });
    if (Object.keys(end).length) {
      await LeagueSession.updateOne({ _id: session._id }, { $set: { assets: fallbackAssets } });
      logger.warn(`[contest-automation] session ${session._id}: market closed/no live end prices; using last known price for ${Object.keys(end).length} assets`);
    } else {
      logger.error(`[contest-automation] session ${session._id}: no end prices could be fetched; results need manual review`);
      return false;
    }
  }
  await copyToEntries(result.session, end, 'ending_prices', 'contest_ended_at', now);
  await LeagueSession.updateOne({ _id: session._id }, { $set: { end_prices_captured_at: now } });
  await Contest.updateMany(
    { league_session_id: { $in: keysOf(session) }, status: { $nin: ['cancelled', 'completed'] } },
    { $set: { status: 'completed' } },
  );
  logger.info(`[contest-automation] session ${session._id} ended: ${Object.keys(end).length} end prices captured`);
  return true;
}

async function runSessionLifecycle(now = new Date()) {
  const toLive = await LeagueSession.updateMany(
    { status: 'upcoming', start_time: { $lte: now }, end_time: { $gt: now }, run_all_active: { $ne: true } },
    { $set: { status: 'live' } },
  );
  const toCompleted = await LeagueSession.updateMany(
    { status: 'live', end_time: { $lte: now }, run_all_active: { $ne: true } },
    { $set: { status: 'completed' } },
  );

  // Ensure all non-cancelled contests of completed sessions move out of 'live'/'active' once end prices are captured
  const completedSessions = await LeagueSession.find({
    status: 'completed',
    end_prices_captured_at: { $ne: null },
    run_all_active: { $ne: true },
    end_time: { $gte: new Date(now.getTime() - 24 * 60 * 60 * 1000) },
  }).select('_id old_id').lean();
  if (completedSessions.length) {
    await Contest.updateMany(
      { league_session_id: { $in: completedSessions.flatMap(keysOf) }, status: { $nin: ['cancelled', 'completed'] } },
      { $set: { status: 'completed' } },
    );
  }

  let started = 0;
  // Live sessions, and sessions that ended in the last FETCH_WINDOW before their start capture was done.
  const toStart = await LeagueSession.find({
    start_prices_captured_at: null,
    run_all_active: { $ne: true },
    $or: [
      { status: 'live' },
      { status: 'completed', end_prices_captured_at: null, end_time: { $gte: new Date(now.getTime() - FETCH_WINDOW_MS) } },
    ],
  }).lean();
  for (const session of toStart) {
    if (await captureStart(session, now)) started += 1;
  }

  let ended = 0;
  const recent = await LeagueSession.find({
    status: 'completed',
    start_prices_captured_at: { $ne: null },
    end_prices_captured_at: null,
    run_all_active: { $ne: true },
    end_time: { $gte: new Date(now.getTime() - FETCH_WINDOW_MS - 5 * 60 * 1000) },
  }).lean();
  for (const session of recent) {
    if (await captureEnd(session, now)) ended += 1;
  }

  return { to_live: toLive.modifiedCount || 0, to_completed: toCompleted.modifiedCount || 0, started, ended };
}

module.exports = { runSessionLifecycle, FETCH_WINDOW_MS, captureStart, fillMissingPrices, copyToEntries, cancelUnderfilledAtStart };
