'use strict';

/**
 * NEW IMPLEMENTATION — NODE.JS PROJECT
 *
 * Feature: Usernames, Profanity/Bad-Word Filtering, and Auto-Generation
 * Purpose: Validate user-chosen usernames (format, reserved words, bad words),
 *          and generate unique, clean usernames for new signups, existing users, and bots.
 */

const crypto = require('crypto');
const { publicId, absoluteUrl } = require('../helpers/mobile-compat');
const { avatarUrl } = require('../helpers/avatar');

const MIN_LENGTH = 3;
const MAX_LENGTH = 30;
const USERNAME_REGEX = /^[a-z0-9_.]+$/;

const RESERVED_WORDS = new Set([
  'admin', 'administrator', 'superadmin', 'moderator', 'mod', 'support', 'help',
  'official', 'probtrade', 'system', 'root', 'staff', 'team', 'security',
  'api', 'www', 'null', 'undefined', 'unknown', 'anonymous', 'deleted',
]);

// Common English & Hindi/Hinglish profanity/slurs/abusive terms (normalized lowercase, no separators)
const BAD_WORDS = [
  'fuck', 'fucker', 'fucking', 'fuk', 'fck', 'fuc', 'shit', 'sh1t', 'bullshit',
  'bitch', 'btch', 'asshole', 'arsehole', 'bastard', 'dick', 'cock', 'pussy',
  'cunt', 'whore', 'slut', 'prostitute', 'porn', 'porno', 'xxx', 'sex', 'sexy',
  'nude', 'naked', 'boob', 'boobs', 'tits', 'penis', 'vagina', 'rape', 'rapist',
  'nigga', 'nigger', 'faggot', 'fag', 'retard', 'retarded', 'scam', 'scammer',
  'fraud', 'hacker', 'chutiya', 'chutiye', 'chut', 'bhosdike', 'bhosdi', 'bhosda',
  'madarchod', 'maderchod', 'mc', 'bc', 'behenchod', 'bhenchod', 'bhen',
  'lund', 'lauda', 'lavda', 'lawda', 'gand', 'gaand', 'gandu', 'gaandu',
  'harami', 'haramkhor', 'kamina', 'kamine', 'kutta', 'kutte', 'kutiya',
  'randi', 'raand', 'chinal', 'chinaal', 'saala', 'saale', 'kutti', 'ullu',
  'tatti', 'suar', 'chakka', 'hijra', 'dalla', 'dalal', 'bhadwa', 'bhadwe',
  'chodu', 'chod', 'jhatu', 'jhant', 'tatte', 'chutmarike', 'maa_ki',
];

const SHORT_EXACT_BAD_WORDS = new Set(['mc', 'bc', 'ass', 'cum', 'fag', 'fuk', 'fck', 'fuc', 'sex', 'xxx']);
const SUBSTRING_BAD_WORDS = BAD_WORDS.filter((w) => !SHORT_EXACT_BAD_WORDS.has(w) && w.length >= 4);

function normalizeUsername(raw) {
  return String(raw || '').trim().toLowerCase();
}

function deLeet(str) {
  return str
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/7/g, 't')
    .replace(/@/g, 'a')
    .replace(/\$/g, 's');
}

/**
 * Checks whether a normalized username contains reserved or abusive/bad words.
 * Checks both raw tokens (split on `_`) and collapsed/de-leeted forms.
 */
function containsBadWord(rawUsername) {
  const lower = normalizeUsername(rawUsername);
  if (!lower) return false;

  const tokens = lower.split(/[_.]+/).filter(Boolean);
  for (const token of tokens) {
    const plain = deLeet(token);
    if (RESERVED_WORDS.has(token) || RESERVED_WORDS.has(plain)) return 'reserved';
    if (SHORT_EXACT_BAD_WORDS.has(token) || SHORT_EXACT_BAD_WORDS.has(plain)) return 'bad_word';
  }

  const collapsed = lower.replace(/[_.]/g, '');
  const collapsedPlain = deLeet(collapsed);
  if (RESERVED_WORDS.has(collapsed) || RESERVED_WORDS.has(collapsedPlain)) return 'reserved';

  for (const bad of SUBSTRING_BAD_WORDS) {
    if (collapsed.includes(bad) || collapsedPlain.includes(bad)) {
      return 'bad_word';
    }
  }
  return false;
}

/**
 * Validates a user-provided username.
 * Returns null if valid, or a user-friendly error message string if invalid.
 */
function validateUsername(raw) {
  const value = normalizeUsername(raw);
  if (!value) return 'Username is required.';
  if (value.length < MIN_LENGTH || value.length > MAX_LENGTH) {
    return `Username must be ${MIN_LENGTH}–${MAX_LENGTH} characters.`;
  }
  if (!USERNAME_REGEX.test(value)) {
    return 'Username can only contain lowercase letters, numbers, dots (.), and underscores (_).';
  }
  if (/^[._]|[._]$/.test(value) || /[._]{2}/.test(value)) {
    return 'Username cannot start or end with a dot/underscore or contain consecutive dots/underscores.';
  }
  const reason = containsBadWord(value);
  if (reason === 'reserved') {
    return 'This username is reserved and cannot be used.';
  }
  if (reason === 'bad_word') {
    return 'This username contains inappropriate language and is not allowed.';
  }
  return null;
}

/**
 * Converts a display name or email local-part into a clean base slug for auto-generation.
 */
function slugifyName(name) {
  let slug = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/__+/g, '_');

  if (!slug || slug.length < MIN_LENGTH || containsBadWord(slug)) {
    slug = 'trader';
  }
  if (slug.length > MAX_LENGTH - 6) {
    slug = slug.slice(0, MAX_LENGTH - 6).replace(/_+$/g, '') || 'trader';
  }
  return slug;
}

/**
 * Generates a unique, valid username given a base name and an async `isTaken(candidate)` predicate.
 */
async function generateUniqueUsername(baseName, isTaken) {
  const base = slugifyName(baseName);
  if (!validateUsername(base) && !(await isTaken(base))) {
    return base;
  }
  for (let i = 1; i <= 50; i += 1) {
    const suffix = i <= 20 ? String(i) : String(crypto.randomInt(100, 9999));
    const candidate = `${base.slice(0, MAX_LENGTH - suffix.length - 1)}_${suffix}`.replace(/__+/g, '_');
    if (!validateUsername(candidate) && !(await isTaken(candidate))) {
      return candidate;
    }
  }
  const fallback = `trader_${crypto.randomBytes(4).toString('hex')}`;
  return fallback;
}

const escapeRegExp = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function isUsernameTaken(User, username, excludeUserId = null) {
  const normalized = normalizeUsername(username);
  if (!normalized) return false;
  const matcher = { $regex: new RegExp(`^${escapeRegExp(normalized)}$`, 'i') };
  const query = excludeUserId
    ? { username: matcher, _id: { $ne: excludeUserId } }
    : { username: matcher };
  return Boolean(await User.findOne(query).select('_id').lean());
}

/**
 * Validates and resolves a username during signup.
 * If `rawUsername` is omitted/empty, auto-generates a clean, unique username from `fallbackName`.
 */
async function resolveForSignup(User, rawUsername, fallbackName) {
  const provided = typeof rawUsername === 'string' && rawUsername.trim() !== '';
  if (!provided) {
    const generated = await generateUniqueUsername(fallbackName, (candidate) => isUsernameTaken(User, candidate));
    return { ok: true, username: generated };
  }
  const username = normalizeUsername(rawUsername);
  const problem = validateUsername(username);
  if (problem) {
    return { ok: false, status: 400, message: problem, errors: { username: [problem] } };
  }
  if (await isUsernameTaken(User, username)) {
    const msg = 'This username is already taken.';
    return { ok: false, status: 409, message: msg, errors: { username: [msg] } };
  }
  return { ok: true, username };
}

/**
 * Validates and resolves a username change during profile update.
 * Returns `{ ok: true, changed: false }` when `rawUsername` is omitted or unchanged.
 */
async function resolveForUpdate(User, user, rawUsername) {
  if (rawUsername === undefined || rawUsername === null || String(rawUsername).trim() === '') {
    return { ok: true, changed: false, username: user.username || null };
  }
  const username = normalizeUsername(rawUsername);
  if (user.username && username === user.username) {
    return { ok: true, changed: false, username };
  }
  const problem = validateUsername(username);
  if (problem) {
    return { ok: false, status: 422, message: problem, errors: { username: [problem] } };
  }
  if (await isUsernameTaken(User, username, user._id)) {
    const msg = 'This username is already taken.';
    return { ok: false, status: 409, message: msg, errors: { username: [msg] } };
  }
  return { ok: true, changed: true, username };
}

/** Returns only safe, non-sensitive public fields for a player's public profile. */
const DIAL_COUNTRY_CODES = [
  ['971', 'AE'], ['977', 'NP'], ['974', 'QA'], ['973', 'BH'], ['968', 'OM'],
  ['966', 'SA'], ['965', 'KW'], ['880', 'BD'], ['94', 'LK'], ['92', 'PK'],
  ['91', 'IN'], ['86', 'CN'], ['81', 'JP'], ['65', 'SG'], ['64', 'NZ'],
  ['63', 'PH'], ['62', 'ID'], ['61', 'AU'], ['60', 'MY'], ['55', 'BR'],
  ['52', 'MX'], ['49', 'DE'], ['44', 'GB'], ['33', 'FR'], ['7', 'RU'], ['1', 'US'],
];

function countryCodeFromMobile(mobile) {
  const raw = String(mobile || '').trim();
  if (!raw) return null;
  const digits = raw.replace(/\D+/g, '').replace(/^00/, '');
  if (!digits) return null;
  if (digits.length === 10 && /^[6-9]/.test(digits)) return 'IN';
  for (const [dial, iso] of DIAL_COUNTRY_CODES) {
    if (digits.startsWith(dial) && digits.length >= dial.length + 7) return iso;
  }
  return digits.length === 10 ? 'IN' : null;
}

function deterministicBotBaseline(user) {
  if (!user || !user.is_test_user) return { base_seasons_played: 0, base_contests_joined: 0, base_contests_won: 0, base_winnings: 0 };
  if (user.bot_stats && user.bot_stats.base_contests_joined > 0) return user.bot_stats;
  const seedStr = String(user._id || user.old_id || user.username || 'bot');
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i += 1) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  const seasons = 3 + (h % 38); // 3..40
  const joined = Math.max(seasons, 5 + ((h >>> 6) % 146)); // 5..150, >= seasons
  const winPct = 10 + ((h >>> 14) % 36); // 10..45%
  const won = Math.max(1, Math.round((joined * winPct) / 100));
  const avgPrize = 25 + ((h >>> 20) % 95);
  return {
    base_seasons_played: seasons,
    base_contests_joined: joined,
    base_contests_won: won,
    base_winnings: won * avgPrize,
  };
}

function buildPublicProfile(user, stats = {}) {
  const base = deterministicBotBaseline(user);
  const joined = (Number(base.base_contests_joined) || 0) + (stats.contests_joined || 0);
  const rawWon = (Number(base.base_contests_won) || 0) + (stats.contests_won || 0);
  const won = joined > 0 ? Math.min(joined, rawWon) : 0;
  const seasons = (Number(base.base_seasons_played) || 0) + (stats.total_seasons_played || 0);
  const winnings = Math.round(((Number(base.base_winnings) || 0) + (Number(stats.total_winnings) || 0)) * 100) / 100;
  const winRate = joined > 0 ? Math.min(100, Math.round((won / joined) * 1000) / 10) : 0;
  const memberSince = user.created_at || null;
  return {
    id: publicId(user),
    username: user.username || null,
    name: user.name || 'User',
    profile_image: avatarUrl(user),
    country_code: user.country_code || countryCodeFromMobile(user.mobile) || (user.is_test_user ? 'IN' : null),
    portfolio_score: user.portfolio_score || 0,
    member_since: memberSince,
    joined_at: memberSince,
    contests_joined: joined,
    total_contests_joined: joined,
    contests_won: won,
    total_contests_won: won,
    win_rate: winRate,
    total_seasons_played: seasons,
    total_winnings: winnings,
  };
}

module.exports = {
  MIN_LENGTH,
  MAX_LENGTH,
  normalizeUsername,
  containsBadWord,
  validateUsername,
  slugifyName,
  generateUniqueUsername,
  isUsernameTaken,
  resolveForSignup,
  resolveForUpdate,
  countryCodeFromMobile,
  deterministicBotBaseline,
  buildPublicProfile,
};
