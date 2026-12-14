/**
 * Default contest ordering for the app listing.
 *   1. pinned contests first (pin_order ascending), when `pinned` is true
 *   2. manual `order` set by an admin (lower first); contests without one come after
 *   3. everything else: highest prize pool first; multiplier contests are listed after the others,
 *      highest entry fee first (125, 75, 25).
 */
const n = (v) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const hasOrder = (c) => c.order !== null && c.order !== undefined && c.order !== '' && Number.isFinite(Number(c.order));

function compareContests(a, b, { pinned = true } = {}) {
  if (pinned) {
    if (!!b.is_pinned !== !!a.is_pinned) return (b.is_pinned ? 1 : 0) - (a.is_pinned ? 1 : 0);
    if (a.is_pinned && n(a.pin_order) !== n(b.pin_order)) return n(a.pin_order) - n(b.pin_order);
  }
  const ao = hasOrder(a), bo = hasOrder(b);
  if (ao !== bo) return ao ? -1 : 1;
  if (ao && n(a.order) !== n(b.order)) return n(a.order) - n(b.order);
  const am = a.category === 'multiplier', bm = b.category === 'multiplier';
  if (am !== bm) return am ? 1 : -1;
  if (am) return n(b.entry_fee) - n(a.entry_fee) || n(b.prize_pool) - n(a.prize_pool);
  return n(b.prize_pool) - n(a.prize_pool);
}

const sortContests = (list, opts) => list.sort((a, b) => compareContests(a, b, opts));

module.exports = { compareContests, sortContests };
