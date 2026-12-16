/**
 * NEW IMPLEMENTATION — NODE.JS PROJECT
 *
 * Feature: Default profile avatars (client feedback)
 * Purpose: Users and bots without a profile photo used to come back with `profile_image: null`, which
 *          the app shows as a blank. avatarUrl() returns the user's own photo when there is one,
 *          otherwise one avatar from a shared pool of 5 pictures (public/default-avatars/avatar-1..5.png),
 *          the same pool for real users and bots. The pick is a stable hash of the user's id: mixed
 *          across people, but one person always gets the same picture.
 *          Admin → Settings → Default avatars can replace the pool with its own image links
 *          (one per line); blank = the built-in 5.
 *
 * The admin list lives in the settings collection under `default_avatars` = { urls: [...] } and is
 * cached for a minute, so a change reaches the API within 60 s without a restart.
 */

const { absoluteUrl } = require('./mobile-compat');

const SETTINGS_KEY = 'default_avatars';
const REFRESH_MS = 60 * 1000;
const MAX_AVATARS = 20;
const BUILT_IN = [1, 2, 3, 4, 5].map((n) => `default-avatars/avatar-${n}.png`);

let custom = []; // admin-set absolute URLs; empty = built-in pool
let timer = null;

/** A safe absolute http(s) URL, or ''. */
function cleanUrl(value) {
  const text = String(value == null ? '' : value).trim();
  if (!text || text.length > 500) return '';
  try {
    const url = new URL(text);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : '';
  } catch (err) {
    return '';
  }
}

/** Splits pasted text (one link per line) into clean URLs. Returns { urls, invalid: [lines] }. */
function parseUrlList(text) {
  const urls = [];
  const invalid = [];
  String(text == null ? '' : text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).forEach((line) => {
    const url = cleanUrl(line);
    if (url) { if (!urls.includes(url)) urls.push(url); } else invalid.push(line);
  });
  if (urls.length > MAX_AVATARS) invalid.push(`more than ${MAX_AVATARS} links`);
  return { urls: urls.slice(0, MAX_AVATARS), invalid };
}

async function refresh() {
  try {
    const Setting = require('../models/setting.model');
    const row = await Setting.findOne({ key: SETTINGS_KEY }).lean();
    const value = row && row.value && typeof row.value === 'object' ? row.value : {};
    custom = Array.isArray(value.urls) ? value.urls.map(cleanUrl).filter(Boolean) : [];
  } catch (err) {
    // keep the last known list
  }
}

/** Reload every minute (the admin panel runs in another process, so it cannot push changes). */
function start() {
  if (timer) return;
  refresh();
  timer = setInterval(refresh, REFRESH_MS);
  if (timer.unref) timer.unref();
}

/** FNV-1a, so the same id always lands on the same avatar. */
function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Default avatar URL for a user document: stable per person, the same pool for users and bots. */
function defaultAvatarFor(user) {
  const key = user && (user._id != null ? String(user._id) : user.old_id != null ? String(user.old_id) : user.username || '');
  const pool = custom.length ? custom : BUILT_IN;
  const pick = pool[hash(String(key || '')) % pool.length];
  return /^https?:\/\//i.test(pick) ? pick : absoluteUrl(pick);
}

/** The user's own photo, or a default avatar. Safe with null / un-populated values. */
function avatarUrl(user) {
  if (user && typeof user === 'object' && user.profile_image) return absoluteUrl(user.profile_image);
  return defaultAvatarFor(user && typeof user === 'object' ? user : null);
}

function _set(urls) { custom = Array.isArray(urls) ? urls : []; }

module.exports = { avatarUrl, defaultAvatarFor, cleanUrl, parseUrlList, refresh, start, hash, SETTINGS_KEY, BUILT_IN, _set };
