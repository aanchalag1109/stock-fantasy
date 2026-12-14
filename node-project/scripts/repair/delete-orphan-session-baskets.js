'use strict';

/**
 * Deletes saved baskets left behind by deleted sessions: the basket has a session_id, no session has
 * that id any more, and no contest entry uses the basket. Baskets with no session_id are not touched.
 *
 *   node scripts/repair/delete-orphan-session-baskets.js            dry run (lists, changes nothing)
 *   node scripts/repair/delete-orphan-session-baskets.js --apply    writes a backup JSON, then deletes
 *
 * Restore: node scripts/repair/delete-orphan-session-baskets.js --restore <backup.json>
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const { EJSON } = require('bson');
const LeagueSession = require('../../src/models/league-session.model');
const SavedBasket = require('../../src/models/saved-basket.model');
const ContestEntry = require('../../src/models/contest-entry.model');

async function findOrphans() {
  const sessions = await LeagueSession.find({}).select('_id old_id').lean();
  const keys = new Set();
  sessions.forEach((s) => { keys.add(String(s._id)); if (s.old_id != null) keys.add(String(s.old_id)); });
  const used = new Set((await ContestEntry.distinct('basket_id')).map(String));
  const baskets = await SavedBasket.find({ session_id: { $ne: null } }).lean();
  return baskets.filter((b) => !keys.has(String(b.session_id))
    && !used.has(String(b._id)) && !(b.old_id != null && used.has(String(b.old_id))));
}

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  const coll = mongoose.connection.db.collection(SavedBasket.collection.collectionName);
  const restoreAt = process.argv.indexOf('--restore');
  if (restoreAt > -1) {
    const docs = EJSON.parse(fs.readFileSync(process.argv[restoreAt + 1], 'utf8'));
    let restored = 0;
    for (const d of docs) { const r = await coll.replaceOne({ _id: d._id }, d, { upsert: true }); restored += r.upsertedCount + r.modifiedCount; }
    console.log(`Restored ${restored} of ${docs.length} basket(s).`);
    return mongoose.disconnect();
  }

  const orphans = await findOrphans();
  console.log(`Orphan baskets (deleted session, not in any contest entry): ${orphans.length}`);
  orphans.forEach((b) => console.log(`  ${b._id} old_id=${b.old_id ?? '-'} user=${b.user_id} session=${b.session_id} serial=${b.serial_no} created=${b.created_at && b.created_at.toISOString()}`));

  if (!process.argv.includes('--apply') || !orphans.length) {
    if (orphans.length) console.log('\nDry run. Re-run with --apply to back up and delete.');
    return mongoose.disconnect();
  }
  const dir = path.join(__dirname, '..', '..', 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `orphan-baskets-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  const raw = await coll.find({ _id: { $in: orphans.map((b) => b._id) } }).toArray();
  fs.writeFileSync(file, EJSON.stringify(raw, null, 2, { relaxed: false }));
  console.log(`\nBackup: ${file} (${raw.length} docs)`);
  const res = await coll.deleteMany({ _id: { $in: raw.map((d) => d._id) } });
  console.log(`Deleted ${res.deletedCount} basket(s).`);
  await mongoose.disconnect();
}

run().catch(async (err) => { console.error(err); await mongoose.disconnect().catch(() => {}); process.exit(1); });
