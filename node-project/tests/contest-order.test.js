const test = require('node:test');
const assert = require('node:assert');
const { sortContests } = require('../src/helpers/contest-order');

test('multiplier by entry fee desc, others by prize pool desc, order first', () => {
  const l = [
    { id: 'm25', category: 'multiplier', entry_fee: 25 }, { id: 'm125', category: 'multiplier', entry_fee: 125 },
    { id: 'm75', category: 'multiplier', entry_fee: 75 }, { id: 'a', category: 'mega', prize_pool: 100 },
    { id: 'b', category: 'mega', prize_pool: 900 }, { id: 'o', category: 'mega', prize_pool: 1, order: 1 },
    { id: 'p', category: 'mega', prize_pool: 5, is_pinned: true },
  ];
  assert.deepStrictEqual(sortContests(l).map((c) => c.id), ['p', 'o', 'b', 'a', 'm125', 'm75', 'm25']);
});

test('category order groups types first (numbered before blank), contest order inside a type', () => {
  const l = [
    { id: 'm', category: 'mega', prize_pool: 500 }, { id: 'e1', category: 'equal', prize_pool: 100 },
    { id: 'e2', category: 'equal', prize_pool: 900 }, { id: 'e0', category: 'equal', prize_pool: 1, order: 0 },
    { id: 'w', category: 'winner_takes_all', prize_pool: 50 }, { id: 'x', category: 'multiplier', entry_fee: 25 },
  ];
  const out = sortContests(l, { categoryOrder: { equal: 1, mega: 2, multiplier: null } }).map((c) => c.id);
  assert.deepStrictEqual(out, ['e0', 'e2', 'e1', 'm', 'w', 'x']);
});
