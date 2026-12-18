'use strict';

/**
 * NEW IMPLEMENTATION — NODE.JS PROJECT: client feedback — shared filters for the Sessions and
 * Contests lists: status, date range (IST calendar days), market type and sort.
 */

// Market type filter (All / Indian / US). `market` on a session is indian_stock | us_stock | crypto;
// sessions saved before that field existed count as Indian unless they are crypto.
const MARKET_OPTIONS = [
  { value: 'indian', label: 'Indian' },
  { value: 'us', label: 'US' },
];
const MARKET_VALUES = MARKET_OPTIONS.map((m) => m.value);

/** Mongo match on league sessions for a market filter value ('' = all). */
function sessionMarketMatch(market) {
  if (market === 'us') return { market: 'us_stock' };
  if (market === 'indian') {
    return { $or: [{ market: 'indian_stock' }, { market: { $in: [null, ''] }, market_type: { $ne: 'crypto' } }] };
  }
  return {};
}

/** 'indian' | 'us' | '' for a session document (same rule as sessionMarketMatch). */
function marketKeyOf(session) {
  if (!session) return '';
  if (session.market === 'us_stock') return 'us';
  if (session.market === 'indian_stock') return 'indian';
  if (!session.market && session.market_type !== 'crypto') return 'indian';
  return '';
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function validDay(value) {
  if (!DATE_RE.test(String(value || ''))) return '';
  return Number.isNaN(new Date(`${value}T00:00:00+05:30`).getTime()) ? '' : String(value);
}

/**
 * @param {object} query        req.query
 * @param {string[]} statuses   allowed status values
 * @param {object} [opts]
 * @param {string[]} [opts.sorts]       allowed sort values
 * @param {string} [opts.defaultSort]   used when none (or an unknown one) is given; left out of queryString
 * @param {string[]} [opts.categories]  allowed category values
 * @returns {{status:string, category:string, market:string, from:string, to:string, sort:string, range:object|null, queryString:string}}
 */
function parseListFilters(query, statuses, { sorts = ['latest', 'oldest'], defaultSort = 'latest', categories = [] } = {}) {
  const status = statuses.includes(query.status) ? query.status : '';
  let from = validDay(query.from);
  let to = validDay(query.to);
  if (from && to && from > to) [from, to] = [to, from];
  const sort = sorts.includes(query.sort) ? query.sort : defaultSort;
  const category = categories.includes(query.category) ? query.category : '';
  const market = MARKET_VALUES.includes(query.market) ? query.market : '';

  let range = null;
  if (from || to) {
    range = {};
    if (from) range.$gte = new Date(`${from}T00:00:00.000+05:30`);
    if (to) range.$lte = new Date(`${to}T23:59:59.999+05:30`);
  }

  // Everything except page, for pagination links and status tabs.
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  if (category) params.set('category', category);
  if (market) params.set('market', market);
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  if (sort !== defaultSort) params.set('sort', sort);

  return { status, category, market, from, to, sort, range, queryString: params.toString() };
}

/** Same filters with a different status (for the status tabs). */
function withStatus(filters, status) {
  const params = new URLSearchParams(filters.queryString);
  if (status) params.set('status', status); else params.delete('status');
  const qs = params.toString();
  return qs ? `?${qs}` : '?';
}

module.exports = { parseListFilters, withStatus, MARKET_OPTIONS, sessionMarketMatch, marketKeyOf };
