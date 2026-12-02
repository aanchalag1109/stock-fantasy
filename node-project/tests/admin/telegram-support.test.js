'use strict';

/**
 * NEW IMPLEMENTATION — NODE.JS PROJECT
 * Tests for Admin → Telegram Support Link setting and mobile API endpoints.
 */

const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

mongoose.set('bufferCommands', false);

const bcrypt = require('bcryptjs');
const request = require('supertest');
const logger = require('../../src/config/logger');
const User = require('../../src/models/user.model');
const Setting = require('../../src/models/setting.model');
const Ticket = require('../../src/models/ticket.model');
const AdminRole = require('../../src/models/admin-role.model');
const adminApp = require('../../src/admin/app');
const app = require('../../src/app');

logger.silent = true;
const { ObjectId } = mongoose.Types;
const HASH = bcrypt.hashSync('secret123', 4);

let db;
const same = (a, b) => (a == null && b == null) || String(a) === String(b);
function matches(doc, f = {}) {
  return Object.entries(f).every(([k, c]) => {
    if (k === '$or') return c.some((x) => matches(doc, x));
    const v = doc[k];
    if (c && typeof c === 'object' && !(c instanceof ObjectId) && !(c instanceof Date)) {
      return Object.entries(c).every(([op, arg]) => {
        if (op === '$in') return arg.some((a) => same(v, a));
        throw new Error(`unsupported ${op}`);
      });
    }
    return same(v, c);
  });
}
const query = (getRows, one) => {
  let rows = null;
  const resolve = () => { rows = getRows(); return one ? rows[0] || null : rows; };
  const q = { sort: () => q, select: () => q, lean: () => q, limit: () => q, then: (a, b) => Promise.resolve().then(resolve).then(a, b) };
  return q;
};

[[User, 'users'], [Setting, 'settings'], [Ticket, 'tickets'], [AdminRole, 'roles']].forEach(([M, name]) => {
  M.find = (f) => query(() => db[name].filter((d) => matches(d, f)));
  M.findOne = (f) => query(() => db[name].filter((d) => matches(d, f)), true);
  M.findById = (id) => query(() => db[name].filter((d) => same(d._id, id)), true);
  M.findOneAndUpdate = async (f, u) => {
    const existing = db[name].find((d) => matches(d, f));
    if (existing) { Object.assign(existing, u.$set || u); return existing; }
    const created = { _id: new ObjectId(), ...(u.$set || u) };
    db[name].push(created);
    return created;
  };
});

describe('Admin Telegram Support Link & App APIs', () => {
  let agent;

  beforeEach(async () => {
    db = {
      users: [{ _id: new ObjectId(), name: 'Super', email: 'super@test.local', password: HASH, is_admin: true, is_super_admin: true }],
      settings: [],
      tickets: [],
      roles: [],
    };
    agent = request.agent(adminApp);
    await agent.post('/login').type('form').send({ email: 'super@test.local', password: 'secret123' });
  });

  test('admin can view, validate, save, and disable the Telegram support link', async () => {
    const page = await agent.get('/settings');
    assert.equal(page.status, 200);
    assert.match(page.text, /Telegram Support Link/);

    const bad = await agent.post('/settings/telegram-support').type('form').send({
      telegram_support_link: 'not-a-url', telegram_support_enabled: '1',
    });
    assert.equal(bad.status, 422);
    assert.match(bad.text, /enter a full link starting with https/);

    const saved = await agent.post('/settings/telegram-support').type('form').send({
      telegram_support_link: 'https://t.me/ProbTradeSupport', telegram_support_enabled: '1',
    });
    assert.equal(saved.status, 302);

    const supportRes = await request(app).get('/api/v1/support-links');
    assert.equal(supportRes.status, 200);
    assert.equal(supportRes.body.telegram_support_link, 'https://t.me/ProbTradeSupport');
    assert.equal(supportRes.body.enabled, true);

    const settingsRes = await request(app).get('/api/v1/settings');
    assert.equal(settingsRes.body.telegram_support_link, 'https://t.me/ProbTradeSupport');

    const ticketsRes = await request(app).get('/api/v1/tickets?user_id=123');
    assert.equal(ticketsRes.body.telegram_support_link, 'https://t.me/ProbTradeSupport');

    await agent.post('/settings/telegram-support').type('form').send({
      telegram_support_link: 'https://t.me/ProbTradeSupport',
    });
    const disabledRes = await request(app).get('/api/v1/support-links');
    assert.equal(disabledRes.body.telegram_support_link, null);
    assert.equal(disabledRes.body.enabled, false);
  });
});
