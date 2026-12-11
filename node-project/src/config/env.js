const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

module.exports = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  PORT: parseInt(process.env.PORT, 10) || 8000,
  APP_URL: process.env.APP_URL || 'http://localhost:8000',
  MONGODB_URI: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/proborzs_prob',
  JWT_SECRET: process.env.JWT_SECRET || 'probtrade-secret-2026',
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '30d',
  CRON_SECRET: process.env.CRON_SECRET || 'probtrade-cron-secret-2026',

  // NEW IMPLEMENTATION (node-project only, not converted from PHP): OTP-only Login and Signup.
  // Static OTP while SMS_ENABLED is false; a random OTP sent by SMS otherwise (see src/services/otp.service.js).
  // OTP_LOCAL_DISABLED=true: no OTP is issued or accepted by this server (not even the static one); only MSG91 widget access tokens work.
  OTP_LOCAL_DISABLED: process.env.OTP_LOCAL_DISABLED === 'true',
  OTP_STATIC_CODE: /^\d{6}$/.test(process.env.OTP_STATIC_CODE || '') ? process.env.OTP_STATIC_CODE : '123456',

  // NEW IMPLEMENTATION — NODE.JS PROJECT: changing bank / UPI / USDT payout details needs an OTP. Set
  // PAYOUT_DETAILS_OTP=false only until the app version with the OTP step is live.
  PAYOUT_DETAILS_OTP: process.env.PAYOUT_DETAILS_OTP !== 'false',

  // SMS provider (apitxt.com). {otp} in otpTemplate is replaced with the code; the text
  // must match the DLT-approved template exactly or the message is rejected.
  SMS: {
    enabled: process.env.SMS_ENABLED === 'true',
    apiUrl: process.env.SMS_API_URL || 'https://apitxt.com/api/sendMsg',
    apiKey: process.env.SMS_API_KEY || '',
    senderId: process.env.SMS_SENDER_ID || '',
    route: process.env.SMS_ROUTE || '4',
    dltTemplateId: process.env.SMS_DLT_TEMPLATE_ID || '',
    peId: process.env.SMS_PE_ID || '',
    otpTemplate: process.env.SMS_OTP_TEMPLATE || '',
    timeoutMs: parseInt(process.env.SMS_TIMEOUT_MS, 10) || 10000,
  },
  
  // MySQL for data migration
  MYSQL: {
    host: process.env.MYSQL_HOST || 'localhost',
    port: parseInt(process.env.MYSQL_PORT, 10) || 3306,
    database: process.env.MYSQL_DATABASE || 'proborzs_prob',
    user: process.env.MYSQL_USER || 'root',
    password: process.env.MYSQL_PASSWORD || ''
  },
  
  // External APIs
  RAPIDAPI_KEY: process.env.RAPIDAPI_KEY || 'b04e026debmsh974ec3b3aeb35d1p154a4ejsnc2f7176fb9b5',
  CMC_API_KEY: process.env.CMC_API_KEY || '0c5023c51b4247d3a0a139ee53ce5265',
  
  // Payment Gateway
  LGPAY: {
    appId: process.env.LGPAY_APP_ID || 'YD4484',
    secretKey: process.env.LGPAY_SECRET_KEY || '2rQnx8NosOLyJAkCipz6ET2Ym70ME7',
    baseUrl: process.env.LGPAY_BASE_URL || 'https://www.lg-pay.com',
    // Where LG Pay sends payment confirmations (unchanged default; override per environment)
    notifyUrl: process.env.LGPAY_NOTIFY_URL || 'http://probtrade.com/api/v1/payment/lgpay-callback',
  },
  
  // NEW IMPLEMENTATION — NODE.JS PROJECT: Automated Notifications — Firebase Cloud Messaging (same project as the PHP FCMService)
  FCM: {
    serviceAccountPath: process.env.FCM_SERVICE_ACCOUNT_PATH || null,
    serviceAccountJson: process.env.FCM_SERVICE_ACCOUNT_JSON || null,
  },

  // NEW IMPLEMENTATION — NODE.JS PROJECT: Contest Automation (port of the PHP scheduled commands)
  CONTEST_AUTOMATION_ENABLED: process.env.CONTEST_AUTOMATION_ENABLED !== 'false',
  STOCK_PRICE_REQUEST_DELAY_MS: Number.isFinite(parseInt(process.env.STOCK_PRICE_REQUEST_DELAY_MS, 10)) ? parseInt(process.env.STOCK_PRICE_REQUEST_DELAY_MS, 10) : 500,

  // NEW IMPLEMENTATION — NODE.JS PROJECT: US stock prices via Twelve Data (twelvedata.com).
  // The key lives only in .env. Credits/minute must match the Twelve Data plan (Basic = 8).
  TWELVE_DATA_API_KEY: process.env.TWELVE_DATA_API_KEY || '',
  TWELVE_DATA_CREDITS_PER_MINUTE: parseInt(process.env.TWELVE_DATA_CREDITS_PER_MINUTE, 10) || 8,

  // NEW IMPLEMENTATION — NODE.JS PROJECT: USDT deposits via PayRam (self-hosted, https://docs.payram.com).
  // apiUrl = the PayRam "Site URL" (dashboard → Settings → Site URL), without /api/v1.
  PAYRAM: {
    apiUrl: (process.env.PAYRAM_API_URL || '').trim(),
    apiKey: (process.env.PAYRAM_API_KEY || '').trim(),
    network: (process.env.PAYRAM_NETWORK || '').trim().toUpperCase(), // optional, e.g. TRX; blank = user chooses
    minDepositUsdt: Number(process.env.PAYRAM_MIN_DEPOSIT_USDT) > 0 ? Number(process.env.PAYRAM_MIN_DEPOSIT_USDT) : 1,
    maxDepositUsdt: Number(process.env.PAYRAM_MAX_DEPOSIT_USDT) > 0 ? Number(process.env.PAYRAM_MAX_DEPOSIT_USDT) : 10000,
    timeoutSeconds: parseInt(process.env.PAYRAM_TIMEOUT_SECONDS, 10) || 20,
    // NEW IMPLEMENTATION — NODE.JS PROJECT: separate PayRam testnet connection (its own server, key,
    // network and webhook). PAYRAM_MODE picks the connection for NEW deposits; existing deposits
    // always stay on the connection they were created with.
    mode: String(process.env.PAYRAM_MODE || 'mainnet').trim().toLowerCase() === 'testnet' ? 'testnet' : 'mainnet',
    testnet: {
      apiUrl: (process.env.PAYRAM_TESTNET_API_URL || '').trim(),
      apiKey: (process.env.PAYRAM_TESTNET_API_KEY || '').trim(),
      network: (process.env.PAYRAM_TESTNET_NETWORK || '').trim().toUpperCase(),
    },
  },

  PRICE_CACHE_DURATION: parseInt(process.env.PRICE_CACHE_DURATION, 10) || 60,
  PRICE_FETCH_TIMEOUT: parseInt(process.env.PRICE_FETCH_TIMEOUT, 10) || 10,

  // NEW IMPLEMENTATION — NODE.JS PROJECT: MSG91 OTP Widget (Indian SMS, International SMS, and Email/Gmail OTP)
  MSG91: {
    authKey: (process.env.MSG91_AUTH_KEY || '').trim(),
    widgetId: (process.env.MSG91_WIDGET_ID || '').trim(),
    verifyUrl: (process.env.MSG91_WIDGET_VERIFY_URL || 'https://control.msg91.com/api/v5/widget/verifyAccessToken').trim(),
    timeoutMs: parseInt(process.env.MSG91_TIMEOUT_MS, 10) || 10000,
    // Server-side OTP sending through the MSG91 Send OTP API (used by /send-otp when the app does not use the widget).
    // Set MSG91_SEND_ENABLED=true and MSG91_OTP_TEMPLATE_ID (the DLT-approved OTP template made in the MSG91 panel).
    sendEnabled: process.env.MSG91_SEND_ENABLED === 'true',
    otpTemplateId: (process.env.MSG91_OTP_TEMPLATE_ID || '').trim(),
    // Email OTP for email verification (MSG91 Email API: verified sending domain + a template with an OTP variable).
    emailEnabled: process.env.MSG91_EMAIL_SEND_ENABLED === 'true',
    emailUrl: (process.env.MSG91_EMAIL_SEND_URL || 'https://control.msg91.com/api/v5/email/send').trim(),
    emailDomain: (process.env.MSG91_EMAIL_DOMAIN || '').trim(),
    emailFrom: (process.env.MSG91_EMAIL_FROM || '').trim(),
    emailFromName: (process.env.MSG91_EMAIL_FROM_NAME || 'ProbTrade').trim(),
    emailTemplateId: (process.env.MSG91_EMAIL_TEMPLATE_ID || '').trim(),
    emailOtpVariable: (process.env.MSG91_EMAIL_OTP_VARIABLE || 'otp').trim(),
    sendUrl: (process.env.MSG91_SEND_OTP_URL || 'https://control.msg91.com/api/v5/otp').trim(),
  },
};
