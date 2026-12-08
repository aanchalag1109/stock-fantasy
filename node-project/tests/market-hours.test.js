'use strict';

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { checkSessionMarketStatus } = require('../public/js/market-hours');

describe('MarketHours.checkSessionMarketStatus', () => {
  test('returns null when no market selected', () => {
    assert.equal(checkSessionMarketStatus('', '', ''), null);
  });

  test('crypto is always open 24/7', () => {
    const res = checkSessionMarketStatus('crypto', '', '');
    assert.equal(res.level, 'success');
    assert.match(res.title, /24\/7/);
  });

  test('indian_stock open during 09:15-15:30 IST on weekday', () => {
    const res = checkSessionMarketStatus('indian_stock', '2026-12-08T10:00:00+05:30', '2026-12-08T15:30:00+05:30');
    assert.equal(res.level, 'success');
    assert.equal(res.title, 'Market Open');
  });

  test('indian_stock closed after 15:30 IST', () => {
    const res = checkSessionMarketStatus('indian_stock', '2026-12-08T19:00:00+05:30', '2026-12-08T19:10:00+05:30');
    assert.equal(res.level, 'warning');
    assert.equal(res.title, 'Market Closed');
  });

  test('indian_stock partially closed when crossing 15:30 IST', () => {
    const res = checkSessionMarketStatus('indian_stock', '2026-12-08T15:00:00+05:30', '2026-12-08T16:00:00+05:30');
    assert.equal(res.level, 'warning');
    assert.equal(res.title, 'Market Partially Closed');
  });

  test('indian_stock closed on weekend', () => {
    const res = checkSessionMarketStatus('indian_stock', '2026-12-06T11:00:00+05:30', '2026-12-06T12:00:00+05:30');
    assert.equal(res.level, 'warning');
    assert.equal(res.title, 'Market Closed');
  });

  test('us_stock open during 09:30-16:00 ET (20:00-21:00 IST in Dec)', () => {
    const res = checkSessionMarketStatus('us_stock', '2026-12-08T20:30:00+05:30', '2026-12-08T21:30:00+05:30');
    assert.equal(res.level, 'success');
    assert.equal(res.title, 'Market Open');
  });

  test('us_stock closed outside ET hours', () => {
    const res = checkSessionMarketStatus('us_stock', '2026-12-08T12:00:00+05:30', '2026-12-08T13:00:00+05:30');
    assert.equal(res.level, 'warning');
    assert.equal(res.title, 'Market Closed');
  });

  test('falls back to current market status when start/end not chosen yet', () => {
    const openNow = new Date('2026-12-08T11:00:00+05:30');
    const closedNow = new Date('2026-12-08T19:00:00+05:30');
    assert.equal(checkSessionMarketStatus('indian_stock', '', '', openNow).title, 'Market Currently Open');
    assert.equal(checkSessionMarketStatus('indian_stock', '', '', closedNow).title, 'Market Currently Closed');
  });
});
