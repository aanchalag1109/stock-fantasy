'use strict';

const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const SessionTemplate = require('../../models/session-template.model');
const LeagueSession = require('../../models/league-session.model');
const Contest = require('../../models/contest.model');
const MarketTypeCategory = require('../../models/market-type-category.model');
const Payment = require('../../models/payment.model');
const User = require('../../models/user.model');
const Asset = require('../../models/asset.model');
const Transaction = require('../../models/transaction.model');
const ContestEntry = require('../../models/contest-entry.model');
const ContestPerformancePrize = require('../../models/contest-performance-prize.model');
const { render, renderStandalone } = require('../helpers/render');
// NEW IMPLEMENTATION — NODE.JS PROJECT: Contest Automation (Pending Prizes payout)
const prizePayout = require('../../services/contest-automation/prize-payout.service');
const logger = require('../../config/logger');
const formats = require('../../services/contest-formats'); // NEW IMPLEMENTATION — NODE.JS PROJECT: contest formats
// NEW IMPLEMENTATION — NODE.JS PROJECT: market types, dynamic categories, session-level asset assignment
const markets = require('../../services/markets');
const sessionAssets = require('../../services/session-assets.service');
const { ensureOldId } = require('../../helpers/mobile-compat');
const { imageChange } = require('../helpers/session-image-upload'); // NEW IMPLEMENTATION — NODE.JS PROJECT
// PHP PARITY: Payment Orders actions
const paymentOrders = require('../../services/payment-orders.service');
// PHP PARITY: Performance "How It Works" diagnostics
const performanceTools = require('../../services/performance-tools.service');
const { withCurrentPools, dynamicPrizeRows, advertisedPerWinner, paidPrizeRows } = require('../../services/contest-automation/contest-scoring'); // NEW IMPLEMENTATION — NODE.JS PROJECT

function fmt(d) {
  if (!d) return '—';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

const templates = {
  index: async (req, res) => {
    const items = await SessionTemplate.find().sort({ created_at: -1 }).lean();
    await render(res, 'templates/index', { title: 'Saved Templates', templates: items, admin: req.session.admin });
  },
  edit: async (req, res) => {
    const template = await SessionTemplate.findById(req.params.id).lean();
    if (!template) { req.flash('error', 'Template not found'); return res.redirect('/templates'); }
    // NEW IMPLEMENTATION — NODE.JS PROJECT: market type + category ↔ asset picker (as Create Session)
    const selection = sessionAssets.selectionOf(template);
    render(res, 'templates/edit', {
      title: 'Edit Template', template,
      market: markets.marketOfSession(template), marketOptions: markets.MARKETS,
      selection, selectedCategoryIds: Object.keys(selection),
      admin: req.session.admin,
    });
  },
  // Rebuilds the template's assets in the format session create reads:
  // { "<category>": [{ asset_symbol, asset_name, category_name, category_id }] }.
  // NEW IMPLEMENTATION — NODE.JS PROJECT: validated with the same rules as a session (market,
  // active categories of that market, one category per asset, each category's minimum).
  update: async (req, res) => {
    const template = await SessionTemplate.findById(req.params.id).lean();
    if (!template) { req.flash('error', 'Template not found'); return res.redirect('/templates'); }
    const market = markets.isMarket(req.body.market) ? req.body.market : markets.marketOfSession(template);
    const set = {
      template_name: req.body.template_name,
      name: req.body.name,
      market,
      market_type: markets.typeOf(market),
      max_stocks: parseInt(req.body.max_stocks, 10) || 5,
      // NEW IMPLEMENTATION — NODE.JS PROJECT: replace or remove the template image (client feedback)
      ...imageChange(req),
    };
    // Only replace the assets once the picker has loaded (assets_loaded=1), so a page error can
    // never wipe them.
    if (req.body.assets_loaded === '1') {
      const { selection, categoryIds } = sessionAssets.parseSelection(req.body);
      const assignment = await sessionAssets.buildAssignment({ market, selection, categoryIds });
      if (assignment.errors.length) {
        req.flash('error', assignment.errors.join(' '));
        return res.redirect(`/templates/${template._id}/edit`);
      }
      set.assets_data = sessionAssets.templateAssetsData(assignment.rows);
    }
    await SessionTemplate.findByIdAndUpdate(template._id, set);
    req.flash('success', 'Template updated successfully!');
    res.redirect('/templates');
  },
  destroy: async (req, res) => {
    await SessionTemplate.findByIdAndDelete(req.params.id);
    req.flash('success', 'Template deleted successfully!');
    res.redirect('/templates');
  },
};

async function findSession(id) {
  const mongoose = require('mongoose');
  if (mongoose.isValidObjectId(id)) {
    const session = await LeagueSession.findById(id).lean();
    if (session) return session;
  }
  if (/^\d+$/.test(String(id))) {
    return LeagueSession.findOne({ old_id: Number(id) }).lean();
  }
  return null;
}

const performance = {
  index: async (req, res) => {
    const sessions = await LeagueSession.find().sort({ created_at: -1, old_id: -1 }).lean();
    await render(res, 'performance/index', { title: 'Performance - Sessions', sessions, admin: req.session.admin });
  },
  session: async (req, res) => {
    const session = await findSession(req.params.id);
    if (!session) { req.flash('error', 'Session not found'); return res.redirect('/performance'); }
    const keys = [session._id];
    if (session.old_id != null) keys.push(session.old_id);
    const contests = await Contest.find({ league_session_id: { $in: keys } }).lean();
    await withCurrentPools(contests); // NEW IMPLEMENTATION — NODE.JS PROJECT (client feedback): current pool (actual joins once live)
    const contestKeys = contests.flatMap((contest) => [contest._id, contest.old_id].filter((id) => id != null));
    const joined = contestKeys.length
      ? await ContestEntry.aggregate([
        { $match: { contest_id: { $in: contestKeys } } },
        { $group: { _id: '$contest_id', count: { $sum: 1 } } },
      ])
      : [];
    const joinedByKey = new Map(joined.map((row) => [String(row._id), row.count]));
    contests.forEach((contest) => {
      contest.joined_count = (joinedByKey.get(String(contest._id)) || 0)
        + (contest.old_id != null ? (joinedByKey.get(String(contest.old_id)) || 0) : 0);
      contest.max_participants = contest.participants || 0;
    });
    await render(res, 'performance/session', {
      title: 'Session Details',
      session,
      contests,
      admin: req.session.admin,
    });
  },
  // Contest Calculation Details — mirrors PHP PerformanceController::show($contestId)
  show: async (req, res) => {
    try {
      const contestId = String(req.params.id);
      // Resolve contest by ObjectId or old_id
      let contest = null;
      if (mongoose.isValidObjectId(contestId)) {
        contest = await Contest.findById(contestId).lean();
      }
      if (!contest && /^\d+$/.test(contestId)) {
        contest = await Contest.findOne({ old_id: Number(contestId) }).lean();
      }
      if (!contest) {
        req.flash('error', 'Contest not found');
        return res.redirect('/performance');
      }

      // Resolve session
      const sessionRef = contest.league_session_id;
      const sessionClauses = [];
      if (sessionRef != null && String(sessionRef).length === 24) sessionClauses.push({ _id: sessionRef });
      if (sessionRef != null && /^\d+$/.test(String(sessionRef)) && String(sessionRef).length < 24) {
        sessionClauses.push({ old_id: Number(sessionRef) });
      }
      const session = sessionClauses.length
        ? await LeagueSession.findOne({ $or: sessionClauses }).lean()
        : null;

      contest.session_name   = session ? session.name : '';
      contest.session_status = session ? session.status : 'upcoming';
      contest.session_id     = session ? String(session._id) : '';

      // Prices stored on session assets array (MongoDB schema)
      const sessionAssets = session ? (session.assets || []) : [];
      const startPrices = {};
      const endPrices   = {};
      sessionAssets.forEach(a => {
        if (a.start_price != null) startPrices[a.asset_symbol] = a.start_price;
        if (a.end_price   != null) endPrices[a.asset_symbol]   = a.end_price;
      });

      // Participants
      const contestKeys = [contest._id];
      if (contest.old_id != null) contestKeys.push(contest.old_id);
      const entries = await ContestEntry.find({ contest_id: { $in: contestKeys } })
        .sort({ total_score: -1 }).lean();

      const entryUserIds = [...new Set(entries.map(e => String(e.user_id)))];
      const people = entryUserIds.length
        ? await User.find({
            $or: [
              { _id: { $in: entryUserIds.filter(id => id.length === 24) } },
              { old_id: { $in: entryUserIds.filter(id => /^\d+$/.test(id) && id.length < 24).map(Number) } },
            ],
          }).select('old_id name mobile winnings_balance').lean()
        : [];
      const peopleByKey = new Map();
      people.forEach(p => {
        peopleByKey.set(String(p._id), p);
        if (p.old_id != null) peopleByKey.set(String(p.old_id), p);
      });

      const participants = entries.map(e => {
        const person = peopleByKey.get(String(e.user_id));
        return {
          ...e,
          user_name:        person ? person.name : null,
          user_mobile:      person ? person.mobile : null,
          winnings_balance: person ? (person.winnings_balance || 0) : 0,
        };
      });

      const actualParticipantsCount = participants.length;
      const entryFee          = Number(contest.entry_fee || 0);
      const platformFeePercent = Number(contest.platform_fee || 0);
      const winningPercent    = Number(contest.winning_percentage || 30);
      const totalPool         = actualParticipantsCount * entryFee;
      const platformFeeAmount = totalPool * (platformFeePercent / 100);
      // NEW IMPLEMENTATION — NODE.JS PROJECT: Nx winners get exactly N × entry fee (formats.payablePool)
      const actualPrizePool   = formats.payablePool(contest, actualParticipantsCount, totalPool - platformFeeAmount);
      let actualWinnersCount  = Math.floor(actualParticipantsCount * (winningPercent / 100));
      if (actualWinnersCount < 1 && actualParticipantsCount > 0) actualWinnersCount = 1;
      if (actualParticipantsCount === 0) actualWinnersCount = 0;
      // NEW IMPLEMENTATION — NODE.JS PROJECT: h2h / WTA / Nx have their own winner rule
      if (formats.isNewFormat(contest)) actualWinnersCount = formats.winnersFor(contest, actualParticipantsCount);

      const sessionStatus    = contest.session_status;

      // NEW IMPLEMENTATION — NODE.JS PROJECT (client feedback): the same prize table the app shows and the
      // payout pays — the saved one before the start (and always for fixed-prize contests), the actual-joins
      // one (dynamicPrizeRows) once live. This page used to carry its own copy of the tables (only up to 100).
      let flexibleDistribution = [];
      const savedRows = (() => {
        let rows = contest.prize_distribution;
        if (typeof rows === 'string') { try { rows = JSON.parse(rows); } catch { rows = []; } }
        return Array.isArray(rows) ? rows : [];
      })();
      if (formats.isFixedPool(contest) || !['live', 'completed'].includes(sessionStatus)) {
        flexibleDistribution = savedRows.map((item) => {
          const rankStart = parseInt(item.rank_start || 1, 10);
          const rankEnd = parseInt(item.rank_end || rankStart, 10);
          const winners = rankEnd - rankStart + 1;
          const perWinner = advertisedPerWinner(item, Number(contest.prize_pool) || 0, formats.isFixedPool(contest));
          return { label: `Ranks ${rankStart}-${rankEnd}`, winners, percent: Number(item.percent ?? item.percentage ?? item.prize_percent ?? 0), prize: perWinner * winners, perWinner };
        });
      } else {
        const live = dynamicPrizeRows(contest, actualParticipantsCount);
        actualWinnersCount = live.winners;
        // an already-paid contest shows the rows it was paid with
        flexibleDistribution = ((await paidPrizeRows(contest)) || live.rows).map((row) => ({
          label: `Ranks ${row.rank_start}-${row.rank_end}`,
          winners: row.winners_count,
          percent: row.percentage,
          prize: row.prize_amount,
          perWinner: row.per_winner_amount,
        }));
      }

      const stats = {
        total_participants:    actualParticipantsCount,
        profitable_users:      participants.filter(p => Number(p.total_score) > 0).length,
        avg_score:             actualParticipantsCount ? (participants.reduce((s, p) => s + Number(p.total_score || 0), 0) / actualParticipantsCount).toFixed(2) : 0,
        highest_score:         participants.reduce((m, p) => Math.max(m, Number(p.total_score || 0)), 0),
        total_pool_generated:  totalPool,
        platform_fee_collected: platformFeeAmount,
        actual_prize_pool:     actualPrizePool,
        actual_winners:        actualWinnersCount,
        start_prices_count:    Object.keys(startPrices).length,
        end_prices_count:      Object.keys(endPrices).length,
      };

      // PHP PARITY: "How It Works" modal (system checks, calculation steps, prices timing) —
      // check 7 counts this contest's transactions for its participants, as PHP does.
      const label = contest.old_id != null ? contest.old_id : contest._id;
      const participantKeys = [...new Set(entries.map(e => e.user_id).filter(v => v != null))];
      const transactionCount = participantKeys.length
        ? await Transaction.countDocuments({
            user_id: { $in: participantKeys },
            $or: [
              { contest_id: { $in: [...contestKeys, String(label)] } },
              // label is a number or an ObjectId (letters/digits only), so it is safe inside the pattern
              { description: new RegExp(`Contest #${label}\\b`) },
            ],
          })
        : 0;
      const diag = performanceTools.diagnostics({ contest, session, participants, stats, flexibleDistribution, transactionCount });

      await render(res, 'performance/contest', {
        title: `Contest #${contest.old_id || contest._id} — Calculation`,
        contest,
        session,
        startPrices,
        endPrices,
        participants,
        stats,
        flexibleDistribution,
        diag,
        admin: req.session.admin,
      });
    } catch (err) {
      console.error('performance.show error:', err);
      req.flash('error', 'Error loading contest data: ' + err.message);
      res.redirect('/performance');
    }
  },
};


function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function istBounds(from, to) {
  const range = {};
  if (from) range.$gte = new Date(`${from}T00:00:00+05:30`);
  if (to) range.$lte = new Date(`${to}T23:59:59.999+05:30`);
  return Object.keys(range).length ? range : null;
}

function formatIst(date, style) {
  if (!date) return '';
  const dt = new Date(date);
  if (Number.isNaN(dt.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).formatToParts(dt);
  const get = (type) => (parts.find((part) => part.type === type) || {}).value || '';
  const hour = get('hour').padStart(2, '0');
  const clock = `${hour}:${get('minute')} ${String(get('dayPeriod')).toUpperCase()}`;
  const day = `${get('day')} ${get('month')} ${get('year')}`;
  if (style === 'date') return day;
  if (style === 'short') return `${get('day')} ${get('month')}, ${clock}`;
  return `${day}, ${clock}`;
}

function money2(value) {
  return Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function docKeys(doc) {
  if (!doc) return [];
  return [doc._id, doc.old_id].filter((id) => id != null);
}

function mappedTotal(map, doc) {
  let total = 0;
  if (map.has(String(doc._id))) total += map.get(String(doc._id));
  if (doc.old_id != null && map.has(String(doc.old_id))) total += map.get(String(doc.old_id));
  return total;
}

async function findDoc(Model, id) {
  const mongoose = require('mongoose');
  const value = String(id);
  if (value.length === 24 && mongoose.isValidObjectId(value)) {
    const doc = await Model.findById(value).lean();
    if (doc) return doc;
  }
  if (/^\d+$/.test(value)) return Model.findOne({ old_id: Number(value) }).lean();
  return null;
}

function latestMatch(match) {
  return [
    { $match: match },
    { $addFields: { created_missing: { $cond: [{ $ifNull: ['$created_at', false] }, 1, 0] } } },
    { $sort: { created_missing: -1, created_at: -1 } },
    { $project: { created_missing: 0 } },
  ];
}

const contestAnalysis = {
  index: async (req, res) => {
    const { from_date = '', to_date = '', status = '' } = req.query;
    const match = {};
    if (status) match.status = status;
    const bounds = istBounds(from_date, to_date);
    if (bounds) match.start_time = bounds;
    const sessions = await LeagueSession.aggregate(latestMatch(match));
    await render(res, 'contest_analysis/index', {
      title: 'Contest Analysis',
      sessions,
      from_date,
      to_date,
      status,
      formatIst,
      admin: req.session.admin,
    });
  },
  users: async (req, res) => {
    const { search = '', from_date = '', to_date = '' } = req.query;
    const match = { is_admin: { $ne: true } };
    if (search) {
      const pattern = new RegExp(escapeRegex(search), 'i');
      match.$or = [{ name: pattern }, { mobile: pattern }, { email: pattern }];
    }
    const bounds = istBounds(from_date, to_date);
    if (bounds) match.created_at = bounds;
    const users = await User.aggregate(latestMatch(match));
    const [entryRows, winRows] = await Promise.all([
      ContestEntry.aggregate([{ $group: { _id: '$user_id', count: { $sum: 1 } } }]),
      Transaction.aggregate([
        { $match: { type: 'winnings' } },
        { $group: { _id: '$user_id', total: { $sum: '$amount' } } },
      ]),
    ]);
    const contestsByUser = new Map(entryRows.map((row) => [String(row._id), row.count]));
    const winningsByUser = new Map(winRows.map((row) => [String(row._id), row.total]));
    users.forEach((user) => {
      user.total_contests = mappedTotal(contestsByUser, user);
      user.total_winnings = mappedTotal(winningsByUser, user);
    });
    await render(res, 'contest_analysis/users', {
      title: 'Users Analysis',
      users,
      search,
      from_date,
      to_date,
      formatIst,
      money2,
      admin: req.session.admin,
    });
  },
  session: async (req, res) => {
    const session = await findDoc(LeagueSession, req.params.id);
    if (!session) { req.flash('error', 'Session not found'); return res.redirect('/contest-analysis'); }
    const contests = await Contest.find({ league_session_id: { $in: docKeys(session) } }).sort({ old_id: 1 }).lean();
    await withCurrentPools(contests); // NEW IMPLEMENTATION — NODE.JS PROJECT (client feedback): current pool (actual joins once live)
    const contestKeys = contests.flatMap(docKeys);
    const [playerRows, winRows] = contestKeys.length
      ? await Promise.all([
        ContestEntry.aggregate([
          { $match: { contest_id: { $in: contestKeys } } },
          { $group: { _id: '$contest_id', count: { $sum: 1 } } },
        ]),
        Transaction.aggregate([
          { $match: { contest_id: { $in: contestKeys }, type: 'contest_winning' } },
          { $group: { _id: '$contest_id', total: { $sum: '$amount' } } },
        ]),
      ])
      : [[], []];
    const players = new Map(playerRows.map((row) => [String(row._id), row.count]));
    const winnings = new Map(winRows.map((row) => [String(row._id), row.total]));
    const contestsData = contests.map((contest) => ({
      id: contest.old_id || contest._id,
      category: contest.category,
      entry_fee: contest.entry_fee,
      prize_pool: contest.prize_pool,
      status: contest.status,
      total_players: mappedTotal(players, contest),
      total_winnings: mappedTotal(winnings, contest),
    }));
    await render(res, 'contest_analysis/session', {
      title: session.name,
      session,
      contestsData,
      money2,
      admin: req.session.admin,
    });
  },
  contest: async (req, res) => {
    const contest = await findDoc(Contest, req.params.id);
    if (!contest) { req.flash('error', 'Contest not found'); return res.redirect('/contest-analysis'); }
    const sessionRef = contest.league_session_id;
    const sessionClause = [];
    if (sessionRef != null && String(sessionRef).length === 24) sessionClause.push({ _id: sessionRef });
    if (sessionRef != null && /^\d+$/.test(String(sessionRef)) && String(sessionRef).length < 24) {
      sessionClause.push({ old_id: Number(sessionRef) });
    }
    const session = sessionClause.length
      ? await LeagueSession.findOne({ $or: sessionClause }).select('old_id name').lean()
      : null;
    contest.session_name = session ? session.name : '';
    contest.session_ref = session ? (session.old_id || session._id) : '';

    const userFilter = req.query.user_id ? String(req.query.user_id) : '';
    let userKeys = null;
    if (userFilter) {
      const person = await findDoc(User, userFilter);
      userKeys = person ? docKeys(person) : [userFilter];
    }

    const entryMatch = { contest_id: { $in: docKeys(contest) } };
    if (userKeys) entryMatch.user_id = { $in: userKeys };
    const entries = await ContestEntry.find(entryMatch).sort({ rank: 1 }).lean();
    const entryUserIds = [...new Set(entries.map((entry) => String(entry.user_id)))];
    const people = entryUserIds.length
      ? await User.find({
        $or: [
          { _id: { $in: entryUserIds.filter((id) => id.length === 24) } },
          { old_id: { $in: entryUserIds.filter((id) => /^\d+$/.test(id)).map(Number) } },
        ],
      }).select('old_id name mobile').lean()
      : [];
    const peopleByKey = new Map();
    people.forEach((person) => {
      peopleByKey.set(String(person._id), person);
      if (person.old_id != null) peopleByKey.set(String(person.old_id), person);
    });
    const leaderboard = entries.map((entry) => {
      const person = peopleByKey.get(String(entry.user_id));
      return {
        rank: entry.rank,
        name: person ? person.name : null,
        mobile: person ? person.mobile : null,
        total_score: entry.total_score,
        user_id: person && person.old_id != null ? person.old_id : entry.user_id,
      };
    });

    const txnMatch = { contest_id: { $in: docKeys(contest) }, type: 'winnings' };
    if (userKeys) txnMatch.user_id = { $in: userKeys };
    const txns = await Transaction.find(txnMatch).sort({ amount: -1 }).lean();
    const txnUserIds = [...new Set(txns.map((txn) => String(txn.user_id)))];
    const txnPeople = txnUserIds.length
      ? await User.find({
        $or: [
          { _id: { $in: txnUserIds.filter((id) => id.length === 24) } },
          { old_id: { $in: txnUserIds.filter((id) => /^\d+$/.test(id)).map(Number) } },
        ],
      }).select('old_id name mobile').lean()
      : [];
    txnPeople.forEach((person) => {
      peopleByKey.set(String(person._id), person);
      if (person.old_id != null) peopleByKey.set(String(person.old_id), person);
    });
    const winningTransactions = txns.map((txn) => {
      const person = peopleByKey.get(String(txn.user_id));
      return {
        name: person ? person.name : null,
        mobile: person ? person.mobile : null,
        amount: txn.amount,
        description: txn.description,
        created_at: txn.created_at,
      };
    });

    const prizeMatch = [{ contest_id: { $in: docKeys(contest) } }];
    if (contest.old_id != null) prizeMatch.push({ contest_old_id: contest.old_id });
    const prizeStructure = await ContestPerformancePrize.find({ $or: prizeMatch }).sort({ rank_start: 1 }).lean();

    const stats = {
      total_players: leaderboard.length,
      total_prize_distributed: winningTransactions.reduce((sum, txn) => sum + Number(txn.amount || 0), 0),
      winners_count: winningTransactions.length,
      entry_fee: contest.entry_fee,
      total_pool: leaderboard.length * Number(contest.entry_fee || 0),
    };

    await render(res, 'contest_analysis/contest', {
      title: `Contest #${contest.old_id || contest._id}`,
      contest,
      leaderboard,
      winningTransactions,
      prizeStructure,
      stats,
      user_id: userFilter,
      formatIst,
      money2,
      admin: req.session.admin,
    });
  },
  user: async (req, res) => {
    const user = await findDoc(User, req.params.id);
    if (!user) { req.flash('error', 'User not found'); return res.redirect('/contest-analysis/users'); }
    const { from_date = '', to_date = '' } = req.query;
    const match = { user_id: { $in: docKeys(user) } };
    const bounds = istBounds(from_date, to_date);
    if (bounds) match.created_at = bounds;
    const entries = await ContestEntry.aggregate([
      { $match: match },
      { $addFields: { created_missing: { $cond: [{ $ifNull: ['$created_at', false] }, 1, 0] } } },
      { $sort: { created_missing: -1, created_at: -1 } },
    ]);
    const contestIds = entries.map((entry) => entry.contest_id).filter((id) => id != null);
    const contestObjectIds = contestIds.filter((id) => String(id).length === 24);
    const contestNumbers = contestIds
      .filter((id) => /^\d+$/.test(String(id)) && String(id).length < 24)
      .map(Number);
    const contestClauses = [];
    if (contestObjectIds.length) contestClauses.push({ _id: { $in: contestObjectIds } });
    if (contestNumbers.length) contestClauses.push({ old_id: { $in: contestNumbers } });
    const contests = contestClauses.length ? await Contest.find({ $or: contestClauses }).lean() : [];
    const contestByKey = new Map();
    contests.forEach((contest) => {
      contestByKey.set(String(contest._id), contest);
      if (contest.old_id != null) contestByKey.set(String(contest.old_id), contest);
    });
    const sessionIds = contests.map((contest) => contest.league_session_id).filter((id) => id != null);
    const sessionObjectIds = sessionIds.filter((id) => String(id).length === 24);
    const sessionNumbers = sessionIds
      .filter((id) => /^\d+$/.test(String(id)) && String(id).length < 24)
      .map(Number);
    const sessionClauses = [];
    if (sessionObjectIds.length) sessionClauses.push({ _id: { $in: sessionObjectIds } });
    if (sessionNumbers.length) sessionClauses.push({ old_id: { $in: sessionNumbers } });
    const sessions = sessionClauses.length
      ? await LeagueSession.find({ $or: sessionClauses }).select('old_id name').lean()
      : [];
    const sessionByKey = new Map();
    sessions.forEach((session) => {
      sessionByKey.set(String(session._id), session);
      if (session.old_id != null) sessionByKey.set(String(session.old_id), session);
    });
    const winTxns = await Transaction.find({
      user_id: { $in: docKeys(user) },
      type: 'winnings',
    }).sort({ old_id: 1 }).select('contest_id amount').lean();
    const winningByContest = new Map();
    winTxns.forEach((txn) => {
      const key = String(txn.contest_id);
      if (!winningByContest.has(key)) winningByContest.set(key, Number(txn.amount || 0));
    });

    const contestsData = entries.map((entry) => {
      const contest = contestByKey.get(String(entry.contest_id));
      const session = contest ? sessionByKey.get(String(contest.league_session_id)) : null;
      const winning = winningByContest.get(String(entry.contest_id))
        || (contest && contest.old_id != null ? winningByContest.get(String(contest.old_id)) : 0)
        || (contest ? winningByContest.get(String(contest._id)) : 0)
        || 0;
      return {
        contest_id: contest && contest.old_id != null ? contest.old_id : entry.contest_id,
        session_name: session ? session.name : '',
        category: contest ? contest.category : '',
        entry_fee: contest ? contest.entry_fee : 0,
        rank: entry.rank,
        score: entry.total_score,
        winning,
        created_at: entry.created_at,
      };
    });
    const totalWinnings = contestsData.reduce((sum, row) => sum + Number(row.winning || 0), 0);
    const totalSpent = contestsData.reduce((sum, row) => sum + Number(row.entry_fee || 0), 0);
    const stats = {
      total_contests: contestsData.length,
      total_winnings: totalWinnings,
      total_spent: totalSpent,
      net_profit: totalWinnings - totalSpent,
    };
    await render(res, 'contest_analysis/user', {
      title: user.name,
      user,
      contestsData,
      stats,
      from_date,
      to_date,
      formatIst,
      money2,
      admin: req.session.admin,
    });
  },
};

// NEW IMPLEMENTATION — NODE.JS PROJECT: dynamic market categories (client feedback). Each category
// belongs to a market (Indian Stock / US Stock / Crypto) and has a minimum number of assets an
// admin must assign to it in a session. Names are free text, unique per market. Assets are not
// linked here: they're assigned to categories per session.
const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const MAX_MIN_ASSETS = 500;

async function categoryInput(body, existing = null) {
  const values = {
    market: String(body.market || '').trim(),
    name: String(body.name || '').trim(),
    description: String(body.description || '').trim(),
    min_assets: String(body.min_assets ?? '').trim(),
    max_assets: String(body.max_assets ?? '').trim(),
    status: String(body.status || 'active'),
  };
  const errors = [];
  // A legacy (UK) category keeps its market when edited; it can't be moved into one.
  const marketOk = markets.isMarket(values.market) || (existing && existing.market === values.market && markets.isKnownMarket(values.market));
  if (!marketOk) errors.push('Choose a market type: Indian Stock, US Stock or Crypto.');
  if (!values.name) errors.push('The category name is required.');
  else if (values.name.length > 100) errors.push('The category name must not be longer than 100 characters.');
  if (values.description.length > 500) errors.push('The description must not be longer than 500 characters.');
  const min = Number(values.min_assets);
  const minOk = /^\d+$/.test(values.min_assets) && min >= 1 && min <= MAX_MIN_ASSETS;
  // NEW IMPLEMENTATION — NODE.JS PROJECT (client feedback): min / max are how many stocks a player picks
  // from this category in a basket (not a limit on the admin when creating a session).
  if (!minOk) errors.push(`Minimum stocks a player must pick must be a whole number from 1 to ${MAX_MIN_ASSETS}.`);
  const max = Number(values.max_assets);
  if (!/^\d+$/.test(values.max_assets) || max < 1 || max > MAX_MIN_ASSETS) errors.push(`Maximum stocks a player can pick must be a whole number from 1 to ${MAX_MIN_ASSETS}.`);
  else if (minOk && max < min) errors.push('Maximum stocks a player can pick cannot be less than the minimum.');
  if (!['active', 'inactive'].includes(values.status)) errors.push('The selected status is invalid.');
  if (!errors.length) {
    const duplicate = await MarketTypeCategory.findOne({
      market: values.market,
      name: new RegExp(`^${escapeRegExp(values.name)}$`, 'i'),
      ...(existing ? { _id: { $ne: existing._id } } : {}),
    }).select('_id').lean();
    if (duplicate) errors.push(`A ${markets.labelOf(values.market)} category named "${values.name}" already exists.`);
  }
  return {
    values,
    errors,
    doc: {
      market: values.market,
      category_type: markets.typeOf(values.market),
      name: values.name,
      description: values.description,
      min_assets: min,
      max_assets: max,
      status: values.status,
    },
  };
}

const categoryForm = (res, req, { category = null, values = null, errors = [] } = {}) => render(res, 'market_type_categories/form', {
  title: category ? 'Edit Market Category' : 'Create Market Category',
  category,
  values: values || (category
    ? { market: category.market || '', name: category.name, description: category.description || '', min_assets: category.min_assets || 1, max_assets: category.max_assets ?? '', status: category.status || 'active' }
    : { market: '', name: '', description: '', min_assets: 1, max_assets: '', status: 'active' }),
  errors,
  marketOptions: markets.MARKETS,
  allMarkets: markets.ALL_MARKETS,
  admin: req.session.admin,
});

const categories = {
  index: async (req, res) => {
    const market = markets.isKnownMarket(req.query.market) ? req.query.market : '';
    const all = await MarketTypeCategory.aggregate([
      { $addFields: { created_missing: { $cond: [{ $ifNull: ['$created_at', false] }, 0, 1] } } },
      { $sort: { created_missing: 1, created_at: -1, old_id: 1 } },
      { $project: { created_missing: 0 } },
    ]);
    const counts = { all: all.length };
    markets.ALL_MARKET_KEYS.forEach((key) => { counts[key] = all.filter((c) => c.market === key).length; });
    await render(res, 'market_type_categories/index', {
      title: 'Market Categories',
      categories: market ? all.filter((c) => c.market === market) : all,
      counts,
      market,
      marketOptions: markets.MARKETS,
      allMarkets: markets.ALL_MARKETS,
      admin: req.session.admin,
    });
  },
  create: async (req, res) => {
    await categoryForm(res, req);
  },
  store: async (req, res) => {
    const { values, errors, doc } = await categoryInput(req.body);
    if (errors.length) { res.status(422); return categoryForm(res, req, { values, errors }); }
    const created = await MarketTypeCategory.create(doc);
    await ensureOldId(MarketTypeCategory, created);
    req.flash('success', `Category "${doc.name}" created for ${markets.labelOf(doc.market)}.`);
    res.redirect('/market_type_categories');
  },
  edit: async (req, res) => {
    const category = await findDoc(MarketTypeCategory, req.params.id);
    if (!category) { req.flash('error', 'Not found'); return res.redirect('/market_type_categories'); }
    await categoryForm(res, req, { category });
  },
  update: async (req, res) => {
    const category = await findDoc(MarketTypeCategory, req.params.id);
    if (!category) { req.flash('error', 'Not found'); return res.redirect('/market_type_categories'); }
    const { values, errors, doc } = await categoryInput(req.body, category);
    if (errors.length) { res.status(422); return categoryForm(res, req, { category, values, errors }); }
    await MarketTypeCategory.updateOne({ _id: category._id }, { $set: { ...doc, updated_at: new Date() } });
    if (category.old_id == null) await ensureOldId(MarketTypeCategory, category);
    req.flash('success', 'Category updated successfully. Sessions created earlier keep their own copy of the categories they used.');
    res.redirect('/market_type_categories');
  },
  destroy: async (req, res) => {
    const category = await findDoc(MarketTypeCategory, req.params.id);
    if (category) await MarketTypeCategory.findByIdAndDelete(category._id);
    req.flash('success', 'Category deleted. Existing sessions keep the assets they had in it.');
    res.redirect('/market_type_categories');
  },
};

const liveManagement = {
  index: async (req, res) => {
    const sessions = await LeagueSession.find({ status: { $in: ['live', 'upcoming', 'completing'] } }).sort({ start_time: 1 }).lean();
    const contests = await Contest.find({ status: { $in: ['live', 'upcoming'] } }).sort({ created_at: -1 }).limit(200).lean();
    render(res, 'live_management/index', { title: 'Live Contest Management', sessions, contests, admin: req.session.admin });
  },
};

const pendingPrizes = {
  index: async (req, res) => {
    const rawFilter = String(req.query.filter || 'pending').toLowerCase();
    const filter = ['pending', 'paid', 'all'].includes(rawFilter) ? rawFilter : 'pending';
    const days = Math.max(1, parseInt(req.query.days, 10) || 7);
    const istNow = new Date(Date.now() + 330 * 60 * 1000);
    istNow.setUTCHours(0, 0, 0, 0);
    const todayIst = new Date(istNow.getTime() - 330 * 60 * 1000);
    const since = new Date(todayIst.getTime() - (days - 1) * 24 * 60 * 60 * 1000);
    const contestFilter = { created_at: { $gte: since } };
    if (filter === 'pending') {
      contestFilter.prizes_distributed = { $ne: true };
      contestFilter.status = { $ne: 'cancelled' };
    }
    if (filter === 'paid') contestFilter.prizes_distributed = true;
    let contests = await Contest.find(contestFilter).sort({ created_at: -1 }).limit(300).lean();
    await withCurrentPools(contests); // NEW IMPLEMENTATION — NODE.JS PROJECT (client feedback): current pool (actual joins once live)
    if (filter === 'pending') {
      contests = contests.filter((c) => Number(c.prize_pool || 0) > 0);
    }
    const sessionIds = [...new Set(contests.map(c => String(c.league_session_id)).filter(Boolean))];
    // NEW IMPLEMENTATION — NODE.JS PROJECT: old numeric session ids crashed this query (CastError)
    const sessions = await LeagueSession.find({ $or: [
      { _id: { $in: sessionIds.filter((id) => mongoose.isValidObjectId(id) && id.length === 24) } },
      { old_id: { $in: sessionIds.filter((id) => /^\d+$/.test(id) && id.length < 24).map(Number) } },
    ] }).lean();
    const byId = {};
    sessions.forEach((s) => { byId[String(s._id)] = s; if (s.old_id != null) byId[String(s.old_id)] = s; });
    const grouped = {};
    contests.forEach(c => {
      const key = String(c.league_session_id || 'none');
      const sess = byId[key] || { name: 'Unassigned', _id: key };
      if (filter === 'pending' && sess.status !== 'completed') return;
      if (!c.prizes_distributed) {
        if (!sess.status || sess.status === 'upcoming') c.pending_reason = 'Session upcoming';
        else if (sess.status === 'live') c.pending_reason = 'Session live';
        else if (sess.status === 'completed' && !sess.end_prices_captured_at) c.pending_reason = 'Missing end prices';
        else if (!c.is_calculated) c.pending_reason = 'Waiting calculation';
        else c.pending_reason = 'Ready to pay';
      }
      if (!grouped[key]) grouped[key] = { session: sess, contests: [], has_pending: false };
      grouped[key].contests.push(c);
      if (!c.prizes_distributed) grouped[key].has_pending = true;
    });
    render(res, 'pending_prizes/index', {
      title: 'Pending Prize Distribution', filter, days, groups: Object.values(grouped), admin: req.session.admin,
    });
  },
  // NEW IMPLEMENTATION — NODE.JS PROJECT: Contest Automation — prize payout ported from PHP PendingPrizesController
  distributeContest: async (req, res) => {
    try {
      const result = await prizePayout.distributeContest(req.params.id);
      logger.info(`[prize-payout] ${req.adminAccess ? req.adminAccess.email : 'admin'} distributed contest ${req.params.id}: ${result.message}`);
      res.json(result);
    } catch (err) {
      logger.error(`[prize-payout] contest ${req.params.id} failed: ${err.message}`);
      res.status(500).json({ success: false, message: 'Error: ' + err.message });
    }
  },
  distributeSession: async (req, res) => {
    try {
      const result = await prizePayout.distributeSession(req.params.id);
      logger.info(`[prize-payout] ${req.adminAccess ? req.adminAccess.email : 'admin'} distributed session ${req.params.id}: ${result.message}`);
      res.json(result);
    } catch (err) {
      logger.error(`[prize-payout] session ${req.params.id} failed: ${err.message}`);
      res.status(500).json({ success: false, message: 'Error: ' + err.message });
    }
  },
};

// PHP PARITY — Payment Orders, ported from PHP Admin\PaymentController (search by order or user;
// approve credits deposit_balance + deposit transaction; reject records a failed transaction;
// verify queries LG Pay read-only). Logic: services/payment-orders.service.js
const payments = {
  index: async (req, res) => {
    const { search = '', status = '', page = 1 } = req.query;
    const filter = await paymentOrders.indexFilter({ search, status });
    const limit = 20;
    const skip = (Math.max(1, Number(page) || 1) - 1) * limit;
    const [items, total] = await Promise.all([
      Payment.find(filter).sort({ created_at: -1 }).skip(skip).limit(limit).lean(),
      Payment.countDocuments(filter),
    ]);
    const userMap = await paymentOrders.usersFor(items);
    items.forEach(p => { p.user = userMap.get(String(p.user_id)) || null; });
    const counts = await paymentOrders.statusCounts(search); // NEW IMPLEMENTATION — NODE.JS PROJECT: status tabs
    render(res, 'payments/index', {
      title: 'Deposit Orders', counts, payments: items, total, pages: Math.ceil(total / limit), page: Number(page), search, status, admin: req.session.admin,
    });
  },
  // NEW IMPLEMENTATION — NODE.JS PROJECT (client feedback): view the order first, then accept / reject —
  // like USDT Deposits.
  show: async (req, res, next) => {
    try {
      const data = await paymentOrders.detail(req.params.id);
      if (!data) { req.flash('error', 'Payment not found'); return res.redirect('/payments'); }
      return render(res, 'payments/show', { title: `Deposit Order ${data.payment.order_id}`, ...data, admin: req.session.admin });
    } catch (err) { return next(err); }
  },
  // PHP back(): return to the page (with its filters) the admin came from.
  action: (name) => async (req, res) => {
    const result = await paymentOrders[name](req.params.id, { admin: req.adminAccess ? req.adminAccess.email : 'admin', note: req.body && req.body.note });
    logger.info(`[payments] ${req.adminAccess ? req.adminAccess.email : 'admin'} ${name} ${req.params.id}: ${result.message}`);
    req.flash(result.type, result.message);
    const back = req.get('Referer');
    res.redirect(back && /\/payments(\/[0-9a-fA-F]{24})?(\?|$)/.test(back) ? back : '/payments');
  },
};

const priceFeeds = {
  index: (req, res) => renderStandalone(res, 'live_price_feeds', { title: 'Live Price Feeds' }),
  stocks: async (req, res) => {
    const assets = await Asset.find({ type: { $in: ['stock', 'equity'] } }).limit(30).lean();
    const rows = assets.length ? assets.map(a => ({
      symbol: a.symbol || a.asset_symbol || a.name,
      name: a.name || a.symbol,
      price: a.price || a.last_price || 0,
      change_percent: a.change_percent || 0,
      volume: a.volume || 0,
      status: 'db',
    })) : [
      { symbol: 'RELIANCE', name: 'Reliance Industries', price: 2500, change_percent: 1.2, volume: 1000000, status: 'fallback' },
      { symbol: 'TCS', name: 'Tata Consultancy Services', price: 3200, change_percent: -0.8, volume: 800000, status: 'fallback' },
    ];
    res.json(rows);
  },
  cryptos: async (req, res) => {
    const assets = await Asset.find({ type: 'crypto' }).limit(20).lean();
    const rows = assets.length ? assets.map(a => ({
      symbol: a.symbol || a.name,
      name: a.name || a.symbol,
      price: a.price || a.last_price || 0,
      change_percent: a.change_percent || 0,
      market_cap: a.market_cap || 0,
      status: 'db',
    })) : [
      { symbol: 'BTC', name: 'Bitcoin', price: 45000, change_percent: 2.5, market_cap: 900000000000, status: 'fallback' },
      { symbol: 'ETH', name: 'Ethereum', price: 3000, change_percent: 1.8, market_cap: 360000000000, status: 'fallback' },
    ];
    res.json(rows);
  },
};

const SavedBasket = require('../../models/saved-basket.model');


// Bot picker on the contest page: random (seeded, so paging is stable) order, search, page size.
const BOT_PAGE_SIZE = 200;
function seededShuffle(list, seed) {
  let a = (Number(seed) || 1) >>> 0;
  const rnd = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}
function filterBots(users, q) {
  const text = String(q || '').trim().toLowerCase();
  if (!text) return users;
  return users.filter((u) => [u.name, u.username, u.mobile, u.country_code].some((v) => String(v || '').toLowerCase().includes(text)));
}

// "Mega", "Head to Head", "Multiplier 8x": which multiplier it is must be visible in the lists.
const contestTypeLabel = (c) => (c.category === 'multiplier' ? `Multiplier ${formats.labelFor(c)}` : formats.labelFor(c));

const testing = {
  index: async (req, res) => {
    const page = Number(req.query.page || 1);
    const limit = 20;
    const [users, total] = await Promise.all([
      User.find().sort({ created_at: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      User.countDocuments(),
    ]);
    render(res, 'testing/index', { title: 'Testing', users, total, pages: Math.ceil(total / limit), page, admin: req.session.admin });
  },
  testUsers: async (req, res) => {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = 200;
    const q = String(req.query.q || '').trim();
    const filter = { is_test_user: true };
    if (q) {
      const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ name: rx }, { username: rx }, { email: rx }, { mobile: rx }, { country_code: rx }];
    }
    const [users, totalBots] = await Promise.all([
      User.find(filter).sort({ created_at: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      User.countDocuments(filter),
    ]);
    render(res, 'testing/test_users', {
      title: 'Bot Users',
      users,
      totalBots,
      page,
      pages: Math.max(1, Math.ceil(totalBots / limit)),
      q,
      admin: req.session.admin,
    });
  },
  myGame: async (req, res) => {
    const sessions = await LeagueSession.find({ status: 'upcoming' }).sort({ start_time: 1 }).lean();
    render(res, 'testing/my_game', { title: 'Bot Contests - Upcoming Sessions', sessions, admin: req.session.admin });
  },
  sessionContests: async (req, res) => {
    const session = await findDoc(LeagueSession, req.params.sessionId);
    if (!session) { req.flash('error', 'Session not found'); return res.redirect('/testing'); }
    const keys = [session._id];
    if (session.old_id != null) keys.push(session.old_id);
    const allContests = await Contest.find({ league_session_id: { $in: keys } }).sort({ created_at: -1 }).lean();
    allContests.forEach(c => { c.type_label = contestTypeLabel(c); });
    const categories = [...new Set(allContests.map(c => c.type_label))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    const category = categories.includes(req.query.category) ? req.query.category : '';
    const contests = category ? allContests.filter(c => c.type_label === category) : allContests;
    await withCurrentPools(contests); // NEW IMPLEMENTATION — NODE.JS PROJECT (client feedback): current pool (actual joins once live)
    render(res, 'testing/session_contests', { title: `Contests - ${session.name}`, session, contests, categories, category, admin: req.session.admin });
  },
  contestDetail: async (req, res) => {
    const contest = await findDoc(Contest, req.params.contestId);
    if (!contest) { req.flash('error', 'Contest not found'); return res.redirect('/testing'); }

    // Resolve session
    const sessionRef = contest.league_session_id;
    const sessionClauses = [];
    if (sessionRef != null && String(sessionRef).length === 24) sessionClauses.push({ _id: sessionRef });
    if (sessionRef != null && /^\d+$/.test(String(sessionRef)) && String(sessionRef).length < 24) {
      sessionClauses.push({ old_id: Number(sessionRef) });
    }
    const session = sessionClauses.length ? await LeagueSession.findOne({ $or: sessionClauses }).lean() : null;

    contest.session_name = session ? session.name : '';
    contest.session_id = session ? String(session._id) : '';
    contest.type_label = contestTypeLabel(contest);

    const contestKeys = [contest._id];
    if (contest.old_id != null) contestKeys.push(contest.old_id);

    // Entries with user and basket info
    const entries = await ContestEntry.find({ contest_id: { $in: contestKeys } })
      .sort({ created_at: -1 }).lean();
    const entryUserIds = [...new Set(entries.map(e => String(e.user_id)))];
    const entryBasketIds = [...new Set(entries.map(e => e.basket_id).filter(Boolean))];
    const [entryUsers, entryBaskets] = await Promise.all([
      entryUserIds.length ? User.find({
        $or: [
          { _id: { $in: entryUserIds.filter(id => id.length === 24) } },
          { old_id: { $in: entryUserIds.filter(id => /^\d+$/.test(id) && id.length < 24).map(Number) } },
        ],
      }).select('old_id name mobile').lean() : [],
      entryBasketIds.length ? SavedBasket.find({ _id: { $in: entryBasketIds } }).select('serial_no assets').lean() : [],
    ]);
    const userByKey = new Map();
    entryUsers.forEach(u => { userByKey.set(String(u._id), u); if (u.old_id) userByKey.set(String(u.old_id), u); });
    const basketByKey = new Map(entryBaskets.map(b => [String(b._id), b]));
    const enrichedEntries = entries.map(e => {
      const u = userByKey.get(String(e.user_id));
      const b = e.basket_id ? basketByKey.get(String(e.basket_id)) : null;
      return {
        ...e,
        user_name: u ? u.name : null,
        user_mobile: u ? u.mobile : null,
        serial_no: b ? b.serial_no : null,
        asset_names: b ? (b.assets || []).map(a => a.symbol || a.name) : [],
      };
    });

    // Available test users (not yet in this contest)
    const alreadyJoinedUserIds = entries.map(e => String(e.user_id));
    const availableUsers = await User.find({ is_test_user: true })
      .select('old_id name username country_code mobile').sort({ _id: 1 }).lean(); // same base order as contestBotIds, or the seeded shuffle differs
    const joinedSet = new Set(alreadyJoinedUserIds);
    const notJoined = availableUsers.filter(u => !joinedSet.has(String(u._id)) && !joinedSet.has(String(u.old_id)));
    const seed = parseInt(req.query.seed, 10) || (Math.floor(Math.random() * 2147483646) + 1);
    const botQ = String(req.query.q || '').trim();
    const shuffled = seededShuffle(filterBots(notJoined, botQ), seed);
    const botPages = Math.max(1, Math.ceil(shuffled.length / BOT_PAGE_SIZE));
    const botPage = Math.min(botPages, Math.max(1, parseInt(req.query.page, 10) || 1));
    const filteredAvailableUsers = shuffled.slice((botPage - 1) * BOT_PAGE_SIZE, botPage * BOT_PAGE_SIZE);

    // Available baskets
    const sessionId = session ? String(session._id) : null;
    let availableBaskets = [];
    if (sessionId) {
      const usedBasketIds = entries.map(e => String(e.basket_id)).filter(Boolean);
      const testUserIds = availableUsers.map(u => u._id);
      const rawBaskets = await SavedBasket.find({
        session_id: { $in: session ? [session._id, ...(session.old_id != null ? [session.old_id] : [])] : [] },
        user_id: { $in: testUserIds },
        _id: { $nin: usedBasketIds },
      }).sort({ created_at: -1 }).lean();
      const basketUserMap = new Map(availableUsers.map(u => [String(u._id), u]));
      availableBaskets = rawBaskets.map(b => ({
        ...b,
        user_name: (basketUserMap.get(String(b.user_id)) || {}).name || null,
        asset_names: (b.assets || []).map(a => a.symbol || a.name),
      }));
    }

    render(res, 'testing/contest_detail', {
      title: `Contest Detail`,
      contest,
      session,
      entries: enrichedEntries,
      availableUsers: filteredAvailableUsers,
      botTotal: notJoined.length,
      botMatching: shuffled.length,
      botPage, botPages, botQ, botSeed: seed,
      availableBaskets,
      admin: req.session.admin,
    });
  },
  // Ids of the first N available bots in the same random order the page shows (select-by-count across pages).
  contestBotIds: async (req, res) => {
    const contest = await findDoc(Contest, req.params.contestId);
    if (!contest) return res.status(404).json({ success: false, message: 'Contest not found' });
    const keys = [contest._id];
    if (contest.old_id != null) keys.push(contest.old_id);
    const entries = await ContestEntry.find({ contest_id: { $in: keys } }).select('user_id').lean();
    const joined = new Set(entries.map(e => String(e.user_id)));
    const users = await User.find({ is_test_user: true }).select('old_id name username country_code mobile').sort({ _id: 1 }).lean();
    const notJoined = users.filter(u => !joined.has(String(u._id)) && !joined.has(String(u.old_id)));
    const count = Math.max(0, parseInt(req.query.count, 10) || 0);
    const ids = seededShuffle(filterBots(notJoined, req.query.q), parseInt(req.query.seed, 10) || 1).slice(0, count).map(u => String(u._id));
    res.json({ success: true, ids });
  },
  generate: async (req, res) => {
    const { generateBotUsers } = require('../../services/bot-generator.service');
    await generateBotUsers(100);
    req.flash('success', 'Generated 100 bot users');
    res.redirect('/testing/test-users');
  },
  bulkDelete: async (req, res) => {
    const ids = Array.isArray(req.body.ids) ? req.body.ids : [];
    if (ids.length) {
      await ContestEntry.deleteMany({ user_id: { $in: ids } });
      await SavedBasket.deleteMany({ user_id: { $in: ids } });
      await User.deleteMany({ _id: { $in: ids }, is_test_user: true });
    }
    req.flash('success', 'Selected test users deleted');
    res.redirect('/testing/test-users');
  },
  bulkDeleteJson: async (req, res) => {
    const ids = Array.isArray(req.body.ids) ? req.body.ids : [];
    if (!ids.length) return res.json({ success: false, message: 'No users selected' });
    try {
      await ContestEntry.deleteMany({ user_id: { $in: ids } });
      await SavedBasket.deleteMany({ user_id: { $in: ids } });
      const result = await User.deleteMany({ _id: { $in: ids }, is_test_user: true });
      res.json({ success: true, message: `${result.deletedCount} test user(s) deleted` });
    } catch (e) {
      res.status(500).json({ success: false, message: e.message });
    }
  },
  user: async (req, res) => {
    const user = await User.findById(req.params.id).lean();
    if (!user) { req.flash('error', 'User not found'); return res.redirect('/testing'); }
    render(res, 'testing/user', { title: user.name || 'User', user, admin: req.session.admin });
  },
  userDetail: async (req, res) => {
    const user = await User.findById(req.params.userId).lean();
    if (!user) { req.flash('error', 'User not found'); return res.redirect('/testing/test-users'); }
    const upcomingSessions = await LeagueSession.find({ status: 'upcoming' })
      .select('old_id name start_time end_time status').sort({ start_time: 1 }).lean();
    render(res, 'testing/user_detail', { title: `User - ${user.name}`, user, upcomingSessions, admin: req.session.admin });
  },
  userSessionContests: async (req, res) => {
    const [user, session] = await Promise.all([
      User.findById(req.params.userId).lean(),
      findDoc(LeagueSession, req.params.sessionId),
    ]);
    if (!user || !session) { req.flash('error', 'User or session not found'); return res.redirect('/testing/test-users'); }
    const sessionKeys = [session._id];
    if (session.old_id != null) sessionKeys.push(session.old_id);
    const [contests, baskets] = await Promise.all([
      Contest.find({ league_session_id: { $in: sessionKeys } })
        .select('old_id category multiplier entry_fee participants created_at').sort({ created_at: -1 }).lean(),
      SavedBasket.find({ user_id: user._id, session_id: { $in: sessionKeys } })
        .sort({ created_at: -1 }).lean(),
    ]);
    contests.forEach(c => { c.type_label = contestTypeLabel(c); });
    render(res, 'testing/user_session_contests', {
      title: `${user.name} - ${session.name}`,
      user, session, contests, baskets, admin: req.session.admin,
    });
  },
  createBasket: async (req, res) => {
    const { user_id, session_id, assets, multipliers } = req.body;
    if (!user_id || !session_id || !Array.isArray(assets) || !assets.length) {
      return res.json({ success: false, message: 'Invalid parameters' });
    }
    try {
      const session = await findDoc(LeagueSession, session_id);
      const sessionRef = session ? session._id : session_id;
      const lastBasket = await SavedBasket.findOne({ user_id, session_id: sessionRef })
        .sort({ created_at: -1 }).select('serial_no').lean();
      let nextNum = 1;
      if (lastBasket && lastBasket.serial_no) {
        const match = String(lastBasket.serial_no).match(/^B(\d+)$/);
        if (match) nextNum = parseInt(match[1], 10) + 1;
      }
      const basket = await SavedBasket.create({
        user_id,
        session_id: sessionRef,
        contest_id: null,
        serial_no: 'B' + nextNum,
        assets: assets.map(a => ({ name: a.symbol || a.name, symbol: a.symbol || a.name, sector: a.sector || 'Other', category_id: a.category_id || null, prediction: a.prediction || 'UP' })),
        multipliers: Array.isArray(multipliers) ? multipliers : [],
        total_score: 0,
        is_standalone: true,
      });
      res.json({ success: true, message: 'Basket created', basket_id: basket._id, serial_no: basket.serial_no });
    } catch (e) {
      res.status(500).json({ success: false, message: e.message });
    }
  },
  // PHP PARITY — TestingController::showCreateBasket: manual basket builder (assets with UP/DOWN,
  // α/β multipliers). PHP posted to a hard-coded http://127.0.0.1:8000/v1, so it only worked on a
  // developer machine; here it saves through POST /testing/create-basket. PHP also ignored the
  // ?users= list from "Create Baskets for Selected" (always the first test user) — the basket is
  // now created for each selected test user.
  showCreateBasket: async (req, res) => {
    const contest = await findDoc(Contest, req.query.contest);
    const session = await findDoc(LeagueSession, req.query.session || (contest && contest.league_session_id));
    if (!contest || !session) { req.flash('error', 'Contest or session not found'); return res.redirect('/testing/my-game'); }
    const wanted = String(req.query.users || '').split(',').map((v) => v.trim()).filter((v) => mongoose.isValidObjectId(v) && v.length === 24);
    const users = wanted.length
      ? await User.find({ _id: { $in: wanted }, is_test_user: true }).select('_id name mobile').lean()
      : await User.find({ is_test_user: true }).sort({ _id: 1 }).limit(1).select('_id name mobile').lean();
    const categories = {};
    (session.assets || []).forEach((a) => {
      if (!a.asset_symbol) return;
      const name = a.category_name || 'Other';
      if (!categories[name]) categories[name] = { name, id: a.category_id, assets: [] };
      categories[name].assets.push({ name: a.asset_symbol, fullName: a.asset_name || a.asset_symbol, sector: name, category_id: a.category_id });
    });
    renderStandalone(res, 'testing/create_basket', {
      contest, session, users, maxStocks: session.max_stocks || 10, categories: Object.values(categories),
    });
  },
  // PHP PARITY — /api/assign-basket-to-contest ("Select Basket" on the user-session page): links an
  // existing basket to a contest (contest_id set, no longer standalone), exactly as PHP did.
  assignBasket: async (req, res) => {
    try {
      const { basket_id: basketId, contest_id: contestId } = req.body || {};
      if (!basketId || !contestId) return res.status(400).json({ success: false, message: 'Basket ID and Contest ID are required' });
      const basket = await findDoc(SavedBasket, basketId);
      if (!basket) return res.status(404).json({ success: false, message: 'Basket not found' });
      const contest = await findDoc(Contest, contestId);
      if (!contest) return res.status(404).json({ success: false, message: 'Contest not found' });
      await SavedBasket.updateOne({ _id: basket._id }, { $set: { contest_id: contest._id, is_standalone: false } });
      return res.json({ success: true, message: 'Basket assigned to contest successfully' });
    } catch (e) {
      return res.status(500).json({ success: false, message: e.message });
    }
  },
  deleteBasket: async (req, res) => {
    try {
      await SavedBasket.findByIdAndDelete(req.params.basketId);
      res.json({ success: true, message: 'Basket deleted' });
    } catch (e) {
      res.status(500).json({ success: false, message: e.message });
    }
  },
  getBaskets: async (req, res) => {
    try {
      const { userId, sessionId } = req.params;
      const session = await findDoc(LeagueSession, sessionId);
      const sessionKeys = session ? [session._id, ...(session.old_id != null ? [session.old_id] : [])] : [sessionId];
      const baskets = await SavedBasket.find({ user_id: userId, session_id: { $in: sessionKeys } })
        .sort({ created_at: -1 }).lean();
      res.json(baskets);
    } catch (e) {
      res.status(500).json({ success: false, message: e.message });
    }
  },
  bulkJoinContest: async (req, res) => {
    const { user_ids, contest_id, session_id } = req.body;
    if (!Array.isArray(user_ids) || !user_ids.length || !contest_id || !session_id) {
      return res.json({ success: false, message: 'Invalid parameters' });
    }
    try {
      const [contest, session] = await Promise.all([
        findDoc(Contest, contest_id),
        findDoc(LeagueSession, session_id),
      ]);
      if (!contest) return res.json({ success: false, message: 'Contest not found' });
      if (!session) return res.json({ success: false, message: 'Session not found' });

      const maxStocks = session.max_stocks || 3;
      const sessionAssets = session.assets || [];
      if (!sessionAssets.length) return res.json({ success: false, message: 'No assets found for session' });

      // Group assets by category
      const byCategory = {};
      sessionAssets.forEach(a => {
        const cat = a.category_name || 'Other';
        if (!byCategory[cat]) byCategory[cat] = [];
        byCategory[cat].push(a);
      });
      const categories = Object.keys(byCategory);

      let joined = 0;
      const contestRef = contest._id;
      const sessionRef = session._id;

      for (const userId of user_ids) {
        const selected = [];

        // At least 1 from each category
        for (const cat of categories) {
          const arr = byCategory[cat];
          selected.push({ ...arr[Math.floor(Math.random() * arr.length)], prediction: Math.random() > 0.5 ? 'UP' : 'DOWN' });
        }

        // Fill remaining slots
        const allFlat = sessionAssets.slice();
        while (selected.length < maxStocks && allFlat.length) {
          const idx = Math.floor(Math.random() * allFlat.length);
          const asset = allFlat.splice(idx, 1)[0];
          if (!selected.find(s => s.asset_symbol === asset.asset_symbol)) {
            selected.push({ ...asset, prediction: Math.random() > 0.5 ? 'UP' : 'DOWN' });
          }
        }
        const trimmed = selected.slice(0, maxStocks);

        // Multipliers: 1 alpha (2x), 1 beta (1.5x), rest 1x
        const alphaIdx = Math.floor(Math.random() * trimmed.length);
        const betaIdx = (alphaIdx + 1) % trimmed.length;
        const multipliers = trimmed.map((a, i) => ({
          index: i, asset_name: a.asset_symbol,
          multiplier: i === alphaIdx ? 2 : i === betaIdx ? 1.5 : 1,
          prediction: a.prediction, selected: true,
        }));
        const assets = trimmed.map(a => ({
          name: a.asset_symbol, symbol: a.asset_symbol,
          sector: a.category_name || 'Other', category_id: a.category_id || null, prediction: a.prediction,
        }));

        // Serial number
        const lastBasket = await SavedBasket.findOne({ user_id: userId, session_id: sessionRef })
          .sort({ created_at: -1 }).select('serial_no').lean();
        let nextNum = 1;
        if (lastBasket && lastBasket.serial_no) {
          const m = String(lastBasket.serial_no).match(/^B(\d+)$/);
          if (m) nextNum = parseInt(m[1], 10) + 1;
        }

        const basket = await SavedBasket.create({
          user_id: userId, session_id: sessionRef, contest_id: null,
          serial_no: 'B' + nextNum, assets, multipliers, total_score: 0, is_standalone: true,
        });

        await ContestEntry.create({
          user_id: userId, contest_id: contestRef,
          basket_id: basket._id, session_id: sessionRef,
          total_score: 0, rank: null,
        });
        joined++;
      }

      res.json({ success: true, message: 'Users joined successfully', joined });
    } catch (e) {
      console.error('bulkJoinContest error:', e);
      res.status(500).json({ success: false, message: e.message });
    }
  },
};

const profile = {
  show: async (req, res) => {
    const adminUser = await User.findById(req.session.admin.id).lean();
    render(res, 'profile/show', { title: 'My Profile', adminUser: adminUser || req.session.admin, admin: req.session.admin });
  },
  update: async (req, res) => {
    // PHP PARITY: name/email required, valid, max 255, email unique (PHP ProfileController::update)
    const name = String(req.body.name || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    let invalid = null;
    if (!name) invalid = 'The name field is required.';
    else if (name.length > 255) invalid = 'The name must not be greater than 255 characters.';
    else if (!email) invalid = 'The email field is required.';
    else if (email.length > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid = 'The email must be a valid email address.';
    else if (await User.exists({ email, _id: { $ne: req.session.admin.id } })) invalid = 'The email has already been taken.';
    if (invalid) { req.flash('error', invalid); return res.redirect('/profile'); }
    await User.findByIdAndUpdate(req.session.admin.id, { name, email });
    req.session.admin.name = name;
    req.session.admin.email = email;
    req.flash('success', 'Profile updated successfully.');
    res.redirect('/profile');
  },
  password: async (req, res) => {
    const user = await User.findById(req.session.admin.id);
    if (!user) { req.flash('error', 'Admin not found'); return res.redirect('/profile'); }
    const ok = await bcrypt.compare(req.body.current_password || '', user.password || '');
    if (!ok) { req.flash('error', 'Current password is incorrect'); return res.redirect('/profile'); }
    // PHP PARITY: password required, min 8, confirmed (PHP SettingsController::updatePassword)
    if (!req.body.password) { req.flash('error', 'The password field is required.'); return res.redirect('/profile'); }
    if (String(req.body.password).length < 8) { req.flash('error', 'The password must be at least 8 characters.'); return res.redirect('/profile'); }
    if (req.body.password !== req.body.password_confirmation) {
      req.flash('error', 'New passwords do not match');
      return res.redirect('/profile');
    }
    user.password = await bcrypt.hash(req.body.password, 10);
    await user.save();
    req.flash('success', 'Password updated successfully.');
    res.redirect('/profile');
  },
};

const referrals = {
  index: async (req, res) => {
    const bonus = await Transaction.aggregate([
      { $match: { type: 'referral' } },
      { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } },
    ]);
    const stats = {
      total_referrals: bonus[0]?.count || 0,
      total_referrers: bonus[0]?.count || 0,
      total_bonus_paid: bonus[0]?.total || 0,
    };
    const transactions = await Transaction.find({ type: 'referral' }).sort({ created_at: -1 }).limit(50)
      .populate({ path: 'user_id', model: 'User', select: 'name mobile' }).lean();
    render(res, 'referrals/index', { title: 'Referral Management', stats, transactions, admin: req.session.admin });
  },
};

module.exports = {
  templates, performance, contestAnalysis, categories, liveManagement,
  pendingPrizes, payments, priceFeeds, testing, profile, referrals, fmt,
};

