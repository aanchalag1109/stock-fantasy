const test = require('node:test');
const assert = require('node:assert');
const avatar = require('../src/helpers/avatar');

test('own photo wins; otherwise bots and real users get different defaults', () => {
  avatar._set({});
  const own = avatar.avatarUrl({ profile_image: 'uploads/profiles/a.png', is_test_user: true });
  assert.match(own, /uploads\/profiles\/a\.png$/);
  assert.match(avatar.avatarUrl({ name: 'x' }), /default-avatars\/user\.png$/);
  assert.match(avatar.avatarUrl({ name: 'b', is_test_user: true }), /default-avatars\/bot\.png$/);
  assert.match(avatar.avatarUrl(null), /default-avatars\/user\.png$/);
});

test('admin-set avatar links replace the built-in ones, per kind', () => {
  avatar._set({ bot: 'https://cdn.example.com/bot.png' });
  assert.strictEqual(avatar.avatarUrl({ is_test_user: true }), 'https://cdn.example.com/bot.png');
  assert.match(avatar.avatarUrl({}), /default-avatars\/user\.png$/);
  assert.strictEqual(avatar.cleanUrl('javascript:alert(1)'), '');
  avatar._set({});
});
