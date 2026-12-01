'use strict';

/**
 * Backfill unique, clean usernames for all existing users and bots (is_test_user: true).
 * Safe & idempotent: users who already have a valid username are left untouched.
 *
 * Usage: npm --prefix node-project run migrate:usernames
 */

const { connectDB, disconnectDB } = require('../../src/config/database');
const User = require('../../src/models/user.model');
const usernameService = require('../../src/services/username.service');

async function backfillUsernames() {
  const taken = new Set();
  const existing = await User.find({ username: { $exists: true, $ne: null } }).select('username').lean();
  existing.forEach((u) => {
    if (u.username) taken.add(String(u.username).toLowerCase());
  });

  const users = await User.find({
    $or: [{ username: { $exists: false } }, { username: null }, { username: '' }],
  })
    .select('_id name email is_test_user username')
    .sort({ created_at: 1, _id: 1 })
    .lean();

  let updatedUsers = 0;
  let updatedBots = 0;

  for (const user of users) {
    const emailLocal = user.email ? String(user.email).split('@')[0] : '';
    const base = (user.name && user.name !== 'User') ? user.name : (emailLocal || 'trader');

    const username = await usernameService.generateUniqueUsername(base, async (candidate) => taken.has(candidate));
    taken.add(username);

    await User.updateOne({ _id: user._id }, { $set: { username } });
    if (user.is_test_user) updatedBots += 1;
    else updatedUsers += 1;
  }

  return { totalProcessed: users.length, updatedUsers, updatedBots };
}

if (require.main === module) {
  (async () => {
    try {
      await connectDB();
      const result = await backfillUsernames();
      console.log('Username backfill complete:', result);
      await disconnectDB();
      process.exit(0);
    } catch (err) {
      console.error('Username backfill failed:', err);
      process.exit(1);
    }
  })();
}

module.exports = { backfillUsernames };
