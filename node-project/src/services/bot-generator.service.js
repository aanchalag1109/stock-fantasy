'use strict';

const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const User = require('../models/user.model');
const { deterministicBotBaseline, normalizeUsername, validateUsername } = require('./username.service');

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

function loadBotCsvEntries() {
  const candidates = [
    path.join(__dirname, '..', '..', 'bot_usernames.csv'),
    path.join(__dirname, '..', '..', '..', 'bot_usernames.csv'),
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
        const country_code = COUNTRY_MAP[(rawCountry || '').toLowerCase()] || 'IN';
        return { username, country_code };
      })
      .filter(Boolean);
  }
  return [];
}

function displayNameFromUsername(username) {
  const cleaned = String(username || '').replace(/\d+$/, '');
  const parts = cleaned.split(/[._]+/).filter(Boolean);
  if (!parts.length) return 'Trader';
  return parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(' ');
}

async function generateBotUsers(count = 100) {
  const csvEntries = loadBotCsvEntries();
  const existing = await User.find({ username: { $ne: null } }).select('username').lean();
  const taken = new Set(existing.map((u) => normalizeUsername(u.username)).filter(Boolean));

  const hash = await bcrypt.hash('password', 8);
  const stamp = Date.now();
  const nowMs = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  const docs = [];
  let csvIdx = 0;

  for (let i = 0; i < count; i += 1) {
    while (csvIdx < csvEntries.length && taken.has(csvEntries[csvIdx].username)) csvIdx += 1;
    let username;
    let country_code = 'IN';
    if (csvIdx < csvEntries.length) {
      username = csvEntries[csvIdx].username;
      country_code = csvEntries[csvIdx].country_code;
      csvIdx += 1;
    } else {
      username = `trader_${String(stamp).slice(-6)}_${i + 1}`;
      while (taken.has(username)) username = `trader_${String(stamp).slice(-6)}_${i + 1}_${Math.floor(Math.random() * 100)}`;
    }
    taken.add(username);

    const _id = new mongoose.Types.ObjectId();
    const daysAgo = 90 + Math.floor(Math.random() * 450);
    docs.push({
      _id,
      name: displayNameFromUsername(username),
      username,
      email: `${username}@bot.probtrade.local`,
      mobile: `000${String(stamp).slice(-8)}${String(i).padStart(2, '0')}`,
      password: hash,
      is_test_user: true,
      country_code,
      deposit_balance: 10000,
      winnings_balance: 0,
      created_at: new Date(nowMs - daysAgo * dayMs),
      bot_stats: deterministicBotBaseline({ _id, username, is_test_user: true }),
    });
  }

  await User.insertMany(docs, { ordered: false }).catch(() => {});
  return docs;
}

async function syncAllCsvBots() {
  const csvEntries = loadBotCsvEntries();
  if (!csvEntries.length) return { created: 0, total_csv: 0 };

  const existing = await User.find({ username: { $ne: null } }).select('username mobile').lean();
  const takenUsernames = new Set(existing.map((u) => normalizeUsername(u.username)).filter(Boolean));
  const takenMobiles = new Set(existing.map((u) => String(u.mobile || '')).filter(Boolean));

  const missing = csvEntries.filter((e) => !takenUsernames.has(e.username));
  if (!missing.length) return { created: 0, total_csv: csvEntries.length };

  const hash = await bcrypt.hash('password', 8);
  const nowMs = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  let seq = 1000000001;
  const docs = missing.map((entry) => {
    const _id = new mongoose.Types.ObjectId();
    let mobile = `000${seq}`;
    while (takenMobiles.has(mobile)) {
      seq += 1;
      mobile = `000${seq}`;
    }
    takenMobiles.add(mobile);
    seq += 1;
    const daysAgo = 90 + Math.floor(Math.random() * 450);
    return {
      _id,
      name: displayNameFromUsername(entry.username),
      username: entry.username,
      email: `${entry.username}@bot.probtrade.local`,
      mobile,
      password: hash,
      is_test_user: true,
      country_code: entry.country_code,
      deposit_balance: 10000,
      winnings_balance: 0,
      created_at: new Date(nowMs - daysAgo * dayMs),
      bot_stats: deterministicBotBaseline({ _id, username: entry.username, is_test_user: true }),
    };
  });

  let created = 0;
  for (let i = 0; i < docs.length; i += 500) {
    const batch = docs.slice(i, i + 500);
    const res = await User.insertMany(batch, { ordered: false }).catch((err) => (err && err.insertedDocs) || []);
    created += Array.isArray(res) ? res.length : batch.length;
  }
  return { created, total_csv: csvEntries.length };
}

module.exports = { loadBotCsvEntries, displayNameFromUsername, generateBotUsers, syncAllCsvBots };
