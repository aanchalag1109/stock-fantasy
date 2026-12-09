'use strict';

/**
 * NEW IMPLEMENTATION — NODE.JS PROJECT
 *
 * One-off repair: re-price sessions whose end prices are missing or were captured late, using the
 * price at each session's real end time, then hand them to the normal results job.
 *
 * Why: sessions whose start capture never finished (a few symbols the NSE feed cannot price kept it
 * "incomplete" until the session ended) were never picked up for end prices, live scores or results.
 * Some were then repaired with the admin "Refetch missing prices" button, which records the price at
 * the moment the button is pressed, not at the session end.
 *
 * Price used: the close of the 1-minute NSE candle that ends at the session's end_time
 * (Yahoo Finance chart API, SYMBOL.NS). The live quote feed the app uses has no history.
 *
 * Usage (from node-project/):
 *   node scripts/repair/recapture-session-end-prices.js 615 616 617 618 619 620          # dry run: prints the report
 *   node scripts/repair/recapture-session-end-prices.js 615 616 617 618 619 620 --apply  # writes
 *
 * --apply writes, per session: assets[].end_price (+ end_price_fetched_at = end_time), each entry's
 * ending_prices, start_prices_captured_at / end_prices_captured_at, contests → completed. It does NOT
 * score or pay: the contest-results job (every 2 min) does that, and pays at once when Contest Settings →
 * "Declare results automatically" is on. Contests already calculated or paid are refused.
 */

require('dotenv').config();
const axios = require('axios');
const mongoose = require('mongoose');
const LeagueSession = require('../../src/models/league-session.model');
const Contest = require('../../src/models/contest.model');
const ContestEntry = require('../../src/models/contest-entry.model');
const scoring = require('../../src/services/contest-automation/contest-scoring');
const { scoreAssets, keysOf, num } = require('../../src/helpers/mobile-compat');

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const IDS = args.filter((a) => /^\d+$/.test(a)).map(Number);

const ist = (d) => (d ? new Date(new Date(d).getTime() + 5.5 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') : '-');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Last traded price before `at`: close of the latest 1-minute candle ending by `at` (same trading day). */
async function priceAt(symbol, at) {
  const end = Math.floor(new Date(at).getTime() / 1000);
  const { data } = await axios.get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(`${symbol}.NS`)}`, {
    params: { interval: '1m', period1: end - 7 * 3600, period2: end + 60 },
    headers: { 'User-Agent': 'Mozilla/5.0' },
    timeout: 15000,
    validateStatus: (s) => s === 200 || s === 404,
  });
  const r = data && data.chart && data.chart.result && data.chart.result[0];
  if (!r || !r.timestamp) return null;
  const closes = r.indicators.quote[0].close;
  let best = null;
  r.timestamp.forEach((t, i) => { if (t < end && closes[i] > 0) best = { price: Math.round(closes[i] * 100) / 100, minute: new Date(t * 1000) }; });
  return best;
}

async function main() {
  if (!IDS.length) throw new Error('Give the session numbers, e.g. 615 616');
  await mongoose.connect(process.env.MONGODB_URI);
  for (const id of IDS) {
    const session = await LeagueSession.findOne({ old_id: id }).lean();
    if (!session) { console.log(`#${id}: not found`); continue; }
    const contests = await scoring.sessionContests(session, { status: { $ne: 'cancelled' } });
    console.log(`\n=== #${id} "${session.name}"  ${ist(session.start_time)} → ${ist(session.end_time)} IST`);
    if (contests.some((c) => c.is_calculated || c.prizes_distributed)) {
      console.log('  SKIPPED: a contest is already calculated or paid'); continue;
    }

    const assets = [];
    const missing = [];
    for (const a of session.assets || []) {
      if (!a.asset_symbol || !(num(a.start_price) > 0)) { assets.push(a); continue; }
      const hit = await priceAt(a.asset_symbol, session.end_time).catch(() => null);
      await sleep(150);
      if (!hit) { missing.push(a.asset_symbol); assets.push(a); continue; }
      const old = num(a.end_price) > 0 ? `${a.end_price} @${ist(a.end_price_fetched_at).slice(11)}` : 'none';
      console.log(`  ${a.asset_symbol.padEnd(14)} start ${String(a.start_price).padStart(9)}  end ${String(hit.price).padStart(9)} (candle ${ist(hit.minute).slice(11)})  was ${old}`);
      assets.push({ ...a, end_price: hit.price, end_price_fetched_at: session.end_time });
    }
    if (missing.length) console.log(`  no candle (scores 0 / keeps old end price): ${missing.join(', ')}`);
    const repriced = { ...session, assets };
    const { start, end } = scoring.sessionPriceMaps(repriced);

    for (const contest of contests) {
      const entries = await scoring.contestEntries(contest);
      const baskets = await scoring.basketsFor(entries);
      const rows = entries.map((e) => {
        const b = baskets.get(String(e.basket_id));
        const total = scoreAssets(b && b.assets, b && b.multipliers, { start: { ...start, ...(e.starting_prices || {}) }, end, started: true }).total;
        return { user: String(e.user_id).slice(-6), score: Math.round(total * 100) / 100, old: e.total_score };
      }).sort((x, y) => y.score - x.score);
      console.log(`  contest #${contest.old_id || contest._id}: ${entries.length} entries, fee ${contest.entry_fee}, pool ${contest.prize_pool}`);
      rows.forEach((r, i) => console.log(`    ${i + 1}. user …${r.user}  ${r.score}  (now ${r.old == null ? '-' : r.old})`));
    }

    if (!APPLY) continue;
    await LeagueSession.updateOne({ _id: session._id }, { $set: {
      assets,
      start_prices_captured_at: session.start_prices_captured_at || session.start_time,
      end_prices_captured_at: new Date(),
    } });
    for (const contest of contests) {
      for (const entry of await scoring.contestEntries(contest)) {
        const b = (await scoring.basketsFor([entry])).get(String(entry.basket_id));
        const map = {};
        scoring.basketSymbols(b).forEach((sym) => { if (end[sym] > 0) map[sym] = end[sym]; });
        await ContestEntry.updateOne({ _id: entry._id }, { $set: { ending_prices: map, contest_ended_at: session.end_time } });
      }
    }
    await Contest.updateMany({ league_session_id: { $in: keysOf(session) }, status: { $nin: ['cancelled', 'completed'] } }, { $set: { status: 'completed' } });
    console.log('  APPLIED — the contest-results job will score (and, if auto-declare is on, pay) within 2 minutes');
  }
  if (!APPLY) console.log('\nDry run only. Add --apply to write.');
  await mongoose.disconnect();
}

main().catch((err) => { console.error(err); process.exit(1); });
