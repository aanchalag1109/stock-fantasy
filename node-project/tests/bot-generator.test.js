'use strict';

const { describe, test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const User = require('../src/models/user.model');
const { loadBotCsvEntries, displayNameFromUsername, generateBotUsers } = require('../src/services/bot-generator.service');

describe('bot-generator.service', () => {
  const origFind = User.find;
  const origInsertMany = User.insertMany;

  beforeEach(() => {
    User.find = () => ({ select: () => ({ lean: async () => [{ username: 'shreyag73' }] }) });
    User.insertMany = async (docs) => docs;
  });

  afterEach(() => {
    User.find = origFind;
    User.insertMany = origInsertMany;
  });

  test('loads CSV entries and formats display names cleanly', () => {
    const entries = loadBotCsvEntries();
    assert.ok(entries.length >= 6000);
    assert.equal(displayNameFromUsername('vikram.vyas'), 'Vikram Vyas');
    assert.equal(displayNameFromUsername('nishant.jaiswal192'), 'Nishant Jaiswal');
    assert.equal(displayNameFromUsername('karan_kaur'), 'Karan Kaur');
  });

  test('generateBotUsers skips taken usernames, uses 000 prefix mobiles, and sets bot_stats', async () => {
    const docs = await generateBotUsers(5);
    assert.equal(docs.length, 5);
    assert.ok(docs.every((d) => d.username !== 'shreyag73'));
    assert.ok(docs.every((d) => !/^Test User /i.test(d.name)));
    assert.ok(docs.every((d) => /^000\d{10}$/.test(d.mobile)));
    assert.ok(docs.every((d) => d.is_test_user === true));
    assert.ok(docs.every((d) => d.bot_stats && d.bot_stats.base_contests_joined > 0));
    assert.ok(docs.every((d) => d.country_code === 'IN' || d.country_code === 'US'));
  });
});
