'use strict';

const Ticket = require('../../models/ticket.model');
const Banner = require('../../models/banner.model');
const Announcement = require('../../models/announcement.model');
const Notification = require('../../models/notification.model');
const Setting = require('../../models/setting.model');
const CronLog = require('../../models/cron-log.model');
const User = require('../../models/user.model');
const { render } = require('../helpers/render');
// PHP PARITY: announcements create (notifications + push)
const announcementService = require('../../services/announcement.service');
const logger = require('../../config/logger');
// NEW IMPLEMENTATION — NODE.JS PROJECT: Social links managed from the admin panel
const socialLinks = require('../../services/social-links.service');
const avatarHelper = require('../../helpers/avatar'); // NEW IMPLEMENTATION — NODE.JS PROJECT: default avatars
const multer = require('multer');
const path = require('path');
const fs = require('fs');

// ─── TICKETS ──────────────────────────────────────────────────────────────────
const tickets = {
  index: async (req, res) => {
    const { status, page = 1 } = req.query;
    const filter = {};
    if (status) filter.status = status;
    const limit = 20; const skip = (page - 1) * limit;
    const [tickets, total] = await Promise.all([
      Ticket.find(filter).sort({ created_at: -1 }).skip(skip).limit(limit)
        .populate({ path: 'user_id', model: 'User', select: 'name mobile' }).lean(),
      Ticket.countDocuments(filter),
    ]);
    render(res, 'tickets/index', { title: 'Support Tickets', tickets, total, pages: Math.ceil(total / limit), page: parseInt(page), status, admin: req.session.admin });
  },
  show: async (req, res) => {
    const ticket = await Ticket.findById(req.params.id)
      .populate({ path: 'user_id', model: 'User', select: 'name mobile email' }).lean();
    if (!ticket) { req.flash('error', 'Not found'); return res.redirect('/tickets'); }
    render(res, 'tickets/show', { title: 'Ticket #' + req.params.id, ticket, admin: req.session.admin });
  },
  close: async (req, res) => {
    await Ticket.findByIdAndUpdate(req.params.id, { status: 'closed' });
    req.flash('success', 'Ticket closed');
    res.redirect('/tickets');
  },
  reply: async (req, res) => {
    // PHP PARITY: message is required; replying to an open ticket moves it to "pending" (PHP TicketController::reply)
    const message = String(req.body.message || '').trim();
    if (!message) { req.flash('error', 'The message field is required.'); return res.redirect('/tickets/' + req.params.id); }
    const ticket = await Ticket.findById(req.params.id);
    if (!ticket) { req.flash('error', 'Not found'); return res.redirect('/tickets'); }
    ticket.replies.push({ admin_id: req.session.admin?.id, message });
    if (ticket.status === 'open') ticket.status = 'pending';
    await ticket.save();
    req.flash('success', 'Reply sent!');
    res.redirect('/tickets/' + req.params.id);
  },
};

// ─── BANNERS ──────────────────────────────────────────────────────────────────
const bannerStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(__dirname, '../../../public/uploads/banners');
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => cb(null, `banner_${Date.now()}${path.extname(file.originalname)}`),
});
const bannerUpload = multer({
  storage: bannerStorage,
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['.jpg', '.jpeg', '.png', '.gif'];
    if (!allowed.includes(path.extname(file.originalname).toLowerCase())) {
      return cb(new Error('Image must be JPG, PNG, or GIF and under 2MB'));
    }
    cb(null, true);
  },
}).single('image');

// NEW IMPLEMENTATION — NODE.JS PROJECT: admin review — a banner link is shown as <a href> in the admin
// and opened by the app, so script-running schemes (javascript:, data:, vbscript:, file:) are refused.
function unsafeLink(value) {
  const v = String(value || '').replace(/[\x00-\x20\x7f]+/g, '').toLowerCase();
  return /^(javascript|data|vbscript|file):/.test(v);
}

const banners = {
  index: async (req, res) => {
    const items = await Banner.find().sort({ created_at: -1 }).lean();
    render(res, 'banners/index', { title: 'Banners', items, admin: req.session.admin });
  },
  create: (req, res) => render(res, 'banners/create', { title: 'Add Banner', admin: req.session.admin }),
  store: (req, res) => {
    bannerUpload(req, res, async (err) => {
      if (err) { req.flash('error', err.message); return res.redirect('/banners/create'); }
      // PHP PARITY: title required (max 255) and status must be active/inactive (PHP BannerController::store)
      const title = String(req.body.title || '').trim();
      const status = req.body.status;
      let invalid = null;
      if (!title) invalid = 'The title field is required.';
      else if (title.length > 255) invalid = 'The title must not be greater than 255 characters.';
      else if (!status) invalid = 'The status field is required.';
      else if (!['active', 'inactive'].includes(status)) invalid = 'The selected status is invalid.';
      const link = String(req.body.link || '').trim() || null;
      const imageUrl = String(req.body.image_url || '').trim() || null;
      if (!invalid && unsafeLink(link)) invalid = 'The link must be a web address (http/https), a path or an app link.';
      if (!invalid && imageUrl && !/^https?:\/\//i.test(imageUrl)) invalid = 'The image URL must start with http:// or https://.';
      if (invalid) { req.flash('error', invalid); return res.redirect('/banners/create'); }
      try {
        await Banner.create({ title, image: req.file ? 'uploads/banners/' + req.file.filename : imageUrl, link, status });
        req.flash('success', 'Banner created successfully.');
        res.redirect('/banners');
      } catch (e) { req.flash('error', e.message); res.redirect('/banners/create'); }
    });
  },
  edit: async (req, res) => {
    const banner = await Banner.findById(req.params.id).lean();
    if (!banner) { req.flash('error', 'Banner not found'); return res.redirect('/banners'); }
    render(res, 'banners/edit', { title: 'Edit Banner', banner, admin: req.session.admin });
  },
  update: (req, res) => {
    const back = '/banners/' + req.params.id + '/edit';
    bannerUpload(req, res, async (err) => {
      if (err) { req.flash('error', err.message); return res.redirect(back); }
      try {
        const banner = await Banner.findById(req.params.id);
        if (!banner) { req.flash('error', 'Banner not found'); return res.redirect('/banners'); }
        const title = String(req.body.title || '').trim();
        if (!title || title.length > 255) {
          req.flash('error', 'Title is required and must be at most 255 characters.');
          return res.redirect(back);
        }
        const status = ['active', 'inactive'].includes(req.body.status) ? req.body.status : banner.status;
        if (unsafeLink(req.body.link)) {
          req.flash('error', 'The link must be a web address (http/https), a path or an app link.');
          return res.redirect(back);
        }
        const update = {
          title,
          description: String(req.body.description || '').trim() || null,
          link: String(req.body.link || '').trim() || null,
          status,
        };
        if (req.file) update.image = 'uploads/banners/' + req.file.filename;
        await Banner.findByIdAndUpdate(req.params.id, update);
        req.flash('success', 'Banner updated successfully.');
        res.redirect('/banners');
      } catch (e) { req.flash('error', e.message); res.redirect(back); }
    });
  },
  destroy: async (req, res) => {
    await Banner.findByIdAndDelete(req.params.id);
    req.flash('success', 'Banner deleted');
    res.redirect('/banners');
  },
};

// ─── ANNOUNCEMENTS ────────────────────────────────────────────────────────────
const announcements = {
  index: async (req, res) => {
    const items = await Announcement.find().sort({ created_at: -1 }).lean();
    render(res, 'announcements/index', { title: 'Announcements', items, admin: req.session.admin });
  },
  // PHP PARITY — create: pick all or specific users; store notifies each recipient and pushes (FCM).
  // Logic: services/announcement.service.js
  create: async (req, res) => {
    const users = await User.find({}).sort({ name: 1 }).select('_id name mobile').lean();
    render(res, 'announcements/create', { title: 'Create Announcement', users, old: {}, admin: req.session.admin });
  },
  store: async (req, res) => {
    try {
      const { values, errors } = await announcementService.validate(req.body);
      if (errors.length) {
        req.flash('error', errors[0]);
        return res.redirect('/announcements/create');
      }
      const result = await announcementService.createAndSend(values);
      logger.info(`[announcements] ${req.adminAccess ? req.adminAccess.email : 'admin'} created announcement ${result.announcement._id} for ${result.recipients} user(s)`);
      req.flash('success', result.message);
      return res.redirect('/announcements');
    } catch (e) { req.flash('error', e.message); return res.redirect('/announcements/create'); }
  },
  show: async (req, res) => {
    const announcement = await Announcement.findById(req.params.id).lean();
    if (!announcement) { req.flash('error', 'Announcement not found'); return res.redirect('/announcements'); }
    render(res, 'announcements/show', { title: 'View Announcement', announcement, admin: req.session.admin });
  },
  bulkDelete: async (req, res) => {
    const ids = [].concat(req.body.ids || []).filter(Boolean);
    if (ids.length) await Announcement.deleteMany({ _id: { $in: ids } });
    req.flash('success', 'Selected announcements deleted');
    res.redirect('/announcements');
  },
  destroy: async (req, res) => {
    await Announcement.findByIdAndDelete(req.params.id);
    req.flash('success', 'Deleted');
    res.redirect('/announcements');
  },
};

// ─── NOTIFICATIONS ────────────────────────────────────────────────────────────
const notifications = {
  create: async (req, res) => {
    const users = await User.find({ is_test_user: { $ne: true }, fcm_token: { $exists: true, $ne: null } }).select('_id name mobile').lean();
    render(res, 'notifications/create', { title: 'Send Notification', users, admin: req.session.admin });
  },
  send: async (req, res) => {
    try {
      const { title, description, type, user_ids } = req.body;
      const ids = Array.isArray(user_ids) ? user_ids : (user_ids === 'all' ? [] : [user_ids]);
      const filter = ids.length > 0 ? { _id: { $in: ids } } : {};
      const users = await User.find(filter).select('_id').lean();
      const notifs = users.map(u => ({ user_id: u._id, title, description, type: type || 'update', is_read: false }));
      await Notification.insertMany(notifs);
      req.flash('success', `Notification sent to ${notifs.length} users`);
      res.redirect('/notifications');
    } catch (e) { req.flash('error', e.message); res.redirect('/notifications'); }
  },
};

// ─── SETTINGS ─────────────────────────────────────────────────────────────────
// Keys the App Settings & Pages screen owns (see routes/settings.routes.js).
const APP_SETTING_KEYS = ['payment_api', 'terms', 'privacy', 'about', 'payment_policy', 'telegram_support_link'];

// NEW IMPLEMENTATION — NODE.JS PROJECT: Social links managed from the admin panel
async function renderSettings(req, res, { social, socialErrors = {}, support, supportError = null, avatarError = null } = {}) {
  const items = await Setting.find().lean();
  const settingsMap = {};
  items.forEach(s => { settingsMap[s.key] = s.value; });
  render(res, 'settings/index', {
    title: 'Settings',
    settingsMap,
    social: social || (await socialLinks.getSettings()),
    socialPlatforms: socialLinks.PLATFORMS,
    socialErrors,
    support: support || (await socialLinks.getSupportSettings()),
    supportError,
    avatarError,
    admin: req.session.admin,
  });
}

const settings = {
  index: (req, res) => renderSettings(req, res),
  saveSocialLinks: async (req, res, next) => {
    try {
      const { values, errors } = socialLinks.validate(req.body);
      if (Object.keys(errors).length) {
        res.status(422);
        return renderSettings(req, res, { social: values, socialErrors: errors });
      }
      await socialLinks.saveSettings(values);
      logger.info(`[social-links] ${req.adminAccess ? req.adminAccess.email : 'admin'} updated social links`);
      req.flash('success', 'Social links saved.');
      return res.redirect('/settings#social-links');
    } catch (err) { return next(err); }
  },
  // NEW IMPLEMENTATION — NODE.JS PROJECT: default avatars for users / bots without a profile photo
  saveDefaultAvatars: async (req, res, next) => {
    try {
      const out = {};
      for (const kind of ['user', 'bot']) {
        const raw = typeof req.body[`default_avatar_${kind}`] === 'string' ? req.body[`default_avatar_${kind}`].trim() : '';
        if (raw && !avatarHelper.cleanUrl(raw)) {
          res.status(422);
          return renderSettings(req, res, { avatarError: `The ${kind} avatar must be a full http(s) image link, or left blank for the built-in picture.` });
        }
        out[kind] = raw ? avatarHelper.cleanUrl(raw) : '';
      }
      await Setting.findOneAndUpdate({ key: avatarHelper.SETTINGS_KEY }, { key: avatarHelper.SETTINGS_KEY, value: out }, { upsert: true });
      logger.info(`[avatars] ${req.adminAccess ? req.adminAccess.email : 'admin'} updated default avatars`);
      req.flash('success', 'Default avatars saved. The app picks them up within a minute.');
      return res.redirect('/settings#default-avatars');
    } catch (err) { return next(err); }
  },
  saveTelegramSupport: async (req, res, next) => {
    try {
      const result = await socialLinks.saveSupportSettings(req.body);
      if (!result.ok) {
        res.status(422);
        return renderSettings(req, res, {
          support: {
            url: typeof req.body.telegram_support_link === 'string' ? req.body.telegram_support_link.trim() : '',
            enabled: Boolean(req.body.telegram_support_enabled),
          },
          supportError: result.error,
        });
      }
      logger.info(`[support] ${req.adminAccess ? req.adminAccess.email : 'admin'} updated Telegram support link`);
      req.flash('success', 'Telegram support link saved.');
      return res.redirect('/settings#telegram-support');
    } catch (err) { return next(err); }
  },
  update: async (req, res) => {
    try {
      // NEW IMPLEMENTATION — NODE.JS PROJECT: admin review — only this page's own keys. Before, any
      // posted field was written, so app_settings.edit could change finance settings (minimum
      // withdrawal, ProbCoin rate…) that have their own pages, validation and permissions.
      const pairs = Object.entries(req.body).filter(([key, value]) => APP_SETTING_KEYS.includes(key) && typeof value === 'string');
      if (!pairs.length) { req.flash('error', 'Nothing to save.'); return res.redirect('/settings'); }
      await Promise.all(pairs.map(([key, value]) => Setting.findOneAndUpdate({ key }, { key, value }, { upsert: true })));
      req.flash('success', 'Settings saved!');
      res.redirect('/settings');
    } catch (e) { req.flash('error', e.message); res.redirect('/settings'); }
  },
  saveKey: (key) => async (req, res) => {
    try {
      const value = typeof req.body[key] === 'string' ? req.body[key] : ''; // no objects/operators
      await Setting.findOneAndUpdate({ key }, { key, value }, { upsert: true });
      req.flash('success', 'Settings saved!');
      res.redirect('/settings');
    } catch (e) { req.flash('error', e.message); res.redirect('/settings'); }
  },
};

// ─── CRON LOGS ────────────────────────────────────────────────────────────────
const cron = {
  index: async (req, res) => {
    // PHP PARITY: newest run_time first, 50 per page; AJAX polls get { html, last_updated } (PHP CronLogController::index)
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = 50; const skip = (page - 1) * limit;
    const [logs, total] = await Promise.all([
      CronLog.find().sort({ run_time: -1, created_at: -1 }).skip(skip).limit(limit).lean(),
      CronLog.countDocuments(),
    ]);
    if (req.xhr) {
      const html = await require('ejs').renderFile(path.join(__dirname, '../views/cron/_rows.ejs'), { logs });
      const last_updated = new Date().toLocaleTimeString('en-GB', { hour12: false, timeZone: 'Asia/Kolkata' });
      return res.json({ html, last_updated });
    }
    render(res, 'cron/index', { title: 'Cron Check Logs', logs, total, pages: Math.ceil(total / limit), page, admin: req.session.admin });
  },
  clear: async (req, res) => {
    await CronLog.deleteMany({});
    req.flash('success', 'Cron logs cleared');
    res.redirect('/cron-logs');
  },
};

module.exports = { tickets, banners, announcements, notifications, settings, cron };
