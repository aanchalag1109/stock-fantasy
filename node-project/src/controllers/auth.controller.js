'use strict';

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/user.model');
const Notification = require('../models/notification.model');
const Setting = require('../models/setting.model');
const config = require('../config/env');
const logger = require('../config/logger');
// NEW IMPLEMENTATION (node-project only, not converted from PHP): OTP-only Login and Signup.
const otpService = require('../services/otp.service');
const msg91Service = require('../services/msg91.service');
const passwordAuth = require('../services/password-auth.service');
const usernameService = require('../services/username.service');
// NEW IMPLEMENTATION — NODE.JS PROJECT: Automated Notifications — FCM device tokens
const deviceTokens = require('../services/notifications/device-token.service');
const { findByPublicId, absoluteUrl } = require('../helpers/mobile-compat');
const { avatarUrl } = require('../helpers/avatar');

// ─── Helper ───────────────────────────────────────────────────────────────
function generateToken(userId) {
  return jwt.sign({ id: userId }, config.JWT_SECRET, { expiresIn: config.JWT_EXPIRES_IN });
}

async function getUnreadCount(userId) {
  if (!userId) return 0;
  return Notification.countDocuments({ user_id: userId, is_read: false });
}

function buildUserResponse(user, token = null) {
  const obj = {
    id: user._id,
    name: user.name || 'User',
    username: user.username || null,
    email: user.email || '',
    mobile: user.mobile || '',
    profile_image: avatarUrl(user), // NEW IMPLEMENTATION — NODE.JS PROJECT: full URL (was a relative path)
    wallet_balance: parseFloat(((user.deposit_balance || 0) + (user.winnings_balance || 0)).toFixed(2)),
    deposit_balance: parseFloat((user.deposit_balance || 0).toFixed(2)),
    winnings_balance: parseFloat((user.winnings_balance || 0).toFixed(2)),
    kyc_status: user.kyc_status,
    age: user.age,
    gender: user.gender,
    is_test_user: user.is_test_user,
    fcm_token: user.fcm_token,
  };
  if (token) obj.token = token;
  return obj;
}

// ─── Controllers ──────────────────────────────────────────────────────────

/**
 * POST /api/v1/auth/login
 * Mobile-based login. Requires the OTP sent by POST /api/v1/auth/send-otp.
 */
const login = async (req, res) => {
  try {
    const mobile = String(req.body.mobile || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const accessToken = msg91Service.extractAccessToken(req.body);
    const fcm_token = deviceTokens.parseToken(req.body.fcm_token);

    let user = null;
    if (accessToken && email && !mobile) {
      user = await User.findOne({ email });
    } else {
      if (!mobile || mobile.length < 10) {
        return res.status(400).json({ success: false, message: 'Valid mobile number required' });
      }
      user = await User.findOne({ mobile });
    }
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found. Please register first.' });
    }

    const verification = await msg91Service.verifyOtpOrMsg91({
      mobile: user.mobile,
      email: user.email,
      purpose: 'login',
      otp: req.body.otp,
      accessToken,
    });
    if (!verification.ok) return otpService.sendVerifyError(res, verification);

    if (fcm_token) {
      // NEW IMPLEMENTATION — NODE.JS PROJECT: one device token per user
      await deviceTokens.assignToken(user, fcm_token);
    }

    const token = generateToken(user._id);
    const unread = await getUnreadCount(user._id);

    return res.json({
      success: true,
      message: 'Login successful',
      user: buildUserResponse(user, token),
      unread_notifications: unread,
    });
  } catch (err) {
    logger.error('Login error:', err.message);
    res.status(500).json({ success: false, message: 'Login failed' });
  }
};

/**
 * POST /api/v1/auth/login/password
 * NEW IMPLEMENTATION (node-project only, not converted from PHP): OTP-only Login and Signup.
 * Password login has been retired; the route stays so older app builds get a clear message.
 */
const passwordLogin = async (req, res) => res.status(410).json({
  success: false,
  message: 'Password login is no longer supported. Please login with OTP.',
});

/**
 * POST /api/v1/auth/register
 * Requires both a valid password and the OTP sent by POST /api/v1/auth/send-otp (purpose: signup).
 */
const register = async (req, res) => {
  try {
    const { mobile, name, email } = req.body;
    const trimmedMobile = String(mobile || '').trim();
    const trimmedEmail = email ? String(email).toLowerCase().trim() : undefined;
    const accessToken = msg91Service.extractAccessToken(req.body);
    const rawPassword = typeof req.body.password === 'string' ? req.body.password : '';

    if (!mobile || trimmedMobile.length < 10) {
      return res.status(400).json({ success: false, message: 'Valid mobile number required (min 10 digits)' });
    }
    if (!name || !String(name).trim()) {
      return res.status(400).json({ success: false, message: 'Name is required' });
    }
    if (!accessToken && !/^\d{6}$/.test(String(req.body.otp || '').trim())) {
      return res.status(400).json({ success: false, message: 'The otp field must be a 6-digit code.' });
    }
    if (!rawPassword) {
      return res.status(400).json({ success: false, message: 'Password is required' });
    }
    const passwordProblem = passwordAuth.validatePassword(rawPassword, req.body.password_confirmation);
    if (passwordProblem) {
      return res.status(400).json({ success: false, message: passwordProblem });
    }

    const existing = await User.findOne({ $or: [{ mobile: trimmedMobile }, ...(trimmedEmail ? [{ email: trimmedEmail }] : [])] });
    if (existing) {
      if (existing.mobile === trimmedMobile) {
        return res.status(409).json({ success: false, message: 'User with this mobile number already exists.' });
      }
      return res.status(409).json({ success: false, message: 'Email already in use.' });
    }

    const usernameRes = await usernameService.resolveForSignup(User, req.body.username, name);
    if (!usernameRes.ok) {
      return res.status(usernameRes.status).json({ success: false, message: usernameRes.message, errors: usernameRes.errors });
    }

    // Verified after the field/duplicate checks so a rejected form does not use up the OTP.
    const verification = await msg91Service.verifyOtpOrMsg91({
      mobile: trimmedMobile,
      email: trimmedEmail,
      purpose: 'signup',
      otp: req.body.otp,
      accessToken,
    });
    if (!verification.ok) return otpService.sendVerifyError(res, verification);

    const user = await User.create({
      name: String(name).trim(),
      username: usernameRes.username,
      email: trimmedEmail,
      mobile: trimmedMobile,
      password: await passwordAuth.hashPassword(rawPassword),
      password_set_at: new Date(),
      email_verified_at: verification.channel === 'email' ? new Date() : null,
      deposit_balance: 0,
      winnings_balance: 0,
    });
    // NEW IMPLEMENTATION — NODE.JS PROJECT: save the device token at signup too
    const fcmToken = deviceTokens.parseToken(req.body.fcm_token);
    if (fcmToken) await deviceTokens.assignToken(user, fcmToken);

    const token = generateToken(user._id);
    const unread = await getUnreadCount(user._id);

    return res.status(201).json({
      success: true,
      message: 'Registration successful',
      user: buildUserResponse(user, token),
      unread_notifications: unread,
    });
  } catch (err) {
    logger.error('Register error:', err.message);
    if (err.code === 11000) {
      const field = Object.keys(err.keyValue || {})[0] || 'field';
      return res.status(409).json({ success: false, message: `${field} already in use` });
    }
    res.status(500).json({ success: false, message: 'Registration failed: ' + err.message });
  }
};

/**
 * GET /api/v1/auth/check-user?mobile=
 */
const checkUser = async (req, res) => {
  try {
    const { mobile } = req.query;
    if (!mobile) {
      return res.status(400).json({ success: false, message: 'Mobile is required' });
    }

    // Strip non-digits and take last 10
    const digits = mobile.replace(/\D/g, '');
    const last10 = digits.slice(-10);

    // Find by mobile ending in last 10 digits
    const users = await User.find({}).select('mobile name email _id');
    const user = users.find((u) => {
      const m = (u.mobile || '').replace(/\D/g, '');
      return m.slice(-10) === last10;
    });

    if (user) {
      return res.json({
        exists: true,
        message: 'User found. Please verify OTP.',
        user: { id: user._id, name: user.name, email: user.email, mobile: user.mobile },
      });
    }

    return res.status(404).json({ exists: false, message: 'User not found. Please register first.' });
  } catch (err) {
    logger.error('Check user error:', err.message);
    res.status(500).json({ success: false, message: 'Something went wrong' });
  }
};

/**
 * GET /api/v1/auth/settings
 */
const getSettings = async (req, res) => {
  try {
    const settingsDocs = await Setting.find({});
    const settings = {};
    settingsDocs.forEach((s) => { settings[s.key] = s.value; });
    const socialLinks = require('../services/social-links.service');
    const support = await socialLinks.getSupportSettings();
    const telegramLink = support.enabled && support.url ? support.url : null;
    return res.json({ settings, telegram_support_link: telegramLink, support: { telegram: telegramLink } });
  } catch (err) {
    logger.error('getSettings error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to fetch settings' });
  }
};

/**
 * GET /api/v1/auth/profile?user_id=
 */
const getUserProfile = async (req, res) => {
  try {
    const userId = req.query.user_id || req.userId;
    if (!userId) return res.status(400).json({ success: false, message: 'User ID is required' });

    const user = await User.findById(userId).select('-password');
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    const unread = await getUnreadCount(user._id);
    const baseUrl = `${req.protocol}://${req.get('host')}`;

    return res.json({
      success: true,
      user: {
        ...buildUserResponse(user),
        profile_image: avatarUrl(user),
      },
      unread_notifications: unread,
    });
  } catch (err) {
    logger.error('getUserProfile error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to fetch user profile' });
  }
};

/**
 * POST /api/v1/auth/profile/update
 */
const updateProfile = async (req, res) => {
  try {
    const userId = req.body.user_id || req.userId;
    if (!userId) return res.status(400).json({ success: false, message: 'User ID required' });

    const user = await User.findById(userId);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    const { name, email, mobile, password, age, gender } = req.body;

    if (name) user.name = name.trim();
    const usernameRes = await usernameService.resolveForUpdate(User, user, req.body.username);
    if (!usernameRes.ok) {
      return res.status(usernameRes.status).json({ success: false, message: usernameRes.message, errors: usernameRes.errors });
    }
    if (usernameRes.changed) user.username = usernameRes.username;
    // NEW IMPLEMENTATION — NODE.JS PROJECT (client feedback): mobile / email change only with OTP
    // (POST /api/v1/change-mobile, /api/v1/change-email). Sending the current values is fine.
    const last10 = (v) => String(v || '').replace(/\D/g, '').slice(-10);
    const mobileChanged = mobile && last10(mobile) !== last10(user.mobile);
    const emailChanged = email && String(email).trim().toLowerCase() !== String(user.email || '').trim().toLowerCase();
    if (mobileChanged || emailChanged) {
      return res.status(403).json({
        success: false,
        otp_required: true,
        field: mobileChanged ? 'mobile' : 'email',
        message: mobileChanged
          ? 'To change your mobile number, verify it with OTP (Change mobile number).'
          : 'To change your email, verify with OTP sent to your registered mobile (Change email).',
      });
    }
    // NEW IMPLEMENTATION — NODE.JS PROJECT: password login — change only with the current password;
    // accounts without one set it with an OTP (POST /api/v1/set-password).
    if (password) {
      const passwordAuth = require('../services/password-auth.service');
const usernameService = require('../services/username.service');
      if (!passwordAuth.hasPassword(user)) {
        return res.status(403).json({ success: false, password_not_set: true, message: 'Set your password with OTP (Forgot / Set password).' });
      }
      if (!(await passwordAuth.matches(req.body.current_password, user.password))) {
        return res.status(403).json({ success: false, message: 'Current password is incorrect.' });
      }
      const problem = passwordAuth.validatePassword(password, req.body.password_confirmation);
      if (problem) return res.status(422).json({ success: false, message: problem });
      user.password = await bcrypt.hash(password, 10);
      user.password_set_at = new Date();
    }
    if (age !== undefined) user.age = parseInt(age);
    if (gender !== undefined) user.gender = gender;

    // Handle file upload
    if (req.file) {
      user.profile_image = 'uploads/profiles/' + req.file.filename;
    }

    await user.save();

    const baseUrl = `${req.protocol}://${req.get('host')}`;
    return res.json({
      success: true,
      message: 'Profile updated successfully',
      user: {
        ...buildUserResponse(user),
        profile_image: avatarUrl(user),
      },
    });
  } catch (err) {
    logger.error('updateProfile error:', err.message);
    res.status(500).json({ success: false, message: 'Profile update failed: ' + err.message });
  }
};

/**
 * GET /api/v1/auth/payment-details?user_id=
 */
const getPaymentDetails = async (req, res) => {
  try {
    const userId = req.query.user_id || req.userId;
    if (!userId) return res.status(400).json({ status: 'error', message: 'User ID required' });

    // NEW IMPLEMENTATION — NODE.JS PROJECT: numeric ids too; account number masked; the real network
    const user = await findByPublicId(User, userId);
    if (!user) return res.status(404).json({ status: 'error', message: 'User not found' });
    const network = await require('../services/deposit-withdrawal-settings.service').getWithdrawalNetwork();
    const { inr, usdt } = require('../services/payments/payout-details.service').publicDetails(user.payment_details, network);
    return res.json({
      status: 'success',
      data: {
        usdt_wallet_address: usdt.usdt_wallet_address || '',
        usdt_trc20_address: usdt.usdt_trc20_address || '',
        usdt_bep20_address: usdt.usdt_bep20_address || '',
        usdt_network: network,
        allowed_networks: usdt.allowed_networks,
        ready_networks: usdt.ready_networks,
        trc20: usdt.trc20,
        bep20: usdt.bep20,
        upi_id: inr.upi_id,
        account_holder_name: inr.account_holder_name,
        account_number: inr.account_number,
        bank_name: inr.bank_name,
        ifsc_code: inr.ifsc_code,
        phone_number: inr.phone_number,
      },
    });
  } catch (err) {
    logger.error('getPaymentDetails error:', err.message);
    res.status(500).json({ status: 'error', message: 'Failed to fetch payment details' });
  }
};

/**
 * POST /api/v1/auth/payment-details/update
 */
const updatePaymentDetails = async (req, res) => {
  try {
    const userId = req.body.user_id || req.userId;
    if (!userId) return res.status(400).json({ status: 'error', message: 'User ID required' });

    // NEW IMPLEMENTATION — NODE.JS PROJECT: same validation, OTP and network rules as the other endpoints
    const user = await findByPublicId(User, userId);
    if (!user) return res.status(404).json({ status: 'error', message: 'User not found' });
    const payoutDetails = require('../services/payments/payout-details.service');
    const b = req.body || {};
    const hasUsdt = Boolean(String(b.usdt_wallet_address || '').trim() || String(b.usdt_trc20_address || '').trim() || String(b.usdt_bep20_address || '').trim());
    const result = await payoutDetails.save(user, {
      ...payoutDetails.partsFromInrForm(b),
      ...(hasUsdt ? { usdt: b } : {}),
    }, b.otp);
    if (!result.ok) {
      const { ok, status, ...body } = result;
      return res.status(status).json({ status: 'error', ...body });
    }
    return res.json({ status: 'success', message: 'Payment details updated successfully' });
  } catch (err) {
    logger.error('updatePaymentDetails error:', err.message);
    res.status(500).json({ status: 'error', message: 'Failed to update payment details' });
  }
};

/**
 * POST /api/v1/auth/fcm-token  { user_id, fcm_token }
 * NEW IMPLEMENTATION — NODE.JS PROJECT: accepts the user `id` the mobile login returns
 * (numeric legacy id) as well as a Mongo id; previously only Mongo ids worked.
 */
const updateFcmToken = async (req, res) => {
  try {
    const userId = req.body.user_id || req.userId;
    const fcmToken = deviceTokens.parseToken(req.body.fcm_token);
    if (!userId || !fcmToken) {
      return res.status(400).json({ success: false, message: 'user_id and a valid fcm_token are required' });
    }
    const user = await findByPublicId(User, userId);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    await deviceTokens.assignToken(user, fcmToken);
    return res.json({ success: true, message: 'FCM token updated' });
  } catch (err) {
    logger.error('updateFcmToken error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to update FCM token' });
  }
};

/**
 * POST /api/v1/auth/fcm-token/remove  { user_id, fcm_token }
 * NEW IMPLEMENTATION — NODE.JS PROJECT: call on logout so this phone stops getting the
 * user's pushes. Only clears the token if it is still the one sent (another phone that
 * logged in later keeps working).
 */
const removeFcmToken = async (req, res) => {
  try {
    const userId = req.body.user_id || req.userId;
    const fcmToken = deviceTokens.parseToken(req.body.fcm_token);
    if (!userId || !fcmToken) {
      return res.status(400).json({ success: false, message: 'user_id and a valid fcm_token are required' });
    }
    const user = await findByPublicId(User, userId);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    await deviceTokens.clearToken(user, fcmToken);
    return res.json({ success: true, message: 'FCM token removed' });
  } catch (err) {
    logger.error('removeFcmToken error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to remove FCM token' });
  }
};

module.exports = {
  login,
  passwordLogin,
  register,
  checkUser,
  getSettings,
  getUserProfile,
  updateProfile,
  getPaymentDetails,
  updatePaymentDetails,
  updateFcmToken,
  removeFcmToken,
};
