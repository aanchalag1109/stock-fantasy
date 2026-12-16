'use strict';

/**
 * NEW IMPLEMENTATION — NODE.JS PROJECT
 *
 * Feature: Default profile avatars (client feedback)
 * Purpose: Users and bots without a profile photo used to come back with `profile_image: null`, which
 *          the app shows as a blank. avatarUrl() returns the user's own photo when there is one,
 *          otherwise a default avatar: one for real users and a different one for bots.
 *          The defaults can be changed from admin → Settings → Default avatars (image URLs); until
 *          then the pictures in public/default-avatars/ (user.png, bot.png) are used.
 *
 * The admin choice lives in the settings collection under `default_avatars` = { user, bot } and is
 * cached for a minute, so a change reaches the API within 60 s without a restart.
 */

const { absoluteUrl } = require('./mobile-compat');

const SETTINGS_KEY = 'default_avatars';
const REFRESH_MS = 60 * 1000;
const BUILT_IN = { user: 'default-avatars/user.png', bot: 'default-avatars/bot.png' };

let custom = { user: '', bot: '' };
let loadedAt = 0;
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

async function refresh() {
  try {
    const Setting = require('../models/setting.model');
    const row = await Setting.findOne({ key: SETTINGS_KEY }).lean();
    const value = row && row.value && typeof row.value === 'object' ? row.value : {};
    custom = { user: cleanUrl(value.user), bot: cleanUrl(value.bot) };
    loadedAt = Date.now();
  } catch (err) {
    // keep the last known values
  }
}

/** Reload every minute (the admin panel runs in another process, so it cannot push changes). */
function start() {
  if (timer) return;
  refresh();
  timer = setInterval(refresh, REFRESH_MS);
  if (timer.unref) timer.unref();
}

const kindOf = (user) => (user && user.is_test_user ? 'bot' : 'user');

/** Default avatar URL for a user document (bots get the bot avatar). */
function defaultAvatarFor(user) {
  const kind = kindOf(user);
  return custom[kind] || absoluteUrl(BUILT_IN[kind]);
}

/** The user's own photo, or the default avatar. Safe with null / un-populated values. */
function avatarUrl(user) {
  if (user && typeof user === 'object' && user.profile_image) return absoluteUrl(user.profile_image);
  return defaultAvatarFor(user && typeof user === 'object' ? user : null);
}

function _set(values) { custom = { user: '', bot: '', ...values }; loadedAt = Date.now(); }

module.exports = { avatarUrl, defaultAvatarFor, cleanUrl, refresh, start, SETTINGS_KEY, _set, get loadedAt() { return loadedAt; } };
