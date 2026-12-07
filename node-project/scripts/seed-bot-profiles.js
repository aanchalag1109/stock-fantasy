'use strict';

/**
 * Idempotent script to populate realistic, persistent baseline profiles for bot users (`is_test_user: true`)
 * and normalize all real users' usernames to lowercase.
 * - Reads `bot_usernames.csv` (`username,country`) from node-project/ or project root if present.
 * - Sets `bot_stats` (seasons 3–40, contests 5–150, won 10–45%, winnings) only when not yet set.
 * - Sets `country_code` (from CSV country, else mostly "IN", ~8% international) and staggers `created_at` over 3–18 months.
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const User = require('../src/models/user.model');
const { deterministicBotBaseline, normalizeUsername, validateUsername } = require('../src/services/username.service');

const ALT_COUNTRIES = ['AE', 'SG', 'US', 'GB'];
const COUNTRY_MAP = {
  india: 'IN',
  'united states': 'US',
  usa: 'US',
  'united kingdom': 'GB',
  uk: 'GB',
  singapore: 'SG',
  uae: 'AE',
  'united arab emirates': 'AE',
};

function loadCsvEntries() {
  const candidates = [
    path.join(__dirname, '..', 'bot_usernames.csv'),
    path.join(__dirname, '..', '..', 'bot_usernames.csv'),
  ];
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    return fs.readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .map((line) => {
        const [rawUser, rawCountry] = line.split(',').map((s) => (s || '').trim());
        if (!rawUser || rawUser.toLowerCase() === 'username') return null;
        const username = normalizeUsername(rawUser);
        if (validateUsername(username)) return null;
        const country_code = COUNTRY_MAP[(rawCountry || '').toLowerCase()] || null;
        return { username, country_code };
      })
      .filter(Boolean);
  }
  return [];
}

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);

  // Normalize all existing usernames to lowercase and deduplicate any case-insensitive collisions (keep oldest)
  const allWithUsername = await User.find({ username: { $ne: null } })
    .select('_id username created_at')
    .sort({ created_at: 1, _id: 1 })
    .lean();
  const seenUsernames = new Set();
  let lowercasedOrDeduped = 0;
  for (const u of allWithUsername) {
    let target = normalizeUsername(u.username);
    if (!target) continue;
    if (seenUsernames.has(target)) {
      let n = 1;
      while (seenUsernames.has(`${target.slice(0, 26)}_${n}`)) n += 1;
      target = `${target.slice(0, 26)}_${n}`;
    }
    seenUsernames.add(target);
    if (target !== u.username) {
      await User.updateOne({ _id: u._id }, { $set: { username: target } });
      lowercasedOrDeduped += 1;
    }
  }

  const csvEntries = loadCsvEntries();
  const bots = await User.find({ is_test_user: true }).select('_id old_id username bot_stats country_code created_at').lean();
  const realTaken = new Set(
    (await User.find({ is_test_user: { $ne: true }, username: { $ne: null } }).select('username').lean()).map((u) => normalizeUsername(u.username)),
  );
  const usedInRun = new Set(realTaken);

  let updated = 0;
  let csvIdx = 0;
  const nowMs = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;

  for (const bot of bots) {
    const set = {};
    if (!bot.bot_stats || !bot.bot_stats.base_contests_joined) {
      set.bot_stats = deterministicBotBaseline({ ...bot, is_test_user: true });
    }
    if (!bot.created_at || nowMs - new Date(bot.created_at).getTime() < 7 * dayMs) {
      const daysAgo = 90 + Math.floor(Math.random() * 450); // 3–18 months ago
      set.created_at = new Date(nowMs - daysAgo * dayMs);
    }
    while (csvIdx < csvEntries.length && usedInRun.has(csvEntries[csvIdx].username)) csvIdx += 1;
    if (csvIdx < csvEntries.length) {
      set.username = csvEntries[csvIdx].username;
      if (csvEntries[csvIdx].country_code) set.country_code = csvEntries[csvIdx].country_code;
      usedInRun.add(csvEntries[csvIdx].username);
      csvIdx += 1;
    } else if (!bot.country_code) {
      const seed = Number(String(bot._id).slice(-4).replace(/[^0-9a-f]/gi, '') || '0');
      set.country_code = (parseInt(seed, 16) % 12 === 0) ? ALT_COUNTRIES[parseInt(seed, 16) % ALT_COUNTRIES.length] : 'IN';
    }
    if (Object.keys(set).length) {
      await User.updateOne({ _id: bot._id }, { $set: set });
      updated += 1;
    }
  }

  console.log(JSON.stringify({ total_bots: bots.length, updated, lowercasedOrDeduped, csv_usernames_loaded: csvEntries.length }));
  await mongoose.disconnect();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
