'use strict';

/**
 * Checks bot baskets in upcoming sessions for category limit violations, wrong total stock count,
 * or duplicate stocks, and regenerates invalid ones using buildRandomBasketPayload.
 *
 *   node scripts/repair/fix-upcoming-bot-baskets.js            dry run (reports, changes nothing)
 *   node scripts/repair/fix-upcoming-bot-baskets.js --apply    regenerates invalid bot baskets
 */

require('dotenv').config();
const mongoose = require('mongoose');
const LeagueSession = require('../../src/models/league-session.model');
const SavedBasket = require('../../src/models/saved-basket.model');
const User = require('../../src/models/user.model');
const { keysOf } = require('../../src/helpers/mobile-compat');
const { checkBasket } = require('../../src/services/session-assets.service');
const { buildRandomBasketPayload } = require('../../src/services/contest-automation/bot-auto-join.job');

function validateBotBasket(session, basket) {
  const reasons = [];
  const rawAssets = Array.isArray(session.assets) ? session.assets.filter((a) => a && a.asset_symbol) : [];
  const uniqueSessionSymbols = new Set(rawAssets.map((a) => String(a.asset_symbol).trim().toUpperCase()));
  const expectedTotal = Math.min(Number(session.max_stocks) || 5, uniqueSessionSymbols.size);

  const picked = Array.isArray(basket.assets) ? basket.assets : [];
  const seen = new Set();
  let duplicates = 0;
  for (const a of picked) {
    const sym = String((a && (a.symbol || a.asset_symbol || a.name)) || '').trim().toUpperCase();
    if (!sym || seen.has(sym)) duplicates += 1;
    else seen.add(sym);
  }
  if (duplicates > 0) reasons.push(`${duplicates} duplicate/empty stock(s)`);
  if (picked.length !== expectedTotal) reasons.push(`picked ${picked.length} stocks (expected ${expectedTotal})`);

  const limitErrors = checkBasket(session, picked);
  if (limitErrors.length) reasons.push(...limitErrors);
  return { reasons, expectedTotal };
}

async function run() {
  if (!process.env.MONGODB_URI) {
    throw new Error('MONGODB_URI is not set in environment');
  }
  await mongoose.connect(process.env.MONGODB_URI);

  const apply = process.argv.includes('--apply');
  const bots = await User.find({ is_test_user: true }).select('_id old_id username').lean();
  const botByKey = new Map();
  bots.forEach((b) => keysOf(b).forEach((k) => botByKey.set(String(k), b)));
  const botKeys = [...botByKey.keys()];

  const sessions = await LeagueSession.find({
    status: 'upcoming',
    active: { $ne: false },
  }).lean();

  console.log(`Found ${sessions.length} upcoming session(s) and ${bots.length} bot user(s).`);

  let checked = 0;
  let invalid = 0;
  let fixed = 0;

  for (const session of sessions) {
    const sessionKeys = keysOf(session);
    const baskets = await SavedBasket.find({
      session_id: { $in: sessionKeys },
      user_id: { $in: botKeys },
    }).lean();

    for (const basket of baskets) {
      checked += 1;
      const { reasons, expectedTotal } = validateBotBasket(session, basket);
      if (!reasons.length) continue;

      invalid += 1;
      const bot = botByKey.get(String(basket.user_id));
      console.log(
        `[INVALID] session="${session.name}" (${session._id}) bot=${bot ? bot.username : basket.user_id} `
        + `basket=${basket.serial_no || basket._id} (${basket._id}): ${reasons.join('; ')}`,
      );

      if (apply) {
        const { assets, multipliers } = buildRandomBasketPayload(session, expectedTotal);
        await SavedBasket.updateOne({ _id: basket._id }, { $set: { assets, multipliers } });
        fixed += 1;
      }
    }
  }

  console.log(`\nChecked ${checked} bot basket(s) across upcoming sessions: ${invalid} invalid${apply ? `, ${fixed} regenerated` : ' (dry run — re-run with --apply to fix)'}.`);
  await mongoose.disconnect();
}

run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
