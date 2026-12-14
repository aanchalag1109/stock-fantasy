'use strict';

/**
 * READ-ONLY report: data left behind by deleted sessions, and session ids that were handed out twice.
 * Changes nothing (only find / aggregate / count).
 *
 *   node scripts/reports/orphan-session-report.js            summary + up to 20 rows per section
 *   node scripts/reports/orphan-session-report.js --all      every row
 *
 * Sections
 *  1. Saved baskets whose session no longer exists (orphans).
 *  2. Baskets attached to an existing session but created BEFORE that session — they belonged to a
 *     deleted session whose numeric id was given to the new one (the reported bug).
 *  3. Contests detached from a deleted session (league_session_id null) that are still open, with
 *     their entries and entry fees not yet refunded.
 *  4. Duplicate numeric ids (old_id) in sessions / contests.
 */

require('dotenv').config();
const mongoose = require('mongoose');
const LeagueSession = require('../../src/models/league-session.model');
const SavedBasket = require('../../src/models/saved-basket.model');
const Contest = require('../../src/models/contest.model');
const ContestEntry = require('../../src/models/contest-entry.model');
const Transaction = require('../../src/models/transaction.model');

const SHOW_ALL = process.argv.includes('--all');
const LIMIT = 20;
const iso = (d) => (d ? new Date(d).toISOString() : '-');
const show = (rows) => (SHOW_ALL ? rows : rows.slice(0, LIMIT));
const more = (rows) => (!SHOW_ALL && rows.length > LIMIT ? console.log(`   … ${rows.length - LIMIT} more (use --all)`) : null);

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`Orphan session report — ${new Date().toISOString()} — db "${mongoose.connection.name}" (read-only)\n`);

  const sessions = await LeagueSession.find({}).select('_id old_id name created_at status').lean();
  const byKey = new Map();
  sessions.forEach((s) => { byKey.set(String(s._id), s); if (s.old_id != null) byKey.set(String(s.old_id), s); });
  console.log(`Sessions in db: ${sessions.length}`);

  // 1 + 2
  const baskets = await SavedBasket.find({}).select('_id old_id user_id session_id contest_id is_standalone created_at').lean();
  const orphans = [];
  const reused = [];
  for (const b of baskets) {
    const s = byKey.get(String(b.session_id));
    if (!s) orphans.push(b);
    else if (b.created_at && s.created_at && new Date(b.created_at) < new Date(s.created_at)) reused.push({ b, s });
  }
  const entryBasketIds = new Set((await ContestEntry.distinct('basket_id')).map(String));
  const inEntry = (b) => entryBasketIds.has(String(b._id)) || (b.old_id != null && entryBasketIds.has(String(b.old_id)));

  console.log(`\n1. Baskets whose session no longer exists: ${orphans.length} (users: ${new Set(orphans.map((b) => String(b.user_id))).size}, used in a contest entry: ${orphans.filter(inEntry).length})`);
  const orphanBySession = new Map();
  orphans.forEach((b) => orphanBySession.set(String(b.session_id), (orphanBySession.get(String(b.session_id)) || 0) + 1));
  show([...orphanBySession]).forEach(([sid, n]) => console.log(`   session_id ${sid}: ${n} basket(s)`));
  more([...orphanBySession]);

  console.log(`\n2. Baskets created before the session they point to (id reused after a delete): ${reused.length} (used in a contest entry: ${reused.filter(({ b }) => inEntry(b)).length})`);
  const reusedBySession = new Map();
  reused.forEach(({ b, s }) => {
    const k = String(s.old_id != null ? s.old_id : s._id);
    const row = reusedBySession.get(k) || { s, n: 0, oldest: b.created_at };
    row.n += 1; if (new Date(b.created_at) < new Date(row.oldest)) row.oldest = b.created_at;
    reusedBySession.set(k, row);
  });
  show([...reusedBySession]).forEach(([k, r]) => console.log(`   session ${k} "${r.s.name}" (created ${iso(r.s.created_at)}, ${r.s.status}): ${r.n} older basket(s), oldest ${iso(r.oldest)}`));
  more([...reusedBySession]);

  // 3
  const detached = await Contest.find({ league_session_id: null }).select('_id old_id status entry_fee prizes_distributed created_at').lean();
  const open = detached.filter((c) => ['active', 'live', 'upcoming', undefined, null].includes(c.status) && c.prizes_distributed !== true);
  console.log(`\n3. Contests with no session: ${detached.length}; still open: ${open.length}`);
  let unrefundedTotal = 0;
  for (const c of show(open)) {
    const label = c.old_id != null ? c.old_id : c._id;
    const entries = await ContestEntry.find({ contest_id: { $in: [c._id, c.old_id].filter((x) => x != null) } }).select('_id old_id fee_from_winnings fee_from_deposit').lean();
    const refunds = await Transaction.countDocuments({ type: 'refund', contest_id: { $in: [label, String(label)] } });
    const fees = entries.reduce((sum, e) => sum + (e.fee_from_winnings != null || e.fee_from_deposit != null
      ? Number(e.fee_from_winnings || 0) + Number(e.fee_from_deposit || 0) : Number(c.entry_fee || 0)), 0);
    if (refunds < entries.length) unrefundedTotal += fees;
    console.log(`   contest ${label} (${c.status || 'active'}, fee ${c.entry_fee}): ${entries.length} entr(ies), ${refunds} refund txn(s), fees paid ${fees.toFixed(2)}`);
  }
  more(open);
  console.log(`   entry fees in open contests without a matching number of refunds (shown rows): ${unrefundedTotal.toFixed(2)}`);

  // 4
  for (const [label, Model] of [['sessions', LeagueSession], ['contests', Contest]]) {
    const dups = await Model.aggregate([
      { $match: { old_id: { $type: 'number' } } },
      { $group: { _id: '$old_id', n: { $sum: 1 } } },
      { $match: { n: { $gt: 1 } } },
      { $sort: { _id: 1 } },
    ]);
    console.log(`\n4. Duplicate old_id in ${label}: ${dups.length}${dups.length ? ' → ' + show(dups).map((d) => `${d._id}×${d.n}`).join(', ') : ''}`);
  }

  await mongoose.disconnect();
}

run().catch(async (err) => { console.error(err); await mongoose.disconnect().catch(() => {}); process.exit(1); });
