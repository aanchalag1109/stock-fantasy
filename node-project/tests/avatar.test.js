const test = require('node:test');
const assert = require('node:assert');
const avatar = require('../src/helpers/avatar');

const ids = Array.from({ length: 200 }, (_, i) => ({ _id: `6571a1b2c3d4e5f60789${String(i).padStart(4, '0')}` }));

test('own photo wins; otherwise a built-in pool avatar', () => {
  avatar._set([]);
  assert.match(avatar.avatarUrl({ _id: 'a', profile_image: 'uploads/profiles/a.png' }), /uploads\/profiles\/a\.png$/);
  assert.match(avatar.avatarUrl({ _id: 'b' }), /default-avatars\/avatar-[1-5]\.png$/);
  assert.match(avatar.avatarUrl(null), /default-avatars\/avatar-[1-5]\.png$/);
});

test('same person always gets the same avatar; people are mixed across all 5; bots share the pool', () => {
  avatar._set([]);
  const seen = new Set();
  ids.forEach((u) => {
    const first = avatar.avatarUrl(u);
    assert.strictEqual(avatar.avatarUrl({ ...u }), first);
    assert.strictEqual(avatar.avatarUrl({ ...u, is_test_user: true }), first); // bots use the same pool/rule
    seen.add(first);
  });
  assert.strictEqual(seen.size, 5);
});

test('admin links replace the pool; bad links are rejected', () => {
  const { urls, invalid } = avatar.parseUrlList('https://cdn.example.com/a.png\n\n javascript:alert(1) \nhttps://cdn.example.com/b.png\nhttps://cdn.example.com/a.png');
  assert.deepStrictEqual(urls, ['https://cdn.example.com/a.png', 'https://cdn.example.com/b.png']);
  assert.deepStrictEqual(invalid, ['javascript:alert(1)']);
  avatar._set(urls);
  ids.slice(0, 20).forEach((u) => assert.ok(urls.includes(avatar.avatarUrl(u))));
  avatar._set([]);
});
