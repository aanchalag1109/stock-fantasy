'use strict';

/**
 * NEW IMPLEMENTATION — NODE.JS PROJECT
 *
 * Feature: Payout details in the player's profile (client feedback: bank details next to USDT)
 * Purpose: The one place that validates, saves, removes and shows a player's payout details, used by
 *          every endpoint (new and old).
 *   - Bank, UPI and USDT are saved separately; saving one never touches the others.
 *   - Any change needs an OTP sent to the registered mobile (OTP purpose "payout_details"). Without it,
 *     anyone knowing a user_id could redirect that player's withdrawals.
 *   - A USDT address must fit the network admin pays on (Deposit & Withdrawal Settings), both when it is
 *     saved and when a withdrawal is requested.
 *   - The account number is never sent back in full.
 */

const crypto = require('crypto');
const User = require('../../models/user.model');
const config = require('../../config/env');
const settings = require('../deposit-withdrawal-settings.service');
const msg91Service = require('../msg91.service');

const OTP_PURPOSE = 'payout_details';
const METHODS = ['BANK', 'UPI'];
const clean = (v) => (v == null ? '' : String(v).trim());
const fail = (status, message, extra = {}) => ({ ok: false, status, message, ...extra });

// ── USDT addresses ──────────────────────────────────────────────────────────

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest();

/** TRON address: base58check, version 0x41 — catches mistyped addresses, not only wrong formats. */
function isTronAddress(address) {
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address)) return false;
  let n = 0n;
  for (const ch of address) n = n * 58n + BigInt(BASE58.indexOf(ch));
  const hex = n.toString(16).padStart(50, '0');
  if (hex.length !== 50) return false;
  const bytes = Buffer.from(hex, 'hex');
  return bytes[0] === 0x41 && sha256(sha256(bytes.subarray(0, 21))).subarray(0, 4).equals(bytes.subarray(21));
}
const isEvmAddress = (address) => /^0x[0-9a-fA-F]{40}$/.test(address);

/** Why this address cannot be paid on this network, or null. */
function addressProblem(address, network) {
  const a = clean(address);
  if (!a) return 'Enter your USDT wallet address.';
  if (network === 'TRC20') return isTronAddress(a) ? null : 'This is not a valid TRC20 address. It starts with T and has 34 characters.';
  return isEvmAddress(a) ? null : `This is not a valid ${network} address. It starts with 0x and has 42 characters.`;
}

/** Why the saved USDT details cannot be used on `network` now, or null. */
function usdtProblem(details, network) {
  const d = details || {};
  const addr = network === 'TRC20'
    ? (clean(d.usdt_trc20_address) || clean(d.usdt_wallet_address))
    : network === 'BEP20'
      ? (clean(d.usdt_bep20_address) || clean(d.usdt_wallet_address))
      : (clean(d.usdt_wallet_address) || clean(d.usdt_bep20_address));
  if (!addr) return 'Please add your USDT wallet address before withdrawing.';
  const problem = addressProblem(addr, network);
  if (problem) return `${problem} Please update your USDT address; withdrawals are paid on ${network}.`;
  if (!((network === 'TRC20' && clean(d.usdt_trc20_address)) || (network === 'BEP20' && clean(d.usdt_bep20_address)))) {
    if (d.usdt_saved_network && d.usdt_saved_network !== network) {
      return `Your USDT address was saved for ${d.usdt_saved_network}, but withdrawals are paid on ${network}. Please save it again.`;
    }
  }
  return null;
}

/** { TRC20?: address, BEP20?: address, ERC20?: address } for valid saved addresses on allowed networks. */
function usdtDestinations(details, allowedNetworks) {
  const d = details || {};
  const allowed = Array.isArray(allowedNetworks) ? allowedNetworks : settings.allowedNetworksForSetting(allowedNetworks || 'TRC20');
  const out = {};
  const legacy = clean(d.usdt_wallet_address);
  const legacyNet = clean(d.usdt_saved_network).toUpperCase();

  for (const net of allowed) {
    let candidate = '';
    if (net === 'TRC20') {
      candidate = clean(d.usdt_trc20_address) || ((!legacyNet || legacyNet === 'TRC20') ? legacy : '');
    } else if (net === 'BEP20') {
      candidate = clean(d.usdt_bep20_address) || ((!legacyNet || legacyNet === 'BEP20') ? legacy : '');
    } else if (net === 'ERC20') {
      candidate = (!legacyNet || legacyNet === 'ERC20') ? legacy : '';
    }
    if (candidate && !addressProblem(candidate, net)) {
      out[net] = candidate;
    }
  }
  return out;
}

/** Picks the USDT network & address to withdraw to; requires user choice when BOTH are allowed and saved. */
function chooseUsdt(details, networkSetting, requestedNetwork) {
  const allowed = Array.isArray(networkSetting)
    ? networkSetting
    : settings.allowedNetworksForSetting(networkSetting || 'TRC20');
  const saved = usdtDestinations(details, allowed);
  const readyNetworks = allowed.filter((n) => saved[n]);
  const wanted = clean(requestedNetwork).toUpperCase();

  if (wanted) {
    if (!allowed.includes(wanted)) {
      return fail(400, `${wanted} withdrawals are not enabled. Allowed: ${allowed.join(', ')}.`, {
        payment_details_required: true,
        allowed_networks: allowed,
      });
    }
    if (saved[wanted]) return { ok: true, network: wanted, address: saved[wanted] };
    return fail(400, `Please add your ${wanted} USDT wallet address before withdrawing.`, {
      payment_details_required: true,
      network: wanted,
      allowed_networks: allowed,
    });
  }

  if (readyNetworks.length === 1) {
    return { ok: true, network: readyNetworks[0], address: saved[readyNetworks[0]] };
  }
  if (readyNetworks.length > 1) {
    return fail(400, `Choose which USDT network to withdraw to: ${readyNetworks.join(' or ')}.`, {
      usdt_network_required: true,
      networks: readyNetworks,
    });
  }
  if (allowed.length === 1) {
    return fail(400, usdtProblem(details, allowed[0]), { payment_details_required: true, network: allowed[0] });
  }
  return fail(400, 'Please add your TRC20 or BEP20 USDT wallet address before withdrawing.', {
    payment_details_required: true,
    allowed_networks: allowed,
  });
}

// ── INR destinations ────────────────────────────────────────────────────────

/** { BANK?: destination, UPI?: destination } for what is saved completely. */
function inrDestinations(details) {
  const d = details || {};
  const out = {};
  const account = clean(d.account_number);
  const ifsc = clean(d.ifsc_code).toUpperCase();
  const holder = clean(d.account_holder_name);
  const phone = clean(d.phone_number);
  if (account && ifsc && holder) {
    out.BANK = { method: 'BANK', account_holder_name: holder, account_number: account, ifsc_code: ifsc, bank_name: clean(d.bank_name) || null, phone_number: phone || null, upi_id: clean(d.upi_id) || null };
  }
  const upi = clean(d.upi_id);
  // Saved before UPI had its own name: the shared name belongs to UPI when there is no bank account.
  if (upi) out.UPI = { method: 'UPI', upi_id: upi, account_holder_name: clean(d.upi_holder_name) || (account ? null : holder || null) };
  return out;
}

/** The INR destination to use. With both saved the player must choose. */
function chooseInr(details, method) {
  const saved = inrDestinations(details);
  const names = METHODS.filter((m) => saved[m]);
  if (!names.length) return fail(400, 'Please add your bank account or UPI ID before withdrawing in INR.', { payment_details_required: true });
  const wanted = clean(method).toUpperCase();
  if (wanted && !METHODS.includes(wanted)) return fail(400, 'Choose BANK or UPI.', { payout_method_required: true, payout_methods: names });
  if (wanted) {
    if (saved[wanted]) return { ok: true, destination: saved[wanted] };
    return fail(400, wanted === 'BANK' ? 'Please add your bank account first.' : 'Please add your UPI ID first.', { payment_details_required: true, payout_methods: names });
  }
  if (names.length > 1) return fail(400, 'Choose where to receive the money: bank account or UPI.', { payout_method_required: true, payout_methods: names });
  return { ok: true, destination: saved[names[0]] };
}

// ── Showing ─────────────────────────────────────────────────────────────────

function maskAccount(value) {
  const s = clean(value);
  if (!s) return null;
  return '•'.repeat(Math.max(s.length - 4, 4)) + s.slice(-4);
}
/** A withdrawal's payout_details without the full account number (for the app). */
const maskDestination = (d) => (d && d.account_number ? { ...d, account_number: maskAccount(d.account_number) } : d || null);

/** What the app gets. `networkSetting` is 'TRC20' | 'BEP20' | 'ERC20' | 'BOTH'. */
function publicDetails(details, networkSetting) {
  const d = details && typeof details.toObject === 'function' ? details.toObject() : details || {};
  const saved = inrDestinations(d);
  const allowed = settings.allowedNetworksForSetting(networkSetting || 'TRC20');
  const usdtSaved = usdtDestinations(d, ['TRC20', 'BEP20', 'ERC20']);
  const readyNetworks = allowed.filter((n) => usdtSaved[n]);
  const primaryNet = readyNetworks[0] || allowed[0];
  const problem = allowed.length === 1 ? usdtProblem(d, allowed[0]) : (readyNetworks.length ? null : 'Please add your TRC20 or BEP20 USDT wallet address.');
  const address = usdtSaved[primaryNet] || clean(d.usdt_wallet_address) || null;
  return {
    otp_required: config.PAYOUT_DETAILS_OTP,
    otp_purpose: OTP_PURPOSE,
    inr: {
      ready: METHODS.some((m) => saved[m]),
      methods: METHODS.filter((m) => saved[m]),
      bank: saved.BANK ? { account_holder_name: saved.BANK.account_holder_name, account_number_masked: maskAccount(saved.BANK.account_number), ifsc_code: saved.BANK.ifsc_code, bank_name: saved.BANK.bank_name, phone_number: saved.BANK.phone_number } : null,
      upi: saved.UPI ? { upi_id: saved.UPI.upi_id, name: saved.UPI.account_holder_name } : null,
      // older app builds
      upi_id: clean(d.upi_id) || null,
      account_holder_name: clean(d.account_holder_name) || (saved.UPI && saved.UPI.account_holder_name) || null,
      account_number: maskAccount(d.account_number),
      ifsc_code: clean(d.ifsc_code) || null,
      bank_name: clean(d.bank_name) || null,
      phone_number: clean(d.phone_number) || null,
    },
    usdt: {
      ready: readyNetworks.length > 0,
      allowed_networks: allowed,
      ready_networks: readyNetworks,
      network: networkSetting || 'TRC20',
      usdt_trc20_address: usdtSaved.TRC20 || clean(d.usdt_trc20_address) || null,
      usdt_bep20_address: usdtSaved.BEP20 || clean(d.usdt_bep20_address) || null,
      trc20: { address: usdtSaved.TRC20 || null, ready: Boolean(usdtSaved.TRC20), allowed: allowed.includes('TRC20') },
      bep20: { address: usdtSaved.BEP20 || null, ready: Boolean(usdtSaved.BEP20), allowed: allowed.includes('BEP20') },
      usdt_wallet_address: address,
      problem: address && allowed.length === 1 ? problem : null,
    },
  };
}

// ── Saving ──────────────────────────────────────────────────────────────────

function checkBank(b) {
  const errors = {};
  const holder = clean(b.account_holder_name);
  const account = clean(b.account_number);
  const ifsc = clean(b.ifsc_code).toUpperCase();
  const bank = clean(b.bank_name);
  const rawPhone = clean(b.phone_number !== undefined ? b.phone_number : (b.linked_phone !== undefined ? b.linked_phone : b.linked_phone_number));
  const phone = rawPhone.replace(/[\s-]+/g, '');
  if (!holder) errors.account_holder_name = 'Enter the account holder name.';
  else if (holder.length > 100) errors.account_holder_name = 'Name is too long.';
  if (!bank) errors.bank_name = 'Enter the bank name.';
  else if (bank.length > 100) errors.bank_name = 'Bank name is too long.';
  if (!/^\d{6,20}$/.test(account)) errors.account_number = 'Account number must be 6–20 digits.';
  else if (b.account_number_confirmation !== undefined && clean(b.account_number_confirmation) !== account) errors.account_number_confirmation = 'Account numbers do not match.';
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) errors.ifsc_code = 'Enter a valid IFSC code, e.g. HDFC0001234.';
  if (!/^\+?\d{10,15}$/.test(phone)) errors.phone_number = 'Enter a valid linked phone number (10–15 digits).';
  return { errors, set: { account_holder_name: holder, account_number: account, ifsc_code: ifsc, bank_name: bank, phone_number: phone } };
}
function checkUpi(b, current) {
  const errors = {};
  const upi = clean(b.upi_id);
  const name = clean(b.name !== undefined ? b.name : b.upi_holder_name);
  if (!/^[a-zA-Z0-9._-]{2,256}@[a-zA-Z]{2,64}$/.test(upi)) errors.upi_id = 'Enter a valid UPI ID, e.g. name@bank.';
  if (name.length > 100) errors.name = 'Name is too long.';
  // Keep the name an older save kept in the shared field.
  return { errors, set: { upi_id: upi, upi_holder_name: name || (clean(current.upi_id) === upi ? clean(current.upi_holder_name) || null : null) } };
}
function checkUsdt(b, networkSetting) {
  const allowed = settings.allowedNetworksForSetting(networkSetting || 'TRC20');
  const errors = {};
  const set = {};

  const clearTrc = b.usdt_trc20_address !== undefined && clean(b.usdt_trc20_address) === '';
  const clearBep = b.usdt_bep20_address !== undefined && clean(b.usdt_bep20_address) === '';
  const hasTrc = b.usdt_trc20_address !== undefined && clean(b.usdt_trc20_address) !== '';
  const hasBep = b.usdt_bep20_address !== undefined && clean(b.usdt_bep20_address) !== '';
  const hasLegacy = b.usdt_wallet_address !== undefined && clean(b.usdt_wallet_address) !== '';

  if (clearTrc) {
    set.usdt_trc20_address = '';
    set.usdt_wallet_address = '';
  }
  if (clearBep) {
    set.usdt_bep20_address = '';
  }
  if (hasTrc) {
    const trc = clean(b.usdt_trc20_address);
    const problem = addressProblem(trc, 'TRC20');
    if (problem) errors.usdt_trc20_address = problem;
    else {
      set.usdt_trc20_address = trc;
      set.usdt_wallet_address = trc;
      set.usdt_network = 'TRC20';
      set.usdt_saved_network = 'TRC20';
    }
  }
  if (hasBep) {
    const bep = clean(b.usdt_bep20_address);
    const problem = addressProblem(bep, 'BEP20');
    if (problem) errors.usdt_bep20_address = problem;
    else {
      set.usdt_bep20_address = bep;
      if (!set.usdt_saved_network) set.usdt_saved_network = 'BEP20';
    }
  }
  if (hasLegacy || (!hasTrc && !hasBep && !clearTrc && !clearBep)) {
    const address = clean(b.usdt_wallet_address);
    const requestedNet = clean(b.usdt_network || b.network).toUpperCase();
    const detectedNet = /^T/.test(address)
      ? 'TRC20'
      : (/^0x/i.test(address) ? (allowed.length === 1 && allowed[0] === 'ERC20' ? 'ERC20' : 'BEP20') : '');
    const targetNet = requestedNet || detectedNet || allowed[0];
    if (requestedNet && !['TRC20', 'BEP20', 'ERC20'].includes(requestedNet)) {
      errors.usdt_network = 'USDT network must be TRC20, BEP20, or ERC20.';
    } else {
      const problem = addressProblem(address, targetNet);
      if (problem) errors.usdt_wallet_address = problem;
      else {
        if (targetNet === 'TRC20') {
          set.usdt_trc20_address = address;
          set.usdt_wallet_address = address;
          set.usdt_network = 'TRC20';
          set.usdt_saved_network = 'TRC20';
        } else if (targetNet === 'BEP20') {
          set.usdt_bep20_address = address;
          set.usdt_saved_network = 'BEP20';
        } else {
          set.usdt_wallet_address = address;
          set.usdt_network = targetNet;
          set.usdt_saved_network = targetNet;
        }
      }
    }
  }
  return { errors, set };
}
const EMPTY = {
  bank: { account_holder_name: null, account_number: null, ifsc_code: null, bank_name: null, phone_number: null },
  upi: { upi_id: null, upi_holder_name: null },
  usdt: { usdt_wallet_address: '', usdt_trc20_address: '', usdt_bep20_address: '', usdt_saved_network: null },
};

/** The OTP check. Runs after validation, so a rejected form does not use up the code. */
async function checkOtp(user, otp, accessToken) {
  if (!config.PAYOUT_DETAILS_OTP) return { ok: true };
  const mobile = clean(user.mobile);
  if (!mobile) return fail(400, 'Add a mobile number to your profile first.');
  if (!clean(otp) && !clean(accessToken)) {
    return fail(403, 'Verify with the OTP sent to your registered mobile.', { otp_required: true, otp_purpose: OTP_PURPOSE });
  }
  // MSG91 widget access token when the app sends one, otherwise the local OTP (see msg91.service.verifyOtpOrMsg91).
  const result = await msg91Service.verifyOtpOrMsg91({ mobile, email: user.email, purpose: OTP_PURPOSE, otp, accessToken: clean(accessToken) });
  if (result.ok) return result;
  return fail(result.status, result.message, { otp_invalid: true, ...(result.attempts_remaining !== undefined ? { attempts_remaining: result.attempts_remaining } : {}) });
}

/**
 * Saves or removes any of bank / upi / usdt. A part left out is not touched; null removes it.
 * @param {object} user  user document (lean or hydrated)
 * @param {{ bank?:object|null, upi?:object|null, usdt?:object|null }} parts
 * @returns {Promise<{ ok:true, details:object } | { ok:false, status:number, message:string, errors?:object }>}
 */
async function save(user, parts, otp, accessToken) {
  const network = await settings.getWithdrawalNetwork();
  const current = (user.payment_details && typeof user.payment_details.toObject === 'function' ? user.payment_details.toObject() : user.payment_details) || {};
  const errors = {};
  const set = {};
  Object.keys(EMPTY).filter((name) => parts[name] !== undefined).forEach((name) => {
    if (parts[name] === null) { Object.assign(set, EMPTY[name]); return; }
    const result = name === 'bank' ? checkBank(parts.bank) : name === 'upi' ? checkUpi(parts.upi, current) : checkUsdt(parts.usdt, network);
    Object.assign(errors, result.errors);
    Object.assign(set, result.set);
  });
  if (Object.keys(errors).length) return fail(422, Object.values(errors)[0], { errors });
  if (!Object.keys(set).length) return fail(422, 'Enter your bank account, UPI ID or USDT address.', { errors: {} });

  // A UPI saved with the old shared name keeps that name when a bank account takes the field over.
  const upiKeepsName = set.account_number && !('upi_id' in set) && clean(current.upi_id) && !clean(current.upi_holder_name) && !clean(current.account_number);
  if (upiKeepsName) set.upi_holder_name = clean(current.account_holder_name) || null;

  const verified = await checkOtp(user, otp, accessToken);
  if (!verified.ok) return verified;
  await User.updateOne({ _id: user._id, payment_details: null }, { $set: { payment_details: {} } }); // dotted paths need an object
  await User.updateOne({ _id: user._id }, { $set: Object.fromEntries(Object.entries(set).map(([k, v]) => [`payment_details.${k}`, v])) });
  return { ok: true, details: publicDetails({ ...current, ...set }, network) };
}

/** The INR Bank + UPI form: when any INR field is provided, all 6 fields (holder, bank, account, IFSC, phone, UPI) are mandatory. */
function partsFromInrForm(body) {
  const b = body || {};
  const hasAnyInr = [
    b.upi_id, b.account_holder_name, b.bank_name, b.account_number, b.ifsc_code,
    b.phone_number, b.linked_phone, b.linked_phone_number,
  ].some((v) => clean(v) !== '');
  if (!hasAnyInr) return {};
  return {
    bank: b,
    upi: { upi_id: b.upi_id, name: b.account_holder_name },
  };
}

module.exports = {
  OTP_PURPOSE, save, partsFromInrForm, publicDetails, chooseInr, chooseUsdt, usdtDestinations, inrDestinations, usdtProblem, addressProblem, isTronAddress, maskAccount, maskDestination,
};
