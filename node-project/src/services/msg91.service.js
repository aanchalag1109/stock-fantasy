'use strict';

/**
 * NEW IMPLEMENTATION — NODE.JS PROJECT
 *
 * Feature: MSG91 OTP Widget Verification
 * Purpose: Verify JWT access tokens issued by the MSG91 Login-with-OTP Widget
 *          (supports Indian SMS, International SMS, and Email/Gmail OTP in one flow).
 */

const axios = require('axios');
const config = require('../config/env');
const logger = require('../config/logger');
const otpService = require('./otp.service');

let httpPost = (url, data, opts) => axios.post(url, data, opts);

/** Allows unit tests to stub the HTTP POST call without hitting MSG91. */
function setHttpPost(fn) {
  httpPost = typeof fn === 'function' ? fn : (url, data, opts) => axios.post(url, data, opts);
}

/** Extracts an MSG91 widget access token from common request body field names. */
function extractAccessToken(body, field = 'access_token') {
  if (!body || typeof body !== 'object') return '';
  const candidates = field === 'access_token'
    ? [body.access_token, body['access-token'], body.msg91_access_token]
    : [body[field]];
  const found = candidates.find((v) => typeof v === 'string' && v.trim() !== '');
  return found ? found.trim() : '';
}

function normalizeDigits(value) {
  return String(value || '').replace(/\D/g, '');
}

function mobilesMatch(verifiedMobile, targetMobile) {
  const a = normalizeDigits(verifiedMobile);
  const b = normalizeDigits(targetMobile);
  if (!a || !b) return false;
  if (a === b) return true;
  // Handle local 10-digit Indian numbers vs country-coded numbers (e.g. 9876543210 vs 919876543210)
  if ((a.length === 10 || b.length === 10) && a.length >= 10 && b.length >= 10) {
    return a.slice(-10) === b.slice(-10);
  }
  return false;
}

/**
 * Calls MSG91 verifyAccessToken and ensures the verified identifier matches `email` or `mobile`.
 * @returns {Promise<{ ok: true, channel: 'email'|'mobile', identifier: string } | { ok: false, status: number, message: string }>}
 */
async function verifyAccessToken(accessToken, { mobile, email } = {}) {
  const token = typeof accessToken === 'string' ? accessToken.trim() : '';
  if (!token) {
    return { ok: false, status: 400, message: 'MSG91 access token is required.' };
  }
  if (!config.MSG91.authKey) {
    return { ok: false, status: 503, message: 'MSG91 OTP verification is not configured (MSG91_AUTH_KEY missing).' };
  }

  let data;
  try {
    const res = await httpPost(
      config.MSG91.verifyUrl,
      { 'access-token': token },
      {
        headers: {
          authkey: config.MSG91.authKey,
          'content-type': 'application/json',
        },
        timeout: config.MSG91.timeoutMs,
      },
    );
    data = res && res.data;
  } catch (err) {
    const remoteMsg = err.response && err.response.data && err.response.data.message;
    const status = err.response && err.response.status >= 400 && err.response.status < 500 ? 400 : 502;
    logger.error(`MSG91 verifyAccessToken error: ${remoteMsg || err.message}`);
    return {
      ok: false,
      status,
      message: status === 400
        ? (remoteMsg || 'Invalid or expired OTP verification token.')
        : 'Could not verify OTP with MSG91. Please try again.',
    };
  }

  if (!data || data.type !== 'success' || !data.message) {
    return {
      ok: false,
      status: 400,
      message: (data && data.message) || 'Invalid or expired OTP verification token.',
    };
  }

  const identifier = String(data.message).trim();
  if (identifier.includes('@')) {
    const verifiedEmail = identifier.toLowerCase();
    const expectedEmail = String(email || '').trim().toLowerCase();
    if (!expectedEmail || verifiedEmail !== expectedEmail) {
      return { ok: false, status: 400, message: 'Verified email does not match the provided email.' };
    }
    return { ok: true, channel: 'email', identifier: verifiedEmail };
  }

  if (!mobile || !mobilesMatch(identifier, mobile)) {
    return { ok: false, status: 400, message: 'Verified mobile number does not match the provided mobile number.' };
  }
  return { ok: true, channel: 'mobile', identifier: normalizeDigits(identifier) };
}

/**
 * Sends our own OTP through the MSG91 Send OTP API (template_id = DLT-approved template with ##OTP##).
 * Resolves to { ok: true, request_id } or { ok: false, code, message }. Never throws.
 */
async function sendOtpSms(mobile, otp, expiryMinutes = 5) {
  const cfg = config.MSG91;
  const digits = normalizeDigits(mobile);
  const to = digits.length === 10 ? `91${digits}` : digits;
  if (!cfg.authKey || !cfg.otpTemplateId) {
    return { ok: false, code: null, message: 'MSG91 send is not configured (MSG91_AUTH_KEY / MSG91_OTP_TEMPLATE_ID missing)' };
  }
  try {
    const res = await httpPost(
      cfg.sendUrl,
      {},
      {
        params: { template_id: cfg.otpTemplateId, mobile: to, otp, otp_expiry: expiryMinutes },
        headers: { authkey: cfg.authKey, 'content-type': 'application/json' },
        timeout: cfg.timeoutMs,
      },
    );
    const data = res && res.data;
    if (data && data.type === 'success') return { ok: true, request_id: data.request_id || data.message };
    return { ok: false, code: null, message: (data && data.message) || 'Unknown MSG91 response' };
  } catch (err) {
    const body = err.response && err.response.data;
    return { ok: false, code: err.response ? err.response.status : null, message: (body && body.message) || err.message };
  }
}

/**
 * Sends the email-verification OTP through the MSG91 Email API (template variable carries the code).
 * Resolves to { ok: true, request_id } or { ok: false, code, message }. Never throws.
 */
async function sendOtpEmail(email, otp, { name = '', expiryMinutes = 5 } = {}) {
  const cfg = config.MSG91;
  if (!cfg.authKey || !cfg.emailDomain || !cfg.emailFrom || !cfg.emailTemplateId) {
    return { ok: false, code: null, message: 'MSG91 email is not configured (auth key, domain, from address or template id missing)' };
  }
  try {
    const res = await httpPost(
      cfg.emailUrl,
      {
        recipients: [{
          to: [{ name: name || email, email }],
          variables: { [cfg.emailOtpVariable]: otp, name: name || '', minutes: String(expiryMinutes) },
        }],
        from: { name: cfg.emailFromName, email: cfg.emailFrom },
        domain: cfg.emailDomain,
        template_id: cfg.emailTemplateId,
      },
      { headers: { authkey: cfg.authKey, accept: 'application/json', 'content-type': 'application/json' }, timeout: cfg.timeoutMs },
    );
    const data = res && res.data;
    if (data && (data.status === 'success' || data.hasError === false)) {
      return { ok: true, request_id: (data.data && data.data.unique_id) || null };
    }
    return { ok: false, code: null, message: (data && (data.message || JSON.stringify(data.errors))) || 'Unknown MSG91 email response' };
  } catch (err) {
    const body = err.response && err.response.data;
    return { ok: false, code: err.response ? err.response.status : null, message: (body && body.message) || err.message };
  }
}

/**
 * Unified verification helper: verifies via MSG91 widget `accessToken` when provided,
 * otherwise falls back to the standard 6-digit `otp` check.
 */
async function verifyOtpOrMsg91({ mobile, email, purpose, otp, accessToken }) {
  if (accessToken) {
    return verifyAccessToken(accessToken, { mobile, email });
  }
  const otpResult = await otpService.verifyOtp(mobile, purpose, otp);
  if (!otpResult.ok) return otpResult;
  return { ok: true, channel: 'sms', identifier: mobile };
}

module.exports = {
  extractAccessToken,
  verifyAccessToken,
  verifyOtpOrMsg91,
  sendOtpSms,
  sendOtpEmail,
  mobilesMatch,
  setHttpPost,
};
