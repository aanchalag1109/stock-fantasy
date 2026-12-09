'use strict';

/**
 * NEW IMPLEMENTATION — NODE.JS PROJECT
 *
 * Feature: Automated Notifications and Notification Management
 * Purpose: Store the mobile app's Firebase (FCM) device tokens on the user.
 * Origin: Newly implemented in node-project; not directly converted
 *          from the original PHP implementation.
 *
 * Important: Keep this implementation distinguishable from the
 * original PHP project when comparing functionality in the future.
 *
 * A user can be signed in on several devices: every device's token is kept in
 * `fcm_tokens` (the most recent MAX_DEVICES), and pushes go to all of them.
 * `fcm_token` is still kept as the most recent token, so it is null exactly when the
 * user has no device (older code and admin screens read it).
 *
 * One device token belongs to one user: when a phone logs in to another account
 * the token is removed from the previous account, so the old user's pushes stop
 * reaching that phone.
 */

const User = require('../../models/user.model');

const MAX_TOKEN_LENGTH = 4096;
const MAX_DEVICES = 10;

/** Returns the trimmed token, or null when the value is not a usable FCM token. */
function parseToken(value) {
  if (typeof value !== 'string') return null;
  const token = value.trim();
  if (!token || token.length > MAX_TOKEN_LENGTH || /\s/.test(token)) return null;
  return token;
}

/** Every device token of a user document, oldest first (includes a legacy single `fcm_token`). */
function tokensOf(user) {
  if (!user) return [];
  const list = [...(Array.isArray(user.fcm_tokens) ? user.fcm_tokens : []), user.fcm_token].filter((t) => typeof t === 'string' && t);
  return [...new Set(list.reverse())].reverse(); // a repeated token counts at its latest position
}

const idOf = (user) => (user && user._id ? user._id : user);

/** Removes one token from a user; `fcm_token` falls back to their latest remaining token. */
async function removeToken(userId, token) {
  const current = await User.findOne({ _id: userId }).select('fcm_token fcm_tokens').lean();
  if (!current) return [];
  const before = tokensOf(current);
  if (!before.includes(token)) return before;
  const remaining = before.filter((t) => t !== token);
  await User.updateOne({ _id: userId }, { $set: { fcm_tokens: remaining, fcm_token: remaining.length ? remaining[remaining.length - 1] : null } });
  return remaining;
}

/** Adds `token` to the user (a document or an _id) and detaches it from any other account. */
async function assignToken(user, token) {
  const userId = idOf(user);
  const others = await User.find({ _id: { $ne: userId }, $or: [{ fcm_token: token }, { fcm_tokens: token }] }).select('_id').lean();
  for (const other of others) await removeToken(other._id, token);

  const current = await User.findOne({ _id: userId }).select('fcm_token fcm_tokens').lean();
  const tokens = [...tokensOf(current).filter((t) => t !== token), token].slice(-MAX_DEVICES);
  await User.updateOne({ _id: userId }, { $set: { fcm_tokens: tokens, fcm_token: token } });
  if (user && user._id) Object.assign(user, { fcm_token: token, fcm_tokens: tokens });
}

/** Logout. With `token`, removes only that device; without, removes every device of the user. */
async function clearToken(user, token) {
  const userId = idOf(user);
  if (token) return removeToken(userId, token);
  await User.updateOne({ _id: userId }, { $set: { fcm_token: null, fcm_tokens: [] } });
  return [];
}

module.exports = { parseToken, tokensOf, assignToken, clearToken, removeToken, MAX_TOKEN_LENGTH, MAX_DEVICES };
