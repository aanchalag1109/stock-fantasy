'use strict';

/**
 * Idempotent script to populate realistic, persistent baseline profiles for bot users (`is_test_user: true`).
 * - Optionally reads `bot_usernames.csv` (from project root or node-project/) if present.
 * - Sets `bot_stats` (seasons 3–40, contests 5–150, won 10–45%, winnings) only when not yet set.
 * - Sets `country_code` (mostly "IN", ~8% international) and staggers `created_at` over 3–18 months.
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const User = require('../src/models/user.model');
const { deterministicBotBaseline, normalizeUsername, validateUsername } = require('../src/services/username.service');

const ALT_COUNTRIES = ['AE', 'SG', 'US', 'GB'];

function loadCsvUsernames() {
  const candidates = [
    path.join(__dirname, '..', 'bot_usernames.csv'),
    path.join(__dirname, '..', '..', 'bot_usernames.csv'),
  ];
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    return fs.readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .map((line) => line.split(',')[0].trim())
      .filter((val) => val && val.toLowerCase() !== 'username')
      .map(normalizeUsername)
      .filter((u) => !validateUsername(u));
  }
  return [];
}

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  const csvNames = loadCsvUsernames();
  const bots = await User.find({ is_test_user: true }).select('_id old_id username bot_stats country_code created_at').lean();
  const taken = new Set(
    (await User.find({ username: { $ne: null } }).select('username').lean()).map((u) => u.username),
  );

  let updated = 0;
  let csvIdx = 0;
  const nowMs = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;

  for (const bot of bots) {
    const set = {};
    if (!bot.bot_stats || !bot.bot_stats.base_contests_joined) {
      set.bot_stats = deterministicBotBaseline({ ...bot, is_test_user: true });
    }
    if (!bot.country_code) {
      const seed = Number(String(bot._id).slice(-4).replace(/[^0-9a-f]/gi, '') || '0');
      set.country_code = (parseInt(seed, 16) % 12 === 0) ? ALT_COUNTRIES[parseInt(seed, 16) % ALT_COUNTRIES.length] : 'IN';
    }
    if (!bot.created_at || nowMs - new Date(bot.created_at).getTime() < 7 * dayMs) {
      const daysAgo = 90 + Math.floor(Math.random() * 450); // 3–18 months ago
      set.created_at = new Date(nowMs - daysAgo * dayMs);
    }
    while (csvIdx < csvNames.length && taken.has(csvNames[csvIdx])) csvIdx += 1;
    if (csvIdx < csvNames.length) {
      set.username = csvNames[csvIdx];
      taken.add(csvNames[csvIdx]);
      csvIdx += 1;
    }
    if (Object.keys(set).length) {
      await User.updateOne({ _id: bot._id }, { $set: set });
      updated += 1;
    }
  }

  console.log(JSON.stringify({ total_bots: bots.length, updated, csv_usernames_loaded: csvNames.length }));
  await mongoose.disconnect();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
