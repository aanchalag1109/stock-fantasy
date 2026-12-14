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
