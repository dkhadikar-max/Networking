import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { isIP } from 'node:net';
import dns from 'dns';
import * as whyNow from './why-now.js';
import { calcTrust, hasStartedProfile, trustSteps } from './trust.js';
import { undashHtml } from './plain-copy.js';
import { cleanEachIsolated, runCleanupNonFatal } from './contact-sweep.js';
import { FLOW_TTL_S, authorizeUrl, createFlow, fetchIdentity, readFlow } from './linkedin-auth.js';
import { fetchGithubIdentity, githubAuthorizeUrl } from './github-auth.js';
import { isPersonalDomain, parseWorkEmail } from './work-email.js';
import { brevoClient, greetingName } from './email.js';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ── FIXED: Only catch MODULE_NOT_FOUND; re-throw real errors (syntax, etc.) ──
function optionalRequire(name, fallback) {
  try { return require(name); }
  catch (error) {
    if (error.code === 'MODULE_NOT_FOUND') {
      console.warn(`Optional dependency "${name}" is not installed; related features will be disabled.`);
      return fallback;
    }
    throw error;
  }
}

const dotenv = optionalRequire('dotenv', { config: () => {} });
dotenv.config();

const helmet    = require('helmet');
const expressRateLimit = require('express-rate-limit');
const express   = require('express');
const bcrypt    = require('bcryptjs');
const jwt       = require('jsonwebtoken');
const cors        = require('cors');
const cookieParser = require('cookie-parser');
const multerPkg = optionalRequire('multer', null);
const cloudinaryPkg = optionalRequire('cloudinary', { v2: { config: () => {}, uploader: { destroy: async () => {} } } });
const cloudinary = cloudinaryPkg.v2 || cloudinaryPkg;
const cloudinaryStoragePkg = optionalRequire('multer-storage-cloudinary', {});
const CloudinaryStorage = cloudinaryStoragePkg.CloudinaryStorage;
const expoPkg = optionalRequire('expo-server-sdk', { Expo: class { static isExpoPushToken() { return false; } chunkPushNotifications() { return []; } async sendPushNotificationsAsync() { return []; } } });
const { Expo } = expoPkg;
const resendPkg = optionalRequire('resend', null);
// Only create the Resend client if both the package is available AND an API key is set.
// Creating with an empty string produces a client that silently fails on every send.
// Brevo is used as soon as its key is set (Resend closed our account in October 2026); it answers in the same shape.
const ResendClient = process.env.BREVO_API_KEY
  ? brevoClient(process.env.BREVO_API_KEY)
  : (resendPkg && process.env.RESEND_API_KEY)
    ? new resendPkg.Resend(process.env.RESEND_API_KEY)
    : null;
// onboarding@resend.dev is Resend's sandbox sender: it only delivers to the Resend account's owner.
const EMAIL_FROM = process.env.EMAIL_FROM || process.env.RESEND_FROM
  || (process.env.BREVO_API_KEY ? 'Build Your Network <noreply@buildyournetwork.online>' : 'Build Your Network <onboarding@resend.dev>');
// Provider-wide health, observed from real sends. Every send path
// (OTP, magic link, notices, digests) goes through this one wrapper, so an
// account-level failure such as a suspended Resend account is noticed after
// the first failed send. Per-recipient suppressions don't count: they say
// nothing about whether the provider itself works.
let emailProviderDownSince = null;
if (ResendClient && ResendClient.emails && typeof ResendClient.emails.send === 'function') {
  const origSend = ResendClient.emails.send.bind(ResendClient.emails);
  ResendClient.emails.send = async (...args) => {
    countEmailSent(); // here, so that every real send is counted and a refused request isn't
    try {
      const result = await origSend(...args);
      if (result && result.error) {
        if (classifyResendError(result.error) === 'provider_error' && !emailProviderDownSince) emailProviderDownSince = new Date();
      } else {
        emailProviderDownSince = null;
      }
      return result;
    } catch (e) {
      if (!emailProviderDownSince) emailProviderDownSince = new Date();
      throw e;
    }
  };
}
const razorpayPkg = optionalRequire('razorpay', null);
const razorpay = (razorpayPkg && process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET)
  ? new razorpayPkg({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET })
  : null;
const webpushPkg = optionalRequire('web-push', null);
const webpush = (webpushPkg && process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY)
  ? (() => {
      webpushPkg.setVapidDetails(
        `mailto:${process.env.VAPID_EMAIL || 'support@buildyournetwork.online'}`,
        process.env.VAPID_PUBLIC_KEY,
        process.env.VAPID_PRIVATE_KEY
      );
      return webpushPkg;
    })()
  : null;
const { createClient } = require('@supabase/supabase-js');
const https = require('https');
const uuidv4 = () => crypto.randomUUID();

// Slack Incoming Webhooks — one URL per destination channel, plain fetch
// POST, no SDK/package needed (matches the fetch() already used elsewhere
// in this file). Each is independently optional: a missing URL just means
// that notification type silently no-ops, same as ResendClient/razorpay/
// webpush above when their env vars aren't set.
const SLACK_SIGNUP_WEBHOOK_URL   = process.env.SLACK_SIGNUP_WEBHOOK_URL   || null;
const SLACK_FEEDBACK_WEBHOOK_URL = process.env.SLACK_FEEDBACK_WEBHOOK_URL || null;

// Why Now (the seven-day match insight). On by default for every member; WHY_NOW_ENABLED=false switches it
// off. Needs migrations/029_why_now.sql.
const WHY_NOW_ENABLED = whyNow.switchedOn(process.env.WHY_NOW_ENABLED);
// Who gets it (why-now.js trialFrom): everyone, unless WHY_NOW_JOINED_SINCE is set to a date (YYYY-MM-DD).
// Then it is members who joined on or after it, plus anyone named in WHY_NOW_MEMBERS (account emails or ids,
// comma-separated). A date that can't be read lets nobody in by date.
const WHY_NOW_TRIAL = whyNow.trialFrom(process.env.WHY_NOW_JOINED_SINCE, process.env.WHY_NOW_MEMBERS);
if (WHY_NOW_ENABLED && WHY_NOW_TRIAL.badDate) console.error('[WhyNow] WHY_NOW_JOINED_SINCE is not a YYYY-MM-DD date: no member gets Why Now by join date');
const whyNowOnFor = u => WHY_NOW_ENABLED && whyNow.inTrial(WHY_NOW_TRIAL, u);

// Stops new orders and turns the pay button into "Notify me". Payments already made still go through:
// verify and the webhook ignore it.
const PAYMENTS_PAUSED = process.env.PAYMENTS_PAUSED === 'true';

// ── FIXED: multer fallback returns correct object shape with .single(), .array(), etc. ──
const multer = multerPkg || (() => {
  const handler = (req, res, next) => res.status(503).json({ error: 'File uploads are temporarily unavailable on this server.' });
  return {
    single: () => handler,
    array: () => handler,
    fields: () => handler,
    none: () => handler,
    diskStorage: () => ({}),
    memoryStorage: () => ({}),
  };
})();

// ── ENVIRONMENT VALIDATION ──
const requiredEnvVars = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'];
const missingEnvVars = requiredEnvVars.filter(v => !process.env[v]);
if (missingEnvVars.length > 0) {
  console.error('CRITICAL: Missing environment variables: ' + missingEnvVars.join(', '));
  console.error('Server will start but database operations will fail.');
}

// ── FIXED: JWT_SECRET and ADMIN_SECRET are required — no insecure fallbacks ──
const JWT_SECRET = process.env.JWT_SECRET;
const ADMIN_SECRET = process.env.ADMIN_SECRET;
if (!JWT_SECRET) {
  console.error('CRITICAL: JWT_SECRET environment variable is required for secure token signing.');
  process.exit(1);
}
if (!ADMIN_SECRET) {
  console.error('CRITICAL: ADMIN_SECRET environment variable is required for admin bootstrap security.');
  process.exit(1);
}

// ── SUPABASE CLIENT ──
// Node 20 lacks native WebSocket — pass the 'ws' package so createClient doesn't throw.
const ws = optionalRequire('ws', null);
let supabase;
try {
  supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    {
      auth: { persistSession: false },
      ...(ws ? { realtime: { transport: ws } } : {}),
    }
  );
  console.log('Supabase client initialized');
} catch (e) {
  console.error('Failed to initialize Supabase:', e.message);
  // Proxy that returns { data: null, error } for every query method chain so callers
  // receive a well-formed error instead of a TypeError from missing .eq/.maybeSingle etc.
  const stubResult = Promise.resolve({ data: null, count: null, error: e });
  const stubChain = () => {
    const handler = { get: (_, prop) => prop === 'then' || prop === 'catch' || prop === 'finally' ? stubResult[prop].bind(stubResult) : () => new Proxy(stubResult, handler) };
    return new Proxy(stubResult, handler);
  };
  supabase = { from: () => ({ select: stubChain, insert: stubChain, update: stubChain, upsert: stubChain, delete: stubChain }) };
}

// ── AI AGENT ORCHESTRATOR ── (non-blocking; routes return 503 until ready)
let agentOrchestrator = null;
let agentMemory       = null;
let workflowEngine    = null;
let agentScheduler    = null;

import('./agents/orchestrator.js')
  .then(async m => {
    agentOrchestrator = new m.AgentOrchestrator(supabase);
    console.log('AI agents ready ✓');
    // Chain workflow engine + scheduler — both depend on orchestrator being ready
    const [wm, sm] = await Promise.all([
      import('./agents/workflow-engine.js'),
      import('./agents/scheduler.js'),
    ]);
    workflowEngine = new wm.WorkflowEngine(supabase, agentOrchestrator);
    agentScheduler = new sm.AgentScheduler(supabase, agentOrchestrator);
    agentScheduler.start();
    console.log('Workflow engine + scheduler ready ✓');
  })
  .catch(e => console.warn('Agent system unavailable:', e.message));
import('./agents/memory.js')
  .then(m => { agentMemory = new m.AgentMemory(supabase); })
  .catch(e => console.warn('Agent memory unavailable:', e.message));

// ── CLOUDINARY CONFIG ──
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME || '',
  api_key:    process.env.CLOUDINARY_API_KEY    || '',
  api_secret: process.env.CLOUDINARY_API_SECRET || '',
});
const USE_CLOUDINARY = !!(process.env.CLOUDINARY_CLOUD_NAME && multerPkg && CloudinaryStorage);

// ── EXPO PUSH ──
const expo = new Expo();

// ── APP SETUP ──
const app  = express();
const PORT = process.env.PORT || 3000;

// Railway (and most cloud platforms) sit behind a reverse proxy that sets
// X-Forwarded-For. Without this, express-rate-limit throws ERR_ERL_UNEXPECTED_X_FORWARDED_FOR
// on every request and cannot identify clients correctly.
app.set('trust proxy', 1);

// FIXED: Comma-separated emails that are always admin regardless of DB state
const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || 'dkhadikar@gmail.com')
  .split(',').map(e => e.trim().toLowerCase()).filter(Boolean);

fs.mkdirSync(path.join(__dirname, 'public', 'uploads'), { recursive: true });

// ── SECURITY HEADERS ──
app.disable('x-powered-by');   // never reveal Express/Node version
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc:     ["'self'"],
      scriptSrc:      ["'self'",                        // all inline JS extracted to /public/js/*.js — no unsafe-inline needed
                       'https://checkout.razorpay.com', // Razorpay Standard Checkout script
                       'https://cdn.tailwindcss.com',   // Tailwind CDN used on upgrade page
                       'https://www.googletagmanager.com', // Google Analytics / GTM
                       'https://www.google-analytics.com'], // GA direct
      // scriptSrcAttr intentionally omitted -- falls back to scriptSrc (no
      // unsafe-inline), blocking onclick="..."-style attributes. None exist
      // in the codebase (verified 2026-07-31).
      styleSrc:       ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com',
                       'https://cdnjs.cloudflare.com'], // Font Awesome CSS on upgrade page
      fontSrc:        ["'self'", 'https://fonts.gstatic.com',
                       'https://cdnjs.cloudflare.com'], // Font Awesome webfonts on upgrade page
      imgSrc:         ["'self'", 'data:', 'https://res.cloudinary.com', 'https://*.cloudinary.com',
                       'https://cdn.razorpay.com',      // Razorpay logo/images inside checkout modal
                       'https://www.google-analytics.com'], // GA measurement pixel
      connectSrc:     ["'self'",
                       'https://api.razorpay.com',      // Razorpay order/payment API calls
                       'https://lumberjack.razorpay.com', // Razorpay internal logging
                       'https://www.google-analytics.com', // GA data beacons
                       'https://analytics.google.com',
                       'https://www.googletagmanager.com'],
      frameSrc:       ['https://api.razorpay.com',      // Razorpay checkout modal iframe
                       'https://checkout.razorpay.com'],
      frameAncestors: ["'none'"],                       // blocks clickjacking — unchanged
      objectSrc:      ["'none'"],
      baseUri:        ["'self'"],
    },
  },
}));

// Camera/mic/geolocation are unused on the pages this server sends. Edit Profile does
// use location; it is a Next.js page, allowed in frontend/next.config.ts.
// 'payment' is deliberately left unrestricted since the Razorpay checkout modal (see CSP above) needs it.
app.use((req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

// ── CORS ──
const ALLOWED_ORIGINS = [
  'https://buildyournetwork.online',
  'https://www.buildyournetwork.online',
  'https://app.buildyournetwork.online',
  'https://urnetwork.online',
  'https://www.urnetwork.online',
  // Expo / Metro dev origins
  'http://localhost:8081',
  'http://localhost:19000',
  'http://localhost:19006',
  'http://localhost:3000',
  // Read additional origins from CORS_ORIGINS env var (comma-separated)
  ...(process.env.CORS_ORIGINS ? process.env.CORS_ORIGINS.split(',').map(o => o.trim()).filter(Boolean) : []),
];
const corsOptions = {
  origin: (origin, cb) => {
    // Allow server-to-server (no origin) and listed origins
    if (!origin || ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
    cb(new Error('Not allowed by CORS'));
  },
  credentials: true,
  methods: ['GET','POST','PUT','DELETE','PATCH','OPTIONS'],
  allowedHeaders: ['Content-Type','Authorization','X-Requested-With'],
};
app.use(cors(corsOptions));
app.options('*', cors(corsOptions));
app.use(cookieParser());

// ── RATE LIMITERS ──
// Who a limit counts. req.ip is not the visitor here: it is the last machine in front of this server, so
// strangers shared one budget (seen live 2026-12-31). Everything the app and the website send arrives through
// Cloudflare, which writes the visitor's address in CF-Connecting-IP. Someone who calls Railway's own address
// can make that header up, so it only ever decides a limit: limits per account and the total e-mail budget do
// not depend on it. An IPv6 home gets a whole /64, so it counts as one visitor.
function networkKey(req) {
  const ip = [req.headers['cf-connecting-ip'], req.headers['x-real-ip']].find(x => typeof x === 'string' && isIP(x)) || req.ip || '';
  if (isIP(ip) !== 6 || /^::ffff:/i.test(ip)) return ip;
  const [head, tail = ''] = ip.split('::'), left = head ? head.split(':') : [], right = tail ? tail.split(':') : [];
  const full = ip.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return full.slice(0, 4).map(x => parseInt(x, 16).toString(16)).join(':') + '::/64';
}
// Signed-in members each have their own budget, wherever they are; everyone else counts by network.
function personKey(req) {
  try {
    const token = req.cookies?.byn_token || (req.headers.authorization || '').split(' ')[1];
    return `user:${jwt.verify(token, JWT_SECRET).id}`;
  } catch { return networkKey(req); }
}
const rateLimit = options => expressRateLimit({ keyGenerator: personKey, ...options });
const globalLimiter     = rateLimit({ windowMs: 60*1000, max: 120, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many requests, slow down' } });
const authLimiter       = rateLimit({ keyGenerator: networkKey, windowMs: 15*60*1000, max: 50, skipSuccessfulRequests: true, message: { error: 'Too many login attempts, please wait 15 minutes' } });
// Admin API. One visit to the admin page makes about a dozen calls, so the old budget of 60 per 15 minutes, counted
// per network, ran out after a handful of refreshes and the page showed "Failed: Too many requests" (reported
// 2027-01-01). A signed-in account now gets its own, larger budget; anyone without a valid session still gets a
// small one, so guessing at these routes stays slow. adminAuth still decides who is an admin on every call.
const ADMIN_SIGNED_IN_MAX = 600, ADMIN_ANON_MAX = 30;
const adminLimiter      = rateLimit({ keyGenerator: personKey, windowMs: 15*60*1000,
  max: req => (personKey(req).startsWith('user:') ? ADMIN_SIGNED_IN_MAX : ADMIN_ANON_MAX),
  standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many admin requests. Wait a few minutes and refresh' } });
const uploadLimiter     = rateLimit({ windowMs: 60*1000, max: 10, message: { error: 'Upload limit reached' } });
const eventsLimiter     = rateLimit({ windowMs: 60*1000, max: 60, message: { error: 'Too many events' } });
const linkPreviewLimiter = rateLimit({ windowMs: 60*1000, max: 15, message: { error: 'Link preview limit reached, slow down' } });
const verifyLimiter     = rateLimit({ windowMs: 15*60*1000, max: 5, message: { error: 'Too many verification attempts. Wait 15 minutes' },
  keyGenerator: (req) => {
    try {
      const token = req.cookies?.byn_token || (req.headers.authorization || '').split(' ')[1];
      const decoded = jwt.verify(token, JWT_SECRET);
      return `verify:${decoded.id}`;
    } catch { return networkKey(req); }
  }
});
const msgLimiter        = rateLimit({ windowMs: 60*1000, max: 30, message: { error: 'Message rate limit reached' } });
// BUG FIX 2: Bootstrap brute-force — strict limiter, independent of auth limiter
const bootstrapLimiter  = rateLimit({ keyGenerator: networkKey, windowMs: 60*60*1000, max: 10, message: { error: 'Too many bootstrap attempts' } });
// BUG FIX 4: OTP send — own strict limiter so it can't share quota with login
const otpSendLimiter    = rateLimit({ windowMs: 15*60*1000, max: 5, message: { error: 'Too many OTP requests. Wait 15 minutes' },
  keyGenerator: (req) => {
    try {
      const token = req.cookies?.byn_token || (req.headers.authorization || '').split(' ')[1];
      const decoded = jwt.verify(token, JWT_SECRET);
      return `otp-send:${decoded.id}`;
    } catch { return networkKey(req); }
  }
});
// BUG FIX 3: Works creation — prevent spam
const worksLimiter      = rateLimit({ windowMs: 60*1000, max: 5, message: { error: 'Works creation rate limit reached' } });
// BUG FIX 9: Public profile scraping — per-IP cap
const profileViewLimiter = rateLimit({ windowMs: 60*1000, max: 30, message: { error: 'Too many profile requests' } });
const forgotPasswordLimiter = rateLimit({ keyGenerator: networkKey, windowMs: 60*60*1000, max: 3, message: { error: 'Too many reset requests. Try again in an hour' } });
const resetPasswordLimiter  = rateLimit({ keyGenerator: networkKey, windowMs: 15*60*1000, max: 10, message: { error: 'Too many reset attempts. Wait 15 minutes' } });
// Strict limiter for DSA illegal-content reports — prevents mass auto-ban abuse
const dsaReportLimiter  = rateLimit({ keyGenerator: networkKey, windowMs: 60*60*1000, max: 5,  message: { error: 'Report limit reached. Try again in an hour' } });
// A7: the ordinary report channel had no rate limit at all (unlike the DSA one above) — a single
// account could fire unlimited reports against unlimited targets. Own separate quota, same shape, so
// a burst on one channel never eats the other's budget. Keyed by the authenticated user id (auth()
// already runs before this in POST /api/report's chain) rather than IP — a true per-user limit that
// rotating X-Forwarded-For cannot bypass.
const reportLimiter     = rateLimit({ windowMs: 60*60*1000, max: 5,  message: { error: 'Report limit reached. Try again in an hour' },
  keyGenerator: (req) => req.user?.id || networkKey(req) });
const feedbackLimiter   = rateLimit({ windowMs: 60*60*1000, max: 5,  message: { error: 'Feedback limit reached. Try again later' } });
const circlePostLimiter = rateLimit({ windowMs: 5*60*1000,  max: 10, message: { error: 'You’re posting very quickly. Wait a few minutes' } });
const circleGroupCreateLimiter = rateLimit({ windowMs: 60*60*1000, max: 5,  message: { error: 'Too many circles created. Try again in an hour' } });
const circleGroupActionLimiter = rateLimit({ windowMs: 60*1000,     max: 20, message: { error: 'Slow down' } });

// ── EMAIL-VERIFICATION ABUSE PROTECTION (2026-08-15 audit, revised 2026-08-25) ──
// Per-IP layer, additive to the per-account limiters below and to the
// precise DB-backed cooldown/hour/day caps in issueAndSendOtp(). Combined
// across BOTH /api/signup and /api/auth/send-otp (one shared counter per
// IP, not two separate loose ones) — per-account limits alone cap what any
// ONE account can do, not what many accounts distributed across the same
// network sum to; this is the first layer that actually bounds that.
// authLimiter (used elsewhere on /api/signup) has skipSuccessfulRequests:true
// — deliberately, for login, so a few wrong passwords before a correct one
// isn't punished — but that means it does NOT meaningfully cap signup abuse,
// since every successful signup (the actual quota-draining case) is skipped.
// otpIpLimiter below counts every request, success or not.
//
// Repeat offenders escalate instead of just getting a fresh budget every
// hour forever: each time an IP exceeds the limit, its next block gets
// longer (15min × violation count, capped at 24h) — same shape as the
// existing per-account LOGIN_LOCKOUT below, applied per-IP here. In-memory
// (resets on restart, single Railway instance, no shared store elsewhere in
// this file) — worst case a repeat offender gets one extra free window
// right after a deploy, not a security hole.
const otpIpViolations = new Map(); // ip -> { count, blockedUntil }
const OTP_IP_ESCALATION_STEP_MS = 15 * 60 * 1000;
const OTP_IP_ESCALATION_MAX_MS  = 24 * 60 * 60 * 1000;

function otpIpBlockGate(req, res, next) {
  const v = otpIpViolations.get(networkKey(req));
  if (v && v.blockedUntil > Date.now()) {
    const waitMin = Math.ceil((v.blockedUntil - Date.now()) / 60000);
    return res.status(429).json({ error: `Too many attempts from this network. Try again in ${waitMin} minute(s)`, code: 'IP_BLOCKED' });
  }
  next();
}

const otpIpLimiter = rateLimit({
  keyGenerator: networkKey, windowMs: 60 * 60 * 1000, max: 6,
  message: { error: 'Too many verification requests from this network. Please try again later' },
  handler: (req, res, _next, options) => {
    const v = otpIpViolations.get(networkKey(req)) || { count: 0, blockedUntil: 0 };
    v.count += 1;
    v.blockedUntil = Date.now() + Math.min(OTP_IP_ESCALATION_STEP_MS * v.count, OTP_IP_ESCALATION_MAX_MS);
    otpIpViolations.set(networkKey(req), v);
    res.status(429).json(options.message);
  },
});

// ── GLOBAL OTP EMAIL BUDGET (circuit breaker) ──
// Everything above — per-account cooldown/hour/day, per-IP throttle — bounds
// what any single account or network can do, but none of it sees AGGREGATE
// volume across many different accounts on many different networks. A
// sufficiently distributed sender (e.g. many accounts, each staying under
// its own 3/hour cap) can still exhaust Resend's own account-level quota.
// Every email counts, but only sign-in emails (links and codes, which anyone
// can ask for) stop at the budget. Brevo's free plan allows 300 a day, so
// these defaults always leave room for receipts and account notices.
const OTP_GLOBAL_HOUR_BUDGET = parseInt(process.env.OTP_GLOBAL_HOURLY_BUDGET || '40', 10);
const OTP_GLOBAL_DAY_BUDGET  = parseInt(process.env.OTP_GLOBAL_DAILY_BUDGET  || '200', 10);
let otpGlobalHourCount = 0, otpGlobalHourWindowStart = Date.now();
let otpGlobalDayCount  = 0, otpGlobalDayWindowStart  = Date.now();

function rollEmailWindows() {
  const now = Date.now();
  if (now - otpGlobalHourWindowStart >= 60 * 60 * 1000) { otpGlobalHourCount = 0; otpGlobalHourWindowStart = now; }
  if (now - otpGlobalDayWindowStart  >= 24 * 60 * 60 * 1000) { otpGlobalDayCount = 0; otpGlobalDayWindowStart = now; }
}
function countEmailSent() {
  rollEmailWindows();
  otpGlobalHourCount++; otpGlobalDayCount++;
}
// Only looks: a request that is then refused (cooldown, daily limit) must not use the budget up.
function emailBudgetLeft() {
  rollEmailWindows();
  return otpGlobalHourCount < OTP_GLOBAL_HOUR_BUDGET && otpGlobalDayCount < OTP_GLOBAL_DAY_BUDGET;
}

// ── PER-ACCOUNT LOGIN LOCKOUT ──
const LOGIN_LOCKOUT_THRESHOLD  = 10;              // consecutive wrong-password attempts
const LOGIN_LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes
// Pre-generated once at startup — bcrypt.compare against this on "user not found"
// so response time is indistinguishable from a real wrong-password attempt.
const DUMMY_BCRYPT_HASH = bcrypt.hashSync('__byn_timing_dummy__', 12);

app.use(globalLimiter);

// ── REQUEST LOGGER ──
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.path} ${res.statusCode} ${Date.now()-start}ms`);
  });
  next();
});

// SECURITY: capture raw body for Razorpay webhook HMAC before json() parses it
app.use(express.json({
  limit: '1mb',
  verify: (req, _res, buf) => { req.rawBody = buf; },
}));
// ── TRAILING SLASH → CANONICAL REDIRECT (prevents duplicate content indexing) ──
app.use((req, res, next) => {
  if (req.path !== '/' && req.path.endsWith('/')) {
    const qs = req.url.includes('?') ? '?' + req.url.split('?').slice(1).join('?') : '';
    return res.redirect(301, req.path.slice(0, -1) + qs);
  }
  next();
});

// ── SITEMAP + ROBOTS: registered BEFORE express.static so static files can never shadow them ──
app.get('/sitemap.xml', async (req, res) => {
  const BASE = process.env.BASE_URL || 'https://buildyournetwork.online';
  // Stable per-tier dates — prevents crawlers from seeing 709 pages as "changed today"
  // on every sitemap fetch, which wastes crawl budget.
  const D_CORE  = '2026-05-20'; // core brand + existing landing pages (Phase 1/2 rewrites)
  const D_NEW   = '2026-06-01'; // Phase 3 P2/P3/P4 new pages + international expansion
  const D_PROG  = '2026-05-18'; // programmatic city/intent/category pages (deployed Phase 1 AI OS)
  const D_UTIL  = '2026-05-01'; // utility/policy pages
  const citySlugs   = Object.keys(CITIES);
  const usSlugs     = Object.keys(US_CITIES);
  const euSlugs     = Object.keys(EU_CITIES);
  const allGlobal   = [...usSlugs, ...euSlugs];
  const cityUrls    = citySlugs.map(slug => ({ loc: BASE + '/networking-in-' + slug, priority: '0.8', freq: 'monthly', lastmod: D_PROG }));
  const globalCityUrls = allGlobal.map(slug => ({ loc: BASE + '/networking-in-' + slug, priority: '0.8', freq: 'monthly', lastmod: D_PROG }));
  const intentPatterns = ['founders-in-', 'startup-founders-', 'find-cofounders-', 'startup-networking-', 'professional-networking-'];
  const intentUrls = intentPatterns.flatMap(p => citySlugs.map(slug => ({ loc: BASE + '/' + p + slug, priority: '0.7', freq: 'monthly', lastmod: D_PROG })));
  const globalIntentUrls = intentPatterns.flatMap(p => allGlobal.map(slug => ({ loc: BASE + '/' + p + slug, priority: '0.7', freq: 'monthly', lastmod: D_PROG })));
  const categoryUrls = CATEGORY_SLUGS.flatMap(cat => citySlugs.map(slug => ({ loc: BASE + '/' + cat + '-' + slug, priority: '0.7', freq: 'monthly', lastmod: D_PROG })));
  const urls = [
    { loc: BASE + '/',                               priority: '1.0', freq: 'weekly',  lastmod: D_CORE },
    { loc: BASE + '/what-is-byn',                    priority: '1.0', freq: 'monthly', lastmod: D_CORE },
    { loc: BASE + '/intent-based-networking',        priority: '0.9', freq: 'monthly', lastmod: '2026-06-03' },
    { loc: BASE + '/networking-for-founders',        priority: '0.9', freq: 'weekly',  lastmod: D_CORE },
    { loc: BASE + '/linkedin-alternative',           priority: '0.9', freq: 'weekly',  lastmod: D_CORE },
    { loc: BASE + '/linkedin-vs-byn',                priority: '0.8', freq: 'weekly',  lastmod: D_CORE },
    { loc: BASE + '/meetup-alternative',             priority: '0.8', freq: 'weekly',  lastmod: D_CORE },
    { loc: BASE + '/best-networking-platform-for-founders', priority: '0.9', freq: 'weekly', lastmod: D_CORE },
    { loc: BASE + '/networking-for-entrepreneurs',   priority: '0.9', freq: 'weekly',  lastmod: D_CORE },
    { loc: BASE + '/networking-for-creators',        priority: '0.8', freq: 'weekly',  lastmod: D_CORE },
    { loc: BASE + '/networking-for-freelancers',     priority: '0.8', freq: 'weekly',  lastmod: D_CORE },
    { loc: BASE + '/startup-community-india',        priority: '0.9', freq: 'weekly',  lastmod: D_CORE },
    { loc: BASE + '/business-networking-app',        priority: '0.8', freq: 'weekly',  lastmod: D_CORE },
    { loc: BASE + '/networking-for-investors',       priority: '0.8', freq: 'weekly',  lastmod: D_CORE },
    { loc: BASE + '/find-cofounders',                priority: '0.9', freq: 'weekly',  lastmod: D_CORE },
    { loc: BASE + '/startup-founders-india',         priority: '0.8', freq: 'weekly',  lastmod: D_CORE },
    { loc: BASE + '/professional-networking',        priority: '0.9', freq: 'weekly',  lastmod: D_CORE },
    { loc: BASE + '/build-professional-network',     priority: '0.9', freq: 'weekly',  lastmod: D_CORE },
    { loc: BASE + '/startup-networking-us',          priority: '0.9', freq: 'weekly',  lastmod: D_CORE },
    { loc: BASE + '/startup-networking-europe',      priority: '0.9', freq: 'weekly',  lastmod: D_CORE },
    { loc: BASE + '/find-startup-mentor',            priority: '0.9', freq: 'weekly',  lastmod: D_NEW  },
    { loc: BASE + '/angel-investors-india',          priority: '0.9', freq: 'weekly',  lastmod: D_NEW  },
    { loc: BASE + '/startup-networking-events',      priority: '0.8', freq: 'weekly',  lastmod: D_NEW  },
    { loc: BASE + '/startup-networking-uk',          priority: '0.8', freq: 'monthly', lastmod: D_NEW  },
    { loc: BASE + '/startup-networking-dubai',       priority: '0.8', freq: 'monthly', lastmod: D_NEW  },
    { loc: BASE + '/startup-networking-turkey',      priority: '0.7', freq: 'monthly', lastmod: D_NEW  },
    { loc: BASE + '/startup-networking-kenya',       priority: '0.7', freq: 'monthly', lastmod: D_NEW  },
    { loc: BASE + '/startup-networking-south-africa',priority: '0.7', freq: 'monthly', lastmod: D_NEW  },
    { loc: BASE + '/startup-networking-australia',   priority: '0.8', freq: 'monthly', lastmod: D_NEW  },
    { loc: BASE + '/startup-networking-singapore',   priority: '0.8', freq: 'monthly', lastmod: D_NEW  },
    ...cityUrls,
    ...globalCityUrls,
    ...intentUrls,
    ...globalIntentUrls,
    ...categoryUrls,
    { loc: BASE + '/blog',                           priority: '0.8', freq: 'weekly',  lastmod: D_CORE },
    ...ARTICLES.map(a => ({ loc: BASE + '/blog/' + a.slug, priority: '0.7', freq: 'monthly', lastmod: a.date })),
    { loc: BASE + '/llms.txt',                       priority: '0.5', freq: 'monthly', lastmod: D_CORE },
    { loc: BASE + '/pricing',                        priority: '0.5', freq: 'monthly', lastmod: D_UTIL },
    { loc: BASE + '/terms',                          priority: '0.3', freq: 'monthly', lastmod: D_UTIL },
    { loc: BASE + '/refund-policy',                  priority: '0.3', freq: 'monthly', lastmod: D_UTIL },
    { loc: BASE + '/privacy',                        priority: '0.3', freq: 'monthly', lastmod: D_UTIL },
    { loc: BASE + '/delete-account',                 priority: '0.3', freq: 'monthly', lastmod: D_UTIL },
    { loc: BASE + '/support',                        priority: '0.4', freq: 'monthly', lastmod: D_UTIL },
  ];

  // Phase 3 — Circles public indexing. Continuously created, eligibility
  // changes over time (opt-out, a report, an edit, a Circle going private —
  // see migrations/018_circles_public_indexing.sql), so unlike everything
  // above this can't be a fixed list: it's queried fresh on every sitemap
  // request. A failure here must not take the rest of the sitemap down —
  // every static section above still matters even if this part comes up
  // empty for a request.
  let circleUrls = [];
  try {
    const entries = await getPublicCircleIndexEntries(1000);
    circleUrls = [
      { loc: BASE + '/c', priority: '0.6', freq: 'daily', lastmod: D_UTIL },
      ...entries.map(e => ({
        loc: BASE + '/c/' + e.id,
        priority: '0.5',
        freq: 'monthly',
        lastmod: new Date(e.indexed_at).toISOString().slice(0, 10),
      })),
    ];
  } catch (e) {
    console.error('[sitemap.xml] circle index fetch failed:', e.message);
  }
  urls.push(...circleUrls);

  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.map(u => '  <url>\n    <loc>' + u.loc + '</loc>\n    <lastmod>' + u.lastmod + '</lastmod>\n    <changefreq>' + u.freq + '</changefreq>\n    <priority>' + u.priority + '</priority>\n  </url>').join('\n') +
    '\n</urlset>';
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(xml);
});
app.get('/llms.txt', (req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(path.join(__dirname, 'public', 'llms.txt'));
});

app.get('/robots.txt', (req, res) => {
  const BASE = process.env.BASE_URL || 'https://buildyournetwork.online';
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  const txt = [
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/',
    'Disallow: /app',
    'Disallow: /admin',
    'Disallow: /upgrade',
    '',
    '# AI search crawlers — explicitly allowed for AEO',
    'User-agent: GPTBot',
    'Allow: /',
    '',
    'User-agent: OAI-SearchBot',
    'Allow: /',
    '',
    'User-agent: ChatGPT-User',
    'Allow: /',
    '',
    'User-agent: ClaudeBot',
    'Allow: /',
    '',
    'User-agent: Claude-User',
    'Allow: /',
    '',
    'User-agent: Claude-SearchBot',
    'Allow: /',
    '',
    'User-agent: anthropic-ai',
    'Allow: /',
    '',
    'User-agent: PerplexityBot',
    'Allow: /',
    '',
    'User-agent: Perplexity-User',
    'Allow: /',
    '',
    'User-agent: Google-Extended',
    'Allow: /',
    '',
    'User-agent: Applebot-Extended',
    'Allow: /',
    '',
    'User-agent: Meta-ExternalAgent',
    'Allow: /',
    '',
    'User-agent: CCBot',
    'Allow: /',
    '',
    'User-agent: Googlebot',
    'Crawl-delay: 1',
    '',
    'User-agent: Bingbot',
    'Crawl-delay: 1',
    '',
    'Sitemap: ' + BASE + '/sitemap.xml',
  ].join('\n');
  res.send(txt);
});

app.use('/uploads', express.static(path.join(__dirname, 'public/uploads')));
app.use('/js', express.static(path.join(__dirname, 'public/js')));

// ── PHASE 5 — Crawl budget: X-Robots-Tag on private routes ──────────────────
app.use(['/api', '/app', '/admin', '/upgrade'], (req, res, next) => {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  next();
});

// ── ADMIN PAGE: only ever sent to a signed-in admin ─────────────────────────
// The admin page used to be a static file in the website's public folder, so anyone could download it and it
// carried its own password form. Now it lives only here and the server checks the session cookie (the same one the
// website's own sign-in sets) before sending a single byte of it. No session: off to the normal sign-in page, which
// brings them back. Signed in but not an admin: an ordinary 404, so the page's existence isn't confirmed.
// Every /api/admin route still runs adminAuth on its own; this gate is on top of that, not instead of it.
const ADMIN_PAGE_CSP = [
  "default-src 'self'",
  // The page's script is inline (it builds its tables with onclick handlers). It is only ever sent to an admin and
  // talks to this origin only, so connect-src is 'self' and nothing can be posted anywhere else.
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://res.cloudinary.com https://*.cloudinary.com",
  "connect-src 'self'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'none'",
].join('; ');
async function adminPageGate(req, res, next) {
  const toLogin = () => res.redirect(302, '/login?next=' + encodeURIComponent('/admin'));
  const token = req.cookies?.byn_token;
  if (!token) return toLogin();
  let decoded;
  try { decoded = jwt.verify(token, JWT_SECRET); } catch { return toLogin(); }
  try {
    const { data: user, error } = await supabase.from('users')
      .select('id, role, banned, deleted_at, password_changed_at').eq('id', decoded.id).maybeSingle();
    if (error) return res.status(503).type('text').send('Service temporarily unavailable. Please retry');
    if (!user || user.deleted_at) return toLogin();
    if (user.password_changed_at && decoded.iat * 1000 < new Date(user.password_changed_at).getTime()) return toLogin();
    if (user.banned || user.role !== 'admin') return res.status(404).type('text').send('Not found');
    next();
  } catch (e) {
    console.error('adminPageGate error:', e.message);
    res.status(503).type('text').send('Service temporarily unavailable. Please retry');
  }
}
app.get(['/admin', '/admin.html'], adminLimiter, adminPageGate, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', ADMIN_PAGE_CSP);
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// ── PHASE 6 — SEO Measurement: in-memory page view + signup attribution ──────
const seoPageViews = new Map(); // page slug → view count (resets on deploy)
const seoSignups   = new Map(); // page slug → signup count (resets on deploy)

// Cache-Control helper for SEO landing pages (1-hour public cache)
const sendSeoPage = (res, file) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.setHeader('Vary', 'Accept-Encoding');
  const slug = file.replace('.html', '');
  seoPageViews.set(slug, (seoPageViews.get(slug) || 0) + 1);
  res.sendFile(path.join(__dirname, 'public', file));
};


// AEO + search-intent landing pages
app.get('/networking-for-founders',               (req, res) => sendSeoPage(res, 'networking-for-founders.html'));
app.get('/linkedin-alternative',                  (req, res) => sendSeoPage(res, 'linkedin-alternative.html'));
app.get('/linkedin-vs-byn',                       (req, res) => sendSeoPage(res, 'linkedin-vs-byn.html'));
app.get('/meetup-alternative',                    (req, res) => sendSeoPage(res, 'meetup-alternative.html'));
app.get('/best-networking-platform-for-founders', (req, res) => sendSeoPage(res, 'best-networking-platform-for-founders.html'));
app.get('/networking-for-entrepreneurs', (req, res) => sendSeoPage(res, 'networking-for-entrepreneurs.html'));
app.get('/networking-for-creators',      (req, res) => sendSeoPage(res, 'networking-for-creators.html'));
app.get('/networking-for-freelancers',   (req, res) => sendSeoPage(res, 'networking-for-freelancers.html'));
app.get('/startup-community-india',      (req, res) => sendSeoPage(res, 'startup-community-india.html'));
app.get('/business-networking-app',      (req, res) => sendSeoPage(res, 'business-networking-app.html'));
app.get('/networking-for-investors',     (req, res) => sendSeoPage(res, 'networking-for-investors.html'));
app.get('/find-cofounders',              (req, res) => sendSeoPage(res, 'find-cofounders.html'));
app.get('/startup-founders-india',       (req, res) => sendSeoPage(res, 'startup-founders-india.html'));
app.get('/what-is-byn',                  (req, res) => sendSeoPage(res, 'what-is-byn.html'));
app.get('/intent-based-networking',      (req, res) => sendSeoPage(res, 'intent-based-networking.html'));
app.get('/professional-networking',      (req, res) => sendSeoPage(res, 'professional-networking.html'));
app.get('/build-professional-network',   (req, res) => sendSeoPage(res, 'build-professional-network.html'));
app.get('/startup-networking-us',        (req, res) => sendSeoPage(res, 'startup-networking-us.html'));
app.get('/startup-networking-europe',    (req, res) => sendSeoPage(res, 'startup-networking-europe.html'));
app.get('/find-startup-mentor',              (req, res) => sendSeoPage(res, 'find-startup-mentor.html'));
app.get('/angel-investors-india',            (req, res) => sendSeoPage(res, 'angel-investors-india.html'));
app.get('/startup-networking-events',        (req, res) => sendSeoPage(res, 'startup-networking-events.html'));
app.get('/startup-networking-uk',            (req, res) => sendSeoPage(res, 'startup-networking-uk.html'));
app.get('/startup-networking-dubai',         (req, res) => sendSeoPage(res, 'startup-networking-dubai.html'));
app.get('/startup-networking-turkey',        (req, res) => sendSeoPage(res, 'startup-networking-turkey.html'));
app.get('/startup-networking-kenya',         (req, res) => sendSeoPage(res, 'startup-networking-kenya.html'));
app.get('/startup-networking-south-africa',  (req, res) => sendSeoPage(res, 'startup-networking-south-africa.html'));
app.get('/startup-networking-australia',     (req, res) => sendSeoPage(res, 'startup-networking-australia.html'));
app.get('/startup-networking-singapore',     (req, res) => sendSeoPage(res, 'startup-networking-singapore.html'));

// ── PHASE 4 — Programmatic SEO: City landing pages ──────────────────────────

const CITIES = {
  hyderabad:  { name: 'Hyderabad',    state: 'Telangana',       ecosystem: 'biotech, pharma, IT services, and deep tech',          hubs: 'T-Hub, NASSCOM Hyderabad, and IIT Hyderabad',                          excerpt: "Hyderabad is home to T-Hub, one of Asia's largest startup incubators, and a rapidly growing ecosystem of tech, biotech, and deep-tech startups. The city's top engineering colleges and lower cost of living make it a prime location for early-stage founders." },
  bengaluru:  { name: 'Bengaluru',    state: 'Karnataka',       ecosystem: 'SaaS, AI/ML, fintech, consumer internet, and deep tech', hubs: 'NASSCOM CoE, IISc, IIMB NSRCEL, and a dense VC ecosystem',             excerpt: "Bengaluru is India's Silicon Valley with the highest density of tech startups, angel investors, and VC firms in the country. Its deep talent pool of engineers and product managers makes it the preferred city for technical co-founder search." },
  mumbai:     { name: 'Mumbai',       state: 'Maharashtra',     ecosystem: 'fintech, D2C, media, edtech, and healthcare',           hubs: 'IIT Bombay STP, WeWork Labs, and a large angel investor network',       excerpt: "Mumbai is India's financial capital and home to a thriving fintech and D2C startup ecosystem. The city's access to capital, media networks, and a large consumer market makes it ideal for founders building B2C products." },
  delhi:      { name: 'Delhi / NCR',  state: 'Delhi',           ecosystem: 'edtech, logistics, enterprise SaaS, and e-commerce',   hubs: 'IIT Delhi, NASSCOM 10000 Startups, and Delhi Startup Hub',             excerpt: "Delhi NCR is India's second-largest startup hub — anchored by Gurugram and Noida. The region's access to enterprise clients and government contracts drives its strength in edtech, logistics, and enterprise software." },
  pune:       { name: 'Pune',         state: 'Maharashtra',     ecosystem: 'manufacturing tech, SaaS, automotive, and edtech',     hubs: 'Venture Center, College of Engineering Pune, and Persistent Systems', excerpt: "Pune combines a large student population from top engineering colleges with proximity to Mumbai's capital markets. Strong in manufacturing tech, SaaS, and automotive — increasingly popular with founders seeking lower costs than Bengaluru." },
  chennai:    { name: 'Chennai',      state: 'Tamil Nadu',      ecosystem: 'hardware, deep tech, automotive, and health tech',     hubs: 'IIT Madras Research Park, NASSCOM Chennai, and SIPCOT IT Park',        excerpt: "Chennai has one of India's strongest deep-tech and hardware startup ecosystems, anchored by IIT Madras Research Park. The go-to city for hardware, IoT, automotive tech, and a growing base of SaaS and health-tech founders." },
  kolkata:    { name: 'Kolkata',      state: 'West Bengal',     ecosystem: 'fintech, agritech, social impact, and e-commerce',    hubs: 'IIT Kharagpur, Bengal Startup, and Calcutta Innovation Hub',           excerpt: "Kolkata is an emerging startup hub with strength in fintech, agritech, and social impact ventures. Its lower cost base and proximity to ASEAN markets attract founders building for the next billion users." },
  ahmedabad:  { name: 'Ahmedabad',    state: 'Gujarat',         ecosystem: 'fintech, MSME tech, manufacturing, and agritech',     hubs: 'GUSEC, IIM Ahmedabad CIIE, and GIFT City',                            excerpt: "Ahmedabad is the entrepreneurial capital of Gujarat — a state with the highest density of small-business owners in India. GUSEC and CIIE drive a strong fintech and MSME-tech startup ecosystem." },
  jaipur:     { name: 'Jaipur',       state: 'Rajasthan',       ecosystem: 'travel tech, fashion tech, handicraft e-commerce, and edtech', hubs: 'iStart Rajasthan, IIT Jodhpur, and Jaipur Startup Ecosystem',    excerpt: "Jaipur is India's fastest-growing Tier 2 startup hub with strength in travel tech, fashion tech, and e-commerce for India's craft economy. The iStart Rajasthan program has catalysed hundreds of startups across the state." },
  kochi:      { name: 'Kochi',        state: 'Kerala',          ecosystem: 'tourism tech, sustainability, fintech, and health tech', hubs: 'Kerala Startup Mission (KSUM), Startup Village, and Infopark',       excerpt: "Kochi leads Kerala's startup ecosystem driven by Kerala Startup Mission, one of India's most active state-run startup programs. Strong in sustainability, tourism tech, and fintech with a growing base of climate-tech and health-tech founders." },
  gurgaon:    { name: 'Gurgaon',      state: 'Haryana',         ecosystem: 'fintech, edtech, enterprise SaaS, HR tech, and mobility',hubs: 'Awfis, WeWork Gurgaon, and the Cyber City startup corridor',          excerpt: "Gurgaon (Gurugram) is the corporate and startup spine of Delhi NCR. Home to the India offices of hundreds of global tech companies and a dense network of angel investors, it is the go-to city for B2B SaaS, HR tech, and enterprise founders seeking enterprise sales access." },
  noida:          { name: 'Noida',             state: 'Uttar Pradesh',   ecosystem: 'IT services, gaming, edtech, e-commerce, and media tech',               hubs: 'STPI Noida, Amity University, and the Sector 62 tech corridor',                    excerpt: "Noida is the technology backbone of Delhi NCR, anchored by a dense IT services cluster and a fast-growing startup scene in gaming, edtech, and media tech. Lower real estate costs and proximity to Delhi make it attractive for early-stage and bootstrapped founders." },
  lucknow:        { name: 'Lucknow',           state: 'Uttar Pradesh',   ecosystem: 'edtech, agritech, fintech, and government-tech',                          hubs: 'Startup Incubation Centre LNMIIT, IIM Lucknow, and Lucknow Startup Hub',           excerpt: "Lucknow is Uttar Pradesh's rising startup hub, with a fast-growing community of edtech, agritech, and fintech founders. The state government's startup policy and access to Tier 3 markets make it strategic for founders building for Bharat." },
  chandigarh:     { name: 'Chandigarh',        state: 'Punjab',          ecosystem: 'IT services, health tech, agritech, and clean energy',                   hubs: 'PEC University Startup Hub, IT Park Chandigarh, and STPI Chandigarh',              excerpt: "Chandigarh anchors the Punjab-Haryana startup corridor with a strong IT services base and growing clusters in health tech and agritech. Its planned city infrastructure and high quality of life make it popular with founders building remote-friendly startups." },
  bhopal:         { name: 'Bhopal',            state: 'Madhya Pradesh',  ecosystem: 'agritech, manufacturing tech, smart city solutions, and edtech',         hubs: 'MANIT Bhopal Tech Hub, MP Startup Policy Centre, and IIT Indore satellite',        excerpt: "Bhopal is Madhya Pradesh's startup gateway, with government backing through the MP Startup Policy and a growing agritech ecosystem serving India's largest wheat-producing state. The city's low cost of operations makes it attractive for hardware and deep-tech founders." },
  indore:         { name: 'Indore',            state: 'Madhya Pradesh',  ecosystem: 'manufacturing tech, fintech, MSME digitisation, and agritech',           hubs: 'IIT Indore, Indore Smart City Lab, and NASSCOM Indore Chapter',                    excerpt: "Indore is emerging as central India's startup capital — consistently ranked India's cleanest city and home to a thriving MSME ecosystem ripe for digitisation. Founders building for small-business India and supply-chain tech find strong product-market fit here." },
  nagpur:         { name: 'Nagpur',            state: 'Maharashtra',     ecosystem: 'agritech, logistics, clean energy, and orange economy',                  hubs: 'VNIT Nagpur Incubation Centre, MIHAN Special Economic Zone, and Nagpur Startup Hub', excerpt: "Nagpur sits at India's geographic center and is a critical logistics node. The city is building a strong agritech ecosystem leveraging Maharashtra's orange and cotton belts, while MIHAN SEZ attracts aerospace and logistics tech startups." },
  coimbatore:     { name: 'Coimbatore',        state: 'Tamil Nadu',      ecosystem: 'manufacturing tech, textiles, engineering, and IoT',                     hubs: 'PSG-STEP, CODISSIA, and Amrita School of Business',                                excerpt: "Coimbatore is Tamil Nadu's industrial powerhouse — home to thousands of engineering MSMEs and a fast-growing startup ecosystem in manufacturing tech, IoT, and textiles. The city's strong engineering talent base and manufacturing roots create a unique environment for hardware and deep-tech founders." },
  visakhapatnam:  { name: 'Visakhapatnam',     state: 'Andhra Pradesh',  ecosystem: 'pharma, IT services, blue economy, and logistics',                       hubs: 'Andhra University Tech Park, Vizag Fintech Valley, and GITAM Incubation',          excerpt: "Visakhapatnam (Vizag) is Andhra Pradesh's technology gateway, anchored by Fintech Valley and a large pharma cluster. The city's deep-water port, naval presence, and growing IT sector create opportunities for blue economy, logistics, and pharma-tech founders." },
  patna:          { name: 'Patna',             state: 'Bihar',           ecosystem: 'edtech, agritech, fintech, and rural tech',                              hubs: 'Startup Bihar, IIT Patna Incubation Centre, and Bihar Innovation Lab',             excerpt: "Patna is Bihar's startup launchpad, with a rapidly growing community building for India's next 300 million internet users. Edtech, agritech, and fintech startups targeting Tier 3 and rural markets find strong product-market fit here, with the state government providing active support." },
  surat:          { name: 'Surat',             state: 'Gujarat',         ecosystem: 'diamond tech, textile fintech, MSME digitisation, and logistics',        hubs: 'SVNIT Surat Incubation, Southern Gujarat Chamber of Commerce, and Surat Diamond Bourse', excerpt: "Surat is India's diamond and textile trading capital, generating $30B+ in annual trade. The city's massive MSME base and the new Surat Diamond Bourse are driving demand for fintech, trade tech, and supply-chain digitisation startups." },
  vadodara:       { name: 'Vadodara',          state: 'Gujarat',         ecosystem: 'chemicals, manufacturing tech, industrial IoT, and engineering',         hubs: 'M S University of Baroda Incubation, GIDC Vadodara, and Baroda Startup Hub',       excerpt: "Vadodara is Gujarat's industrial heart — home to India's largest petrochemicals cluster and a strong manufacturing base. The city's engineering talent and established industry make it ideal for founders in industrial IoT, chemicals tech, and B2B manufacturing solutions." },
  nashik:         { name: 'Nashik',            state: 'Maharashtra',     ecosystem: 'agritech, wine and food tech, manufacturing, and engineering',            hubs: 'Nashik Engineering Cluster, Malegaon Startup Centre, and YCMOU Incubation',        excerpt: "Nashik is Maharashtra's agritech frontier — one of India's largest grape and onion producing regions with a growing wine industry. Founders building farm-to-market platforms, agri-fintech, and food-tech products find a natural testing ground here." },
  guwahati:       { name: 'Guwahati',          state: 'Assam',           ecosystem: 'agritech, bamboo tech, tourism tech, and fintech',                       hubs: 'IIT Guwahati TIC, ASTEC Assam, and North East Venture Fund',                      excerpt: "Guwahati is Northeast India's startup hub — strategically located at the gateway to eight states and Southeast Asia. Founders building in agritech (tea, bamboo, silk), tourism tech, and solutions for Northeast India's underserved markets are establishing a first-mover advantage." },
  bhubaneswar:    { name: 'Bhubaneswar',       state: 'Odisha',          ecosystem: 'IT services, mining tech, edtech, and tourism tech',                     hubs: 'iHub Odisha, KIIT TBI, and Startup Odisha',                                        excerpt: "Bhubaneswar is Odisha's rapidly expanding IT hub, home to a large IT services cluster and a government-backed startup ecosystem through Startup Odisha. The city's mining economy, tourism assets, and large student population drive demand for deep-tech and edtech startups." },
  thiruvananthapuram: { name: 'Thiruvananthapuram', state: 'Kerala',    ecosystem: 'space tech, IT services, health tech, and clean energy',                  hubs: 'Kerala Startup Mission, Technopark, and Indian Space Science and Technology Institute', excerpt: "Thiruvananthapuram (Trivandrum) is home to ISRO and Technopark — creating a unique ecosystem of space tech, IT services, and high-science startups. The Kerala Startup Mission provides strong government support, making it one of India's most startup-friendly cities." },
  mysuru:         { name: 'Mysuru',            state: 'Karnataka',       ecosystem: 'IT services, tourism tech, heritage tech, and health tech',               hubs: 'KITS Mysuru, University of Mysore Incubation, and Mysuru Startup Hub',             excerpt: "Mysuru combines a large IT services workforce with a growing startup ecosystem in tourism tech and cultural heritage digitisation. The city's lower costs than Bengaluru and its UNESCO-recognized heritage make it ideal for founders building at the intersection of tech and India's tourism economy." },
  ranchi:         { name: 'Ranchi',            state: 'Jharkhand',       ecosystem: 'mining tech, agritech, tribal economy tech, and edtech',                 hubs: 'IIT ISM Dhanbad, Startup Jharkhand, and XLRI Jamshedpur',                         excerpt: "Ranchi is Jharkhand's startup capital, with an emerging ecosystem building technology for the mining industry, tribal economy, and a large unbanked population. The state's mineral wealth and underserved Tier 3 markets create strong opportunities for impact-tech and fintech founders." },
  kanpur:         { name: 'Kanpur',            state: 'Uttar Pradesh',   ecosystem: 'leather tech, manufacturing, chemical engineering, and MSME digitisation', hubs: 'IIT Kanpur Startup Incubation, HBTU, and UP Startup Hub',                          excerpt: "Kanpur is one of India's oldest industrial cities — home to a massive leather and textile industry now embracing technology. IIT Kanpur's strong research output and the city's MSME base create opportunities for founders in leather tech, manufacturing 4.0, and B2B supply-chain software." },
  amritsar:       { name: 'Amritsar',          state: 'Punjab',          ecosystem: 'tourism tech, agritech, food tech, and cross-border trade',               hubs: 'Guru Nanak Dev University Incubation, Amritsar Smart City Hub, and Punjab Agri Export',  excerpt: "Amritsar is Punjab's spiritual and cultural capital — home to the Golden Temple and a massive domestic and international tourism economy. Founders building in tourism tech, halal food-tech, agri-exports, and border trade technology find a unique market here." },
  ludhiana:       { name: 'Ludhiana',          state: 'Punjab',          ecosystem: 'textile tech, bicycle manufacturing, MSME digitisation, and agritech',   hubs: 'Punjab Agricultural University, FICCI Ludhiana, and Ludhiana Smart City Hub',     excerpt: "Ludhiana is India's largest industrial city in Punjab — producing 95% of India's bicycles and a dominant share of its hosiery. The city's massive MSME base in textiles, engineering goods, and manufacturing is being digitised by a new generation of B2B founders." },
  jodhpur:        { name: 'Jodhpur',           state: 'Rajasthan',       ecosystem: 'handicraft e-commerce, solar energy, tourism tech, and MSME tech',       hubs: 'IIT Jodhpur Incubation, Rajasthan iStart Jodhpur, and MSME Service Institute',    excerpt: "Jodhpur is Rajasthan's Blue City and a hub for handicraft e-commerce, solar energy, and tourism tech. IIT Jodhpur's research output in clean energy and materials science is building a deep-tech cluster, while the city's artisan economy is being digitised by a new wave of e-commerce founders." },
  dehradun:       { name: 'Dehradun',          state: 'Uttarakhand',     ecosystem: 'edtech, tourism tech, sustainability, and defence tech',                  hubs: 'IIT Roorkee (nearby), Doon School Ecosystem, and Uttarakhand Startup Policy Hub',  excerpt: "Dehradun is emerging as a startup hub in the Himalayan foothills, with strength in edtech (driven by premier boarding schools), eco-tourism tech, and defence tech near the Dehradun cantonment. The city attracts founders seeking lower costs and high quality of life." },
  rajkot:         { name: 'Rajkot',            state: 'Gujarat',         ecosystem: 'precision engineering, auto components, MSME tech, and clean energy',     hubs: 'Rajkot Startup Hub, IIIT Vadodara (nearby), and GCCI Rajkot Chapter',             excerpt: "Rajkot is Gujarat's precision engineering capital — producing auto components, machine tools, and castings for global markets. The city's engineering MSME base is creating strong demand for Industry 4.0, quality management, and export-tech startups." },
  udaipur:        { name: 'Udaipur',           state: 'Rajasthan',       ecosystem: 'tourism tech, marble and mining, zinc industry, and handicraft',          hubs: 'Maharana Pratap University Incubation, iStart Udaipur, and Zinc City Startup Hub',  excerpt: "Udaipur — the City of Lakes — sits at the intersection of Rajasthan's zinc mining industry (Hindustan Zinc headquarters) and a thriving luxury tourism economy. Founders building in tourism tech, mining digitisation, and handicraft e-commerce find natural product-market fit here." },
  kota:           { name: 'Kota',              state: 'Rajasthan',       ecosystem: 'edtech, coaching tech, fintech for students, and e-learning',             hubs: 'IIT Bombay Extension Centre, Allen Career Institute, and iStart Kota',             excerpt: "Kota is India's coaching capital — educating over 200,000 students annually for JEE and NEET. This creates a massive edtech and student-fintech opportunity. Founders building edtech platforms, mental health tools for students, and coaching-tech solutions have a natural testing ground here." },
  madurai:        { name: 'Madurai',           state: 'Tamil Nadu',      ecosystem: 'textile tech, agritech, tourism tech, and manufacturing',                 hubs: 'NIT Tiruchirappalli (nearby), Madurai Kamaraj University Incubation, and TIDCO',   excerpt: "Madurai is Tamil Nadu's cultural capital and a significant manufacturing and agricultural hub. The city's textile industry, jasmine economy, and proximity to agriculture create strong opportunities for founders building in agri-fintech, textile tech, and religious tourism technology." },
  vijayawada:     { name: 'Vijayawada',        state: 'Andhra Pradesh',  ecosystem: 'logistics, agritech, fintech, and MSME tech',                            hubs: 'Andhra Pradesh Innovation Society, SRM University AP, and APSSDC Innovation',     excerpt: "Vijayawada is Andhra Pradesh's commercial capital, positioned at the heart of the state's agricultural and logistics corridor. The city's APSSDC innovation ecosystem and access to AP's massive agricultural output create strong opportunities for agri-fintech, cold chain, and logistics tech founders." },
  mangaluru:      { name: 'Mangaluru',         state: 'Karnataka',       ecosystem: 'banking tech, cashew and seafood export, IT services, and port logistics', hubs: 'NITK Surathkal, Manipal Academy of Higher Education, and Mangaluru Startup Hub',  excerpt: "Mangaluru is the banking tech capital of coastal Karnataka — home to headquarters of major cooperative banks and the financial services sector. The city's strong engineering colleges (NITK, Manipal), seafood and cashew export economy, and port infrastructure create unique opportunities for founders in fintech and trade tech." },
  agra:           { name: 'Agra',              state: 'Uttar Pradesh',   ecosystem: 'tourism tech, leather goods, handicraft e-commerce, and cultural heritage', hubs: 'Agra Smart City Hub, FICCI UP Agra Chapter, and Dr. Bhimrao Ambedkar University', excerpt: "Agra is India's most visited city — home to the Taj Mahal and a massive handicraft and leather economy. Founders building in tourism tech, handicraft e-commerce, and heritage preservation technology find a natural laboratory here, serving 7+ million annual visitors." },
  varanasi:       { name: 'Varanasi',          state: 'Uttar Pradesh',   ecosystem: 'religious tourism tech, handicraft e-commerce, edtech, and silk industry', hubs: 'IIT BHU, Banaras Hindu University Incubation, and UP Startup Hub Varanasi',       excerpt: "Varanasi is one of the world's oldest living cities — attracting 8+ million pilgrims annually and home to a rich silk weaving tradition. IIT BHU's strong research output and the city's unique position at the intersection of spirituality, culture, and commerce create distinct startup opportunities." },
  raipur:         { name: 'Raipur',            state: 'Chhattisgarh',    ecosystem: 'mining tech, agritech, steel industry tech, and tribal economy',          hubs: 'IIT Bhilai, NIT Raipur Incubation, and Chhattisgarh Startup Mission',            excerpt: "Raipur is the steel capital of India's heartland — anchored by a massive steel and mining industry alongside one of India's most tribal-community-rich states. Founders building in industrial IoT, mining tech, tribal economy digitisation, and agritech serving Chhattisgarh's rice bowl find strong local demand." },
  trichy:         { name: 'Tiruchirappalli',   state: 'Tamil Nadu',      ecosystem: 'aerospace and defence, manufacturing, engineering, and religious tourism', hubs: 'NIT Tiruchirappalli, Anna University Regional Campus, and BHEL Trichy Incubation', excerpt: "Tiruchirappalli (Trichy) is Tamil Nadu's aerospace and manufacturing hub — home to BHEL's largest plant and NIT Trichy, one of India's top engineering colleges. The city's aerospace ecosystem, strong engineering talent, and role as a major religious tourism destination (Srirangam) create opportunities across deep-tech and tourism sectors." }
};

// Top 10 Indian cities — always indexed. All other Indian city pages get noindex to preserve crawl budget.
const TOP_CITIES = new Set(['bengaluru','mumbai','delhi','hyderabad','pune','chennai','gurgaon','noida','kochi','jaipur']);

// ── US CITIES ────────────────────────────────────────────────────────────────
const US_CITIES = {
  sanfrancisco: { name: 'San Francisco', region: 'California', ecosystem: 'AI/ML, SaaS, fintech, consumer apps, and deep tech', hubs: 'Y Combinator, Andreessen Horowitz, First Round Capital, and the Caltrain corridor', excerpt: "San Francisco is the world's premier startup ecosystem — home to Y Combinator, the highest density of venture capital on Earth, and a talent pool of engineers, designers, and product leaders who have built products used by billions. It's the benchmark city for AI/ML, SaaS, and consumer technology.", geoRegion: 'US-CA', locale: 'en_US', currency: 'USD', countryName: 'United States', hubPage: 'startup-networking-us', hubLabel: 'Startup Networking US' },
  newyork:      { name: 'New York City', region: 'New York', ecosystem: 'fintech, media tech, real estate tech, adtech, and enterprise SaaS', hubs: 'Insight Partners, Bessemer Venture Partners, NYC SeedStart, and Cornell Tech', excerpt: "New York City is the largest startup ecosystem on the US East Coast and the world's fintech capital. Its proximity to Wall Street, major media companies, and an unmatched talent pool across finance, design, and marketing make it the top city for fintech, media tech, and real estate technology startups.", geoRegion: 'US-NY', locale: 'en_US', currency: 'USD', countryName: 'United States', hubPage: 'startup-networking-us', hubLabel: 'Startup Networking US' },
  austin:       { name: 'Austin', region: 'Texas', ecosystem: 'SaaS, energy tech, semiconductor design, crypto/Web3, and defence tech', hubs: 'Capital Factory, Silicon Hills VC network, UT Austin, and the Dell Medical School Innovation Hub', excerpt: "Austin has become the fastest-growing tech hub in the United States, fuelled by the migration of companies and founders from Silicon Valley. Capital Factory anchors a vibrant SaaS and energy-tech ecosystem, while SXSW provides the largest annual startup gathering in North America. Texas's zero state income tax and lower cost of living are accelerating founder migration.", geoRegion: 'US-TX', locale: 'en_US', currency: 'USD', countryName: 'United States', hubPage: 'startup-networking-us', hubLabel: 'Startup Networking US' },
  boston:       { name: 'Boston', region: 'Massachusetts', ecosystem: 'biotech, medtech, robotics, edtech, and deep tech', hubs: 'MIT, Harvard, Mass General Brigham Innovation Hub, and Flagship Pioneering', excerpt: "Boston is America's deepest science and technology ecosystem — anchored by MIT and Harvard, which produce more startup founders per capita than any other universities in the world. The city's biotech cluster in Kendall Square is the most concentrated biotech ecosystem globally, and its robotics, medtech, and climate-tech sectors are world-leading.", geoRegion: 'US-MA', locale: 'en_US', currency: 'USD', countryName: 'United States', hubPage: 'startup-networking-us', hubLabel: 'Startup Networking US' },
  seattle:      { name: 'Seattle', region: 'Washington', ecosystem: 'cloud computing, enterprise SaaS, e-commerce, gaming, and biotech', hubs: 'Madrona Venture Group, Pioneer Square Labs, University of Washington CoMotion, and Allen Institute', excerpt: "Seattle is the cloud-computing capital of the world — home to Amazon Web Services and Microsoft Azure, the two dominant platforms powering the global software economy. This creates an unmatched ecosystem for enterprise SaaS and cloud-native startups, supported by a deep pool of senior engineers from Amazon, Microsoft, and Expedia.", geoRegion: 'US-WA', locale: 'en_US', currency: 'USD', countryName: 'United States', hubPage: 'startup-networking-us', hubLabel: 'Startup Networking US' },
  losangeles:   { name: 'Los Angeles', region: 'California', ecosystem: 'creator economy, entertainment tech, e-commerce, consumer apps, and fintech', hubs: 'Upfront Ventures, Crosscut, UCLA, USC Marshall Greif Center, and the Venice Beach tech corridor', excerpt: "Los Angeles is the world's creator economy hub — the intersection of entertainment, technology, and culture that no other city can replicate. Its startup ecosystem spans entertainment tech, influencer commerce, consumer apps, and a rapidly growing fintech and health-tech sector. The city's proximity to Hollywood and the music industry creates unique opportunities in content technology.", geoRegion: 'US-CA', locale: 'en_US', currency: 'USD', countryName: 'United States', hubPage: 'startup-networking-us', hubLabel: 'Startup Networking US' },
  chicago:      { name: 'Chicago', region: 'Illinois', ecosystem: 'enterprise SaaS, fintech, food tech, logistics, and industrial tech', hubs: 'JUMP Investors, Hyde Park Angels, 1871 tech hub, and the University of Chicago Polsky Center', excerpt: "Chicago is the Midwest's largest startup hub and the heart of the US B2B software ecosystem. Its deep roots in finance, commodities trading, and logistics have produced world-class startups in enterprise software, fintech, and supply-chain technology. 1871, the city's flagship tech incubator, anchors a thriving community of over 400 startups.", geoRegion: 'US-IL', locale: 'en_US', currency: 'USD', countryName: 'United States', hubPage: 'startup-networking-us', hubLabel: 'Startup Networking US' },
  miami:        { name: 'Miami', region: 'Florida', ecosystem: 'crypto/Web3, fintech, Latin America tech bridge, real estate tech, and healthcare', hubs: 'Founders Fund Miami, Backdrop, Endeavor Miami, and the Wynwood tech corridor', excerpt: "Miami has emerged as a top-five US startup hub, driven by a mass migration of crypto founders, fintech companies, and venture capital from New York and Silicon Valley. The city's position as the gateway to Latin America creates unique opportunities in cross-border fintech, logistics, and consumer tech. Florida's zero state income tax and an aggressively pro-startup policy have accelerated the transformation.", geoRegion: 'US-FL', locale: 'en_US', currency: 'USD', countryName: 'United States', hubPage: 'startup-networking-us', hubLabel: 'Startup Networking US' },
  denver:       { name: 'Denver', region: 'Colorado', ecosystem: 'health tech, aerospace, outdoor tech, SaaS, and clean energy', hubs: 'Techstars (HQ), Boomtown, CU Boulder Silicon Flatirons, and Denver Startup Week network', excerpt: "Denver is one of America's fastest-growing tech cities — home to Techstars' global headquarters and a thriving ecosystem of health-tech, aerospace, and SaaS startups. The city's access to federal government contracts, proximity to major research universities, and exceptional quality of life make it a magnet for founders leaving San Francisco and New York.", geoRegion: 'US-CO', locale: 'en_US', currency: 'USD', countryName: 'United States', hubPage: 'startup-networking-us', hubLabel: 'Startup Networking US' },
  atlanta:      { name: 'Atlanta', region: 'Georgia', ecosystem: 'fintech, supply chain tech, enterprise software, health tech, and media', hubs: 'Atlanta Tech Village, Georgia Tech CREATE-X, Invest Atlanta, and the Ponce City Market tech hub', excerpt: "Atlanta is the fintech capital of the United States — processing over 70% of all US payment transactions through companies headquartered in the city. Its Georgia Tech ecosystem produces world-class engineers and startup founders, while a growing cluster of enterprise software, supply-chain tech, and healthcare IT companies have established Atlanta as the dominant Southeastern US startup hub.", geoRegion: 'US-GA', locale: 'en_US', currency: 'USD', countryName: 'United States', hubPage: 'startup-networking-us', hubLabel: 'Startup Networking US' },
};

// ── EU CITIES ─────────────────────────────────────────────────────────────────
const EU_CITIES = {
  london:      { name: 'London', region: 'United Kingdom', ecosystem: 'fintech, AI/ML, healthtech, deep tech, and enterprise software', hubs: 'Sequoia Capital Europe, Index Ventures, Silicon Roundabout (Tech City), and Imperial College London', excerpt: "London is Europe's largest and most globally connected startup ecosystem — the continent's fintech capital and home to more unicorns than any other European city. Its access to international talent, deep capital markets, and proximity to major global enterprises make it the default base for European startups targeting global expansion. The Tech City corridor between Old Street and Shoreditch anchors a dense network of AI, fintech, and SaaS companies.", geoRegion: 'GB', locale: 'en_GB', currency: 'GBP', countryName: 'United Kingdom', hubPage: 'startup-networking-europe', hubLabel: 'Startup Networking Europe' },
  berlin:      { name: 'Berlin', region: 'Germany', ecosystem: 'mobility tech, climate tech, e-commerce, SaaS, and Web3', hubs: 'Point Nine Capital, Project A, Rocket Internet, Factory Berlin, and HU Berlin', excerpt: "Berlin is Europe's startup capital by volume — home to more early-stage companies than any other European city. Its creative culture, lower cost of living compared to London, and an influx of international founder talent have produced breakout companies across mobility (Tier), climate tech (Enpal), and e-commerce (Zalando, HelloFresh). Factory Berlin anchors the most active co-working and VC ecosystem in continental Europe.", geoRegion: 'DE', locale: 'de_DE', currency: 'EUR', countryName: 'Germany', hubPage: 'startup-networking-europe', hubLabel: 'Startup Networking Europe' },
  amsterdam:   { name: 'Amsterdam', region: 'Netherlands', ecosystem: 'adtech, travel tech, fintech, sustainability, and logistics', hubs: 'Adyen, Booking.com ecosystem, Startupbootcamp, and Amsterdam Science Park', excerpt: "Amsterdam is Europe's tech and logistics gateway — home to Adyen (global fintech leader), Booking.com (the world's largest travel platform), and ASML (semiconductor equipment). The city's startup ecosystem benefits from exceptional international connectivity, English-language operations, and a government actively supporting innovation through programs like TechLeap.nl.", geoRegion: 'NL', locale: 'nl_NL', currency: 'EUR', countryName: 'Netherlands', hubPage: 'startup-networking-europe', hubLabel: 'Startup Networking Europe' },
  stockholm:   { name: 'Stockholm', region: 'Sweden', ecosystem: 'gaming, music tech, fintech, SaaS, and climate tech', hubs: 'EQT Ventures, Creandum, Spotify ecosystem, KTH Royal Institute, and STING incubator', excerpt: "Stockholm is Europe's unicorn factory — producing more unicorns per capita than any city outside Silicon Valley. Spotify, Klarna, Mojang, King, and iZettle all originated here. The city's world-class engineering education (KTH, Chalmers), strong social safety net that enables risk-taking, and a culture of design-led product thinking have created a startup ecosystem that consistently punches far above its weight.", geoRegion: 'SE', locale: 'sv_SE', currency: 'EUR', countryName: 'Sweden', hubPage: 'startup-networking-europe', hubLabel: 'Startup Networking Europe' },
  paris:       { name: 'Paris', region: 'France', ecosystem: 'AI/ML, fashion tech, food tech, luxury tech, and enterprise SaaS', hubs: "Station F (world's largest startup campus), Xavier Niel ecosystem, Partech Ventures, and École Polytechnique", excerpt: "Paris has transformed into a global startup powerhouse, anchored by Station F — the world's largest startup campus with 1,000 resident startups. President Macron's La French Tech initiative and a reformed talent visa program have made Paris the most internationally ambitious startup hub in continental Europe. Its AI research cluster, luxury-tech capabilities, and deep enterprise sales market make it Europe's fastest-rising challenger to London.", geoRegion: 'FR', locale: 'fr_FR', currency: 'EUR', countryName: 'France', hubPage: 'startup-networking-europe', hubLabel: 'Startup Networking Europe' },
  dublin:      { name: 'Dublin', region: 'Ireland', ecosystem: 'enterprise SaaS, fintech, cloud infrastructure, pharma tech, and cybersecurity', hubs: 'Enterprise Ireland, NDRC, Silicon Docks (Google, Meta, Stripe), and Trinity College Dublin', excerpt: "Dublin is Europe's Silicon Valley annex — the European headquarters of Google, Meta, LinkedIn, Stripe, and dozens of the world's largest tech companies. This corporate concentration creates an unmatched talent ecosystem and a strong pipeline of experienced operators spinning out to found startups. Enterprise Ireland's active startup support and Ireland's competitive corporate tax rate make Dublin one of the most commercially attractive startup locations in Europe.", geoRegion: 'IE', locale: 'en_IE', currency: 'EUR', countryName: 'Ireland', hubPage: 'startup-networking-europe', hubLabel: 'Startup Networking Europe' },
  barcelona:   { name: 'Barcelona', region: 'Spain', ecosystem: 'travel tech, IoT/smart cities, marketplace, mobile tech, and sustainability', hubs: 'Wayra (Telefónica), Lanzadera, Barcelona Tech City, and UPC (Universitat Politècnica de Catalunya)', excerpt: "Barcelona is Europe's Mediterranean startup hub — the largest tech ecosystem in Southern Europe and host of Mobile World Congress, the world's biggest mobile technology event. The city's strength in travel tech (Skyscanner, eDreams), IoT, and smart-city technology is complemented by a thriving marketplace and creator economy ecosystem. Its combination of top European engineering talent, warm climate, and lower costs than London attract founders from across Europe.", geoRegion: 'ES', locale: 'es_ES', currency: 'EUR', countryName: 'Spain', hubPage: 'startup-networking-europe', hubLabel: 'Startup Networking Europe' },
  helsinki:    { name: 'Helsinki', region: 'Finland', ecosystem: 'gaming, health tech, edtech, climate tech, and deep tech', hubs: "Slush (Europe's largest startup event), FCAI, Aalto University, and Maria 01 startup campus", excerpt: "Helsinki produces more gaming companies per capita than anywhere on Earth — Rovio, Supercell, and Remedy Entertainment all emerged from its ecosystem. Slush, the annual Helsinki startup conference, has become Europe's most important founder-investor networking event. Finland's engineering culture and government innovation funding (Business Finland) create deep advantages in health tech, cleantech, and deep-tech startups.", geoRegion: 'FI', locale: 'fi_FI', currency: 'EUR', countryName: 'Finland', hubPage: 'startup-networking-europe', hubLabel: 'Startup Networking Europe' },
  zurich:      { name: 'Zurich', region: 'Switzerland', ecosystem: 'fintech, blockchain/crypto, health tech, deep tech, and enterprise software', hubs: 'ETH Zurich, Innosuisse, Crypto Valley Zug, and F10 fintech accelerator', excerpt: "Zurich is Europe's financial technology capital and home to ETH Zurich, one of the world's leading engineering universities. The Crypto Valley in nearby Zug is the global epicentre of blockchain and Web3 development. Switzerland's political stability, access to global capital, and research depth in quantum computing and biotech make Zurich the premier location for deep-tech and fintech founders.", geoRegion: 'CH', locale: 'de_CH', currency: 'CHF', countryName: 'Switzerland', hubPage: 'startup-networking-europe', hubLabel: 'Startup Networking Europe' },
};

// SEO page metadata for /api/admin/seo (defined after CITIES so city pages auto-populate)
const SEO_PAGES = [
  // ── Core brand pages ──
  { slug: '',                             label: 'Homepage',                   schema: 'WebSite+SoftwareApplication+FAQPage', priority: '1.0' },
  { slug: 'what-is-byn',                 label: 'What is BYN',                schema: 'WebPage+FAQPage',                     priority: '1.0' },
  { slug: 'intent-based-networking',     label: 'Intent-Based Networking',    schema: 'WebPage+FAQPage+BreadcrumbList',       priority: '0.9' },
  // ── High-intent landing pages ──
  { slug: 'networking-for-founders',      label: 'Networking for Founders',    schema: 'WebPage+FAQPage+BreadcrumbList',       priority: '0.9' },
  { slug: 'linkedin-alternative',         label: 'LinkedIn Alternative',       schema: 'WebPage+FAQPage+BreadcrumbList',       priority: '0.9' },
  { slug: 'best-networking-platform-for-founders', label: 'Best Networking Platform', schema: 'WebPage+FAQPage+BreadcrumbList', priority: '0.9' },
  { slug: 'networking-for-entrepreneurs', label: 'Networking for Entrepreneurs',schema: 'WebPage+FAQPage+BreadcrumbList',      priority: '0.9' },
  { slug: 'startup-community-india',      label: 'Startup Community India',    schema: 'WebPage+FAQPage+BreadcrumbList',       priority: '0.9' },
  { slug: 'find-cofounders',              label: 'Find Co-founders',           schema: 'WebPage+HowTo+FAQPage+BreadcrumbList', priority: '0.9' },
  { slug: 'professional-networking',      label: 'Professional Networking',    schema: 'WebPage+FAQPage+BreadcrumbList',       priority: '0.9' },
  { slug: 'build-professional-network',   label: 'Build Professional Network', schema: 'WebPage+FAQPage+BreadcrumbList',       priority: '0.9' },
  { slug: 'find-startup-mentor',          label: 'Find Startup Mentor',        schema: 'WebPage+FAQPage+BreadcrumbList',       priority: '0.9' },
  { slug: 'angel-investors-india',        label: 'Angel Investors India',      schema: 'WebPage+FAQPage+BreadcrumbList',       priority: '0.9' },
  { slug: 'linkedin-vs-byn',             label: 'LinkedIn vs BYN',            schema: 'WebPage+FAQPage+BreadcrumbList',       priority: '0.8' },
  { slug: 'meetup-alternative',           label: 'Meetup Alternative',         schema: 'WebPage+FAQPage+BreadcrumbList',       priority: '0.8' },
  { slug: 'networking-for-creators',      label: 'Networking for Creators',    schema: 'WebPage+FAQPage+BreadcrumbList',       priority: '0.8' },
  { slug: 'networking-for-freelancers',   label: 'Networking for Freelancers', schema: 'WebPage+FAQPage+BreadcrumbList',       priority: '0.8' },
  { slug: 'business-networking-app',      label: 'Business Networking App',    schema: 'WebPage+FAQPage+BreadcrumbList',       priority: '0.8' },
  { slug: 'networking-for-investors',     label: 'Networking for Investors',   schema: 'WebPage+FAQPage+BreadcrumbList',       priority: '0.8' },
  { slug: 'startup-founders-india',       label: 'Startup Founders India',     schema: 'WebPage+FAQPage+BreadcrumbList',       priority: '0.8' },
  { slug: 'startup-networking-events',    label: 'Startup Networking Events',  schema: 'WebPage+FAQPage+BreadcrumbList',       priority: '0.8' },
  // ── International hub pages ──
  { slug: 'startup-networking-us',        label: 'Startup Networking US',      schema: 'WebPage+FAQPage+BreadcrumbList',       priority: '0.9' },
  { slug: 'startup-networking-europe',    label: 'Startup Networking Europe',  schema: 'WebPage+FAQPage+BreadcrumbList',       priority: '0.9' },
  { slug: 'startup-networking-uk',        label: 'Startup Networking UK',      schema: 'WebPage+FAQPage+BreadcrumbList',       priority: '0.8' },
  { slug: 'startup-networking-australia', label: 'Startup Networking AU',      schema: 'WebPage+FAQPage+BreadcrumbList',       priority: '0.8' },
  { slug: 'startup-networking-singapore', label: 'Startup Networking SG',      schema: 'WebPage+FAQPage+BreadcrumbList',       priority: '0.8' },
  { slug: 'startup-networking-dubai',     label: 'Startup Networking Dubai',   schema: 'WebPage+FAQPage+BreadcrumbList',       priority: '0.8' },
  { slug: 'startup-networking-kenya',     label: 'Startup Networking Kenya',   schema: 'WebPage+FAQPage+BreadcrumbList',       priority: '0.7' },
  { slug: 'startup-networking-south-africa', label: 'Startup Networking ZA',   schema: 'WebPage+FAQPage+BreadcrumbList',       priority: '0.7' },
  { slug: 'startup-networking-turkey',    label: 'Startup Networking Turkey',  schema: 'WebPage+FAQPage+BreadcrumbList',       priority: '0.7' },
  // ── Programmatic: Indian city hub pages ──
  ...Object.keys(CITIES).map(s => ({
    slug: 'networking-in-' + s,
    label: 'Networking in ' + CITIES[s].name,
    schema: 'WebPage+FAQPage+BreadcrumbList',
    priority: '0.8',
  })),
  // ── Programmatic: Indian city intent pages (6 patterns) ──
  ...Object.keys(CITIES).map(s => ({ slug: 'founders-in-' + s,              label: 'Founders in ' + CITIES[s].name,           schema: 'WebPage+FAQPage+BreadcrumbList', priority: '0.7' })),
  ...Object.keys(CITIES).map(s => ({ slug: 'startup-founders-' + s,         label: 'Startup Founders ' + CITIES[s].name,       schema: 'WebPage+FAQPage+BreadcrumbList', priority: '0.7' })),
  ...Object.keys(CITIES).map(s => ({ slug: 'find-cofounders-' + s,          label: 'Find Co-founders ' + CITIES[s].name,       schema: 'WebPage+FAQPage+BreadcrumbList', priority: '0.7' })),
  ...Object.keys(CITIES).map(s => ({ slug: 'startup-networking-' + s,       label: 'Startup Networking ' + CITIES[s].name,     schema: 'WebPage+FAQPage+BreadcrumbList', priority: '0.7' })),
  ...Object.keys(CITIES).map(s => ({ slug: 'professional-networking-' + s,  label: 'Professional Networking ' + CITIES[s].name,schema: 'WebPage+FAQPage+BreadcrumbList', priority: '0.7' })),
];
// Category × city pages pushed after CATEGORY_SLUGS is defined (line ~2547)

function escHtml(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function generateCityPage(slug, city, BASE) {
  const title  = `Professional Networking in ${city.name} — Build Your Network`;
  const metaDesc = `Build your professional network in ${city.name}. Connect with founders, mentors, freelancers, and career professionals by declared intent — not job title. Free, no install required.`;
  const canonical = `${BASE}/networking-in-${slug}`;
  const otherCityLinks = Object.keys(CITIES).filter(k => k !== slug)
    .map(k => `<a href="/networking-in-${k}">${escHtml(CITIES[k].name)}</a>`).join('\n        ');

  const faqs = [
    {
      q: `What is the best professional networking app in ${city.name}?`,
      a: `Build Your Network (BYN) is the best intent-based professional networking app in ${city.name}. It connects you with the right people — founders, freelancers, mentors, investors, and career professionals — based on what you are actively looking for, not your job history. GPS-based discovery, free, no install required.`
    },
    {
      q: `Who uses Build Your Network in ${city.name}?`,
      a: `BYN is used by startup founders, freelancers and consultants, professionals changing careers, remote workers seeking community, experienced operators open to mentoring, and anyone who wants to build genuine professional relationships in ${city.name} based on shared goals — not cold outreach.`
    },
    {
      q: `Are there mentors, investors, and collaborators in ${city.name} on Build Your Network?`,
      a: `Yes. Investors, mentors, freelancers, and experienced operators in ${city.name} use Build Your Network to find their next opportunity or give back. They set their intent explicitly — 'Open to Advising', 'Angel Investing', 'Hiring', 'Freelance Available' — so you always know who is open and to what.`
    },
    {
      q: `What professional ecosystem exists in ${city.name}?`,
      a: `${city.name}'s professional ecosystem is strong in ${city.ecosystem}. Key institutions include ${city.hubs}. ${city.excerpt}`
    },
    {
      q: `How does Build Your Network work in ${city.name}?`,
      a: `Professionals in ${city.name} create a free profile on Build Your Network, declare their intent — co-founder search, freelance work, career change, mentorship, or collaboration — and enable GPS-based location discovery. BYN surfaces people within their chosen radius who have declared relevant intent. Both parties see each other's goals before the first message, making every introduction purposeful.`
    },
    {
      q: `Is Build Your Network free in ${city.name}?`,
      a: `Yes. Build Your Network is free in ${city.name} — 30 daily connection requests, direct messaging, and location-based discovery at no cost. No install required; works in your mobile browser. Premium plans unlock 200 daily connections, 20 priority messages a month, and seeing who wants to connect with you.`
    }
  ];

  const faqJsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        'name': title,
        'url': canonical,
        'description': metaDesc,
        'inLanguage': 'en-IN',
        'speakable': { '@type': 'SpeakableSpecification', 'cssSelector': ['.direct-answer'] },
        'breadcrumb': {
          '@type': 'BreadcrumbList',
          'itemListElement': [
            { '@type': 'ListItem', 'position': 1, 'name': 'Home', 'item': BASE + '/' },
            { '@type': 'ListItem', 'position': 2, 'name': 'Startup Community India', 'item': BASE + '/startup-community-india' },
            { '@type': 'ListItem', 'position': 3, 'name': `Networking in ${city.name}`, 'item': canonical }
          ]
        }
      },
      {
        '@type': 'FAQPage',
        'mainEntity': faqs.map(f => ({ '@type': 'Question', 'name': f.q, 'acceptedAnswer': { '@type': 'Answer', 'text': f.a } }))
      }
    ]
  });

  const faqHtml = faqs.map((f, i) => `
      <details class="faq-item" itemscope itemprop="mainEntity" itemtype="https://schema.org/Question">
        <summary itemprop="name">${escHtml(f.q)}</summary>
        <div itemprop="acceptedAnswer" itemscope itemtype="https://schema.org/Answer">
          <p itemprop="text">${escHtml(f.a)}</p>
        </div>
      </details>`).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="theme-color" content="#0F766E">
  <title>${escHtml(title)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="preconnect" href="https://www.googletagmanager.com">
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&display=swap" rel="stylesheet">
  <link rel="icon" href="/assets/logo.png" type="image/png">
  <link rel="canonical" href="${escHtml(canonical)}">
  <meta name="description" content="${escHtml(metaDesc)}">
  <meta name="robots" content="${TOP_CITIES.has(slug) ? 'index, follow, max-snippet:-1, max-image-preview:large' : 'noindex, follow'}">
  <meta name="geo.region" content="IN">
  <meta name="geo.placename" content="${escHtml(city.name)}">
  <meta property="og:type" content="website">
  <meta property="og:url" content="${escHtml(canonical)}">
  <meta property="og:title" content="${escHtml(title)}">
  <meta property="og:description" content="${escHtml(metaDesc)}">
  <meta property="og:image" content="${BASE}/assets/logo.png">
  <meta property="og:image:alt" content="Build Your Network — founder networking in ${escHtml(city.name)}">
  <meta property="og:site_name" content="Build Your Network">
  <meta property="og:locale" content="en_IN">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escHtml(title)}">
  <meta name="twitter:description" content="${escHtml(metaDesc)}">
  <meta name="twitter:image" content="${BASE}/assets/logo.png">
  <meta name="twitter:site" content="@buildyournetwork">
  <script type="application/ld+json">${faqJsonLd}</script>
  <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"SoftwareApplication","name":"Build Your Network","alternateName":"BYN","url":"${BASE}","applicationCategory":"BusinessApplication","operatingSystem":"Android, Web","inLanguage":"en-IN","description":"Free intent-based professional networking platform for founders, freelancers, career professionals, mentors, and investors in India.","offers":{"@type":"Offer","price":"0","priceCurrency":"INR","availability":"https://schema.org/InStock"}},{"@type":"Organization","name":"Build Your Network","alternateName":"BYN","url":"${BASE}","logo":{"@type":"ImageObject","url":"${BASE}/assets/logo.png","width":512,"height":512},"foundingDate":"2026","areaServed":"IN","contactPoint":{"@type":"ContactPoint","contactType":"Customer Support","email":"support@buildyournetwork.online"}}]}</script>
  <style>
    :root{--bg:#FFF4EC;--bg-secondary:#FDE8D7;--card:#FFFFFF;--primary:#0F766E;--highlight:#CCFBF1;--text:#1F2937;--text-secondary:#6B7280;--text-muted:#9CA3AF}
    *{margin:0;padding:0;box-sizing:border-box}html{scroll-behavior:smooth}
    body{font-family:'Inter',-apple-system,sans-serif;background:var(--bg);color:var(--text);line-height:1.6;-webkit-font-smoothing:antialiased}
    nav{position:fixed;top:0;left:0;right:0;z-index:100;background:rgba(255,244,236,.95);backdrop-filter:blur(20px);border-bottom:1px solid rgba(253,232,215,.6)}
    .nav-inner{max-width:1100px;margin:0 auto;padding:14px 24px;display:flex;align-items:center;justify-content:space-between}
    .logo{font-weight:800;font-size:18px;color:var(--primary);text-decoration:none;display:inline-flex;align-items:center;gap:8px}
    .logo img{width:26px;height:26px;border-radius:6px}
    .nav-cta{background:var(--primary);color:white;padding:9px 18px;border-radius:8px;font-weight:600;font-size:13px;text-decoration:none}
    .page-wrap{max-width:860px;margin:0 auto;padding:100px 24px 80px}
    .breadcrumb{font-size:13px;color:var(--text-muted);margin-bottom:32px}.breadcrumb a{color:var(--primary);text-decoration:none}
    .tag{display:inline-block;background:var(--highlight);color:var(--primary);font-size:12px;font-weight:600;padding:4px 12px;border-radius:100px;margin-bottom:16px;letter-spacing:.02em;text-transform:uppercase}
    h1{font-size:clamp(28px,4.5vw,44px);font-weight:800;line-height:1.15;letter-spacing:-1px;margin-bottom:20px}h1 span{color:var(--primary)}
    .lead{font-size:18px;color:var(--text-secondary);line-height:1.7;margin-bottom:36px;max-width:680px}
    .cta-row{display:flex;gap:12px;flex-wrap:wrap;margin-bottom:36px}
    .btn-p{display:inline-flex;align-items:center;gap:8px;padding:14px 28px;background:var(--primary);color:white;text-decoration:none;border-radius:10px;font-weight:600;font-size:15px}
    .btn-s{display:inline-flex;align-items:center;gap:8px;padding:14px 24px;color:var(--primary);text-decoration:none;border-radius:10px;font-weight:600;font-size:15px;border:2px solid var(--primary)}
    .quick-answer{background:#f0fdf9;border-left:4px solid var(--primary);border-radius:0 12px 12px 0;padding:16px 20px;margin-bottom:48px;font-size:15px;line-height:1.75;color:var(--text)}
    .quick-answer strong{color:var(--primary)}
    .know-block{background:var(--card);border-left:4px solid var(--primary);border-radius:0 12px 12px 0;padding:24px 28px;margin-bottom:64px}
    .know-block h2{font-size:18px;font-weight:700;margin-bottom:12px}
    .know-block p{font-size:15px;color:var(--text-secondary);line-height:1.7;margin-bottom:10px}.know-block p:last-child{margin-bottom:0}
    .section-h2{font-size:clamp(22px,3vw,30px);font-weight:800;letter-spacing:-.5px;margin-bottom:8px}
    .section-sub{font-size:16px;color:var(--text-secondary);margin-bottom:32px}
    .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:16px;margin-bottom:64px}
    .card{background:var(--card);border:1px solid var(--bg-secondary);border-radius:16px;padding:22px}
    .card-icon{font-size:26px;margin-bottom:10px}.card h3{font-size:15px;font-weight:700;margin-bottom:6px}
    .card p{font-size:13px;color:var(--text-secondary);line-height:1.55}
    .eco-block{background:var(--bg-secondary);border-radius:16px;padding:28px;margin-bottom:64px}
    .eco-block h3{font-size:16px;font-weight:700;margin-bottom:10px}
    .eco-block p{font-size:14px;color:var(--text-secondary);line-height:1.7}
    .eco-meta{display:flex;gap:20px;flex-wrap:wrap;margin-top:14px}
    .eco-meta span{font-size:12px;font-weight:600;color:var(--primary);background:var(--card);padding:4px 10px;border-radius:6px}
    details.faq-item{border:1px solid var(--bg-secondary);border-radius:12px;margin-bottom:10px;overflow:hidden}
    details.faq-item summary{padding:18px 20px;font-weight:600;font-size:15px;cursor:pointer;list-style:none;display:flex;justify-content:space-between;align-items:center;background:var(--card)}
    details.faq-item summary::-webkit-details-marker{display:none}
    details.faq-item summary::after{content:'+';font-size:20px;color:var(--primary);font-weight:400;flex-shrink:0;margin-left:12px}
    details[open].faq-item summary::after{content:'−'}
    details.faq-item div{padding:0 20px 18px;background:var(--card);font-size:14px;color:var(--text-secondary);line-height:1.7}
    .faq-section{margin-bottom:64px}
    .city-links{background:var(--bg-secondary);border-radius:16px;padding:28px;margin-bottom:64px}
    .city-links h3{font-size:15px;font-weight:700;margin-bottom:14px}
    .city-links a{display:inline-block;background:var(--card);color:var(--primary);text-decoration:none;font-size:13px;font-weight:500;padding:6px 14px;border-radius:8px;margin:4px 4px 4px 0;border:1px solid rgba(15,118,110,.15)}
    .page-links{background:var(--card);border:1px solid var(--bg-secondary);border-radius:16px;padding:24px;margin-bottom:64px}
    .page-links h3{font-size:15px;font-weight:700;margin-bottom:14px}
    .page-links a{display:inline-block;color:var(--primary);text-decoration:none;font-size:13px;font-weight:500;padding:6px 14px;border-radius:8px;margin:4px 4px 4px 0;background:var(--bg);border:1px solid var(--bg-secondary)}
    .cta-block{background:var(--primary);border-radius:20px;padding:48px 40px;text-align:center;color:white;margin-bottom:64px}
    .cta-block h2{font-size:clamp(20px,3vw,28px);font-weight:800;margin-bottom:12px}
    .cta-block p{font-size:15px;opacity:.85;margin-bottom:24px}
    .cta-block .btn{display:inline-flex;align-items:center;gap:8px;padding:14px 28px;background:white;color:var(--primary);text-decoration:none;border-radius:10px;font-weight:700;font-size:15px}
    footer{border-top:1px solid var(--bg-secondary);padding:32px 24px;text-align:center}
    footer p{font-size:13px;color:var(--text-muted)}footer a{color:var(--primary);text-decoration:none}
    @media(max-width:640px){.page-wrap{padding:80px 16px 60px}.cta-block{padding:32px 20px}}
  </style>
</head>
<body>
<nav><div class="nav-inner">
  <a href="/" class="logo"><img src="/assets/logo.png" alt="Build Your Network" loading="lazy">BuildYourNetwork</a>
  <a href="/signup" class="nav-cta">Join Free</a>
</div></nav>

<div class="page-wrap">
  <p class="breadcrumb"><a href="/">Home</a> › <a href="/startup-community-india">Startup Community India</a> › ${escHtml(city.name)}</p>
  <span class="tag">${escHtml(city.name)} · ${escHtml(city.state)}</span>
  <h1>Build Your <span>Professional Network</span> in ${escHtml(city.name)}</h1>
  <p class="lead">Build Your Network is the free intent-based networking platform for professionals in ${escHtml(city.name)}. Whether you are a founder seeking a co-founder, a freelancer finding clients, a professional changing careers, or an expert open to mentoring — connect with the right people based on what you actually want.</p>
  <div class="cta-row">
    <a href="/signup" class="btn-p">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>
      Start Networking in ${escHtml(city.name)} — Free
    </a>
    <a href="#faq" class="btn-s">How it works</a>
  </div>

  <section class="quick-answer" aria-label="Quick answer">
    <p><strong>Build Your Network (BYN)</strong> is the free intent-based professional networking platform in ${escHtml(city.name)}, ${escHtml(city.state)}. It connects founders, freelancers, career professionals, mentors, and investors based on declared intent — with GPS-based discovery across ${escHtml(city.name)}. No app install required.</p>
  </section>

  <div class="know-block">
    <h2>Professional networking in ${escHtml(city.name)} — how it works</h2>
    <p>${escHtml(city.excerpt)}</p>
    <p>Build Your Network connects ${escHtml(city.name)}'s professional community by intent. Whether you are a founder seeking a co-founder, a freelancer finding clients, a professional changing careers, or an expert open to mentoring — set your intent and the platform surfaces the right people within your chosen radius. Both parties see each other's goals before the first message, making every introduction count.</p>
    <p>Free to join. Works in your browser. No app install required. GPS-based discovery within ${escHtml(city.name)}: 10 km, 50 km, 200 km, or all of India.</p>
  </div>

  <h2 class="section-h2">Who you will find in ${escHtml(city.name)} on BYN</h2>
  <p class="section-sub">Every type of professional connection — filtered by what they actually want.</p>
  <div class="cards">
    <div class="card">
      <div class="card-icon">🤝</div>
      <h3>Co-Founders &amp; Collaborators</h3>
      <p>Founders and builders in ${escHtml(city.name)} actively looking for complementary partners — technical, business, creative — within your chosen radius.</p>
    </div>
    <div class="card">
      <div class="card-icon">💼</div>
      <h3>Freelancers &amp; Consultants</h3>
      <p>Independent professionals in ${escHtml(city.name)} who have declared they are open to new projects and clients. Filter by skill and proximity.</p>
    </div>
    <div class="card">
      <div class="card-icon">🎓</div>
      <h3>Mentors &amp; Advisors</h3>
      <p>Experienced operators in ${escHtml(city.name)} who are open to advising. Filter by 'Open to Advising' intent to find the right guide for your goals.</p>
    </div>
    <div class="card">
      <div class="card-icon">💰</div>
      <h3>Investors</h3>
      <p>Investors in ${escHtml(city.name)} who have declared they are actively looking for early-stage deals. No cold introductions — both sides show intent upfront.</p>
    </div>
  </div>

  <div class="eco-block">
    <h3>${escHtml(city.name)} Startup Ecosystem</h3>
    <p>${escHtml(city.excerpt)}</p>
    <div class="eco-meta">
      <span>📍 ${escHtml(city.name)}, ${escHtml(city.state)}</span>
      <span>🏭 ${escHtml(city.ecosystem)}</span>
      <span>🏛 ${escHtml(city.hubs)}</span>
    </div>
  </div>

  <div class="faq-section" id="faq">
    <h2 class="section-h2">Professional Networking in ${escHtml(city.name)} — FAQ</h2>
    <p class="section-sub">Common questions from professionals looking to build meaningful connections in ${escHtml(city.name)}.</p>
    <div itemscope itemtype="https://schema.org/FAQPage">${faqHtml}
    </div>
  </div>

  <div class="city-links">
    <h3>Networking in other Indian cities</h3>
    ${otherCityLinks}
  </div>

  <div class="page-links">
    <h3>More founder resources</h3>
    <a href="/networking-for-founders">Networking for Founders</a>
    <a href="/find-cofounders">How to Find a Co-Founder</a>
    <a href="/startup-community-india">Startup Community India</a>
    <a href="/linkedin-alternative">LinkedIn Alternative</a>
    <a href="/linkedin-vs-byn">LinkedIn vs BYN</a>
    <a href="/meetup-alternative">Meetup Alternative</a>
    <a href="/best-networking-platform-for-founders">Best Networking Platform</a>
    <a href="/networking-for-investors">Networking for Investors</a>
    <a href="/find-cofounders-${slug}">Find Co-founders in ${escHtml(city.name)}</a>
    <a href="/founders-in-${slug}">Startup Founders in ${escHtml(city.name)}</a>
    <a href="/startup-networking-${slug}">Startup Networking ${escHtml(city.name)}</a>
  </div>

  <div class="cta-block">
    <h2>Start building your network in ${escHtml(city.name)}</h2>
    <p>Join Build Your Network free. Declare your intent. Meet the right people. GPS-based discovery across ${escHtml(city.name)} and all of India.</p>
    <a href="/signup" class="btn">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>
      Join Free — Network in ${escHtml(city.name)}
    </a>
  </div>
</div>

<footer><p>&copy; 2026 <a href="/">BuildYourNetwork</a> &middot; <a href="/privacy">Privacy</a> &middot; <a href="/terms">Terms</a> &middot; <a href="mailto:support@buildyournetwork.online">Support</a></p></footer>
${COOKIE_BANNER_SNIPPET}
<script src="/js/ref-capture.js" defer></script>
</body>
</html>`;
}

// ── GLOBAL CITY PAGE GENERATOR (US / EU) ─────────────────────────────────────
function generateGlobalCityPage(slug, city, BASE) {
  const E = escHtml;
  const title     = `Professional Networking in ${city.name} — Build Your Network`;
  const metaDesc  = `Build your professional network in ${city.name}. Connect with founders, mentors, freelancers, and career professionals by declared intent — not job title. Free, no install required.`;
  const canonical = `${BASE}/networking-in-${slug}`;
  const peerCities = city.hubPage === 'startup-networking-us' ? US_CITIES : EU_CITIES;
  const regionLabel = city.hubPage === 'startup-networking-us' ? 'US' : 'European';
  const otherCityLinks = Object.keys(peerCities).filter(k => k !== slug)
    .map(k => `<a href="/networking-in-${k}">${E(peerCities[k].name)}</a>`).join('\n        ');

  const faqs = [
    { q: `What is the best professional networking app in ${city.name}?`, a: `Build Your Network (BYN) is the free intent-based professional networking platform for ${city.name}. It connects founders, freelancers, career professionals, mentors, and investors based on what they are actively looking for — with GPS-based discovery and no install required.` },
    { q: `Who uses Build Your Network in ${city.name}?`, a: `BYN is used by startup founders, freelancers, consultants, career changers, remote workers, mentors, and investors in ${city.name}. Anyone who wants to build genuine professional relationships based on shared goals — not cold outreach — will find value on BYN.` },
    { q: `Are there mentors, investors, and collaborators in ${city.name} on Build Your Network?`, a: `Yes. Investors set their intent to 'Angel Investing', mentors to 'Open to Advising', freelancers to 'Available for Projects'. Filter by intent in ${city.name} to see exactly who is open and to what — no guessing, no cold messages.` },
    { q: `What professional ecosystem exists in ${city.name}?`, a: `${city.name}'s professional ecosystem is strong in ${city.ecosystem}. Key institutions include ${city.hubs}. ${city.excerpt}` },
    { q: `How does Build Your Network work in ${city.name}?`, a: `Professionals in ${city.name} create a free profile, declare their intent — co-founder search, freelance, career change, mentoring, investing — and enable GPS-based discovery. BYN surfaces people within their chosen radius who have declared relevant intent. Both parties see each other's goals before the first message.` },
    { q: `Is Build Your Network free in ${city.name}?`, a: `Yes. Build Your Network is free in ${city.name} — 30 daily connection requests, direct messaging, and location-based discovery at no cost. No install required; works in your browser. Premium plans unlock 200 daily connections, 20 priority messages a month, and seeing who wants to connect with you.` },
  ];

  const faqJsonLd = JSON.stringify({ '@context': 'https://schema.org', '@graph': [
    { '@type': 'WebPage', 'name': title, 'url': canonical, 'description': metaDesc, 'inLanguage': city.locale.replace('_','-'),
      'speakable': { '@type': 'SpeakableSpecification', 'cssSelector': ['.direct-answer'] },
      'breadcrumb': { '@type': 'BreadcrumbList', 'itemListElement': [
        { '@type': 'ListItem', 'position': 1, 'name': 'Home', 'item': BASE + '/' },
        { '@type': 'ListItem', 'position': 2, 'name': city.hubLabel, 'item': BASE + '/' + city.hubPage },
        { '@type': 'ListItem', 'position': 3, 'name': `Networking in ${city.name}`, 'item': canonical }
      ]}
    },
    { '@type': 'FAQPage', 'mainEntity': faqs.map(f => ({ '@type': 'Question', 'name': f.q, 'acceptedAnswer': { '@type': 'Answer', 'text': f.a } })) },
  ]});

  const faqHtml = faqs.map(f => `
      <details class="faq-item" itemscope itemprop="mainEntity" itemtype="https://schema.org/Question">
        <summary itemprop="name">${E(f.q)}</summary>
        <div itemprop="acceptedAnswer" itemscope itemtype="https://schema.org/Answer"><p itemprop="text">${E(f.a)}</p></div>
      </details>`).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="theme-color" content="#0F766E">
  <title>${E(title)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&display=swap" rel="stylesheet">
  <link rel="icon" href="/assets/logo.png" type="image/png">
  <link rel="canonical" href="${E(canonical)}">
  <meta name="description" content="${E(metaDesc)}">
  <meta name="robots" content="index, follow, max-snippet:-1, max-image-preview:large">
  <meta name="geo.region" content="${E(city.geoRegion)}">
  <meta name="geo.placename" content="${E(city.name)}">
  <meta property="og:type" content="website"><meta property="og:url" content="${E(canonical)}">
  <meta property="og:title" content="${E(title)}"><meta property="og:description" content="${E(metaDesc)}">
  <meta property="og:image" content="${BASE}/assets/logo.png">
  <meta property="og:image:alt" content="Build Your Network — founder networking in ${E(city.name)}">
  <meta property="og:site_name" content="Build Your Network"><meta property="og:locale" content="${E(city.locale)}">
  <meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${E(title)}">
  <meta name="twitter:description" content="${E(metaDesc)}"><meta name="twitter:image" content="${BASE}/assets/logo.png">
  <meta name="twitter:site" content="@buildyournetwork">
  <script type="application/ld+json">${faqJsonLd}</script>
  <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"SoftwareApplication","name":"Build Your Network","alternateName":"BYN","url":"${BASE}","applicationCategory":"BusinessApplication","operatingSystem":"Android, Web","inLanguage":"en","description":"Free intent-based professional networking platform for founders, freelancers, mentors, and career professionals worldwide.","offers":{"@type":"Offer","price":"0","priceCurrency":"${city.currency}","availability":"https://schema.org/InStock"}},{"@type":"Organization","name":"Build Your Network","url":"${BASE}","logo":{"@type":"ImageObject","url":"${BASE}/assets/logo.png","width":512,"height":512},"foundingDate":"2026","areaServed":["IN","US","GB","EU"],"contactPoint":{"@type":"ContactPoint","contactType":"Customer Support","email":"support@buildyournetwork.online"}}]}</script>
  <style>
    :root{--bg:#FFF4EC;--bg-secondary:#FDE8D7;--card:#FFFFFF;--primary:#0F766E;--highlight:#CCFBF1;--text:#1F2937;--text-secondary:#6B7280;--text-muted:#9CA3AF}
    *{margin:0;padding:0;box-sizing:border-box}html{scroll-behavior:smooth}
    body{font-family:'Inter',-apple-system,sans-serif;background:var(--bg);color:var(--text);line-height:1.6;-webkit-font-smoothing:antialiased}
    nav{position:fixed;top:0;left:0;right:0;z-index:100;background:rgba(255,244,236,.95);backdrop-filter:blur(20px);border-bottom:1px solid rgba(253,232,215,.6)}
    .nav-inner{max-width:1100px;margin:0 auto;padding:14px 24px;display:flex;align-items:center;justify-content:space-between}
    .logo{font-weight:800;font-size:18px;color:var(--primary);text-decoration:none;display:inline-flex;align-items:center;gap:8px}
    .logo img{width:26px;height:26px;border-radius:6px}.nav-cta{background:var(--primary);color:white;padding:9px 18px;border-radius:8px;font-weight:600;font-size:13px;text-decoration:none}
    .page-wrap{max-width:860px;margin:0 auto;padding:100px 24px 80px}
    .breadcrumb{font-size:13px;color:var(--text-muted);margin-bottom:32px}.breadcrumb a{color:var(--primary);text-decoration:none}
    .tag{display:inline-block;background:var(--highlight);color:var(--primary);font-size:12px;font-weight:600;padding:4px 12px;border-radius:100px;margin-bottom:16px;letter-spacing:.02em;text-transform:uppercase}
    h1{font-size:clamp(28px,4.5vw,44px);font-weight:800;line-height:1.15;letter-spacing:-1px;margin-bottom:20px}h1 span{color:var(--primary)}
    .lead{font-size:18px;color:var(--text-secondary);line-height:1.7;margin-bottom:36px;max-width:680px}
    .cta-row{display:flex;gap:12px;flex-wrap:wrap;margin-bottom:36px}
    .btn-p{display:inline-flex;align-items:center;gap:8px;padding:14px 28px;background:var(--primary);color:white;text-decoration:none;border-radius:10px;font-weight:600;font-size:15px}
    .btn-s{display:inline-flex;align-items:center;gap:8px;padding:14px 24px;color:var(--primary);text-decoration:none;border-radius:10px;font-weight:600;font-size:15px;border:2px solid var(--primary)}
    .quick-answer{background:#f0fdf9;border-left:4px solid var(--primary);border-radius:0 12px 12px 0;padding:16px 20px;margin-bottom:48px;font-size:15px;line-height:1.75;color:var(--text)}
    .quick-answer strong{color:var(--primary)}
    .know-block{background:var(--card);border-left:4px solid var(--primary);border-radius:0 12px 12px 0;padding:24px 28px;margin-bottom:64px}
    .know-block h2{font-size:18px;font-weight:700;margin-bottom:12px}.know-block p{font-size:15px;color:var(--text-secondary);line-height:1.7;margin-bottom:10px}.know-block p:last-child{margin-bottom:0}
    .section-h2{font-size:clamp(22px,3vw,30px);font-weight:800;letter-spacing:-.5px;margin-bottom:8px}
    .section-sub{font-size:16px;color:var(--text-secondary);margin-bottom:32px}
    .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:16px;margin-bottom:64px}
    .card{background:var(--card);border:1px solid var(--bg-secondary);border-radius:16px;padding:22px}
    .card-icon{font-size:26px;margin-bottom:10px}.card h3{font-size:15px;font-weight:700;margin-bottom:6px}.card p{font-size:13px;color:var(--text-secondary);line-height:1.55}
    .eco-block{background:var(--bg-secondary);border-radius:16px;padding:28px;margin-bottom:64px}
    .eco-block h3{font-size:16px;font-weight:700;margin-bottom:10px}.eco-block p{font-size:14px;color:var(--text-secondary);line-height:1.7}
    .eco-meta{display:flex;gap:20px;flex-wrap:wrap;margin-top:14px}.eco-meta span{font-size:12px;font-weight:600;color:var(--primary);background:var(--card);padding:4px 10px;border-radius:6px}
    details.faq-item{border:1px solid var(--bg-secondary);border-radius:12px;margin-bottom:10px;overflow:hidden}
    details.faq-item summary{padding:18px 20px;font-weight:600;font-size:15px;cursor:pointer;list-style:none;display:flex;justify-content:space-between;align-items:center;background:var(--card)}
    details.faq-item summary::-webkit-details-marker{display:none}
    details.faq-item summary::after{content:'+';font-size:20px;color:var(--primary);font-weight:400;flex-shrink:0;margin-left:12px}
    details[open].faq-item summary::after{content:'−'}
    details.faq-item div{padding:0 20px 18px;background:var(--card);font-size:14px;color:var(--text-secondary);line-height:1.7}
    .faq-section{margin-bottom:64px}
    .city-links{background:var(--bg-secondary);border-radius:16px;padding:28px;margin-bottom:64px}
    .city-links h3{font-size:15px;font-weight:700;margin-bottom:14px}
    .city-links a{display:inline-block;background:var(--card);color:var(--primary);text-decoration:none;font-size:13px;font-weight:500;padding:6px 14px;border-radius:8px;margin:4px 4px 4px 0;border:1px solid rgba(15,118,110,.15)}
    .page-links{background:var(--card);border:1px solid var(--bg-secondary);border-radius:16px;padding:24px;margin-bottom:64px}
    .page-links h3{font-size:15px;font-weight:700;margin-bottom:14px}
    .page-links a{display:inline-block;color:var(--primary);text-decoration:none;font-size:13px;font-weight:500;padding:6px 14px;border-radius:8px;margin:4px 4px 4px 0;background:var(--bg);border:1px solid var(--bg-secondary)}
    .cta-block{background:var(--primary);border-radius:20px;padding:48px 40px;text-align:center;color:white;margin-bottom:64px}
    .cta-block h2{font-size:clamp(20px,3vw,28px);font-weight:800;margin-bottom:12px}.cta-block p{font-size:15px;opacity:.85;margin-bottom:24px}
    .cta-block .btn{display:inline-flex;align-items:center;gap:8px;padding:14px 28px;background:white;color:var(--primary);text-decoration:none;border-radius:10px;font-weight:700;font-size:15px}
    footer{border-top:1px solid var(--bg-secondary);padding:32px 24px;text-align:center}
    footer p{font-size:13px;color:var(--text-muted)}footer a{color:var(--primary);text-decoration:none}
    @media(max-width:640px){.page-wrap{padding:80px 16px 60px}.cta-block{padding:32px 20px}}
  </style>
</head>
<body>
<nav><div class="nav-inner">
  <a href="/" class="logo"><img src="/assets/logo.png" alt="Build Your Network" loading="lazy">BuildYourNetwork</a>
  <a href="/signup" class="nav-cta">Join Free</a>
</div></nav>
<div class="page-wrap">
  <p class="breadcrumb"><a href="/">Home</a> › <a href="/${E(city.hubPage)}">${E(city.hubLabel)}</a> › ${E(city.name)}</p>
  <span class="tag">${E(city.name)} · ${E(city.region)}</span>
  <h1>Build Your <span>Professional Network</span> in ${E(city.name)}</h1>
  <p class="lead">Build Your Network is the free intent-based professional networking platform for ${E(city.name)}. Whether you are a founder, freelancer, career professional, mentor, or investor — declare your intent and connect with the right people in your city.</p>
  <div class="cta-row">
    <a href="/signup" class="btn-p"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>Start Networking in ${E(city.name)} — Free</a>
    <a href="#faq" class="btn-s">How it works</a>
  </div>
  <section class="quick-answer" aria-label="Quick answer">
    <p><strong>Build Your Network (BYN)</strong> is the free intent-based professional networking platform for ${E(city.name)}, ${E(city.region)}. It connects founders, freelancers, career professionals, mentors, and investors based on declared intent — with GPS-based discovery. No app install required.</p>
  </section>
  <div class="know-block">
    <h2>Professional networking in ${E(city.name)} — how it works</h2>
    <p>${E(city.excerpt)}</p>
    <p>Build Your Network connects ${E(city.name)}'s professional community by intent. Whether you are a founder seeking a co-founder, a freelancer finding clients, a professional changing careers, or an expert open to mentoring — set your intent and the platform surfaces the right people within your chosen radius. Both parties see each other's goals before the first message, making every introduction count.</p>
    <p>Free to join. Works in your browser. No app install required.</p>
  </div>
  <h2 class="section-h2">Who you will find in ${E(city.name)} on BYN</h2>
  <p class="section-sub">Every type of professional connection — filtered by what they actually want.</p>
  <div class="cards">
    <div class="card"><div class="card-icon">🤝</div><h3>Co-Founders &amp; Collaborators</h3><p>Founders and builders in ${E(city.name)} actively looking for complementary partners — technical, business, or creative — within your chosen radius.</p></div>
    <div class="card"><div class="card-icon">💼</div><h3>Freelancers &amp; Consultants</h3><p>Independent professionals in ${E(city.name)} open to new projects and clients. Filter by skill and intent to find the right fit.</p></div>
    <div class="card"><div class="card-icon">🎓</div><h3>Mentors &amp; Advisors</h3><p>Experienced operators in ${E(city.name)} who are open to advising. Filter by 'Open to Advising' intent to find the right guide for your stage.</p></div>
    <div class="card"><div class="card-icon">💰</div><h3>Investors</h3><p>Investors in ${E(city.name)} who have declared they are actively looking for early-stage deals. No cold introductions — both sides show intent upfront.</p></div>
  </div>
  <div class="eco-block">
    <h3>${E(city.name)} Startup Ecosystem</h3>
    <p>${E(city.excerpt)}</p>
    <div class="eco-meta">
      <span>📍 ${E(city.name)}, ${E(city.region)}</span>
      <span>🏭 ${E(city.ecosystem)}</span>
      <span>🏛 ${E(city.hubs)}</span>
    </div>
  </div>
  <div class="faq-section" id="faq">
    <h2 class="section-h2">Professional Networking in ${E(city.name)} — FAQ</h2>
    <p class="section-sub">Common questions from professionals looking to build meaningful connections in ${E(city.name)}.</p>
    <div itemscope itemtype="https://schema.org/FAQPage">${faqHtml}</div>
  </div>
  <div class="city-links">
    <h3>Networking in other ${E(regionLabel)} cities</h3>
    ${otherCityLinks}
  </div>
  <div class="page-links">
    <h3>More founder resources</h3>
    <a href="/networking-for-founders">Networking for Founders</a>
    <a href="/find-cofounders">How to Find a Co-Founder</a>
    <a href="/${E(city.hubPage)}">${E(city.hubLabel)}</a>
    <a href="/linkedin-alternative">LinkedIn Alternative</a>
    <a href="/linkedin-vs-byn">LinkedIn vs BYN</a>
    <a href="/meetup-alternative">Meetup Alternative</a>
    <a href="/best-networking-platform-for-founders">Best Networking Platform</a>
    <a href="/find-cofounders-${slug}">Find Co-founders in ${E(city.name)}</a>
    <a href="/founders-in-${slug}">Startup Founders in ${E(city.name)}</a>
    <a href="/startup-networking-${slug}">Startup Networking ${E(city.name)}</a>
  </div>
  <div class="cta-block">
    <h2>Start building your network in ${E(city.name)}</h2>
    <p>Join Build Your Network free. Declare your intent. Meet the right people. GPS-based discovery, no install required.</p>
    <a href="/signup" class="btn"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>Join Free — Network in ${E(city.name)}</a>
  </div>
</div>
<footer><p>&copy; 2026 <a href="/">BuildYourNetwork</a> &middot; <a href="/privacy">Privacy</a> &middot; <a href="/terms">Terms</a> &middot; <a href="mailto:support@buildyournetwork.online">Support</a></p></footer>
${COOKIE_BANNER_SNIPPET}
<script src="/js/ref-capture-simple.js" defer></script>
</body></html>`;
}

// ── GLOBAL CITY INTENT PAGE GENERATOR (US / EU) ───────────────────────────────
function globalCityIntentSchema(title, canonical, BASE, city, faqs, breadLabel, breadPath) {
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': [
    { '@type': 'WebPage', 'name': title, 'url': canonical, 'inLanguage': city.locale.replace('_','-'),
      'speakable': { '@type': 'SpeakableSpecification', 'cssSelector': ['.direct-answer'] },
      'breadcrumb': { '@type': 'BreadcrumbList', 'itemListElement': [
        { '@type': 'ListItem', 'position': 1, 'name': 'Home',      'item': BASE + '/' },
        { '@type': 'ListItem', 'position': 2, 'name': breadLabel,   'item': BASE + '/' + breadPath },
        { '@type': 'ListItem', 'position': 3, 'name': city.name,    'item': canonical }
      ]}
    },
    { '@type': 'FAQPage', 'mainEntity': faqs.map(f => ({ '@type': 'Question', 'name': f.q, 'acceptedAnswer': { '@type': 'Answer', 'text': f.a } })) },
    { '@type': 'SoftwareApplication', 'name': 'Build Your Network', 'url': BASE,
      'applicationCategory': 'BusinessApplication', 'operatingSystem': 'Android, Web',
      'offers': { '@type': 'Offer', 'price': '0', 'priceCurrency': city.currency }
    }
  ]});
}

function generateGlobalCityIntentPage(slug, city, BASE, pattern) {
  const E  = escHtml;
  const cn = city.name;
  const peerCities   = city.hubPage === 'startup-networking-us' ? US_CITIES : EU_CITIES;
  const regionLabel  = city.hubPage === 'startup-networking-us' ? 'US' : 'European';

  const configs = {
    'founders-in-': {
      title:    `Startup Founders in ${cn} — Connect & Collaborate | Build Your Network`,
      metaDesc: `Find and connect with startup founders in ${cn}. Build Your Network shows you founders actively building in ${cn}, ${city.region} — filtered by intent, skills, and proximity. Free to join.`,
      canonical: `${BASE}/founders-in-${slug}`,
      tag:      `${cn} Founders`,
      h1:       `Connect with Startup Founders in <span>${cn}</span>`,
      lead:     `Build Your Network surfaces startup founders in ${cn} who are actively building — filtered by what they're working on, what skills they need, and how close they are to you. No cold email, no noise.`,
      answerH2: `Who are the startup founders in ${cn}?`,
      answerP:  [`${cn} has a growing community of startup founders across ${city.ecosystem}. Key institutions supporting them include ${city.hubs}. ${city.excerpt}`,
                 `On Build Your Network, founders in ${cn} list their venture, their skills, and their current intent — whether they're looking for a co-founder, a mentor, or their first investor. You see exactly who is building what, before you send the first message.`],
      cards: [
        { icon: '🔍', h: 'Discover who\'s building',  p: `See founders in ${cn} filtered by industry, skills, and what they're working on right now.` },
        { icon: '🤝', h: 'Intent-based connection',   p: 'Both founders declare intent before connecting — no wasted meetings, no pitch spam.' },
        { icon: '📍', h: 'Location-aware discovery',  p: `Filter by distance within ${cn} for in-person co-working and collaboration.` },
      ],
      faqs: [
        { q: `How do I find startup founders in ${cn}?`, a: `Join Build Your Network free, enable location discovery, and set your radius to cover ${cn}. BYN shows you founders in ${cn} who are actively building and open to connections — filtered by intent, industry, and skills. No cold outreach needed.` },
        { q: `What are startup founders in ${cn} building?`, a: `${cn} founders are predominantly building in ${city.ecosystem}. ${city.excerpt} On Build Your Network, each founder lists their current project, skills, and intent — giving you full context before the first conversation.` },
        { q: `Is Build Your Network free for founders in ${cn}?`, a: `Yes. Build Your Network is free for founders in ${cn} — create a profile, set your intent, and discover other founders in your city at no cost. Premium plans unlock 200 daily connections, 20 priority messages a month, and seeing who wants to connect with you.` },
        { q: `How is BYN different from LinkedIn for finding founders in ${cn}?`, a: `LinkedIn shows you job titles and work history. BYN shows you what founders in ${cn} are actively building and what they need right now. Intent-based discovery means you connect with people who are looking for exactly what you offer.` },
        { q: `Can I find co-founders in ${cn} through Build Your Network?`, a: `Yes. Set your intent to "Looking for Co-founder" and BYN will surface founders in ${cn} with complementary skills who are also open to co-founding. Filter by technical vs business background, industry, and distance.` },
        { q: `Are there networking events for founders in ${cn}?`, a: `Build Your Network is always-on discovery — unlike event platforms, you can find and message founders in ${cn} any time, not just at scheduled meetups. Key startup hubs in ${cn} include ${city.hubs}.` },
      ],
      breadLabel: city.hubLabel, breadPath: city.hubPage,
      ctaH: `Join ${cn}'s Founder Community`, ctaP: 'Free to join. No app download required.',
    },
    'startup-founders-': {
      title:    `Startup Founder Community in ${cn} — Build Your Network`,
      metaDesc: `Join the startup founder community in ${cn}. Build Your Network connects founders, co-founders, mentors, and investors across ${cn}'s startup ecosystem. Free.`,
      canonical: `${BASE}/startup-founders-${slug}`,
      tag:      `${cn} Founder Community`,
      h1:       `${cn}'s <span>Startup Founder Community</span>`,
      lead:     `Build Your Network is the always-on community for startup founders in ${cn}. Connect with founders building in ${city.ecosystem}, find mentors who've done it before, and get in front of investors actively looking at ${cn} deals.`,
      answerH2: `What is the startup founder community in ${cn}?`,
      answerP:  [`${cn}'s startup ecosystem spans ${city.ecosystem}, supported by ${city.hubs}. ${city.excerpt}`,
                 `Build Your Network brings this community online — founders, mentors, and investors all on one platform, each declaring their intent so every connection is purposeful.`],
      cards: [
        { icon: '🏙️', h: `${cn} founder network`,    p: `Access the growing community of founders, operators, and builders in ${cn}'s startup ecosystem.` },
        { icon: '🎯', h: 'Intent-first community',   p: 'Every member declares what they need — co-founder, mentor, investor, or collaborator — before you connect.' },
        { icon: '📈', h: 'Mentors & investors',      p: `Meet ${cn}-based mentors who have scaled startups and investors actively deploying in the city.` },
      ],
      faqs: [
        { q: `What is the startup founder community in ${cn}?`, a: `${cn}'s startup founder community spans ${city.ecosystem}, backed by ${city.hubs}. Build Your Network is the platform where this community connects online — founders, mentors, and investors all in one place, with intent-based discovery that removes cold-outreach friction.` },
        { q: `How do I join the startup community in ${cn}?`, a: `Create a free profile on Build Your Network, set your location to ${cn}, and declare your intent. You'll immediately appear in discovery for other founders, mentors, and investors in ${cn} who are looking for what you offer.` },
        { q: `Are there angel investors in ${cn} on Build Your Network?`, a: `Yes. Investors in ${cn} use BYN to discover early-stage founders. They set their intent to "Angel Investing" — so when you filter by investor intent in ${cn}, you see exactly who is actively looking at new deals.` },
        { q: `What startup hubs and accelerators are in ${cn}?`, a: `Key startup infrastructure in ${cn} includes ${city.hubs}. ${city.excerpt}` },
        { q: `How is Build Your Network different from other startup communities in ${cn}?`, a: `Most startup communities are event-based or passive directories. BYN is active — every member declares their current intent, so you know who is open to co-founding, who is mentoring, and who is investing, right now.` },
        { q: `Is Build Your Network free for founders in ${cn}?`, a: `Yes. Free accounts include profile creation, intent setting, location-based discovery, and direct messaging. Premium plans unlock 200 daily connections, 20 priority messages a month, and seeing who wants to connect with you for faster introductions.` },
      ],
      breadLabel: city.hubLabel, breadPath: city.hubPage,
      ctaH: `Join ${cn}'s Startup Community`, ctaP: 'Free. No app download needed.',
    },
    'find-cofounders-': {
      title:    `Find a Co-Founder in ${cn} — Build Your Network`,
      metaDesc: `Find your co-founder in ${cn}. Build Your Network connects startup founders in ${cn} based on complementary skills and intent. Free to join. No install required.`,
      canonical: `${BASE}/find-cofounders-${slug}`,
      tag:      `Find Co-founders in ${cn}`,
      h1:       `Find Your <span>Co-Founder</span> in ${cn}`,
      lead:     `Build Your Network connects founders in ${cn} who are actively looking for a co-founder. Set your skills, declare your intent, and get surfaced to founders in ${cn} with complementary profiles — no cold email required.`,
      answerH2: `How to find a co-founder in ${cn}`,
      answerP:  [`The best co-founders come from warm connections in your ecosystem. ${cn} has a strong startup base across ${city.ecosystem}, supported by ${city.hubs}.`,
                 `Build Your Network makes co-founder discovery in ${cn} intent-driven: both parties declare they're looking for a co-founder before they are introduced. This filters out passive networkers and surfaces only founders who are actively building and ready to partner.`],
      cards: [
        { icon: '🧩', h: 'Skill-based discovery',      p: `Tell BYN your skills and what you're building. It surfaces co-founder candidates in ${cn} with complementary profiles.` },
        { icon: '🤝', h: 'Both sides declare intent', p: 'Co-founder introductions only happen when both founders have declared they\'re looking — no wasted conversations.' },
        { icon: '📍', h: `${cn} proximity filter`,    p: `Filter by distance within ${cn} to find co-founders you can meet in person for the early-stage work that matters.` },
      ],
      faqs: [
        { q: `How do I find a co-founder in ${cn}?`, a: `Join Build Your Network free, set your intent to "Looking for Co-founder", add your skills and startup description, and enable location discovery in ${cn}. BYN surfaces founders in ${cn} with complementary skills who are also looking for a co-founder. You can filter by distance — 10 km, 50 km, or 200 km.` },
        { q: `What skills should I look for in a co-founder in ${cn}?`, a: `The most common co-founder pairings in ${cn}'s ecosystem are technical + business (a developer and a GTM founder), or domain expert + operator. In ${cn}'s ${city.ecosystem} space, look for complementary expertise rather than duplicate skills. BYN lets you filter by skill category.` },
        { q: `Is it safe to connect with co-founders on Build Your Network?`, a: `Yes. Every BYN member has a verified profile with their intent, current project, and background visible before you connect. You can review their profile, see their skills and what they're building, and message them directly — all before any commitment.` },
        { q: `How long does it take to find a co-founder in ${cn} on BYN?`, a: `Most founders on BYN receive their first relevant co-founder introduction within 48 hours of setting up a complete profile. Response rates are higher than LinkedIn DMs because both parties have declared relevant intent before the connection request.` },
        { q: `Are there technical co-founders available in ${cn}?`, a: `Yes. ${cn} has a strong talent base across ${city.ecosystem}, and BYN has profiles from engineers, product managers, designers, and domain experts in the city. Filter by skill (engineering, product, design, finance, marketing) to find the right complement for your startup.` },
        { q: `What is Build Your Network and is it free?`, a: `Build Your Network (BYN) is a free intent-based networking platform for startup founders. Free accounts include profile creation, co-founder search, and direct messaging. Premium plans unlock 200 daily connections, 20 priority messages a month, and seeing who wants to connect with you.` },
      ],
      breadLabel: 'Find Co-founders', breadPath: 'find-cofounders',
      ctaH: `Find Your Co-Founder in ${cn}`, ctaP: 'Free. Works in your browser — no download needed.',
    },
    'startup-networking-': {
      title:    `Startup Networking in ${cn} — Connect with Founders | BYN`,
      metaDesc: `Startup networking in ${cn} — connect with founders, investors, and mentors in ${cn}'s startup ecosystem. Build Your Network is the free platform for startup networking in ${cn}, ${city.region}.`,
      canonical: `${BASE}/startup-networking-${slug}`,
      tag:      `Startup Networking · ${cn}`,
      h1:       `Startup Networking in <span>${cn}</span>`,
      lead:     `Build Your Network is the always-on startup networking platform for ${cn}. Meet founders, investors, and mentors in ${cn}'s ecosystem without waiting for the next event. Discover people based on intent, not job title.`,
      answerH2: `How startup networking works in ${cn}`,
      answerP:  [`${cn}'s startup ecosystem is built on ${city.ecosystem}, powered by institutions like ${city.hubs}. ${city.excerpt}`,
                 `Traditional startup networking in ${cn} is event-dependent — pitch nights, demo days, accelerator cohorts. Build Your Network makes it always-on: discover and message founders, investors, and mentors in ${cn} any day, filtered by what they're actively looking for.`],
      cards: [
        { icon: '🌐', h: 'Always-on networking',     p: `Meet founders and investors in ${cn} any time — not just at scheduled events.` },
        { icon: '🎯', h: 'Intent before connection', p: 'See what each person is open to before you reach out — co-founding, investing, advising, or collaborating.' },
        { icon: '🏙️', h: `${cn} ecosystem access`,  p: `GPS-based discovery surfaces people in ${cn} within your chosen radius — 10 km to 200 km.` },
      ],
      faqs: [
        { q: `How do I do startup networking in ${cn}?`, a: `Join Build Your Network free, set your location to ${cn}, and declare your intent. BYN immediately surfaces people in ${cn} who fit your intent — no event required, no cold email.` },
        { q: `What startup networking events happen in ${cn}?`, a: `${cn} has regular startup events through ${city.hubs}. Beyond events, Build Your Network provides always-on networking — you can discover and connect with founders, investors, and mentors in ${cn} any day of the week.` },
        { q: `How do I meet angel investors through startup networking in ${cn}?`, a: `On Build Your Network, investors in ${cn} set their intent to "Angel Investing". Filter by investor intent in your city radius and you'll see exactly which investors in ${cn} are actively looking at new investments — and you can message them directly.` },
        { q: `Is Build Your Network better than LinkedIn for startup networking in ${cn}?`, a: `For startup-specific networking, yes. LinkedIn shows past jobs; BYN shows current intent. Every member in ${cn} on BYN has declared what they need right now — co-founder, mentor, investor, or collaborator — making connections significantly more likely to convert.` },
        { q: `How do I find mentors for my startup in ${cn}?`, a: `On BYN, mentors in ${cn} set their intent to "Open to Advising". Filter by mentor intent and your city to see exactly who is available. ${cn} has experienced operators across ${city.ecosystem} — many of whom actively mentor early-stage founders via BYN.` },
        { q: `Is Build Your Network free for startup networking in ${cn}?`, a: `Yes. Build Your Network is free — create a profile, set your intent, and start connecting with founders, investors, and mentors in ${cn} at no cost. Premium plans unlock 200 daily connections, 20 priority messages a month, and seeing who wants to connect with you.` },
      ],
      breadLabel: 'Networking for Founders', breadPath: 'networking-for-founders',
      ctaH: `Start Networking in ${cn}`, ctaP: 'Free. No install required.',
    },
  };

  const cfg = configs[pattern];
  if (!cfg) return '';

  const faqHtml = cfg.faqs.map(f => `
      <details class="faq" itemscope itemprop="mainEntity" itemtype="https://schema.org/Question">
        <summary itemprop="name">${E(f.q)}</summary>
        <div itemprop="acceptedAnswer" itemscope itemtype="https://schema.org/Answer"><p itemprop="text">${E(f.a)}</p></div>
      </details>`).join('');

  const schema = globalCityIntentSchema(cfg.title, cfg.canonical, BASE, city, cfg.faqs, cfg.breadLabel, cfg.breadPath);

  const head = `
  <title>${E(cfg.title)}</title>
  <link rel="canonical" href="${E(cfg.canonical)}">
  <meta name="description" content="${E(cfg.metaDesc)}">
  <meta name="robots" content="index, follow, max-snippet:-1, max-image-preview:large">
  <meta name="geo.region" content="${E(city.geoRegion)}">
  <meta name="geo.placename" content="${E(cn)}">
  <meta property="og:type" content="website"><meta property="og:url" content="${E(cfg.canonical)}">
  <meta property="og:title" content="${E(cfg.title)}"><meta property="og:description" content="${E(cfg.metaDesc)}">
  <meta property="og:image" content="${BASE}/assets/logo.png">
  <meta property="og:site_name" content="Build Your Network"><meta property="og:locale" content="${E(city.locale)}">
  <meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${E(cfg.title)}">
  <meta name="twitter:description" content="${E(cfg.metaDesc)}"><meta name="twitter:image" content="${BASE}/assets/logo.png">
  <meta name="twitter:site" content="@buildyournetwork">
  <script type="application/ld+json">${schema}</script>`;

  const body = `
<div class="wrap">
  <p class="bc"><a href="/">Home</a> › <a href="/${cfg.breadPath}">${E(cfg.breadLabel)}</a> › ${E(cn)}</p>
  <span class="tag">${E(cfg.tag)}</span>
  <h1>${cfg.h1}</h1>
  <p class="lead">${E(cfg.lead)}</p>
  <div class="cta-row">
    <a href="/signup" class="btn-p">Join Free in ${E(cn)}</a>
    <a href="#faq" class="btn-s">How it works</a>
  </div>
  <div class="answer-block">
    <h2>${E(cfg.answerH2)}</h2>
    ${cfg.answerP.map(p => `<p>${E(p)}</p>`).join('')}
  </div>
  <div class="sh2">${E(cfg.cards[0].h)}, ${E(cfg.cards[1].h)}, and more</div>
  <p class="sub">Built for ${E(cn)}'s founder ecosystem</p>
  <div class="cards">
    ${cfg.cards.map(c => `<div class="card"><div class="card-icon">${c.icon}</div><h3>${E(c.h)}</h3><p>${E(c.p)}</p></div>`).join('')}
  </div>
  <div id="faq" class="faq-sec" itemscope itemtype="https://schema.org/FAQPage">
    <h2 class="sh2">Frequently Asked Questions</h2>
    <p class="sub" style="margin-bottom:20px">About startup networking in ${E(cn)}</p>
    ${faqHtml}
  </div>
  <div class="city-pills">
    <h3>Other startup cities in ${regionLabel === 'US' ? 'the United States' : 'Europe'}</h3>
    ${otherCityPills(slug, pattern, peerCities)}
  </div>
  <div class="rel-links">
    <h3>Related pages</h3>
    <a href="/networking-in-${slug}">Networking in ${E(cn)}</a>
    <a href="/founders-in-${slug}">Founders in ${E(cn)}</a>
    <a href="/find-cofounders-${slug}">Find Co-founders in ${E(cn)}</a>
    <a href="/startup-founders-${slug}">Startup Founders ${E(cn)}</a>
    <a href="/startup-networking-${slug}">Startup Networking ${E(cn)}</a>
    <a href="/networking-for-founders">Networking for Founders</a>
    <a href="/find-cofounders">Find Co-founders</a>
    <a href="/${E(city.hubPage)}">${E(city.hubLabel)}</a>
    <a href="/linkedin-alternative">LinkedIn Alternative</a>
    <a href="/linkedin-vs-byn">LinkedIn vs BYN</a>
    <a href="/best-networking-platform-for-founders">Best Networking Platform</a>
    <a href="/meetup-alternative">Meetup Alternative</a>
  </div>
  <div class="cta-block">
    <h2>${E(cfg.ctaH)}</h2>
    <p>${E(cfg.ctaP)}</p>
    <a href="/signup" class="btn">Get Started — Free</a>
  </div>
</div>`;

  return cityPageShell(head, body, BASE);
}

// ── HUB PAGE GENERATOR (US / EU) ─────────────────────────────────────────────
function generateHubPage(region, cities, BASE) {
  const E = escHtml;
  const isUS   = region === 'us';
  const title  = isUS ? 'Startup Networking in the United States — Build Your Network' : 'Startup Networking in Europe — Build Your Network';
  const metaDesc = isUS
    ? 'Connect with startup founders, co-founders, mentors, and investors across the United States. Build Your Network is the free intent-based platform for US startup networking.'
    : 'Connect with startup founders, co-founders, mentors, and investors across Europe. Build Your Network is the free intent-based platform for European startup networking.';
  const canonical = `${BASE}/${isUS ? 'startup-networking-us' : 'startup-networking-europe'}`;
  const h1label   = isUS ? 'United States' : 'Europe';
  const geoRegion = isUS ? 'US' : 'EU';
  const locale    = isUS ? 'en_US' : 'en_GB';
  const currency  = isUS ? 'USD' : 'EUR';

  const cityLinks = Object.entries(cities).map(([s, c]) =>
    `<a href="/networking-in-${s}">${E(c.name)}</a>`).join('\n    ');
  const intentLinks = Object.entries(cities).flatMap(([s, c]) => [
    `<a href="/founders-in-${s}">Founders in ${E(c.name)}</a>`,
    `<a href="/startup-networking-${s}">Networking in ${E(c.name)}</a>`,
  ]).join('\n    ');

  const faqs = isUS ? [
    { q: 'What is the best networking platform for startup founders in the US?', a: 'Build Your Network (BYN) is a free intent-based networking platform for startup founders in the United States. Unlike LinkedIn, BYN is built specifically for founder discovery — every member declares their current intent (co-founder search, angel investing, mentoring) so every connection is purposeful. Available across San Francisco, New York, Austin, Boston, Seattle, Los Angeles, Chicago, Miami, Denver, and Atlanta.' },
    { q: 'How do I find a co-founder in the United States?', a: 'Join Build Your Network free, set your intent to "Looking for Co-founder", and enable location discovery. BYN surfaces founders across US cities with complementary skills who are actively seeking co-founders. Filter by city, distance, skills, and industry to find your fit.' },
    { q: 'Is Build Your Network available across the United States?', a: 'Yes. Build Your Network is available in all US cities. The platform uses GPS-based discovery — so whether you are in San Francisco, New York, Austin, Boston, or any other city, you can discover founders, mentors, and investors within your chosen radius.' },
    { q: 'How is BYN different from LinkedIn for US startup networking?', a: 'LinkedIn shows professional history. BYN shows current intent — what each founder is building and what they need right now. This intent-based discovery dramatically increases the quality and conversion rate of networking connections for US founders.' },
    { q: 'Is Build Your Network free for US founders?', a: 'Yes. Build Your Network is free for founders across the United States — including 30 daily connection requests, GPS-based discovery, and direct messaging. Premium plans unlock 200 daily connections, 20 priority messages a month, and seeing who wants to connect with you.' },
  ] : [
    { q: 'What is the best networking platform for startup founders in Europe?', a: 'Build Your Network (BYN) is a free intent-based networking platform for startup founders across Europe. Unlike LinkedIn, BYN is built specifically for founder discovery — every member declares their current intent (co-founder search, angel investing, mentoring) so every connection is purposeful. Available across London, Berlin, Amsterdam, Stockholm, Paris, Dublin, Barcelona, Helsinki, and Zurich.' },
    { q: 'How do I find a co-founder in Europe?', a: 'Join Build Your Network free, set your intent to "Looking for Co-founder", and enable location discovery. BYN surfaces founders across European cities with complementary skills who are actively seeking co-founders. Filter by city, distance, skills, and industry.' },
    { q: 'Is Build Your Network available across Europe?', a: 'Yes. Build Your Network is available in all major European startup cities. The platform uses GPS-based discovery — so whether you are in London, Berlin, Paris, Amsterdam, Stockholm, or Dublin, you can discover founders, mentors, and investors within your chosen radius.' },
    { q: 'How is BYN different from LinkedIn for European startup networking?', a: 'LinkedIn shows professional history. BYN shows current intent — what each founder is building and what they need right now. This intent-based approach dramatically increases the quality and conversion rate of networking connections for European founders.' },
    { q: 'Is Build Your Network free for European founders?', a: 'Yes. Build Your Network is free for founders across Europe — including 30 daily connection requests, GPS-based discovery, and direct messaging. Premium plans unlock 200 daily connections, 20 priority messages a month, and seeing who wants to connect with you.' },
  ];

  const faqJsonLd = JSON.stringify({ '@context': 'https://schema.org', '@graph': [
    { '@type': 'WebPage', 'name': title, 'url': canonical, 'description': metaDesc, 'inLanguage': locale.replace('_','-'),
      'breadcrumb': { '@type': 'BreadcrumbList', 'itemListElement': [
        { '@type': 'ListItem', 'position': 1, 'name': 'Home', 'item': BASE + '/' },
        { '@type': 'ListItem', 'position': 2, 'name': title,  'item': canonical }
      ]}
    },
    { '@type': 'FAQPage', 'mainEntity': faqs.map(f => ({ '@type': 'Question', 'name': f.q, 'acceptedAnswer': { '@type': 'Answer', 'text': f.a } })) },
    { '@type': 'SoftwareApplication', 'name': 'Build Your Network', 'url': BASE,
      'applicationCategory': 'BusinessApplication', 'operatingSystem': 'Android, Web',
      'offers': { '@type': 'Offer', 'price': '0', 'priceCurrency': currency }
    }
  ]});

  const faqHtml = faqs.map(f => `
    <details class="faq-item" itemscope itemprop="mainEntity" itemtype="https://schema.org/Question">
      <summary itemprop="name">${E(f.q)}</summary>
      <div itemprop="acceptedAnswer" itemscope itemtype="https://schema.org/Answer"><p itemprop="text">${E(f.a)}</p></div>
    </details>`).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="theme-color" content="#0F766E">
  <title>${E(title)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&display=swap" rel="stylesheet">
  <link rel="icon" href="/assets/logo.png" type="image/png">
  <link rel="canonical" href="${E(canonical)}">
  <meta name="description" content="${E(metaDesc)}">
  <meta name="robots" content="index, follow, max-snippet:-1, max-image-preview:large">
  <meta name="geo.region" content="${E(geoRegion)}">
  <meta property="og:type" content="website"><meta property="og:url" content="${E(canonical)}">
  <meta property="og:title" content="${E(title)}"><meta property="og:description" content="${E(metaDesc)}">
  <meta property="og:image" content="${BASE}/assets/logo.png">
  <meta property="og:site_name" content="Build Your Network"><meta property="og:locale" content="${E(locale)}">
  <meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${E(title)}">
  <meta name="twitter:description" content="${E(metaDesc)}"><meta name="twitter:image" content="${BASE}/assets/logo.png">
  <script type="application/ld+json">${faqJsonLd}</script>
  <style>
    :root{--bg:#FFF4EC;--bg2:#FDE8D7;--card:#fff;--primary:#0F766E;--hl:#CCFBF1;--text:#1F2937;--muted:#6B7280;--dim:#9CA3AF}
    *{margin:0;padding:0;box-sizing:border-box}html{scroll-behavior:smooth}
    body{font-family:'Inter',-apple-system,sans-serif;background:var(--bg);color:var(--text);line-height:1.6;-webkit-font-smoothing:antialiased}
    nav{position:fixed;top:0;left:0;right:0;z-index:100;background:rgba(255,244,236,.95);backdrop-filter:blur(20px);border-bottom:1px solid rgba(253,232,215,.6)}
    .nav-inner{max-width:1100px;margin:0 auto;padding:14px 24px;display:flex;align-items:center;justify-content:space-between}
    .logo{font-weight:800;font-size:18px;color:var(--primary);text-decoration:none;display:inline-flex;align-items:center;gap:8px}
    .logo img{width:26px;height:26px;border-radius:6px}.nav-cta{background:var(--primary);color:#fff;padding:9px 18px;border-radius:8px;font-weight:600;font-size:13px;text-decoration:none}
    .wrap{max-width:900px;margin:0 auto;padding:100px 24px 80px}
    .tag{display:inline-block;background:var(--hl);color:var(--primary);font-size:12px;font-weight:600;padding:4px 12px;border-radius:100px;margin-bottom:16px;letter-spacing:.02em;text-transform:uppercase}
    h1{font-size:clamp(28px,4.5vw,46px);font-weight:800;line-height:1.15;letter-spacing:-1px;margin-bottom:18px}h1 span{color:var(--primary)}
    .lead{font-size:18px;color:var(--muted);line-height:1.7;margin-bottom:36px;max-width:700px}
    .cta-row{display:flex;gap:12px;flex-wrap:wrap;margin-bottom:56px}
    .btn-p{display:inline-flex;align-items:center;gap:8px;padding:14px 28px;background:var(--primary);color:#fff;text-decoration:none;border-radius:10px;font-weight:600;font-size:15px}
    .btn-s{display:inline-flex;align-items:center;gap:8px;padding:14px 24px;color:var(--primary);text-decoration:none;border-radius:10px;font-weight:600;font-size:15px;border:2px solid var(--primary)}
    .ql{background:#f0fdf9;border-left:4px solid var(--primary);border-radius:0 12px 12px 0;padding:18px 22px;margin-bottom:56px;font-size:15px;line-height:1.75}
    .ql strong{color:var(--primary)}
    .sh2{font-size:clamp(20px,3vw,30px);font-weight:800;letter-spacing:-.5px;margin-bottom:8px}
    .sub{font-size:15px;color:var(--muted);margin-bottom:28px}
    .city-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:12px;margin-bottom:56px}
    .city-card{background:var(--card);border:1px solid var(--bg2);border-radius:14px;padding:18px;text-decoration:none;color:var(--text);transition:box-shadow .15s}
    .city-card:hover{box-shadow:0 4px 18px rgba(15,118,110,.1)}
    .city-card h3{font-size:15px;font-weight:700;margin-bottom:4px;color:var(--primary)}
    .city-card p{font-size:12px;color:var(--muted);line-height:1.5}
    .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px;margin-bottom:56px}
    .card{background:var(--card);border:1px solid var(--bg2);border-radius:16px;padding:22px}
    .card-icon{font-size:26px;margin-bottom:10px}.card h3{font-size:15px;font-weight:700;margin-bottom:6px}.card p{font-size:13px;color:var(--muted);line-height:1.55}
    details.faq-item{border:1px solid var(--bg2);border-radius:12px;margin-bottom:10px;overflow:hidden}
    details.faq-item summary{padding:18px 20px;font-weight:600;font-size:15px;cursor:pointer;list-style:none;display:flex;justify-content:space-between;align-items:center;background:var(--card)}
    details.faq-item summary::-webkit-details-marker{display:none}
    details.faq-item summary::after{content:'+';font-size:20px;color:var(--primary);font-weight:400;flex-shrink:0;margin-left:12px}
    details[open].faq-item summary::after{content:'−'}
    details.faq-item div{padding:0 20px 18px;background:var(--card);font-size:14px;color:var(--muted);line-height:1.7}
    .intent-grid{background:var(--bg2);border-radius:16px;padding:24px;margin-bottom:48px}
    .intent-grid h3{font-size:14px;font-weight:700;margin-bottom:12px}
    .intent-grid a{display:inline-block;background:var(--card);color:var(--primary);text-decoration:none;font-size:13px;font-weight:500;padding:5px 12px;border-radius:8px;margin:3px;border:1px solid rgba(15,118,110,.15)}
    .cta-block{background:var(--primary);border-radius:20px;padding:44px 36px;text-align:center;color:#fff;margin-bottom:60px}
    .cta-block h2{font-size:clamp(18px,3vw,26px);font-weight:800;margin-bottom:10px}
    .cta-block p{font-size:15px;opacity:.85;margin-bottom:22px}
    .cta-block .btn{display:inline-flex;align-items:center;gap:8px;padding:13px 26px;background:#fff;color:var(--primary);text-decoration:none;border-radius:10px;font-weight:700;font-size:15px}
    footer{border-top:1px solid var(--bg2);padding:28px 24px;text-align:center;font-size:13px;color:var(--dim)}
    footer a{color:var(--primary);text-decoration:none}
    @media(max-width:640px){.wrap{padding:80px 16px 60px}.cta-block{padding:28px 16px}}
  </style>
</head>
<body>
<nav><div class="nav-inner">
  <a href="/" class="logo"><img src="/assets/logo.png" alt="Build Your Network" loading="lazy">BuildYourNetwork</a>
  <a href="/signup" class="nav-cta">Join Free</a>
</div></nav>
<div class="wrap">
  <span class="tag">Startup Networking · ${E(h1label)}</span>
  <h1>Startup Networking in <span>${E(h1label)}</span></h1>
  <p class="lead">${isUS
    ? 'Build Your Network connects startup founders, co-founders, mentors, and investors across the United States — with GPS-based intent discovery in every major US tech city. Free to join. No install required.'
    : 'Build Your Network connects startup founders, co-founders, mentors, and investors across Europe — with GPS-based intent discovery in every major European startup hub. Free to join. No install required.'
  }</p>
  <div class="cta-row">
    <a href="/signup" class="btn-p">Join Free — Start Networking</a>
    <a href="#cities" class="btn-s">Browse Cities</a>
  </div>

  <div class="ql">
    <p><strong>Build Your Network (BYN)</strong> is the free intent-based networking platform for startup founders ${isUS ? 'across the United States' : 'across Europe'}. Unlike LinkedIn, every member declares their current intent — co-founder search, angel investing, mentoring, or collaboration — so every introduction is purposeful. GPS-based discovery works within any city radius from 10 km to 200 km. No app install required.</p>
  </div>

  <h2 class="sh2" id="cities">${E(h1label)} Startup Cities</h2>
  <p class="sub">Discover founders, investors, and mentors in these cities.</p>
  <div class="city-grid">
    ${Object.entries(cities).map(([s, c]) => `
    <a href="/networking-in-${s}" class="city-card">
      <h3>${E(c.name)}</h3>
      <p>${E(c.ecosystem.split(',').slice(0,2).join(','))}</p>
    </a>`).join('')}
  </div>

  <h2 class="sh2">Why Build Your Network for ${E(h1label)} Startup Networking</h2>
  <p class="sub">Three things that make BYN different.</p>
  <div class="cards">
    <div class="card"><div class="card-icon">🎯</div><h3>Intent-based discovery</h3><p>Every member declares what they're actively looking for — co-founder, investor, mentor, or collaborator. You connect with intent, not cold messages.</p></div>
    <div class="card"><div class="card-icon">📍</div><h3>GPS city discovery</h3><p>Filter by radius — 10 km, 50 km, or 200 km — to find founders you can actually meet. Works in every ${E(h1label)} city on this page.</p></div>
    <div class="card"><div class="card-icon">🆓</div><h3>Free to start</h3><p>30 daily connections, GPS discovery, direct messaging, and full profile — all free. No credit card, no install required.</p></div>
  </div>

  <div class="intent-grid">
    <h3>Browse by city and intent</h3>
    ${intentLinks}
  </div>

  <div class="faq-sec" id="faq" itemscope itemtype="https://schema.org/FAQPage">
    <h2 class="sh2">Frequently Asked Questions</h2>
    <p class="sub" style="margin-bottom:20px">Startup networking ${isUS ? 'in the United States' : 'in Europe'}</p>
    ${faqHtml}
  </div>

  <div class="cta-block">
    <h2>Start networking with founders ${isUS ? 'across the US' : 'across Europe'}</h2>
    <p>Free. GPS-based. No install. Works in every major ${E(h1label)} startup city.</p>
    <a href="/signup" class="btn">Join Free — Find Founders</a>
  </div>
</div>
<footer><p>&copy; 2026 <a href="/">Build Your Network</a> &middot; <a href="/privacy">Privacy</a> &middot; <a href="/terms">Terms</a> &middot; <a href="mailto:support@buildyournetwork.online">Support</a></p></footer>
${COOKIE_BANNER_SNIPPET}
<script src="/js/ref-capture-simple.js" defer></script>
</body></html>`;
}

// Bangalore → Bengaluru canonical redirect
app.get('/networking-in-bangalore',    (req, res) => res.redirect(301, '/networking-in-bengaluru'));
app.get('/founders-in-bangalore',      (req, res) => res.redirect(301, '/founders-in-bengaluru'));
app.get('/startup-founders-bangalore', (req, res) => res.redirect(301, '/startup-founders-bengaluru'));
app.get('/find-cofounders-bangalore',  (req, res) => res.redirect(301, '/find-cofounders-bengaluru'));
app.get('/startup-networking-bangalore',(req,res) => res.redirect(301, '/startup-networking-bengaluru'));

// ── PHASE 3 — 4 additional city-intent route patterns ────────────────────────

function makeCityRoute(pattern, pageViews) {
  return (req, res) => {
    const BASE = process.env.BASE_URL || 'https://buildyournetwork.online';
    const raw  = req.params.city || '';
    const slug = raw.toLowerCase().replace(/[^a-z]/g, '');
    const indiaCity  = CITIES[slug];
    const globalCity = US_CITIES[slug] || EU_CITIES[slug];
    const city = indiaCity || globalCity;
    if (!city) return res.status(404).json({ error: 'Not found' });
    const pageSlug = pattern + slug;
    seoPageViews.set(pageSlug, (seoPageViews.get(pageSlug) || 0) + 1);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('Vary', 'Accept-Encoding');
    res.send(undashHtml(indiaCity
      ? generateCityIntentPage(slug, city, BASE, pattern)
      : generateGlobalCityIntentPage(slug, city, BASE, pattern)));
  };
}

function cityIntentSchema(title, canonical, BASE, city, faqs, breadLabel, breadPath) {
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage', 'name': title, 'url': canonical,
        'inLanguage': 'en-IN',
        'speakable': { '@type': 'SpeakableSpecification', 'cssSelector': ['.direct-answer'] },
        'breadcrumb': {
          '@type': 'BreadcrumbList',
          'itemListElement': [
            { '@type': 'ListItem', 'position': 1, 'name': 'Home',          'item': BASE + '/' },
            { '@type': 'ListItem', 'position': 2, 'name': breadLabel,       'item': BASE + '/' + breadPath },
            { '@type': 'ListItem', 'position': 3, 'name': city.name,        'item': canonical }
          ]
        }
      },
      {
        '@type': 'FAQPage',
        'mainEntity': faqs.map(f => ({ '@type': 'Question', 'name': f.q, 'acceptedAnswer': { '@type': 'Answer', 'text': f.a } }))
      },
      {
        '@type': 'SoftwareApplication', 'name': 'Build Your Network', 'url': BASE,
        'applicationCategory': 'BusinessApplication', 'operatingSystem': 'Android, Web',
        'offers': { '@type': 'Offer', 'price': '0', 'priceCurrency': 'INR' }
      }
    ]
  });
}

function otherCityPills(slug, pattern, cities) {
  return Object.keys(cities).filter(k => k !== slug)
    .map(k => `<a href="/${pattern}${k}" class="city-pill">${escHtml(cities[k].name)}</a>`).join('');
}

const COOKIE_BANNER_SNIPPET = `<div id="byn-ck" style="display:none;position:fixed;bottom:0;left:0;right:0;z-index:9000;background:#fff;border-top:1px solid #e2e8f0;box-shadow:0 -2px 16px rgba(0,0,0,.08)"><div style="max-width:900px;margin:0 auto;padding:14px 20px;display:flex;align-items:center;gap:14px;flex-wrap:wrap"><p style="flex:1;font-size:13px;color:#475569;margin:0;line-height:1.5">We use analytics cookies to improve your experience. <a href="/privacy" style="color:#0F766E;text-decoration:underline">Privacy Policy</a></p><div style="display:flex;gap:8px;flex-shrink:0"><button id="byn-ck-d" style="padding:8px 16px;border-radius:8px;border:1.5px solid #e2e8f0;background:#fff;color:#475569;font-size:13px;font-weight:600;cursor:pointer;font-family:inherit">Decline</button><button id="byn-ck-a" style="padding:8px 16px;border-radius:8px;border:none;background:#0F766E;color:#fff;font-size:13px;font-weight:600;cursor:pointer;font-family:inherit">Accept</button></div></div></div>
<script src="/js/cookie-consent.js" defer></script>`;

const CITY_PAGE_CSS = `
    :root{--bg:#FFF4EC;--bg2:#FDE8D7;--card:#fff;--primary:#0F766E;--hl:#CCFBF1;--text:#1F2937;--muted:#6B7280;--dim:#9CA3AF}
    *{margin:0;padding:0;box-sizing:border-box}html{scroll-behavior:smooth}
    body{font-family:'Inter',-apple-system,sans-serif;background:var(--bg);color:var(--text);line-height:1.6;-webkit-font-smoothing:antialiased}
    nav{position:fixed;top:0;left:0;right:0;z-index:100;background:rgba(255,244,236,.95);backdrop-filter:blur(20px);border-bottom:1px solid rgba(253,232,215,.6)}
    .nav-inner{max-width:1100px;margin:0 auto;padding:14px 24px;display:flex;align-items:center;justify-content:space-between}
    .logo{font-weight:800;font-size:18px;color:var(--primary);text-decoration:none;display:inline-flex;align-items:center;gap:8px}
    .logo img{width:26px;height:26px;border-radius:6px}
    .nav-cta{background:var(--primary);color:#fff;padding:9px 18px;border-radius:8px;font-weight:600;font-size:13px;text-decoration:none}
    .wrap{max-width:860px;margin:0 auto;padding:100px 24px 80px}
    .bc{font-size:13px;color:var(--dim);margin-bottom:32px}.bc a{color:var(--primary);text-decoration:none}
    .tag{display:inline-block;background:var(--hl);color:var(--primary);font-size:12px;font-weight:600;padding:4px 12px;border-radius:100px;margin-bottom:16px;letter-spacing:.02em;text-transform:uppercase}
    h1{font-size:clamp(28px,4.5vw,44px);font-weight:800;line-height:1.15;letter-spacing:-1px;margin-bottom:20px}h1 span{color:var(--primary)}
    .lead{font-size:18px;color:var(--muted);line-height:1.7;margin-bottom:36px;max-width:680px}
    .cta-row{display:flex;gap:12px;flex-wrap:wrap;margin-bottom:60px}
    .btn-p{display:inline-flex;align-items:center;gap:8px;padding:14px 28px;background:var(--primary);color:#fff;text-decoration:none;border-radius:10px;font-weight:600;font-size:15px}
    .btn-s{display:inline-flex;align-items:center;gap:8px;padding:14px 24px;color:var(--primary);text-decoration:none;border-radius:10px;font-weight:600;font-size:15px;border:2px solid var(--primary)}
    .answer-block{background:var(--card);border-left:4px solid var(--primary);border-radius:0 12px 12px 0;padding:24px 28px;margin-bottom:56px}
    .answer-block h2{font-size:17px;font-weight:700;margin-bottom:10px}
    .answer-block p{font-size:15px;color:var(--muted);line-height:1.7;margin-bottom:8px}.answer-block p:last-child{margin-bottom:0}
    .sh2{font-size:clamp(20px,3vw,28px);font-weight:800;letter-spacing:-.5px;margin-bottom:8px}
    .sub{font-size:15px;color:var(--muted);margin-bottom:28px}
    .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px;margin-bottom:56px}
    .card{background:var(--card);border:1px solid var(--bg2);border-radius:16px;padding:22px}
    .card-icon{font-size:26px;margin-bottom:10px}.card h3{font-size:15px;font-weight:700;margin-bottom:6px}
    .card p{font-size:13px;color:var(--muted);line-height:1.55}
    details.faq{border:1px solid var(--bg2);border-radius:12px;margin-bottom:10px;overflow:hidden}
    details.faq summary{padding:18px 20px;font-weight:600;font-size:15px;cursor:pointer;list-style:none;display:flex;justify-content:space-between;align-items:center;background:var(--card)}
    details.faq summary::-webkit-details-marker{display:none}
    details.faq summary::after{content:'+';font-size:20px;color:var(--primary);font-weight:400;flex-shrink:0;margin-left:12px}
    details[open].faq summary::after{content:'−'}
    details.faq div{padding:0 20px 18px;background:var(--card);font-size:14px;color:var(--muted);line-height:1.7}
    .faq-sec{margin-bottom:56px}
    .city-pills{background:var(--bg2);border-radius:16px;padding:24px;margin-bottom:48px}
    .city-pills h3{font-size:14px;font-weight:700;margin-bottom:12px}
    .city-pill{display:inline-block;background:var(--card);color:var(--primary);text-decoration:none;font-size:13px;font-weight:500;padding:5px 12px;border-radius:8px;margin:3px;border:1px solid rgba(15,118,110,.15)}
    .rel-links{background:var(--card);border:1px solid var(--bg2);border-radius:16px;padding:24px;margin-bottom:48px}
    .rel-links h3{font-size:14px;font-weight:700;margin-bottom:12px}
    .rel-links a{display:inline-block;color:var(--primary);text-decoration:none;font-size:13px;font-weight:500;padding:5px 12px;border-radius:8px;margin:3px;background:var(--bg);border:1px solid var(--bg2)}
    .cta-block{background:var(--primary);border-radius:20px;padding:44px 36px;text-align:center;color:#fff;margin-bottom:60px}
    .cta-block h2{font-size:clamp(18px,3vw,26px);font-weight:800;margin-bottom:10px}
    .cta-block p{font-size:15px;opacity:.85;margin-bottom:22px}
    .cta-block .btn{display:inline-flex;align-items:center;gap:8px;padding:13px 26px;background:#fff;color:var(--primary);text-decoration:none;border-radius:10px;font-weight:700;font-size:15px}
    footer{border-top:1px solid var(--bg2);padding:28px 24px;text-align:center;font-size:13px;color:var(--dim)}
    footer a{color:var(--primary);text-decoration:none}
    @media(max-width:640px){.wrap{padding:80px 16px 60px}.cta-block{padding:28px 16px}}`;

function cityPageShell(head, body, BASE) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  ${head}
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&display=swap" rel="stylesheet">
  <link rel="icon" href="/assets/logo.png" type="image/png">
  <style>${CITY_PAGE_CSS}</style>
</head>
<body>
<nav><div class="nav-inner">
  <a href="/" class="logo"><img src="/assets/logo.png" alt="Build Your Network" loading="lazy">BuildYourNetwork</a>
  <a href="/signup" class="nav-cta">Join Free</a>
</div></nav>
${body}
<footer><p>&copy; 2026 <a href="/">Build Your Network</a> &middot; <a href="/privacy">Privacy</a> &middot; <a href="/terms">Terms</a> &middot; <a href="mailto:support@buildyournetwork.online">Support</a></p></footer>
${COOKIE_BANNER_SNIPPET}
<script src="/js/ref-capture-simple.js" defer></script>
</body></html>`;
}

function generateCityIntentPage(slug, city, BASE, pattern) {
  const E = escHtml;
  const cn = city.name;

  const configs = {
    'founders-in-': {
      title:    `Startup Founders in ${cn} — Connect & Collaborate | Build Your Network`,
      metaDesc: `Find and connect with startup founders in ${cn}. Build Your Network shows you founders actively building in ${cn}, ${city.state} — filtered by intent, skills, and proximity. Free to join.`,
      canonical: `${BASE}/founders-in-${slug}`,
      tag:      `${cn} Founders`,
      h1:       `Connect with Startup Founders in <span>${cn}</span>`,
      lead:     `Build Your Network surfaces startup founders in ${cn} who are actively building — filtered by what they're working on, what skills they need, and how close they are to you. No cold email, no noise.`,
      answerH2: `Who are the startup founders in ${cn}?`,
      answerP:  [`${cn} has a growing community of startup founders across ${city.ecosystem}. Key institutions supporting them include ${city.hubs}. ${city.excerpt}`,
                 `On Build Your Network, founders in ${cn} list their venture, their skills, and their current intent — whether they're looking for a co-founder, a mentor, or their first investor. You see exactly who is building what, before you send the first message.`],
      cards: [
        { icon: '🔍', h: 'Discover who\'s building',   p: `See founders in ${cn} filtered by industry, skills, and what they're working on right now.` },
        { icon: '🤝', h: 'Intent-based connection',    p: 'Both founders declare intent before connecting — no wasted meetings, no pitch spam.' },
        { icon: '📍', h: 'Location-aware discovery',   p: `Filter by distance within ${cn} for in-person co-working and collaboration.` },
      ],
      faqs: [
        { q: `How do I find startup founders in ${cn}?`, a: `Join Build Your Network free, enable location discovery, and set your radius to cover ${cn}. BYN shows you founders in ${cn} who are actively building and open to connections — filtered by intent, industry, and skills. No cold outreach needed.` },
        { q: `What are startup founders in ${cn} building?`, a: `${cn} founders are predominantly building in ${city.ecosystem}. ${city.excerpt} On Build Your Network, each founder lists their current project, skills, and intent — giving you full context before the first conversation.` },
        { q: `Is Build Your Network free for founders in ${cn}?`, a: `Yes. Build Your Network is free for founders in ${cn} — create a profile, set your intent, and discover other founders in your city at no cost. Premium plans unlock 200 daily connections, 20 priority messages a month, and seeing who wants to connect with you.` },
        { q: `How is BYN different from LinkedIn for finding founders in ${cn}?`, a: `LinkedIn shows you job titles and work history. BYN shows you what founders in ${cn} are actively building and what they need right now. Intent-based discovery means you connect with people who are looking for exactly what you offer.` },
        { q: `Can I find co-founders in ${cn} through Build Your Network?`, a: `Yes. Set your intent to "Looking for Co-founder" and BYN will surface founders in ${cn} with complementary skills who are also open to co-founding. Filter by technical vs business background, industry, and distance.` },
        { q: `Are there networking events for founders in ${cn}?`, a: `Build Your Network is always-on discovery — unlike event platforms, you can find and message founders in ${cn} any time, not just at scheduled meetups. Key startup hubs in ${cn} include ${city.hubs}.` },
      ],
      breadLabel: 'Startup Founders India', breadPath: 'startup-founders-india',
      ctaH: `Join ${cn}'s Founder Community`, ctaP: 'Free to join. No app download required.',
    },
    'startup-founders-': {
      title:    `Startup Founder Community in ${cn} — Build Your Network`,
      metaDesc: `Join the startup founder community in ${cn}. Build Your Network connects founders, co-founders, mentors, and investors across ${cn}'s startup ecosystem. Free.`,
      canonical: `${BASE}/startup-founders-${slug}`,
      tag:      `${cn} Founder Community`,
      h1:       `${cn}'s <span>Startup Founder Community</span>`,
      lead:     `Build Your Network is the always-on community for startup founders in ${cn}. Connect with founders building in ${city.ecosystem}, find mentors who've done it before, and get in front of investors actively looking at ${cn} deals.`,
      answerH2: `What is the startup founder community in ${cn}?`,
      answerP:  [`${cn}'s startup ecosystem spans ${city.ecosystem}, supported by ${city.hubs}. ${city.excerpt}`,
                 `Build Your Network brings this community online — founders, mentors, and investors all on one platform, each declaring their intent so every connection is purposeful.`],
      cards: [
        { icon: '🏙️', h: `${cn} founder network`,      p: `Access the growing community of founders, operators, and builders in ${cn}'s startup ecosystem.` },
        { icon: '🎯', h: 'Intent-first community',     p: 'Every member declares what they need — co-founder, mentor, investor, or collaborator — before you connect.' },
        { icon: '📈', h: 'Mentors & investors',        p: `Meet ${cn}-based mentors who have scaled startups and investors actively deploying in the city.` },
      ],
      faqs: [
        { q: `What is the startup founder community in ${cn}?`, a: `${cn}'s startup founder community spans ${city.ecosystem}, backed by ${city.hubs}. Build Your Network is the platform where this community connects online — founders, mentors, and investors all in one place, with intent-based discovery that removes cold-outreach friction.` },
        { q: `How do I join the startup community in ${cn}?`, a: `Create a free profile on Build Your Network, set your location to ${cn}, and declare your intent. You'll immediately appear in discovery for other founders, mentors, and investors in ${cn} who are looking for what you offer.` },
        { q: `Are there angel investors in ${cn} on Build Your Network?`, a: `Yes. Investors in ${cn} use BYN to discover early-stage founders. They set their intent to "Angel Investing" or "Looking to Invest" — so when you filter by investor intent in ${cn}, you see exactly who is actively looking at new deals.` },
        { q: `What startup hubs and accelerators are in ${cn}?`, a: `Key startup infrastructure in ${cn} includes ${city.hubs}. ${city.excerpt}` },
        { q: `How is Build Your Network different from other startup communities in ${cn}?`, a: `Most startup communities are event-based or passive directories. BYN is active — every member declares their current intent, so you know who is open to co-founding, who is mentoring, and who is investing, right now. No guessing, no cold DMs.` },
        { q: `Is Build Your Network free for founders in ${cn}?`, a: `Yes. Free accounts include profile creation, intent setting, location-based discovery, and direct messaging. Premium plans unlock 200 daily connections, 20 priority messages a month, and seeing who wants to connect with you for faster introductions.` },
      ],
      breadLabel: 'Startup Community India', breadPath: 'startup-community-india',
      ctaH: `Join ${cn}'s Startup Community`, ctaP: 'Free. No app download needed.',
    },
    'find-cofounders-': {
      title:    `Find a Co-Founder in ${cn} — Build Your Network`,
      metaDesc: `Find your co-founder in ${cn}. Build Your Network connects startup founders in ${cn} based on complementary skills and intent. Free to join. No install required.`,
      canonical: `${BASE}/find-cofounders-${slug}`,
      tag:      `Find Co-founders in ${cn}`,
      h1:       `Find Your <span>Co-Founder</span> in ${cn}`,
      lead:     `Build Your Network connects founders in ${cn} who are actively looking for a co-founder. Set your skills, declare your intent, and get surfaced to founders in ${cn} with complementary profiles — no cold email required.`,
      answerH2: `How to find a co-founder in ${cn}`,
      answerP:  [`The best co-founders come from warm connections in your ecosystem. ${cn} has a strong startup base across ${city.ecosystem}, supported by ${city.hubs}.`,
                 `Build Your Network makes co-founder discovery in ${cn} intent-driven: both parties declare they're looking for a co-founder before they are introduced. This filters out passive networkers and surfaces only founders who are actively building and ready to partner.`],
      cards: [
        { icon: '🧩', h: 'Skill-based discovery',       p: `Tell BYN your skills and what you're building. It surfaces co-founder candidates in ${cn} with complementary profiles.` },
        { icon: '🤝', h: 'Both sides declare intent',  p: 'Co-founder introductions only happen when both founders have declared they\'re looking — no wasted conversations.' },
        { icon: '📍', h: `${cn} proximity filter`,     p: `Filter by distance within ${cn} to find co-founders you can meet in person for the early-stage work that matters.` },
      ],
      faqs: [
        { q: `How do I find a co-founder in ${cn}?`, a: `Join Build Your Network free, set your intent to "Looking for Co-founder", add your skills and startup description, and enable location discovery in ${cn}. BYN surfaces founders in ${cn} with complementary skills who are also looking for a co-founder. You can filter by distance — 10 km, 50 km, or 200 km.` },
        { q: `What skills should I look for in a co-founder in ${cn}?`, a: `The most common co-founder pairings in ${cn}'s ecosystem are technical + business (a developer and a GTM founder), or domain expert + operator. In ${cn}'s ${city.ecosystem} space, look for complementary expertise rather than duplicate skills. BYN lets you filter by skill category.` },
        { q: `Is it safe to connect with co-founders on Build Your Network?`, a: `Yes. Every BYN member has a verified profile with their intent, current project, and background visible before you connect. You can review their profile, see their skills and what they're building, and message them directly — all before any commitment.` },
        { q: `How long does it take to find a co-founder in ${cn} on BYN?`, a: `Most founders on BYN receive their first relevant co-founder introduction within 48 hours of setting up a complete profile. Response rates are higher than LinkedIn DMs because both parties have declared relevant intent before the connection request.` },
        { q: `Are there technical co-founders available in ${cn}?`, a: `Yes. ${cn} has a strong talent base across ${city.ecosystem}, and BYN has profiles from engineers, product managers, designers, and domain experts in the city. Filter by skill (engineering, product, design, finance, marketing) to find the right complement for your startup.` },
        { q: `What is Build Your Network and is it free?`, a: `Build Your Network (BYN) is a free intent-based networking platform for startup founders in India. Free accounts include profile creation, co-founder search, and direct messaging. Premium plans (₹249/month) unlock 200 daily connections, 20 priority messages a month, and seeing who wants to connect with you.` },
      ],
      breadLabel: 'Find Co-founders', breadPath: 'find-cofounders',
      ctaH: `Find Your Co-Founder in ${cn}`, ctaP: 'Free. Works in your browser — no download needed.',
    },
    'startup-networking-': {
      title:    `Startup Networking in ${cn} — Connect with Founders | BYN`,
      metaDesc: `Startup networking in ${cn} — connect with founders, investors, and mentors in ${cn}'s startup ecosystem. Build Your Network is the free platform for startup networking in ${cn}, ${city.state}.`,
      canonical: `${BASE}/startup-networking-${slug}`,
      tag:      `Startup Networking · ${cn}`,
      h1:       `Startup Networking in <span>${cn}</span>`,
      lead:     `Build Your Network is the always-on startup networking platform for ${cn}. Meet founders, investors, and mentors in ${cn}'s ecosystem without waiting for the next event. Discover people based on intent, not job title.`,
      answerH2: `How startup networking works in ${cn}`,
      answerP:  [`${cn}'s startup ecosystem is built on ${city.ecosystem}, powered by institutions like ${city.hubs}. ${city.excerpt}`,
                 `Traditional startup networking in ${cn} is event-dependent — pitch nights, demo days, accelerator cohorts. Build Your Network makes it always-on: discover and message founders, investors, and mentors in ${cn} any day, filtered by what they're actively looking for.`],
      cards: [
        { icon: '🌐', h: 'Always-on networking',       p: `Meet founders and investors in ${cn} any time — not just at scheduled events.` },
        { icon: '🎯', h: 'Intent before connection',   p: 'See what each person is open to before you reach out — co-founding, investing, advising, or collaborating.' },
        { icon: '🏙️', h: `${cn} ecosystem access`,    p: `GPS-based discovery surfaces people in ${cn} within your chosen radius — 10 km to 200 km.` },
      ],
      faqs: [
        { q: `How do I do startup networking in ${cn}?`, a: `Join Build Your Network free, set your location to ${cn}, and declare your intent (looking for a co-founder, open to investing, seeking mentorship, etc.). BYN immediately surfaces people in ${cn} who fit your intent — no event required, no cold email.` },
        { q: `What startup networking events happen in ${cn}?`, a: `${cn} has regular startup events through ${city.hubs}. Beyond events, Build Your Network provides always-on networking — you can discover and connect with founders, investors, and mentors in ${cn} any day of the week, not just at scheduled meetups.` },
        { q: `How do I meet angel investors through startup networking in ${cn}?`, a: `On Build Your Network, investors in ${cn} set their intent to "Angel Investing" or "Open to Deals". Filter by investor intent in your city radius and you'll see exactly which investors in ${cn} are actively looking at new investments — and you can message them directly.` },
        { q: `Is Build Your Network better than LinkedIn for startup networking in ${cn}?`, a: `For startup-specific networking, yes. LinkedIn shows past jobs; BYN shows current intent. Every member in ${cn} on BYN has declared what they need right now — co-founder, mentor, investor, or collaborator — making connections significantly more likely to convert.` },
        { q: `How do I find mentors for my startup in ${cn}?`, a: `On BYN, mentors in ${cn} set their intent to "Open to Advising". Filter by mentor intent and your city to see exactly who is available. ${cn} has experienced operators across ${city.ecosystem} — many of whom actively mentor early-stage founders via BYN.` },
        { q: `Is Build Your Network free for startup networking in ${cn}?`, a: `Yes. Build Your Network is free — create a profile, set your intent, and start connecting with founders, investors, and mentors in ${cn} at no cost. Premium plans (₹249/month) unlock 200 daily connections, 20 priority messages a month, and seeing who wants to connect with you.` },
      ],
      breadLabel: 'Networking for Founders', breadPath: 'networking-for-founders',
      ctaH: `Start Networking in ${cn}`, ctaP: 'Free. No install required.',
    },
    'professional-networking-': {
      title:    `Professional Networking in ${cn} — Build Your Network`,
      metaDesc: `Build your professional network in ${cn}. Connect with founders, freelancers, mentors, and career professionals by declared intent — not job title. Free, no install required.`,
      canonical: `${BASE}/professional-networking-${slug}`,
      tag:      `Professional Networking · ${cn}`,
      h1:       `Professional Networking in <span>${cn}</span>`,
      lead:     `Build Your Network is the free intent-based professional networking platform for ${cn}. Whether you are changing careers, building a startup, seeking freelance clients, or open to mentoring — declare your intent and meet the right people.`,
      answerH2: `How professional networking works in ${cn}`,
      answerP:  [`${cn}'s professional community is active across ${city.ecosystem}, with key institutions at ${city.hubs}. ${city.excerpt}`,
                 `BYN removes the friction from professional networking in ${cn}: every member declares what they are actively looking for, so you only meet people who want what you offer.`],
      cards: [
        { icon: '🎯', h: 'Intent before connection',   p: `See what each person in ${cn} is open to — co-founding, freelance, mentoring, hiring, or collaborating — before you reach out.` },
        { icon: '📍', h: 'Location-aware discovery',   p: `GPS-based discovery surfaces professionals in ${cn} within your chosen radius — 10 km, 50 km, 200 km, or all of India.` },
        { icon: '🤝', h: 'Every type of professional', p: 'Founders, freelancers, career changers, mentors, investors — all declaring intent so every connection is purposeful.' },
      ],
      faqs: [
        { q: `How do I build a professional network in ${cn}?`, a: `Join Build Your Network free, set your location to ${cn}, and declare your intent — whether that is finding a job, landing clients, changing careers, mentoring, or co-founding. BYN surfaces professionals in ${cn} who fit your goals, GPS-filtered to your chosen radius.` },
        { q: `Who uses Build Your Network in ${cn}?`, a: `BYN is used by startup founders, freelancers, consultants, career changers, remote workers, mentors, and investors in ${cn}. Anyone building a professional network in ${cn} based on shared goals — not cold outreach — will find value on BYN.` },
        { q: `Is Build Your Network better than LinkedIn for professional networking in ${cn}?`, a: `For intent-based networking, yes. LinkedIn shows past jobs; BYN shows current goals. Every member in ${cn} on BYN has declared what they need right now — making connections far more likely to be relevant and reciprocal.` },
        { q: `Can freelancers use Build Your Network in ${cn}?`, a: `Yes. Freelancers and consultants in ${cn} use BYN to find clients, collaborators, and referral partners. Set your intent to "Available for Projects" and your skills — BYN surfaces people in ${cn} who are looking for exactly what you offer.` },
        { q: `How do I find a mentor in ${cn}?`, a: `On BYN, mentors in ${cn} set their intent to "Open to Advising". Filter by mentor intent to see exactly who is available in ${cn} and open to new mentoring relationships.` },
        { q: `Is Build Your Network free for professional networking in ${cn}?`, a: `Yes. Build Your Network is free — create a profile, set your intent, and start building your professional network in ${cn} at no cost. Premium plans (₹249/month) unlock 200 daily connections, 20 priority messages a month, and seeing who wants to connect with you.` },
      ],
      breadLabel: 'Networking for Professionals', breadPath: 'professional-networking',
      ctaH: `Build Your Network in ${cn}`, ctaP: 'Free. No install required.',
    },
  };

  const cfg = configs[pattern];
  if (!cfg) return '';

  const faqHtml = cfg.faqs.map(f => `
      <details class="faq" itemscope itemprop="mainEntity" itemtype="https://schema.org/Question">
        <summary itemprop="name">${E(f.q)}</summary>
        <div itemprop="acceptedAnswer" itemscope itemtype="https://schema.org/Answer">
          <p itemprop="text">${E(f.a)}</p>
        </div>
      </details>`).join('');

  const schema = cityIntentSchema(cfg.title, cfg.canonical, BASE, city, cfg.faqs, cfg.breadLabel, cfg.breadPath);

  const head = `
  <title>${E(cfg.title)}</title>
  <link rel="canonical" href="${E(cfg.canonical)}">
  <meta name="description" content="${E(cfg.metaDesc)}">
  <meta name="robots" content="${TOP_CITIES.has(slug) ? 'index, follow, max-snippet:-1, max-image-preview:large' : 'noindex, follow'}">
  <meta name="geo.region" content="IN">
  <meta name="geo.placename" content="${E(cn)}">
  <meta property="og:type" content="website">
  <meta property="og:url" content="${E(cfg.canonical)}">
  <meta property="og:title" content="${E(cfg.title)}">
  <meta property="og:description" content="${E(cfg.metaDesc)}">
  <meta property="og:image" content="${BASE}/assets/logo.png">
  <meta property="og:image:alt" content="Build Your Network — ${E(cn)}">
  <meta property="og:site_name" content="Build Your Network">
  <meta property="og:locale" content="en_IN">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${E(cfg.title)}">
  <meta name="twitter:description" content="${E(cfg.metaDesc)}">
  <meta name="twitter:image" content="${BASE}/assets/logo.png">
  <meta name="twitter:site" content="@buildyournetwork">
  <script type="application/ld+json">${schema}</script>`;

  const body = `
<div class="wrap">
  <p class="bc"><a href="/">Home</a> › <a href="/${cfg.breadPath}">${E(cfg.breadLabel)}</a> › ${E(cn)}</p>
  <span class="tag">${E(cfg.tag)}</span>
  <h1>${cfg.h1}</h1>
  <p class="lead">${E(cfg.lead)}</p>
  <div class="cta-row">
    <a href="/signup" class="btn-p">Join Free in ${E(cn)}</a>
    <a href="#faq" class="btn-s">How it works</a>
  </div>

  <div class="answer-block">
    <h2>${E(cfg.answerH2)}</h2>
    ${cfg.answerP.map(p => `<p>${E(p)}</p>`).join('')}
  </div>

  <div class="sh2">${E(cfg.cards[0].h)}, ${E(cfg.cards[1].h)}, and more</div>
  <p class="sub">Built for India's founder ecosystem</p>
  <div class="cards">
    ${cfg.cards.map(c => `<div class="card"><div class="card-icon">${c.icon}</div><h3>${E(c.h)}</h3><p>${E(c.p)}</p></div>`).join('')}
  </div>

  <div id="faq" class="faq-sec" itemscope itemtype="https://schema.org/FAQPage">
    <h2 class="sh2">Frequently Asked Questions</h2>
    <p class="sub" style="margin-bottom:20px">About startup networking in ${E(cn)}</p>
    ${faqHtml}
  </div>

  <div class="city-pills">
    <h3>Other startup cities in India</h3>
    ${otherCityPills(slug, pattern, CITIES)}
  </div>

  <div class="rel-links">
    <h3>Related pages</h3>
    <a href="/networking-in-${slug}">Networking in ${E(cn)}</a>
    <a href="/founders-in-${slug}">Founders in ${E(cn)}</a>
    <a href="/find-cofounders-${slug}">Find Co-founders in ${E(cn)}</a>
    <a href="/startup-founders-${slug}">Startup Founders ${E(cn)}</a>
    <a href="/startup-networking-${slug}">Startup Networking ${E(cn)}</a>
    <a href="/networking-for-founders">Networking for Founders</a>
    <a href="/find-cofounders">Find Co-founders</a>
    <a href="/startup-community-india">Startup Community India</a>
    <a href="/linkedin-alternative">LinkedIn Alternative</a>
    <a href="/linkedin-vs-byn">LinkedIn vs BYN</a>
    <a href="/best-networking-platform-for-founders">Best Networking Platform</a>
    <a href="/meetup-alternative">Meetup Alternative</a>
  </div>

  <div class="cta-block">
    <h2>${E(cfg.ctaH)}</h2>
    <p>${E(cfg.ctaP)}</p>
    <a href="/signup" class="btn">Get Started — Free</a>
  </div>
</div>`;

  return cityPageShell(head, body, BASE);
}

// ── 300 PROGRAMMATIC SEO PAGES ── 7 categories × 43 cities
// AI-overview-optimised: quick-answer box, FAQPage schema, SpeakableSpecification, internal linking

const CATEGORY_INTENTS = {
  'founder-networking': {
    slug:    'founder-networking',
    title:   (c) => `Founder Networking in ${c.name} — Connect with Startups | BYN`,
    metaDesc:(c) => `Connect with startup founders in ${c.name} on Build Your Network. Free intent-based networking platform for early-stage founders in ${c.name}, ${c.state} — find co-founders, mentors, and investors.`,
    h1:      (c) => `Founder Networking in ${c.name}`,
    answer:  (c) => `<strong>Build Your Network (BYN)</strong> is the free networking platform for startup founders in ${c.name}. It connects founders based on declared intent — whether you're looking for a co-founder, mentor, or investor — using GPS-based discovery across ${c.name}, ${c.state}.`,
    lead:    (c) => `${c.excerpt} BYN connects you with the right founders in ${c.name} — no cold outreach, no noise. Just intent-based introductions.`,
    sections: [
      { h2: 'Why Founder Networking Requires Intent',        p: (c) => `Traditional platforms optimize for connections. BYN optimizes for outcomes. Founders in ${c.name} declare what they're building and who they need — making every introduction purposeful.` },
      { h2: 'How BYN Works for Founders',                   p: (c) => `Create a free profile, add your startup and intent, and BYN surfaces relevant founders in ${c.name}. GPS-based discovery means you connect with people building near you.` },
      { h2: 'Founder Community in ${c.name}',               p: (c) => `${c.name}'s startup ecosystem — anchored by ${c.hubs} — is built on ${c.ecosystem}. BYN gives you direct access to this community.` },
    ],
    faqs: (c) => [
      { q:`How do startup founders network in ${c.name}?`,        a:`Founders in ${c.name} network through events at ${c.hubs} and intent-based platforms like BYN — which connects you by what you're building and what you need, not just who you know.` },
      { q:`Is BYN free for founders in ${c.name}?`,               a:`Yes. BYN is completely free for founders in ${c.name}. Create a profile, declare your intent, and start connecting today.` },
      { q:`Can I find a co-founder through founder networking in ${c.name}?`, a:`Yes. BYN's founder networking in ${c.name} is built for co-founder search — filter by skills, commitment level, and domain to find your fit.` },
      { q:`What startups are based in ${c.name}?`,                a:`${c.name} has a strong ${c.ecosystem} ecosystem. BYN helps you discover active founders building in these sectors.` },
    ],
    related: ['startup-ecosystem', 'cofounder-search', 'entrepreneur-networking'],
  },
  'entrepreneur-networking': {
    slug:    'entrepreneur-networking',
    title:   (c) => `Entrepreneur Networking in ${c.name} | BYN — Free Platform`,
    metaDesc:(c) => `Join ${c.name}'s entrepreneur networking community on BYN. Connect with business owners, MSME founders, and investors in ${c.name}, ${c.state} — free and intent-based.`,
    h1:      (c) => `Entrepreneur Networking in ${c.name}`,
    answer:  (c) => `<strong>Build Your Network (BYN)</strong> is India's free entrepreneur networking platform for ${c.name}. Connect with fellow entrepreneurs, find business partners, and get introductions to mentors and investors — based on your declared business intent.`,
    lead:    (c) => `Entrepreneur networking in ${c.name} is more than exchanging business cards — it's about finding people who understand the founder journey. BYN connects ${c.name}'s entrepreneurial community based on what they're building.`,
    sections: [
      { h2: 'Entrepreneur vs Business Networking',              p: (c) => `Business networking is transactional. Entrepreneur networking is about finding people to build with. BYN's ${c.name} community is for builders, not networkers.` },
      { h2: 'Finding Business Partners in ${c.name}',           p: (c) => `BYN's intent-based discovery helps entrepreneurs in ${c.name} find co-founders, advisors, and early collaborators with aligned goals.` },
      { h2: 'Entrepreneurship in ${c.name}',                    p: (c) => `${c.excerpt} BYN makes it easy to tap into ${c.name}'s entrepreneurial energy wherever you are in your journey.` },
    ],
    faqs: (c) => [
      { q:`How do entrepreneurs network in ${c.name}?`,          a:`Entrepreneurs in ${c.name} network at events at ${c.hubs} and online platforms like BYN — which connects you based on business intent, not social connections.` },
      { q:`Is BYN for MSME and SMB entrepreneurs in ${c.name}?`, a:`Yes. BYN welcomes founders at all stages — from early-stage startups to MSME owners building in ${c.name}.` },
      { q:`How is BYN different from LinkedIn for entrepreneurs?`,a:`LinkedIn optimises for career connections. BYN is built for entrepreneurs — you declare what you're building and what you need, and BYN surfaces relevant people in ${c.name}.` },
      { q:`What business communities exist in ${c.name}?`,       a:`${c.name} has an active ${c.ecosystem} business community anchored by ${c.hubs}. BYN extends this community digitally.` },
    ],
    related: ['founder-networking', 'startup-ecosystem', 'investor-networking'],
  },
  'cofounder-search': {
    slug:    'cofounder-search',
    title:   (c) => `Co-founder search in ${c.name} — Find Your Co-founder | BYN`,
    metaDesc:(c) => `Find a co-founder in ${c.name} with BYN's free networking platform. Filter by skills, commitment, and domain. GPS-based discovery across ${c.name}'s startup ecosystem.`,
    h1:      (c) => `Co-founder search in ${c.name}`,
    answer:  (c) => `<strong>Build Your Network (BYN)</strong> is a free co-founder search platform for ${c.name}. Declare your skills and what you're building — BYN connects you with complementary co-founders in ${c.name} based on intent and skill-fit.`,
    lead:    (c) => `Finding the right co-founder is the most important early decision a startup founder makes. BYN's co-founder search in ${c.name} removes the noise — surfacing founders with complementary skills who are ready to build.`,
    sections: [
      { h2: 'Technical vs Business Co-founder in ${c.name}',    p: (c) => `${c.name}'s ${c.ecosystem} ecosystem creates demand for both technical and business co-founders. BYN lets you filter by background and find the exact co-founder type your startup needs.` },
      { h2: 'How Co-founder search Works on BYN',             p: (c) => `Declare what you're building and what kind of co-founder you need. BYN surfaces founders in ${c.name} with the complementary profile. No cold messages to random profiles.` },
      { h2: 'Co-founder Ecosystem in ${c.name}',                p: (c) => `${c.excerpt} BYN connects you with co-founders embedded in ${c.name}'s startup community and ready to build.` },
    ],
    faqs: (c) => [
      { q:`How do I find a co-founder in ${c.name}?`,            a:`Join BYN free, describe your startup idea and what skills you're looking for. BYN surfaces co-founders in ${c.name} with complementary profiles — filter by technical/business background, domain, and commitment level.` },
      { q:`What should I look for in a co-founder in ${c.name}?`,a:`Look for complementary skills, shared commitment, aligned vision, and someone you can disagree with productively. BYN's profile system in ${c.name} lets you filter for these attributes before you connect.` },
      { q:`Where do founders meet co-founders in ${c.name}?`,    a:`Founders in ${c.name} find co-founders at hackathons, events at ${c.hubs}, and intent-based platforms like BYN where people explicitly declare their co-founder availability.` },
      { q:`Is BYN free for co-founder search in ${c.name}?`,   a:`Yes. BYN's co-founder search is completely free in ${c.name}. Create a profile and start connecting today.` },
    ],
    related: ['founder-networking', 'startup-ecosystem', 'entrepreneur-networking'],
  },
  'freelancer-networking': {
    slug:    'freelancer-networking',
    title:   (c) => `Freelancer Networking in ${c.name} | Join BYN — Free Platform`,
    metaDesc:(c) => `Freelancers in ${c.name}: grow your professional network on BYN. Connect with startup founders, find contract projects, and build your reputation in ${c.name}'s startup ecosystem — free.`,
    h1:      (c) => `Freelancer Networking in ${c.name}`,
    answer:  (c) => `<strong>Build Your Network (BYN)</strong> is a free networking platform for freelancers in ${c.name}. Connect with startup founders looking for contract talent, find collaborative projects, and build your reputation in ${c.name}'s startup community — no app install required.`,
    lead:    (c) => `The startup ecosystem in ${c.name} runs on freelance talent. BYN connects independent professionals with founders who need exactly their skills — turning networking into real opportunities.`,
    sections: [
      { h2: 'Freelancers and the Startup Economy in ${c.name}',  p: (c) => `${c.name}'s ${c.ecosystem} ecosystem creates constant demand for freelance talent in design, development, marketing, and operations. BYN gives you direct access to these founders.` },
      { h2: 'How BYN Helps Freelancers Find Startup Clients',    p: (c) => `Create a BYN profile, declare your skills and what type of work you're open to, and connect with founders in ${c.name} who need your specific expertise.` },
      { h2: "Freelance Opportunities in ${c.name}'s Startup Scene", p: (c) => `${c.excerpt} This growing ecosystem means growing demand for freelance talent. BYN gives you direct access to ${c.name}'s startup founders.` },
    ],
    faqs: (c) => [
      { q:`How do freelancers grow their network in ${c.name}?`,  a:`Freelancers in ${c.name} build their network through startup events, communities at ${c.hubs}, and BYN — where founders actively look for contract talent.` },
      { q:`Can freelancers join startup communities in ${c.name}?`,a:`Yes. BYN welcomes freelancers and contractors. Many founders in ${c.name} are actively looking for freelance collaborators in design, development, and marketing.` },
      { q:`What types of freelancers find work through BYN in ${c.name}?`, a:`Developers, designers, marketers, writers, financial advisors, and legal consultants in ${c.name} use BYN to connect with startup founders who need contract or part-time help.` },
      { q:`Is BYN free for freelancers in ${c.name}?`,            a:`Yes. BYN is completely free. Declare your skills and what you're looking for, and start connecting with founders in ${c.name} immediately.` },
    ],
    related: ['creator-networking', 'founder-networking', 'startup-ecosystem'],
  },
  'creator-networking': {
    slug:    'creator-networking',
    title:   (c) => `Creator Networking in ${c.name} | BYN — Connect with Founders`,
    metaDesc:(c) => `Creators and indie makers in ${c.name}: connect with founders, brands, and collaborators on BYN. Build your professional network in ${c.name}'s startup community — free.`,
    h1:      (c) => `Creator Networking in ${c.name}`,
    answer:  (c) => `<strong>Build Your Network (BYN)</strong> is a free platform for creators in ${c.name} to connect with startup founders, brand collaborators, and fellow builders. Declare your niche and intent — BYN surfaces the right connections in ${c.name}.`,
    lead:    (c) => `The creator economy is converging with the startup ecosystem in ${c.name}. BYN bridges these worlds — connecting creators with founders who need their audience, skills, and content expertise.`,
    sections: [
      { h2: 'Creator Economy Meets Startup Ecosystem in ${c.name}', p: (c) => `${c.name}'s ${c.ecosystem} ecosystem creates opportunities for creators who understand the startup world. BYN's intent-based networking lets you declare exactly who you want to meet.` },
      { h2: 'How Creators Use BYN to Find Collaborators',          p: (c) => `Create a BYN profile, describe your content niche and what you're building or looking for, and connect with founders and creators in ${c.name} who share your goals.` },
      { h2: 'Content Creation and Startups in ${c.name}',          p: (c) => `${c.excerpt} BYN gives creators in ${c.name} direct access to the founders and brands building in this ecosystem.` },
    ],
    faqs: (c) => [
      { q:`How do creators build professional networks in ${c.name}?`, a:`Creators in ${c.name} build professional networks through startup events, creator meetups at ${c.hubs}, and BYN — where you connect with founders and brands who need your content expertise.` },
      { q:`Can creators collaborate with startups in ${c.name}?`,  a:`Yes. Many founders in ${c.name} look for creator partners for content marketing, brand building, and distribution. BYN connects you directly based on mutual intent.` },
      { q:`What kinds of creators use BYN in ${c.name}?`,          a:`Content creators, YouTubers, podcasters, writers, designers, indie app makers, and community builders in ${c.name} use BYN to find startup collaborators and brand partnerships.` },
      { q:`Is BYN free for content creators in ${c.name}?`,        a:`Yes. BYN is completely free for creators in ${c.name}. Join, declare your niche, and start networking with the startup community immediately.` },
    ],
    related: ['freelancer-networking', 'founder-networking', 'entrepreneur-networking'],
  },
  'investor-networking': {
    slug:    'investor-networking',
    title:   (c) => `Investor Networking in ${c.name} — Discover Founders | BYN`,
    metaDesc:(c) => `Angel investors and VCs in ${c.name}: discover early-stage founders on BYN. Connect with vetted startups in ${c.name}'s ecosystem — free, intent-based networking platform.`,
    h1:      (c) => `Investor Networking in ${c.name}`,
    answer:  (c) => `<strong>Build Your Network (BYN)</strong> helps investors in ${c.name} discover early-stage founders actively raising. Founders on BYN declare their funding stage and intent — making it easy for angels and VCs to find relevant startups in ${c.name}.`,
    lead:    (c) => `Finding early-stage deal flow in ${c.name} requires being where founders are. BYN's intent-based platform surfaces founders who are actively raising — giving investors a direct pipeline to ${c.name}'s startup ecosystem.`,
    sections: [
      { h2: 'Angel Investing and Deal Flow in ${c.name}',      p: (c) => `${c.name}'s ${c.ecosystem} ecosystem is active for early-stage investment. BYN gives investors direct access to founders declaring their fundraising intent.` },
      { h2: 'How BYN Works for Investors',                     p: (c) => `Create an investor profile on BYN, declare your investment focus and stage preference, and start connecting with founders in ${c.name} who fit your thesis. No intermediaries.` },
      { h2: 'Investment Landscape in ${c.name}',               p: (c) => `${c.excerpt} BYN gives investors a direct channel to the most ambitious founders building in ${c.name} today.` },
    ],
    faqs: (c) => [
      { q:`How do angel investors find startups in ${c.name}?`,  a:`Angel investors in ${c.name} find startups at pitch events at ${c.hubs} and intent-based platforms like BYN — where founders explicitly declare their fundraising stage and goals.` },
      { q:`Is BYN useful for investors looking for deal flow in ${c.name}?`, a:`Yes. BYN's founder profiles include startup stage, sector, and fundraising intent — making it easy to identify relevant deal flow in ${c.name}.` },
      { q:`What sectors are investors most active in ${c.name}?`, a:`${c.name}'s ${c.ecosystem} ecosystem drives investor interest. BYN lets you filter founders by sector and stage to find deal flow that fits your thesis.` },
      { q:`How do investors connect with founders on BYN in ${c.name}?`, a:`Create a BYN investor profile with your focus areas and connect directly with founders in ${c.name} who are raising at your preferred stage.` },
    ],
    related: ['founder-networking', 'startup-ecosystem', 'entrepreneur-networking'],
  },
  'startup-ecosystem': {
    slug:    'startup-ecosystem',
    title:   (c) => `Startup Ecosystem in ${c.name} — Network with BYN`,
    metaDesc:(c) => `Explore ${c.name}'s startup ecosystem on BYN. Connect with founders, co-founders, and investors in ${c.name}'s tech and startup community — free, GPS-based networking platform.`,
    h1:      (c) => `${c.name} Startup Ecosystem — Connect with BYN`,
    answer:  (c) => `<strong>Build Your Network (BYN)</strong> is the networking layer for ${c.name}'s startup ecosystem. Founders, investors, mentors, and operators in ${c.name} use BYN to connect based on declared intent — cutting through noise to find the right people.`,
    lead:    (c) => `${c.excerpt} BYN adds a persistent digital layer to ${c.name}'s startup ecosystem — keeping every founder, investor, and operator connected beyond events and introductions.`,
    sections: [
      { h2: "${c.name}'s Key Startup Sectors",                 p: (c) => `The ${c.name} startup ecosystem is built on ${c.ecosystem}. BYN connects founders in these sectors with the co-founders, mentors, and investors they need.` },
      { h2: 'Networking Infrastructure for the Startup Ecosystem', p: (c) => `BYN provides the networking layer ${c.name}'s startup community was missing — intent-based, GPS-enabled, and free. No apps, no LinkedIn spam, just relevant connections.` },
      { h2: "Growing ${c.name}'s Startup Community",           p: (c) => `${c.hubs} are doing tremendous work to grow ${c.name}'s startup ecosystem. BYN extends this work online — keeping the community connected between events and introductions.` },
    ],
    faqs: (c) => [
      { q:`What is the startup ecosystem like in ${c.name}?`,    a:`${c.name} has a strong ${c.ecosystem} ecosystem anchored by ${c.hubs}. ${c.excerpt}` },
      { q:`How do I tap into ${c.name}'s startup community?`,    a:`Join BYN free, declare what you're building and who you're looking for, and instantly connect with active founders, mentors, and investors in ${c.name}.` },
      { q:`What startup hubs are in ${c.name}?`,                 a:`The key startup institutions in ${c.name} include ${c.hubs}. BYN complements these in-person hubs with year-round digital connectivity.` },
      { q:`Is BYN available in ${c.name}?`,                      a:`Yes. BYN uses GPS-based discovery to surface founders and builders in ${c.name}. It's free to join and works without a mobile app install.` },
    ],
    related: ['founder-networking', 'cofounder-search', 'investor-networking'],
  },
};

const CATEGORY_SLUGS = Object.keys(CATEGORY_INTENTS);

function generateCategoryPage(citySlug, city, BASE, catKey) {
  const E = escHtml;
  const cat = CATEGORY_INTENTS[catKey];
  if (!cat) return '<h1>Not found</h1>';

  const canonical = `${BASE}/${catKey}-${citySlug}`;
  const title    = cat.title(city);
  const metaDesc = cat.metaDesc(city);
  const h1text   = cat.h1(city);
  const answer   = cat.answer(city);
  const lead     = cat.lead(city);
  const faqs     = cat.faqs(city);

  // Related city links (up to 8 other cities, same category)
  const otherCities = Object.keys(CITIES).filter(k => k !== citySlug).slice(0, 8)
    .map(k => `<a href="/${catKey}-${k}">${E(CITIES[k].name)}</a>`).join('\n        ');

  // Related category links (same city)
  const relatedCategoryLinks = cat.related
    .map(r => `<a href="/${r}-${citySlug}">${E(CATEGORY_INTENTS[r]?.h1(city) || r)}</a>`).join('\n        ');

  const faqJsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map(f => ({
      '@type': 'Question',
      name: f.q,
      acceptedAnswer: { '@type': 'Answer', text: f.a },
    })),
  });

  const webpageJsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: title,
    description: metaDesc,
    url: canonical,
    inLanguage: 'en-IN',
    speakable: { '@type': 'SpeakableSpecification', cssSelector: ['.direct-answer'] },
    breadcrumb: {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: BASE + '/' },
        { '@type': 'ListItem', position: 2, name: h1text, item: canonical },
      ],
    },
    isPartOf: { '@type': 'WebSite', name: 'Build Your Network', url: BASE },
  });

  const faqHtml = faqs.map(f => `
    <details class="faq-item" itemscope itemtype="https://schema.org/Question">
      <summary itemprop="name">${E(f.q)}</summary>
      <div itemprop="acceptedAnswer" itemscope itemtype="https://schema.org/Answer">
        <p itemprop="text">${E(f.a)}</p>
      </div>
    </details>`).join('');

  const sectionsHtml = cat.sections.map(s => `
    <div class="know-block">
      <h2>${E(s.h2.replace('${c.name}', city.name))}</h2>
      <p>${E(s.p(city))}</p>
    </div>`).join('');

  const head = `
  <title>${E(title)}</title>
  <meta name="description" content="${E(metaDesc)}">
  <meta name="robots" content="${TOP_CITIES.has(citySlug) ? 'index, follow, max-snippet:-1, max-image-preview:large' : 'noindex, follow'}">
  <link rel="canonical" href="${canonical}">
  <meta property="og:title" content="${E(title)}">
  <meta property="og:description" content="${E(metaDesc)}">
  <meta property="og:url" content="${canonical}">
  <meta property="og:type" content="website">
  <meta name="theme-color" content="#0F766E">
  <script type="application/ld+json">${webpageJsonLd}</script>
  <script type="application/ld+json">${faqJsonLd}</script>`;

  const body = `
<div class="city-hero">
  <div class="city-hero-inner">
    <div class="city-tag">${E(city.name)} · ${E(city.state)}</div>
    <h1>${E(h1text)}</h1>
    <p class="lead">${E(lead)}</p>
    <div class="cta-row">
      <a href="/signup" class="btn">Join Free — No App Required</a>
      <a href="/networking-in-${citySlug}" class="btn-sec">All ${E(city.name)} Networking</a>
    </div>
    <section class="quick-answer" aria-label="Quick answer">
      <p>${answer}</p>
    </section>
  </div>
</div>
<div class="city-body">
  ${sectionsHtml}
  <div class="know-block">
    <h2>Related Networking in ${E(city.name)}</h2>
    <div class="pill-row">
        ${relatedCategoryLinks}
    </div>
  </div>
  <div class="know-block">
    <h2>Explore Other Cities</h2>
    <div class="pill-row">
        ${otherCities}
    </div>
  </div>
  <div class="faq-block">
    <h2>Frequently Asked Questions</h2>
    ${faqHtml}
  </div>
  <div class="cta-block">
    <h2>Start Networking in ${E(city.name)} — Free</h2>
    <p>Join Build Your Network and connect with the right people in ${E(city.name)} based on what you're building and who you need.</p>
    <a href="/signup" class="btn">Get Started — Free</a>
  </div>
</div>`;

  return cityPageShell(head, body, BASE);
}

// Route maker for 7 new category patterns
function makeCategoryRoute(catKey) {
  return (req, res) => {
    const BASE = process.env.BASE_URL || 'https://buildyournetwork.online';
    const slug = req.params.city.toLowerCase().replace(/[^a-z]/g, '');
    const city = CITIES[slug];
    if (!city) return res.status(404).json({ error: 'Not found' });
    const pageKey = catKey + '-' + slug;
    seoPageViews.set(pageKey, (seoPageViews.get(pageKey) || 0) + 1);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('Vary', 'Accept-Encoding');
    res.send(undashHtml(generateCategoryPage(slug, city, BASE, catKey)));
  };
}

// Register 7 category routes × 43 cities = 301 programmatic pages
app.get('/founder-networking-:city',     makeCategoryRoute('founder-networking'));
app.get('/entrepreneur-networking-:city',makeCategoryRoute('entrepreneur-networking'));
app.get('/cofounder-search-:city',     makeCategoryRoute('cofounder-search'));
app.get('/freelancer-networking-:city',  makeCategoryRoute('freelancer-networking'));
app.get('/creator-networking-:city',     makeCategoryRoute('creator-networking'));
app.get('/investor-networking-:city',    makeCategoryRoute('investor-networking'));
app.get('/startup-ecosystem-:city',      makeCategoryRoute('startup-ecosystem'));

// Register 4 new intent-pattern routes + Programmatic city route
app.get('/founders-in-:city',            makeCityRoute('founders-in-',            seoPageViews));
app.get('/startup-founders-:city',       makeCityRoute('startup-founders-',       seoPageViews));
app.get('/find-cofounders-:city',        makeCityRoute('find-cofounders-',        seoPageViews));
app.get('/startup-networking-:city',     makeCityRoute('startup-networking-',     seoPageViews));
app.get('/professional-networking-:city',makeCityRoute('professional-networking-',seoPageViews));

// Programmatic city route — must come after all static routes
app.get('/networking-in-:city', (req, res) => {
  const BASE = process.env.BASE_URL || 'https://buildyournetwork.online';
  const slug      = req.params.city.toLowerCase().replace(/[^a-z]/g, '');
  const indiaCity = CITIES[slug];
  const globalCity = US_CITIES[slug] || EU_CITIES[slug];
  const city = indiaCity || globalCity;
  if (!city) return res.status(404).json({ error: 'Not found' });
  const citySlug = 'networking-in-' + slug;
  seoPageViews.set(citySlug, (seoPageViews.get(citySlug) || 0) + 1);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.setHeader('Vary', 'Accept-Encoding');
  res.send(undashHtml(indiaCity ? generateCityPage(slug, city, BASE) : generateGlobalCityPage(slug, city, BASE)));
});

// US and Europe hub pages
app.get('/startup-networking-us', (req, res) => {
  const BASE = process.env.BASE_URL || 'https://buildyournetwork.online';
  seoPageViews.set('startup-networking-us', (seoPageViews.get('startup-networking-us') || 0) + 1);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.setHeader('Vary', 'Accept-Encoding');
  res.send(undashHtml(generateHubPage('us', US_CITIES, BASE)));
});

app.get('/startup-networking-europe', (req, res) => {
  const BASE = process.env.BASE_URL || 'https://buildyournetwork.online';
  seoPageViews.set('startup-networking-europe', (seoPageViews.get('startup-networking-europe') || 0) + 1);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.setHeader('Vary', 'Accept-Encoding');
  res.send(undashHtml(generateHubPage('eu', EU_CITIES, BASE)));
});

// ── PHASE 7 — Blog content system ────────────────────────────────────────────
const ARTICLES = [
  {
    slug: 'how-to-find-a-cofounder-in-india',
    title: 'How to Find a Co-Founder in India in 2026',
    metaDesc: 'A practical guide to finding the right co-founder in India — covering where to look, what to look for, and how to structure the conversation before you commit.',
    date: '2025-04-10',
    category: 'Co-founder Search',
    keywords: 'how to find a cofounder in india, cofounder search india, find technical cofounder, startup cofounder platform india',
    h1: 'How to Find a Co-Founder in India in 2026',
    intro: 'Finding a co-founder is one of the most consequential decisions you will make as an early-stage founder. The wrong co-founder is worse than no co-founder — misaligned incentives, equity disputes, and divergent work ethics can destroy a startup faster than a failed product.',
    sections: [
      { h2: 'Where most Indian founders look for co-founders (and why it fails)', body: 'Most founders start with LinkedIn — and most get nowhere. LinkedIn has no co-founder intent filter. You are messaging professionals based on job titles, not on whether they are actively looking to start something. The response rate for cold LinkedIn DMs to potential co-founders is consistently under 5%.\n\nThe second most common approach is friends-of-friends — which works occasionally but limits your search to your existing social graph. You end up with someone familiar, not necessarily complementary.\n\nStartup events (Meetup, IIT/IIM entrepreneur fests, T-Hub events) produce occasional introductions but are event-gated — your networking window is three hours once a month, and most attendees are there to learn, not to commit to a co-founder relationship.' },
      { h2: 'What actually works: intent-based co-founder discovery', body: 'The most effective co-founder searches in India now happen through platforms built for that specific use case. Build Your Network (BYN) is the only platform in India where founders explicitly set their intent to "Looking for Co-founder", making their need visible to others who want to partner.\n\nThis shifts the dynamic completely. Instead of cold-messaging someone who might be interested, you are connecting with someone who has already declared that they are actively looking. Response rates are dramatically higher — typically 40-60% on BYN vs under 5% on LinkedIn for the same ask.' },
      { h2: 'What to look for before you commit to a co-founder', body: 'Before any co-founder conversation becomes a commitment, evaluate four things:\n\n1. **Skill complementarity** — If you are technical, find a business co-founder. If you are business-focused, find a technical co-founder. Two business co-founders without a technical partner is a common early mistake in India.\n\n2. **Work style compatibility** — Are you both full-time? Are you both comfortable with ambiguity? Misaligned commitment levels (one full-time, one consulting) create resentment fast.\n\n3. **Domain fit** — Has your potential co-founder worked in your target domain? Domain knowledge matters less than you think early on, but industry relationships matter a lot.\n\n4. **Equity and legal clarity** — Have the equity, vesting, and IP assignment conversation before you start building anything together.' },
      { h2: 'The 90-day trial co-founder structure', body: 'The best way to evaluate a potential co-founder in India is a structured 90-day trial before any equity commitment. Agree on a project milestone — build a specific feature, close a specific number of customer conversations, or complete a market research document. Evaluate at the end.\n\nThis is standard practice at top accelerators like Y Combinator and has been adopted by many early-stage founders in India. It removes the pressure of a permanent commitment before you have seen how the person works under real conditions.' },
    ],
    relatedSlugs: ['cofounder-equity-split-guide', 'startup-networking-india-guide'],
    cityLinks: ['/find-cofounders', '/networking-for-founders', '/find-cofounders-bengaluru', '/find-cofounders-mumbai', '/find-cofounders-hyderabad'],
    ctaText: 'Find co-founders on Build Your Network — intent-based, GPS-filtered, free.',
    ctaBtn: 'Start Co-founder Search',
  },
  {
    slug: 'cofounder-equity-split-guide',
    title: 'Co-Founder Equity Split: What Indian Startups Get Wrong',
    metaDesc: 'How to split equity with a co-founder in India — common mistakes, the right frameworks, and why a 50-50 split is often the best starting point.',
    date: '2025-04-18',
    category: 'Co-founder Search',
    keywords: 'cofounder equity split india, startup equity split founders, how to split equity startup india, founder equity agreement',
    h1: 'Co-Founder Equity Split: What Indian Startups Get Wrong',
    intro: 'Equity split conversations are avoided by most early-stage founders until they become unavoidable — and by then, the resentment has usually already started. Getting the equity split right at the beginning is not about fairness; it is about alignment.',
    sections: [
      { h2: 'The most common mistake: contribution-based early splits', body: 'The most frequent mistake Indian startups make is splitting equity based on early contribution — "you built the MVP, you get 70%; I did the market research, I get 30%." This feels logical but is almost always wrong.\n\nEarly contribution is the least reliable predictor of long-term value. The founder who wrote 10,000 lines of code in the first month may burn out in month four. The founder who spent three months building customer relationships may close the deal that funds the next two years. Early work does not predict future performance.' },
      { h2: 'Why 50-50 is often the right answer', body: 'For two-founder startups at the pre-product stage, a 50-50 split with vesting is usually the best starting point. Here is why:\n\nIt signals equal commitment. It eliminates one co-founder feeling like an employee. It forces genuine consensus on decisions (no one can override the other without a real conversation). And practically, it is what most top investors in India expect to see in an early-stage startup.\n\nThe risk of 50-50 — "what if we deadlock?" — is real but manageable: build an explicit deadlock resolution process into your founders\' agreement. The risk of an unequal split that creates resentment is far more common and far harder to fix.' },
      { h2: 'Vesting: the protection mechanism that most Indian startups skip', body: 'Every co-founder agreement in India should have a 4-year vesting schedule with a 1-year cliff. This means:\n\n- No equity vests in the first 12 months (the cliff)\n- After 12 months, 25% vests immediately\n- The remaining 75% vests monthly over the next 36 months\n\nThis protects both founders. If one co-founder leaves in month eight, they take no equity with them. If both stay and build, both get the full allocation.\n\nMost Indian startup failures involving co-founder disputes happen because there was no vesting schedule. One founder leaves early and keeps 40% of the company — making it nearly impossible to raise funding.' },
      { h2: 'The conversation you must have before signing anything', body: 'Before any equity agreement, have explicit conversations about: full-time vs part-time commitment, salary expectations (especially once you raise), how decisions will be made, what happens if one of you wants to leave, and IP assignment (all code, designs, and IP must be assigned to the company, not held personally).\n\nIn India, the simplest legal vehicle for a startup co-founder agreement is a well-drafted SHA (Shareholders Agreement) drafted by a startup-focused CA or lawyer. Do not use templates — get it done properly once. Costs ₹15,000-40,000 and prevents problems worth crores later.' },
    ],
    relatedSlugs: ['how-to-find-a-cofounder-in-india', 'startup-networking-india-guide'],
    cityLinks: ['/find-cofounders', '/networking-for-founders', '/find-cofounders-bengaluru', '/find-cofounders-mumbai'],
    ctaText: 'Find the right co-founder before you worry about the split.',
    ctaBtn: 'Start Co-founder Search Free',
  },
  {
    slug: 'startup-networking-india-guide',
    title: 'Startup Networking in India: The Complete Guide for Founders',
    metaDesc: 'How startup founders in India should build their professional network — which platforms work, what to avoid, and how to convert connections into co-founders, investors, and customers.',
    date: '2025-04-25',
    category: 'Founder Growth',
    keywords: 'startup networking india, how to network as a founder india, founder networking guide, best networking for startups india',
    h1: 'Startup Networking in India: The Complete Guide for Founders',
    intro: 'Networking is not optional for startup founders in India — it is infrastructure. Your next co-founder, first investor, or first enterprise customer is almost certainly in someone else\'s network before they are in yours. This guide covers what actually works.',
    sections: [
      { h2: 'Why generic networking advice fails Indian founders', body: 'Most networking advice is written for corporate professionals in Western markets. "Attend conferences." "Use LinkedIn Premium." "Build your personal brand." This advice is expensive, slow, and optimized for the wrong outcome for an early-stage Indian founder.\n\nYou do not need 10,000 LinkedIn followers. You need three things: one technical co-founder, two or three early customers who will tell you what to build, and one investor who can write a first check. Networking for founders is about finding those three things — everything else is a distraction.' },
      { h2: 'The three types of relationships that matter most for Indian founders', body: '**Co-founders and early team**: The relationship that determines whether your startup survives the first year. Found through domain-specific communities, alumni networks, and intent-based platforms like Build Your Network where both parties declare their co-founder search status.\n\n**Peer founders at the same stage**: The most underrated relationship in early-stage startups. Founders at the same stage share information about investors, pilots, government schemes, and co-working spaces. They are your competitive intelligence and emotional support network simultaneously.\n\n**One or two senior advisors**: Experienced operators who have navigated what you are about to navigate. They should own 0.25-1% equity with a 2-year vest. More than two senior advisors is usually a distraction — fewer is usually better.' },
      { h2: 'Where to build your founder network in India (by effectiveness)', body: 'Ranked by ROI for early-stage founders in India:\n\n1. **Intent-based platforms (Build Your Network)**: Highest signal for co-founder and investor discovery. You see only people who are actively looking for what you offer.\n\n2. **Accelerator programs (Y Combinator, Antler, NASSCOM, TechStars)**: The highest-quality founder networks you can access. Even if you are not selected, the process of applying and doing intros builds relevant connections.\n\n3. **Alumni networks (IIT, IIM, BITS, NIT)**: Still the strongest trust-building shortcut in India. A shared college creates an implicit reference that cold introductions cannot replicate.\n\n4. **Domain Slack and WhatsApp groups**: High noise, occasional signal. Worth joining one or two that are highly specific to your domain.\n\n5. **LinkedIn**: Good for credibility and content. Poor for active co-founder or investor discovery without a structured approach.' },
      { h2: 'The outreach framework that actually works', body: 'Most founder networking fails because the outreach is too vague. "I would love to connect and learn from your experience" gets ignored. Here is what works:\n\n**For co-founder outreach**: State specifically what you are building, what you have already done (users, revenue, deployed product), and exactly what kind of co-founder you are looking for. Make the mutual benefit clear upfront.\n\n**For investor outreach**: Attach a one-pager. State your traction (even if small), your ask, and why you are reaching out to this specific investor (not just "I think BYN is a good fit for your portfolio"). Specificity signals preparation.\n\n**For advisor outreach**: Be specific about what you need from them. "I need someone who has navigated Series A enterprise sales in India" is easier to say yes to than "I want to learn from your experience."' },
    ],
    relatedSlugs: ['how-to-find-a-cofounder-in-india', 'investor-networking-india'],
    cityLinks: ['/startup-community-india', '/startup-networking-events', '/networking-for-founders', '/networking-in-bengaluru', '/networking-in-mumbai', '/networking-in-hyderabad'],
    ctaText: 'Build Your Network connects founders, investors, and mentors across India by intent.',
    ctaBtn: 'Join Free',
  },
  {
    slug: 'investor-networking-india',
    title: 'How to Network with Angel Investors in India as a First-Time Founder',
    metaDesc: 'How first-time founders in India can build relationships with angel investors — without cold pitching, without a warm intro, and without attending expensive events.',
    date: '2025-05-02',
    category: 'Fundraising',
    keywords: 'angel investor networking india, how to meet angel investors india, startup investor outreach india, first time founder investor networking',
    h1: 'How to Network with Angel Investors in India as a First-Time Founder',
    intro: 'Most first-time founders in India treat investor networking like a transaction — pitch deck, cold email, rejection. The founders who successfully raise their first angel round treat it as a relationship-building process that starts 6-12 months before they actually need the money.',
    sections: [
      { h2: 'The investor landscape in India that first-time founders miss', body: 'India\'s angel investing landscape is more accessible than most founders believe. There are three tiers:\n\n**Micro-angels (₹5L-₹25L tickets)**: Successful professionals — CA, CXOs, startup employees with ESOPs — who are deploying small personal capital into early-stage startups. Often found on platforms like Build Your Network, LetsVenture, and local angel networks.\n\n**Angel networks (₹25L-₹2Cr tickets)**: Mumbai Angels, Indian Angel Network, Lead Angels, 100X.VC, and regional equivalents. These are organized groups that pool capital and do structured due diligence.\n\n**Institutional pre-seed (₹2Cr-₹10Cr)**: Antler, Kalaari, Blume, 3one4, and similar firms that write first checks into pre-revenue or early-revenue companies.' },
      { h2: 'How to build investor relationships before you need the money', body: 'The single best time to meet an investor is before you need their money. Here is the specific approach:\n\n1. **Join the platforms they use**: Build Your Network has investors who have declared "Open to Angel Investing" intent. This means they are actively looking — your first message has a completely different reception than a cold email.\n\n2. **Write about what you are building**: Not a pitch — an honest update about what you are learning. Send it to 10 investors monthly as a "build in public" update. Most will not respond, but three or four will. Those become your relationship pipeline.\n\n3. **Ask for feedback, not money**: "I am building X. I would love 20 minutes of your perspective on this market — not a pitch, just genuine feedback." Conversion rate is 5x higher than "would you like to invest?"' },
      { h2: 'What investors in India actually want to see before writing a first check', body: 'Indian angel investors at the ₹25L-₹2Cr level are primarily evaluating: the founder\'s ability to execute on something specific, evidence that the market problem is real, and some signal that users want this (even if paid or beta users).\n\nThey are not primarily evaluating the size of the market (you can always tell a big market story), the technology (they usually cannot evaluate it anyway), or your projections (no one believes year-3 projections at pre-seed).\n\nThe most compelling pitch deck for an Indian angel investor is: 3-4 slides on the problem (with specific user quotes), 1 slide on what you have already built and shipped, 1 slide on early traction (even 100 users counts), and 1 slide on the ask and use of funds.' },
      { h2: 'The platforms and communities where Indian angels are actually active', body: 'Beyond cold email:\n\n- **Build Your Network**: Angels declare investment intent and are discoverable by city and stage preference\n- **LetsVenture**: India\'s largest organized angel platform for ticket sizes of ₹25L+\n- **Titan Capital community events**: Access to prominent Indian angel investors through their portfolio company events\n- **YC Alumni India network**: Very high quality, but requires someone in the network to make the introduction\n- **Domain-specific Slack groups** (FinTech, HealthTech, AgriTech): Investors active in specific domains often participate in these groups' },
    ],
    relatedSlugs: ['startup-networking-india-guide', 'how-to-find-a-cofounder-in-india'],
    cityLinks: ['/angel-investors-india', '/networking-for-investors', '/find-startup-mentor', '/founders-in-bengaluru', '/founders-in-mumbai'],
    ctaText: 'Find angels who are actively looking for startups — on Build Your Network.',
    ctaBtn: 'Find Investors Free',
  },
  {
    slug: 'bengaluru-startup-ecosystem-guide',
    title: 'Bengaluru Startup Ecosystem: Guide for Founders in 2026',
    metaDesc: 'Everything a startup founder needs to know about building a company in Bengaluru — the ecosystem, co-working spaces, investor community, and how to build your network fast.',
    date: '2025-05-08',
    category: 'City Guides',
    keywords: 'bengaluru startup ecosystem, startup founder network bengaluru, co-working spaces bengaluru startups, bangalore angel investors 2026',
    h1: 'Bengaluru Startup Ecosystem: A Practical Guide for Founders in 2026',
    intro: 'Bengaluru is India\'s default location for a reason. The density of technical talent, the highest concentration of VC firms in the country, and a culture of startup-native professionals who understand equity and ambiguity make it uniquely well-suited for technology startups.',
    sections: [
      { h2: 'Why Bengaluru remains India\'s #1 startup city', body: 'Three structural advantages explain Bengaluru\'s dominance:\n\n**Engineering talent density**: The concentration of senior engineers from Amazon, Flipkart, Swiggy, PhonePe, and hundreds of product companies creates a pool of potential technical co-founders and early employees unlike any other Indian city. Engineers in Bengaluru are significantly more likely to have worked in a startup than engineers elsewhere.\n\n**VC ecosystem**: Bengaluru is home to the India offices of virtually every major VC fund — Sequoia India, Accel, Matrix, Kalaari, Nexus, and 3one4 are all headquartered or have primary offices in the city.\n\n**Founder culture**: There is a social acceptance of leaving a high-paying job to start a company in Bengaluru that does not exist at the same level in Mumbai, Delhi, or Hyderabad. This makes co-founder recruitment significantly easier.' },
      { h2: 'Where to build your founder network in Bengaluru', body: 'Specific places where your probability of finding a technical co-founder, investor, or early customer is highest in Bengaluru:\n\n**Indiranagar and Koramangala**: The two highest-density startup neighborhoods. Most accelerator demo days, startup events, and co-founder networking events happen within 5 km of these two areas.\n\n**NASSCOM CoE**: Has regular events specifically for founders at the pre-seed and seed stage.\n\n**IIMB NSRCEL**: Run accelerator programs that attract founders from across India. Excellent for B2B SaaS and deep tech founders.\n\n**Build Your Network**: GPS-filtered discovery lets you find founders and investors within 10 km of your location in Bengaluru. Set your intent and location — the platform surfaces co-founders actively looking in your neighborhood.' },
      { h2: 'The Bengaluru investor community in 2026', body: 'Angel investors in Bengaluru tend to concentrate in two groups:\n\n**Ex-startup operators**: Former employees of Flipkart, Ola, BYJU\'S, Freshworks, Razorpay who received large ESOP payouts and are now deploying ₹5L-₹50L tickets into early-stage startups. This is the most accessible capital in Bengaluru for first-time founders.\n\n**Institutional pre-seed**: Blume Ventures, 3one4, and Antler all run strong deal flows from Bengaluru and actively look at pre-product teams with strong founding backgrounds.\n\nThe Bengaluru angel community is tightly networked — one warm introduction cascades quickly. Getting your first meeting right matters significantly.' },
    ],
    relatedSlugs: ['startup-networking-india-guide', 'investor-networking-india'],
    cityLinks: ['/find-startup-mentor', '/angel-investors-india', '/networking-in-bengaluru', '/founders-in-bengaluru', '/find-cofounders-bengaluru', '/startup-networking-bengaluru'],
    ctaText: 'Find co-founders and investors in Bengaluru on Build Your Network.',
    ctaBtn: 'Join Free in Bengaluru',
  },
  {
    slug: 'mumbai-startup-ecosystem-guide',
    title: 'Mumbai Startup Ecosystem: Guide for Founders in 2026',
    metaDesc: 'A founder\'s guide to building a startup in Mumbai — the ecosystem, fintech advantage, investor access, and how to network with other founders in the city.',
    date: '2025-05-12',
    category: 'City Guides',
    keywords: 'mumbai startup ecosystem, startup networking mumbai, fintech startups mumbai, angel investors mumbai 2026',
    h1: 'Mumbai Startup Ecosystem: A Practical Guide for Founders in 2026',
    intro: 'Mumbai is India\'s financial capital and the dominant location for fintech, D2C, and media-tech startups. If your startup touches financial services, consumer brands, or media, Mumbai gives you unmatched access to the customers, distribution partners, and capital you need.',
    sections: [
      { h2: 'What Mumbai does uniquely well for startups', body: 'Mumbai\'s advantages are concentrated and specific:\n\n**Capital access**: Mumbai has the highest density of institutional capital in India. HNI investors, family offices, and the city\'s financial ecosystem create a fundraising environment that Bengaluru\'s VC-heavy market cannot replicate for cheque sizes of ₹50L-₹5Cr.\n\n**D2C and consumer brand expertise**: The cluster of advertising agencies, media companies, and distribution networks in Mumbai is unmatched in India for building a consumer brand. If you are building a D2C startup, Mumbai gives you access to brand-building talent that Bengaluru simply does not have.\n\n**Fintech regulatory adjacency**: RBI, SEBI, and NPCI proximity matters for regulated fintech businesses. Mumbai-based founders have meaningfully easier access to regulatory guidance and compliance expertise.' },
      { h2: 'Where founders network in Mumbai', body: 'Specific locations and communities:\n\n**Bandra-Kurla Complex (BKC)**: The financial and startup hub. Most fintech startups, VC firms, and accelerator offices are in or near BKC.\n\n**Powai**: The tech cluster adjacent to IIT Bombay. Strong for deep tech, edtech, and product-focused founders.\n\n**IIT Bombay STP (Society for Technology and Policies)**: One of the most active founder communities in Mumbai, running regular events and providing incubation support.\n\n**Build Your Network**: GPS discovery within 10 km lets you find co-founders and investors actively looking in your specific area of Mumbai — BKC, Powai, Andheri, or Bandra.' },
      { h2: 'Mumbai vs Bengaluru for tech startups: the honest comparison', body: 'For most technology startups, Bengaluru wins on engineering talent, technical co-founder availability, and VC access. Mumbai wins on capital access (HNI/family office), distribution and brand-building expertise, financial services ecosystem, and D2C go-to-market.\n\nMany founders run the two cities in parallel — Bengaluru engineering team, Mumbai sales and fundraising. This is more common than it appears, and it is usually the right call for startups with a B2B SaaS or fintech component.' },
    ],
    relatedSlugs: ['bengaluru-startup-ecosystem-guide', 'startup-networking-india-guide'],
    cityLinks: ['/find-startup-mentor', '/angel-investors-india', '/networking-in-mumbai', '/founders-in-mumbai', '/find-cofounders-mumbai'],
    ctaText: 'Find co-founders and investors in Mumbai on Build Your Network.',
    ctaBtn: 'Join Free in Mumbai',
  },
  {
    slug: 'technical-cofounder-search-india',
    title: 'How to Find a Technical Co-Founder in India: The Honest Guide',
    metaDesc: 'Where to find a technical co-founder in India, what actually works, and how to evaluate a technical partner when you are not technical yourself.',
    date: '2025-05-16',
    category: 'Co-founder Search',
    keywords: 'find technical cofounder india, technical cofounder search, how to find cto cofounder india, non technical founder cofounder',
    h1: 'How to Find a Technical Co-Founder in India: The Honest Guide',
    intro: 'Finding a technical co-founder is the most common challenge for non-technical startup founders in India. The standard advice — "post on LinkedIn", "attend hackathons", "ask your engineer friends" — fails most of the time. Here is what actually works.',
    sections: [
      { h2: 'Why engineers are reluctant to join early-stage startups in India', body: 'Senior engineers in India have significant opportunity cost. A software engineer with 5 years of experience at a product company in Bengaluru is earning ₹30-50L/year. Joining an early-stage startup for equity requires them to take a 40-70% salary cut and bet on a 5-7 year outcome.\n\nThis means your pitch to a technical co-founder needs to address the financial reality explicitly: What is the path to recovering their income? How much equity makes the risk worthwhile? What is the traction that makes this a credible bet?\n\nFounders who treat technical co-founder recruitment like they are doing the engineer a favor consistently fail to attract strong technical co-founders.' },
      { h2: 'The three types of technical co-founders available in India', body: '**The corporate engineer looking to build**: The most common profile — a 4-8 year engineering professional who has built significant skills at a product company and wants to apply them to something they own. Usually wants meaningful equity (20-35%), strong co-founder equity, and some path to market salary as the company grows.\n\n**The student / recent graduate**: High ambition, lower opportunity cost, lower immediate salary expectation. The risk is experience — building a startup requires navigating technical decisions that a senior engineer handles automatically.\n\n**The serial founder / ex-CTO**: Rare, expensive (equity-wise), and usually only interested in founders who have strong domain expertise or early traction. Best approached through warm introductions.' },
      { h2: 'Where to find technical co-founders in India today', body: 'Ranked by effectiveness:\n\n1. **Intent-based platforms (Build Your Network)**: The most direct route — engineers who have declared "Looking for Co-founder" intent are already in search mode. GPS filtering lets you find technical co-founders in your city.\n\n2. **IIT/BITS/NIT alumni networks**: The highest-trust shortcut. A shared institution creates implicit credibility that cold outreach cannot replicate.\n\n3. **Hackathons**: AngelHack India, HackInOut, and university hackathons consistently produce co-founder introductions. Spend a weekend building with someone before you commit to a multi-year relationship.\n\n4. **Freelance platforms**: Upwork and Toptal occasionally produce co-founder introductions, but the dynamic starts commercially, which makes the transition to equity partnership awkward.\n\n5. **LinkedIn (with a very specific approach)**: Not "would you like to co-found?" but "I am building X, we have [traction], I am looking for a technical co-founder who has done [specific thing] — is that something you are exploring?"' },
      { h2: 'How to evaluate a technical co-founder when you are not technical', body: 'Four non-technical indicators of a strong technical co-founder:\n\n1. **They ask questions before writing code**: Good engineers spend time understanding the problem. If a potential technical co-founder wants to start building immediately without deeply understanding the customer, that is a red flag.\n\n2. **They have shipped products to real users**: Ask specifically — not "what have you built" but "what products have real users used?" Portfolio that includes production systems beats impressive GitHub repos.\n\n3. **They think about the problem, not just the solution**: The best technical co-founders are interested in understanding why users behave the way they do, not just what feature to build next.\n\n4. **Their references are from people they have built products with**: Not managers. Not colleagues who watched them work. People who built something with them under deadline pressure.' },
    ],
    relatedSlugs: ['how-to-find-a-cofounder-in-india', 'cofounder-equity-split-guide'],
    cityLinks: ['/find-cofounders', '/networking-for-founders', '/find-cofounders-bengaluru', '/find-cofounders-hyderabad', '/find-cofounders-mumbai'],
    ctaText: 'Find technical co-founders by intent on Build Your Network — GPS-filtered by city.',
    ctaBtn: 'Find Technical Co-founders',
  },
  {
    slug: 'startup-community-india-2025',
    title: 'The Best Startup Communities in India for Founders in 2026',
    metaDesc: 'A ranked guide to the best startup communities, networks, and platforms for founders in India in 2026 — from Bengaluru to Delhi, online and in-person.',
    date: '2025-05-20',
    category: 'Founder Growth',
    keywords: 'best startup communities india, startup founder community 2026, online startup community india, founder network india',
    h1: 'The Best Startup Communities in India for Founders in 2026',
    intro: 'A founder\'s community determines their ceiling. The right community brings faster fundraising, better co-founder introductions, and the operational knowledge that typically takes years to acquire. This is the ranked guide to what actually works in India in 2025.',
    sections: [
      { h2: 'What makes a startup community valuable for founders', body: 'Not all startup communities are equal. The most valuable founder communities share four properties:\n\n**High trust signals**: Members are filtered by achievement, not just willingness to pay a membership fee. The value of a community comes from who else is in it.\n\n**Intent transparency**: The best communities make it easy to know what people are looking for — co-founders, funding, partnerships, customers. Communities without this default to noise.\n\n**Operational knowledge sharing**: The communities that accelerate founders most are those where members share what actually happened — failed fundraises, broken co-founder relationships, churn rates — not just wins.\n\n**Local density**: For early-stage founders, in-person relationships in the same city are worth significantly more than distributed online connections. Local community density drives co-founder introductions and intro chains.' },
      { h2: 'Top startup communities in India ranked by founder ROI', body: '**Build Your Network**: India\'s only intent-based founder networking platform. Founders, investors, and mentors declare what they are looking for — enabling direct introductions without the noise of general communities. GPS-filtered by city.\n\n**YC Alumni India network**: The highest-quality closed network for founders with YC backing. Not accessible without YC participation, but the warm intro chain from any YC founder is extremely valuable.\n\n**NASSCOM 10000 Startups**: Pan-India reach, government support, good for B2B SaaS and enterprise founders who need procurement introductions.\n\n**Antler India**: Has both a cohort program and an alumni community that is increasingly active. Strong for founders at the ideation stage.\n\n**Operator Angel networks (Mumbai Angels, Indian Angel Network)**: Excellent for relationship-building with angels — but the community is investor-facing, so it requires more work for a first-time founder to break in.' },
    ],
    relatedSlugs: ['startup-networking-india-guide', 'investor-networking-india'],
    cityLinks: ['/startup-community-india', '/startup-networking-events', '/networking-for-founders', '/networking-in-bengaluru'],
    ctaText: 'Join India\'s intent-based founder community — Build Your Network.',
    ctaBtn: 'Join Free',
  },
  {
    slug: 'founder-mentor-india',
    title: 'How to Find a Startup Mentor in India: A Practical Guide',
    metaDesc: 'Where to find a startup mentor in India, what to ask them, and how to structure a mentor relationship that actually adds value to your startup.',
    date: '2025-05-24',
    category: 'Founder Growth',
    keywords: 'startup mentor india, find mentor startup india, founder advisor india, startup advisor equity india',
    h1: 'How to Find a Startup Mentor in India: A Practical Guide',
    intro: 'Most startup advice in India about finding mentors is generic and useless: "attend startup events", "reach out on LinkedIn", "ask for a coffee chat." Here is what actually produces useful mentorship relationships for early-stage founders.',
    sections: [
      { h2: 'The difference between a mentor and an advisor (and why it matters)', body: 'A mentor gives you time and perspective for free. An advisor gives you specific, recurring value in exchange for equity (typically 0.1-0.5% with a 1-2 year vest).\n\nMost early-stage founders conflate the two. They try to compensate mentors with equity, which creates awkward obligation. Or they expect advisor-level commitment from someone who agreed to a coffee chat.\n\nBe explicit from the first conversation: "I am looking for mentorship, not an advisory relationship — I am not offering equity at this stage." Most experienced founders will respect this directness. Those who want equity upfront for an initial conversation are not the mentors you want anyway.' },
      { h2: 'Where to find startup mentors in India in 2025', body: '**Build Your Network**: Experienced founders and operators who have set their intent to "Open to Advising" are discoverable by city. This is the only platform in India where mentorship intent is explicitly declared.\n\n**Accelerator programs**: IIM-A CIIE, NASSCOM CoE, T-Hub, Kerala Startup Mission, and IIMB NSRCEL all have mentor networks accessible to founders in their programs.\n\n**Alumni networks**: An IIT alumnus who has built a startup is usually willing to give 30 minutes to another IIT founder. The shared institution creates implicit obligation that most people honor.\n\n**YC Startup School**: Free program, online, and has a mentor introduction component. Good for founders who want domain-specific mentors regardless of geography.' },
      { h2: 'What to ask a mentor in the first meeting', body: 'The most common mistake is asking too-broad questions. "What should I be focusing on?" puts the burden on the mentor to structure a conversation they have no context for.\n\nBetter approach: give them a specific situation with a specific decision point. "I have two customers willing to pay ₹5000/month each. I also have one customer willing to pay ₹50,000/month but with significant customization. Which do I prioritize?" This is a question a good mentor can answer usefully in 10 minutes.\n\nIn the first meeting, evaluate: Do they ask good questions? Do they give you frameworks, not just answers? Do they push back when your reasoning has gaps? Are they interested in your problem or are they lecturing about their own experience?' },
    ],
    relatedSlugs: ['investor-networking-india', 'startup-networking-india-guide'],
    cityLinks: ['/find-startup-mentor', '/networking-for-founders', '/networking-in-bengaluru', '/networking-in-mumbai'],
    ctaText: 'Find mentors who are open to advising on Build Your Network.',
    ctaBtn: 'Find a Mentor Free',
  },
  {
    slug: 'hyderabad-startup-ecosystem-guide',
    title: 'Hyderabad Startup Ecosystem: Guide for Founders in 2026',
    metaDesc: 'A practical guide to building a startup in Hyderabad — T-Hub, the biotech and deep-tech ecosystem, investor access, and how to network with founders in the city.',
    date: '2025-05-27',
    category: 'City Guides',
    keywords: 'hyderabad startup ecosystem, startup networking hyderabad, t-hub startups, hyderabad deep tech startups 2026',
    h1: 'Hyderabad Startup Ecosystem: A Practical Guide for Founders in 2026',
    intro: 'Hyderabad is India\'s fastest-growing startup city after Bengaluru. T-Hub\'s infrastructure, IIT Hyderabad\'s deep-tech research output, and a government that actively courts startups make it an increasingly strong choice for founders — especially in biotech, pharma tech, and enterprise SaaS.',
    sections: [
      { h2: 'Hyderabad\'s distinctive advantage for startups', body: 'Three specific advantages that make Hyderabad worth serious consideration:\n\n**T-Hub**: Asia\'s largest startup incubator by physical scale. T-Hub\'s network effect — connecting startups to large corporations (Cyient, Durgam Cheruvu Tech Corridor) — is unique in India. Corporate pilots that take months to arrange in Bengaluru often happen in weeks through T-Hub introductions.\n\n**Lower burn rate**: Office space, engineering talent, and operational costs in Hyderabad run 30-40% below Bengaluru. For pre-seed startups where runway is everything, this extends your runway by several months on the same capital.\n\n**State government support**: Telangana\'s T-IDEA program provides direct grants to startups and has a genuine track record of disbursement — unlike many state startup programs that are more announcement than execution.' },
      { h2: 'Where to build your network in Hyderabad', body: 'The key founder networking locations in Hyderabad:\n\n**T-Hub (Raidurgam)**: The epicenter. Even if you are not in T-Hub\'s program, their public events are some of the best in the country for enterprise tech and deep-tech founders.\n\n**IIT Hyderabad campus**: Growing fast as a deep-tech and hardware startup ecosystem. Research park events and alumni channels are high-signal.\n\n**NASSCOM Hyderabad**: Regular community events specifically for product companies.\n\n**Build Your Network**: GPS-filtered co-founder and investor discovery within 10 km of your location in Hyderabad. Engineers and founders who have set co-founder search intent are surfaced directly.' },
      { h2: 'Hyderabad for biotech and deep-tech founders', body: 'Hyderabad\'s strongest vertical is biotech, pharma, and life sciences — driven by the concentration of pharma companies (Dr. Reddy\'s, Aurobindo, Divi\'s) and the Genome Valley biotech cluster. Founders building in computational biology, pharma-tech, or medical devices have access to a co-founder and advisor pool that does not exist at the same quality in any other Indian city.\n\nFor deep-tech more broadly, IIT Hyderabad\'s research output is increasingly commercialization-focused. The Technology Transfer Office has relationships with several Bengaluru VCs who actively look at IIT Hyderabad spin-outs.' },
    ],
    relatedSlugs: ['bengaluru-startup-ecosystem-guide', 'startup-networking-india-guide'],
    cityLinks: ['/find-startup-mentor', '/angel-investors-india', '/networking-in-hyderabad', '/founders-in-hyderabad', '/find-cofounders-hyderabad'],
    ctaText: 'Find co-founders and investors in Hyderabad on Build Your Network.',
    ctaBtn: 'Join Free in Hyderabad',
  },
  {
    slug: 'building-startup-team-india',
    title: 'Building Your First Startup Team in India: What Founders Get Wrong',
    metaDesc: 'How to build your first startup team in India — when to hire, who to hire first, equity vs salary tradeoffs, and the hiring mistakes that kill early-stage startups.',
    date: '2025-05-30',
    category: 'Founder Growth',
    keywords: 'building startup team india, first startup hire india, startup team equity india, early stage startup hiring india',
    h1: 'Building Your First Startup Team in India: What Founders Get Wrong',
    intro: 'Most early-stage Indian startups hire too early and the wrong people. The result is a burn rate that cannot be sustained, equity diluted to people who leave before the vesting cliff, and organizational complexity that slows decision-making. Here is the honest guide to building a startup team in India.',
    sections: [
      { h2: 'The right time to hire your first employee in India', body: 'The right time to hire your first non-co-founder employee is when you have product-market fit signal — not before. In practical terms: you have at least 10-20 customers who are paying or deeply engaged, you have found one repeatable acquisition channel, and you and your co-founders are consistently overwhelmed by the same type of work.\n\nHiring before this point is almost always premature. You do not know what you need yet. The person you hire for your hypothesis of the problem will often not be the right hire for the actual problem.' },
      { h2: 'Who to hire first: the universal mistake', body: 'Most Indian startups make two early hiring mistakes:\n\n**Hiring a business development person before you have product-market fit**: BD before PMF is evangelism for a product that has not proven it can be sold. The BD person will generate meetings and POCs that go nowhere — and you will spend 6 months not learning what the actual problem is.\n\n**Hiring for the org chart you want, not the company you are**: "We need a VP of Engineering" at 5 people means you are hiring for optics, not function. Hire the most senior technical person who will actually write code, not the most impressive title.' },
      { h2: 'Equity vs salary for early hires in India', body: 'The honest tradeoff table for India:\n\n**Engineer, 3-5 years experience**: ₹25-40L/year market rate. Can you offer ₹18-25L + meaningful equity (0.5-1%)? If yes, you can attract strong engineers. If you cannot offer either, you will get engineers with limited options.\n\n**Product manager, 3-5 years**: ₹20-35L/year market rate. Similar tradeoff — meaningful equity is often more compelling than cash at early stage for PMs who understand startup risk.\n\n**Rule of thumb**: Salary cuts of more than 50% below market rarely work for sustained performance. Equity must be meaningful — 0.5-1% for senior early employees, with proper vesting and an explanation of what it could be worth.' },
    ],
    relatedSlugs: ['how-to-find-a-cofounder-in-india', 'cofounder-equity-split-guide'],
    cityLinks: ['/find-cofounders', '/networking-for-founders', '/startup-community-india'],
    ctaText: 'Find your first team members and co-founders on Build Your Network.',
    ctaBtn: 'Join Free',
  },
  {
    slug: 'linkedin-alternative-founders-india',
    title: 'Why Startup Founders in India Are Moving Away from LinkedIn',
    metaDesc: 'LinkedIn is not built for startup founders. Here is why Indian founders are switching to intent-based platforms for co-founder search, investor access, and founder networking.',
    date: '2025-06-02',
    category: 'Platform Comparisons',
    keywords: 'linkedin alternative founders india, why founders leave linkedin, startup networking not linkedin india, build your network vs linkedin',
    h1: 'Why Startup Founders in India Are Moving Away from LinkedIn',
    intro: 'LinkedIn\'s user base in India has grown dramatically — but founder satisfaction with LinkedIn for startup-specific networking has not. The problem is structural: LinkedIn is optimized for job-seeking and content engagement. Startup founders need something fundamentally different.',
    sections: [
      { h2: 'The specific ways LinkedIn fails startup founders in India', body: 'LinkedIn\'s failures for the startup founder use case are concrete:\n\n**No co-founder intent filter**: You cannot search LinkedIn for "founder actively looking for technical co-founder in Bengaluru within 10 km." You can search by job title, but "Software Engineer at TCS" does not tell you if someone is ready to take the leap.\n\n**Recruiter noise drowns signal**: LinkedIn\'s revenue depends on recruiter subscriptions. The platform is structurally incentivized to deliver recruiting messages to your inbox — which means your actual founder networking messages compete with 20 recruiter InMails for attention.\n\n**Premium cost is prohibitive for early-stage founders**: LinkedIn Premium Career at ₹2,800/month or Sales Navigator at ₹5,500/month is significant burn for a pre-revenue startup. And Premium does not solve the fundamental problem — there is still no intent filter for co-founder search.' },
      { h2: 'What founders are using instead', body: 'The platforms that are capturing Indian founder networking that LinkedIn cannot:\n\n**Build Your Network**: Intent-based co-founder, investor, and mentor discovery. GPS-filtered to your city. Free with 30 daily connections. The only platform where founders explicitly declare "Looking for Co-founder" or "Open to Angel Investing" — making first messages have immediate context.\n\n**Domain-specific Slack and WhatsApp communities**: High noise but occasionally useful for peer founder connections. Best for getting quick answers from founders in the same domain.\n\n**Accelerator alumni networks**: The highest-quality closed networks for founders, but only accessible after program participation.\n\n**IIT/IIM alumni networks**: The trust shortcut that still works better than any platform for warm founder introductions in India.' },
      { h2: 'The feature that makes the difference: declared intent', body: 'The fundamental improvement that intent-based platforms provide over LinkedIn is not a better algorithm — it is forcing users to declare what they are actually looking for.\n\nWhen a founder on Build Your Network sets their profile to "Looking for Co-founder — Technical", they are signaling to every other user that a connection request from them is welcome and expected. The first message does not need to spend three sentences establishing context and legitimacy. Both parties already know why the connection is being made.\n\nThis single change — declared intent before connection — produces fundamentally different networking dynamics. Response rates for intentional networking on purpose-built platforms are 5-10x higher than cold outreach on LinkedIn.' },
    ],
    relatedSlugs: ['startup-networking-india-guide', 'how-to-find-a-cofounder-in-india'],
    cityLinks: ['/linkedin-alternative', '/linkedin-vs-byn', '/best-networking-platform-for-founders', '/networking-for-founders'],
    ctaText: 'Try the intent-based alternative to LinkedIn for founders — Build Your Network.',
    ctaBtn: 'Join BYN Free',
  },
  {
    slug: 'delhi-startup-ecosystem-guide',
    title: 'Delhi NCR Startup Ecosystem: Guide for Founders in 2026',
    metaDesc: 'A practical guide to building a startup in Delhi NCR — Gurugram, Noida, and Delhi — covering the ecosystem, investor access, co-working spaces, and founder networking.',
    date: '2025-06-05',
    category: 'City Guides',
    keywords: 'delhi startup ecosystem, gurgaon startup founders, noida startup ecosystem, delhi ncr startups 2026',
    h1: 'Delhi NCR Startup Ecosystem: A Practical Guide for Founders in 2026',
    intro: 'Delhi NCR encompasses three distinct startup zones — Gurugram, Noida, and Delhi proper — each with different strengths. Understanding which zone fits your startup saves months of misaligned effort.',
    sections: [
      { h2: 'Gurugram vs Noida vs Delhi: which zone is right for your startup', body: '**Gurugram (Gurgaon)**: India\'s B2B SaaS and enterprise startup hub. The concentration of MNC offices, HR tech companies, and a large population of corporate decision-makers makes Gurugram the best location for enterprise-selling startups. If your customers are large companies with procurement budgets, you want to be here.\n\n**Noida**: The IT services and product startup cluster east of Delhi. Lower real estate costs than Gurugram, strong engineering talent from the Sector 62 tech corridor, and growing clusters in gaming, edtech, and media tech. If you are building in consumer tech or media, Noida\'s talent pool and cost structure work well.\n\n**Delhi proper**: Strong for government-adjacent startups, social enterprises, and logistics companies that need proximity to political and regulatory decision-makers. Less of a pure tech startup hub.' },
      { h2: 'The Delhi NCR investor landscape', body: 'Delhi NCR\'s investor community is more enterprise-focused than Bengaluru\'s consumer-internet roots:\n\n**Nexus Venture Partners**: Strong presence in Delhi NCR, with a portfolio heavy in enterprise SaaS and B2B.\n\n**WaterBridge Ventures**: Delhi-based, invests in consumer internet and B2B companies across India.\n\n**Elevation Capital (Saif Partners)**: Based in Gurugram, with a strong track record in consumer internet and fintech.\n\n**Angel networks**: Indian Angel Network is headquartered in Delhi and has a particularly strong deal flow for hardware, sustainability, and enterprise software startups.' },
      { h2: 'Building your founder network in Delhi NCR', body: '**Delhi Startup Hub**: Government-run but genuinely useful — regular events and co-working spaces in central Delhi.\n\n**Nasscom 10000 Startups Delhi chapter**: Strong community events for B2B founders.\n\n**Cyberpark Gurugram**: Hub for enterprise tech startups in Gurugram with regular networking events.\n\n**Build Your Network**: GPS-filtered discovery in Gurugram, Noida, and Delhi lets you find co-founders and investors within 10 km of your workspace. Set your location to your specific zone for the most relevant introductions.' },
    ],
    relatedSlugs: ['bengaluru-startup-ecosystem-guide', 'startup-networking-india-guide'],
    cityLinks: ['/find-startup-mentor', '/angel-investors-india', '/networking-in-delhi', '/networking-in-gurgaon', '/networking-in-noida', '/founders-in-delhi'],
    ctaText: 'Find co-founders and investors in Delhi NCR on Build Your Network.',
    ctaBtn: 'Join Free in Delhi NCR',
  },
  {
    slug: 'fundraising-india-first-check',
    title: 'Getting Your First Investment Check in India: A Founder\'s Honest Guide',
    metaDesc: 'How to get your first investment check in India as an early-stage startup — from the right investors to approach, how to structure the ask, and what actually gets a first meeting.',
    date: '2025-06-08',
    category: 'Fundraising',
    keywords: 'first investment india startup, pre-seed funding india, how to raise first check india, angel investment first time founder india',
    h1: 'Getting Your First Investment Check in India: An Honest Guide',
    intro: 'The first check is the hardest check. You have no track record, limited traction, and are asking someone to believe in a future that does not exist yet. Here is what actually works for getting that first commitment.',
    sections: [
      { h2: 'Who writes first checks in India (and who does not)', body: '**First check writers in India**:\n- Ex-startup founders who have had an exit (₹5L-₹50L tickets)\n- Ex-senior employees of successful startups with ESOP payouts (₹5L-₹25L)\n- Organized angel networks: Mumbai Angels, Indian Angel Network, Lead Angels (₹25L-₹2Cr)\n- Pre-seed funds: Antler, 100X.VC, Gemba Capital (₹2Cr-₹10Cr)\n\n**Who does not write first checks despite seeming like they might**:\n- Venture capitalists at Sequoia, Accel, Matrix — they do seed (₹10Cr+), not pre-seed\n- Corporate innovation programs — they do pilots, not equity investments\n- Most accelerators — they do small cheques (₹5L-₹25L) but usually want more traction than you have' },
      { h2: 'The one thing that gets a first meeting with an Indian angel', body: 'A warm introduction from someone the angel trusts. This single fact drives more first-meeting conversion than any other variable.\n\nThe question is how to get that warm introduction without already knowing the angel. The approach that works:\n\n1. Map the angel\'s portfolio companies\n2. Find founders of those portfolio companies who you have a credible connection to (shared institution, shared industry, mutual contact)\n3. Get a coffee meeting with those founders\n4. If the meeting goes well, ask for an introduction: "I respect your investor\'s judgment — would you be willing to make an introduction if you think BYN is relevant to what they invest in?"\n\nThis takes 4-6 weeks but produces warm introductions with 40-60% conversion to a first meeting vs under 5% for cold outreach.' },
      { h2: 'What to do if you have no network access to angels', body: 'If your network gives you no path to angels, use intent-based platforms:\n\n**Build Your Network**: Investors who have declared "Open to Angel Investing" intent are discoverable by city. This is the most direct route to angels who are actively seeking new investments — the context of your first message is entirely different from a cold email.\n\n**LetsVenture**: India\'s largest angel investment platform. Your startup profile is visible to 5,000+ angels. Not perfect — there is noise — but it is the most accessible structured angel access point in India.\n\n**100X.VC**: Pre-seed focused, no warm intro needed — apply directly. They do 10-15 investments per quarter at ₹50L-₹2Cr.' },
    ],
    relatedSlugs: ['investor-networking-india', 'startup-networking-india-guide'],
    cityLinks: ['/angel-investors-india', '/networking-for-investors', '/find-startup-mentor', '/founders-in-bengaluru', '/founders-in-mumbai'],
    ctaText: 'Find investors who are actively looking on Build Your Network.',
    ctaBtn: 'Find Investors Free',
  },
  {
    slug: 'pune-startup-ecosystem-guide',
    title: 'Pune Startup Ecosystem: Guide for Founders in 2026',
    metaDesc: 'A practical guide to building a startup in Pune — the manufacturing-tech advantage, proximity to Mumbai, investor access, and how to network with founders in the city.',
    date: '2025-06-10',
    category: 'City Guides',
    keywords: 'pune startup ecosystem, startup networking pune, manufacturing tech startups pune, pune startup founders 2026',
    h1: 'Pune Startup Ecosystem: A Practical Guide for Founders in 2026',
    intro: 'Pune is chronically underrated as a startup location. The combination of top engineering colleges, proximity to Mumbai\'s capital markets, lower costs than Bengaluru, and a growing base of manufacturing-tech and SaaS founders makes it a compelling choice — especially for founders building for industrial or automotive customers.',
    sections: [
      { h2: 'Pune\'s unique startup advantages', body: '**Engineering college density**: Pune has one of the highest concentrations of engineering colleges in India — COEP, PICT, VIT Pune, MIT Pune. This creates a large pool of early-career engineers willing to join startups at competitive salaries below Bengaluru market rates.\n\n**Manufacturing proximity**: Pune\'s proximity to India\'s largest automotive and manufacturing clusters (Chakan, Pimpri-Chinchwad) creates direct customer access for industrial IoT, manufacturing SaaS, and supply chain startups. Customers are 30 minutes away, not in a different city.\n\n**Mumbai proximity for capital**: Pune is 3 hours from Mumbai — close enough for regular investor meetings without the Mumbai cost structure. Many Pune founders maintain Bengaluru engineering teams and do Mumbai fundraising trips.' },
      { h2: 'Where founders network in Pune', body: '**Venture Center (NCL Innovation Park)**: One of India\'s premier deep-tech incubators, adjacent to NCL\'s research labs. Strong for materials science, chemistry-tech, and industrial startups.\n\n**COEP Tech Park**: Increasingly active startup community with government support from the Maharashtra Startup Mission.\n\n**Persistent Systems alumni network**: One of the largest alumni networks in Indian product companies — many senior Persistent alumni are active angel investors and advisors in Pune.\n\n**Build Your Network**: GPS-filtered discovery in Pune lets you find co-founders and investors in your specific part of the city — Koregaon Park, Kothrud, Baner, or Hinjewadi.' },
    ],
    relatedSlugs: ['mumbai-startup-ecosystem-guide', 'bengaluru-startup-ecosystem-guide'],
    cityLinks: ['/find-startup-mentor', '/networking-in-pune', '/founders-in-pune', '/find-cofounders-pune'],
    ctaText: 'Find co-founders and investors in Pune on Build Your Network.',
    ctaBtn: 'Join Free in Pune',
  },
  {
    slug: 'networking-india-tier2-cities',
    title: 'Startup Networking in Tier 2 Indian Cities: Jaipur, Kochi, Ahmedabad',
    metaDesc: 'How startup founders in Jaipur, Kochi, and Ahmedabad can build strong networks despite smaller ecosystems — and why Tier 2 city founders have structural advantages.',
    date: '2025-06-13',
    category: 'City Guides',
    keywords: 'startup networking tier 2 india, jaipur startups, kochi startups, ahmedabad startup ecosystem, tier 2 city founder networking',
    h1: 'Startup Networking in Tier 2 Indian Cities: Jaipur, Kochi, Ahmedabad',
    intro: 'Tier 2 cities are not second-class startup locations. Jaipur\'s travel-tech and fashion-tech ecosystem, Kochi\'s sustainability and tourism-tech base, and Ahmedabad\'s MSME-tech and fintech cluster each offer advantages that Bengaluru cannot match for founders building for those specific markets.',
    sections: [
      { h2: 'Why Tier 2 cities can be the right choice', body: 'Three structural advantages that Tier 2 city founders have:\n\n**Customer proximity**: A fashion-tech startup in Jaipur is walking distance from India\'s largest handicraft supply chain. An agri-tech startup in Ahmedabad is 30 minutes from some of India\'s largest agricultural cooperatives. The gap between founder and customer is meaningfully smaller.\n\n**Lower burn rate**: Engineering talent in Tier 2 cities costs 30-50% less than Bengaluru. For pre-seed startups, this translates directly into runway.\n\n**Government support concentration**: State-level startup programs (iStart Rajasthan, Kerala Startup Mission, GUSEC) have more resources and attention per founder than pan-India programs — because fewer founders compete for them.' },
      { h2: 'The networking challenge in Tier 2 cities (and how to solve it)', body: 'The primary networking disadvantage in Tier 2 cities is lower density — fewer founders, fewer events, fewer investors with local presence. The practical solutions:\n\n**Digital-first community building**: Build Your Network\'s GPS radius filter can be set to 200 km, connecting you with founders across your broader region. For Tier 2 founders, the national discover mode is especially valuable.\n\n**Deliberate metro trips**: Monthly or quarterly trips to Bengaluru or Mumbai for investor meetings, co-founder search, and community events. Budget ₹20,000-₹40,000 per quarter for this — it is a legitimate business expense with strong ROI.\n\n**State-specific accelerators**: iStart Rajasthan, KSUM (Kerala Startup Mission), and GUSEC have communities and investor networks specifically designed for Tier 2 founders. Leverage them before trying to access metro networks.' },
    ],
    relatedSlugs: ['startup-networking-india-guide', 'startup-community-india-2025'],
    cityLinks: ['/startup-networking-events', '/startup-community-india', '/networking-in-jaipur', '/networking-in-kochi', '/networking-in-ahmedabad'],
    ctaText: 'Find founders and investors in Tier 2 cities on Build Your Network.',
    ctaBtn: 'Join Free',
  },
  {
    slug: 'b2b-saas-startup-india',
    title: 'Building a B2B SaaS Startup in India: The Founder\'s Playbook',
    metaDesc: 'How to build and sell a B2B SaaS startup in India — from finding enterprise customers to hiring your first sales team and building your investor story.',
    date: '2025-06-16',
    category: 'Founder Growth',
    keywords: 'b2b saas india startup, b2b startup india, enterprise saas india founders, how to sell b2b saas india',
    h1: 'Building a B2B SaaS Startup in India: The Founder\'s Playbook',
    intro: 'B2B SaaS is India\'s strongest startup vertical in 2026 — driven by digital transformation budgets, GST compliance needs, and global Indian diaspora teams buying Indian SaaS. But building and selling B2B SaaS in India has specific dynamics that founders from consumer internet backgrounds consistently misread.',
    sections: [
      { h2: 'The India-specific B2B SaaS pricing reality', body: 'India pricing for B2B SaaS is approximately 20-30% of equivalent US pricing for the same product. This is not a concession — it is a deliberate strategy. The rationale:\n\nYour Indian customers are your fastest route to case studies, feedback, and product refinement. They are geographically proximate, they will answer your WhatsApp messages, and they will tell you exactly what is broken. Use Indian pricing to acquire your first 20 customers fast, build case studies, and use those case studies to go upmarket to global SMBs and enterprises at full pricing.\n\nThe mistake is trying to sell at US pricing in India from day one. You will get long sales cycles, price objections at every stage, and pilot-to-paid conversion rates below 20%.' },
      { h2: 'How to find your first enterprise customers in India', body: 'The three channels that work for B2B SaaS customer acquisition in India:\n\n**Founder network introductions**: The fastest path to a first customer in India is a warm introduction from a founder who has already sold to that customer. This is why being plugged into the right founder community — Build Your Network, YC alumni India, accelerator cohorts — is directly tied to revenue.\n\n**NASSCOM ecosystem introductions**: For enterprise customers in IT, BFS, and healthcare, NASSCOM\'s enterprise connect programs provide introductions that would otherwise take 6-12 months of cold outreach to arrange.\n\n**Domain-specific communities**: If you are building HR tech, attend HR Conclave India. If you are building fintech, attend FICCI fintech events. The decision-makers at enterprise companies attend these events specifically to find new vendors.' },
    ],
    relatedSlugs: ['startup-networking-india-guide', 'building-startup-team-india'],
    cityLinks: ['/professional-networking', '/business-networking-app', '/networking-in-bengaluru', '/networking-in-gurgaon', '/startup-community-india'],
    ctaText: 'Connect with B2B SaaS founders and investors across India on Build Your Network.',
    ctaBtn: 'Join Free',
  },
  {
    slug: 'chennai-startup-ecosystem-guide',
    title: 'Chennai Startup Ecosystem: Guide for Founders in 2026',
    metaDesc: 'A guide to building a startup in Chennai — IIT Madras Research Park, the hardware and deep-tech ecosystem, investor access, and founder networking in the city.',
    date: '2025-06-19',
    category: 'City Guides',
    keywords: 'chennai startup ecosystem, iit madras startups, hardware startup india, deep tech startups chennai 2026',
    h1: 'Chennai Startup Ecosystem: A Practical Guide for Founders in 2026',
    intro: 'Chennai is India\'s premier location for hardware, deep-tech, and automotive-tech startups — anchored by IIT Madras Research Park, one of the most productive startup incubators in Asia. If you are building anything with physical components, Chennai gives you advantages that software-first cities cannot.',
    sections: [
      { h2: 'What makes Chennai different from other Indian startup cities', body: '**IIT Madras Research Park**: India\'s most productive deep-tech startup incubator by commercialization rate. Companies like SigTuple, Uniphore, and Mad Street Den originated from this ecosystem. Access to faculty co-founders and research lab partnerships is the defining advantage.\n\n**Hardware expertise concentration**: Chennai\'s manufacturing heritage — automotive (Ford, Hyundai, BMW, Renault-Nissan all manufacture in Chennai) — creates a talent pool of manufacturing, supply chain, and embedded systems engineers that does not exist at the same scale in Bengaluru.\n\n**SIPCOT IT Park and Tidel Park**: Software export hubs that have produced a large pool of senior engineers who are increasingly open to startup equity in the current job market.' },
      { h2: 'Building your founder network in Chennai', body: '**IIT Madras Research Park events**: The single best networking venue in Chennai for deep-tech and hardware founders. Regular events, high-quality founders, and direct access to the IIT Madras faculty network.\n\n**NASSCOM Chennai chapter**: Strong for software product founders — regular community events and enterprise connect programs.\n\n**TiE Chennai**: One of India\'s most active TiE chapters, with a strong mentor network and organized angel deal flows.\n\n**Build Your Network**: GPS-filtered discovery lets you find co-founders and investors in Chennai — Adyar, Anna Nagar, OMR, or Tidel Park area — within your chosen radius.' },
    ],
    relatedSlugs: ['bengaluru-startup-ecosystem-guide', 'hyderabad-startup-ecosystem-guide'],
    cityLinks: ['/find-startup-mentor', '/networking-in-chennai', '/founders-in-chennai', '/find-cofounders-chennai'],
    ctaText: 'Find co-founders and investors in Chennai on Build Your Network.',
    ctaBtn: 'Join Free in Chennai',
  },
  {
    slug: 'startup-india-scheme-guide',
    title: 'Startup India Scheme: What Founders Actually Get (and What They Don\'t)',
    metaDesc: 'An honest guide to the Startup India government scheme — the real benefits, the registration process, tax exemptions, and what founders should use it for.',
    date: '2025-06-22',
    category: 'Founder Growth',
    keywords: 'startup india scheme, dpiit recognition startup india, startup india registration benefits, government startup scheme india',
    h1: 'Startup India Scheme: What Founders Actually Get (and What They Don\'t)',
    intro: 'The Startup India scheme is widely discussed and poorly understood. Most founders either dismiss it entirely ("government schemes are useless") or have unrealistic expectations ("you get free money"). The truth is more nuanced — there are real, specific benefits worth getting, and the process is simpler than most founders think.',
    sections: [
      { h2: 'The DPIIT recognition: what it actually unlocks', body: 'DPIIT recognition (the formal Startup India registration) is free and takes 2-4 weeks. The actual benefits:\n\n**Tax exemption on profits (Section 80-IAC)**: 100% tax exemption on profits for 3 consecutive years out of the first 10 years. Requires a separate application beyond DPIIT recognition, and applies only if you are profitable — which most startups are not in their first 3 years. Still worth getting when relevant.\n\n**Angel tax exemption (Section 56(2)(viib))**: DPIIT-recognized startups are exempt from angel tax on investment received at above book value. This is the most practically useful benefit — it removes a significant compliance burden when raising angel rounds.\n\n**Fast-track IP filing**: 80% fee reduction on patent, trademark, and design applications. If you have IP worth protecting, this is significant.\n\n**Self-certification for 6 labour and 3 environment laws**: Reduces compliance burden in the first years.' },
      { h2: 'How to get DPIIT recognition (the actual process)', body: 'The process is:\n\n1. Register your startup as a Private Limited Company, LLP, or Registered Partnership\n2. Go to startupindia.gov.in and create an account\n3. Apply for DPIIT recognition — you need your incorporation certificate, PAN, and a brief description of your innovation\n4. Wait 2-4 weeks for recognition\n\nThe innovation criterion is broadly interpreted — you do not need a patent or research paper. A product that uses technology to solve a problem in a novel way qualifies. Most software startups qualify without any issues.\n\nCost: effectively zero. Your CA will charge ₹3,000-₹10,000 to handle the filing if you prefer not to do it yourself.' },
      { h2: 'What the scheme does not do', body: 'Common misconceptions:\n\n**It does not give you direct grant money**: The Startup India scheme is a recognition program, not a grant program. Direct grant programs (like TIDE 2.0, MSME Technology Centers, or state-level schemes) exist separately and require separate applications.\n\n**It does not guarantee bank loans**: Banks still evaluate your business on standard credit criteria. Recognition helps marginally with some government-backed schemes but does not replace traction-based lending criteria.\n\n**It does not help with customer acquisition**: Being "DPIIT-recognized" does not automatically open enterprise customer doors. Some procurement teams care; most do not.' },
    ],
    relatedSlugs: ['fundraising-india-first-check', 'building-startup-team-india'],
    cityLinks: ['/networking-for-founders', '/startup-community-india', '/angel-investors-india'],
    ctaText: 'Connect with founders who have navigated Startup India registration on Build Your Network.',
    ctaBtn: 'Join Free',
  },
  {
    slug: 'cofounder-relationship-management',
    title: 'Managing Your Co-Founder Relationship: What Breaks Startups',
    metaDesc: 'The co-founder relationship is the most important factor in startup survival. Here is how to build and maintain a healthy co-founder relationship — and what warning signs to watch for.',
    date: '2025-06-25',
    category: 'Co-founder Search',
    keywords: 'cofounder relationship advice, managing cofounder conflict, startup cofounder problems, cofounder communication startup',
    h1: 'Managing Your Co-Founder Relationship: What Breaks Startups',
    intro: 'Co-founder conflicts are the number one reason startups fail after achieving initial product-market fit. The most common story: two founders build something that works, then fall apart over equity, credit, or decision authority just when the company needed stability. This guide covers what actually breaks co-founder relationships and how to prevent it.',
    sections: [
      { h2: 'The four conversations co-founders avoid having early', body: '**Equity and dilution expectations**: Most co-founders agree on the initial split but never discuss how they will approach dilution in future rounds, when and whether they might bring on a third co-founder, or what happens to unvested equity if the company pivots.\n\n**Salary and financial expectations**: When does each co-founder expect to return to market salary? What if one co-founder has family obligations that require a specific minimum? These conversations are uncomfortable but critical.\n\n**Role evolution**: The roles that make sense at a 5-person company are usually wrong at a 20-person company. Who leads what as the company grows? Who has final say on product vs. technical decisions?\n\n**Exit preferences**: One co-founder wants to build a generational company. The other wants to sell in 5 years. These preferences will create conflict the moment an acquisition offer arrives — and the conversation is much easier to have before that moment.' },
      { h2: 'Warning signs of a co-founder relationship in distress', body: 'Four early warning signs:\n\n1. **One co-founder stops sharing bad news**: When a co-founder starts filtering information before sharing it, it usually means they are anticipating negative judgment rather than collaborative problem-solving.\n\n2. **Credit attribution becomes contested**: "I built that" conversations about features, customer relationships, or investor introductions are a leading indicator of equity-related resentment.\n\n3. **Decisions are being made unilaterally**: If one co-founder starts executing on decisions without the other\'s input — and stops in response to feedback — that is a healthy dynamic. If they continue unilaterally, it is not.\n\n4. **Outside relationships become load-bearing**: When co-founders are venting to employees, investors, or spouses about each other, the relationship has already moved into a destructive pattern.' },
      { h2: 'How to address co-founder conflict before it becomes terminal', body: 'The interventions that work:\n\n**Structured weekly check-ins with a specific agenda**: Not a status meeting — a relationship maintenance meeting. "What is working in how we are collaborating? What is not working? What do you need from me this week that I am not providing?" Takes 30 minutes. Run it every week.\n\n**Bring in a neutral third party before you are in crisis**: An advisor, investor, or startup coach who both co-founders respect can facilitate hard conversations that are impossible to have directly. Waiting until crisis makes this significantly harder.\n\n**Document decisions explicitly**: The most common co-founder conflict source is "we agreed to X" when one person remembers Y. A shared decision log (even a simple Notion doc) removes a large category of conflict.' },
    ],
    relatedSlugs: ['how-to-find-a-cofounder-in-india', 'cofounder-equity-split-guide'],
    cityLinks: ['/find-cofounders', '/networking-for-founders'],
    ctaText: 'Find the right co-founder with Build Your Network — intent-based from day one.',
    ctaBtn: 'Start Co-founder Search',
  },
];

// Extend SEO_PAGES with blog entries (must run after ARTICLES is defined)
SEO_PAGES.push({ slug: 'blog', label: 'Blog Index', schema: 'Blog', priority: '0.8' });
ARTICLES.forEach(a => SEO_PAGES.push({ slug: 'blog/' + a.slug, label: a.title, schema: 'Article+BreadcrumbList', priority: '0.7' }));

// Extend SEO_PAGES with 301 new category pages (7 categories × 43 cities)
CATEGORY_SLUGS.forEach(cat => {
  Object.keys(CITIES).forEach(citySlug => {
    const city = CITIES[citySlug];
    SEO_PAGES.push({
      slug:  cat + '-' + citySlug,
      label: CATEGORY_INTENTS[cat].h1(city),
      schema:'WebPage+FAQPage+BreadcrumbList',
      priority: '0.7',
    });
  });
});

function blogShell(head, body, BASE) {
  const E = escHtml;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
${head}
<meta name="theme-color" content="#0F766E">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
<link rel="icon" href="/assets/logo.png" type="image/png">
<style>
:root{--bg:#FFF4EC;--bg2:#FDE8D7;--card:#fff;--primary:#0F766E;--hl:#CCFBF1;--text:#1F2937;--muted:#6B7280;--border:rgba(253,232,215,.8)}
*{margin:0;padding:0;box-sizing:border-box}body{font-family:'Inter',-apple-system,sans-serif;background:var(--bg);color:var(--text);-webkit-font-smoothing:antialiased}
nav{position:fixed;top:0;left:0;right:0;z-index:100;background:rgba(255,244,236,.95);backdrop-filter:blur(20px);border-bottom:1px solid var(--border)}
.nav-inner{max-width:1100px;margin:0 auto;padding:14px 24px;display:flex;align-items:center;justify-content:space-between}
.logo{font-weight:800;font-size:18px;color:var(--primary);text-decoration:none;display:inline-flex;align-items:center;gap:8px}
.logo img{width:26px;height:26px;border-radius:6px}
.nav-cta{background:var(--primary);color:#fff;padding:9px 18px;border-radius:8px;font-weight:600;font-size:13px;text-decoration:none}
.wrap{max-width:820px;margin:0 auto;padding:100px 24px 80px}
footer{border-top:1px solid var(--bg2);padding:24px;text-align:center;font-size:12px;color:var(--muted)}
footer a{color:var(--primary);text-decoration:none}
@media(max-width:640px){.wrap{padding:80px 16px 60px}}
${body.css || ''}
</style>
</head>
<body>
<nav><div class="nav-inner">
  <a href="/" class="logo"><img src="/assets/logo.png" alt="Build Your Network">BuildYourNetwork</a>
  <a href="/signup" class="nav-cta">Join Free</a>
</div></nav>
<div class="wrap">${body.html}</div>
<footer><p>&copy; 2026 <a href="/">BuildYourNetwork</a> &middot; <a href="/privacy">Privacy</a> &middot; <a href="/terms">Terms</a> &middot; <a href="/blog">Blog</a></p></footer>
${COOKIE_BANNER_SNIPPET}
</body></html>`;
}

app.get('/blog', (req, res) => {
  const BASE = process.env.BASE_URL || 'https://buildyournetwork.online';
  const E = escHtml;
  const categories = [...new Set(ARTICLES.map(a => a.category))];
  const head = `
<title>Startup Networking &amp; Founder Growth Blog | Build Your Network</title>
<link rel="canonical" href="${BASE}/blog">
<meta name="description" content="Practical guides for startup founders in India — co-founder search, investor networking, city ecosystem guides, and founder growth strategies.">
<meta name="robots" content="index, follow, max-snippet:-1, max-image-preview:large">
<meta property="og:type" content="website">
<meta property="og:url" content="${BASE}/blog">
<meta property="og:title" content="Startup Networking &amp; Founder Growth Blog | Build Your Network">
<meta property="og:description" content="Practical guides for startup founders in India — co-founder search, investor networking, city ecosystem guides, and founder growth strategies.">
<meta property="og:site_name" content="Build Your Network">
<script type="application/ld+json">${JSON.stringify({
    '@context':'https://schema.org',
    '@type':'Blog',
    'name':'Build Your Network — Founder Blog',
    'url': BASE + '/blog',
    'description':'Practical guides for startup founders in India on co-founder search, investor networking, and founder growth.',
    'publisher':{'@type':'Organization','name':'Build Your Network','url': BASE},
  })}</script>`;

  const articleCards = ARTICLES.map(a => `
<article class="card">
  <span class="cat">${E(a.category)}</span>
  <a href="/blog/${E(a.slug)}" class="card-title">${E(a.title)}</a>
  <p class="card-desc">${E(a.metaDesc)}</p>
  <div class="card-meta"><time datetime="${E(a.date)}">${new Date(a.date).toLocaleDateString('en-IN',{year:'numeric',month:'long',day:'numeric'})}</time></div>
</article>`).join('');

  const css = `.bc{font-size:13px;color:var(--muted);margin-bottom:28px}.bc a{color:var(--primary);text-decoration:none}
h1{font-size:clamp(24px,4vw,36px);font-weight:800;letter-spacing:-.5px;margin-bottom:12px}
.lead{font-size:16px;color:var(--muted);margin-bottom:40px;line-height:1.7}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:20px;margin-bottom:48px}
.card{background:var(--card);border-radius:16px;padding:24px;border:1px solid var(--bg2)}
.cat{display:inline-block;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--primary);background:var(--hl);padding:3px 8px;border-radius:4px;margin-bottom:10px}
.card-title{display:block;font-size:16px;font-weight:700;color:var(--text);text-decoration:none;margin-bottom:8px;line-height:1.4}
.card-title:hover{color:var(--primary)}
.card-desc{font-size:13px;color:var(--muted);line-height:1.6;margin-bottom:12px}
.card-meta{font-size:12px;color:var(--muted)}
@media(max-width:580px){.grid{grid-template-columns:1fr}}`;

  const html = `
<p class="bc"><a href="/">Home</a> › Blog</p>
<h1>Startup Networking &amp; Founder Growth</h1>
<p class="lead">Practical guides for founders in India — co-founder search, investor networking, city ecosystem deep-dives, and what actually moves the needle.</p>
<div class="grid">${articleCards}</div>`;

  seoPageViews.set('blog', (seoPageViews.get('blog') || 0) + 1);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=21600'); // 6h — index refreshes when articles are added
  res.setHeader('Vary', 'Accept-Encoding');
  res.send(undashHtml(blogShell(head, { html, css }, BASE)));
});

app.get('/blog/:slug', (req, res) => {
  const BASE = process.env.BASE_URL || 'https://buildyournetwork.online';
  const article = ARTICLES.find(a => a.slug === req.params.slug);
  if (!article) return res.status(404).json({ error: 'Not found' });
  const E = escHtml;
  const canonical = BASE + '/blog/' + article.slug;
  const related = ARTICLES.filter(a => article.relatedSlugs.includes(a.slug));
  const dateStr = new Date(article.date).toLocaleDateString('en-IN', { year:'numeric', month:'long', day:'numeric' });

  const jsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Article',
        'headline': article.title,
        'description': article.metaDesc,
        'url': canonical,
        'datePublished': article.date,
        'dateModified': article.date,
        'author': { '@type': 'Organization', 'name': 'Build Your Network', 'url': BASE },
        'publisher': { '@type': 'Organization', 'name': 'Build Your Network', 'url': BASE, 'logo': { '@type': 'ImageObject', 'url': BASE + '/assets/logo.png', 'width': 512, 'height': 512 } },
        'image': { '@type': 'ImageObject', 'url': BASE + '/assets/logo.png', 'width': 512, 'height': 512 },
        'inLanguage': 'en-IN',
        'keywords': article.keywords,
        'about': { '@type': 'Organization', 'name': 'Build Your Network', 'url': BASE },
        'speakable': { '@type': 'SpeakableSpecification', 'cssSelector': ['.direct-answer'] },
        'mainEntityOfPage': { '@type': 'WebPage', '@id': canonical },
      },
      {
        '@type': 'BreadcrumbList',
        'itemListElement': [
          { '@type': 'ListItem', 'position': 1, 'name': 'Home', 'item': BASE + '/' },
          { '@type': 'ListItem', 'position': 2, 'name': 'Blog', 'item': BASE + '/blog' },
          { '@type': 'ListItem', 'position': 3, 'name': article.title, 'item': canonical },
        ],
      },
    ],
  });

  const head = `
<title>${E(article.title)} | Build Your Network</title>
<link rel="canonical" href="${canonical}">
<meta name="description" content="${E(article.metaDesc)}">
<meta name="keywords" content="${E(article.keywords)}">
<meta name="robots" content="index, follow, max-snippet:-1, max-image-preview:large">
<meta property="og:type" content="article">
<meta property="og:url" content="${canonical}">
<meta property="og:title" content="${E(article.title)}">
<meta property="og:description" content="${E(article.metaDesc)}">
<meta property="og:site_name" content="Build Your Network">
<meta property="og:locale" content="en_IN">
<meta property="article:published_time" content="${article.date}">
<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="${E(article.title)}">
<meta name="twitter:description" content="${E(article.metaDesc)}">
<script type="application/ld+json">${jsonLd}</script>`;

  const sectionsHtml = article.sections.map(s => `
<h2>${E(s.h2)}</h2>
<div class="body-text">${E(s.body).replace(/\n\n/g,'</p><p>').replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>').replace(/^/,'<p>').replace(/$/,'</p>').replace(/<\/p><p>(\d+\.\s)/g,'</p><p class="li">$1').replace(/\n- /g,'</li><li>').replace(/\n1\. /g,'<br>')}</div>`).join('');

  const relatedHtml = related.length ? `<div class="related"><h3>Related guides</h3>${related.map(r => `<a href="/blog/${E(r.slug)}">${E(r.title)}</a>`).join('')}</div>` : '';
  const cityHtml = article.cityLinks.length ? `<div class="city-links"><h3>Explore by city</h3>${article.cityLinks.map(c => `<a href="${E(c)}">${E(c.replace(/^\//, '').replace(/-/g,' ').replace(/\b\w/g, l => l.toUpperCase()))}</a>`).join('')}</div>` : '';

  const css = `.bc{font-size:13px;color:var(--muted);margin-bottom:28px}.bc a{color:var(--primary);text-decoration:none}
.cat{display:inline-block;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--primary);background:var(--hl);padding:3px 8px;border-radius:4px;margin-bottom:12px}
h1{font-size:clamp(24px,4vw,36px);font-weight:800;letter-spacing:-.5px;margin-bottom:16px;line-height:1.2}
.meta{font-size:13px;color:var(--muted);margin-bottom:32px}
.intro{font-size:17px;color:var(--muted);line-height:1.8;margin-bottom:24px;border-left:3px solid var(--primary);padding-left:16px}
.takeaways{background:#f0fdf9;border-left:4px solid var(--primary);border-radius:0 12px 12px 0;padding:16px 20px;margin-bottom:40px}
.takeaways strong{display:block;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--primary);margin-bottom:8px}
.takeaways ul{margin-left:16px;font-size:14px;line-height:1.8;color:#374151}
h2{font-size:clamp(18px,3vw,22px);font-weight:700;margin:40px 0 12px;letter-spacing:-.3px}
.body-text{font-size:15px;line-height:1.8;color:#374151;margin-bottom:24px}
.body-text p{margin-bottom:14px}
.body-text strong{color:var(--text)}
.cta-inline{background:var(--primary);border-radius:16px;padding:32px;text-align:center;color:#fff;margin:48px 0}
.cta-inline h3{font-size:18px;font-weight:700;margin-bottom:8px}
.cta-inline p{font-size:14px;opacity:.85;margin-bottom:16px}
.cta-inline a{display:inline-block;background:#fff;color:var(--primary);text-decoration:none;padding:10px 22px;border-radius:8px;font-weight:700;font-size:14px}
.related,.city-links{background:var(--bg2);border-radius:14px;padding:24px;margin-bottom:24px}
.related h3,.city-links h3{font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);margin-bottom:12px}
.related a,.city-links a{display:inline-block;background:#fff;color:var(--primary);text-decoration:none;font-size:13px;font-weight:500;padding:6px 14px;border-radius:7px;margin:3px;border:1px solid rgba(15,118,110,.15)}`;

  const takeawayItems = article.sections.slice(0, 3).map(s => `<li>${E(s.h2)}</li>`).join('');
  const html = `
<p class="bc"><a href="/">Home</a> › <a href="/blog">Blog</a> › ${E(article.category)}</p>
<span class="cat">${E(article.category)}</span>
<h1>${E(article.h1)}</h1>
<p class="meta"><time datetime="${article.date}">${dateStr}</time></p>
<p class="intro">${E(article.intro)}</p>
<div class="takeaways" aria-label="Key takeaways"><strong>Key takeaways</strong><ul>${takeawayItems}</ul></div>
${sectionsHtml}
<div class="cta-inline">
  <h3>${E(article.ctaText)}</h3>
  <p>Free to join. No install. Works in your browser.</p>
  <a href="/signup">${E(article.ctaBtn)} &#8594;</a>
</div>
${relatedHtml}
${cityHtml}`;

  seoPageViews.set('blog/' + article.slug, (seoPageViews.get('blog/' + article.slug) || 0) + 1);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=86400'); // 24h — article content is static
  res.setHeader('Vary', 'Accept-Encoding');
  res.send(undashHtml(blogShell(head, { html, css }, BASE)));
});

// ── PHASE 5 — Public founder profile pages (crawlable, no auth) ──────────────
// Safe public fields only — email, lat, lng, password, otp, push_token excluded by select.
// A25 eligibility gate: profile_score >= 60, trust_score >= 10, not banned, not deleted, verified,
// onboarding complete. email_verified/onboarding_stage/deleted_at are selected only to be checked
// below — never rendered onto the page itself.
const PROFILE_PUBLIC_FIELDS = 'id,name,bio,photos,location,intent,interests,skills,currently_exploring,working_on,profile_score,trust_score,is_profile_complete,banned,instagram,linkedin,website,created_at,email_verified,onboarding_stage,deleted_at';

app.get('/founders/:id', async (req, res) => {
  try {
    const id = req.params.id;
    // Validate UUID format to prevent unnecessary DB queries
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      return res.status(404).json({ error: 'Not found' });
    }
    const { data: user } = await supabase.from('users')
      .select(PROFILE_PUBLIC_FIELDS).eq('id', id).maybeSingle();
    // A25: this used to gate only on profile_score/trust_score/banned - never on deleted_at,
    // email_verified or onboarding_stage, none of which were even selected. anonymizeUser() (soft
    // delete) never touches profile_score/trust_score, so a deleted account that once cleared the
    // score bar kept a public, indexable "Deleted User" page forever; an unverified or onboarding-
    // incomplete account could equally clear the score bar (a function of filled-in fields, unrelated
    // to verification) and get an identical page despite not meeting BYN's own "active user"
    // definition enforced everywhere else. Every failure below - nonexistent, malformed, unverified,
    // incomplete, deleted, banned, or below either score threshold - is deliberately the SAME 404
    // with the SAME body: "does not exist" and "exists but ineligible" must not be distinguishable
    // from the outside, so this endpoint never leaks account state.
    if (!user || user.banned || user.deleted_at || user.email_verified !== true || user.onboarding_stage !== 'complete'
      || (user.profile_score || 0) < 60 || (user.trust_score || 0) < 10) {
      return res.status(404).json({ error: 'Not found' });
    }
    const BASE = process.env.BASE_URL || 'https://buildyournetwork.online';
    const canonical = BASE + '/founders/' + id;
    const E = escHtml;
    const name = E(user.name || 'Founder');
    const bio  = E((user.bio || '').slice(0, 300));
    const location = E(user.location || 'India');
    const intent = E((Array.isArray(user.intent) ? user.intent : [user.intent || '']).filter(Boolean).join(', '));
    const skills = (user.skills || []).slice(0, 8).map(s => E(s));
    const interests = (user.interests || []).slice(0, 6).map(i => E(i));
    const photo = (user.photos || [])[0] || null;
    const metaTitle = name + (location ? ': Startup Founder in ' + location : ': Startup Founder') + ' | Build Your Network';
    const metaDesc = (user.bio || '').slice(0, 155) || ('Founder profile for ' + (user.name || 'a startup founder') + ' on Build Your Network, the intent-based founder networking platform in India.');

    const personSchema = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'Person',
      'name': user.name,
      'url': canonical,
      'description': user.bio || undefined,
      'jobTitle': intent || 'Startup Founder',
      'knowsAbout': [...(user.skills || []), ...(user.interests || [])].slice(0, 12),
      'workLocation': user.location ? { '@type': 'Place', 'name': user.location } : undefined,
      'memberOf': { '@type': 'Organization', 'name': 'Build Your Network', 'url': BASE },
      ...(photo ? { 'image': photo } : {}),
      ...(user.linkedin ? { 'sameAs': [user.linkedin] } : {}),
    }).replace(/</g, '\\u003c');

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${E(metaTitle)}</title>
<link rel="canonical" href="${canonical}">
<meta name="description" content="${E(metaDesc)}">
<meta name="robots" content="index, follow, max-snippet:-1">
<meta property="og:type" content="profile">
<meta property="og:url" content="${canonical}">
<meta property="og:title" content="${E(metaTitle)}">
<meta property="og:description" content="${E(metaDesc)}">
${photo ? '<meta property="og:image" content="' + E(photo) + '">' : ''}
<meta property="og:site_name" content="Build Your Network">
<meta property="og:locale" content="en_IN">
<meta name="twitter:card" content="${photo ? 'summary_large_image' : 'summary'}">
<meta name="twitter:title" content="${E(metaTitle)}">
<meta name="twitter:description" content="${E(metaDesc)}">
${photo ? '<meta name="twitter:image" content="' + E(photo) + '">' : ''}
<script type="application/ld+json">${personSchema}</script>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800&display=swap" rel="stylesheet">
<link rel="icon" href="/assets/logo.png" type="image/png">
<style>
:root{--bg:#FFF4EC;--bg2:#FDE8D7;--card:#fff;--primary:#0F766E;--hl:#CCFBF1;--text:#1F2937;--muted:#6B7280}
*{margin:0;padding:0;box-sizing:border-box}body{font-family:'Inter',-apple-system,sans-serif;background:var(--bg);color:var(--text);-webkit-font-smoothing:antialiased}
nav{position:fixed;top:0;left:0;right:0;z-index:100;background:rgba(255,244,236,.95);backdrop-filter:blur(20px);border-bottom:1px solid rgba(253,232,215,.6)}
.nav-inner{max-width:900px;margin:0 auto;padding:14px 24px;display:flex;align-items:center;justify-content:space-between}
.logo{font-weight:800;font-size:18px;color:var(--primary);text-decoration:none;display:inline-flex;align-items:center;gap:8px}
.logo img{width:26px;height:26px;border-radius:6px}
.nav-cta{background:var(--primary);color:#fff;padding:9px 18px;border-radius:8px;font-weight:600;font-size:13px;text-decoration:none}
.wrap{max-width:700px;margin:0 auto;padding:100px 24px 80px}
.bc{font-size:13px;color:var(--muted);margin-bottom:28px}.bc a{color:var(--primary);text-decoration:none}
.profile-head{display:flex;gap:20px;align-items:flex-start;margin-bottom:32px}
.avatar{width:80px;height:80px;border-radius:16px;object-fit:cover;background:var(--bg2);flex-shrink:0}
.avatar-ph{width:80px;height:80px;border-radius:16px;background:var(--hl);display:flex;align-items:center;justify-content:center;font-size:32px;font-weight:800;color:var(--primary);flex-shrink:0}
.ph-info h1{font-size:clamp(20px,3.5vw,28px);font-weight:800;letter-spacing:-.5px;margin-bottom:6px}
.location{font-size:14px;color:var(--muted);margin-bottom:8px}
.intent-tag{display:inline-block;background:var(--hl);color:var(--primary);font-size:12px;font-weight:600;padding:3px 10px;border-radius:100px;margin-right:6px;margin-bottom:4px}
.bio{font-size:15px;color:var(--muted);line-height:1.7;margin-bottom:32px}
.pills-label{font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);margin-bottom:10px}
.pills{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:28px}
.pill{background:var(--card);border:1px solid var(--bg2);border-radius:8px;padding:6px 14px;font-size:13px;color:var(--text);font-weight:500}
.cta-block{background:var(--primary);border-radius:16px;padding:32px 28px;text-align:center;color:#fff;margin-top:40px}
.cta-block h2{font-size:18px;font-weight:800;margin-bottom:8px}
.cta-block p{font-size:14px;opacity:.85;margin-bottom:18px}
.cta-block a{display:inline-flex;align-items:center;gap:8px;padding:12px 24px;background:#fff;color:var(--primary);text-decoration:none;border-radius:8px;font-weight:700;font-size:14px}
.links{display:flex;gap:12px;flex-wrap:wrap;margin-bottom:32px}
.ext-link{display:inline-flex;align-items:center;gap:6px;font-size:13px;color:var(--primary);text-decoration:none;font-weight:600;background:var(--card);border:1px solid var(--bg2);border-radius:8px;padding:7px 14px}
footer{border-top:1px solid var(--bg2);padding:24px;text-align:center;font-size:12px;color:var(--muted)}
footer a{color:var(--primary);text-decoration:none}
@media(max-width:480px){.profile-head{flex-direction:column}.wrap{padding:80px 16px 60px}}
</style>
</head>
<body>
<nav><div class="nav-inner">
  <a href="/" class="logo"><img src="/assets/logo.png" alt="Build Your Network">BuildYourNetwork</a>
  <a href="/signup" class="nav-cta">Join Free</a>
</div></nav>
<div class="wrap">
  <p class="bc"><a href="/">Home</a> › <a href="/networking-for-founders">Founder Network</a> › ${name}</p>
  <div class="profile-head" itemscope itemtype="https://schema.org/Person">
    ${photo ? '<img class="avatar" src="' + E(photo) + '" alt="' + name + '" itemprop="image">' : '<div class="avatar-ph">' + (user.name || 'F').charAt(0).toUpperCase() + '</div>'}
    <div class="ph-info">
      <h1 itemprop="name">${name}</h1>
      ${location ? '<p class="location" itemprop="workLocation">' + location + '</p>' : ''}
      ${intent ? intent.split(',').map(i => '<span class="intent-tag">' + i.trim() + '</span>').join('') : ''}
    </div>
  </div>
  ${bio ? '<p class="bio">' + bio + '</p>' : ''}
  ${skills.length ? '<p class="pills-label">Skills</p><div class="pills">' + skills.map(s => '<span class="pill">' + s + '</span>').join('') + '</div>' : ''}
  ${interests.length ? '<p class="pills-label">Interests</p><div class="pills">' + interests.map(i => '<span class="pill">' + i + '</span>').join('') + '</div>' : ''}
  ${(user.linkedin || user.website) ? '<div class="links">' + (user.linkedin ? '<a class="ext-link" href="' + E(user.linkedin) + '" rel="noopener" target="_blank">LinkedIn</a>' : '') + (user.website ? '<a class="ext-link" href="' + E(user.website) + '" rel="noopener" target="_blank">Website</a>' : '') + '</div>' : ''}
  <div class="cta-block">
    <h2>Connect with ${name} on Build Your Network</h2>
    <p>Join free to send a connection request. Intent-based discovery, no cold DMs.</p>
    <a href="/signup">Join BYN Free &#8594;</a>
  </div>
</div>
<footer><p>&copy; 2026 <a href="/">BuildYourNetwork</a> &middot; <a href="/privacy">Privacy</a> &middot; <a href="/terms">Terms</a></p></footer>
</body></html>`;

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=60');
    res.setHeader('Vary', 'Accept-Encoding');
    res.send(html);
  } catch(e) {
    console.error('Public profile page error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── PHASE 5 — Webmaster verification + IndexNow ──────────────────────────────
// Google Search Console: set GSC_VERIFICATION env var to the token from the
// verification file URL (e.g. for google<TOKEN>.html set GSC_VERIFICATION=<TOKEN>)
if (process.env.GSC_VERIFICATION) {
  app.get('/google' + process.env.GSC_VERIFICATION + '.html', (req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.send('google-site-verification: ' + process.env.GSC_VERIFICATION);
  });
}

// Bing Webmaster Tools: set BING_VERIFICATION env var to the BingSiteAuth key
if (process.env.BING_VERIFICATION) {
  app.get('/BingSiteAuth.xml', (req, res) => {
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.send('<?xml version="1.0"?>\n<users>\n  <user>' + process.env.BING_VERIFICATION + '</user>\n</users>');
  });
}

// IndexNow — key file served at /<KEY>.txt; submission fires on startup
// Set INDEXNOW_KEY env var to a random UUID (generate once, reuse forever)
const INDEXNOW_KEY = process.env.INDEXNOW_KEY || null;
if (INDEXNOW_KEY) {
  app.get('/' + INDEXNOW_KEY + '.txt', (req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(INDEXNOW_KEY);
  });
}

// sitemap.xml and robots.txt are registered before express.static (above)


// Old app download links. They served the retired May 2026 app, which no longer gets security fixes, so they
// open the website until the new app is on Google Play.
app.get(['/download/android', '/apk/:filename'], (req, res) => res.redirect(302, 'https://buildyournetwork.online/'));

// ── MULTER / STORAGE ──
const ALLOWED_MIMETYPES = ['image/jpeg','image/png','image/webp'];
const WRONG_FILE_TYPE = 'Only JPEG, PNG, and WebP images are allowed';

const cloudinaryStorage = USE_CLOUDINARY ? new CloudinaryStorage({
  cloudinary,
  params: {
    folder: 'networkapp',
    allowed_formats: ['jpg','jpeg','png','webp'],
    transformation: [{ width: 1600, height: 1600, crop: 'limit', quality: 'auto', fetch_format: 'auto' }],
  },
}) : null;

const ALLOWED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

const diskStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, path.join(__dirname, 'public/uploads')),
  filename:    (req, file, cb) => cb(null, uuidv4() + path.extname(file.originalname).toLowerCase())
});

// Pictures sent in a chat. 'authenticated' files can only be opened with a signed address, and that address
// stays on this server: members get the picture from GET /api/messages/:connId/picture/:messageId, which
// checks who is asking. Making a new JPEG also drops what the phone wrote in the file, such as where it was taken.
const CHAT_PICTURE_FOLDER = 'networkapp-chat';
const chatPictureStorage = USE_CLOUDINARY ? new CloudinaryStorage({
  cloudinary,
  params: {
    folder: CHAT_PICTURE_FOLDER,
    type: 'authenticated',
    allowed_formats: ['jpg','jpeg','png','webp'],
    format: 'jpg',
    transformation: [{ width: 1280, height: 1280, crop: 'limit', quality: 'auto' }],
  },
}) : null;

const uploadTo = storage => multer({
  storage: storage || diskStorage,
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    // Fail closed in production if Cloudinary isn't configured — never silently
    // fall back to the less-validated local-disk storage path on a live deploy.
    if (!USE_CLOUDINARY && process.env.NODE_ENV === 'production') {
      return cb(new Error('Uploads are temporarily unavailable'));
    }
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_MIMETYPES.includes(file.mimetype) || !ALLOWED_EXTENSIONS.has(ext)) {
      return cb(new Error(WRONG_FILE_TYPE));
    }
    cb(null, true);
  }
});
const upload = uploadTo(cloudinaryStorage), uploadChatPicture = uploadTo(chatPictureStorage);

// "networkapp-chat/abc" from the address it is stored under, or null.
function chatPictureId(url) {
  const file = String(url).split(`/${CHAT_PICTURE_FOLDER}/`)[1];
  return file ? `${CHAT_PICTURE_FOLDER}/${file.replace(/\.[^.]+$/, '')}` : null;
}

async function deleteChatPicture(url) {
  const id = chatPictureId(url);
  if (!USE_CLOUDINARY || !id) return;
  try {
    const { result } = await cloudinary.uploader.destroy(id, { type: 'authenticated', invalidate: true });
    if (result !== 'ok' && result !== 'not found') throw new Error(result);
  } catch(e) { console.error('Chat picture delete error:', e.message); }
}

// ── FILE URL HELPER ──
function getFileUrl(file) {
  if (USE_CLOUDINARY && file.path) return file.path;
  return '/uploads/' + file.filename;
}

// ── FIXED: Cloudinary deletion extracts public_id correctly and handles nested paths ──
async function deleteCloudinaryPhoto(url) {
  if (!USE_CLOUDINARY || !url || typeof url !== 'string') return false;
  try {
    let publicId;
    if (url.includes('/networkapp/')) {
      const pathAfterFolder = url.split('/networkapp/')[1];
      publicId = 'networkapp/' + pathAfterFolder.replace(/\.[^.]+$/, '');
    } else {
      const parts = url.split('/');
      const filename = parts[parts.length - 1];
      publicId = 'networkapp/' + filename.replace(/\.[^.]+$/, '');
    }
    const result = await cloudinary.uploader.destroy(publicId);
    return result?.result === 'ok' || result?.result === 'not found';
  } catch(e) {
    console.error(`Cloudinary delete error for ${url}:`, e.message);
    return false;
  }
}

// ── FIXED: SANITIZATION ──
// Trims/length-limits only — does NOT HTML-encode. Output encoding is the
// consumer's job (React auto-escapes JSX text; public/webapp.html uses its
// own esc()/escA()). Escaping here corrupted stored text — e.g. an interest
// of `Band: "The Doors"` was persisted as `Band: &quot;The Doors&quot;` and
// every consumer displayed the literal entity instead of a quote character.
function sanitize(s) {
  if (typeof s !== 'string') return s;
  return s.trim().slice(0, 1000);
}

// Tests whether a string has at least one genuinely displayable character
// left after stripping every kind of invisible content: standard and
// Unicode whitespace (\p{White_Space} — covers plain spaces, NBSP, and
// every other Unicode space separator, not just what .trim() catches),
// format characters (\p{Cf} — zero-width space/joiner/non-joiner U+200B-D,
// word joiner U+2060, BOM/ZWNBSP U+FEFF, soft hyphen, etc.), and control
// characters (\p{Cc}). Everything else — letters, marks, numbers, symbols,
// emoji, any script — passes through untouched, so this does not reject
// legitimate international names; it only catches strings that would
// render as visually blank. Used for the user-facing display name at
// registration (see /api/auth/magic-link/request) — sanitize()'s trim()
// alone only strips leading/trailing ASCII-ish whitespace and would let a
// name that is ENTIRELY zero-width space through untouched.
function hasDisplayableChar(s) {
  if (typeof s !== 'string') return false;
  return s.replace(/[\p{White_Space}\p{Cf}\p{Cc}]/gu, '').length > 0;
}

// Only http(s) links may be stored for user-supplied profile URLs — blocks
// javascript:/data:/vbscript: URI injection via linkedin/website fields.
function sanitizeUrlField(v) {
  if (typeof v !== 'string' || !v.trim()) return '';
  const trimmed = v.trim();
  try {
    const u = new URL(trimmed);
    return (u.protocol === 'http:' || u.protocol === 'https:') ? trimmed : '';
  } catch {
    return '';
  }
}

// FIXED: Recursively sanitize strings inside arrays
function sanitizeObj(obj, fields) {
  if (!obj || typeof obj !== 'object') return obj;
  fields.forEach(f => {
    if (obj[f] !== undefined) {
      if (typeof obj[f] === 'string') {
        obj[f] = sanitize(obj[f]);
      } else if (Array.isArray(obj[f])) {
        obj[f] = obj[f].map(item => typeof item === 'string' ? sanitize(item) : item);
      }
    }
  });
  return obj;
}

const URL_PATTERN = /https?:\/\/[a-zA-Z0-9][-a-zA-Z0-9]*\.[a-zA-Z]{2,}(\/[^\s]*)?/gi;

// Constant-time string comparison — prevents timing attacks on shared secrets (webhook sigs, admin bootstrap secret).
function timingSafeStringEqual(a, b) {
  const aBuf = Buffer.from(String(a ?? ''), 'utf8');
  const bBuf = Buffer.from(String(b ?? ''), 'utf8');
  return aBuf.length === bBuf.length && crypto.timingSafeEqual(aBuf, bBuf);
}

// Anonymizes a users row in place of a hard delete — connections and the
// other party's messages stay resolvable (see migrations/012_soft_delete_users.sql).
// Original email is freed up for reuse; login is blocked via deleted_at.
function anonymizeUser(id) {
  return {
    email: `deleted-${id}@deleted.buildyournetwork.online`,
    password: bcrypt.hashSync(crypto.randomUUID(), 12),
    name: 'Deleted User',
    bio: '', headline: '', photos: [], instagram: '', linkedin: '', website: '',
    location: '', lat: null, lng: null,
    skills: [], interests: [],
    currently_exploring: '', working_on: '', interested_in: '',
    push_token: null,
    verification: { status: 'none', confidence: 0 },
    deleted_at: new Date().toISOString(),
  };
}

// Masks an email for logs — keeps enough to correlate support tickets without storing PII in plaintext log aggregation.
function maskEmail(email) {
  const s = String(email || '');
  const at = s.indexOf('@');
  if (at <= 0) return '***';
  const user = s.slice(0, at);
  const domain = s.slice(at + 1);
  const maskedUser = user.length <= 2 ? user[0] + '*' : user[0] + '*'.repeat(user.length - 2) + user[user.length - 1];
  return `${maskedUser}@${domain}`;
}

// ── SLACK NOTIFICATIONS ──
// Internal customer-intelligence pings only — never load-bearing for the
// request that triggers them. Every call site fires this fire-and-forget
// (`.catch(e => console.error(...))`, same shape as issueAndSendOtp/
// sendPush elsewhere) so a Slack outage can never fail a signup or a
// feedback submission. Credentials are two plain webhook URLs read from
// env at module load (see top of file) — never sent to, or reachable
// from, any client bundle.
async function sendSlackWebhook(url, text) {
  if (!url) return { ok: false, reason: 'not_configured' };
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      console.error(`[slack] webhook rejected: ${res.status} ${body.slice(0, 200)}`);
      return { ok: false, reason: 'http_error', status: res.status };
    }
    return { ok: true };
  } catch (e) {
    console.error('[slack] webhook send threw (network/transport):', e.message);
    return { ok: false, reason: 'provider_error' };
  }
}

function notifySlackSignup(user) {
  if (!SLACK_SIGNUP_WEBHOOK_URL) return Promise.resolve({ ok: false, reason: 'not_configured' });
  const text = [
    '🎉 New BYN Signup',
    `• Name: ${user.name || '(no name)'}`,
    `• Email: ${user.email}`,
  ].join('\n');
  return sendSlackWebhook(SLACK_SIGNUP_WEBHOOK_URL, text);
}

const FEEDBACK_CATEGORY_LABELS = {
  bug: 'Bug or issue',
  feature: 'Feature request',
  ux: 'User experience',
  install: 'Installation problem',
  other: 'Something else',
};

// Dedupes identical (user, message) feedback notifications fired within a
// short window — covers a double-click/retry without needing a DB-level
// idempotency key. Feedback still always persists exactly once per actual
// insert; this only guards the Slack ping. Swept opportunistically on each
// call (submission volume is low enough that an O(n) scan is negligible),
// so the map never grows unbounded across a long-running process.
const recentFeedbackSlackPings = new Map(); // `${userId}:${message}` -> sentAt ms
const FEEDBACK_DEDUPE_WINDOW_MS = 15_000;

function shouldSkipFeedbackSlackPing(userId, message) {
  const now = Date.now();
  for (const [key, sentAt] of recentFeedbackSlackPings) {
    if (now - sentAt > FEEDBACK_DEDUPE_WINDOW_MS) recentFeedbackSlackPings.delete(key);
  }
  const dedupeKey = `${userId}:${message}`;
  if (recentFeedbackSlackPings.has(dedupeKey)) return true;
  recentFeedbackSlackPings.set(dedupeKey, now);
  return false;
}

function notifySlackFeedback({ id, category, message, user, page, createdAt }) {
  if (!SLACK_FEEDBACK_WEBHOOK_URL) return Promise.resolve({ ok: false, reason: 'not_configured' });
  if (shouldSkipFeedbackSlackPing(user.id, message)) return Promise.resolve({ ok: false, reason: 'deduped' });
  const lines = [
    '💬 New Customer Feedback',
    `Type: ${FEEDBACK_CATEGORY_LABELS[category] || category || 'General Feedback'}`,
    `User: ${user.name || '(no name)'}`,
    `Email: ${user.email}`,
  ];
  if (page) lines.push(`Page: ${page}`);
  lines.push(`Feedback: "${message}"`);
  lines.push(`Timestamp: ${createdAt}`);
  if (id) lines.push(`Feedback ID: ${id}`);
  return sendSlackWebhook(SLACK_FEEDBACK_WEBHOOK_URL, lines.join('\n'));
}

// ── CLEAN HELPERS ──
// The ONLY fields of ANOTHER user's row that may reach a client: public profile
// content plus the computed values set below. Everything else on `users` -
// magic-link/OTP state and rate-limit counters, password_set / password_changed_at,
// email_verified, onboarding_stage, premium_expires_at / premium_plan / premium_since,
// is_premium, referred_by, consent_* / do_not_sell, email_suppressed*, deleted_at /
// deletion_scheduled_at, reply stats, ... - is account-internal.
//
// This used to be a DENY-list (copy the whole row, delete a few known-sensitive
// keys). It never got the hardening clean() received, so four endpoints that load
// `select('*')` for another user (GET /api/profiles/:id, /api/search,
// /api/liked-me, /api/connections/:id) handed all of it to any logged-in user - and,
// being a deny-list, it would have leaked every column added to `users` later. An
// allow-list fails safe: a new column stays private until it is added here on purpose.
// (`is_online` is not a column: GET /api/connections computes it on the row before
// calling this, exactly as it does for is_recently_active below.)
const PUBLIC_USER_FIELDS = [
  'id', 'name', 'bio', 'headline', 'photos', 'location', 'remote',
  'intent', 'interests', 'skills', 'currently_exploring', 'working_on', 'interested_in',
  'profession', 'industry', 'experience_level',
  'instagram', 'linkedin', 'website', 'github', 'twitter', 'portfolio',
  'verification', 'trust_score', 'profile_score', 'is_profile_complete', 'created_at',
];
function cleanPublic(u) {
  if (!u) return null;
  const r = {};
  for (const k of PUBLIC_USER_FIELDS) if (u[k] !== undefined) r[k] = u[k];
  // Only if they chose to show it (migration 032): companies typed before that were promised to matches only.
  if (u.company_public === true && u.company_name) r.company_name = u.company_name;
  // Computed, not raw — every client-facing view of another user's premium
  // badge/status must reflect actual current entitlement, not the stored
  // boolean (isPremiumActive defined near the auth cache, further down).
  r.premium = isPremiumActive(u);
  r.is_recently_active = !!(u.last_active &&
    (Date.now() - new Date(u.last_active).getTime()) < 30 * 60 * 1000);
  if (u.is_online !== undefined) r.is_online = !!u.is_online;
  return r;
}

function clean(u) {
  if (!u) return null;
  const r = { ...u };
  // Computed, not raw — this is what the frontend's own user.premium checks
  // (e.g. upgrade page) ultimately read, on login/signup/verify/profile
  // responses alike. isPremiumActive is defined near the auth cache, below.
  r.premium = isPremiumActive(u);
  delete r.password;
  delete r.otp_code;
  delete r.otp_expires_at;
  delete r.push_token;
  delete r.failed_login_attempts;
  delete r.lockout_until;
  // Internal rate-limiting/token state (migrations 015/016/017) — never
  // useful to a client, and the magic-link hash in particular shouldn't be
  // handed out even though it's one-way (no reason to make an attacker's
  // job easier by confirming exactly what's stored server-side).
  delete r.otp_last_sent_at;
  delete r.otp_hour_count;
  delete r.otp_hour_window_start;
  delete r.otp_day_count;
  delete r.otp_day_window_start;
  delete r.email_suppressed;
  delete r.email_suppressed_reason;
  delete r.email_suppressed_at;
  delete r.magic_link_token_hash;
  delete r.magic_link_expires_at;
  delete r.magic_link_used_at;
  delete r.magic_link_last_sent_at;
  delete r.magic_link_hour_count;
  delete r.magic_link_hour_window_start;
  delete r.magic_link_day_count;
  delete r.magic_link_day_window_start;
  // Tells the member's own client whether to show the Why Now fields and ask for insights.
  if (whyNowOnFor(u)) r.why_now_enabled = true;
  return r;
}

function mapMessage(m) {
  if (!m) return null;
  const r = { ...m };
  r.from = r.sender_id;
  delete r.sender_id;
  // Never where the file is stored: only the address that checks who is asking.
  if (m.image) r.image = `/api/messages/${m.connection_id}/picture/${m.id}`;
  return r;
}

function mapPriorityMsg(pm) {
  if (!pm) return null;
  const r = { ...pm };
  r.from = r.from_user;
  r.to   = r.to_user;
  delete r.from_user; delete r.to_user;
  return r;
}

// ── TRUST SCORE (rules: trust.js) ──
// What a score needs beyond the users row. Null when a lookup fails: a score worked out without it would
// quietly take away points the member has earned, so the callers keep the stored one instead.
async function trustProof(userId) {
  const [connected, reviews] = await Promise.all([
    supabase.from('connected_accounts').select('provider').eq('user_id', userId),
    supabase.from('user_reviews').select('rating').eq('reviewed_id', userId),
  ]);
  const error = connected.error || reviews.error;
  if (error) { console.error('[trust] lookup failed:', error.message); return null; }
  return { providers: (connected.data || []).map(r => r.provider), ratings: (reviews.data || []).map(r => r.rating) };
}

// The score for a users row (as it is about to be saved). Every write of trust_score goes through this.
async function trustFor(u, proof) {
  const known = proof || await trustProof(u.id);
  return known ? calcTrust(u, known) : (u.trust_score ?? calcTrust(u));
}

// Works out a member's score again after something outside the users row changed. Never fatal.
async function refreshTrust(userId) {
  try {
    const { data: u, error } = await supabase.from('users').select('*').eq('id', userId).maybeSingle();
    if (error) throw error;
    if (!u || u.deleted_at) return;
    const trust_score = await trustFor(u);
    if (trust_score === u.trust_score) return;
    const { error: writeErr } = await supabase.from('users').update({ trust_score }).eq('id', userId);
    if (writeErr) throw writeErr;
  } catch (e) { console.error(`[trust] refresh failed for ${userId}:`, e.message); }
}

// Daily: brings every stored score up to date, so members who haven't opened BYN since the rules changed are
// scored like everyone else. Writes only the ones that differ.
async function refreshAllTrust() {
  const users = (await readAllRows('users', 'id', 'id, photos, bio, intent, interests, location, verification, email_verified, trust_score, deleted_at'))
    .filter(u => !u.deleted_at);
  let changed = 0;
  for (let i = 0; i < users.length; i += 100) {
    const batch = users.slice(i, i + 100), ids = batch.map(u => u.id);
    const [connected, reviews] = await Promise.all([
      supabase.from('connected_accounts').select('user_id, provider').in('user_id', ids),
      supabase.from('user_reviews').select('reviewed_id, rating').in('reviewed_id', ids),
    ]);
    if (connected.error || reviews.error) throw connected.error || reviews.error;
    for (const u of batch) {
      const trust_score = calcTrust(u, {
        providers: (connected.data || []).filter(r => r.user_id === u.id).map(r => r.provider),
        ratings: (reviews.data || []).filter(r => r.reviewed_id === u.id).map(r => r.rating),
      });
      if (trust_score === u.trust_score) continue;
      const { error } = await supabase.from('users').update({ trust_score }).eq('id', u.id);
      if (error) console.error(`[trust] daily refresh failed for ${u.id}:`, error.message); else changed++;
    }
  }
  if (changed) console.log(`[trust] daily refresh: ${changed} of ${users.length} scores changed`);
}

// ── REVIEW TAGS ──
const REVIEW_TAGS = [
  'Responsive','Professional','Knowledgeable','Collaborative',
  'Trustworthy','Inspiring','Well-connected','Good listener',
  'Helpful','Creative','Reliable','Authentic',
];

// ── REVIEW SUMMARY HELPER ──
function buildReviewSummary(reviews) {
  if (!reviews.length) return { count: 0, avg_rating: 0, top_tags: [] };
  const avg = reviews.reduce((s, r) => s + r.rating, 0) / reviews.length;
  const tagCounts = {};
  reviews.forEach(r => (r.tags || []).forEach(t => { tagCounts[t] = (tagCounts[t] || 0) + 1; }));
  const top_tags = Object.entries(tagCounts)
    .sort((a, b) => b[1] - a[1]).slice(0, 5)
    .map(([tag, count]) => ({ tag, count }));
  return { count: reviews.length, avg_rating: Math.round(avg * 10) / 10, top_tags };
}

// ── PROFILE COMPLETION SCORE ──
function calcProfileScore(u) {
  let score = 0;
  const photos    = u.photos    || [];
  const interests = u.interests || [];
  if (photos.length >= 4)          score += 30;
  else if (photos.length >= 1)     score += 10;
  if (interests.length >= 3)       score += 20;
  else if (interests.length >= 1)  score += 8;
  if (u.intent && u.intent.length > 0)      score += 20;
  if (u.bio && u.bio.length >= 10)          score += 10;
  if (u.name && u.name.length >= 2)         score += 10;
  if (u.location && u.location.length > 0)  score += 10;
  return Math.min(score, 100);
}

// Threshold profileGuard (below) already enforces for Connect/Swipe/Circles.
// Onboarding completion uses this SAME constant rather than a second
// definition of "complete" — see /api/onboarding/profile.
const PROFILE_COMPLETION_THRESHOLD = 70;

// THE definition of "profile complete" - the ONLY place the threshold is compared:
//
//     calcProfileScore(u) >= PROFILE_COMPLETION_THRESHOLD   AND   at least one photo
//
// The score stays a pure measure of profile points (a photo just adds points; it is NOT
// capped or distorted to manufacture the dependency). Completion is a separate, explicit
// rule: without a photo the score tops out at exactly 70 - the threshold - so an account
// used to be flagged complete, pass profileGuard (swipe / connect) and finish onboarding
// with no photo at all, while Discover (which needs a photo both to browse and to be
// shown) stayed closed to it. Eleven places used to repeat `score >= 70` (or compare the
// threshold constant); every one of them - onboarding, profileGuard, register / login /
// GET /me / profile-status / PUT /me, the three photo endpoints and syncProfileScore -
// now goes through this. (The "finish your profile" push nudge is photo-aware too.)
function isProfileComplete(u) {
  return !!u && calcProfileScore(u) >= PROFILE_COMPLETION_THRESHOLD && (u.photos || []).length >= 1;
}

// Ordered, human-readable breakdown of calcProfileScore's own weights —
// tells a user exactly what still counts toward PROFILE_COMPLETION_THRESHOLD.
// Deliberately mirrors calcProfileScore field-for-field, weight-for-weight:
// this must never claim a field or point value calcProfileScore doesn't
// actually use, or the UI could ask for something that doesn't move the
// score. Fields the onboarding profile form collects but calcProfileScore
// doesn't score (headline, profession, industry, experience_level,
// working_on) are intentionally absent here for the same reason.
function profileScoreChecklist(u) {
  const photos    = u.photos    || [];
  const interests = u.interests || [];
  return [
    // One photo is REQUIRED for "complete" (see isProfileComplete); four earn the full points.
    { key: 'photos',    label: photos.length >= 1 ? 'Add at least 4 photos' : 'Add a profile photo (required)', points: photos.length >= 4 ? 30 : (photos.length >= 1 ? 10 : 0), maxPoints: 30, done: photos.length >= 4, required: photos.length < 1 },
    { key: 'interests', label: 'Select at least 3 interests',  points: interests.length >= 3 ? 20 : (interests.length >= 1 ? 8 : 0), maxPoints: 20, done: interests.length >= 3 },
    { key: 'intent',    label: 'Set a networking goal',        points: (u.intent && u.intent.length > 0) ? 20 : 0, maxPoints: 20, done: !!(u.intent && u.intent.length > 0) },
    { key: 'bio',       label: 'Write a bio (10+ characters)', points: (u.bio && u.bio.length >= 10) ? 10 : 0, maxPoints: 10, done: !!(u.bio && u.bio.length >= 10) },
    { key: 'name',      label: 'Add your name',                points: (u.name && u.name.length >= 2) ? 10 : 0, maxPoints: 10, done: !!(u.name && u.name.length >= 2) },
    { key: 'location',  label: 'Add your location',            points: (u.location && u.location.length > 0) ? 10 : 0, maxPoints: 10, done: !!(u.location && u.location.length > 0) },
  ];
}

async function syncProfileScore(userId, user) {
  const score    = calcProfileScore(user);
  const complete = isProfileComplete(user);
  await supabase.from('users').update({
    profile_score: score,
    is_profile_complete: complete
  }).eq('id', userId);
  return { profile_score: score, is_profile_complete: complete };
}

// ── MATCH ENGINE ──
const INTENT_COMPAT = {
  'explore-network':    ['explore-network','exchange-ideas','build-relationships','collaborate'],
  'exchange-ideas':     ['exchange-ideas','explore-network','learn-mentorship','collaborate'],
  // Self-compatible (2026-12-02): mentors and mentees both pick "Mentorship", so two
  // learn-mentorship users are exactly who should meet. It used to be missing here.
  'learn-mentorship':   ['learn-mentorship','exchange-ideas','explore-network','build-relationships'],
  'build-relationships':['build-relationships','explore-network','exchange-ideas','collaborate'],
  'collaborate':        ['collaborate','exchange-ideas','build-relationships']
};

// Symmetric: two people are intent-compatible if EITHER side lists the other. The table
// alone is one-directional, so e.g. a "Find Co-founder" user (collaborate) scored every
// "Networking" user (explore-network) as incompatible while the reverse scored compatible.
function intentsCompatible(aSlug, bSlug) {
  if (!aSlug || !bSlug) return false;
  return (INTENT_COMPAT[aSlug] || []).includes(bSlug) || (INTENT_COMPAT[bSlug] || []).includes(aSlug);
}

function haversine(lat1, lng1, lat2, lng2) {
  const R = 6371, dLat = (lat2-lat1)*Math.PI/180, dLng = (lng2-lng1)*Math.PI/180;
  const a = Math.sin(dLat/2)**2 + Math.cos(lat1*Math.PI/180)*Math.cos(lat2*Math.PI/180)*Math.sin(dLng/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}

// Kilometres between two people, or null when either has no usable coordinates (0 is a real latitude).
function kmBetween(a, b) {
  const at = [a.lat, a.lng, b.lat, b.lng].map(v => (v == null ? NaN : parseFloat(v)));
  return at.some(isNaN) ? null : haversine(...at);
}

// The rules and points are in why-now.js, beside the reasons they have to agree with. Goals and distance are
// worked out here. A19b: both goals are resolved onto the canonical vocabulary first (canonicalIntentSlug).
function matchScore(a, b) {
  const goalsFit = a.intent && b.intent ? intentsCompatible(canonicalIntentSlug(a.intent), canonicalIntentSlug(b.intent)) : null;
  return whyNow.matchScore(a, b, { goalsFit, km: kmBetween(a, b) });
}

// What a card or list says about how `me` and `u` match.
const MATCH_FIELDS = 'intent,interests,skills,lat,lng,location,remote,working_on,currently_exploring,interested_in';
function matchFields(me, u) {
  const matchReasons = whyNow.cardReasons(me, u, kmBetween(me, u));
  const goal = whyNow.goalFor(u.intent);
  return {
    matchScore: matchScore(me, u),
    matchReasons,
    insight: matchReasons[0] || (goal ? `They’re ${goal.doing}` : 'Could be worth a conversation'),
  };
}

// Legacy intent slugs → human-readable labels. `users.intent` is written either
// as one of these slugs (onboarding, see INTENT_LEGACY_MAP) or as a plain label
// already (ProfileEdit's intent chips) — mirrors frontend/lib/intent.ts, keep
// both in sync if this map changes.
const INTENT_DISPLAY_LABELS = {
  'explore-network': 'Exploring network',
  'exchange-ideas': 'Exchanging ideas',
  'learn-mentorship': 'Learning / Mentorship',
  'build-relationships': 'Building relationships',
  'collaborate': 'Collaborate on projects',
  'find-cofounder': 'Finding a co-founder',
  'find-mentor': 'Finding a mentor',
  'hire': 'Hiring talent',
  'find-investors': 'Finding investors',
};
function formatIntent(intent) {
  if (!intent) return '';
  return INTENT_DISPLAY_LABELS[intent] || intent;
}

// Shared string-normalization rule for user-supplied tag-shaped fields
// (skills, interests, city names). Trim + lowercase both sides before
// comparing, so "Product " and "Product" match — fixes a real pre-existing
// bug that would silently drop shared-skill/interest matches at any
// trailing whitespace. Used by getIcebreakers; the Discover card's reasons
// (why-now.js cardReasons) compare tags the same way. Empty
// string return also prevents two absent/nullish fields from ever matching
// each other as "shared".
function normalizeStr(s) {
  return typeof s === 'string' ? s.trim().toLowerCase() : '';
}

// "Does this exploring-text overlap this working-on text", for getIcebreakers (both directions). The same
// rule as the Discover card and the match score: whole words, and everyday words like "with" don't count.
const exploringMatchesWorkingOn = whyNow.sharesTopic;

// ── ICEBREAKERS ──
// Rule-based ice-breaker chips shown in a chat's empty state (frontend
// consumes via `connection.icebreakers` on GET /api/connections/:connId).
//
// Uses the same profile fields as the Discover card's reasons (city / skills /
// interests / intent / working_on / currently_exploring), but prioritizes
// concrete conversational hooks over abstract match signals — a chip like
// "You mentioned working on X — how did you get into that?" gives an obvious
// answer path in a way that "we both matched on find-a-cofounder" doesn't.
// It ranks them differently from the card on purpose.
//
// Pure function of its arguments: no Math.random, no Date.now, no closure
// or global state — same (me, other) profile pair always produces the same
// chip set. Response is a stable repeated response for identical inputs.
//
// Chips are emitted for pending (active:false) connections too, deliberately
// — the empty state is exactly where lowering first-message friction matters
// most, and adding an active-only guard would undermine that.
//
// Every interpolated field is hard-truncated before entering a template — a
// pathological 5000-char `working_on` value would otherwise blow out chip
// layout. React text nodes already escape HTML so classic XSS via these
// fields is not the concern; unbounded length is.
//
// Word-boundary cut, not character-boundary: prevents mid-word truncation
// like "Apple H…" (which reads as "is the chip broken?" to a real user).
// Falls back to character-boundary when a value has no usable space at all
// (single 100-char word — rare, but bound must still hold). Trailing
// punctuation is stripped before the ellipsis so we don't emit ".,…" or "…—".
function truncField(s, max) {
  if (typeof s !== 'string') return '';
  const t = s.trim();
  if (t.length <= max) return t;
  let sliced = t.slice(0, max);
  const lastSpace = sliced.lastIndexOf(' ');
  // Only use the word boundary if it isn't too far back — a value like
  // "supercalifragilistic X..." with max=80 shouldn't chop 40 chars off
  // just to save one mid-word cut.
  if (lastSpace > max * 0.6) sliced = sliced.slice(0, lastSpace);
  return sliced.replace(/[\s,.;:!?—–\-]+$/, '') + '…';
}

// For PROSE fields (working_on, currently_exploring) inserted mid-sentence.
// truncField + one refinement: lowercase a leading sentence-start capital so
// a user's "A cross-platform habit-tracker…" reads naturally inside "You
// mentioned working on a cross-platform habit-tracker…" instead of the
// slightly quoted-feeling "…working on A cross-platform habit-tracker…".
// Preserves acronyms: "AI reading tutor" stays "AI reading tutor" because
// the second char is also uppercase — only sentence-start capitals get lowered.
// Not used for tag-shaped fields (skills, interests, city) — those SHOULD
// stay capitalized as proper nouns.
function proseField(s, max) {
  const t = truncField(s, max);
  if (t.length < 2) return t;
  const c0 = t.charCodeAt(0);
  const c1 = t.charCodeAt(1);
  // First char upper A-Z (65-90) AND second char lower a-z (97-122) → lowercase.
  // Handles "A Notion competitor" → "a Notion competitor", "My SaaS" → "my SaaS",
  // "The next generation" → "the next generation", etc.
  if (c0 >= 65 && c0 <= 90 && c1 >= 97 && c1 <= 122) {
    return t[0].toLowerCase() + t.slice(1);
  }
  // Special case for standalone leading "A " (English article that got
  // sentence-start capitalized) — the general rule above misses this because
  // the second char is a space, not a letter. Only "A" is treated this way,
  // NOT "I" (English pronoun, always capitalized) or other single-letter
  // patterns like "R script" (would-be acronyms). Very targeted fix for a
  // very common user-input shape ("A cross-platform ...", "A blog on ...").
  if (c0 === 65 && c1 === 32) { // 'A' followed by space
    return 'a' + t.slice(1);
  }
  return t;
}

// Order is stable and deterministic — chosen so that even the fallback path
// picks the same generics in the same slots every time for a given signal set.
const ICEBREAKER_GENERIC = [
  { label: '📅 15-min intro', text: 'Hey! Would you be open to a quick 15-minute intro call sometime this week?' },
  { label: '👋 Say hi', text: 'Hi, nice to connect. What are you working on right now?' },
  { label: '🤝 Explore fit', text: "Curious to hear more about what you're looking for. Happy to share what I'm up to too." },
  { label: '📁 Share your work', text: 'Do you have a link, repo, or deck I could take a look at?' },
];

function getIcebreakers(me, other) {
  if (!me || !other) return ICEBREAKER_GENERIC.slice(0, 4);

  const chips = [];

  // 0. Mutual fit — the strongest possible personalization moment: one
  // party is building what the other is looking for. Two independent
  // directions, each detected by exploringMatchesWorkingOn.
  // When it does fire, the chip references BOTH sides
  // (not just the other party) — the only chip that does. Sits at priority
  // 0 above every other signal because it's both the highest-signal AND
  // the most conversationally actionable ("you need X, I do X" gives an
  // instant answer path in a way city / shared-skills / etc. don't).
  //
  // The `Their work` and `What they seek` chips below are suppressed
  // when the mutual-fit chip already references the same field, to avoid
  // two chips saying essentially the same thing.
  const theySeekWhatIBuild = exploringMatchesWorkingOn(other.currently_exploring, me.working_on);
  const iSeekWhatTheyBuild = exploringMatchesWorkingOn(me.currently_exploring, other.working_on);
  // Template deliberately places ", and I've been..." after the first
  // interpolated field (not ". I've been..."), so a truncation ellipsis
  // never lands adjacent to a period ("built…. Could be" looks broken).
  // Comma-plus-conjunction still bridges cleanly whether the field
  // truncated or not.
  if (theySeekWhatIBuild) {
    const seek  = proseField(other.currently_exploring, 50);
    const build = proseField(me.working_on, 50);
    chips.push({ label: '💡 Direct fit', text: `You mentioned looking for ${seek}, and I've been working on ${build}. Could be a fit, worth a chat?` });
  }
  if (iSeekWhatTheyBuild) {
    const build = proseField(other.working_on, 50);
    const seek  = proseField(me.currently_exploring, 50);
    chips.push({ label: '🔗 Their work fits', text: `You mentioned working on ${build}, and I've been exploring ${seek}. Could be a fit, worth a chat?` });
  }

  // 1. Same city — uses shared normalizeStr rule (see comment above the helper)
  if (me.location && other.location) {
    const meCity = normalizeStr(me.location.split(',')[0]);
    const oCity  = normalizeStr(other.location.split(',')[0]);
    if (meCity && oCity && meCity === oCity) {
      const city = truncField(other.location.split(',')[0].trim(), 40);
      chips.push({ label: '📍 Same city', text: `Since we're both in ${city}, would you be up for a coffee sometime?` });
    }
  }

  // 2. Shared skills
  const sharedSkills = (me.skills || []).filter(s => {
    const na = normalizeStr(s);
    return na && (other.skills || []).some(x => normalizeStr(x) === na);
  });
  if (sharedSkills.length) {
    const skill = truncField(sharedSkills[0].trim(), 40);
    chips.push({ label: '💼 Shared skills', text: `We both work with ${skill}. What's the hardest problem you've hit with it lately?` });
  }

  // 3. Shared interests
  const sharedInterests = (me.interests || []).filter(s => {
    const na = normalizeStr(s);
    return na && (other.interests || []).some(x => normalizeStr(x) === na);
  });
  if (sharedInterests.length) {
    const interest = truncField(sharedInterests[0].trim(), 40);
    chips.push({ label: '💡 Shared interests', text: `Saw we're both into ${interest}. Anything recent you'd recommend on it?` });
  }

  // 4. Their working_on — strong, grounded prompt with an obvious answer path.
  // Template deliberately uses the "You mentioned working on X" pattern (same
  // as currently_exploring below) rather than "Saw you're building X" — the
  // "you mentioned" framing composes cleanly with EVERY grammatical shape
  // users actually write in `working_on`, including first-person possessives
  // ("my SaaS", "our startup"), noun phrases with articles ("a Notion
  // competitor"), non-buildable objects ("a blog on distributed systems"),
  // and bare topics ("content strategy"). "Saw you're building" only worked
  // for the noun-phrase case and produced nonsense on the others (e.g.
  // "you're building my consulting practice" — a real defect surfaced by the
  // QA matrix, docs/matching-chat-audit-2026-08-14.md wasn't the right pin,
  // this one came from the ice-breaker QA sweep).
  // Suppressed when iSeekWhatTheyBuild already fired — that mutual-fit chip
  // already quotes other.working_on, no need to say it twice.
  // Cap at 60 (was 80): word-boundary truncation cuts less aggressively than
  // char-boundary, and 60 keeps a typical chip visibly within its 2-line clamp.
  if (other.working_on && !iSeekWhatTheyBuild) {
    const wo = proseField(other.working_on, 60);
    chips.push({ label: '🛠 Their work', text: `You mentioned working on ${wo}. How did you get into that?` });
  }

  // 5. Their currently_exploring — different angle than working_on, only add
  // if it exists AND isn't just repeating what working_on already covered.
  // Also suppressed when theySeekWhatIBuild already fired — same reason as
  // the working_on suppression above.
  if (other.currently_exploring && !theySeekWhatIBuild && normalizeStr(other.currently_exploring) !== normalizeStr(other.working_on)) {
    const ce = proseField(other.currently_exploring, 60);
    chips.push({ label: '🔎 What they seek', text: `You mentioned you're looking for ${ce}. Happy to compare notes if useful.` });
  }

  // 6. Same intent — least specific personalized signal, so lowest priority
  // A19b: canonicalIntentSlug (not raw string equality) - "collaborate" (onboarding),
  // "find-cofounder" (old mobile) and "Co-founder" (web) all mean the same thing.
  if (me.intent && other.intent && canonicalIntentSlug(me.intent) && canonicalIntentSlug(me.intent) === canonicalIntentSlug(other.intent)) {
    const intent = truncField(formatIntent(other.intent), 40);
    chips.push({ label: '🎯 Shared intent', text: `We’re both here for ${intent.toLowerCase()}. Where are you at with it right now?` });
  }

  // Fill any remaining slots with generic templates in stable order — never
  // truncates the personalized list; a 4-signal match keeps all 4 personalized.
  for (const g of ICEBREAKER_GENERIC) {
    if (chips.length >= 4) break;
    chips.push(g);
  }

  return chips.slice(0, 4);
}

// ── DATE HELPERS ──
function todayKey()     { return new Date().toISOString().slice(0,10); }
function thisMonthKey() { return new Date().toISOString().slice(0,7);  }

// ── FIXED: Daily swipe count uses correct head:true response shape ──
async function getTodaySwipeCountExact(userId) {
  const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
  // A20: only RIGHT swipes (expressed interest) consume the daily limit. A left swipe (skip / pass -
  // from POST /api/skip, or POST /api/swipe with direction:'left', which is how both mobile apps
  // submit a skip) used to be counted here too, contradicting /api/skip's own comment ("does not
  // consume daily connect limit") and silently pushing Discover into { limited: true } from passing
  // alone.
  const { count, error } = await supabase.from('swipes')
    .select('*', { count: 'exact', head: true })
    .eq('from_user', userId)
    .eq('direction', 'right')
    .gte('created_at', todayStart.toISOString());
  if (error) throw error;
  return count || 0;
}

// ── PUSH NOTIFICATIONS ──
async function sendPush(userIds, title, body, data = {}) {
  if (!userIds.length) return;
  const { data: rows } = await supabase.from('users')
    .select('push_token').in('id', userIds);
  const pushMessages = (rows || [])
    .filter(u => u.push_token && Expo.isExpoPushToken(u.push_token))
    .map(u => ({ to: u.push_token, sound: 'default', title, body, data }));
  if (!pushMessages.length) return;
  const chunks = expo.chunkPushNotifications(pushMessages);
  for (const chunk of chunks) {
    try { await expo.sendPushNotificationsAsync(chunk); }
    catch (e) { console.error('Push send error:', e.message); }
  }
}

async function sendLikeNotification(likerId, targetId) {
  try {
    const [{ data: liker }, { data: target }] = await Promise.all([
      supabase.from('users').select('name,' + MATCH_FIELDS).eq('id', likerId).maybeSingle(),
      // The goal (in MATCH_FIELDS) was missing here, so every one of these scores left out how the goals fit.
      supabase.from('users').select('premium,premium_expires_at,' + MATCH_FIELDS).eq('id', targetId).maybeSingle(),
    ]);
    if (!liker || !target) return;

    const score = matchScore(target, liker);
    // is_premium is legacy/cosmetic only (locked spec) — use the canonical
    // predicate, not the old raw-boolean OR-fallback, so an expired account
    // doesn't get shown the "premium" push copy just because is_premium was
    // set true once and never cleared.
    const isPremium = isPremiumActive(target);
    const doing = whyNow.goalFor(liker.intent)?.doing;

    const title = isPremium ? `❤️ ${liker.name} wants to connect` : '❤️ Someone wants to connect with you';
    const body  = isPremium
      ? (doing ? `${liker.name} is ${doing}. You're a ${score}% fit.` : `You two are a ${score}% fit. Say hello.`)
      : (doing ? `They're ${doing} and you're a ${score}% fit.` : `You two are a ${score}% fit. Go check them out.`);

    sendWebPush([targetId], title, body, { screen: 'LikedMe' }).catch(() => {});
  } catch (e) { /* non-critical */ }
}

async function sendWebPush(userIds, title, body, data = {}) {
  if (!webpush || !userIds.length) return;
  const { data: rows } = await supabase.from('push_subscriptions')
    .select('subscription, user_id').in('user_id', userIds);
  if (!rows?.length) return;
  const payload = JSON.stringify({ title, body, data });
  for (const row of rows) {
    try {
      await webpush.sendNotification(row.subscription, payload);
    } catch (e) {
      if (e.statusCode === 410 || e.statusCode === 404) {
        supabase.from('push_subscriptions')
          .delete().eq('user_id', row.user_id).eq('endpoint', row.subscription.endpoint)
          .then(() => {}).catch(() => {});
      }
    }
  }
}

// ── PREMIUM ENTITLEMENT PREDICATE ──
// Canonical, single source of truth for "is this user's Premium access
// currently active" — locked spec, 2026-09-04 ("Premium entitlement
// specification"). `premium` alone is NOT authorization once expiry
// enforcement exists; every authorization decision must go through this,
// not a raw `.premium` read.
//
// premium_expires_at === NULL means perpetual and can NEVER cause
// revocation — this covers legacy pre-expiry-enforcement accounts, admin
// grants (see /api/admin/upgrade, which explicitly clears expires_at to
// NULL on grant), and any historical row whose true expiry was never
// recorded. Only a resolved PAST timestamp denies access. This is the
// safety property the whole fix leans on — do not change the polarity of
// this check.
function isPremiumActive(user) {
  if (!user || user.premium !== true) return false;
  if (!user.premium_expires_at) return true; // NULL = perpetual, never revoked
  return new Date(user.premium_expires_at) > new Date();
}

// Extends (never replaces) a user's premium entitlement by `days`, from
// whichever is later: their current premium_expires_at or now. Used by
// every grant path — paid purchase, paid webhook, referral reward — so
// entitlements from any source combination stack identically: there is
// only ever one premium_expires_at, and a grant only ever pushes it
// further out, never pulls it in (locked spec, concurrent-entitlements
// decision — no per-source tracking needed).
//
// NOTE: paid purchases (verify + webhook) no longer call this — its
// read-then-write is not atomic and its write error is unchecked, which is what
// let concurrent verify/webhook double-grant and let a failed premium write be
// followed by a "paid" marker. They go through processPaymentEntitlement()
// (migrations/022), which implements these same extend-from-max(now, expiry)
// semantics inside one transaction. Kept as the reference for those semantics;
// do not use it for anything that can run concurrently or that must not
// silently lose a failed write.
async function grantOrExtendPremium(userId, days, extraFields = {}) {
  const { data: current } = await supabase.from('users')
    .select('premium_expires_at').eq('id', userId).maybeSingle();
  const base = current?.premium_expires_at && new Date(current.premium_expires_at) > new Date()
    ? new Date(current.premium_expires_at)
    : new Date();
  base.setDate(base.getDate() + days);
  const expiresAt = base.toISOString();
  await supabase.from('users')
    .update({ premium: true, premium_expires_at: expiresAt, ...extraFields })
    .eq('id', userId);
  authCacheInvalidate(userId); // premium just changed
  return expiresAt;
}

// Referral milestone — locked spec: one-time-ever per referrer, exactly 10
// VERIFIED referrals -> +1 month Premium. No repeat at 20/30/etc. Call this
// ONLY at the moment a referred user's email_verified transitions
// false->true (magic-link verify, passwordless OTP verify, or the
// password-signup verify-otp route) — never at signup. An unverified
// referral never counts toward the 10, permanently, not just until they
// verify — see migrations/020_referral_rewards.sql.
//
// Atomicity: the claim (referral_rewards insert) and the premium grant run
// inside grant_referral_reward(), a single Postgres function — see
// migrations/021_referral_reward_rpc.sql. A single PL/pgSQL function body
// is one implicit transaction, so the two writes commit or roll back
// together. This replaced an earlier two-step version (insert, then a
// separate grantOrExtendPremium call) found during the final pre-commit
// security review to have a real gap: if the insert succeeded and the
// second call then failed for any reason, the one-time claim was
// permanently burned with no premium ever granted — a unique constraint
// prevents a DOUBLE claim, it does not make two separate calls
// transactional. The RPC also verifies the referrer still exists and isn't
// deleted/banned inside that same transaction, closing the analogous
// "referrer removed between accumulating referrals and the 10th verifying"
// gap. The count check below can still transiently double-count under
// concurrency (harmless — it's just the redundant call's input); the RPC's
// internal ON CONFLICT DO NOTHING is what guarantees exactly one grant ever.
async function maybeGrantReferralReward(referrerId) {
  if (!referrerId) return;
  try {
    const { count: verifiedCount } = await supabase.from('users')
      .select('*', { count: 'exact', head: true })
      .eq('referred_by', referrerId)
      .eq('email_verified', true);
    if ((verifiedCount || 0) < 10) return;

    const { data: granted, error } = await supabase.rpc('grant_referral_reward', {
      p_referrer_id: referrerId,
      p_qualifying_count: verifiedCount,
      p_days: PLANS.monthly.days,
    });
    if (error) { console.error('[ReferralReward] rpc failed:', error.message); return; }
    if (granted) authCacheInvalidate(referrerId); // premium just changed
  } catch (e) {
    console.error('[ReferralReward] error:', e.message);
  }
}

// ── AUTH USER CACHE ──
// Narrow, TTL-bound cache of ONLY the fields authorization actually gates
// on. Deliberately excludes every profile field (bio, photos, skills, ...)
// — req.userData built from a cache hit is intentionally incomplete, and
// profileGuard/trustGuard/discoverGuard (below) reject it via `_cached` and
// fetch the full row themselves when they need more than this.
//
// Single-instance only: verified live against Railway (numReplicas: 1 on
// every service — adequate-dedication, Frontend, Orchestrator, Postgres —
// as of 2026-09-04, both in serviceManifest.deploy.numReplicas and the
// actual running instance count) before this cache was written. An
// in-process Map is only correct because of that; if this service is ever
// scaled to >1 replica, this cache must move to Redis or be removed, since
// a ban/upgrade/password-reset on one instance would not invalidate the
// stale entry sitting in another instance's memory.
const AUTH_CACHE_TTL_MS = 30 * 1000;
const authCache = new Map(); // userId -> { data, expiresAt }

function authCacheGet(userId) {
  const entry = authCache.get(userId);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) { authCache.delete(userId); return null; }
  return entry.data;
}
function authCacheSet(userId, fullUser) {
  authCache.set(userId, {
    data: {
      id: fullUser.id,
      banned: fullUser.banned,
      // Computed, not raw: isPremiumActive() is evaluated ONCE here, at
      // population time, using the full row's premium_expires_at. The
      // cache-hit path (auth(), below) then trusts this value as-is with
      // no further Date comparison — this is deliberate, not an oversight:
      // it keeps the cache's whole premise (no per-request work on a hit)
      // intact while staying expiry-correct, at the cost of the same
      // bounded ≤30s staleness every other cached field already accepts.
      // Do NOT change this back to fullUser.premium — that reintroduces
      // stale-access-past-expiry for up to the full TTL, not just its tail.
      premium: isPremiumActive(fullUser),
      password_changed_at: fullUser.password_changed_at,
      deleted_at: fullUser.deleted_at,
      role: fullUser.role,
      _cached: true, // profileGuard/trustGuard/discoverGuard/onboarding must reject this and fetch fresh
    },
    expiresAt: Date.now() + AUTH_CACHE_TTL_MS,
  });
}
// Called at every mutation of a cached field (banned, premium,
// password_changed_at, deleted_at, role) — see call sites at each of those
// updates. Safe to call on a user with no cache entry (no-op).
function authCacheInvalidate(userId) {
  authCache.delete(userId);
}

// How long a sign-in lasts: 24 hours, or 30 days in the phone app, which renews it on GET /api/me and keeps it in the
// phone's secure storage. An admin's never lasts longer than 24 hours.
const isPhoneApp = req => req.get('x-byn-app') === '1';
const sessionLife = (req, user) => (isPhoneApp(req) && user.role !== 'admin' && !ADMIN_EMAILS.includes(String(user.email).toLowerCase()) ? '30d' : '24h');

// ── FIXED: AUTH MIDDLEWARE ──
// Verifies token, checks user exists in DB, checks banned status,
// and attaches full user data to avoid duplicate DB queries in guards.
async function auth(req, res, next) {
  const bearerToken = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const token = bearerToken || req.cookies?.byn_token;
  if (!token) return res.status(401).json({ error: 'No token' });

  // Step 1: Verify JWT signature — synchronous, no DB involved
  let decoded;
  try {
    decoded = jwt.verify(token, JWT_SECRET);
  } catch (e) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }

  // Step 1.5: Cache fast path — same gate checks as the DB path below, just
  // against the cached slice instead of a fresh row. No DB call on this
  // path at all, so a Supabase outage can never turn into a false-positive
  // authorization here (there's simply nothing for it to fail on). A cache
  // MISS always falls through to the authoritative DB path unchanged.
  const cached = authCacheGet(decoded.id);
  if (cached) {
    // A soft-deleted account (anonymizeUser sets deleted_at, keeps the row)
    // is unauthenticated. authCacheSet stores deleted_at in this slice, so no
    // re-fetch is needed. Every deletion path also calls authCacheInvalidate,
    // and the DB branch below never caches a deleted row — this check is the
    // structural backstop so no cached entry can ever authorize one.
    if (cached.deleted_at) return res.status(401).json({ error: 'Account not found' });
    if (cached.banned) return res.status(403).json({ error: 'Account restricted' });
    if (cached.password_changed_at && decoded.iat * 1000 < new Date(cached.password_changed_at).getTime()) {
      return res.status(401).json({ error: 'Password was changed. Please sign in again' });
    }

    req.user     = decoded;
    req.userData = cached;

    setImmediate(async () => {
      try {
        await supabase.from('users')
          .update({ last_active: new Date().toISOString() })
          .eq('id', decoded.id);
      } catch(e) { /* non-critical */ }
    });
    return next();
  }

  // Step 2: Cache miss — authoritative fetch from DB, unchanged from before
  // the cache existed. DB errors still return 503, not 401 — a failed
  // lookup here must never be treated as "authorized".
  try {
    const { data: user, error } = await supabase.from('users')
      .select('*').eq('id', decoded.id).maybeSingle();
    if (error) return res.status(503).json({ error: 'Service temporarily unavailable. Please retry' });
    if (!user) return res.status(401).json({ error: 'Account not found' });
    // Soft-deleted account = unauthenticated, same as a missing one. Checked
    // before banned and before authCacheSet so a deleted row is never cached.
    if (user.deleted_at) return res.status(401).json({ error: 'Account not found' });
    if (user.banned) return res.status(403).json({ error: 'Account restricted' });

    // SECURITY: invalidate tokens issued before a password reset
    if (user.password_changed_at && decoded.iat * 1000 < new Date(user.password_changed_at).getTime()) {
      return res.status(401).json({ error: 'Password was changed. Please sign in again' });
    }

    authCacheSet(user.id, user); // caches the computed isPremiumActive(user), not raw user.premium

    // req.userData.premium must mean the same thing on this path as it does
    // on a cache hit (see authCacheSet above) — normalize here too, so every
    // downstream .premium read (guards, limits, endpoints) is expiry-correct
    // regardless of which of the two auth() branches produced it.
    user.premium = isPremiumActive(user);

    req.user     = decoded;
    req.userData = user;

    // Update last_active non-blocking after every authenticated request
    setImmediate(async () => {
      try {
        await supabase.from('users')
          .update({ last_active: new Date().toISOString() })
          .eq('id', user.id);
      } catch(e) { /* non-critical */ }
    });
    next();
  } catch (e) {
    console.error('Auth DB error:', e.message);
    res.status(503).json({ error: 'Service temporarily unavailable. Please retry' });
  }
}

// BUG FIX 7: adminAuth now splits JWT errors (401) from DB errors (503), matching auth()
async function adminAuth(req, res, next) {
  const token = req.cookies?.byn_token
    || (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: 'No token' });

  let decoded;
  try {
    decoded = jwt.verify(token, JWT_SECRET);
  } catch (e) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }

  try {
    const { data: user, error } = await supabase.from('users')
      .select('*').eq('id', decoded.id).maybeSingle();
    if (error) return res.status(503).json({ error: 'Service temporarily unavailable. Please retry' });
    if (!user || user.banned) return res.status(403).json({ error: 'Access denied' });
    if (user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
    if (user.password_changed_at && decoded.iat * 1000 < new Date(user.password_changed_at).getTime())
      return res.status(401).json({ error: 'Session expired. Please log in again' });
    req.user = decoded;
    next();
  } catch (e) {
    console.error('adminAuth DB error:', e.message);
    res.status(503).json({ error: 'Service temporarily unavailable. Please retry' });
  }
}

// While the joining rule is on (JOIN_PROOF_ON, see CONNECTED ACCOUNTS), an account that hasn't finished onboarding
// can't browse people or post in Circles either. Without this, filling the profile through PUT /api/me would be a
// way in that never asks for a connected account.
const NOT_JOINED = { error: 'Finish setting up your profile first', code: 'ONBOARDING_INCOMPLETE' };
const notJoinedYet = user => JOIN_PROOF_ON && user.onboarding_stage !== 'complete';

// FIXED: Uses req.userData to avoid duplicate DB queries
async function profileGuard(req, res, next) {
  try {
    const user = req.userData;
    // A cache-hit req.userData (from auth()'s narrow, TTL-bound auth cache)
    // carries only banned/premium/password_changed_at/deleted_at/role — not
    // enough for calcProfileScore, which needs the full profile. Reject it
    // the same way a missing req.userData is rejected: fetch the real row.
    if (!user || user._cached) {
      const { data: u } = await supabase.from('users').select('*').eq('id', req.user.id).maybeSingle();
      if (!u) return res.status(404).json({ error: 'Not found' });
      u.premium = isPremiumActive(u); // same normalization as auth() — this bypasses auth() entirely
      req.userData = u;
      return profileGuard(req, res, next);
    }
    if (notJoinedYet(user)) return res.status(403).json(NOT_JOINED);
    if (!isProfileComplete(user)) {
      // A photo is part of "complete": say so, so the client can ask for the right thing.
      const noPhoto = (user.photos || []).length < 1;
      return res.status(403).json({
        error: noPhoto ? 'Add a profile photo to continue' : 'Complete your profile to continue',
        code:  'PROFILE_INCOMPLETE',
        photo_required: noPhoto,
      });
    }
    next();
  } catch(e) {
    console.error('profileGuard error:', e);
    res.status(500).json({ error: 'Server error' });
  }
}

// FIXED: Uses req.userData to avoid duplicate DB queries
async function trustGuard(req, res, next) {
  try {
    const user = req.userData;
    // Same reasoning as profileGuard above — calcTrust/trustSteps need the
    // full profile, which a cache-hit req.userData deliberately lacks.
    if (!user || user._cached) {
      const { data: u } = await supabase.from('users').select('*').eq('id', req.user.id).maybeSingle();
      if (!u) return res.status(404).json({ error: 'Not found' });
      u.premium = isPremiumActive(u); // same normalization as auth() — this bypasses auth() entirely
      req.userData = u;
      return trustGuard(req, res, next);
    }
    const score = calcTrust(user);
    if (score < 20) {
      return res.status(403).json({
        error: 'Complete your profile to unlock Discovery (need 20+ trust points)',
        code: 'TRUST_TOO_LOW',
        trust_score: score,
        required: 20,
        trust_steps: trustSteps(user),
      });
    }
    next();
  } catch(e) {
    console.error('trustGuard error:', e);
    res.status(500).json({ error: 'Server error' });
  }
}

// The "active BYN user" rule (locked spec): a VERIFIED e-mail AND a FINISHED onboarding.
// Discover enforces it as a query filter on the people it shows, the admin list reports it as
// is_active, and the web app's layout redirects an inactive user to /verify or /onboarding - but
// the API itself only checked it on the three onboarding POSTs. An account that never verified
// or never finished onboarding could therefore fill its profile through PUT /api/me (raising
// profile_score and trust past the guards below) and then swipe and connect from outside the
// product flow. Strict `=== true` / `=== 'complete'`: a NULL or missing value is NOT active.
function isActiveUser(u) {
  return !!u && u.email_verified === true && u.onboarding_stage === 'complete';
}

// Requires an active user (see isActiveUser). Put FIRST in a chain, ahead of profileGuard /
// trustGuard, so an unverified account with an empty profile is told to verify its e-mail
// rather than to "complete your profile". Reads the CURRENT row: the auth cache's narrow slice
// (req.userData._cached) does not carry email_verified / onboarding_stage, so it is replaced by
// the real row - which the guards after this one then reuse instead of fetching it again.
async function activeGuard(req, res, next) {
  try {
    let user = req.userData;
    if (!user || user._cached) {
      const { data: u, error } = await supabase.from('users').select('*').eq('id', req.user.id).maybeSingle();
      if (error) return res.status(503).json({ error: 'Service temporarily unavailable. Please retry' });
      if (!u) return res.status(404).json({ error: 'Not found' });
      u.premium = isPremiumActive(u); // same normalization as auth() — this bypasses auth() entirely
      req.userData = user = u;
    }
    if (!isActiveUser(user)) {
      if (user.email_verified !== true)
        return res.status(403).json({ error: 'Verify your email first', code: 'EMAIL_NOT_VERIFIED' });
      return res.status(403).json({ error: 'Finish setting up your profile first', code: 'ONBOARDING_INCOMPLETE' });
    }
    next();
  } catch(e) {
    console.error('activeGuard error:', e);
    res.status(500).json({ error: 'Server error' });
  }
}

// The TARGET of a swipe / connect must be a real, live account: it exists, is not
// soft-deleted and is not banned. Neither route used to look the target up at all
// (swipe checked only that it was truthy, connect only that it looked like a UUID), so a
// nonexistent id, a deleted (anonymised) or a banned account all answered 200 and wrote a
// swipe row - and if that account had already liked the caller, created a real match and
// connection with it. Callers answer 404 for anything else, with ONE message for all three
// cases so the endpoints cannot be used to probe which ids were ever accounts or who was banned.
function isLiveTarget(u) {
  return !!u && !u.deleted_at && !u.banned;
}

// Looks users up by id in bounded chunks. `.in('id', ids)` puts every id into the request URL (~37
// bytes each for a UUID), so one query over an unbounded list - e.g. everyone who liked a popular
// user - eventually exceeds what the HTTP layers in front of the database accept and the whole route
// answers 500. 100 ids is ~3.7 KB of URL. Throws on any chunk's error, like the single query did.
const USER_ID_CHUNK = 100;
async function selectUsersByIds(ids, columns) {
  const chunks = [];
  for (let i = 0; i < ids.length; i += USER_ID_CHUNK) chunks.push(ids.slice(i, i + USER_ID_CHUNK));
  const results = await Promise.all(chunks.map(chunk => supabase.from('users').select(columns).in('id', chunk)));
  const rows = [];
  for (const { data, error } of results) {
    if (error) throw error;
    rows.push(...(data || []));
  }
  return rows;
}

// A BLOCK must be honored, not just recorded. POST /api/block stores it and deletes the
// pair's connection, messages and swipes - but Discover was the only reader of the blocks
// table, so a blocked user could immediately swipe on, connect to, priority-message, VIEW
// and SEARCH for the person who blocked them (and the blocker's own swipe could re-match
// them). Symmetric, like Discover: a block in EITHER direction ends contact both ways.
// Every caller answers with the SAME response it gives for a nonexistent user, so a blocked
// user cannot tell they were blocked. Both ids must be trustworthy (the caller's JWT id, and
// a target that was validated or loaded from the database) - they go into a filter string.
async function isBlockedEitherWay(a, b) {
  const { data, error } = await supabase.from('blocks').select('id')
    .or(`and(from_user.eq.${a},to_user.eq.${b}),and(from_user.eq.${b},to_user.eq.${a})`).limit(1);
  if (error) throw error;
  return !!(data && data.length);
}
// The ids of everyone the user has blocked or been blocked by (for filtering lists).
async function blockedCounterparts(userId) {
  const { data, error } = await supabase.from('blocks').select('from_user, to_user')
    .or(`from_user.eq.${userId},to_user.eq.${userId}`);
  if (error) throw error;
  return new Set((data || []).map(b => b.from_user === userId ? b.to_user : b.from_user));
}

// Lightweight guard for browsing discovery — only requires something on the profile (and trust >= 10).
// The discover route itself gates on having at least 1 photo (NO_PHOTO check).
// profileGuard (70) and full trustGuard (20) are still enforced on swipe/connect.
async function discoverGuard(req, res, next) {
  try {
    const user = req.userData;
    // Same reasoning as profileGuard above — calcTrust/trustSteps need the
    // full profile, which a cache-hit req.userData deliberately lacks.
    if (!user || user._cached) {
      const { data: u } = await supabase.from('users').select('*').eq('id', req.user.id).maybeSingle();
      if (!u) return res.status(404).json({ error: 'Not found' });
      u.premium = isPremiumActive(u); // same normalization as auth() — this bypasses auth() entirely
      req.userData = u;
      return discoverGuard(req, res, next);
    }
    if (notJoinedYet(user)) return res.status(403).json(NOT_JOINED);
    const score = calcTrust(user);
    if (score < 10 || !hasStartedProfile(user)) {
      return res.status(403).json({
        error: 'Set your networking goal to unlock Discovery',
        code: 'TRUST_TOO_LOW',
        trust_score: score,
        required: 10,
        trust_steps: trustSteps(user),
      });
    }
    next();
  } catch(e) {
    console.error('discoverGuard error:', e);
    res.status(500).json({ error: 'Server error' });
  }
}

// ── ADMIN AUDIT LOG ──
// Persisted to the audit_logs table (migrations/023) — the ONLY source of
// truth; GET /api/admin/audit reads it back. There used to be an in-memory
// buffer that served the reads, which is exactly what hid the fact that the
// table did not exist (history looked fine until the next restart wiped it).
//
// supabase-js reports failures as `{ error }`, it does not throw — the old
// code only had a try/catch, so a rejected INSERT (missing table, RLS, etc.)
// was silently swallowed. Returns true ONLY if the row was durably written.
async function auditLog(adminId, action, targetId) {
  try {
    const { error } = await supabase.from('audit_logs').insert({
      admin_id: adminId,
      action,
      target_id: targetId,
      created_at: new Date().toISOString()
    });
    if (error) {
      console.error(`[audit] FAILED to persist audit event "${action}" by ${adminId} on ${targetId} (audit_logs): ${error.message}`);
      return false;
    }
    return true;
  } catch (e) {
    console.error(`[audit] FAILED to persist audit event "${action}" by ${adminId} on ${targetId} (audit_logs): ${e.message}`);
    return false;
  }
}

// For admin-INITIATED actions (ban, verify, upgrade, delete): if the audit row
// cannot be persisted, answer with an error instead of a bare {ok:true}, so an
// unaudited admin action is never presented as a clean success. The action
// itself has already been applied by this point (audit follows the action, as
// before) — the message says so, so the admin is not misled in either
// direction. Returns true if the caller should go on to send its own success.
async function auditAdminAction(res, adminId, action, targetId) {
  if (await auditLog(adminId, action, targetId)) return true;
  res.status(500).json({
    error: 'The action was applied, but its audit record could not be persisted',
    code: 'AUDIT_PERSIST_FAILED',
  });
  return false;
}

// ═══════════════════════════════════════════════════════════════════════════════
// API ROUTES
// ═══════════════════════════════════════════════════════════════════════════════

// ── HEALTH CHECK ──
app.get('/api/health', (req, res) => {
  res.json({ ok: true, service: 'buildyournetwork', timestamp: new Date().toISOString() });
});

// Deep check: /api/health stays a pure liveness probe (it never touched the
// database, so it kept answering ok:true while every signup and login was
// failing). Point an uptime monitor here to learn about a database or email
// outage from an alert instead of from users who silently never return.
app.get('/api/health/deep', async (req, res) => {
  const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
  let db = 'ok';
  try {
    const { error } = await withTimeout(supabase.from('users').select('id', { count: 'exact', head: true }).limit(1), 5000);
    if (error) db = 'error';
  } catch (_) { db = 'error'; }
  const email = !ResendClient ? 'not_configured' : (emailProviderDownSince ? 'failing' : 'ok');
  const ok = db === 'ok' && email === 'ok';
  res.status(ok ? 200 : 503).json({ ok, db, email, timestamp: new Date().toISOString() });
});

// ── FIXED: SIGNUP with email validation ──
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// User-supplied IDs (targetId, reviewedId, etc.) get interpolated straight into
// PostgREST .or() filter strings in several places — .eq()/.in() are parameterized
// by the client and safe, but .or() takes a raw string, so an unvalidated ID could
// inject extra filter clauses. Every ID this app generates is a uuidv4(), so
// rejecting anything that isn't UUID-shaped before it reaches a query closes that
// off without having to rewrite each .or() call.
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isValidId(id) {
  return typeof id === 'string' && UUID_REGEX.test(id);
}

// ── OTP HELPER ──
function generateOtp() {
  // crypto is imported at the top — randomInt is cryptographically secure
  return String(crypto.randomInt(100000, 1000000));
}

// users.otp_code never holds the code itself, only "<tries used>:<keyed hash>". Keeping both in one column
// lets a single conditional UPDATE count a try, with no extra column to migrate.
const OTP_TRIES = 5;
const otpHash = (userId, code) =>
  crypto.createHmac('sha256', String(JWT_SECRET)).update(`byn-sign-in|${userId}|${code}`).digest('hex');
const newStoredOtp = (userId, code) => `0:${otpHash(userId, code)}`;

// Checks a typed code against the row just read: 'ok', 'wrong', 'spent' (none, expired or out of tries) or 'error'.
// The try is counted before the code is compared, and only from the state just read, so sending many guesses at
// once gives no extra tries.
async function checkOtp(userId, stored, expiresAt, typed) {
  const m = /^(\d+):([0-9a-f]{64})$/.exec(stored || '');
  if (!m || Number(m[1]) >= OTP_TRIES || !(Date.parse(expiresAt) > Date.now())) return 'spent';
  const { data: counted, error } = await supabase.from('users')
    .update({ otp_code: `${Number(m[1]) + 1}:${m[2]}` })
    .eq('id', userId).eq('otp_code', stored).select('id');
  if (error) { console.error('[OTP] counting a try failed:', error.message); return 'error'; }
  if (!counted?.length) return 'wrong';
  return timingSafeStringEqual(otpHash(userId, String(typed).trim()), m[2]) ? 'ok' : 'wrong';
}

// Resend's JS SDK (v2) never throws for an API-level rejection — fetchRequest()
// always resolves `{ data, error }`, even for a 403/422 (suppressed recipient,
// invalid address, domain not verified, etc.); it only throws for a genuine
// network-level exception (DNS failure, connection refused). The previous
// version of this function `await`ed the call and returned `true` unless that
// threw, so EVERY Resend-side rejection was silently reported as a successful
// send — the confirmed root cause of "new users sometimes unable to complete
// signup" (they're waiting on a code that was in fact never delivered) and of
// suppressed addresses being retried indefinitely. See
// docs/email-verification-audit-2026-08-15.md, root cause #1.
//
// Returns a structured result instead of a bare boolean so callers can tell
// a hard rejection (bad/suppressed address — stop retrying) apart from a
// transient one (Resend outage/misconfig — safe to retry later):
//   { ok: true }
//   { ok: false, reason: 'not_configured' | 'suppressed' | 'provider_error' }
function classifyResendError(error) {
  const text = `${error?.name || ''} ${error?.message || ''}`.toLowerCase();
  // Resend's documented rejection reasons for a recipient it will refuse to
  // send to again (suppression list, hard bounce, spam complaint, or an
  // address it considers invalid). Anything else (auth error, domain not
  // verified, malformed request, 5xx) is treated as transient/provider-side.
  const SUPPRESSION_KEYWORDS = ['suppress', 'bounce', 'complain', 'invalid_recipient', 'not a valid email'];
  return SUPPRESSION_KEYWORDS.some(k => text.includes(k)) ? 'suppressed' : 'provider_error';
}

async function sendOtpEmail(toEmail, otp, name) {
  if (!ResendClient) {
    console.error('[OTP] No email service: BREVO_API_KEY is missing or empty in Railway');
    return { ok: false, reason: 'not_configured' };
  }
  const FROM = EMAIL_FROM;
  console.log(`[OTP] Sending from="${FROM}" to="${maskEmail(toEmail)}"`);
  try {
    const { error } = await ResendClient.emails.send({
      from: FROM,
      to: toEmail,
      subject: `${otp} is your Build Your Network verification code`,
      html: `
        <div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:32px">
          <h2 style="color:#0F766E;margin-bottom:4px">Build Your Network</h2>
          <p style="color:#6B7280;font-size:13px;margin-top:0">connect · grow · thrive</p>
          <hr style="border:none;border-top:1px solid #E5E7EB;margin:24px 0">
          <p style="font-size:16px;color:#111827">Hi ${greetingName(name)},</p>
          <p style="font-size:15px;color:#374151">Your verification code is:</p>
          <div style="background:#F0FDF4;border:2px solid #0F766E;border-radius:12px;padding:24px;text-align:center;margin:20px 0">
            <span style="font-size:40px;font-weight:700;letter-spacing:10px;color:#0F766E">${otp}</span>
          </div>
          <p style="font-size:13px;color:#6B7280">This code expires in <strong>10 minutes</strong>. Do not share it with anyone.</p>
          <hr style="border:none;border-top:1px solid #E5E7EB;margin:24px 0">
          <p style="font-size:12px;color:#9CA3AF">Build Your Network · buildyournetwork.online</p>
        </div>
      `,
    });
    if (error) {
      // Full detail server-side only — never forwarded to the client (no
      // Resend API key/secret is ever present in this object, but the raw
      // error can include internal request ids etc. that don't belong in a
      // user-facing response either).
      console.error('[OTP] Resend rejected the send:', maskEmail(toEmail), JSON.stringify(error));
      return { ok: false, reason: classifyResendError(error) };
    }
    return { ok: true };
  } catch(e) {
    // Genuine network/transport exception — Resend never got to respond.
    console.error('[OTP] Email send threw (network/transport):', e.message);
    return { ok: false, reason: 'provider_error' };
  }
}

// ── SHARED OTP ISSUE+SEND PATH (signup and resend both go through this) ──
// Enforces, per account: a 60s cooldown, max 3/hour, max 5/day, and a
// permanent skip once Resend has told us the address is suppressed/bounced —
// closing the gaps found in docs/email-verification-audit-2026-08-15.md
// (root causes #2–#4: signup's initial send had none of these guards, and
// the resend endpoint had only a coarse 5/15min in-memory limiter with no
// cooldown or daily cap and no persisted suppression awareness).
//
// The cooldown/hour/day claim is written via a single conditional
// UPDATE ... WHERE — Postgres serializes concurrent UPDATEs to the same row,
// re-evaluating the WHERE clause against the just-committed data, so two
// simultaneous requests for the same account can never both win the claim.
// This is what "prevent concurrent duplicate sends" is actually enforced by,
// not just the `resending` disabled-button state on the frontend (which a
// second browser tab, or a replayed request, wouldn't respect).
const OTP_COOLDOWN_MS = 60 * 1000;
const OTP_HOUR_LIMIT  = 3;
const OTP_DAY_LIMIT   = 5;

async function issueAndSendOtp(user) {
  if (user.email_suppressed) {
    return { ok: false, code: 'EMAIL_SUPPRESSED' };
  }

  // Checked before the per-account claim below, deliberately: if BYN's own
  // global send budget is exhausted, that's not this user's fault, so it
  // shouldn't cost them one of their own 3-per-hour/5-per-day attempts —
  // once the global window rolls over they should still have their normal
  // personal budget intact.
  if (!emailBudgetLeft()) {
    console.error(`[OTP] Global email budget exhausted (hour:${otpGlobalHourCount}/${OTP_GLOBAL_HOUR_BUDGET}, day:${otpGlobalDayCount}/${OTP_GLOBAL_DAY_BUDGET}) — refusing send to protect the email account's quota`);
    return { ok: false, code: 'GLOBAL_BUDGET_EXHAUSTED' };
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const cooldownCutoffIso = new Date(now.getTime() - OTP_COOLDOWN_MS).toISOString();

  const hourStale = !user.otp_hour_window_start || (now - new Date(user.otp_hour_window_start)) >= 60 * 60 * 1000;
  const dayStale  = !user.otp_day_window_start  || (now - new Date(user.otp_day_window_start))  >= 24 * 60 * 60 * 1000;
  const nextHourCount = hourStale ? 1 : (user.otp_hour_count || 0) + 1;
  const nextDayCount  = dayStale  ? 1 : (user.otp_day_count  || 0) + 1;

  if (!hourStale && nextHourCount > OTP_HOUR_LIMIT) return { ok: false, code: 'HOURLY_LIMIT' };
  if (!dayStale  && nextDayCount  > OTP_DAY_LIMIT)  return { ok: false, code: 'DAILY_LIMIT' };

  const otp = generateOtp();
  const otpExpiry = new Date(Date.now() + 10 * 60 * 1000).toISOString();

  // Atomically claim this send: only succeeds if otp_last_sent_at is null or
  // older than the cooldown window. A concurrent duplicate request loses this
  // race and gets zero rows back.
  const { data: claimed, error: claimErr } = await supabase.from('users')
    .update({
      otp_code: newStoredOtp(user.id, otp), otp_expires_at: otpExpiry,
      otp_last_sent_at: nowIso,
      otp_hour_count: nextHourCount, otp_hour_window_start: hourStale ? nowIso : user.otp_hour_window_start,
      otp_day_count: nextDayCount, otp_day_window_start: dayStale ? nowIso : user.otp_day_window_start,
    })
    .eq('id', user.id)
    .or(`otp_last_sent_at.is.null,otp_last_sent_at.lt.${cooldownCutoffIso}`)
    .select('email, name')
    .maybeSingle();

  if (claimErr) {
    console.error('[OTP] Cooldown-claim update failed:', claimErr.message);
    return { ok: false, code: 'PROVIDER_ERROR' };
  }
  if (!claimed) {
    // Either genuinely on cooldown, or lost a concurrent race for the same window.
    return { ok: false, code: 'COOLDOWN' };
  }

  const sendResult = await sendOtpEmail(claimed.email, otp, claimed.name);
  if (!sendResult.ok) {
    if (sendResult.reason === 'suppressed') {
      await supabase.from('users').update({
        email_suppressed: true,
        email_suppressed_reason: 'resend_rejected',
        email_suppressed_at: new Date().toISOString(),
      }).eq('id', user.id);
      return { ok: false, code: 'EMAIL_SUPPRESSED' };
    }
    return { ok: false, code: sendResult.reason === 'not_configured' ? 'PROVIDER_ERROR' : 'PROVIDER_ERROR' };
  }
  return { ok: true };
}

// ═══════════════════════════════════════════════════════════════════════════════
// PASSWORDLESS MAGIC-LINK AUTHENTICATION (2026-08-25)
// Second, independent auth method alongside the existing password+OTP flow
// above, which is completely untouched by any of this. See
// docs/passwordless-auth-2026-08-25.md for the full design writeup.
// ═══════════════════════════════════════════════════════════════════════════════

const MAGIC_LINK_COOLDOWN_MS = 60 * 1000;   // same shape as OTP's cooldown
const MAGIC_LINK_HOUR_LIMIT  = 3;
const MAGIC_LINK_DAY_LIMIT   = 5;
const MAGIC_LINK_EXPIRY_MS   = 15 * 60 * 1000; // upper end of the 10-15min spec

// Open-redirect guard for the `next` deep-link param embedded in a magic
// link. Mirrors frontend/lib/authRedirect.ts's safeNext exactly — that copy
// runs client-side for in-app redirects, but this one is the actual
// enforcement here: a `next` value on this path gets written into a real
// email sent to the user, so client-side validation alone is not enough —
// a client (or a compromised/buggy one) could send anything as `next` and
// have it embedded in a legitimate-looking BYN email otherwise.
function safeNextPath(raw) {
  if (!raw || typeof raw !== 'string') return null;
  let path;
  try { path = decodeURIComponent(raw); } catch { return null; }
  if (!path.startsWith('/')) return null;
  if (path.startsWith('//')) return null;
  if (/^\/\\+/.test(path)) return null;
  if (/^\/[^/?#]*[a-z][a-z0-9+.-]*:/i.test(path)) return null;
  if (/[\x00-\x1f]/.test(path)) return null;
  return path.slice(0, 500); // cap length — this rides in a URL query string
}

async function sendMagicLinkEmail(toEmail, link, name) {
  if (!ResendClient) {
    console.error('[MagicLink] No email service: BREVO_API_KEY is missing or empty');
    return { ok: false, reason: 'not_configured' };
  }
  const FROM = EMAIL_FROM;
  console.log(`[MagicLink] Sending from="${FROM}" to="${maskEmail(toEmail)}"`); // never logs the link/token itself
  try {
    const { error } = await ResendClient.emails.send({
      from: FROM,
      to: toEmail,
      subject: 'Sign in to Build Your Network',
      html: `
        <div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:32px">
          <h2 style="color:#0F766E;margin-bottom:4px">Build Your Network</h2>
          <p style="color:#6B7280;font-size:13px;margin-top:0">connect · grow · thrive</p>
          <hr style="border:none;border-top:1px solid #E5E7EB;margin:24px 0">
          <p style="font-size:16px;color:#111827">Hi ${greetingName(name)},</p>
          <p style="font-size:15px;color:#374151">Click below to sign in. This link is valid for 15 minutes and can only be used once.</p>
          <div style="text-align:center;margin:28px 0">
            <a href="${link}" style="display:inline-block;background:#0F766E;color:#ffffff;font-weight:700;font-size:15px;padding:14px 32px;border-radius:10px;text-decoration:none">Sign in to BYN</a>
          </div>
          <p style="font-size:12px;color:#9CA3AF">If you didn't request this, you can safely ignore this email.</p>
          <hr style="border:none;border-top:1px solid #E5E7EB;margin:24px 0">
          <p style="font-size:12px;color:#9CA3AF">Build Your Network · buildyournetwork.online</p>
        </div>
      `,
    });
    if (error) {
      console.error('[MagicLink] Resend rejected the send:', maskEmail(toEmail), JSON.stringify(error));
      return { ok: false, reason: classifyResendError(error) };
    }
    return { ok: true };
  } catch(e) {
    console.error('[MagicLink] Email send threw (network/transport):', e.message);
    return { ok: false, reason: 'provider_error' };
  }
}

// Sent instead of a real sign-in link when the requesting email already
// belongs to an account with a real password (`password_set: true`).
// Passwordless entry is scoped to signup (a brand-new email) and to the
// existing forgot-password flow — never a side-door around a password an
// already-registered user already has. This mail grants no session by
// itself; it only points the recipient at /login and /forgot-password.
async function sendAlreadyRegisteredEmail(toEmail, name) {
  if (!ResendClient) {
    console.error('[MagicLink] No email service: BREVO_API_KEY is missing or empty');
    return { ok: false, reason: 'not_configured' };
  }
  const FROM = EMAIL_FROM;
  console.log(`[MagicLink] Sending already-registered notice from="${FROM}" to="${maskEmail(toEmail)}"`);
  const baseUrl = process.env.BASE_URL || 'https://buildyournetwork.online';
  const loginLink = `${baseUrl}/login`;
  const resetLink = `${baseUrl}/forgot-password`;
  try {
    const { error } = await ResendClient.emails.send({
      from: FROM,
      to: toEmail,
      subject: 'You already have a Build Your Network account',
      html: `
        <div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:32px">
          <h2 style="color:#0F766E;margin-bottom:4px">Build Your Network</h2>
          <p style="color:#6B7280;font-size:13px;margin-top:0">connect · grow · thrive</p>
          <hr style="border:none;border-top:1px solid #E5E7EB;margin:24px 0">
          <p style="font-size:16px;color:#111827">Hi ${greetingName(name)},</p>
          <p style="font-size:15px;color:#374151">Someone just tried to sign in to Build Your Network with this email address. This account already has a password set, so a sign-in link can't be used here.</p>
          <div style="text-align:center;margin:28px 0">
            <a href="${loginLink}" style="display:inline-block;background:#0F766E;color:#ffffff;font-weight:700;font-size:15px;padding:14px 32px;border-radius:10px;text-decoration:none">Sign in with your password</a>
          </div>
          <p style="font-size:14px;color:#374151;text-align:center;margin-top:-12px">Forgot it? <a href="${resetLink}" style="color:#0F766E;font-weight:600">Reset your password</a></p>
          <p style="font-size:12px;color:#9CA3AF;margin-top:24px">If this wasn't you, you can safely ignore this email. Your account is unaffected.</p>
          <hr style="border:none;border-top:1px solid #E5E7EB;margin:24px 0">
          <p style="font-size:12px;color:#9CA3AF">Build Your Network · buildyournetwork.online</p>
        </div>
      `,
    });
    if (error) {
      console.error('[MagicLink] Resend rejected the already-registered notice:', maskEmail(toEmail), JSON.stringify(error));
      return { ok: false, reason: classifyResendError(error) };
    }
    return { ok: true };
  } catch(e) {
    console.error('[MagicLink] Already-registered notice send threw (network/transport):', e.message);
    return { ok: false, reason: 'provider_error' };
  }
}

// Shared per-account cooldown/hour/day claim, same atomic-UPDATE-WHERE
// pattern as issueAndSendOtp — see that function's comment for why this is
// genuinely race-safe, not just app-level. Also claims the SAME global
// budget (emailBudgetLeft) as OTP sends — required so magic-link
// requests can't bypass the circuit breaker protecting the Resend account
// itself by using a "different" budget.
async function issueAndSendMagicLink(user, next) {
  if (user.email_suppressed) {
    return { ok: false, code: 'EMAIL_SUPPRESSED' };
  }
  if (!emailBudgetLeft()) {
    console.error(`[MagicLink] Global email budget exhausted (hour:${otpGlobalHourCount}/${OTP_GLOBAL_HOUR_BUDGET}, day:${otpGlobalDayCount}/${OTP_GLOBAL_DAY_BUDGET}) — refusing send`);
    return { ok: false, code: 'GLOBAL_BUDGET_EXHAUSTED' };
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const cooldownCutoffIso = new Date(now.getTime() - MAGIC_LINK_COOLDOWN_MS).toISOString();

  const hourStale = !user.magic_link_hour_window_start || (now - new Date(user.magic_link_hour_window_start)) >= 60 * 60 * 1000;
  const dayStale  = !user.magic_link_day_window_start  || (now - new Date(user.magic_link_day_window_start))  >= 24 * 60 * 60 * 1000;
  const nextHourCount = hourStale ? 1 : (user.magic_link_hour_count || 0) + 1;
  const nextDayCount  = dayStale  ? 1 : (user.magic_link_day_count  || 0) + 1;

  if (!hourStale && nextHourCount > MAGIC_LINK_HOUR_LIMIT) return { ok: false, code: 'HOURLY_LIMIT' };
  if (!dayStale  && nextDayCount  > MAGIC_LINK_DAY_LIMIT)  return { ok: false, code: 'DAILY_LIMIT' };

  const rawToken  = crypto.randomBytes(32).toString('hex'); // 256 bits, cryptographically secure
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex'); // only the hash is ever persisted
  const expiresAt = new Date(Date.now() + MAGIC_LINK_EXPIRY_MS).toISOString();

  // Atomic claim — identical race-safety reasoning as issueAndSendOtp's
  // cooldown claim: a concurrent duplicate request can't both win.
  const { data: claimed, error: claimErr } = await supabase.from('users')
    .update({
      magic_link_token_hash: tokenHash,
      magic_link_expires_at: expiresAt,
      magic_link_used_at: null,
      magic_link_last_sent_at: nowIso,
      magic_link_hour_count: nextHourCount, magic_link_hour_window_start: hourStale ? nowIso : user.magic_link_hour_window_start,
      magic_link_day_count: nextDayCount, magic_link_day_window_start: dayStale ? nowIso : user.magic_link_day_window_start,
    })
    .eq('id', user.id)
    .or(`magic_link_last_sent_at.is.null,magic_link_last_sent_at.lt.${cooldownCutoffIso}`)
    .select('email, name')
    .maybeSingle();

  if (claimErr) {
    console.error('[MagicLink] Cooldown-claim update failed:', claimErr.message);
    return { ok: false, code: 'PROVIDER_ERROR' };
  }
  if (!claimed) {
    return { ok: false, code: 'COOLDOWN' };
  }

  const safeNext = safeNextPath(next);
  const link = `${process.env.BASE_URL || 'https://buildyournetwork.online'}/verify-magic?token=${rawToken}`
    + (safeNext ? `&next=${encodeURIComponent(safeNext)}` : '');
  const sendResult = await sendMagicLinkEmail(claimed.email, link, claimed.name);
  if (!sendResult.ok) {
    if (sendResult.reason === 'suppressed') {
      await supabase.from('users').update({
        email_suppressed: true,
        email_suppressed_reason: 'magic_link_rejected',
        email_suppressed_at: new Date().toISOString(),
      }).eq('id', user.id);
      return { ok: false, code: 'EMAIL_SUPPRESSED' };
    }
    // Nothing was delivered, so release the 60s cooldown: otherwise the
    // visitor's retry is silently swallowed as COOLDOWN.
    await releaseMagicLinkCooldown(user);
    return { ok: false, code: 'PROVIDER_ERROR' };
  }
  return { ok: true };
}

async function releaseMagicLinkCooldown(user) {
  try {
    await supabase.from('users')
      .update({ magic_link_last_sent_at: user.magic_link_last_sent_at || null })
      .eq('id', user.id);
  } catch (e) { console.error('[MagicLink] cooldown release failed:', e.message); }
}

// Same shape as issueAndSendMagicLink (shared rate-limit counters, same
// global budget claim) but for an email that already belongs to a
// password-set account: no token is issued or stored, so there is nothing
// this request could use to sign in — it only sends the notice above. Using
// the same counters matters: without it, this path would be a free way to
// spam an already-registered inbox that skips the real send's rate limits.
async function issueAlreadyRegisteredNotice(user) {
  if (user.email_suppressed) {
    return { ok: false, code: 'EMAIL_SUPPRESSED' };
  }
  if (!emailBudgetLeft()) {
    console.error(`[MagicLink] Global email budget exhausted (hour:${otpGlobalHourCount}/${OTP_GLOBAL_HOUR_BUDGET}, day:${otpGlobalDayCount}/${OTP_GLOBAL_DAY_BUDGET}) — refusing already-registered notice`);
    return { ok: false, code: 'GLOBAL_BUDGET_EXHAUSTED' };
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const cooldownCutoffIso = new Date(now.getTime() - MAGIC_LINK_COOLDOWN_MS).toISOString();

  const hourStale = !user.magic_link_hour_window_start || (now - new Date(user.magic_link_hour_window_start)) >= 60 * 60 * 1000;
  const dayStale  = !user.magic_link_day_window_start  || (now - new Date(user.magic_link_day_window_start))  >= 24 * 60 * 60 * 1000;
  const nextHourCount = hourStale ? 1 : (user.magic_link_hour_count || 0) + 1;
  const nextDayCount  = dayStale  ? 1 : (user.magic_link_day_count  || 0) + 1;

  if (!hourStale && nextHourCount > MAGIC_LINK_HOUR_LIMIT) return { ok: false, code: 'HOURLY_LIMIT' };
  if (!dayStale  && nextDayCount  > MAGIC_LINK_DAY_LIMIT)  return { ok: false, code: 'DAILY_LIMIT' };

  // Atomic claim, same cooldown pattern as issueAndSendMagicLink — but no
  // token_hash/expires_at/used_at are touched, since this send should never
  // be independently verifiable as a sign-in credential.
  const { data: claimed, error: claimErr } = await supabase.from('users')
    .update({
      magic_link_last_sent_at: nowIso,
      magic_link_hour_count: nextHourCount, magic_link_hour_window_start: hourStale ? nowIso : user.magic_link_hour_window_start,
      magic_link_day_count: nextDayCount, magic_link_day_window_start: dayStale ? nowIso : user.magic_link_day_window_start,
    })
    .eq('id', user.id)
    .or(`magic_link_last_sent_at.is.null,magic_link_last_sent_at.lt.${cooldownCutoffIso}`)
    .select('email, name')
    .maybeSingle();

  if (claimErr) {
    console.error('[MagicLink] Already-registered cooldown-claim failed:', claimErr.message);
    return { ok: false, code: 'PROVIDER_ERROR' };
  }
  if (!claimed) {
    return { ok: false, code: 'COOLDOWN' };
  }

  const sendResult = await sendAlreadyRegisteredEmail(claimed.email, claimed.name);
  if (!sendResult.ok) {
    if (sendResult.reason === 'suppressed') {
      await supabase.from('users').update({
        email_suppressed: true,
        email_suppressed_reason: 'magic_link_rejected',
        email_suppressed_at: new Date().toISOString(),
      }).eq('id', user.id);
      return { ok: false, code: 'EMAIL_SUPPRESSED' };
    }
    await releaseMagicLinkCooldown(user);
    return { ok: false, code: 'PROVIDER_ERROR' };
  }
  return { ok: true };
}

// Atomic claim on verify too: only succeeds if the hash matches, the token
// hasn't been used yet, and it hasn't expired. The hash is deliberately
// NOT cleared on success (see the migration's comment) so a reuse attempt
// can be told apart from a token that never existed.
async function verifyMagicLinkToken(rawToken) {
  if (!rawToken || typeof rawToken !== 'string' || rawToken.length !== 64 || !/^[0-9a-f]+$/i.test(rawToken)) {
    return { ok: false, code: 'INVALID' };
  }
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const nowIso = new Date().toISOString();

  const { data: claimed, error: claimErr } = await supabase.from('users')
    .update({ magic_link_used_at: nowIso })
    .eq('magic_link_token_hash', tokenHash)
    .is('magic_link_used_at', null)
    .gt('magic_link_expires_at', nowIso)
    .select('id, email, name, onboarding_stage, email_verified, otp_code, referred_by')
    .maybeSingle();

  if (claimErr) {
    console.error('[MagicLink] Verify claim failed:', claimErr.message);
    return { ok: false, code: 'PROVIDER_ERROR' };
  }
  if (claimed) return { ok: true, user: claimed };

  // Didn't win the claim — read-only lookup (no state change) to report the
  // correct specific reason instead of a generic failure.
  const { data: existing } = await supabase.from('users')
    .select('magic_link_used_at, magic_link_expires_at')
    .eq('magic_link_token_hash', tokenHash)
    .maybeSingle();
  if (!existing) return { ok: false, code: 'INVALID' };
  if (existing.magic_link_used_at) return { ok: false, code: 'ALREADY_USED' };
  if (new Date(existing.magic_link_expires_at) <= new Date()) return { ok: false, code: 'EXPIRED' };
  return { ok: false, code: 'INVALID' };
}

// ── REQUEST MAGIC LINK (signup + forgot-password only — never a login
// side-door for an already-registered password account) ──
// Never issues a session here — knowledge of an email address must never be
// sufficient for authentication. A session is only ever issued in
// /api/auth/magic-link/verify, on successful proof of inbox access. This is
// what makes it safe for this route to be unauthenticated and to eagerly
// create an account for a brand-new email (mirroring /api/signup's existing
// eager-creation behavior) — an eagerly-created row grants no access to
// anyone until its magic link is actually clicked.
//
// If the email already belongs to an account with a real password
// (password_set !== false), no sign-in token is issued at all — see
// issueAlreadyRegisteredNotice below. The HTTP response is identical either
// way (no enumeration), but only a brand-new or still-mid-passwordless-
// signup account ever receives an actual usable sign-in link.
app.post('/api/auth/magic-link/request', otpIpBlockGate, otpIpLimiter, async (req, res) => {
  try {
    // Honeypot — same convention as /api/signup's.
    if (req.body.company_website) {
      return res.json({ ok: true }); // generic response, no enumeration, no signal that this was rejected
    }

    const { email, name, age_confirmed, next, ref_code } = req.body;
    if (!email) return res.status(400).json({ error: 'Email required' });
    const normalizedEmail = String(email).trim().toLowerCase();
    if (!EMAIL_REGEX.test(normalizedEmail)) return res.status(400).json({ error: 'Invalid email format' });

    const { data: existing, error: lookupErr } = await supabase.from('users')
      .select('id, email, name, email_suppressed, password_set, magic_link_last_sent_at, magic_link_hour_count, magic_link_hour_window_start, magic_link_day_count, magic_link_day_window_start')
      .eq('email', normalizedEmail).maybeSingle();
    if (lookupErr) {
      // Database unreachable: the same answer for every address, so no
      // enumeration signal — and the visitor learns to retry instead of
      // waiting for an email that will never be sent.
      console.error('[magic-link] user lookup failed:', lookupErr.message);
      return res.status(503).json({ error: 'Service temporarily unavailable. Please try again shortly.', code: 'SERVICE_UNAVAILABLE' });
    }

    // Passwordless entry is scoped to signup + forgot-password, not a
    // side-door login for an account that already has a real password.
    // `password_set` defaults true (migration 017 backfill), so a row with
    // no explicit false is treated as already-registered, same as any
    // pre-passwordless-feature account.
    let user = existing;
    let alreadyRegistered = Boolean(existing) && existing.password_set !== false;
    if (!user) {
      // New email — require the same consent gate /api/signup requires,
      // since this eagerly creates an account exactly like signup does.
      if (!age_confirmed) return res.status(400).json({ error: 'You must confirm you are 18 or older' });
      // Canonical registration flow (locked spec): Basic Details (name +
      // email) -> Magic Link Verification -> Onboarding -> Active. This is
      // now the ONLY account-creation entry point (/api/signup is retired,
      // see below), so name is required here the same way it always was
      // at /api/signup — an eagerly-created row must never be nameless.
      // BUG FIX (post-commit-86e0054 verification): `if (!name)` alone
      // passes a whitespace-only string ("   " is truthy), which sanitize()
      // then trims down to '' when building newUser below — silently
      // recreating the exact "Unnamed" state this whole flow exists to
      // prevent. Compute the trimmed name once, validate THAT — and go one
      // step further than a plain emptiness check: a name made entirely of
      // zero-width Unicode characters (U+200B etc.) is non-empty as a
      // string but renders as visually blank, so hasDisplayableChar()
      // catches that too without rejecting legitimate international names.
      const cleanName = sanitize(name);
      if (!cleanName || !hasDisplayableChar(cleanName)) return res.status(400).json({ error: 'Name required' });
      const id = uuidv4();
      const role = ADMIN_EMAILS.includes(normalizedEmail) ? 'admin' : 'user';
      // Random, never-disclosed password hash — satisfies the NOT NULL
      // constraint; this account has no usable password unless the user
      // later sets one via the existing set-password flow. Magic link
      // (or the OTP fallback below) is its only way in until then.
      const unusablePassword = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 12);
      const newUser = {
        id, email: normalizedEmail, password: unusablePassword,
        name: cleanName.slice(0, 120),
        bio: '', photos: [], instagram: '', linkedin: '', website: '',
        location: '', lat: null, lng: null, remote: false,
        skills: [], interests: [],
        currently_exploring: '', working_on: '', interested_in: '',
        intent: 'explore-network', role, premium: false,
        trust_score: 0, profile_score: 0, is_profile_complete: false,
        verification: { status: 'none', confidence: 0 },
        banned: false, created_at: new Date().toISOString(),
        consent_given_at: new Date().toISOString(), consent_version: 'v1.0',
        do_not_sell: false, email_verified: false,
        // Magic link is scoped to signup only — this account has the
        // random unusable password from above, not one the user chose.
        // /api/auth/magic-link/verify redirects a false-password_set user
        // to set a real one before continuing; every future login uses it.
        password_set: false,
      };
      newUser.trust_score   = calcTrust(newUser);
      newUser.profile_score = calcProfileScore(newUser);
      newUser.is_profile_complete = isProfileComplete(newUser);

      const { data: inserted, error: insertErr } = await supabase.from('users').insert(newUser).select().single();
      if (insertErr) {
        // Race: someone else's request created this email a moment ago.
        // Fall through to the existing-user path rather than error.
        if (insertErr.code === '23505') {
          const { data: raced } = await supabase.from('users')
            .select('id, email, name, email_suppressed, password_set, magic_link_last_sent_at, magic_link_hour_count, magic_link_hour_window_start, magic_link_day_count, magic_link_day_window_start')
            .eq('email', normalizedEmail).maybeSingle();
          user = raced;
          alreadyRegistered = Boolean(raced) && raced.password_set !== false;
        } else {
          throw new Error(insertErr.message);
        }
      } else {
        user = inserted;
        // Referral attribution — was previously handled only by /api/signup;
        // magic-link is an equally-real signup path and had no equivalent
        // (locked spec, signup/referral attribution decision). Mirrors
        // /api/signup's logic exactly. Best-effort, same as there — not
        // applied on the insertErr-23505 race-fallback branch above, same
        // scope as the pre-existing password-signup behavior.
        if (ref_code) {
          const cleanCode = String(ref_code).replace(/[^a-f0-9]/gi, '').slice(0, 8);
          if (cleanCode.length >= 6) {
            try {
              const { data: referrer } = await supabase.from('users')
                .select('id').ilike('id', `${cleanCode}%`).limit(1).maybeSingle();
              if (referrer && referrer.id !== id) {
                await supabase.from('users').update({ referred_by: referrer.id }).eq('id', id);
                await supabase.from('user_acquisition').upsert(
                  { user_id: id, source: 'Friend/Referral', referral: referrer.id },
                  { onConflict: 'user_id' }
                );
              }
            } catch(_) {}
          }
        }
      }
    }

    if (user) {
      // Awaited (was fire-and-forget): with the email provider down, every
      // signup was told "a link is on its way" and nothing ever arrived.
      // Both branches send through the same provider, so a provider failure
      // looks identical for new and registered addresses: still no
      // enumeration signal. Per-address outcomes (cooldown, limits,
      // suppression) keep the generic answer below.
      const result = await (alreadyRegistered
        ? issueAlreadyRegisteredNotice(user)
        : issueAndSendMagicLink(user, next)
      ).catch(e => { console.error('[magic-link] send path threw:', e.message); return { ok: false, code: 'PROVIDER_ERROR' }; });
      if (result && (result.code === 'PROVIDER_ERROR' || result.code === 'GLOBAL_BUDGET_EXHAUSTED')) {
        return res.status(503).json({ error: 'Email service temporarily unavailable. Please try again shortly.', code: 'EMAIL_SERVICE_DOWN' });
      }
    }
    // Identical response regardless of new/existing/failed-to-queue — never
    // reveals whether the address is registered.
    res.json({ ok: true, message: 'If that email is valid, a sign-in link is on its way' });
  } catch(e) {
    console.error('Magic link request error:', e);
    // Still generic — an internal error must not become an enumeration
    // signal either.
    res.json({ ok: true, message: 'If that email is valid, a sign-in link is on its way' });
  }
});

// ── VERIFY MAGIC LINK ──
// Issues a session on success — the only place in this whole feature that
// does. POST (not the raw emailed GET link) specifically so the token never
// appears in a URL any server-side request logger, proxy, or browser
// history entry that outlives this exchange could capture — the frontend
// page the link points to reads the token from its own URL and POSTs it
// here; see frontend/app/(auth)/verify-magic/page.tsx.
app.post('/api/auth/magic-link/verify', verifyLimiter, async (req, res) => {
  try {
    const { token } = req.body;
    if (!token) return res.status(400).json({ error: 'Token required', code: 'INVALID' });

    const result = await verifyMagicLinkToken(token);
    if (!result.ok) {
      switch (result.code) {
        case 'EXPIRED':      return res.status(400).json({ error: 'Link expired', code: 'EXPIRED' });
        case 'ALREADY_USED': return res.status(400).json({ error: 'Link already used', code: 'ALREADY_USED' });
        case 'PROVIDER_ERROR': return res.status(503).json({ error: 'Email service temporarily unavailable', code: 'EMAIL_SERVICE_DOWN' });
        default:              return res.status(400).json({ error: 'Invalid link', code: 'INVALID' });
      }
    }

    const user = result.user;
    const updates = {};
    const justVerified = !user.email_verified; // real false->true transition, not a re-verify
    if (justVerified) updates.email_verified = true;
    // Invalidate any outstanding OTP for this account too — this
    // authentication is already complete, a stale code shouldn't linger.
    if (user.otp_code) { updates.otp_code = null; updates.otp_expires_at = null; }
    if (Object.keys(updates).length > 0) {
      await supabase.from('users').update(updates).eq('id', user.id);
    }
    // Referral reward check — only on the real verification transition, not
    // on every idempotent re-verify (locked spec: verified referrals only).
    if (justVerified && user.referred_by) {
      maybeGrantReferralReward(user.referred_by).catch(e => console.error('[ReferralReward] magic-link hook failed:', e.message));
    }

    const jwtToken = jwt.sign({ id: user.id, email: user.email, name: user.name }, JWT_SECRET, { expiresIn: '24h' });
    res.cookie('byn_token', jwtToken, { httpOnly: true, secure: true, sameSite: 'lax', maxAge: 24 * 60 * 60 * 1000, path: '/' });

    const { data: fullUser } = await supabase.from('users').select('*').eq('id', user.id).maybeSingle();
    res.json({ token: jwtToken, user: clean(fullUser || user), email_verified: true });
  } catch(e) {
    console.error('Magic link verify error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── GOOGLE SIGN-IN ──
// The browser gets a Google-signed ID token from Google Identity Services and
// posts it here. We verify it ourselves against Google's published keys (no
// extra dependency): RS256 signature, issuer, audience == our client id,
// expiry, and email_verified. A verified Google email proves inbox ownership
// as strongly as our magic link, so it signs in the account with that email,
// or creates one. Not configured (no GOOGLE_CLIENT_ID) => the frontend hides
// the button and this route answers 503.
const GOOGLE_CLIENT_ID = String(process.env.GOOGLE_CLIENT_ID || '').trim();
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];
let googleJwks = { keys: new Map(), expiresAt: 0, fetchedAt: 0 };

async function getGoogleSigningKey(kid) {
  const now = Date.now();
  const stale = now >= googleJwks.expiresAt;
  // An unknown kid can mean Google rotated keys, but refetch at most once a
  // minute so forged tokens with random kids can't make us hammer Google.
  const unknownKid = !googleJwks.keys.has(kid) && now - googleJwks.fetchedAt > 60_000;
  if (stale || unknownKid) {
    const r = await fetch(GOOGLE_JWKS_URL);
    if (!r.ok) throw new Error(`Google JWKS fetch failed: ${r.status}`);
    const body = await r.json();
    const keys = new Map();
    for (const k of (body && body.keys) || []) {
      if (k && k.kid && k.kty === 'RSA') keys.set(k.kid, crypto.createPublicKey({ key: k, format: 'jwk' }));
    }
    const maxAge = /max-age=(\d+)/.exec(r.headers.get('cache-control') || '');
    googleJwks = { keys, fetchedAt: now, expiresAt: now + (maxAge ? Number(maxAge[1]) * 1000 : 60 * 60 * 1000) };
  }
  return googleJwks.keys.get(kid) || null;
}

// Returns the verified claims, or null for any token that isn't a valid,
// current Google ID token for this app. Throws only when Google's keys can't
// be fetched (an outage, not a bad token).
async function verifyGoogleIdToken(idToken) {
  const decoded = jwt.decode(idToken, { complete: true });
  if (!decoded || !decoded.header || decoded.header.alg !== 'RS256' || !decoded.header.kid) return null;
  const key = await getGoogleSigningKey(decoded.header.kid);
  if (!key) return null;
  try {
    return jwt.verify(idToken, key, { algorithms: ['RS256'], audience: GOOGLE_CLIENT_ID, issuer: GOOGLE_ISSUERS });
  } catch (_) {
    return null;
  }
}

// Creates the account for an email address that Google, LinkedIn or GitHub has just confirmed. The caller has already
// checked that the person is 18+ and accepted the Terms. Returns { user }, or { error: 'RETRY' } when the
// email was taken a moment ago, or { error: 'UNAVAILABLE' }.
async function createVerifiedAccount({ email, rawName, refCode, tag }) {
  let name = sanitize(String(rawName || ''));
  if (!name || !hasDisplayableChar(name)) name = sanitize(email.split('@')[0]) || 'Member';
  const id = uuidv4();
  const nowIso = new Date().toISOString();
  const newUser = {
    id, email,
    // Random, never-disclosed hash (NOT NULL column). The account signs in
    // with that service; "Forgot password" can set a real password later.
    password: await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 12),
    name: name.slice(0, 120),
    bio: '', photos: [], instagram: '', linkedin: '', website: '',
    location: '', lat: null, lng: null, remote: false,
    skills: [], interests: [],
    currently_exploring: '', working_on: '', interested_in: '',
    intent: 'explore-network', role: ADMIN_EMAILS.includes(email) ? 'admin' : 'user', premium: false,
    trust_score: 0, profile_score: 0, is_profile_complete: false,
    verification: { status: 'none', confidence: 0 },
    banned: false, created_at: nowIso,
    consent_given_at: nowIso, consent_version: 'v1.0',
    do_not_sell: false, email_verified: true,
    // true = no forced "set a password" step; the outside sign-in is the sign-in.
    password_set: true,
  };
  newUser.trust_score   = calcTrust(newUser);
  newUser.profile_score = calcProfileScore(newUser);
  newUser.is_profile_complete = isProfileComplete(newUser);
  const { data: inserted, error: insertErr } = await supabase.from('users').insert(newUser).select().single();
  if (insertErr) {
    if (insertErr.code === '23505') return { error: 'RETRY' };
    console.error(`[${tag}] insert failed:`, insertErr.message);
    return { error: 'UNAVAILABLE' };
  }
  const cleanCode = String(refCode || '').replace(/[^a-f0-9]/gi, '').slice(0, 8);
  if (cleanCode.length >= 6) {
    try {
      const { data: referrer } = await supabase.from('users')
        .select('id').ilike('id', `${cleanCode}%`).limit(1).maybeSingle();
      if (referrer && referrer.id !== id) {
        await supabase.from('users').update({ referred_by: referrer.id }).eq('id', id);
        await supabase.from('user_acquisition').upsert(
          { user_id: id, source: 'Friend/Referral', referral: referrer.id },
          { onConflict: 'user_id' }
        );
        // Account is verified at creation, so this is the verification moment.
        maybeGrantReferralReward(referrer.id).catch(e => console.error(`[ReferralReward] ${tag} signup hook failed:`, e.message));
      }
    } catch (_) {}
  }
  return { user: inserted };
}

app.get('/api/auth/google/config', (req, res) => {
  res.json({ clientId: GOOGLE_CLIENT_ID || null });
});

app.post('/api/auth/google', authLimiter, async (req, res) => {
  try {
    if (!GOOGLE_CLIENT_ID) return res.status(503).json({ error: 'Google sign-in is not available', code: 'GOOGLE_NOT_CONFIGURED' });
    const { credential, age_confirmed, ref_code } = req.body || {};
    if (typeof credential !== 'string' || !credential || credential.length > 8192) {
      return res.status(400).json({ error: 'Missing Google credential', code: 'GOOGLE_INVALID' });
    }

    let claims;
    try {
      claims = await verifyGoogleIdToken(credential);
    } catch (e) {
      console.error('[google] key fetch failed:', e.message);
      return res.status(503).json({ error: 'Service temporarily unavailable. Please try again shortly.', code: 'SERVICE_UNAVAILABLE' });
    }
    if (!claims) return res.status(401).json({ error: 'Google sign-in failed. Please try again.', code: 'GOOGLE_INVALID' });
    const email = String(claims.email || '').trim().toLowerCase();
    if (claims.email_verified !== true || !EMAIL_REGEX.test(email)) {
      return res.status(401).json({ error: 'Your Google account email is not verified.', code: 'GOOGLE_EMAIL_UNVERIFIED' });
    }

    const { data: existing, error: lookupErr } = await supabase.from('users').select('*').eq('email', email).maybeSingle();
    if (lookupErr) {
      console.error('[google] user lookup failed:', lookupErr.message);
      return res.status(503).json({ error: 'Service temporarily unavailable. Please try again shortly.', code: 'SERVICE_UNAVAILABLE' });
    }

    let user = existing;
    let isNew = false;
    if (user) {
      if (user.deleted_at) return res.status(403).json({ error: 'This account is no longer available', code: 'ACCOUNT_UNAVAILABLE' });
      if (user.banned && user.role !== 'admin') return res.status(403).json({ error: 'Account restricted' });
      const updates = { failed_login_attempts: 0, lockout_until: null };
      const justVerified = !user.email_verified;
      // Google just proved inbox ownership, same as our magic link would.
      if (justVerified) updates.email_verified = true;
      if (ADMIN_EMAILS.includes(email) && user.role !== 'admin') updates.role = 'admin';
      const { error: updErr } = await supabase.from('users').update(updates).eq('id', user.id);
      if (updErr) console.warn('[google] login update failed:', updErr.message);
      Object.assign(user, updates);
      if (justVerified && user.referred_by) {
        maybeGrantReferralReward(user.referred_by).catch(e => console.error('[ReferralReward] google hook failed:', e.message));
      }
    } else {
      // Same consent gate as the magic-link signup: this creates an account.
      if (!age_confirmed) return res.status(400).json({ error: 'You must confirm you are 18 or older', code: 'AGE_REQUIRED' });
      const made = await createVerifiedAccount({ email, rawName: claims.name || claims.given_name, refCode: ref_code, tag: 'google' });
      if (made.error === 'RETRY') return res.status(409).json({ error: 'Please try again', code: 'RETRY' });
      if (made.error) return res.status(503).json({ error: 'Service temporarily unavailable. Please try again shortly.', code: 'SERVICE_UNAVAILABLE' });
      user = made.user;
      isNew = true;
    }

    const jwtToken = jwt.sign({ id: user.id, email: user.email, name: user.name }, JWT_SECRET, { expiresIn: sessionLife(req, user) });
    res.cookie('byn_token', jwtToken, { httpOnly: true, secure: true, sameSite: 'lax', maxAge: 24 * 60 * 60 * 1000, path: '/' });
    const { data: fullUser } = await supabase.from('users').select('*').eq('id', user.id).maybeSingle();
    res.json({ token: jwtToken, user: clean(fullUser || user), email_verified: true, is_new: isNew });
  } catch (e) {
    console.error('Google sign-in error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── CONNECTED ACCOUNTS: LinkedIn and GitHub (also ways to sign in) and a work email ──
// Protocols: linkedin-auth.js, github-auth.js. Which addresses count: work-email.js.
// Storage: migrations/030_connected_accounts.sql.
//
//   POST   /api/auth/linkedin/start | /api/auth/github/start        begins a trip; answers with the address to go to
//   GET    /api/auth/linkedin/callback | /api/auth/github/callback  the browser comes back here; always a redirect
//   POST   /api/work-email/start, /api/work-email/confirm           a code sent to the address, then typed in
//   PUT    /api/work-email/visibility                               let others see the part after the @, or not
//   GET    /api/connected-accounts                                  this member's own connections
//   DELETE /api/connected-accounts/:provider                        disconnect
//
// Each kind has its own switch and is also off while its credentials are missing. Disconnecting, data export and
// account deletion keep working while they are off.
//
// THE JOINING RULE (JOIN_PROOF_REQUIRED=true): a new member connects one of the three to finish onboarding, and
// keeps at least one (users.joined_with_proof), so the same account can't be used to join again and again.
// Members who had already joined are not affected.
//
// A connection shows control of that account or address, not who someone is: LinkedIn says its sign-in "does not
// verify user identities". It must never set `verification` or be shown as "verified".
const LINKEDIN_CLIENT_ID     = String(process.env.LINKEDIN_CLIENT_ID || '').trim();
const LINKEDIN_CLIENT_SECRET = String(process.env.LINKEDIN_CLIENT_SECRET || '').trim();
const LINKEDIN_ON = process.env.LINKEDIN_ENABLED === 'true' && !!LINKEDIN_CLIENT_ID && !!LINKEDIN_CLIENT_SECRET;
const GITHUB_CLIENT_ID     = String(process.env.GITHUB_CLIENT_ID || '').trim();
const GITHUB_CLIENT_SECRET = String(process.env.GITHUB_CLIENT_SECRET || '').trim();
const GITHUB_ON = process.env.GITHUB_ENABLED === 'true' && !!GITHUB_CLIENT_ID && !!GITHUB_CLIENT_SECRET;
const WORK_EMAIL_ON = process.env.WORK_EMAIL_ENABLED === 'true' && !!ResendClient;
const CONNECT_ON = { linkedin: LINKEDIN_ON, github: GITHUB_ON, work_email: WORK_EMAIL_ON };
const ANY_CONNECT_ON = LINKEDIN_ON || GITHUB_ON || WORK_EMAIL_ON;
const CONNECTABLE = [LINKEDIN_ON && 'LinkedIn', GITHUB_ON && 'GitHub', WORK_EMAIL_ON && 'a work email'].filter(Boolean);
// With nothing to connect the rule would shut everybody out, so it needs at least one of the three.
const JOIN_PROOF_ON = process.env.JOIN_PROOF_REQUIRED === 'true' && ANY_CONNECT_ON;
if (process.env.JOIN_PROOF_REQUIRED === 'true') {
  const off = Object.keys(CONNECT_ON).filter(k => !CONNECT_ON[k]);
  if (off.length) console.warn(`[connected] JOIN_PROOF_REQUIRED is set but these are switched off or not configured: ${off.join(', ')}${JOIN_PROOF_ON ? '' : '. The rule is NOT applied.'}`);
}
// Must match, character for character, the redirect address registered in the LinkedIn app.
const LINKEDIN_SITE = (process.env.BASE_URL || 'https://buildyournetwork.online').replace(/\/+$/, '');
const LINKEDIN_REDIRECT_URI = `${LINKEDIN_SITE}/api/auth/linkedin/callback`;
const LINKEDIN_COOKIE = 'byn_linkedin_flow';
const LINKEDIN_COOKIE_OPTS = { httpOnly: true, secure: true, sameSite: 'lax', path: '/api/auth/linkedin' };
// Likewise registered in the GitHub OAuth app.
const GITHUB_REDIRECT_URI = `${LINKEDIN_SITE}/api/auth/github/callback`;
const GITHUB_COOKIE = 'byn_github_flow';
const GITHUB_COOKIE_OPTS = { ...LINKEDIN_COOKIE_OPTS, path: '/api/auth/github' };
const GITHUB_MIN_AGE_MS = 30 * 24 * 60 * 60 * 1000; // makes a throw-away account harder to use
const linkedinLimiter = rateLimit({ windowMs: 15*60*1000, max: 60, message: { error: 'Too many attempts, please wait 15 minutes' } });
// Where a trip to connect started, and so where it ends. Never taken from the request as a path.
const connectPage = from => (from === 'onboarding' ? '/onboarding' : '/profile');

// What differs between the two. `url` is where the browser goes, `identify` reads who came back.
const TRIPS = {
  linkedin: {
    label: 'LinkedIn', on: LINKEDIN_ON, cookie: LINKEDIN_COOKIE, cookieOpts: LINKEDIN_COOKIE_OPTS,
    url: ({ state }) => authorizeUrl({ clientId: LINKEDIN_CLIENT_ID, redirectUri: LINKEDIN_REDIRECT_URI, state }),
    identify: code => fetchIdentity({ code, clientId: LINKEDIN_CLIENT_ID, clientSecret: LINKEDIN_CLIENT_SECRET, redirectUri: LINKEDIN_REDIRECT_URI }),
  },
  github: {
    label: 'GitHub', on: GITHUB_ON, cookie: GITHUB_COOKIE, cookieOpts: GITHUB_COOKIE_OPTS,
    // The email is asked for only to sign in; connecting doesn't need it.
    url: ({ state, mode, verifier }) => githubAuthorizeUrl({ clientId: GITHUB_CLIENT_ID, redirectUri: GITHUB_REDIRECT_URI, state, verifier, withEmail: mode !== 'connect' }),
    identify: (code, flow) => fetchGithubIdentity({ code, clientId: GITHUB_CLIENT_ID, clientSecret: GITHUB_CLIENT_SECRET, redirectUri: GITHUB_REDIRECT_URI, verifier: flow.verifier, withEmail: flow.mode !== 'connect' }),
    // Written so that a missing or unreadable date counts as too new.
    tooNew: identity => !(Date.now() - identity.createdAt >= GITHUB_MIN_AGE_MS),
  },
};
for (const [provider, t] of Object.entries(TRIPS)) {
  app.get(`/api/auth/${provider}/config`, (_req, res) => res.json({ enabled: t.on }));
}

// ── The phone app's trip to LinkedIn ──
// The app opens LinkedIn in the phone's browser and gets a one-time code back. Nothing is signed in, created or
// connected until the app that started the trip sends that code with the secret only it has (`challenge` is the
// SHA-256 of it). So a trip link passed to somebody else, or a code another app got hold of, is worth nothing.
// Kept in memory: one server instance (see AUTH USER CACHE). A restart in these two minutes means trying again.
const APP_CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const APP_CODE_TTL_MS = 2 * 60 * 1000;
const appTrips = new Map(); // code -> { provider, flow, identity, expiresAt }
function keepAppTrip(trip) {
  const now = Date.now();
  for (const [code, t] of appTrips) if (t.expiresAt <= now) appTrips.delete(code);
  const code = crypto.randomBytes(32).toString('base64url');
  appTrips.set(code, { ...trip, expiresAt: now + APP_CODE_TTL_MS });
  return code;
}
// Names the app's package, so the browser hands it to our app and no other.
const appAddress = params => `intent://signed-in?${new URLSearchParams(params)}#Intent;scheme=byn;package=com.buildyournetwork.app;end`;

// Connecting needs a signed-in member; signing in does not. No mode means connect, as older pages send for GitHub.
const authIfConnecting = (req, res, next) => ((req.body?.mode ?? 'connect') === 'connect' ? auth(req, res, next) : next());

const startTrip = provider => (req, res) => {
  const t = TRIPS[provider];
  if (!t.on) return res.status(503).json({ error: `${t.label} is not available right now`, code: `${provider.toUpperCase()}_OFF` });
  const { mode = 'connect', next, ref_code, age_confirmed, from } = req.body || {};
  if (!['login', 'signup', 'connect'].includes(mode)) return res.status(400).json({ error: 'Invalid mode' });
  if (mode === 'signup' && age_confirmed !== true) return res.status(400).json({ error: 'You must confirm you are 18 or older', code: 'AGE_REQUIRED' });
  const inApp = isPhoneApp(req);
  if (inApp && (provider !== 'linkedin' || !APP_CHALLENGE.test(String(req.body?.challenge)))) return res.status(400).json({ error: 'This version of the app is out of date. Please use the latest one', code: 'APP_TRIP' });
  const verifier = provider === 'github' ? crypto.randomBytes(32).toString('base64url') : undefined;
  const { state, cookie } = createFlow(JWT_SECRET, {
    mode, verifier,
    uid: mode === 'connect' ? req.user.id : undefined,
    page: mode === 'connect' ? connectPage(from) : undefined,
    age: mode === 'signup' ? true : undefined,
    next: safeNextPath(next) || undefined,
    ref: mode === 'signup' && typeof ref_code === 'string' ? ref_code.slice(0, 40) : undefined,
    app: inApp ? req.body.challenge : undefined,
  }, provider);
  // The app's own cookies never reach the phone's browser, so the browser picks its cookie up at /open.
  if (inApp) return res.json({ url: `${LINKEDIN_SITE}/api/auth/${provider}/open?trip=${encodeURIComponent(cookie)}` });
  res.cookie(t.cookie, cookie, { ...t.cookieOpts, maxAge: FLOW_TTL_S * 1000 });
  res.json({ url: t.url({ state, mode, verifier }) });
};
app.post('/api/auth/linkedin/start', linkedinLimiter, authIfConnecting, startTrip('linkedin'));
app.post('/api/auth/github/start', linkedinLimiter, authIfConnecting, startTrip('github'));

const connectionRow = (userId, provider, identity) => ({
  user_id: userId, provider, provider_user_id: identity.sub,
  // GitHub's address is used to find or create the account and isn't kept a second time here.
  name: identity.name ?? null, email: provider === 'github' ? null : identity.email ?? null, picture_url: identity.picture ?? null,
  connected_at: new Date().toISOString(),
});

// Who this outside account belongs to: { userId } (null when nobody), or { error } when the lookup failed.
// A row left behind by a deleted account (its cleanup is retried hourly) does not count and is removed here.
async function connectionOwner(provider, sub) {
  const { data: row, error } = await supabase.from('connected_accounts')
    .select('user_id').eq('provider', provider).eq('provider_user_id', sub).maybeSingle();
  if (error) return { error };
  if (!row) return { userId: null };
  const { data: owner, error: ownerErr } = await supabase.from('users').select('id, deleted_at').eq('id', row.user_id).maybeSingle();
  if (ownerErr) return { error: ownerErr };
  if (owner && !owner.deleted_at) return { userId: owner.id };
  const { error: delErr } = await supabase.from('connected_accounts').delete().eq('user_id', row.user_id).eq('provider', provider);
  return delErr ? { error: delErr } : { userId: null };
}

// Saves the connection. Returns null on success or the message code for the page.
// Insert only: the database's unique rules decide a race, so nobody's connection is ever overwritten.
async function saveConnection(userId, provider, identity) {
  const { error } = await supabase.from('connected_accounts').insert(connectionRow(userId, provider, identity));
  if (error) {
    if (error.code === '23505') return 'in_use';
    console.error(`[${provider}] saving the connection failed:`, error.message);
    return 'unavailable';
  }
  // Race guard, as for contact sharing: an account deleted while this was in flight must keep nothing.
  if (!(await contactWriteStillLive([userId]))) { await deleteConnectedAccounts(userId); return 'account'; }
  await refreshTrust(userId);
  return null;
}

// Connects an outside account the member has just shown they control. Null on success, else the message code.
async function connectAccount(userId, provider, identity) {
  const { data: user, error } = await supabase.from('users').select('id, banned, deleted_at').eq('id', userId).maybeSingle();
  if (error) return 'unavailable';
  if (!user || user.deleted_at || user.banned) return 'account';

  const owner = await connectionOwner(provider, identity.sub);
  if (owner.error) return 'unavailable';
  if (owner.userId && owner.userId !== user.id) return 'in_use';
  if (owner.userId === user.id) return null; // already connected
  const { data: mine, error: mineErr } = await supabase.from('connected_accounts')
    .select('provider_user_id').eq('user_id', user.id).eq('provider', provider).maybeSingle();
  if (mineErr) return 'unavailable';
  if (mine) return 'other_account'; // disconnect the current one first
  return saveConnection(user.id, provider, identity);
}

// The member who started a trip must still be the one signed in when it ends.
function sameMember(flow, sessionToken) {
  try { return !!flow.uid && jwt.verify(String(sessionToken || ''), JWT_SECRET).id === flow.uid; } catch { return false; }
}

// Whether this member has connected anything: { yes } or { error }.
async function hasConnection(userId) {
  const { data, error } = await supabase.from('connected_accounts').select('provider').eq('user_id', userId).limit(1);
  if (error) console.error('[connected] lookup failed:', error.message);
  return error ? { error } : { yes: data.length > 0 };
}

// Finds or creates the account. Returns { user, isNew } or { code }.
async function outsideSignIn(provider, flow, identity) {
  const owner = await connectionOwner(provider, identity.sub);
  if (owner.error) { console.error(`[${provider}] connection lookup failed:`, owner.error.message); return { code: 'unavailable' }; }
  // Someone already connected keeps getting in; the age rule is for new connections.
  if (!owner.userId && TRIPS[provider].tooNew?.(identity)) return { code: 'too_new' };

  const emailOk = !!identity.email && EMAIL_REGEX.test(identity.email);
  const lookup = owner.userId ? ['id', owner.userId] : (emailOk ? ['email', identity.email] : null);
  if (!lookup) return { code: 'no_email' };
  // Without the provider's word that the email is theirs, it proves nothing: neither sign in nor create.
  if (!owner.userId && !identity.emailVerified) return { code: 'email_unverified' };

  const { data: user, error } = await supabase.from('users').select('*').eq(...lookup).maybeSingle();
  if (error) { console.error(`[${provider}] user lookup failed:`, error.message); return { code: 'unavailable' }; }

  if (!user) {
    // An administrator account is never created or entered on the strength of the provider's email alone.
    if (ADMIN_EMAILS.includes(identity.email)) return { code: 'connect_first' };
    if (flow.mode !== 'signup' || !flow.age) return { code: 'no_account' };
    const made = await createVerifiedAccount({ email: identity.email, rawName: identity.fullName || identity.name, refCode: flow.ref, tag: provider });
    if (made.error) return { code: made.error === 'RETRY' ? 'failed' : 'unavailable' };
    // Not fatal: the account exists and is theirs; the next sign-in this way matches the email and tries again.
    await saveConnection(made.user.id, provider, identity);
    return { user: made.user, isNew: true };
  }

  if (user.deleted_at || user.banned) return { code: 'account' };
  const updates = { failed_login_attempts: 0, lockout_until: null };
  if (!owner.userId) {
    if (user.role === 'admin' || ADMIN_EMAILS.includes(user.email)) return { code: 'connect_first' };
    const { data: mine, error: mineErr } = await supabase.from('connected_accounts')
      .select('provider_user_id').eq('user_id', user.id).eq('provider', provider).maybeSingle();
    if (mineErr) return { code: 'unavailable' };
    if (mine) return { code: 'other_account' };
    if (!user.email_verified) {
      // Whoever opened this account never proved they own the email. The provider just did that for this person,
      // so shut out any password or session set up before now. Whole seconds: a session's own issue time has
      // no finer resolution, and the one created below must stay valid.
      updates.email_verified = true;
      updates.password = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 12);
      updates.password_changed_at = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();
    }
    const code = await saveConnection(user.id, provider, identity);
    if (code) return { code };
  }
  const { error: updErr } = await supabase.from('users').update(updates).eq('id', user.id);
  if (updErr) {
    console.error(`[${provider}] login update failed:`, updErr.message);
    if (updates.password) { await deleteConnectedAccounts(user.id); return { code: 'unavailable' }; }
  }
  authCacheInvalidate(user.id);
  if (updates.email_verified && user.referred_by) {
    maybeGrantReferralReward(user.referred_by).catch(e => console.error(`[ReferralReward] ${provider} hook failed:`, e.message));
  }
  return { user: { ...user, ...updates }, isNew: false };
}

const finishTrip = provider => async (req, res) => {
  const t = TRIPS[provider];
  res.set('Cache-Control', 'no-store');
  const flow = readFlow(JWT_SECRET, req.cookies?.[t.cookie], req.query.state, provider);
  res.clearCookie(t.cookie, t.cookieOpts); // one use
  // Redirects are built only from fixed paths, fixed codes and a `next` already checked by safeNextPath.
  const go = (page, params = {}) => {
    const q = new URLSearchParams(Object.entries({ ...params, next: flow?.next }).filter(([, v]) => v));
    res.redirect(303, `${LINKEDIN_SITE}${page}${q.size ? `?${q}` : ''}`);
  };
  const back = code => {
    if (flow?.app) return res.redirect(303, appAddress({ problem: code }));
    if (flow?.mode === 'connect') return go(flow.page, { [provider]: code });
    // An expired trip says nothing about where it began; someone signed in was connecting from their profile.
    if (!flow && req.cookies?.byn_token) return go('/profile', { [provider]: code });
    if (code === 'no_account') return go('/signup', { [provider]: code });
    // `ref`: a referred person who cancels must still be credited to their referrer if they join after all.
    return go(flow?.mode === 'signup' ? '/signup' : '/login', { [provider]: code, ref: flow?.ref });
  };
  try {
    if (!t.on) return back('unavailable');
    if (!flow) return back('expired');
    if (req.query.error) return back(/cancel|denied/i.test(String(req.query.error)) ? 'cancelled' : 'failed');
    const code = req.query.code;
    if (typeof code !== 'string' || !code || code.length > 4096) return back('failed');

    let identity;
    try {
      identity = await t.identify(code, flow);
    } catch (e) {
      console.error(`[${provider}] could not reach ${t.label}:`, e.message);
      return back('unavailable');
    }
    if (!identity) return back('failed');
    if (flow.app) return res.redirect(303, appAddress({ code: keepAppTrip({ provider, flow, identity }) }));

    if (flow.mode === 'connect') {
      if (!sameMember(flow, req.cookies?.byn_token)) return back('session');
      if (t.tooNew?.(identity)) return back('too_new');
      return back((await connectAccount(flow.uid, provider, identity)) || 'connected');
    }

    const { user, code: problem } = await outsideSignIn(provider, flow, identity);
    if (!user) return back(problem);
    const token = jwt.sign({ id: user.id, email: user.email, name: user.name }, JWT_SECRET, { expiresIn: '24h' });
    res.cookie('byn_token', token, { httpOnly: true, secure: true, sameSite: 'lax', maxAge: 24 * 60 * 60 * 1000, path: '/' });
    if (user.onboarding_stage !== 'complete') return go('/onboarding');
    return res.redirect(303, LINKEDIN_SITE + (flow.next || '/discover'));
  } catch (e) {
    console.error(`${t.label} callback error:`, e);
    return back('failed');
  }
};
app.get('/api/auth/linkedin/callback', linkedinLimiter, finishTrip('linkedin'));
app.get('/api/auth/github/callback', linkedinLimiter, finishTrip('github'));

app.get('/api/auth/linkedin/open', linkedinLimiter, (req, res) => {
  const t = TRIPS.linkedin;
  res.set('Cache-Control', 'no-store');
  const trip = String(req.query.trip || '');
  const flow = readFlow(JWT_SECRET, trip, jwt.decode(trip)?.state, 'linkedin');
  if (!t.on || !flow?.app) return res.redirect(303, appAddress({ problem: t.on ? 'expired' : 'unavailable' }));
  res.cookie(t.cookie, trip, { ...t.cookieOpts, maxAge: FLOW_TTL_S * 1000 });
  res.redirect(303, t.url({ state: flow.state }));
});

// The app comes back with its code and its secret. `problem` is one of the codes the website shows after a trip.
app.post('/api/auth/linkedin/finish', linkedinLimiter, async (req, res) => {
  try {
    const { code, secret } = req.body || {};
    const trip = typeof code === 'string' ? appTrips.get(code) : null;
    if (trip) appTrips.delete(code); // one use, right or wrong
    const proof = crypto.createHash('sha256').update(typeof secret === 'string' ? secret : '').digest('base64url');
    if (!trip || trip.expiresAt <= Date.now() || proof !== trip.flow.app) return res.status(400).json({ problem: 'expired' });
    const { provider, flow, identity } = trip;
    if (flow.mode === 'connect') {
      if (!sameMember(flow, (req.headers.authorization || '').replace(/^Bearer\s+/i, ''))) return res.status(400).json({ problem: 'session' });
      const problem = await connectAccount(flow.uid, provider, identity);
      return problem ? res.status(400).json({ problem }) : res.json({ connected: true });
    }
    const { user, code: problem, isNew } = await outsideSignIn(provider, flow, identity);
    if (!user) return res.status(400).json({ problem });
    const token = jwt.sign({ id: user.id, email: user.email, name: user.name }, JWT_SECRET, { expiresIn: sessionLife(req, user) });
    const { data: fullUser } = await supabase.from('users').select('*').eq('id', user.id).maybeSingle();
    res.json({ token, user: clean(fullUser || user), is_new: isNew });
  } catch (e) {
    console.error('[linkedin] app sign-in error:', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Work email: a code sent to the address and typed in here ──
const WORK_CODE_TRIES = 5;
const workCodeHash = (userId, email, code) =>
  crypto.createHmac('sha256', String(JWT_SECRET)).update(`byn-work-email|${userId}|${email}|${code}`).digest('hex');
const CONNECT_PROBLEMS = {
  in_use:        [409, 'That address is already connected to another BYN account.'],
  other_account: [409, 'You already have a work email connected. Disconnect it first.'],
  account:       [403, 'This account is no longer available.'],
  unavailable:   [503, 'Service temporarily unavailable. Please try again shortly.'],
};
const sendConnectProblem = (res, code) => {
  const [status, error] = CONNECT_PROBLEMS[code] || CONNECT_PROBLEMS.unavailable;
  res.status(status).json({ error, code: code.toUpperCase() });
};

// Stores a new code for this member, within the same limits as sign-in codes (1 a minute, 3 an hour, 5 a day).
// Returns { code } to send, or { problem }.
async function issueWorkCode(userId, email) {
  const { data: row, error } = await supabase.from('work_email_codes').select('*').eq('user_id', userId).maybeSingle();
  if (error) { console.error('[work_email] code lookup failed:', error.message); return { problem: 'ERROR' }; }
  const now = Date.now(), nowIso = new Date(now).toISOString();
  if (row && now - Date.parse(row.last_sent_at) < OTP_COOLDOWN_MS) return { problem: 'COOLDOWN' };
  const newHour = !row || now - Date.parse(row.hour_window_start) >= 60 * 60 * 1000;
  const newDay  = !row || now - Date.parse(row.day_window_start) >= 24 * 60 * 60 * 1000;
  if ((!newHour && row.hour_count >= OTP_HOUR_LIMIT) || (!newDay && row.day_count >= OTP_DAY_LIMIT)) return { problem: 'LIMIT' };
  if (!emailBudgetLeft()) { console.error('[work_email] global email budget exhausted'); return { problem: 'EMAIL_DOWN' }; }

  const code = generateOtp();
  const next = {
    email, code_hash: workCodeHash(userId, email, code), expires_at: new Date(now + 10 * 60 * 1000).toISOString(), attempts: 0, last_sent_at: nowIso,
    hour_count: newHour ? 1 : row.hour_count + 1, hour_window_start: newHour ? nowIso : row.hour_window_start,
    day_count: newDay ? 1 : row.day_count + 1, day_window_start: newDay ? nowIso : row.day_window_start,
  };
  // Two requests at once: only one can insert the row, or change it from the exact state both of them read.
  const write = row
    ? supabase.from('work_email_codes').update(next).eq('user_id', userId).eq('last_sent_at', row.last_sent_at).select('user_id')
    : supabase.from('work_email_codes').insert({ user_id: userId, ...next }).select('user_id');
  const { data: claimed, error: writeErr } = await write;
  if (writeErr && writeErr.code !== '23505') { console.error('[work_email] saving a code failed:', writeErr.message); return { problem: 'ERROR' }; }
  return claimed?.length ? { code } : { problem: 'COOLDOWN' };
}

app.post('/api/work-email/start', otpIpBlockGate, otpIpLimiter, auth, async (req, res) => {
  try {
    if (!WORK_EMAIL_ON) return res.status(503).json({ error: 'Work email is not available right now', code: 'WORK_EMAIL_OFF' });
    const address = parseWorkEmail(req.body?.email);
    if (!address) return res.status(400).json({ error: 'Enter a full email address, like name@company.com', code: 'INVALID_EMAIL' });
    if (isPersonalDomain(address.domain)) return res.status(400).json({ error: 'That is a personal email service. Use your company or university address.', code: 'PERSONAL_EMAIL' });
    const { data: user, error } = await supabase.from('users').select('email, email_verified').eq('id', req.user.id).maybeSingle();
    if (error || !user) return sendConnectProblem(res, error ? 'unavailable' : 'account');
    if (user.email_verified !== true) return res.status(403).json({ error: 'Verify your email first', code: 'EMAIL_NOT_VERIFIED' });
    const { data: mine, error: mineErr } = await supabase.from('connected_accounts').select('user_id').eq('user_id', req.user.id).eq('provider', 'work_email').maybeSingle();
    if (mineErr || mine) return sendConnectProblem(res, mineErr ? 'unavailable' : 'other_account');

    // They already proved they receive mail at their own sign-in address; a second code would prove nothing new.
    if (address.email === String(user.email).toLowerCase()) {
      const problem = await connectAccount(req.user.id, 'work_email', { sub: address.key, email: address.email });
      return problem ? sendConnectProblem(res, problem) : res.json({ connected: true });
    }

    const issued = await issueWorkCode(req.user.id, address.email);
    if (issued.problem === 'COOLDOWN') return res.status(429).json({ error: 'Please wait a minute before asking for another code', code: 'COOLDOWN' });
    if (issued.problem === 'LIMIT') return res.status(429).json({ error: 'Too many codes requested. Please try again later.', code: 'TOO_MANY_ATTEMPTS' });
    if (issued.problem === 'ERROR') return sendConnectProblem(res, 'unavailable');
    // No name in this one: the address may be a stranger's, and the name is whatever the sender chose.
    const sent = issued.code ? await sendOtpEmail(address.email, issued.code, null) : { ok: false };
    if (!sent.ok) {
      if (sent.reason === 'suppressed') return res.status(422).json({ error: 'That address can\'t receive our email. Check it, or use another option.', code: 'EMAIL_UNREACHABLE' });
      return res.status(503).json({ error: 'We can\'t send email right now. Please try again later or use another option.', code: 'EMAIL_SERVICE_DOWN' });
    }
    res.json({ sent: true });
  } catch (e) {
    console.error('Work email start error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/work-email/confirm', verifyLimiter, auth, async (req, res) => {
  try {
    if (!WORK_EMAIL_ON) return res.status(503).json({ error: 'Work email is not available right now', code: 'WORK_EMAIL_OFF' });
    const code = String(req.body?.code ?? '').trim();
    if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: 'Enter the 6-digit code', code: 'INCORRECT_CODE' });
    const { data: row, error } = await supabase.from('work_email_codes').select('*').eq('user_id', req.user.id).maybeSingle();
    if (error) return sendConnectProblem(res, 'unavailable');
    if (!row?.code_hash || row.attempts >= WORK_CODE_TRIES || Date.now() > Date.parse(row.expires_at))
      return res.status(400).json({ error: 'That code has expired. Ask for a new one.', code: 'CODE_EXPIRED' });
    // The try is counted before the code is compared, and only from the state just read, so sending many guesses
    // at once gives no extra tries.
    const { data: counted, error: countErr } = await supabase.from('work_email_codes').update({ attempts: row.attempts + 1 })
      .eq('user_id', req.user.id).eq('attempts', row.attempts).eq('code_hash', row.code_hash).select('user_id');
    if (countErr) return sendConnectProblem(res, 'unavailable');
    if (!counted.length) return res.status(409).json({ error: 'Please try that again', code: 'RETRY' });
    if (!crypto.timingSafeEqual(Buffer.from(workCodeHash(req.user.id, row.email, code)), Buffer.from(row.code_hash)))
      return res.status(400).json({ error: 'Incorrect code', code: 'INCORRECT_CODE' });

    const address = parseWorkEmail(row.email);
    const problem = await connectAccount(req.user.id, 'work_email', { sub: address.key, email: address.email });
    if (problem) return sendConnectProblem(res, problem);
    // Used up. The row stays a day for its send limits; a failure here only leaves a code that expires by itself.
    const { error: usedErr } = await supabase.from('work_email_codes').update({ code_hash: null }).eq('user_id', req.user.id);
    if (usedErr) console.error('[work_email] clearing a used code failed:', usedErr.message);
    res.json({ connected: true });
  } catch (e) {
    console.error('Work email confirm error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Express 4 doesn't catch an async handler's error, and an uncaught one stops the whole server.
const answerErrors = handler => (req, res) => handler(req, res).catch(e => {
  console.error(`${req.method} ${req.path} error:`, e);
  if (!res.headersSent) res.status(500).json({ error: 'Internal server error' });
});

app.put('/api/work-email/visibility', auth, answerErrors(async (req, res) => {
  const show = req.body?.show_domain;
  if (typeof show !== 'boolean') return res.status(400).json({ error: 'show_domain must be true or false' });
  const { data, error } = await supabase.from('connected_accounts').update({ show_domain: show })
    .eq('user_id', req.user.id).eq('provider', 'work_email').select('user_id');
  if (error) return sendConnectProblem(res, 'unavailable');
  if (!data.length) return res.status(404).json({ error: 'No work email is connected' });
  res.json({ show_domain: show });
}));

// ── The member's own connections ──
app.get('/api/connected-accounts', auth, answerErrors(async (req, res) => {
  if (!ANY_CONNECT_ON) return res.json({ enabled: false });
  const [{ data: rows, error }, { data: user, error: userErr }] = await Promise.all([
    supabase.from('connected_accounts').select('provider, name, email, picture_url, show_domain').eq('user_id', req.user.id),
    supabase.from('users').select('email, email_verified, joined_with_proof').eq('id', req.user.id).maybeSingle(),
  ]);
  if (error || userErr || !user) {
    console.error('[connected] status failed:', (error || userErr)?.message);
    return sendConnectProblem(res, 'unavailable');
  }
  const accounts = {};
  for (const provider of Object.keys(CONNECT_ON)) {
    const row = rows.find(r => r.provider === provider);
    accounts[provider] = { enabled: CONNECT_ON[provider], connected: !!row, ...(row ? { name: row.name, email: row.email, picture_url: row.picture_url, show_domain: row.show_domain } : {}) };
  }
  const own = user.email_verified === true ? parseWorkEmail(user.email) : null;
  res.json({
    enabled: true, accounts,
    // They joined by connecting one, and this is the only one left.
    keep_one: JOIN_PROOF_ON && user.joined_with_proof === true && rows.length === 1,
    // Their sign-in address, when it counts as a work email: it can be connected without a code.
    own_work_email: own && !isPersonalDomain(own.domain) ? own.email : null,
  });
}));

app.delete('/api/connected-accounts/:provider', auth, answerErrors(async (req, res) => {
  const { provider } = req.params, id = req.user.id;
  if (!Object.hasOwn(CONNECT_ON, provider)) return res.status(404).json({ error: 'Not found' });
  const failed = (what, error) => { console.error(`[${provider}] ${what} failed:`, error.message); res.status(503).json({ error: 'Could not disconnect it. Please try again.' }); };
  const lastOne = () => res.status(409).json({ error: 'BYN members keep at least one connected. Connect another one first, then disconnect this one.', code: 'KEEP_ONE' });

  let mustKeepOne = false;
  if (JOIN_PROOF_ON) {
    const { data: user, error } = await supabase.from('users').select('joined_with_proof').eq('id', id).maybeSingle();
    if (error) return failed('disconnect check', error);
    mustKeepOne = user?.joined_with_proof === true;
  }
  if (mustKeepOne) {
    const { data: rows, error } = await supabase.from('connected_accounts').select('provider').eq('user_id', id);
    if (error) return failed('disconnect check', error);
    if (rows.length === 1 && rows[0].provider === provider) return lastOne();
  }
  const { data: removed, error } = await supabase.from('connected_accounts').delete().eq('user_id', id).eq('provider', provider).select('*');
  if (error) return failed('disconnect', error);
  if (mustKeepOne && removed.length) {
    // Two disconnects at the same moment can both pass the check above. Whichever finishes last puts its own back.
    const left = await hasConnection(id);
    if (left.error || !left.yes) {
      const { error: backErr } = await supabase.from('connected_accounts').insert(removed[0]);
      if (backErr) console.error(`[${provider}] could not put back the last connection of ${id}:`, backErr.message);
      return left.error ? failed('disconnect check', left.error) : lastOne();
    }
  }
  if (removed.length) await refreshTrust(id);
  res.json({ ok: true });
}));

// Account deletion (all three paths), called after deleted_at is set. Not fatal, so a database still missing
// migration 030 cannot block a deletion; a failure is logged and retried by reconcileConnectedAccounts().
async function deleteConnectedAccounts(id) {
  return runCleanupNonFatal(id, async () => {
    const { error } = await supabase.from('connected_accounts').delete().eq('user_id', id);
    if (error) console.error(`[account deletion] connected_accounts cleanup FAILED for ${id} (will be retried):`, error.message);
    // A pending work email code. If this fails, the row goes within a day anyway (reconcileConnectedAccounts).
    const { error: codeErr } = await supabase.from('work_email_codes').delete().eq('user_id', id);
    if (codeErr) console.error(`[account deletion] work_email_codes cleanup FAILED for ${id}:`, codeErr.message);
    return !error;
  });
}

// Removes connections still held by deleted accounts (cleanup that failed at the time) and work email codes older
// than a day, when their send limits no longer matter.
async function reconcileConnectedAccounts() {
  const { error: oldErr } = await supabase.from('work_email_codes').delete().lt('last_sent_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());
  if (oldErr) console.error('[work_email] removing old codes failed:', oldErr.message);
  const rows = await readAllRows('connected_accounts', 'user_id', 'user_id');
  if (!rows.length) return;
  const deletedIds = (await selectUsersByIds([...new Set(rows.map(r => r.user_id))], 'id, deleted_at')).filter(u => u.deleted_at).map(u => u.id);
  if (!deletedIds.length) return;
  const { cleaned, failed } = await cleanEachIsolated(deletedIds, deleteConnectedAccounts);
  console.log(`[linkedin] connections owed by deleted accounts: ${deletedIds.length}, cleaned: ${cleaned}, still failing: ${failed}`);
}

// ── SET PASSWORD (magic-link signup completion) ──
// Magic link is scoped to signup only, per explicit product direction —
// after the first successful verify, the account still holds the random,
// never-disclosed placeholder hash from /api/auth/magic-link/request, not
// one the user chose. The frontend redirects here (before onboarding
// continues) whenever the authenticated user's password_set is false;
// after this call succeeds, every future login uses the real password
// (OTP remains available as a fallback on that login, unchanged).
// Deliberately scoped to the password_set:false case only — this app has
// no general "change my password while logged in" feature, and this
// endpoint isn't meant to quietly become one.
// Deliberately does NOT set password_changed_at: that field invalidates
// any JWT issued before it (see the auth() middleware) — appropriate for a
// real password change, but here it would immediately invalidate the
// session this same request is using, breaking the very next call in the
// intended "set password, then continue into onboarding" flow.
app.post('/api/auth/set-password', auth, async (req, res) => {
  try {
    // req.userData may be the narrow, TTL-cached auth slice (id/banned/
    // premium/password_changed_at/deleted_at/role only — see authCacheSet)
    // on a cache hit; it never carries password_set. Reading it directly
    // made this guard evaluate `undefined` on every warm request (the SPA
    // warms the cache with GET /api/me on each page load), silently
    // skipping "Password already set" and letting a session overwrite an
    // existing password without knowing the old one. Same fix as the
    // onboarding handlers: reject the cached shape and fetch the real row.
    let user = req.userData;
    if (user._cached) {
      const { data: fresh } = await supabase.from('users').select('*').eq('id', req.user.id).maybeSingle();
      if (!fresh) return res.status(404).json({ error: 'Not found' });
      user = fresh;
    }
    if (user.password_set) {
      return res.status(400).json({ error: 'Password already set' });
    }
    const { password } = req.body;
    if (!password || password.length < 8) return res.status(400).json({ error: 'Password min 8 chars' });
    const hash = await bcrypt.hash(password.slice(0, 72), 12);
    const { error } = await supabase.from('users')
      .update({ password: hash, password_set: true }).eq('id', req.user.id);
    if (error) throw new Error(error.message);
    res.json({ ok: true });
  } catch(e) {
    console.error('Set password error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── PASSWORDLESS OTP FALLBACK ("Didn't receive the email? Use a code instead.") ──
// Deliberately separate from the existing, unchanged /api/auth/send-otp and
// /api/auth/verify-otp, which require an already-authenticated session (a
// user who signed up/logged in with a password and just needs to confirm
// their email). These two routes serve a genuinely different trust model —
// no session exists yet — so reusing those directly isn't just risky, it's
// architecturally wrong: send-otp intentionally never checks email_verified
// specifically because it assumes a session already vouches for who's
// asking. Reuses the SAME issueAndSendOtp()/otp_code storage though — once
// inbox access is proven, the outcome (email_verified, a fresh session)
// should be identical regardless of which channel (link or code) proved it,
// and the SAME per-account/global budget should be spent either way.
app.post('/api/auth/passwordless/otp/request', otpIpBlockGate, otpIpLimiter, async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'Email required' });
    const normalizedEmail = String(email).trim().toLowerCase();

    const { data: user } = await supabase.from('users')
      .select('id, email, name, email_suppressed, otp_last_sent_at, otp_hour_count, otp_hour_window_start, otp_day_count, otp_day_window_start')
      .eq('email', normalizedEmail).maybeSingle();

    if (user) {
      issueAndSendOtp(user).catch(e => console.error('[passwordless-otp] issueAndSendOtp failed:', e.message));
    }
    // Same non-enumerating generic response regardless of whether the
    // account exists.
    res.json({ ok: true, message: 'If that email is valid, a code is on its way' });
  } catch(e) {
    console.error('Passwordless OTP request error:', e);
    res.json({ ok: true, message: 'If that email is valid, a code is on its way' });
  }
});

app.post('/api/auth/passwordless/otp/verify', verifyLimiter, async (req, res) => {
  try {
    const { email, code } = req.body;
    if (!email || !code) return res.status(400).json({ error: 'Email and code required' });
    const normalizedEmail = String(email).trim().toLowerCase();

    const { data: user } = await supabase.from('users')
      .select('id, email, name, role, otp_code, otp_expires_at, onboarding_stage, magic_link_used_at, magic_link_token_hash, email_verified, referred_by')
      .eq('email', normalizedEmail).maybeSingle();
    // One answer for "no such account", "wrong code", "expired" and "out of
    // tries" — an unauthenticated endpoint that distinguished them would let
    // an attacker enumerate registered emails by trying a bogus code against
    // each one and reading the response.
    const checked = user ? await checkOtp(user.id, user.otp_code, user.otp_expires_at, code) : 'spent';
    if (checked === 'error') return res.status(503).json({ error: 'Service temporarily unavailable. Please try again shortly.', code: 'SERVICE_UNAVAILABLE' });
    if (checked !== 'ok') return res.status(400).json({ error: 'That code is wrong or has expired. Check it, or request a new one', code: 'INVALID' });

    const justVerified = !user.email_verified; // real false->true transition, not a re-verify
    const updates = { email_verified: true, otp_code: null, otp_expires_at: null };
    // Invalidate any outstanding magic link too, for the same reason as the
    // reverse case in /api/auth/magic-link/verify.
    if (user.magic_link_token_hash && !user.magic_link_used_at) {
      updates.magic_link_used_at = new Date().toISOString();
    }
    await supabase.from('users').update(updates).eq('id', user.id);
    // Referral reward check — only on the real verification transition
    // (locked spec: verified referrals only).
    if (justVerified && user.referred_by) {
      maybeGrantReferralReward(user.referred_by).catch(e => console.error('[ReferralReward] passwordless-otp hook failed:', e.message));
    }

    const jwtToken = jwt.sign({ id: user.id, email: user.email, name: user.name }, JWT_SECRET, { expiresIn: sessionLife(req, user) });
    res.cookie('byn_token', jwtToken, { httpOnly: true, secure: true, sameSite: 'lax', maxAge: 24 * 60 * 60 * 1000, path: '/' });

    const { data: fullUser } = await supabase.from('users').select('*').eq('id', user.id).maybeSingle();
    res.json({ token: jwtToken, user: clean(fullUser || user), email_verified: true });
  } catch(e) {
    console.error('Passwordless OTP verify error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── RETIRED: password-based registration ──
// Canonical registration flow (locked spec): Basic Details (name + email)
// -> Magic Link Verification -> Onboarding -> Active. This was the second
// of two parallel account-creation paths (the other being
// /api/auth/magic-link/request, above) — having both is exactly how BYN
// ended up with accounts stuck mid-registration in inconsistent states.
// Kept as a real route (not deleted outright) so a stale/bookmarked
// client gets a clear, deliberate signal instead of a bare 404.
// Existing accounts created through this endpoint historically, and
// every other password-authentication concern (/api/login,
// /api/auth/verify-otp, /api/auth/send-otp, /api/auth/set-password,
// /api/auth/forgot-password, /api/auth/reset-password), are UNCHANGED —
// this only retires the creation of new accounts via password.
app.post('/api/signup', (req, res) => {
  res.status(410).json({
    error: 'Password signup has been retired. Use /api/auth/magic-link/request (name + email) instead.',
    code: 'SIGNUP_RETIRED',
  });
});

// ── LOGIN ──
app.post('/api/login', authLimiter, async (req, res) => {
  const tag = `[login][${Date.now()}]`;
  try {
    // Step 1: parse body
    if (!req.body || typeof req.body !== 'object') {
      console.error(`${tag} step1 FAIL — req.body is ${typeof req.body}`);
      return res.status(400).json({ error: 'Invalid request body' });
    }
    let { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Missing credentials' });
    email = String(email).trim().toLowerCase();
    console.log(`${tag} step1 OK — email=${maskEmail(email)}`);

    // Step 2: fetch user from Supabase
    const { data: user, error: fetchErr } = await supabase.from('users')
      .select('*').eq('email', email).maybeSingle();
    if (fetchErr) {
      // A lookup failure is NOT "no such user": answering 401 here told
      // every user their password was wrong during a database outage.
      // The 503 doesn't depend on the email, so it's no enumeration signal.
      console.error(`${tag} step2 Supabase error — ${fetchErr.message}`);
      return res.status(503).json({ error: 'Service temporarily unavailable. Please try again shortly.', code: 'SERVICE_UNAVAILABLE' });
    }
    console.log(`${tag} step2 — user found=${!!user}, hasPassword=${!!user?.password}`);

    // Timing-safe rejection — always run bcrypt so response time doesn't
    // reveal whether the email exists in the database.
    if (!user || user.deleted_at) {
      await bcrypt.compare(password, DUMMY_BCRYPT_HASH);
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    // Step 3: guard — user.password must be a non-empty bcrypt hash
    if (!user.password || typeof user.password !== 'string' || !user.password.startsWith('$2')) {
      console.error(`${tag} step3 FAIL — user ${user.id} has invalid password hash: ${String(user.password).slice(0, 10)}...`);
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    if (user.banned && user.role !== 'admin') return res.status(403).json({ error: 'Account restricted' });

    // Per-account lockout check (defense against distributed password spraying)
    if (user.lockout_until && new Date(user.lockout_until) > new Date()) {
      return res.status(429).json({
        error: 'Account temporarily locked after too many failed attempts. Try again later.',
        lockout_until: new Date(user.lockout_until).toISOString(),
      });
    }

    // Step 4: password comparison
    const passwordOk = await bcrypt.compare(password, user.password);
    console.log(`${tag} step4 — passwordOk=${passwordOk}`);

    if (!passwordOk) {
      const attempts = (user.failed_login_attempts || 0) + 1;
      const update = { failed_login_attempts: attempts };
      if (attempts >= LOGIN_LOCKOUT_THRESHOLD) {
        update.lockout_until = new Date(Date.now() + LOGIN_LOCKOUT_DURATION_MS).toISOString();
        update.failed_login_attempts = 0;
      }
      const { error: updateErr } = await supabase.from('users').update(update).eq('id', user.id);
      if (updateErr) console.warn(`${tag} lockout update error — ${updateErr.message}`);
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    // Step 5: successful auth — reset lockout state + refresh scores
    const updates = { failed_login_attempts: 0, lockout_until: null };

    // Auto-grant admin if in ADMIN_EMAILS list (survives DB resets)
    if (ADMIN_EMAILS.includes(user.email.toLowerCase()) && user.role !== 'admin') {
      updates.role = 'admin';
      user.role = 'admin';
    }

    const ps = calcProfileScore(user);
    updates.profile_score       = ps;
    updates.is_profile_complete = isProfileComplete(user);
    updates.trust_score         = await trustFor(user);

    const { error: updateSuccessErr } = await supabase.from('users').update(updates).eq('id', user.id);
    if (updateSuccessErr) console.warn(`${tag} step5 update error — ${updateSuccessErr.message}`);
    Object.assign(user, updates);

    // Step 6: sign JWT and respond
    const token = jwt.sign({ id: user.id, email: user.email, name: user.name }, JWT_SECRET, { expiresIn: sessionLife(req, user) });
    console.log(`${tag} step6 OK — login successful for ${maskEmail(email)}`);
    res.cookie('byn_token', token, { httpOnly: true, secure: true, sameSite: 'lax', maxAge: 24 * 60 * 60 * 1000, path: '/' });
    // NOTE: OTP is NOT auto-sent on login. The client calls /api/auth/send-otp
    // explicitly when it detects email_verified === false, so the user sees a
    // proper "Sending code…" state rather than a silent background fire-and-forget.
    res.json({ token, user: clean(user), email_verified: !!user.email_verified });
  } catch(e) {
    console.error('Login error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── SEND / RESEND OTP ──
// otpSendLimiter (5/15min, in-memory, resets on restart) stays as a coarse
// first-line guard; otpIpBlockGate+otpIpLimiter add a combined per-IP cap
// (shared with /api/signup) so one attacker can't bypass the per-account
// limits below by rotating accounts. The precise, spec-matching
// 60s/3-per-hour/5-per-day enforcement is in issueAndSendOtp() (DB-backed,
// so it's authoritative and survives restarts/multiple instances) — which
// also enforces the global cross-account budget (emailBudgetLeft()).
app.post('/api/auth/send-otp', otpIpBlockGate, otpIpLimiter, otpSendLimiter, auth, async (req, res) => {
  try {
    const { data: user, error: userErr } = await supabase.from('users')
      .select('id, email, name, email_verified, otp_last_sent_at, otp_hour_count, otp_hour_window_start, otp_day_count, otp_day_window_start, email_suppressed')
      .eq('id', req.user.id).maybeSingle();
    if (userErr) {
      // Most likely migrations/015_otp_rate_limiting.sql hasn't been applied
      // yet — the new columns above don't exist, so PostgREST rejects the
      // select outright. Surface the correct state instead of a misleading
      // 404 (the account does exist; email sending is what's unavailable).
      console.error('[OTP] send-otp user lookup failed — has migration 015 run?', userErr.message);
      return res.status(503).json({ error: 'Email service temporarily unavailable', code: 'EMAIL_SERVICE_DOWN' });
    }
    if (!user) return res.status(404).json({ error: 'User not found' });
    // NOTE: do NOT short-circuit for email_verified === true.
    // OTP is also used as per-device trust verification — the mobile apps
    // (NetworkApp/NetworkMobile) intentionally re-trigger this flow on a new
    // device even though email_verified is already true server-side (see
    // NetworkApp/src/context/AuthContext.js). Skipping the send here would
    // silently break that. verify-otp still validates a real code either
    // way, so this can't be used to bypass verification — and every call,
    // verified or not, is now bounded by issueAndSendOtp's cooldown/hour/day
    // caps regardless, so this can no longer be used to run up the Resend
    // quota the way an unbounded resend could. See
    // docs/email-verification-audit-2026-08-15.md for the full reasoning.

    const result = await issueAndSendOtp(user);
    if (!result.ok) {
      switch (result.code) {
        case 'COOLDOWN':
          return res.status(429).json({ error: 'Please wait before requesting another code', code: 'COOLDOWN' });
        case 'HOURLY_LIMIT':
        case 'DAILY_LIMIT':
          return res.status(429).json({ error: 'Too many attempts. Please try again later', code: 'TOO_MANY_ATTEMPTS' });
        case 'EMAIL_SUPPRESSED':
          return res.status(422).json({ error: 'This email could not receive mail', code: 'EMAIL_UNREACHABLE' });
        case 'GLOBAL_BUDGET_EXHAUSTED':
          // Already logged with full budget numbers inside issueAndSendOtp() —
          // not a per-user delivery problem, so don't log it as one here.
          return res.status(503).json({ error: 'Email service temporarily unavailable', code: 'EMAIL_SERVICE_DOWN' });
        default:
          console.error(`[OTP] Delivery failed for ${maskEmail(user.email)} — check RESEND_API_KEY and RESEND_FROM env vars`);
          return res.status(503).json({ error: 'Email service temporarily unavailable', code: 'EMAIL_SERVICE_DOWN' });
      }
    }
    res.json({ ok: true, message: 'Email sent' });
  } catch(e) {
    console.error('Send OTP error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── VERIFY OTP ──
app.post('/api/auth/verify-otp', verifyLimiter, auth, async (req, res) => {
  try {
    const { code } = req.body;
    if (!code) return res.status(400).json({ error: 'Code required' });

    const { data: user } = await supabase.from('users')
      .select('otp_code, otp_expires_at, email_verified, referred_by').eq('id', req.user.id).maybeSingle();
    if (!user) return res.status(404).json({ error: 'User not found' });
    // NOTE: do NOT short-circuit for email_verified === true.
    // Always validate the actual OTP code — even for already-verified accounts.
    // Bypassing here lets any 6-digit number pass on web, since send-otp also skipped sending
    // a real code when email_verified was true. Both gates must be enforced together.
    const checked = await checkOtp(req.user.id, user.otp_code, user.otp_expires_at, code);
    if (checked === 'error') return res.status(503).json({ error: 'Service temporarily unavailable. Please try again shortly.', code: 'SERVICE_UNAVAILABLE' });
    if (checked === 'spent') return res.status(400).json({ error: 'That code no longer works. Request a new one' });
    if (checked !== 'ok') return res.status(400).json({ error: 'Incorrect code' });

    const justVerified = !user.email_verified; // real false->true transition, not a re-verify
    // Mark email_verified = true (idempotent — safe to re-apply even if already true)
    await supabase.from('users')
      .update({ email_verified: true, otp_code: null, otp_expires_at: null }).eq('id', req.user.id);
    // Referral reward check — only on the real verification transition
    // (locked spec: verified referrals only).
    if (justVerified && user.referred_by) {
      maybeGrantReferralReward(user.referred_by).catch(e => console.error('[ReferralReward] verify-otp hook failed:', e.message));
    }

    res.json({ ok: true });
  } catch(e) {
    console.error('Verify OTP error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── FORGOT PASSWORD ──
// Always returns 200 so callers cannot enumerate whether an email exists.
// Rate-limited per IP (3/hr) to prevent email flooding.
app.post('/api/auth/forgot-password', forgotPasswordLimiter, async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.json({ ok: true }); // no enumeration

    const normalized = String(email).trim().toLowerCase();
    const { data: user } = await supabase.from('users')
      .select('id, email, name, email_suppressed, otp_last_sent_at, otp_hour_count, otp_hour_window_start, otp_day_count, otp_day_window_start')
      .eq('email', normalized).maybeSingle();

    // BUG FIX: this used to write reset_token_hash/reset_token_expires_at —
    // columns that do not exist on the live users table (confirmed directly
    // against Supabase: 72 real columns, none of those). Every call silently
    // failed inside the catch block below, which always returns {ok:true}
    // regardless — so forgot-password looked like it worked from the
    // outside while never sending a code. Nobody could reset a forgotten
    // password.
    //
    // Fix reuses the SAME OTP infrastructure (issueAndSendOtp/otp_code/
    // otp_expires_at) already used by signup verification and the
    // passwordless-login OTP fallback (/api/auth/passwordless/otp/request,
    // below) rather than resurrecting the dead reset_token_* design or
    // inventing a third one. Same reasoning as that endpoint's own comment:
    // different trust model (no session yet), same "prove inbox access"
    // primitive, same per-account/global send budget rather than a second,
    // divergent issuance system.
    // Read before this send, so the answer is the same whether or not the address has an account. The send is
    // still tried: a working one is what clears the "down" state.
    const emailDown = !ResendClient || Boolean(emailProviderDownSince);
    if (user) {
      issueAndSendOtp(user).catch(e => console.error('[forgot-password] issueAndSendOtp failed:', e.message));
    }
    if (emailDown) return res.status(503).json({ error: 'Email service temporarily unavailable. Please try again shortly.', code: 'EMAIL_SERVICE_DOWN' });

    res.json({ ok: true });
  } catch(e) {
    console.error('Forgot password error:', e);
    res.json({ ok: true }); // never leak errors that reveal whether email exists
  }
});

// ── RESET PASSWORD ──
// Verifies the same otp_code/otp_expires_at issued by forgot-password above
// (via issueAndSendOtp). Unauthenticated by design, so this cannot reuse
// /api/auth/verify-otp (requires an existing session) — instead mirrors
// /api/auth/passwordless/otp/verify's shape: email+code, same-shaped error
// for "no account" / "no pending code" / "wrong code" (anti-enumeration),
// checkOtp() for the comparison and the five tries per code. The per-IP
// resetPasswordLimiter (10/15min) comes on top, as verifyLimiter does for the
// others.
app.post('/api/auth/reset-password', resetPasswordLimiter, async (req, res) => {
  try {
    const { email, code, newPassword } = req.body;
    const INVALID = 'Invalid or expired reset code';

    if (!email || !code || !newPassword)
      return res.status(400).json({ error: 'email, code, and newPassword are required' });
    if (String(newPassword).length < 8)
      return res.status(400).json({ error: 'Password must be at least 8 characters' });

    const normalized = String(email).trim().toLowerCase();
    const { data: user } = await supabase.from('users')
      .select('id, otp_code, otp_expires_at').eq('email', normalized).maybeSingle();

    // Same shape of error for "no such account", "no pending code", and
    // "wrong code" — an unauthenticated endpoint that distinguished these
    // would let an attacker enumerate registered emails.
    const checked = user ? await checkOtp(user.id, user.otp_code, user.otp_expires_at, code) : 'spent';
    if (checked === 'error') return res.status(503).json({ error: 'Service temporarily unavailable. Please try again shortly.' });
    if (checked !== 'ok') return res.status(400).json({ error: INVALID });

    const hashed = await bcrypt.hash(String(newPassword), 12);
    await supabase.from('users').update({
      password:              hashed,
      otp_code:              null,
      otp_expires_at:        null,
      password_changed_at:   new Date().toISOString(),
      // Clear lockout — a successful password reset proves identity
      failed_login_attempts: 0,
      lockout_until:         null,
    }).eq('id', user.id);
    authCacheInvalidate(user.id); // password_changed_at just changed

    res.json({ ok: true });
  } catch(e) {
    console.error('Reset password error:', e);
    res.status(500).json({ error: 'Reset failed. Please try again' });
  }
});

// ── GET ME ──
app.get('/api/me', auth, async (req, res) => {
  try {
    const { data: user } = await supabase.from('users')
      .select('*').eq('id', req.user.id).maybeSingle();
    if (!user) return res.status(404).json({ error: 'Not found' });

    const ps = calcProfileScore(user);
    const isComplete = isProfileComplete(user);
    const [proof, { data: worksData }] = await Promise.all([
      trustProof(user.id),
      supabase.from('works').select('*').eq('user_id', user.id).order('created_at', { ascending: false }),
    ]);
    const trust = proof ? calcTrust(user, proof) : user.trust_score;
    if (user.profile_score !== ps || user.is_profile_complete !== isComplete || user.trust_score !== trust) {
      await supabase.from('users').update({ profile_score: ps, is_profile_complete: isComplete, trust_score: trust }).eq('id', user.id);
    }
    user.profile_score       = ps;
    user.is_profile_complete = isComplete;
    user.trust_score         = trust;

    const u = clean(user);
    if (proof) u.trust_steps = trustSteps(user, proof, CONNECTABLE); // left out rather than wrong when the lookup failed
    u.works = worksData || [];

    // Silent token refresh — issue a fresh 24h token on every /api/me call
    // so active users never get logged out mid-session after the TTL was shortened from 30d
    const freshToken = jwt.sign(
      { id: user.id, email: user.email, name: user.name },
      JWT_SECRET,
      { expiresIn: sessionLife(req, user) }
    );
    res.cookie('byn_token', freshToken, { httpOnly: true, secure: true, sameSite: 'lax', maxAge: 24 * 60 * 60 * 1000, path: '/' });
    // The phone app has no use for the cookie, so it gets the token itself. Only a caller that already sent a token:
    // a script on the website must not be able to read the one in its httpOnly cookie this way.
    if (isPhoneApp(req) && /^Bearer\s+\S/i.test(req.headers.authorization || '')) res.setHeader('X-Session-Token', freshToken);
    res.json(u);
  } catch(e) {
    console.error('Get me error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── LOGOUT ──
app.post('/api/logout', (_req, res) => {
  res.clearCookie('byn_token', { httpOnly: true, secure: true, sameSite: 'lax', path: '/' });
  res.json({ ok: true });
});

// ── DELETE MY ACCOUNT (GDPR Art. 17 right to erasure) ──
app.delete('/api/me', auth, async (req, res) => {
  try {
    const id = req.user.id;

    // 1. Fetch user's existing photos first to clean up external storage assets
    const { data: userRecord } = await supabase.from('users').select('photos').eq('id', id).maybeSingle();
    const photosToDelete = userRecord?.photos || [];

    // 2. Clean up Cloudinary assets (idempotent, safe across multiple URLs)
    if (Array.isArray(photosToDelete) && photosToDelete.length > 0) {
      await Promise.allSettled(photosToDelete.map(photoUrl => deleteCloudinaryPhoto(photoUrl)));
    }

    // 3. Only the deleting user's own messages are removed -- connections and
    // the other party's messages are left intact (see anonymizeUser below).
    // A7: reports (ordinary and DSA/illegal-content alike) are durable evidence, per the locked
    // retention spec - they reference this account's id, not its now-scrubbed PII, and must survive
    // anonymization on EITHER side (reporter or target). Deliberately NOT deleted here (was, until
    // this fix - contradicted the already-locked "kept as durable evidence" spec). blocks/swipes/
    // priority_msgs deletion below is unrelated and unchanged.
    await deleteMessages('sender_id', id);
    await supabase.from('swipes').delete().or(`from_user.eq.${id},to_user.eq.${id}`);
    await supabase.from('priority_msgs').delete().or(`from_user.eq.${id},to_user.eq.${id}`);
    await supabase.from('blocks').delete().or(`from_user.eq.${id},to_user.eq.${id}`);
    await supabase.from('works').delete().eq('user_id', id);
    await supabase.from('user_education').delete().eq('user_id', id);
    await supabase.from('user_work').delete().eq('user_id', id);
    await supabase.from('user_intents').delete().eq('user_id', id);
    await supabase.from('user_acquisition').delete().eq('user_id', id);
    await supabase.from('push_subscriptions').delete().eq('user_id', id);
    // Payment records are deliberately NOT deleted here (nor in the two other deletion paths): the
    // published Privacy Policy keeps them up to 7 years and they hold only ids, plan, currency and
    // amount, referencing the scrubbed users shell. This used to hard-delete them, contradicting that
    // promise. The retention lifecycle is: created -> retained -> survives anonymization -> retained
    // for the published period -> eligible for controlled expiry afterwards. The expiry job is a
    // defined follow-up (docs/payments-refund-chargeback-retention-spec-2026-10-08.md), not built yet;
    // migrations/026 makes the payments->users FK ON DELETE RESTRICT so nothing can erase them by accident.
    if (!(await clearWhyNowData(id)) || !(await eraseCirclePosts(id))) return res.status(500).json({ error: 'Failed to delete account' });
    const { error: selfDelErr } = await supabase.from('users').update(anonymizeUser(id)).eq('id', id);
    if (selfDelErr) { console.error('Self-delete error:', selfDelErr); return res.status(500).json({ error: 'Failed to delete account' }); }
    authCacheInvalidate(id); // deleted_at just changed
    await deleteContactSharingData(id); // AFTER deleted_at is set - see the race note on the helper
    await deleteConnectedAccounts(id);
    await auditLog(id, 'self_delete', id);
    res.clearCookie('byn_token', { httpOnly: true, secure: true, sameSite: 'lax', path: '/' });
    res.json({ ok: true });
  } catch(e) {
    console.error('Self-delete error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── EXPORT MY DATA (GDPR Art. 20 data portability) ──
app.get('/api/me/export', auth, async (req, res) => {
  try {
    const id = req.user.id;
    const { data: user } = await supabase.from('users').select('*').eq('id', id).maybeSingle();
    if (!user) return res.status(404).json({ error: 'Not found' });

    const { data: conns } = await supabase.from('connections').select('*').or(`user1.eq.${id},user2.eq.${id}`);
    const exportConnIds = (conns || []).map(c => c.id);

    const [
      { data: sentMsgs },
      { data: receivedMsgs },
      { data: intents },
      { data: acquisition },
      { data: works },
      { data: insightReports },
      { data: contactSettings },
      { data: contactRequests },
      { data: connectedAccounts },
    ] = await Promise.all([
      supabase.from('messages').select('*').eq('sender_id', id).order('created_at'),
      exportConnIds.length > 0
        ? supabase.from('messages').select('*').neq('sender_id', id).in('connection_id', exportConnIds).order('created_at')
        : Promise.resolve({ data: [] }),
      supabase.from('user_intents').select('intent,created_at').eq('user_id', id),
      supabase.from('user_acquisition').select('source,referral,created_at').eq('user_id', id).maybeSingle(),
      supabase.from('works').select('title,description,url,created_at').eq('user_id', id),
      // Reports this user made. Reports about them are not included: they would reveal who reported them.
      supabase.from('insight_reports').select('line_kind,reason,company_domain,created_at').eq('reporter_id', id),
      supabase.from('contact_sharing_settings').select('mode,auto_share_phone,auto_share_email,phone,phone_verified_at,contact_email,updated_at').eq('user_id', id).maybeSingle(),
      // The requests this user made or received - which fields, and what was granted. No values: the
      // other side's contact details are theirs, not part of this user's export.
      supabase.from('contact_requests').select('id,connection_id,requester_id,recipient_id,want_phone,want_email,granted_phone,granted_email,status,created_at,responded_at').or(`requester_id.eq.${id},recipient_id.eq.${id}`),
      supabase.from('connected_accounts').select('provider,provider_user_id,name,email,picture_url,show_domain,connected_at').eq('user_id', id),
    ]);

    // Opens in a browser where they are signed in, for as long as the chat exists.
    const exportMessage = m => (m.image ? { ...m, image: `${process.env.BASE_URL || 'https://buildyournetwork.online'}${mapMessage(m).image}` } : m);
    const payload = {
      exported_at: new Date().toISOString(),
      profile: {
        id: user.id,
        name: user.name,
        email: user.email,
        birth_date: user.birth_date,
        gender: user.gender,
        bio: user.bio,
        headline: user.headline,
        location: user.location,
        profession: user.profession,
        industry: user.industry,
        skills: user.skills,
        interests: user.interests,
        intent: user.intent,
        working_on: user.working_on,
        currently_exploring: user.currently_exploring,
        linkedin: user.linkedin,
        instagram: user.instagram,
        website: user.website,
        right_now: user.right_now,
        can_help: user.can_help,
        company_name: user.company_name,
        company_public: user.company_public,
        company_website: user.company_website,
        careers_url: user.careers_url,
        company_update: user.company_update,
        premium: isPremiumActive(user), // report actual current entitlement, not the raw stored flag
        created_at: user.created_at,
        consent_given_at: user.consent_given_at,
        consent_version: user.consent_version,
        do_not_sell: user.do_not_sell,
      },
      intents: intents || [],
      acquisition: acquisition || null,
      connections: (conns || []).map(c => ({ id: c.id, created_at: c.created_at, status: c.status })),
      messages_sent: (sentMsgs || []).map(exportMessage),
      messages_received: (receivedMsgs || []).map(exportMessage),
      works: works || [],
      insight_reports: insightReports || [],
      contact_sharing: contactSettings || null,
      contact_requests: contactRequests || [],
      connected_accounts: connectedAccounts || [],
    };

    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', 'attachment; filename="byn-data-export.json"');
    res.json(payload);
  } catch(e) {
    console.error('Export error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── PRIVACY SETTINGS (Do Not Sell / CCPA) ──
app.post('/api/me/privacy', auth, async (req, res) => {
  try {
    const { do_not_sell } = req.body;
    if (typeof do_not_sell !== 'boolean') return res.status(400).json({ error: 'do_not_sell must be boolean' });
    await supabase.from('users').update({ do_not_sell }).eq('id', req.user.id);
    res.json({ ok: true, do_not_sell });
  } catch(e) {
    console.error('Privacy settings error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── CONTACT SHARING (migrations/028_contact_sharing.sql) ──
// A match can ask for someone's phone / contact email inside their conversation. The recipient's
// setting decides what happens: 'ask' (the default) - nothing is disclosed until they approve, field by
// field; 'auto' (explicit opt-in) - the fields they enabled are shared at once, any other requested
// field waits for approval as in 'ask'.
//
// Disclosure rules, enforced here and only here:
//   * values live ONLY in contact_sharing_settings, never on users, so no users-row response can carry them;
//   * the one route that returns a value is GET /api/contact-requests/:connId, to the REQUESTER, for a
//     field granted on a request in that conversation, while the conversation is live (exists, not
//     expired, no block either way, both accounts live) - and the value is read from the sharer's current
//     settings, so removing it (or deleting the account) withdraws it everywhere;
//   * the login email is never disclosed: only a contact_email the user saved themselves.
const CONTACT_FIELDS = ['phone', 'email'];
const CONTACT_DECLINE_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000; // a declined field can't be re-requested in the same conversation for 7 days
const CONTACT_SETTINGS_DEFAULTS = { mode: 'ask', auto_share_phone: false, auto_share_email: false, phone: null, phone_verified_at: null, contact_email: null };
// PostgreSQL's default names for migration 028's contact_requests foreign keys (<table>_<column>_fkey).
const CONTACT_REQUEST_FKS = ['contact_requests_connection_id_fkey', 'contact_requests_requester_id_fkey', 'contact_requests_recipient_id_fkey'];
// '?', '&', '#', '%', ',' and ';' are excluded: the requester's client renders this value as a mailto: link,
// where they would add header fields (subject / body / cc) or extra recipients chosen by the sharer.
const CONTACT_EMAIL_REGEX = /^[^\s@<>"'?&#%,;]+@[^\s@<>"'?&#%,;]+\.[^\s@<>"'?&#%,;]+$/;

// '' / null clears; otherwise digits with an optional leading +, spaces / dashes / dots / brackets
// allowed and stripped, 7-15 digits (E.164 length). Returns undefined for an invalid value.
function normalizeContactPhone(v) {
  if (v === null || v === '') return null;
  if (typeof v !== 'string' || v.length > 32) return undefined;
  const s = v.trim();
  if (s === '') return null;
  if (!/^\+?[\d\s\-().]+$/.test(s)) return undefined;
  const digits = s.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return undefined;
  return (s.startsWith('+') ? '+' : '') + digits;
}
function normalizeContactEmail(v) {
  if (v === null || v === '') return null;
  if (typeof v !== 'string') return undefined;
  const s = v.trim().toLowerCase();
  if (s === '') return null;
  if (s.length > 254 || !CONTACT_EMAIL_REGEX.test(s)) return undefined;
  return s;
}

async function getContactSettings(userId) {
  const { data, error } = await supabase.from('contact_sharing_settings')
    .select('*').eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return data ? { ...CONTACT_SETTINGS_DEFAULTS, ...data } : { ...CONTACT_SETTINGS_DEFAULTS, user_id: userId };
}
function contactValue(settings, field) {
  return field === 'phone' ? settings.phone || null : settings.contact_email || null;
}

// The conversation gate shared by every contact-sharing route. Same rule as sending a message (caller is a
// member, connection not expired), plus no block either way and the other account live. Returns
// { conn, otherId } or { status, error } for the caller to send.
async function contactConversationGate(connId, userId) {
  const { data: conn, error } = await supabase.from('connections').select('*').eq('id', connId).maybeSingle();
  if (error) throw error;
  if (!conn || (conn.user1 !== userId && conn.user2 !== userId)) return { status: 403, error: 'Access denied' };
  if (!conn.active && new Date(conn.expires_at) < new Date()) return { status: 400, error: 'Connection expired' };
  const otherId = conn.user1 === userId ? conn.user2 : conn.user1;
  if (await isBlockedEitherWay(userId, otherId)) return { status: 404, error: 'User not found' };
  const { data: other, error: otherErr } = await supabase.from('users')
    .select('id, name, banned, deleted_at').eq('id', otherId).maybeSingle();
  if (otherErr) throw otherErr;
  if (!isLiveTarget(other)) return { status: 404, error: 'User not found' };
  return { conn, otherId, other };
}

// What the caller may see of one request. Values only for the requester, only for granted fields,
// only from the sharer's settings passed in (the caller has already passed the conversation gate).
function contactRequestView(r, viewerId, sharerSettings) {
  const outgoing = r.requester_id === viewerId;
  const view = {
    id: r.id, connection_id: r.connection_id, direction: outgoing ? 'outgoing' : 'incoming',
    want_phone: !!r.want_phone, want_email: !!r.want_email,
    granted_phone: !!r.granted_phone, granted_email: !!r.granted_email,
    status: r.status, created_at: r.created_at, responded_at: r.responded_at || null,
  };
  if (outgoing && sharerSettings) {
    const shared = {};
    if (r.granted_phone) shared.phone = contactValue(sharerSettings, 'phone');
    if (r.granted_email) shared.email = contactValue(sharerSettings, 'email');
    view.shared = shared; // a granted field whose value was since removed comes back as null
  }
  return view;
}

// Contact-sharing notifications. Web push (sendWebPush) opens the conversation, where the request / contact
// cards live. The mobile app (NetworkApp, Expo push via sendPush) has no contact-sharing UI yet, and a
// ChatDetail push there would land on a chat that cannot show or answer the request - so the mobile push
// carries NO screen (it just opens the app) and its text points to the web. Fire-and-forget, like every push.
function notifyContactEvent(userId, connectionId, title, body, webAction) {
  sendWebPush([userId], title, body, { screen: 'ChatDetail', connectionId }).catch(() => {});
  sendPush([userId], title, `${body} ${webAction} at buildyournetwork.online.`, {}).catch(() => {});
}

// Account deletion (all three paths): the phone / contact email and every request involving the account.
// Deliberately not fatal - so a database still missing migration 028 cannot block account deletion - but a
// failure is LOGGED, never silent: a phone number left behind an "erased" account is a privacy defect.
//
// RACE with a concurrent contact write (anonymization keeps the users row, so the FKs cannot catch it):
// every caller runs this only AFTER the anonymizing UPDATE (deleted_at set) has succeeded, and every
// contact write re-checks liveness AFTER its own write (contactWriteStillLive). For any interleaving:
//   - the write lands before this cleanup  -> this cleanup deletes it;
//   - the write lands after this cleanup   -> deleted_at was already committed before it, so the write's
//     own re-check sees the deleted account and removes the row itself.
//
// RECOVERY: a failure here (or of a write's compensating delete) is not final. The deleted account's own
// deleted_at is the durable record of the work still owed, and reconcileContactSharing() (below, hourly)
// re-finds and retries it until it succeeds. Returns true only if both deletes succeeded.
// NON-FATAL for every kind of failure: a returned database error AND an unexpected thrown exception both
// come back as false (logged) - never thrown to the caller (contact-sweep.js runCleanupNonFatal).
async function deleteContactSharingData(id) {
  return runCleanupNonFatal(id, async () => {
    const [{ error: sErr }, { error: rErr }] = await Promise.all([
      supabase.from('contact_sharing_settings').delete().eq('user_id', id),
      supabase.from('contact_requests').delete().or(`requester_id.eq.${id},recipient_id.eq.${id}`),
    ]);
    if (sErr) console.error(`[account deletion] contact_sharing_settings cleanup FAILED for ${id} (the reconciliation sweep will retry):`, sErr.message);
    if (rErr) console.error(`[account deletion] contact_requests cleanup FAILED for ${id} (the reconciliation sweep will retry):`, rErr.message);
    return !sErr && !rErr;
  });
}

// Reads every row of a table, page by page (PostgREST caps a single read at 1000 rows), by KEYSET pagination
// on the table's primary key: each page asks for keys strictly greater than the last one seen. Unlike offset
// paging, rows deleted or inserted between pages cannot shift a row past a page boundary - no row present for
// the whole scan is skipped or read twice. (A row inserted mid-scan may or may not be seen; the next run sees it.)
async function readAllRows(table, key, columns, pageSize = 1000) {
  const rows = []; let last = null;
  for (;;) {
    let q = supabase.from(table).select(columns).order(key, { ascending: true }).limit(pageSize);
    if (last !== null) q = q.gt(key, last);
    const { data, error } = await q;
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < pageSize) return rows;
    last = data[data.length - 1][key];
  }
}

// The durable half of the deletion guarantee. Any contact_sharing_settings / contact_requests row that still
// involves a DELETED account (deleted_at set) is cleanup that failed earlier - an account-deletion cleanup or
// a write's compensating delete - and is retried here, every run, until it succeeds. Idempotent and safe to
// run at any time: it only ever removes rows of accounts that are already deleted. (Hard-deleted accounts
// need nothing: migration 028's ON DELETE CASCADE FKs remove their rows.) Cost: one paged scan of the two
// contact tables + one chunked users lookup per run - fine at current scale; revisit if they grow large.
async function reconcileContactSharing() {
  const [settingsRows, requestRows] = await Promise.all([
    readAllRows('contact_sharing_settings', 'user_id', 'user_id'),
    readAllRows('contact_requests', 'id', 'id, requester_id, recipient_id'),
  ]);
  const ids = [...new Set([...settingsRows.map(r => r.user_id), ...requestRows.flatMap(r => [r.requester_id, r.recipient_id])])];
  if (ids.length === 0) return { owed: 0, cleaned: 0, failed: 0 };
  const deletedIds = (await selectUsersByIds(ids, 'id, deleted_at')).filter(u => u.deleted_at).map(u => u.id);
  // Each account is handled on its own (contact-sweep.js): a failure - returned OR thrown - for one is counted
  // and logged, and the rest are still attempted; one bad account can never stop everyone else's cleanup.
  const { cleaned, failed } = await cleanEachIsolated(deletedIds, deleteContactSharingData);
  if (deletedIds.length) console.log(`[ContactReconcile] contact data owed by deleted accounts: ${deletedIds.length}, cleaned: ${cleaned}, still failing: ${failed}`);
  return { owed: deletedIds.length, cleaned, failed };
}

// The post-write half of the race guard above: true only if no given account has been DELETED (deleted_at
// set, or the row gone), read fresh from the database (never the auth cache). A read error counts as deleted,
// so the caller rolls its write back rather than risk leaving a row behind a deleted account.
//
// Deliberately DELETION only, not ban - and this must match reconcileContactSharing(), which retries exactly
// the same set (deleted accounts) if this guard's compensating delete fails:
//   * deleted account -> contact data is ERASED: rolled back here, retried by the sweep until gone;
//   * banned account  -> contact data is KEPT but HIDDEN: a ban is reversible and not an erasure. Every read
//     and answer goes through contactConversationGate, which refuses a banned counterpart (isLiveTarget),
//     and auth refuses a banned caller - so nothing is visible or answerable while the ban lasts, and the
//     data simply reappears if the ban is lifted. A write that races a ban is therefore kept, not rolled back.
async function contactWriteStillLive(ids) {
  const { data, error } = await supabase.from('users').select('id, deleted_at').in('id', ids);
  if (error) { console.error('[contact sharing] post-write deletion check failed:', error.message); return false; }
  return ids.every(id => { const u = (data || []).find(x => x.id === id); return !!u && !u.deleted_at; });
}

// DISCLOSURE-TIME check, used by every path that can return a contact value (the conversation list, the
// 409 "already pending" response, the create/auto-share response). The conversation gate runs at the start
// of the request; a ban, a deletion, or a change to the sharer's contact details landing after it would
// otherwise still be reflected wrongly in that response. So, at the moment of disclosure:
//   1. read the sharer's settings HERE - never settings loaded earlier in the request - so a value the
//      sharer removed or changed since then is not returned in its old form;
//   2. then re-read the sharer's status fresh (never the auth cache) and hand the settings back only if
//      the sharer is still live.
// It only SUPPRESSES disclosure - nothing is rolled back or erased for a ban (banned data is kept, hidden;
// deleted data is the sweep's job). A status-read error fails closed: no values.
// RESIDUAL (needs stronger synchronization - a transaction or lock spanning read and reply - to close): a
// ban that commits after step 2, or a contact-value change that commits after step 1, while this response
// is still being built or delivered, is not reflected in it. The next read reflects it.
async function sharerSettingsForDisclosure(sharerId) {
  const settings = await getContactSettings(sharerId);
  const { data, error } = await supabase.from('users').select('id, banned, deleted_at').eq('id', sharerId).maybeSingle();
  if (error) { console.error('[contact sharing] disclosure-time status check failed (values withheld):', error.message); return null; }
  return isLiveTarget(data) ? settings : null;
}

// A request row is only ever treated as part of a conversation if its two participants ARE that
// conversation's two members. The create route always writes it that way; this is defence in depth against
// a malformed row from any other path holding the service-role key (the Orchestrator, manual SQL), which
// RLS does not stop. A mismatch is logged and the row ignored - never shown, never answerable.
function contactRequestMatchesConversation(r, conn) {
  const members = [conn.user1, conn.user2];
  const ok = r.connection_id === conn.id && r.requester_id !== r.recipient_id
    && members.includes(r.requester_id) && members.includes(r.recipient_id);
  if (!ok) console.error(`[contact sharing] ignoring request ${r.id}: participants do not match conversation ${conn.id}`);
  return ok;
}

function parseContactFields(fields) {
  if (!Array.isArray(fields) || fields.length === 0 || fields.length > CONTACT_FIELDS.length) return null;
  if (!fields.every(f => typeof f === 'string' && CONTACT_FIELDS.includes(f))) return null;
  return { phone: fields.includes('phone'), email: fields.includes('email') };
}

// Own settings. login_email is returned only so the settings form can PRE-FILL the contact email; it is
// not stored or shared until the user saves it as contact_email.
app.get('/api/contact-sharing/settings', auth, async (req, res) => {
  try {
    const s = await getContactSettings(req.user.id);
    const { data: me, error } = await supabase.from('users').select('email').eq('id', req.user.id).maybeSingle();
    if (error) throw error;
    res.json({
      mode: s.mode, auto_share_phone: !!s.auto_share_phone, auto_share_email: !!s.auto_share_email,
      phone: s.phone || null, phone_verified: !!s.phone_verified_at, contact_email: s.contact_email || null,
      login_email: me?.email || null,
    });
  } catch (e) {
    console.error('Contact settings read error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/contact-sharing/settings', auth, async (req, res) => {
  try {
    const b = req.body || {};
    const current = await getContactSettings(req.user.id);
    const next = {
      mode: current.mode, auto_share_phone: !!current.auto_share_phone, auto_share_email: !!current.auto_share_email,
      phone: current.phone || null, phone_verified_at: current.phone_verified_at || null, contact_email: current.contact_email || null,
    };
    if (b.mode !== undefined) {
      if (b.mode !== 'ask' && b.mode !== 'auto') return res.status(400).json({ error: 'Mode must be "ask" or "auto"' });
      next.mode = b.mode;
    }
    for (const k of ['auto_share_phone', 'auto_share_email']) {
      if (b[k] !== undefined) {
        if (typeof b[k] !== 'boolean') return res.status(400).json({ error: `${k} must be true or false` });
        next[k] = b[k];
      }
    }
    if (b.phone !== undefined) {
      const phone = normalizeContactPhone(b.phone);
      if (phone === undefined) return res.status(400).json({ error: 'Enter a valid phone number (7-15 digits, optional +country code)' });
      // A changed number is not the one a future verification confirmed.
      if (phone !== next.phone) next.phone_verified_at = null;
      next.phone = phone;
    }
    if (b.contact_email !== undefined) {
      const email = normalizeContactEmail(b.contact_email);
      if (email === undefined) return res.status(400).json({ error: 'Enter a valid email address' });
      next.contact_email = email;
    }
    // Removing a value turns its auto-share off; switching one on needs a value to share.
    if (b.phone !== undefined && !next.phone) next.auto_share_phone = false;
    if (b.contact_email !== undefined && !next.contact_email) next.auto_share_email = false;
    if (next.auto_share_phone && !next.phone) return res.status(400).json({ error: 'Add a phone number before enabling auto-share for it' });
    if (next.auto_share_email && !next.contact_email) return res.status(400).json({ error: 'Add a contact email before enabling auto-share for it' });

    const row = { ...next, updated_at: new Date().toISOString() };
    const { data: existing, error: exErr } = await supabase.from('contact_sharing_settings')
      .select('user_id').eq('user_id', req.user.id).maybeSingle();
    if (exErr) throw exErr;
    let writeErr;
    if (existing) {
      ({ error: writeErr } = await supabase.from('contact_sharing_settings').update(row).eq('user_id', req.user.id));
    } else {
      ({ error: writeErr } = await supabase.from('contact_sharing_settings').insert({ user_id: req.user.id, ...row }));
      // A concurrent first save from another tab: the row exists now, so update it.
      if (writeErr && writeErr.code === '23505') {
        ({ error: writeErr } = await supabase.from('contact_sharing_settings').update(row).eq('user_id', req.user.id));
      }
    }
    if (writeErr) {
      console.error('Contact settings write failed:', writeErr.message);
      return res.status(500).json({ error: 'Failed to save your settings. Please try again' });
    }
    // Race guard (see deleteContactSharingData): this account deleted itself (another tab) mid-save.
    if (!(await contactWriteStillLive([req.user.id]))) {
      const { error: undoErr } = await supabase.from('contact_sharing_settings').delete().eq('user_id', req.user.id);
      if (undoErr) console.error(`[contact sharing] FAILED to remove settings of ${req.user.id} after account deletion mid-save:`, undoErr.message);
      return res.status(401).json({ error: 'Account not found' });
    }
    res.json({
      mode: next.mode, auto_share_phone: next.auto_share_phone, auto_share_email: next.auto_share_email,
      phone: next.phone, phone_verified: !!next.phone_verified_at, contact_email: next.contact_email,
    });
  } catch (e) {
    console.error('Contact settings save error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Requests in one conversation, both directions, oldest first (the chat merges them into its timeline).
app.get('/api/contact-requests/:connId', auth, async (req, res) => {
  try {
    const gate = await contactConversationGate(req.params.connId, req.user.id);
    if (gate.error) return res.status(gate.status).json({ error: gate.error });
    const { data: rows, error } = await supabase.from('contact_requests')
      .select('*').eq('connection_id', gate.conn.id).order('created_at', { ascending: true });
    if (error) throw error;
    const list = (rows || []).filter(r => contactRequestMatchesConversation(r, gate.conn));
    // The other person's settings are read only when one of the caller's own requests was granted something.
    const needsSharer = list.some(r => r.requester_id === req.user.id && (r.granted_phone || r.granted_email));
    const sharer = needsSharer ? await sharerSettingsForDisclosure(gate.otherId) : null;
    res.json(list.map(r => contactRequestView(r, req.user.id, sharer)));
  } catch (e) {
    console.error('Contact requests read error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/contact-requests/:connId', msgLimiter, auth, async (req, res) => {
  try {
    const want = parseContactFields(req.body?.fields);
    if (!want) return res.status(400).json({ error: 'Choose phone and/or email to request' });
    const gate = await contactConversationGate(req.params.connId, req.user.id);
    if (gate.error) return res.status(gate.status).json({ error: gate.error });
    const { conn, otherId } = gate;

    const { data: priorRows, error: priorErr } = await supabase.from('contact_requests')
      .select('*').eq('connection_id', conn.id).eq('requester_id', req.user.id);
    if (priorErr) throw priorErr;
    // Only well-formed rows count toward "pending", "already shared" and the decline cooldown. (A malformed
    // pending row would still hold the partial unique index - that insert then answers 409, never a leak.)
    const prior = (priorRows || []).filter(r => contactRequestMatchesConversation(r, conn));
    const pending = prior.find(r => r.status === 'pending');
    if (pending) {
      const sharer = (pending.granted_phone || pending.granted_email) ? await sharerSettingsForDisclosure(otherId) : null;
      return res.status(409).json({ error: 'You already have a request waiting for a reply', request: contactRequestView(pending, req.user.id, sharer) });
    }
    // Drop fields already shared with the caller in this conversation; refuse fields declined recently,
    // so a decline cannot be answered with a stream of repeat requests.
    const now = Date.now();
    const blockedFields = [];
    for (const f of CONTACT_FIELDS) {
      if (!want[f]) continue;
      const granted = prior.some(r => r[`granted_${f}`]);
      // declined = a decline, or an approval that left this field out
      const declinedRecently = prior.some(r => (r.status === 'declined' || r.status === 'approved') && r[`want_${f}`] && !r[`granted_${f}`]
        && r.responded_at && now - new Date(r.responded_at).getTime() < CONTACT_DECLINE_COOLDOWN_MS);
      if (granted) want[f] = false;
      else if (declinedRecently) { want[f] = false; blockedFields.push(f); }
    }
    if (!want.phone && !want.email) {
      if (blockedFields.length) return res.status(429).json({ error: 'They declined this recently. You can ask again later.' });
      return res.status(409).json({ error: 'They have already shared these details with you' });
    }

    // The recipient's preference decides what happens next. In 'auto' only fields they enabled AND
    // have a value for are shared now; anything else waits for their approval.
    const settings = await getContactSettings(otherId);
    const auto = settings.mode === 'auto';
    const grant = {
      phone: auto && want.phone && !!settings.auto_share_phone && !!contactValue(settings, 'phone'),
      email: auto && want.email && !!settings.auto_share_email && !!contactValue(settings, 'email'),
    };
    const fullyShared = (!want.phone || grant.phone) && (!want.email || grant.email);
    const nowIso = new Date().toISOString();
    const row = {
      id: uuidv4(), connection_id: conn.id, requester_id: req.user.id, recipient_id: otherId,
      want_phone: want.phone, want_email: want.email, granted_phone: grant.phone, granted_email: grant.email,
      status: fullyShared ? 'auto_shared' : 'pending', created_at: nowIso, responded_at: fullyShared ? nowIso : null,
    };
    const { error: insErr } = await supabase.from('contact_requests').insert(row);
    if (insErr) {
      // A concurrent request from the same person won the one-pending slot (migration 028's partial unique index).
      if (insErr.code === '23505') return res.status(409).json({ error: 'You already have a request waiting for a reply' });
      // The conversation or an account was removed between the gate and this insert: ONLY migration 028's
      // three contact_requests FKs mean that. Any other 23503 is unexpected and falls through to the logged 500.
      if (insErr.code === '23503' && CONTACT_REQUEST_FKS.some(n => `${insErr.message} ${insErr.details}`.includes(n))) {
        return res.status(404).json({ error: 'User not found' });
      }
      throw insErr;
    }
    // Race guard (see deleteContactSharingData): an account deleted while this request was in flight may
    // have had its contact data cleaned up BEFORE this insert - re-check now, and take the row back out.
    if (!(await contactWriteStillLive([req.user.id, otherId]))) {
      const { error: undoErr } = await supabase.from('contact_requests').delete().eq('id', row.id);
      if (undoErr) console.error(`[contact sharing] FAILED to remove request ${row.id} after an account was deleted mid-request:`, undoErr.message);
      return res.status(404).json({ error: 'User not found' });
    }

    // CONSENT RE-CHECK for this request's own AUTOMATIC grant. The `settings` read above decided the grant;
    // the sharer may have withdrawn auto-share consent (switched to Ask, or turned a field's auto-share off)
    // before this point. Policy: an automatic grant must still be consented to when it is disclosed. So the
    // fresh settings read at disclosure (sharerSettingsForDisclosure, which also re-checks ban/deletion) are
    // used to keep an automatic grant ONLY for fields whose auto-share consent is still on (mode 'auto' and
    // that field's flag). A withdrawn field is reversed on the row - back to awaiting the sharer's decision,
    // exactly as in Ask to Share - and nothing for it is disclosed. Scope: only the request being created
    // here; grants made by earlier requests are never revoked by turning auto-share off (spec: "disabling
    // Auto-share affects subsequent requests"). A change committing after this fresh read is the accepted
    // in-flight residual. Values shown are the fresh ones, so a detail removed or changed since the grant
    // decision is shown as it is now (or as removed).
    let finalRow = row;
    let disclose = null;
    if (grant.phone || grant.email) {
      const fresh = await sharerSettingsForDisclosure(otherId); // null if banned/deleted or the status read failed
      if (fresh) {
        const stillAuto = fresh.mode === 'auto';
        const keep = { phone: grant.phone && stillAuto && !!fresh.auto_share_phone, email: grant.email && stillAuto && !!fresh.auto_share_email };
        if ((grant.phone && !keep.phone) || (grant.email && !keep.email)) {
          const { data: rev, error: revErr } = await supabase.from('contact_requests')
            .update({ granted_phone: keep.phone, granted_email: keep.email, status: 'pending', responded_at: null })
            .eq('id', row.id).select();
          if (revErr || !rev || rev.length === 0) {
            // Never leave an automatic grant whose consent was withdrawn: take the request out entirely
            // (the requester can ask again), and answer without any value.
            console.error(`[contact sharing] consent revert FAILED for request ${row.id} - removing the request:`, revErr?.message || 'no row updated');
            const { error: delErr } = await supabase.from('contact_requests').delete().eq('id', row.id);
            if (delErr) console.error(`[contact sharing] CONSENT REVERT AND REMOVAL BOTH FAILED for request ${row.id} - manual cleanup needed:`, delErr.message);
            return res.status(500).json({ error: 'Could not complete the request. Please try again' });
          }
          finalRow = rev[0];
        }
        if (finalRow.granted_phone || finalRow.granted_email) disclose = fresh;
      }
      // fresh === null (ban / deletion / status-read error): nothing is disclosed, and the grant stays as
      // recorded - a ban is not a withdrawal of consent (banned data is kept, hidden; see contactWriteStillLive).
    }

    const finalFullyShared = finalRow.status === 'auto_shared';
    const { data: me } = await supabase.from('users').select('name').eq('id', req.user.id).maybeSingle();
    const who = me?.name || 'A connection';
    const asked = [want.phone && 'phone number', want.email && 'email'].filter(Boolean).join(' and ');
    const body = finalFullyShared ? `Your ${asked} was shared automatically (Auto-share is on).` : `${who} asked for your ${asked}.`;
    notifyContactEvent(otherId, conn.id, `📇 ${finalFullyShared ? who : 'Contact request'}`, body, finalFullyShared ? 'Review your settings' : 'Respond');

    res.json(contactRequestView(finalRow, req.user.id, disclose));
  } catch (e) {
    console.error('Contact request create error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// The recipient answers. approve: { action: 'approve', fields?: [...] } shares the chosen fields that are
// awaiting a decision (default: all of them) - each needs a saved value; any not chosen stay private.
// decline: shares nothing more.
app.post('/api/contact-requests/:id/respond', msgLimiter, auth, async (req, res) => {
  try {
    const { action } = req.body || {};
    if (action !== 'approve' && action !== 'decline') return res.status(400).json({ error: 'Action must be "approve" or "decline"' });
    const { data: r, error } = await supabase.from('contact_requests').select('*').eq('id', String(req.params.id)).maybeSingle();
    if (error) throw error;
    // Only the recipient may answer; to anyone else the request does not exist.
    if (!r || r.recipient_id !== req.user.id) return res.status(404).json({ error: 'Request not found' });
    const gate = await contactConversationGate(r.connection_id, req.user.id);
    if (gate.error) return res.status(gate.status).json({ error: gate.error });
    // Same answer as "no such request": a row whose participants are not this conversation's members.
    if (!contactRequestMatchesConversation(r, gate.conn)) return res.status(404).json({ error: 'Request not found' });
    if (r.status !== 'pending') return res.status(409).json({ error: 'This request was already answered' });

    const open = { phone: r.want_phone && !r.granted_phone, email: r.want_email && !r.granted_email };
    const updates = { responded_at: new Date().toISOString() };
    if (action === 'approve') {
      let chosen = { ...open };
      if (req.body.fields !== undefined) {
        const f = parseContactFields(req.body.fields);
        if (!f) return res.status(400).json({ error: 'Choose phone and/or email to share' });
        if ((f.phone && !open.phone) || (f.email && !open.email)) return res.status(400).json({ error: 'That detail was not requested' });
        chosen = f;
      }
      const mine = await getContactSettings(req.user.id);
      if (chosen.phone && !contactValue(mine, 'phone')) return res.status(400).json({ error: 'Add your phone number in Contact Sharing settings first', missing: 'phone' });
      if (chosen.email && !contactValue(mine, 'email')) return res.status(400).json({ error: 'Add your contact email in Contact Sharing settings first', missing: 'email' });
      if (chosen.phone) updates.granted_phone = true;
      if (chosen.email) updates.granted_email = true;
      updates.status = 'approved';
    } else {
      updates.status = 'declined';
    }
    // Conditional on still pending: of two concurrent answers exactly one applies.
    const { data: done, error: updErr } = await supabase.from('contact_requests')
      .update(updates).eq('id', r.id).eq('status', 'pending').select();
    if (updErr) throw updErr;
    if (!done || done.length === 0) return res.status(409).json({ error: 'This request was already answered' });

    if (action === 'approve') {
      const { data: me } = await supabase.from('users').select('name').eq('id', req.user.id).maybeSingle();
      notifyContactEvent(r.requester_id, r.connection_id, `📇 ${me?.name || 'Your connection'}`, 'Shared their contact details with you.', 'View them');
    }
    res.json(contactRequestView(done[0], req.user.id, null));
  } catch (e) {
    console.error('Contact request respond error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── PROFILE STATUS ──
app.get('/api/profile-status', auth, async (req, res) => {
  try {
    const { data: user } = await supabase.from('users')
      .select('*').eq('id', req.user.id).maybeSingle();
    if (!user) return res.status(404).json({ error: 'Not found' });

    const score    = calcProfileScore(user);
    const complete = isProfileComplete(user);
    await supabase.from('users').update({
      profile_score: score, is_profile_complete: complete
    }).eq('id', user.id);

    res.json({
      profile_score:       score,
      is_profile_complete: complete,
      photo_required:      (user.photos || []).length < 1,
      checklist: {
        photos:    (user.photos    || []).length >= 4,
        interests: (user.interests || []).length >= 3,
        intent:    !!(user.intent && user.intent.length > 0),
        bio:       !!(user.bio && user.bio.length >= 10),
        name:      !!(user.name && user.name.length >= 2),
      },
    });
  } catch(e) {
    console.error('Profile status error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// The values PUT /api/me accepts for `intent` - the vocabularies the platform's OWN
// clients write to users.intent (production holds all of them today):
//   * the matching slugs (INTENT_COMPAT keys), which onboarding writes via INTENT_LEGACY_MAP;
//   * the extra slugs the mobile app's profile screens send;
//   * the labels the web ProfileEdit chips send;
//   * onboarding's own labels (VALID_INTENTS).
// Anything else used to be stored as-is - any string of any length, any JSON type - and then
// shown on other users' profile cards and used by matching. Matched case-insensitively (the
// web editor compares that way) and returned in canonical form. Read at call time:
// VALID_INTENTS is declared further down this file.
const PROFILE_INTENT_EXTRAS = ['find-cofounder', 'find-mentor', 'hire', 'find-investors',
  'Hiring', 'Freelance', 'Co-founder', 'Mentorship', 'Investing', 'Networking'];

// A19b: matchScore, the Discover ?intent= filter, ice-breakers' "shared intent" chip and
// /api/conversation-starters' intentPrompts all assumed users.intent held only the 5 INTENT_COMPAT
// slugs - but three different writers put three non-overlapping vocabularies into that one column
// (see the comment above PROFILE_INTENT_EXTRAS). canonicalIntentSlug folds every value any client
// has ever written onto one of the 5 slugs: INTENT_LEGACY_MAP already maps the 10 VALID_INTENTS
// labels (onboarding's own vocabulary); the remaining values - the old NetworkApp mobile app's 4
// extra options, and the web's Freelance/Co-founder/Investing (Hiring/Mentorship/Networking already
// overlap VALID_INTENTS) - are mapped here, using the closest of the 5 canonical slugs. This is a
// many-to-one fold, by design (the user's decision): e.g. both "Hiring" and "Freelance" become
// build-relationships, so they become indistinguishable from each other. Declared as a function so
// it can be called from code both above and below INTENT_LEGACY_MAP's own declaration further down
// this file (same forward-reference pattern already used for VALID_INTENTS/canonicalProfileIntent).
const INTENT_EXTRA_ALIASES = {
  'find-cofounder': 'collaborate',
  'find-mentor':    'learn-mentorship',
  'hire':           'build-relationships',
  'find-investors': 'explore-network',
  'freelance':      'build-relationships',
  'co-founder':     'collaborate',
  'investing':      'explore-network',
};
function canonicalIntentSlug(raw) {
  if (!raw) return null;
  const v = String(raw).toLowerCase();
  if (INTENT_COMPAT[v]) return v;
  const legacyKey = Object.keys(INTENT_LEGACY_MAP).find(k => k.toLowerCase() === v);
  if (legacyKey) return INTENT_LEGACY_MAP[legacyKey];
  return INTENT_EXTRA_ALIASES[v] || null;
}
function canonicalProfileIntent(value) {
  const v = String(value).toLowerCase();
  const recognized = [...Object.keys(INTENT_COMPAT), ...PROFILE_INTENT_EXTRAS, ...VALID_INTENTS]
    .find(x => x.toLowerCase() === v);
  // Still accepts every value it always has (no new 400s) - it now stores the canonical slug
  // instead of echoing back whatever vocabulary the client happened to send.
  return recognized ? canonicalIntentSlug(recognized) : null;
}

const GENDERS = ['woman', 'man', 'nonbinary', 'undisclosed'];
// Whole years between a YYYY-MM-DD birthday and `now`; null when it isn't a real past date.
function ageOn(birthDate, now) {
  if (typeof birthDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) return null;
  const born = new Date(birthDate + 'T00:00:00Z');
  if (Number.isNaN(born.getTime()) || born.toISOString().slice(0, 10) !== birthDate || born > now) return null;
  const hadBirthday = now.toISOString().slice(5, 10) >= birthDate.slice(5);
  return now.getUTCFullYear() - born.getUTCFullYear() - (hadBirthday ? 0 : 1);
}

// ── UPDATE ME ──
// Saves the rest when migration 031 or 032 isn't in the database (2026-12-29: joining and Edit Profile failed for
// everyone). The age check has already run by then, and a company whose setting can't be kept stays hidden.
async function saveWithoutMissing(updates, save) {
  const r = await save(updates);
  if (!isMissingSchema(r.error)) return r;
  const { birth_date, gender, company_public, news_reminders, ...rest } = updates;
  if (Object.keys(rest).length === Object.keys(updates).length) return r; // something else is missing
  console.error('[profile] columns missing, apply migrations 031, 032 and 034:', r.error.message);
  return save(rest);
}

app.put('/api/me', auth, async (req, res) => {
  try {
    const { data: user } = await supabase.from('users')
      .select('*').eq('id', req.user.id).maybeSingle();
    if (!user) return res.status(404).json({ error: 'Not found' });

    sanitizeObj(req.body, ['name','bio','instagram','linkedin','website','location',
      'currently_exploring','working_on','interested_in']);
    if (req.body.linkedin !== undefined) req.body.linkedin = sanitizeUrlField(req.body.linkedin);
    if (req.body.website !== undefined) req.body.website = sanitizeUrlField(req.body.website);

    // A display name set here must be a string of at most 120 characters (the registration
    // limit - rejected here rather than silently truncated) with something a person can SEE
    // in it: the same hasDisplayableChar() rule registration enforces.
    // This used to go straight into the UPDATE, so '', spaces, zero-width characters (or a
    // number/object; null failed the NOT NULL column and crashed the route) blanked a named
    // account's name after registration. A bad value rejects the WHOLE request (nothing is
    // partially applied). One deliberate exception: a LEGACY account whose stored name is
    // already blank may re-submit that blank name while editing something else - it is
    // dropped as a no-op rather than blocking the edit (what to do about those accounts is a
    // separate data decision); it can still set a real name, and once named cannot blank it.
    if (req.body.name !== undefined) {
      if (typeof req.body.name !== 'string') return res.status(400).json({ error: 'Name must be text' });
      if (req.body.name.length > 120) return res.status(400).json({ error: 'Name must be 120 characters or fewer' });
      if (!hasDisplayableChar(req.body.name)) {
        if (hasDisplayableChar(user.name)) return res.status(400).json({ error: 'Name required' });
        delete req.body.name;
      }
    }
    // headline and profession (the web editor's "Current role"). The editor always offered both, but
    // neither was in the allowed list below, so edits were dropped while the client said "Profile saved".
    // Same limits as onboarding, which writes the same two columns.
    for (const [field, max, label] of [['headline', 80, 'Headline'], ['profession', 100, 'Current role']]) {
      if (req.body[field] === undefined) continue;
      if (req.body[field] === null) { delete req.body[field]; continue; }
      if (typeof req.body[field] !== 'string') return res.status(400).json({ error: `${label} must be text` });
      req.body[field] = req.body[field].trim();
      // A longer value that is already stored may be re-submitted unchanged while editing something else.
      if (req.body[field].length > max && req.body[field] !== user[field]) {
        return res.status(400).json({ error: `${label} must be ${max} characters or fewer` });
      }
    }

    // intent: one of the platform's own values (see canonicalProfileIntent). A blank or null
    // intent is a no-op, not an error: the web editor sends '' for an account with no intent yet.
    const pickedIntent = typeof req.body.intent === 'string' ? req.body.intent.trim().toLowerCase() : '';
    if (req.body.intent !== undefined) {
      if (req.body.intent === null) delete req.body.intent;
      else if (typeof req.body.intent !== 'string') return res.status(400).json({ error: 'Invalid intent' });
      else if (req.body.intent.trim() === '') delete req.body.intent;
      else {
        const intent = canonicalProfileIntent(req.body.intent.trim());
        if (!intent) return res.status(400).json({ error: 'Invalid intent' });
        req.body.intent = intent;
      }
    }

    if (req.body.lat != null) req.body.lat = Math.round(parseFloat(req.body.lat) * 100) / 100;
    if (req.body.lng != null) req.body.lng = Math.round(parseFloat(req.body.lng) * 100) / 100;

    const allowed = ['name','bio','instagram','linkedin','website','location','lat','lng','remote',
      'skills','interests','currently_exploring','working_on','interested_in','intent','headline','profession'];
    const updates = {};
    allowed.forEach(f => { if (req.body[f] !== undefined) updates[f] = req.body[f]; });

    // Birthday and gender (migration 031). Private: not in PUBLIC_USER_FIELDS.
    if (req.body.birth_date !== undefined) {
      const age = ageOn(req.body.birth_date, new Date());
      if (age === null || age > 120) return res.status(400).json({ error: 'Enter your real date of birth' });
      if (age < 18) return res.status(400).json({ error: 'You need to be 18 or older to use BYN', code: 'UNDER_18' });
      updates.birth_date = req.body.birth_date;
    }
    if (req.body.gender !== undefined) {
      if (req.body.gender !== null && !GENDERS.includes(req.body.gender)) return res.status(400).json({ error: 'Choose one of the listed options' });
      updates.gender = req.body.gender;
    }

    // Company, and whether others see it on the profile (migration 032). Open to everyone, unlike the Why Now part.
    const company = whyNow.validateProfileFields({ company_name: req.body.company_name }, user, Date.now());
    if (company.error) return res.status(400).json({ error: company.error });
    Object.assign(updates, company.updates);
    if (req.body.company_public !== undefined) {
      if (typeof req.body.company_public !== 'boolean') return res.status(400).json({ error: 'company_public must be true or false' });
      updates.company_public = req.body.company_public;
    }
    // Showing one company is no permission to show the next one typed after it was cleared.
    if (updates.company_name === null) updates.company_public = false;

    // The weekly company news reminder (migration 034). Off stays off until the member turns it back on.
    if (req.body.news_reminders !== undefined) {
      if (typeof req.body.news_reminders !== 'boolean') return res.status(400).json({ error: 'news_reminders must be true or false' });
      updates.news_reminders = req.body.news_reminders;
    }

    if (whyNowOnFor(user)) {
      const checked = whyNow.validateProfileFields(req.body, user, Date.now());
      if (checked.error) return res.status(400).json({ error: checked.error });
      Object.assign(updates, checked.updates);

      // users.intent keeps only the folded slug, so also record the exact goal when one was picked (a label
      // such as "Investing", not the slug an untouched form sends back). Nothing is removed: the newest
      // choice that matches the slug wins (whyNow.resolveGoal).
      const goalLabel = [...PROFILE_INTENT_EXTRAS, ...VALID_INTENTS].find(x => x.toLowerCase() === pickedIntent);
      if (goalLabel) {
        const { error: goalErr } = await supabase.from('user_intents').upsert(
          { id: uuidv4(), user_id: user.id, intent: goalLabel, created_at: new Date().toISOString() },
          { onConflict: 'user_id,intent' });
        if (goalErr) {
          console.error('Update me failed (goal):', goalErr.message);
          return res.status(500).json({ error: 'Failed to save your changes. Please try again' });
        }
      }
    }

    // Merge for score calculation
    const merged = { ...user, ...updates };
    const proof  = await trustProof(user.id);
    updates.trust_score         = proof ? calcTrust(merged, proof) : user.trust_score;
    updates.profile_score       = calcProfileScore(merged);
    updates.is_profile_complete = isProfileComplete(merged);

    const { data: updated, error: updateErr } = await saveWithoutMissing(updates, u =>
      supabase.from('users').update(u).eq('id', user.id).select().single());
    // supabase-js returns {error} instead of throwing.
    if (updateErr) {
      console.error('Update me failed:', updateErr.message);
      return res.status(500).json({ error: 'Failed to save your changes. Please try again' });
    }

    const { data: worksData } = await supabase.from('works')
      .select('*').eq('user_id', user.id).order('created_at', { ascending: false });

    // New, changed or cleared company news, or reminders switched off, answers the weekly reminder.
    if (updates.company_update !== undefined || updates.company_name !== undefined || updates.news_reminders === false) {
      await clearNewsReminder(user.id);
    }

    const u = clean(updated);
    if (proof) u.trust_steps = trustSteps(updated, proof, CONNECTABLE);
    u.works = worksData || [];
    res.json(u);
  } catch(e) {
    console.error('Update me error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── ADD PHOTO ──
app.post('/api/me/photos', uploadLimiter, auth, upload.single('photo'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file' });
    const { data: user } = await supabase.from('users')
      .select('*').eq('id', req.user.id).maybeSingle();
    if (!user) return res.status(404).json({ error: 'Not found' });

    const photos = user.photos || [];
    // `replace`: the address of one of their own photos that the new one takes the place of ("Change photo").
    // Anything else in it is ignored and the photo is added.
    const replaced = photos.includes(req.body?.replace) ? req.body.replace : null;
    if (!replaced && photos.length >= 6) return res.status(400).json({ error: 'Max 6 photos' });

    const url = getFileUrl(req.file);
    const newPhotos = replaced ? photos.map(p => (p === replaced ? url : p)) : [...photos, url];

    const merged  = { ...user, photos: newPhotos };
    const ts      = await trustFor(merged);
    const ps      = calcProfileScore(merged);
    const complete = isProfileComplete(merged);

    // The write result must be checked: this used to be ignored, so a failed UPDATE still answered
    // 200 with the new photo list - the client showed the photo as saved, the database never got it.
    const { error: addErr } = await supabase.from('users').update({
      photos: newPhotos, trust_score: ts, profile_score: ps, is_profile_complete: complete
    }).eq('id', user.id);
    if (addErr) {
      console.error('Add photo failed:', addErr.message);
      return res.status(500).json({ error: 'Failed to save your photo. Please try again' });
    }

    // Only now that the new one is saved.
    if (replaced) deleteCloudinaryPhoto(replaced).catch(() => {});
    res.json({ url, photos: newPhotos, trust_score: ts, profile_score: ps, is_profile_complete: complete });
  } catch(e) {
    console.error('Add photo error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── DELETE PHOTO ──
// SECURITY: URL-based deletion eliminates the TOCTOU race condition
// that existed with index-based deletion (two concurrent requests on the
// same index could delete the wrong photo or corrupt the array).
app.delete('/api/me/photos', auth, async (req, res) => {
  try {
    const { url: photoUrl } = req.body;
    if (!photoUrl || typeof photoUrl !== 'string')
      return res.status(400).json({ error: 'photo url required in request body' });

    const { data: user } = await supabase.from('users')
      .select('*').eq('id', req.user.id).maybeSingle();
    if (!user) return res.status(404).json({ error: 'Not found' });

    const photos = user.photos || [];
    if (!photos.includes(photoUrl))
      return res.status(404).json({ error: 'Photo not found' });

    const newPhotos = photos.filter(p => p !== photoUrl);

    // Removing the LAST photo makes the profile incomplete again (a photo is part of "complete").
    const merged  = { ...user, photos: newPhotos };
    const ts      = await trustFor(merged);
    const ps      = calcProfileScore(merged);
    const complete = isProfileComplete(merged);

    // Checked BEFORE the stored asset is deleted: a failed UPDATE used to be ignored, so the asset
    // was deleted anyway while the database still pointed at it (a broken image) and the response
    // claimed success.
    const { error: deleteErr } = await supabase.from('users').update({
      photos: newPhotos, trust_score: ts, profile_score: ps, is_profile_complete: complete
    }).eq('id', user.id);
    if (deleteErr) {
      console.error('Delete photo failed:', deleteErr.message);
      return res.status(500).json({ error: 'Failed to remove your photo. Please try again' });
    }

    deleteCloudinaryPhoto(photoUrl).catch(() => {});
    res.json({ photos: newPhotos, trust_score: ts, profile_score: ps, is_profile_complete: complete });
  } catch(e) {
    console.error('Delete photo error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── REORDER PHOTOS ──
// SECURITY: Validates that the reordered array contains only and exactly the existing
// URLs belonging to this user (no arbitrary URL injection, no length expansion).
app.put('/api/me/photos', auth, async (req, res) => {
  try {
    const { photos: newPhotos } = req.body;
    if (!Array.isArray(newPhotos)) {
      return res.status(400).json({ error: 'photos must be an array of URLs' });
    }
    const { data: user } = await supabase.from('users')
      .select('*').eq('id', req.user.id).maybeSingle();
    if (!user) return res.status(404).json({ error: 'Not found' });

    const currentPhotos = user.photos || [];
    
    // Strict validation: Must contain the same set of photos as currently owned
    if (newPhotos.length !== currentPhotos.length) {
      return res.status(400).json({ error: 'Reordered photos must match current photo count' });
    }
    const currentSet = new Set(currentPhotos);
    const valid = newPhotos.every(url => typeof url === 'string' && currentSet.has(url));
    if (!valid || new Set(newPhotos).size !== currentPhotos.length) {
      return res.status(400).json({ error: 'Invalid photo reorder payload' });
    }

    const merged = { ...user, photos: newPhotos };
    const ts = await trustFor(merged);
    const ps = calcProfileScore(merged);
    const complete = isProfileComplete(merged);

    const { error: reorderErr } = await supabase.from('users').update({
      photos: newPhotos, trust_score: ts, profile_score: ps, is_profile_complete: complete
    }).eq('id', user.id);
    if (reorderErr) {
      console.error('Reorder photos failed:', reorderErr.message);
      return res.status(500).json({ error: 'Failed to reorder your photos. Please try again' });
    }

    res.json({ photos: newPhotos, trust_score: ts, profile_score: ps, is_profile_complete: complete });
  } catch(e) {
    console.error('Reorder photos error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── VERIFY ──
// SECURITY: confidence value is NEVER accepted from the client.
// Identity verification is admin-controlled via POST /api/admin/verify only.
// This endpoint exists for clients to CHECK their current verification status.
app.get('/api/me/verify', auth, async (req, res) => {
  try {
    const { data: user } = await supabase.from('users')
      .select('verification, trust_score').eq('id', req.user.id).maybeSingle();
    if (!user) return res.status(404).json({ error: 'Not found' });
    res.json({
      status:      user.verification?.status || 'none',
      trust_score: user.trust_score,
    });
  } catch(e) {
    console.error('Verify status error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── PUSH TOKEN ──
app.post('/api/me/push-token', auth, async (req, res) => {
  try {
    const { token } = req.body;
    if (!token || !Expo.isExpoPushToken(token))
      return res.status(400).json({ error: 'Invalid Expo push token' });
    const { error } = await supabase.from('users')
      .update({ push_token: token }).eq('id', req.user.id);
    if (error) throw new Error(error.message);
    res.json({ ok: true });
  } catch(e) {
    console.error('Push token error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── DELETE PUSH TOKEN (P4 — data hygiene) ──
app.delete('/api/me/push-token', auth, async (req, res) => {
  try {
    await supabase.from('users').update({ push_token: null }).eq('id', req.user.id);
    res.json({ ok: true });
  } catch(e) {
    console.error('Delete push token error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── PUBLIC PROFILE ──
// SECURITY: require auth + per-IP rate limit to prevent unauthenticated profile scraping
app.get('/api/profiles/:id', auth, profileViewLimiter, async (req, res) => {
  try {
    const { data: user } = await supabase.from('users')
      .select('*').eq('id', req.params.id).maybeSingle();
    if (!user) return res.status(404).json({ error: 'Not found' });
    // A block in either direction: the profile is "not found" (see isBlockedEitherWay). You can
    // always view your own. user.id comes from the database, so it is safe in the filter.
    if (user.id !== req.user.id && await isBlockedEitherWay(req.user.id, user.id)) return res.status(404).json({ error: 'Not found' });

    const [{ data: worksData }, { data: userConns }, { data: reviews }, { data: connectedRows }] = await Promise.all([
      supabase.from('works').select('*').eq('user_id', user.id),
      supabase.from('connections').select('user1,user2,active,expires_at').or(`user1.eq.${user.id},user2.eq.${user.id}`),
      supabase.from('user_reviews').select('rating,tags').eq('reviewed_id', user.id),
      // Only which kinds are connected; the details behind them are never public. A failed lookup shows no labels.
      ANY_CONNECT_ON ? supabase.from('connected_accounts').select('provider, email, show_domain').eq('user_id', user.id) : { data: null },
    ]);

    // A23: connections_count and mutual_count used to count EVERY row in `connections`, including a
    // match that expired without either side ever responding — first_response_deadline is written on
    // every connection but never read anywhere, so the only real expiry is `expires_at`, and the only
    // place that was ever honoured was GET /api/connections (the inbox list: `active || expires_at >
    // now`). These two counts now use that exact same "live connection" definition, so a fresh
    // pending match still counts during its normal grace window (same as it still appears in the
    // inbox), and a dead, never-opened match stops counting once it expires. is_connected is
    // deliberately UNCHANGED — it still reflects "does any connection row exist", regardless of
    // expiry, same as before; only the two counts below are affected.
    const now = new Date();
    const isLiveConn = c => c.active || new Date(c.expires_at) > now;

    const u = cleanPublic(user);
    u.works            = worksData || [];
    const liveUserConns = (userConns || []).filter(isLiveConn);
    u.connections_count = liveUserConns.length;
    u.review_summary   = buildReviewSummary(reviews || []);
    u.connected_accounts = (connectedRows || []).map(r => r.provider);
    // The part after the @, and only if the member chose to show it.
    const workRow = (connectedRows || []).find(r => r.provider === 'work_email' && r.show_domain === true);
    u.work_email_domain = workRow?.email ? workRow.email.split('@').pop() : null;

    // Viewer-relative fields — is_connected, mutual_count, my_review. The viewer is req.user, which auth()
    // set from the Authorization header (mobile) OR the byn_token cookie (web, which sends no header). This
    // used to re-parse req.headers.authorization itself, so every cookie-authenticated caller got a response
    // without these fields, and its empty catch turned a failed query into the same silently thinner (or
    // wrongly "not connected") answer. A failed lookup is an error now, like the rest of this handler.
    if (req.user.id !== user.id) {
      const viewerId = req.user.id;
      const targetLiveConnSet = new Set(
        liveUserConns.map(c => c.user1 === user.id ? c.user2 : c.user1)
      );
      const { data: viewerConns, error: viewerConnsErr } = await supabase.from('connections')
        .select('user1,user2,active,expires_at').or(`user1.eq.${viewerId},user2.eq.${viewerId}`);
      if (viewerConnsErr) throw viewerConnsErr;
      const viewerConnSet = new Set(
        (viewerConns || []).map(c => c.user1 === viewerId ? c.user2 : c.user1)
      );
      u.is_connected = viewerConnSet.has(user.id);
      // A23: a shared connection only counts as "mutual" when it is live on BOTH sides.
      const viewerLiveConnSet = new Set(
        (viewerConns || []).filter(isLiveConn).map(c => c.user1 === viewerId ? c.user2 : c.user1)
      );
      let mutual = 0;
      viewerLiveConnSet.forEach(id => { if (targetLiveConnSet.has(id)) mutual++; });
      u.mutual_count = mutual;
      if (u.is_connected) {
        const { data: myReview, error: myReviewErr } = await supabase.from('user_reviews')
          .select('*').eq('reviewer_id', viewerId).eq('reviewed_id', user.id).maybeSingle();
        if (myReviewErr) throw myReviewErr;
        u.my_review = myReview || null;
      }
    }

    res.json(u);
  } catch(e) {
    console.error('Public profile error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── SUBMIT / UPDATE REVIEW ──
app.post('/api/users/:id/review', auth, async (req, res) => {
  try {
    const reviewedId = req.params.id;
    if (!isValidId(reviewedId)) return res.status(400).json({ error: 'Invalid user id' });
    if (reviewedId === req.user.id)
      return res.status(400).json({ error: 'Cannot review yourself' });

    const { rating, tags } = req.body;
    const r = parseInt(rating);
    if (!r || r < 1 || r > 5)
      return res.status(400).json({ error: 'Rating must be 1 to 5' });

    const validTags = (Array.isArray(tags) ? tags : [])
      .filter(t => REVIEW_TAGS.includes(t)).slice(0, 5);

    // Must be connected
    const { data: conn } = await supabase.from('connections')
      .select('id')
      .or(`and(user1.eq.${req.user.id},user2.eq.${reviewedId}),and(user1.eq.${reviewedId},user2.eq.${req.user.id})`)
      .maybeSingle();
    if (!conn) return res.status(403).json({ error: 'You must be connected to review this person' });

    const { data, error: upsertErr } = await supabase.from('user_reviews').upsert({
      reviewer_id: req.user.id,
      reviewed_id: reviewedId,
      rating: r,
      tags: validTags,
      created_at: new Date().toISOString(),
    }, { onConflict: 'reviewer_id,reviewed_id' }).select().single();
    if (upsertErr) throw new Error(upsertErr.message);

    await refreshTrust(reviewedId);

    res.json(data);
  } catch(e) {
    console.error('Review error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── GET REVIEW SUMMARY ──
// SECURITY: added auth + rate limit — was fully open, leaked avg_rating/tags for any user ID
app.get('/api/users/:id/reviews', auth, profileViewLimiter, async (req, res) => {
  try {
    const { data: reviews } = await supabase.from('user_reviews')
      .select('rating,tags,created_at')
      .eq('reviewed_id', req.params.id)
      .order('created_at', { ascending: false });
    res.json(buildReviewSummary(reviews || []));
  } catch(e) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── DISCOVER ──
// A member who has gone through everyone is offered the people they skipped at least this long ago.
const SKIP_AGAIN_DAYS = 14;

// There is one swipes row per pair, so deciding again about someone skipped earlier changes that row.
// Returns true when this request changed it, false when there was no skip left to change (a like, or another
// request got there first).
async function decideAgain(from, to, direction) {
  const { data, error } = await supabase.from('swipes').update({ direction, created_at: new Date().toISOString() })
    .eq('from_user', from).eq('to_user', to).eq('direction', 'left').select('id');
  if (error) throw error;
  return data.length > 0;
}

app.get('/api/discover', auth, discoverGuard, async (req, res) => {
  try {
    const me = req.userData;
    if (!me) return res.status(404).json({ error: 'User not found' });
    if (me.banned) return res.status(403).json({ error: 'Account restricted' });
    if (!me.photos || me.photos.length < 1)
      return res.status(403).json({ error: 'Add at least one photo to start discovering people', code: 'NO_PHOTO' });

    const DAILY_LIMIT = me.premium ? 200 : 30;
    const swipedToday = await getTodaySwipeCountExact(req.user.id);
    if (swipedToday >= DAILY_LIMIT)
      return res.json({ limited: true, remaining: 0, profiles: [] });

    const { skill, intent, location, remote, interest, sort = 'relevance', radius, worldwide, limit, offset } = req.query;
    // The NetworkApp / NetworkMobile clients call this endpoint with no limit/offset at all and expect
    // everything up to the daily remaining in one response (they page purely client-side over that single
    // array) - that contract is preserved exactly: with no `limit`, the window is unbounded, same as before
    // this fix. The web app (DiscoverFeed) and the onboarding preview DO send limit/offset (`?limit=10&offset=N`,
    // `?limit=3`) and were silently ignored - every "page" was page 1, truncated only to the daily remaining.
    // Same clamp convention as the circles feed's limit parsing (parseInt || default, then clamp).
    const pageOffset = Math.max(parseInt(offset) || 0, 0);
    const pageLimit  = limit !== undefined ? Math.min(Math.max(parseInt(limit) || 10, 1), 50) : Infinity;

    // Location mode resolution: nearby(default)/remote/worldwide — resolved
    // before the DB batch below so the PREMIUM_REQUIRED short-circuit still
    // returns without running any exclusion/candidate queries, same as before.
    let radiusKm = null;
    if (worldwide !== 'true' && remote !== 'true' && me.lat != null && me.lng != null) {
      const _meLat = parseFloat(me.lat);
      const _meLng = parseFloat(me.lng);
      if (!isNaN(_meLat) && !isNaN(_meLng)) {
        if (radius) {
          const requested = parseInt(radius);
          if (!isNaN(requested) && requested < 200 && !me.premium) {
            return res.status(403).json({
              error: 'Exact location filter (under 200 km) requires Premium',
              code: 'PREMIUM_REQUIRED',
            });
          }
          radiusKm = !isNaN(requested) ? requested : 200;
        } else {
          radiusKm = 200;
        }
      }
    }

    // SECURITY: explicit field list — excludes email, password, otp_code, otp_expires_at, push_token
    // PII never enters application memory; cleanPublic() still applied before response
    const DISCOVER_FIELDS = [
      'id','name','bio','photos','location','lat','lng','remote',
      'intent','interests','skills','currently_exploring','working_on','interested_in',
      'trust_score','profile_score','is_profile_complete','premium',
      'banned','role','last_active','verification',
      'instagram','linkedin','website','created_at',
      'headline','profession',
    ];
    const candidatesWith = extra => supabase.from('users')
      .select([...DISCOVER_FIELDS, ...extra].join(','))
      .or('banned.is.null,banned.eq.false')
      .is('deleted_at', null)
      .eq('email_verified', true)
      // Locked spec: "active" BYN user = email_verified AND onboarding
      // complete. Without this, an abandoned/incomplete registration
      // (no name, no profile, never finished onboarding) could surface
      // in Discover as if it were a normal user.
      .eq('onboarding_stage', 'complete')
      .gte('trust_score', 10)
      .neq('id', req.user.id)
      .order('last_active', { ascending: false })
      .limit(200);
    // Companies are an extra: without migration 032 people are shown without them, not an empty Discover.
    const loadCandidates = async () => {
      const r = await candidatesWith(['company_name', 'company_public']);
      if (!isMissingSchema(r.error)) return r;
      console.error('[Discover] company columns missing, apply migration 032:', r.error.message);
      return candidatesWith([]);
    };

    // Exclusion sets (swipes/connections/blocks) and the candidate pool are
    // four independent queries — the candidate query doesn't depend on the
    // exclusion sets at all, only the in-memory .filter() below does — so
    // all four run concurrently instead of the candidate query waiting on
    // the exclusion queries to finish first.
    const [{ data: swipedData, error: swipedErr }, { data: connData, error: connErr }, { data: blockData, error: blockErr }, { data: allUsers, error: usersErr }] = await Promise.all([
      supabase.from('swipes').select('to_user, direction, created_at').eq('from_user', req.user.id),
      supabase.from('connections').select('user1, user2')
        .or(`user1.eq.${req.user.id},user2.eq.${req.user.id}`),
      supabase.from('blocks').select('from_user, to_user')
        .or(`from_user.eq.${req.user.id},to_user.eq.${req.user.id}`),
      loadCandidates(),
    ]);
    // A failed lookup is an outage, not "nobody here" (or nobody skipped, connected or blocked).
    const lookupErr = usersErr || swipedErr || connErr || blockErr;
    if (lookupErr) throw new Error(lookupErr.message);
    // Skipped long enough ago to be offered again, but only once nobody new is left (below).
    const againBefore = Date.now() - SKIP_AGAIN_DAYS * 24 * 3600 * 1000;
    const skippedBefore = new Set((swipedData || [])
      .filter(s => s.direction === 'left' && Date.parse(s.created_at) < againBefore).map(s => s.to_user));
    const swiped = new Set((swipedData || []).map(s => s.to_user).filter(id => !skippedBefore.has(id)));
    const connected = new Set((connData || [])
      .map(c => c.user1 === req.user.id ? c.user2 : c.user1));
    const blocked = new Set((blockData || [])
      .map(b => b.from_user === req.user.id ? b.to_user : b.from_user));

    const excluded = new Set([req.user.id, ...swiped, ...connected, ...blocked]);

    let candidates = (allUsers || []).filter(u => !excluded.has(u.id) && u.photos && u.photos.length > 0);

    // Apply filters
    if (skill)    candidates = candidates.filter(u => (u.skills||[]).some(s => s.toLowerCase().includes(skill.toLowerCase())));
    // A19b: resolve both sides onto the canonical slug before comparing - the web's own filter
    // chips (DiscoverFilters.tsx) send the Title-Case vocabulary, which onboarding never writes,
    // so an exact match here matched almost nobody. An unrecognised filter value falls back to the
    // previous exact-match behaviour (still an empty result for garbage input, not everyone).
    if (intent) {
      const wantIntentSlug = canonicalIntentSlug(intent);
      candidates = wantIntentSlug
        ? candidates.filter(u => canonicalIntentSlug(u.intent) === wantIntentSlug)
        : candidates.filter(u => u.intent === intent);
    }
    if (location) candidates = candidates.filter(u => (u.location||'').toLowerCase().includes(location.toLowerCase()));
    if (interest) candidates = candidates.filter(u => (u.interests||[]).some(s => s.toLowerCase().includes(interest.toLowerCase())));

    // GPS / location filter (3-mode)
    if (remote === 'true') {
      candidates = candidates.filter(u => u.remote);
    } else if (radiusKm != null) {
      const meLat = parseFloat(me.lat);
      const meLng = parseFloat(me.lng);
      candidates = candidates.filter(u => {
        if (u.lat == null || u.lng == null) return true;
        const uLat = parseFloat(u.lat);
        const uLng = parseFloat(u.lng);
        if (isNaN(uLat) || isNaN(uLng)) return true;
        return haversine(meLat, meLng, uLat, uLng) <= radiusKm;
      });
    }
    // worldwide: no location filter

    const unseen = candidates.filter(u => !skippedBefore.has(u.id));
    const showingAgain = unseen.length === 0 && candidates.length > 0;
    if (!showingAgain) candidates = unseen;

    // Batch-fetch works for all candidates
    const candidateIds = candidates.map(u => u.id);
    const worksMap = {};
    if (candidateIds.length > 0) {
      const { data: allWorks } = await supabase.from('works')
        .select('*').in('user_id', candidateIds);
      (allWorks || []).forEach(w => {
        if (!worksMap[w.user_id]) worksMap[w.user_id] = [];
        worksMap[w.user_id].push(w);
      });
    }

    const ACTIVE_BOOST = 8;
    const oneDayAgo    = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const remaining    = DAILY_LIMIT - swipedToday;

    let profiles = candidates.map(u => {
      const km = kmBetween(me, u);
      const isActive = !!(u.last_active && u.last_active >= oneDayAgo);
      const match = matchFields(me, u);
      return Object.assign({}, cleanPublic(u), match, {
        // The order people are shown in. Being around lately moves someone up but is no part of the match itself.
        rank:       match.matchScore + (isActive ? ACTIVE_BOOST : 0),
        works:      worksMap[u.id] || [],
        distance:   km === null ? null : Math.round(km),
        ...(showingAgain && { skipped_before: true }),
      });
    });
    // No relevance cut-off (2026-12-02). This used to drop everyone scoring 10 or less. With
    // matchScore's +5 base that meant: either side has no goal (intent) set and the candidate
    // wasn't active in the last 24h - e.g. older accounts, still real people in a network of a
    // few hundred. Low scores now just rank last (the sort below); the best matches still lead.

    if (sort === 'recent')        profiles.sort((a,b) => new Date(b.created_at) - new Date(a.created_at));
    else if (sort === 'distance') profiles.sort((a,b) => (a.distance ?? 9999) - (b.distance ?? 9999));
    else                          profiles.sort((a,b) => b.rank - a.rank);

    // The daily-remaining cap still bounds every page (unchanged); limit/offset then windows within it.
    const pageEnd = Math.min(pageOffset + pageLimit, remaining);
    profiles = profiles.slice(Math.min(pageOffset, remaining), pageEnd);
    res.json({ limited: false, remaining, profiles, daily_limit: DAILY_LIMIT });
  } catch(e) {
    console.error('Discover error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── DAILY SIGNAL ──
// Returns count of users active or created in the last 24h near the requesting user.
// Used by the Discover screen to show "X new founders in [city] today".
app.get('/api/discover/daily-signal', auth, async (req, res) => {
  try {
    // On a warm auth-cache hit req.userData is the narrow cached slice (id, banned, premium,
    // password_changed_at, deleted_at, role) - it never carries location / lat / lng. Reading
    // them off it made the same user get { count: N, city: "Pune" } when cold and
    // { count: 0, city: "" } when warm (the web app warms the cache with GET /api/me on every
    // page load). Fetch the current row instead, so the answer never depends on cache state
    // and reflects a location change at once. Only the fields this route needs.
    let me = req.userData;
    if (!me || me._cached) {
      const { data: fresh, error } = await supabase.from('users')
        .select('id, location, lat, lng').eq('id', req.user.id).maybeSingle();
      if (error) return res.status(503).json({ error: 'Service temporarily unavailable. Please retry' });
      if (!fresh) return res.status(404).json({ error: 'User not found' });
      me = fresh;
    }

    const since24h = new Date(Date.now() - 24 * 3600000).toISOString();
    const city = (me.location || '').trim();

    // Fetch users active or created in the last 24h (excluding self)
    const { data: recentUsers } = await supabase.from('users')
      .select('id, location, lat, lng')
      .neq('id', me.id)
      .eq('email_verified', true)
      .or(`last_active.gte.${since24h},created_at.gte.${since24h}`);

    if (!recentUsers || recentUsers.length === 0) return res.json({ count: 0, city });

    // Filter: same city string OR within 200km if coordinates available
    let count = 0;
    const meLat = parseFloat(me.lat);
    const meLng = parseFloat(me.lng);
    const hasCoords = !isNaN(meLat) && !isNaN(meLng);

    for (const u of recentUsers) {
      if (city && u.location && u.location.toLowerCase().includes(city.toLowerCase())) {
        count++;
        continue;
      }
      if (hasCoords && u.lat != null && u.lng != null) {
        const uLat = parseFloat(u.lat);
        const uLng = parseFloat(u.lng);
        if (!isNaN(uLat) && !isNaN(uLng) && haversine(meLat, meLng, uLat, uLng) <= 200) {
          count++;
        }
      }
    }

    res.json({ count, city });
  } catch (e) {
    console.error('[DailySignal] Error:', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── SEARCH ──
app.get('/api/search', auth, discoverGuard, async (req, res) => {
  try {
    const { q } = req.query;
    if (!q || q.trim().length < 2) return res.json([]);
    const term = q.trim().toLowerCase();
    // FIXED: Limit results to prevent memory issues
    // Only accounts Discover would also show: not banned, not soft-deleted, e-mail verified and
    // onboarding complete (the same filters as the Discover query). This used to filter on
    // `banned` alone, so search returned anonymised "Deleted User" rows, accounts that never
    // verified and accounts still mid-onboarding (42% of what it could return in production) -
    // and, because the 200-row limit is applied by the DATABASE before the name/interest
    // matching below, those ineligible rows also crowded real matches out of the window. So the
    // filters are in the query. A NULL flag or stage is not eligible (`eq` never matches NULL).
    const { data: allUsers } = await supabase.from('users')
      .select('*')
      .or('banned.is.null,banned.eq.false')
      .is('deleted_at', null)
      .eq('email_verified', true)
      .eq('onboarding_stage', 'complete')
      .neq('id', req.user.id)
      .limit(200);

    // Anyone the caller has blocked, or who has blocked the caller, is left out (see isBlockedEitherWay).
    const blockedIds = await blockedCounterparts(req.user.id);
    const results = (allUsers || []).filter(u => !blockedIds.has(u.id) && (
      (u.name||'').toLowerCase().includes(term) ||
      (u.interests||[]).some(i => i.toLowerCase().includes(term)) ||
      (u.skills||[]).some(s => s.toLowerCase().includes(term))
    )).slice(0, 20).map(u => cleanPublic(u));

    res.json(results);
  } catch(e) {
    console.error('Search error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── FIXED: SWIPE ──
// - Checks limit before insert
// - Handles duplicate swipes via manual check (add DB UNIQUE constraint for full safety)
// - Catches unique violation (23505) as fallback
app.post('/api/swipe', auth, activeGuard, profileGuard, trustGuard, async (req, res) => {
  try {
    const { targetId, direction } = req.body;
    if (!targetId || !['right','left'].includes(direction))
      return res.status(400).json({ error: 'Invalid swipe data' });
    if (targetId === req.user.id) return res.json({ ok: true });
    // The target must be a well-formed id of a live account (see isLiveTarget). Checked before
    // anything is counted or written, so a refused swipe consumes none of the daily limit.
    if (!isValidId(targetId)) return res.status(400).json({ error: 'Invalid user id' });
    const { data: target, error: targetErr } = await supabase.from('users')
      .select('id, banned, deleted_at').eq('id', targetId).maybeSingle();
    if (targetErr) throw targetErr;
    if (!isLiveTarget(target)) return res.status(404).json({ error: 'User not found' });
    // A block in either direction: the other party is "not found" (see isBlockedEitherWay).
    if (await isBlockedEitherWay(req.user.id, target.id)) return res.status(404).json({ error: 'User not found' });

    const swiper = req.userData;
    const SWIPE_LIMIT = swiper.premium ? 200 : 30;

    // Check daily limit — A20: right swipes only (see getTodaySwipeCountExact). A left swipe
    // (skip/pass) neither consumes this count below nor is gated by it.
    const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
    const { count: todayCount, error: countErr } = await supabase.from('swipes')
      .select('*', { count: 'exact', head: true })
      .eq('from_user', req.user.id)
      .eq('direction', 'right')
      .gte('created_at', todayStart.toISOString());

    if (countErr) throw countErr;
    if ((todayCount || 0) >= SWIPE_LIMIT)
      return res.status(429).json({ error: 'Daily swipe limit reached', limit: SWIPE_LIMIT, code: 'SWIPE_LIMIT' });

    // Check for existing swipe
    const { data: dupSwipe } = await supabase.from('swipes')
      .select('id, direction').eq('from_user', req.user.id).eq('to_user', targetId).maybeSingle();
    // Someone skipped earlier can still be liked; before, that was answered as a duplicate and lost.
    const changed = dupSwipe?.direction === 'left' && await decideAgain(req.user.id, targetId, direction);
    if (dupSwipe && !(changed && direction === 'right')) return res.json({ match: false, duplicate: true });

    // Insert swipe
    const { error: insertErr } = changed ? {} : await supabase.from('swipes').insert({
      from_user: req.user.id, to_user: targetId, direction, created_at: new Date().toISOString()
    });
    if (insertErr) {
      // Handle unique constraint violation if DB enforces UNIQUE(from_user, to_user)
      if (insertErr.code === '23505') {
        return res.json({ match: false, duplicate: true });
      }
      throw insertErr;
    }

    let match = false, connectionId = null;
    if (direction === 'right') {
      // Check if they already swiped right on me
      const { data: theirSwipe } = await supabase.from('swipes')
        .select('id').eq('from_user', targetId).eq('to_user', req.user.id).eq('direction', 'right').maybeSingle();
      if (theirSwipe) {
        const now = new Date();
        connectionId = uuidv4();
        // A21: two mutual matches racing (both sides swiped right within the same window) could
        // both reach here and both insert - connections has no unique constraint, so both used to
        // succeed, creating two rows for the same pair. connections_pair_uidx (migrations/024)
        // closes that: a second concurrent insert for the same pair, in EITHER order, hits 23505.
        let createdByMe = true;
        const { error: connErr } = await supabase.from('connections').insert({
          id: connectionId, user1: req.user.id, user2: targetId,
          created_at: now.toISOString(),
          expires_at: new Date(now.getTime() + 7*24*3600000).toISOString(),
          first_response_deadline: new Date(now.getTime() + 48*3600000).toISOString(),
          user1_responded: false, user2_responded: false,
          active: false, status: 'pending'
        });
        if (connErr) {
          // 23505 = unique_violation: other request won the race and already created
          // the connection. Fetch it so we can return the correct connectionId.
          if (connErr.code === '23505') {
            const { data: existing } = await supabase.from('connections')
              .select('id').or(`and(user1.eq.${req.user.id},user2.eq.${targetId}),and(user1.eq.${targetId},user2.eq.${req.user.id})`)
              .maybeSingle();
            if (existing) { connectionId = existing.id; createdByMe = false; } else throw connErr;
          } else throw connErr;
        }
        match = true;

        // Only the request that actually created the connection sends the match notifications -
        // the race loser (createdByMe === false) would otherwise send a second "You matched!" to
        // both users for the same match.
        if (createdByMe) {
          // Only the other person: this one is in the app and is shown the match by it. A device
          // notification as well covered the screen when matches came back to back.
          const { data: me2 } = await supabase.from('users').select('name').eq('id', req.user.id).maybeSingle();
          const myName = me2 ? me2.name : 'Someone';
          sendPush([targetId],    '🎉 New connection', `You and ${myName} are connected. Say hello.`, { screen: 'Chat', connectionId }).catch(()=>{});
          sendWebPush([targetId], '🎉 New connection', `You and ${myName} are connected. Say hello.`, { screen: 'Chat', connectionId }).catch(()=>{});
        }
      } else {
        sendLikeNotification(req.user.id, targetId).catch(() => {});
      }
    }
    res.json({ match, direction, connectionId });
  } catch(e) {
    console.error('Swipe error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── SKIP (left-swipe — persisted to DB, does not consume daily connect limit) ──
app.post('/api/skip', auth, async (req, res) => {
  try {
    const { targetId } = req.body;
    if (!targetId) return res.status(400).json({ error: 'targetId required' });
    if (targetId === req.user.id) return res.json({ ok: true });

    // Same target checks as POST /api/swipe: a well-formed id of a live account with no block in
    // either direction, one uniform 404 for everything else. This used to validate nothing, so a
    // skip against a nonexistent, banned, deleted or blocked id was stored as a swipe row.
    // Deliberately NO activeGuard / profileGuard / trustGuard chain (skip is a harmless left-swipe
    // that A10/A11 left ungated on purpose; the onboarding Discover preview may rely on it).
    if (!isValidId(targetId)) return res.status(400).json({ error: 'Invalid user id' });
    const { data: target, error: targetErr } = await supabase.from('users')
      .select('id, banned, deleted_at').eq('id', targetId).maybeSingle();
    if (targetErr) throw targetErr;
    if (!isLiveTarget(target)) return res.status(404).json({ error: 'User not found' });
    if (await isBlockedEitherWay(req.user.id, target.id)) return res.status(404).json({ error: 'User not found' });

    // Neither query's error may be dropped: a failed lookup or insert used to fall through to
    // `{ ok: true }`, so the client believed the skip was saved while nothing was stored and the
    // same profile came back in Discover. A 23505 is a concurrent duplicate skip - already stored.
    const { data: existing, error: existingErr } = await supabase.from('swipes')
      .select('id').eq('from_user', req.user.id).eq('to_user', targetId).maybeSingle();
    if (existingErr) throw existingErr;
    // Skipped again: the wait starts over. A like stays a like.
    if (existing) { await decideAgain(req.user.id, targetId, 'left'); return res.json({ ok: true }); }

    const { error: insertErr } = await supabase.from('swipes').insert({
      from_user: req.user.id, to_user: targetId, direction: 'left',
      created_at: new Date().toISOString(),
    });
    if (insertErr && insertErr.code !== '23505') throw insertErr;
    res.json({ ok: true });
  } catch(e) {
    console.error('Skip error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── CONNECT (direct right-swipe from profile page or card button) ──
app.post('/api/connect', auth, activeGuard, profileGuard, trustGuard, async (req, res) => {
  try {
    const { userId: targetId } = req.body;
    if (!targetId) return res.status(400).json({ error: 'userId required' });
    if (!isValidId(targetId)) return res.status(400).json({ error: 'Invalid user id' });
    if (targetId === req.user.id) return res.status(400).json({ error: 'Cannot connect with yourself' });

    const swiper = req.userData;
    const SWIPE_LIMIT = swiper.premium ? 200 : 30;
    const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);

    // These three checks are independent reads (daily limit / already-
    // connected / already-swiped) — none depends on another's result, so
    // running them sequentially was pure added latency. Measured live:
    // this endpoint took ~2.1-2.4s end to end against a ~0.8s single-query
    // baseline, consistent with the 5-6 sequential round trips this used
    // to make. Batching independent reads is the fix, not caching or
    // denormalizing anything — same queries, same results, just not
    // waiting for each one before starting the next.
    const [
      { count: todayCount, error: countErr },
      { data: existingConn },
      { data: dupSwipe },
      { data: target, error: targetErr },
      { data: blockRows, error: blockErr },
    ] = await Promise.all([
      // A20: right swipes only (see getTodaySwipeCountExact) — a prior skip must not eat into
      // the budget a direct connect enforces.
      supabase.from('swipes').select('*', { count: 'exact', head: true })
        .eq('from_user', req.user.id).eq('direction', 'right').gte('created_at', todayStart.toISOString()),
      supabase.from('connections').select('id')
        .or(`and(user1.eq.${req.user.id},user2.eq.${targetId}),and(user1.eq.${targetId},user2.eq.${req.user.id})`)
        .maybeSingle(),
      supabase.from('swipes').select('id, direction')
        .eq('from_user', req.user.id).eq('to_user', targetId).maybeSingle(),
      // The target must be a live account (see isLiveTarget). One more independent read in the
      // same batch. Judged FIRST below - before the limit and before the "already connected"
      // shortcut - so a banned or deleted target is a 404 even where a connection already exists.
      supabase.from('users').select('id, banned, deleted_at').eq('id', targetId).maybeSingle(),
      // ...and whether either side has blocked the other (see isBlockedEitherWay; targetId was
      // validated as a UUID above, so it is safe in the filter string). Judged with the target.
      supabase.from('blocks').select('id')
        .or(`and(from_user.eq.${req.user.id},to_user.eq.${targetId}),and(from_user.eq.${targetId},to_user.eq.${req.user.id})`).limit(1),
    ]);
    if (targetErr || blockErr) throw (targetErr || blockErr);
    if (!isLiveTarget(target) || (blockRows && blockRows.length)) return res.status(404).json({ error: 'User not found' });
    if (countErr) throw countErr;
    if ((todayCount || 0) >= SWIPE_LIMIT)
      return res.status(429).json({ error: 'Daily connection limit reached', limit: SWIPE_LIMIT, code: 'SWIPE_LIMIT' });
    if (existingConn) return res.json({ ok: true, match: true, connectionId: existingConn.id, duplicate: true });
    // Someone skipped earlier can still be liked, see POST /api/swipe.
    const changed = dupSwipe?.direction === 'left' && await decideAgain(req.user.id, targetId, 'right');
    if (dupSwipe && !changed) return res.json({ ok: true, match: false, duplicate: true });

    // A21: these two used to be batched via Promise.all, on the reasoning that they touch different
    // rows so there is "no ordering requirement between them" - true for THIS request's own data
    // dependency, but wrong for correctness: batching removed the happens-before relationship that
    // makes a genuine mutual match detectable at all. If both sides call /api/connect (or /api/swipe)
    // at nearly the same moment, their two theirSwipe checks could both run - and both find nothing -
    // BEFORE either side's own insert has committed, so BOTH requests conclude match:false and a real
    // mutual right-swipe is silently never turned into a connection. POST /api/swipe never had this
    // bug (it already inserts, then checks, in sequence) - matching that ordering here closes it.
    const { error: insertErr } = changed ? {} : await supabase.from('swipes').insert({
      from_user: req.user.id, to_user: targetId, direction: 'right',
      created_at: new Date().toISOString(),
    });
    if (insertErr) {
      if (insertErr.code === '23505') return res.json({ ok: true, match: false, duplicate: true });
      throw insertErr;
    }
    const { data: theirSwipe } = await supabase.from('swipes').select('id')
      .eq('from_user', targetId).eq('to_user', req.user.id).eq('direction', 'right').maybeSingle();

    let match = false, connectionId = null;
    if (theirSwipe) {
      const now = new Date();
      connectionId = uuidv4();
      // A21: same race as POST /api/swipe's match branch - see connections_pair_uidx (migrations/024).
      let createdByMe = true;
      const { error: connErr } = await supabase.from('connections').insert({
        id: connectionId, user1: req.user.id, user2: targetId,
        created_at: now.toISOString(),
        expires_at: new Date(now.getTime() + 7 * 24 * 3600000).toISOString(),
        first_response_deadline: new Date(now.getTime() + 48 * 3600000).toISOString(),
        user1_responded: false, user2_responded: false,
        active: false, status: 'pending',
      });
      if (connErr) {
        if (connErr.code === '23505') {
          const { data: existing } = await supabase.from('connections')
            .select('id').or(`and(user1.eq.${req.user.id},user2.eq.${targetId}),and(user1.eq.${targetId},user2.eq.${req.user.id})`)
            .maybeSingle();
          if (existing) { connectionId = existing.id; createdByMe = false; } else throw connErr;
        } else throw connErr;
      }
      match = true;

      // Only the request that actually created the connection notifies - see POST /api/swipe.
      if (createdByMe) {
        // Only the other person - see POST /api/swipe.
        const { data: me2 } = await supabase.from('users').select('name').eq('id', req.user.id).maybeSingle();
        const myName = me2 ? me2.name : 'Someone';
        sendPush([targetId],    '🎉 New connection', `You and ${myName} are connected. Say hello.`, { screen: 'Chat', connectionId }).catch(() => {});
        sendWebPush([targetId], '🎉 New connection', `You and ${myName} are connected. Say hello.`, { screen: 'Chat', connectionId }).catch(() => {});
      }
    } else {
      sendLikeNotification(req.user.id, targetId).catch(() => {});
    }

    res.json({ ok: true, match, connectionId });
  } catch(e) {
    console.error('Connect error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── CONNECTIONS ──
app.get('/api/connections', auth, async (req, res) => {
  try {
    const now = new Date();
    const { data: conns, error: connsErr } = await supabase.from('connections')
      .select('*')
      .or(`user1.eq.${req.user.id},user2.eq.${req.user.id}`);
    if (connsErr) throw connsErr; // an outage is not "no chats yet"

    // Show connections that are active OR not yet expired
    const active = (conns || []).filter(c => c.active || new Date(c.expires_at) > now);
    if (!active.length) return res.json([]);

    // Batch fetch other users
    const otherIds = active.map(c => c.user1 === req.user.id ? c.user2 : c.user1);
    // `is_online` / `is_recently_active` are NOT real columns on `users` —
    // confirmed against supabase_schema.sql and every migration. They were
    // in this select list, which makes the query itself error (PostgREST
    // rejects unknown columns) — and since the result was never checked for
    // `error`, it silently degraded to an empty user list, so EVERY match's
    // partner lookup failed and got dropped from the chat list. `last_active`
    // is the real column; both flags are computed below the same way
    // cleanPublic() already does for is_recently_active elsewhere.
    const CONNECTION_USER_FIELDS = [
      'id','name','photos','location','headline',
      'intent','interests','skills','currently_exploring','working_on',
      'trust_score','profile_score','is_profile_complete','premium',
      'banned','role','last_active','verification',
      'instagram','linkedin','website','created_at',
    ].join(',');
    const { data: otherUsersRaw, error: otherUsersErr } = await supabase.from('users').select(CONNECTION_USER_FIELDS).in('id', otherIds);
    if (otherUsersErr) console.error('[connections] other-users lookup failed:', otherUsersErr);
    const otherUsers = (otherUsersRaw || []).map(u => ({
      ...u,
      is_online: !!(u.last_active && (Date.now() - new Date(u.last_active).getTime()) < 5 * 60 * 1000),
      is_recently_active: !!(u.last_active && (Date.now() - new Date(u.last_active).getTime()) < 30 * 60 * 1000),
    }));
    const userMap = Object.fromEntries(otherUsers.map(u => [u.id, u]));

    // Diagnostic only — previously a connection whose other-party lookup
    // came back empty was silently dropped from the response with zero
    // trace anywhere. If this ever fires, it tells us definitively whether
    // it's a missing/deleted user row vs. something else.
    const missingOtherIds = [...new Set(otherIds)].filter(id => !userMap[id]);
    if (missingOtherIds.length) {
      console.error('[connections] other-user lookup missing for id(s):', missingOtherIds, 'requested by', req.user.id);
    }

    // Fetch only the last message and count per connection (no full message history load)
    const connIds = active.map(c => c.id);
    const lastMsgMap    = {};
    const msgCountMap   = {};
    const unreadCountMap = {};
    const prioritySet   = new Set();
    if (connIds.length > 0) {
      // Real unread count per connection: messages from the other party sent
      // after MY last-read watermark on that connection (falls back to "since
      // forever" if the watermark column doesn't exist yet / was never set —
      // migrations/014_connection_read_state.sql). Previously `unread_count`
      // was always 0 or 1 ("is the last message not mine") and never cleared
      // on read, only on reply — see docs/matching-chat-audit-2026-08-14.md,
      // findings #1 and #3.
      const [lastMsgResults, { data: priMsgs }, unreadResults, ...countResults] = await Promise.all([
        Promise.all(connIds.map(cid =>
          supabase.from('messages')
            .select('*')
            .eq('connection_id', cid)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle()
            .then(r => r.data)
        )),
        supabase.from('priority_msgs')
          .select('from_user')
          .eq('to_user', req.user.id)
          .in('from_user', otherIds)
          .eq('read', false),
        Promise.all(active.map(c => {
          const myReadAt = (c.user1 === req.user.id ? c.user1_last_read_at : c.user2_last_read_at) || '1970-01-01T00:00:00.000Z';
          return supabase.from('messages')
            .select('*', { count: 'exact', head: true })
            .eq('connection_id', c.id)
            .neq('sender_id', req.user.id)
            .gt('created_at', myReadAt)
            .then(r => r.count || 0);
        })),
        ...connIds.map(cid =>
          supabase.from('messages')
            .select('*', { count: 'exact', head: true })
            .eq('connection_id', cid)
        ),
      ]);

      lastMsgResults.forEach((m, i) => {
        if (m) lastMsgMap[connIds[i]] = m;
      });
      connIds.forEach((cid, i) => {
        msgCountMap[cid] = countResults[i]?.count || 0;
        unreadCountMap[cid] = unreadResults[i] || 0;
      });
      (priMsgs || []).forEach(p => prioritySet.add(p.from_user));
    }

    // No longer drops a connection just because the other-party lookup came
    // back empty — it's still returned, with user:null, so the frontend can
    // show it as "unavailable" instead of the connection disappearing with
    // no trace. See the diagnostic log above for why the lookup is empty.
    const result = active.map(c => {
      const otherId  = c.user1 === req.user.id ? c.user2 : c.user1;
      const other    = userMap[otherId];
      const lastMsg  = lastMsgMap[c.id] ? mapMessage(lastMsgMap[c.id]) : null;
      const hoursLeft = c.active ? null : Math.max(0, Math.round((new Date(c.expires_at) - now) / 3600000));
      return {
        connection: c, user: other ? cleanPublic(other) : null,
        lastMessage: lastMsg, hoursLeft, active: !!c.active,
        msgCount: msgCountMap[c.id] || 0,
        unread_count: unreadCountMap[c.id] || 0,
        is_priority: prioritySet.has(otherId),
      };
    });
    res.json(result);
  } catch(e) {
    console.error('Connections error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── CONNECTION DETAIL ──
app.get('/api/connections/:connId', auth, async (req, res) => {
  try {
    const now = new Date();
    const { data: conn, error: connErr } = await supabase.from('connections')
      .select('*').eq('id', req.params.connId).maybeSingle();
    if (connErr) throw connErr;
    if (!conn || (conn.user1 !== req.user.id && conn.user2 !== req.user.id))
      return res.status(403).json({ error: 'Access denied' });

    const otherId = conn.user1 === req.user.id ? conn.user2 : conn.user1;
    // Same real-count logic as GET /api/connections — see the comment there.
    const myReadAt = (conn.user1 === req.user.id ? conn.user1_last_read_at : conn.user2_last_read_at) || '1970-01-01T00:00:00.000Z';
    // getIcebreakers reads the CALLER's working_on / currently_exploring / location / skills / interests /
    // intent. On a warm auth-cache hit req.userData is the narrow cached slice with none of them, and the
    // caller silently got the generic chips instead of the personalised ones - so fetch the current row
    // (alongside the other reads, so it adds no round trip) when the cache is warm.
    const meNeedsFetch = !req.userData || req.userData._cached;
    const [{ data: other, error: otherErr }, { data: lastMsgRow },{ data: priMsgs }, { count: unreadCount }, meResult] = await Promise.all([
      supabase.from('users').select('*').eq('id', otherId).maybeSingle(),
      supabase.from('messages').select('*').eq('connection_id', conn.id)
        .order('created_at', { ascending: false }).limit(1).maybeSingle(),
      supabase.from('priority_msgs').select('from_user')
        .eq('to_user', req.user.id).eq('from_user', otherId).eq('read', false),
      supabase.from('messages').select('*', { count: 'exact', head: true })
        .eq('connection_id', conn.id).neq('sender_id', req.user.id).gt('created_at', myReadAt),
      meNeedsFetch
        ? supabase.from('users').select('id, working_on, currently_exploring, location, skills, interests, intent')
            .eq('id', req.user.id).maybeSingle()
        : Promise.resolve({ data: req.userData }),
    ]);
    if (otherErr) throw otherErr;
    if (!other) return res.status(404).json({ error: 'User not found' });
    // The chips are decoration: if the caller's row cannot be read, say so and fall back to the generic
    // set (getIcebreakers' own answer for a missing caller) rather than failing the whole conversation view.
    if (meResult.error) console.error('[connection detail] caller lookup for ice-breakers failed:', meResult.error.message);
    const me = meResult.error ? null : meResult.data;

    const lastMsg = lastMsgRow ? mapMessage(lastMsgRow) : null;
    const hoursLeft = conn.active ? null : Math.max(0, Math.round((new Date(conn.expires_at) - now) / 3600000));
    const unread_count = unreadCount || 0;
    // Personalized ice-breakers, only emitted here (not on the /api/connections
    // list) since chips render only in one conversation's empty state.
    // getIcebreakers reads raw fields off `other` and the caller's row (`me`); the
    // response still ships the cleanPublic'd user object below, unchanged.
    res.json({
      connection: conn,
      user: cleanPublic(other),
      lastMessage: lastMsg,
      hoursLeft,
      active: !!conn.active,
      msgCount: 0,
      unread_count,
      is_priority: (priMsgs || []).length > 0,
      icebreakers: getIcebreakers(me, other),
    });
  } catch(e) {
    console.error('Connection detail error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// The messages of one chat ('connection_id') or from one person ('sender_id'), with the pictures sent in them.
// The addresses are read first: once the rows are gone nothing would know which files to remove.
async function deleteMessages(column, id) {
  const { data: rows, error: findErr } = await supabase.from('messages').select('image').eq(column, id).not('image', 'is', null);
  if (findErr && !isMissingSchema(findErr)) throw findErr; // without migration 033 there are no pictures
  const { error } = await supabase.from('messages').delete().eq(column, id);
  if (error) throw error;
  await Promise.allSettled((rows || []).map(m => deleteChatPicture(m.image)));
}

// Everything two people had together, for both of them. The connection goes last, so a retry after a failure
// still finds it and finishes the job.
async function deleteConversation(connId) {
  await deleteMessages('connection_id', connId);
  // Contact-sharing grants live on the conversation: with it gone, nothing stays disclosed.
  const { error: crErr } = await supabase.from('contact_requests').delete().eq('connection_id', connId);
  if (crErr) throw crErr;
  const { error: connErr } = await supabase.from('connections').delete().eq('id', connId);
  if (connErr) throw connErr;
}

// ── UNMATCH: end a connection and delete its chat, without blocking ──
app.delete('/api/connections/:connId', auth, async (req, res) => {
  try {
    const { data: conn, error: connErr } = await supabase.from('connections')
      .select('id, user1, user2').eq('id', req.params.connId).maybeSingle();
    if (connErr) throw connErr;
    if (!conn || (conn.user1 !== req.user.id && conn.user2 !== req.user.id))
      return res.status(404).json({ error: 'This chat is no longer available.' });

    // Both likes become skips, so an old like can't match them again by itself and neither is shown the
    // other in Discover until SKIP_AGAIN_DAYS have passed and nobody new is left.
    const { error: swipeErr } = await supabase.from('swipes')
      .update({ direction: 'left', created_at: new Date().toISOString() })
      .or(`and(from_user.eq.${conn.user1},to_user.eq.${conn.user2}),and(from_user.eq.${conn.user2},to_user.eq.${conn.user1})`);
    if (swipeErr) throw swipeErr;
    await deleteConversation(conn.id);
    res.json({ ok: true });
  } catch(e) {
    console.error('Unmatch error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── WHY NOW: the seven-day match insight (why-now.js, migrations/029_why_now.sql) ──
// Nothing runs when a match is made. The insight is put together here, when one of the two members opens
// the match, and is never stored. Only daily totals are kept (insight_daily_totals): no user ids, so none
// of this may be logged per user either.
const whyNowLimiter = rateLimit({ windowMs: 60*1000, max: 60, message: { error: 'Slow down' } });
const WHY_NOW_USER_FIELDS = 'id, name, email, created_at, banned, deleted_at, intent, interests, working_on, currently_exploring, interested_in, '
  + 'right_now, can_help, company_name, company_website, company_update';
// "That table, column or function isn't there" - migration 029 has not been applied.
const isMissingSchema = e => ['PGRST202', 'PGRST204', 'PGRST205', '42P01', '42703', '42883'].includes(e?.code);

function countWhyNow(metric) {
  supabase.rpc('why_now_count', { p_metric: metric })
    .then(({ error }) => { if (error) console.error('[WhyNow] count failed:', error.message); }, e => console.error('[WhyNow] count failed:', e.message));
}

// Checks that the viewer may see this match's insight and builds it.
// -> { status, error } when refused, { expired, askOutcome } outside the window, else { insight, them }.
async function loadInsight(connId, viewerId) {
  const { data: conn, error: connErr } = await supabase.from('connections')
    .select('id, user1, user2, created_at').eq('id', connId).maybeSingle();
  if (connErr) throw connErr;
  if (!conn || (conn.user1 !== viewerId && conn.user2 !== viewerId)) return { status: 403, error: 'Access denied' };
  const otherId = conn.user1 === viewerId ? conn.user2 : conn.user1;

  const [blocked, usersRes, intentsRes, reportsRes] = await Promise.all([
    isBlockedEitherWay(viewerId, otherId),
    supabase.from('users').select(WHY_NOW_USER_FIELDS).in('id', [viewerId, otherId]),
    supabase.from('user_intents').select('user_id, intent, created_at').in('user_id', [viewerId, otherId])
      .order('created_at', { ascending: false }).order('intent', { ascending: true }),
    supabase.from('insight_reports').select('line_kind').eq('reporter_id', viewerId).eq('about_id', otherId),
  ]);
  for (const r of [usersRes, intentsRes, reportsRes]) if (r.error) throw r.error;
  const me = usersRes.data.find(u => u.id === viewerId), them = usersRes.data.find(u => u.id === otherId);
  if (blocked || !me || !isLiveTarget(them)) return { status: 403, error: 'Access denied' };
  // Decided by the viewer alone: a trial member sees insights on every match, whoever it is with.
  if (!whyNowOnFor(me)) return { status: 404, error: 'Not found' };

  const now = Date.now();
  const { live, askOutcome } = whyNow.insightWindow(conn.created_at, now);
  if (!live) return { expired: true, askOutcome };
  const goalOf = u => whyNow.resolveGoal(u.intent, intentsRes.data.filter(i => i.user_id === u.id).map(i => i.intent), canonicalIntentSlug);
  return { them, insight: whyNow.buildInsight({ me, them, myGoal: goalOf(me), theirGoal: goalOf(them), matchedAt: conn.created_at, now,
    hidden: reportsRes.data.map(r => r.line_kind) }) };
}

app.get('/api/connections/:connId/insight', whyNowLimiter, auth, async (req, res) => {
  try {
    if (!WHY_NOW_ENABLED) return res.status(404).json({ error: 'Not found' });
    const r = await loadInsight(req.params.connId, req.user.id);
    if (r.error) return res.status(r.status).json({ error: r.error });
    res.setHeader('Cache-Control', 'private, no-store');
    if (r.expired) return res.json({ insight: null, ask_outcome: r.askOutcome });
    // `seen=1`: this device has already shown it once, so opening it again isn't another showing.
    if (req.query.seen !== '1') countWhyNow('insight_shown');
    res.json({ insight: r.insight, ask_outcome: false });
  } catch(e) {
    console.error('Insight error:', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// "This isn't right". Answers with the insight as it now reads for this member, without the reported line.
app.post('/api/connections/:connId/insight/report', whyNowLimiter, auth, async (req, res) => {
  try {
    if (!WHY_NOW_ENABLED) return res.status(404).json({ error: 'Not found' });
    const { kind, reason } = req.body || {};
    if (!whyNow.REPORT_KINDS.includes(kind) || !whyNow.REPORT_REASONS.includes(reason)) {
      return res.status(400).json({ error: 'Choose what isn\'t right' });
    }
    const before = await loadInsight(req.params.connId, req.user.id);
    if (before.error) return res.status(before.status).json({ error: before.error });
    if (before.expired) return res.status(400).json({ error: 'This insight has expired' });
    const { error: insErr } = await supabase.from('insight_reports').insert({
      reporter_id: req.user.id, about_id: before.them.id, line_kind: kind, reason,
      company_domain: kind === 'company' ? whyNow.domainOf(before.them.company_website) : null,
    });
    // 23505: already reported. The member's wish is the same, so answer as if it were the first time.
    if (insErr && insErr.code !== '23505') throw insErr;
    if (!insErr) countWhyNow('line_reported');
    const after = await loadInsight(req.params.connId, req.user.id);
    res.json({ ok: true, insight: after.insight || null });
  } catch(e) {
    console.error('Insight report error:', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Adds one to a daily total. The member is authenticated but not recorded.
app.post('/api/why-now/count', whyNowLimiter, auth, (req, res) => {
  if (!WHY_NOW_ENABLED) return res.status(404).json({ error: 'Not found' });
  const metric = req.body?.metric;
  if (!whyNow.CLIENT_METRICS.includes(metric)) return res.status(400).json({ error: 'Unknown metric' });
  countWhyNow(metric);
  res.json({ ok: true });
});

// Part of all three account-deletion paths, and run whatever the flag says, so data collected while it was on
// is still erased after it is turned off. Kept out of anonymizeUser() because these columns only exist once
// migration 029 is applied, and an unknown column there would make every account deletion fail.
// Returns false (after logging) if anything may be left behind; the caller must then stop.
async function clearWhyNowData(id) {
  const [{ error: userErr }, { error: privateErr }, { error: reportErr }, { error: workErr }] = await Promise.all([
    supabase.from('users').update({ right_now: null, can_help: null, company_name: null, company_website: null,
      careers_url: null, company_update: null }).eq('id', id),
    // On its own: before migration 031 this fails as a missing column, which must not stop the line above.
    supabase.from('users').update({ birth_date: null, gender: null }).eq('id', id),
    supabase.from('insight_reports').delete().or(`reporter_id.eq.${id},about_id.eq.${id}`),
    // Not in anonymizeUser() either, and so they used to stay after an account was deleted (found 2026-12-30).
    supabase.from('users').update({ profession: null, industry: null, experience_level: null, twitter: null, github: null, portfolio: null }).eq('id', id),
  ]);
  const failed = [userErr, privateErr, reportErr, workErr].filter(e => e && !isMissingSchema(e));
  failed.forEach(e => console.error(`[account deletion] Why Now cleanup FAILED for ${id}:`, e.message));
  return failed.length === 0;
}

// Account deletion (all three paths): erases what the member wrote in Circles, including the copies of it in
// their own notifications. The emptied rows stay, hidden like every post of a deleted account: deleting them
// would cascade to circle_post_reports (migration 018), and reports are kept as evidence. revoked_at makes a
// public post's address answer 410 (gone). Returns false (after logging) if anything may be left; the caller
// must then stop.
async function eraseCirclePosts(id) {
  const steps = [
    () => supabase.from('circle_posts').update({ revoked_at: new Date().toISOString() }).eq('user_id', id).not('indexed_at', 'is', null),
    () => supabase.from('circle_posts').update({ text: '', tags: [], structured_meta: {}, links: [], public_excerpt: null,
      public_opt_in: false, public_opt_in_at: null, indexed_at: null }).eq('user_id', id),
    () => supabase.from('notifications').update({ ref_text: null }).eq('user_id', id),
  ];
  for (const step of steps) {
    const { error } = await step();
    // A database without the table has nothing to erase. A missing column is a failure: the text would stay.
    if (error && !['PGRST205', '42P01'].includes(error.code)) {
      console.error(`[account deletion] Circle posts cleanup FAILED for ${id}:`, error.message);
      return false;
    }
  }
  return true;
}

// The one daily job (see why_now_daily in the migration). Also runs with the flag off, so reports still expire.
async function runWhyNowDaily() {
  try {
    const { error } = await supabase.rpc('why_now_daily');
    if (error && !isMissingSchema(error)) console.error('[WhyNow] daily job failed:', error.message);
  } catch (e) {
    console.error('[WhyNow] daily job failed:', e.message);
  }
}

// ── GET MESSAGES ──
app.get('/api/messages/:connId', auth, async (req, res) => {
  try {
    const { data: conn, error: connErr } = await supabase.from('connections')
      .select('*').eq('id', req.params.connId).maybeSingle();
    if (connErr) throw connErr;
    if (!conn || (conn.user1 !== req.user.id && conn.user2 !== req.user.id))
      return res.status(403).json({ error: 'Access denied' });

    // The database hands out at most 1000 rows, so ask for the newest: oldest first, a long chat stopped
    // showing anything new. A failed read is an error, never an empty chat.
    const { data: msgs, error: msgsErr } = await supabase.from('messages')
      .select('*').eq('connection_id', req.params.connId).order('created_at', { ascending: false }).limit(1000);
    if (msgsErr) throw msgsErr;
    msgs.reverse();

    // Viewing the thread clears its unread state for this user — previously
    // there was no "read" concept at all for regular messages, so the chat
    // list's unread indicator never cleared just from reading, only from
    // replying. See docs/matching-chat-audit-2026-08-14.md, finding #1.
    // Requires migrations/014_connection_read_state.sql; if not yet applied,
    // this update errors harmlessly (unknown column) and is only logged —
    // it never blocks the actual message fetch below.
    const readCol = conn.user1 === req.user.id ? 'user1_last_read_at' : 'user2_last_read_at';
    const { error: readErr } = await supabase.from('connections')
      .update({ [readCol]: new Date().toISOString() }).eq('id', conn.id);
    if (readErr) console.error('[messages] failed to update last_read_at (has migration 014 run?):', readErr.message);

    res.json(msgs.map(mapMessage));
  } catch(e) {
    console.error('Get messages error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── FIXED: SEND MESSAGE ──
// - Properly handles null avg_reply_minutes to prevent NaN
// - Better error handling in background tracking
// Runs before the body is read, so nobody outside a chat can store a file through it.
async function openChatOnly(req, res, next) {
  try {
    const { data: conn, error } = await supabase.from('connections')
      .select('*').eq('id', req.params.connId).maybeSingle();
    if (error) throw error;
    if (!conn || (conn.user1 !== req.user.id && conn.user2 !== req.user.id))
      return res.status(403).json({ error: 'Access denied' });
    if (!conn.active && new Date(conn.expires_at) < new Date())
      return res.status(400).json({ error: 'Connection expired' });
    req.conn = conn;
    next();
  } catch(e) {
    console.error('Send message error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
}

app.post('/api/messages/:connId', msgLimiter, auth, openChatOnly, async (req, res) => {
  const text = req.body?.text;
  // BUG FIX 5: Enforce max message length to prevent storage bloat and client crashes
  if (typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'Text required' });
  if (text.trim().length > 2000) return res.status(400).json({ error: 'Message too long (max 2000 characters)' });
  await deliverMessage(req, res, { text: text.trim() });
});

// A picture is a message of its own. Its text is what chat lists, notifications and older apps show.
const PICTURES_PER_DAY = 30;
async function picturesLeftToday(req, res, next) {
  try {
    const { count, error } = await supabase.from('messages').select('id', { count: 'exact', head: true })
      .eq('sender_id', req.user.id).not('image', 'is', null).gte('created_at', new Date(Date.now() - 24*3600000).toISOString());
    if (error) throw error;
    if (count >= PICTURES_PER_DAY) return res.status(429).json({ error: `You have sent ${PICTURES_PER_DAY} pictures in the last day, which is the most for now.` });
    next();
  } catch(e) {
    console.error('Send picture error:', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
}

app.post('/api/messages/:connId/picture', uploadLimiter, auth, openChatOnly, picturesLeftToday, uploadChatPicture.single('picture'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Choose a picture to send' });
  const image = getFileUrl(req.file);
  if (!(await deliverMessage(req, res, { text: '📷 Photo', image }))) await deleteChatPicture(image);
});

// The picture itself, for the two people in the chat and nobody else. Once the chat is gone, so is this.
app.get('/api/messages/:connId/picture/:messageId', auth, async (req, res) => {
  try {
    const [{ data: conn, error: connErr }, { data: msg, error: msgErr }] = await Promise.all([
      supabase.from('connections').select('user1, user2').eq('id', req.params.connId).maybeSingle(),
      supabase.from('messages').select('image').eq('id', req.params.messageId).eq('connection_id', req.params.connId).maybeSingle(),
    ]);
    if (connErr || msgErr) throw connErr || msgErr;
    if (!conn || (conn.user1 !== req.user.id && conn.user2 !== req.user.id) || !msg?.image)
      return res.status(404).json({ error: 'Not found' });
    res.set({ 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
    if (!USE_CLOUDINARY) return res.sendFile(path.join(__dirname, 'public/uploads', path.basename(msg.image)));
    if (!msg.image.startsWith(`https://res.cloudinary.com/${process.env.CLOUDINARY_CLOUD_NAME}/image/authenticated/`)) throw new Error('unexpected picture address');
    // ?size=small: what the chat itself shows. The whole picture is only fetched when someone opens it.
    const address = req.query.size === 'small'
      ? cloudinary.url(chatPictureId(msg.image), { type: 'authenticated', sign_url: true, secure: true, format: 'jpg', transformation: [{ width: 660, height: 780, crop: 'fill', quality: 'auto' }] })
      : msg.image;
    const file = await fetch(address, { redirect: 'error', signal: AbortSignal.timeout(15000) });
    const type = file.headers.get('content-type') || '';
    if (!file.ok || !/^image\/(jpeg|png|webp)$/.test(type)) throw new Error(`picture answered ${file.status} ${type}`);
    res.type(type).send(Buffer.from(await file.arrayBuffer()));
  } catch(e) {
    console.error('Chat picture error:', e.message);
    if (!res.headersSent) res.set('Cache-Control', 'no-store').status(500).json({ error: 'Internal server error' });
  }
});

// Saves the message, tells the other person and answers the request. True once it is saved.
async function deliverMessage(req, res, content) {
  const conn = req.conn, text = content.text;
  let saved = false;
  try {
    // Insert message. It goes first: a message that was not stored must not count as a reply.
    const msgId = uuidv4();
    const now   = new Date().toISOString();
    const { error: insertErr } = await supabase.from('messages').insert({
      id: msgId, connection_id: conn.id, sender_id: req.user.id, ...content, created_at: now
    });
    if (insertErr) throw insertErr;
    saved = true;

    // Track per-user responses; if both replied → mark active
    const connUpdates = {};
    if (req.user.id === conn.user1 && !conn.user1_responded) connUpdates.user1_responded = true;
    if (req.user.id === conn.user2 && !conn.user2_responded) connUpdates.user2_responded = true;
    const willBeActive = (conn.user1_responded || connUpdates.user1_responded) &&
                         (conn.user2_responded || connUpdates.user2_responded) && !conn.active;
    if (willBeActive) connUpdates.active = true;
    if (Object.keys(connUpdates).length > 0) {
      await supabase.from('connections').update(connUpdates).eq('id', conn.id);
    }

    // FIXED: Non-blocking reply tracking with null-safety
    (async () => {
      try {
        const sender = req.userData;
        if (!sender) return;

        const recipientId = conn.user1 === req.user.id ? conn.user2 : conn.user1;
        const { data: prevMsgs } = await supabase.from('messages')
          .select('created_at').eq('connection_id', conn.id).eq('sender_id', recipientId)
          .order('created_at', { ascending: false }).limit(1);

        const senderUpdates = {};
        if (prevMsgs && prevMsgs.length > 0) {
          const replyMs  = Date.now() - new Date(prevMsgs[0].created_at).getTime();
          const replyMin = Math.max(0, Math.round(replyMs / 60000));
          // The running average is folded into the STORED reply_count / avg_reply_minutes. On a warm
          // auth-cache hit req.userData is the narrow cached slice, which carries neither, so both read
          // as 0 and this wrote back a count of 1 and the average of just this one reply - overwriting
          // the sender's real history on every reply. Read the current values instead (only here, where
          // they are needed - a message that is not a reply pays nothing). If that read fails, throw:
          // writing a from-zero figure over the stored one is worse than skipping this update.
          let stored = sender;
          if (sender._cached) {
            const { data: fresh, error: statsErr } = await supabase.from('users')
              .select('reply_count, avg_reply_minutes').eq('id', req.user.id).maybeSingle();
            if (statsErr) throw statsErr;
            stored = fresh;
          }
          if (stored) {
            const prev  = stored.avg_reply_minutes || 0;
            const count = stored.reply_count || 0;
            senderUpdates.avg_reply_minutes = Math.round((prev * count + replyMin) / (count + 1));
            senderUpdates.reply_count = count + 1;
          }
        }

        // Response rate
        const { data: senderConns } = await supabase.from('connections')
          .select('id').or(`user1.eq.${req.user.id},user2.eq.${req.user.id}`);
        if (senderConns && senderConns.length > 0) {
          const { data: repliedMsgs } = await supabase.from('messages')
            .select('connection_id').in('connection_id', senderConns.map(c => c.id))
            .eq('sender_id', req.user.id);
          const repliedSet = new Set((repliedMsgs || []).map(m => m.connection_id));
          senderUpdates.response_rate = Math.round(repliedSet.size / senderConns.length * 100);
        }
        if (Object.keys(senderUpdates).length > 0) {
          await supabase.from('users').update(senderUpdates).eq('id', req.user.id);
        }
      } catch(e) {
        console.error('Reply tracking error:', e);
      }
    })();

    // Notify recipient
    const recipientId = conn.user1 === req.user.id ? conn.user2 : conn.user1;
    const { data: senderUser } = await supabase.from('users').select('name').eq('id', req.user.id).maybeSingle();
    const senderName = senderUser ? senderUser.name : 'Someone';
    const preview    = text.slice(0, 60) + (text.length > 60 ? '…' : '');
    sendPush([recipientId], `💬 ${senderName}`, preview, { screen: 'ChatDetail', connectionId: conn.id }).catch(()=>{});
    sendWebPush([recipientId], `💬 ${senderName}`, preview, { screen: 'ChatDetail', connectionId: conn.id }).catch(()=>{});

    res.json(mapMessage({ id: msgId, connection_id: conn.id, sender_id: req.user.id, ...content, created_at: now }));
  } catch(e) {
    console.error('Send message error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
  return saved;
}

// ── FEEDBACK / SUPPORT ──
app.post('/api/feedback', auth, feedbackLimiter, async (req, res) => {
  try {
    const { category, message } = req.body;
    if (!message || message.trim().length < 5)
      return res.status(400).json({ error: 'Message too short' });
    const trimmedMessage = message.trim().slice(0, 1000);
    const { data: inserted, error: insertErr } = await supabase.from('feedback').insert({
      user_id: req.user.id,
      category: category || 'General Feedback',
      message: trimmedMessage,
      created_at: new Date().toISOString(),
    }).select().single();
    if (insertErr) throw new Error(insertErr.message);

    // Slack customer-intelligence ping — fired only after the row above is
    // confirmed persisted (insertErr checked), same non-blocking shape as
    // every other Slack/email/push side-effect in this file: not awaited,
    // errors only logged, never affects the response below. req.user is
    // the full row the `auth` middleware already fetched — no extra query
    // for name/email. Page comes from the Referer header (no frontend
    // change needed) since the widget doesn't send one.
    const refererPath = (() => {
      try { return new URL(req.headers['referer'] || '').pathname || null; }
      catch { return null; }
    })();
    notifySlackFeedback({
      id: inserted?.id,
      category,
      message: trimmedMessage,
      user: req.user,
      page: refererPath,
      createdAt: inserted?.created_at,
    }).catch(e => console.error('[slack] feedback notify failed:', e.message));

    res.json({ ok: true });
  } catch(e) {
    console.error('Feedback error:', e);
    res.status(500).json({ error: 'Could not save feedback' });
  }
});

// ── FIXED: PRIORITY MESSAGE ──
// Uses stricter URL regex to avoid false positives
app.post('/api/priority-message', auth, async (req, res) => {
  try {
    const { targetId, text } = req.body;
    if (!targetId || !text) return res.status(400).json({ error: 'targetId and text required' });
    // BUG FIX 6: Enforce max priority message length
    if (text.trim().length > 500) return res.status(400).json({ error: 'Priority message too long (max 500 characters)' });

    const { data: sender } = await supabase.from('users')
      .select('*').eq('id', req.user.id).maybeSingle();
    if (!sender) return res.status(404).json({ error: 'Not found' });
    sender.premium = isPremiumActive(sender); // independent fetch, bypasses auth()/req.userData — normalize here too

    const { data: target } = await supabase.from('users')
      .select('id').eq('id', targetId).maybeSingle();
    if (!target) return res.status(404).json({ error: 'Recipient not found' });
    // A block in either direction: same answer as a nonexistent recipient, before the monthly
    // quota is read or anything is stored (target.id comes from the database, so it is safe in the filter).
    if (await isBlockedEitherWay(req.user.id, target.id)) return res.status(404).json({ error: 'Recipient not found' });

    const month = thisMonthKey();
    const limit = sender.premium ? 20 : 3;

    // FIXED: Stricter URL regex
    const STRICT_URL_PATTERN = /https?:\/\/[a-zA-Z0-9][-a-zA-Z0-9]*\.[a-zA-Z]{2,}(\/[^\s]*)?/gi;
    const cleanText = text.trim().replace(STRICT_URL_PATTERN, '[link removed]');

    // A21: the monthly-quota check, the duplicate-recipient check and the insert used to be three
    // separate REST calls with nothing serializing them - a burst of concurrent requests could each
    // read the same under-the-limit count (or the same "no duplicate yet" state) before any of them
    // committed. process_priority_message (migrations/024) does all three atomically in one
    // transaction, serialized per (sender, month) by an advisory lock. Fails closed if the migration
    // has not been applied yet - nothing is sent, not "sent without the check".
    const { data: result, error: rpcErr } = await supabase.rpc('process_priority_message', {
      p_from_user: req.user.id, p_to_user: targetId, p_text: cleanText, p_month: month, p_limit: limit,
    });
    if (rpcErr) {
      console.error('[priority-message] process_priority_message failed (has migrations/024 been applied?):', rpcErr.message);
      return res.status(503).json({ error: 'Service temporarily unavailable. Please retry' });
    }
    if (result.outcome === 'limit_reached')
      return res.status(429).json({ error: `Priority message limit reached (${limit}/month)` });
    if (result.outcome === 'duplicate_recipient')
      return res.status(400).json({ error: 'Already sent a priority message to this person' });

    sendPush([targetId], `⚡ Priority Message from ${sender.name}`, cleanText.slice(0, 80), { screen: 'PriorityMessages' }).catch(()=>{});
    sendWebPush([targetId], `⚡ Priority Message from ${sender.name}`, cleanText.slice(0, 80), { screen: 'PriorityMessages' }).catch(()=>{});
    res.json({ ok: true, remaining: result.remaining });
  } catch(e) {
    console.error('Priority message error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── GET PRIORITY MESSAGES ──
app.get('/api/priority-messages', auth, async (req, res) => {
  try {
    const { data: received } = await supabase.from('priority_msgs')
      .select('*').eq('to_user', req.user.id).order('created_at', { ascending: false });
    const { data: sent } = await supabase.from('priority_msgs')
      .select('*').eq('from_user', req.user.id).order('created_at', { ascending: false });

    // Attach sender details to received messages
    const senderIds = [...new Set((received || []).map(pm => pm.from_user))];
    const senderMap = {};
    if (senderIds.length > 0) {
      // Select only public-safe fields — never expose otp_code, push_token, lat/lng
      const { data: senders } = await supabase.from('users')
        .select('id,name,photos,bio,location,intent,trust_score,verification,premium,premium_expires_at')
        .in('id', senderIds);
      (senders || []).forEach(u => { u.premium = isPremiumActive(u); senderMap[u.id] = u; });
    }

    const month = thisMonthKey();
    // req.userData already carries premium — no need to re-query it.
    const limit = req.userData.premium ? 20 : 3;
    const used  = (sent || []).filter(p => p.month === month).length;

    res.json({
      received: (received || []).map(pm => ({
        ...mapPriorityMsg(pm),
        // A sender is someone ELSE's account, not the caller's own — clean() (the deny-list for a
        // user's own record) was leaking their premium_expires_at. cleanPublic() is the same
        // allow-list every other "show me another user" site already uses (A8); it recomputes
        // `premium` itself from the same premium_expires_at above, so nothing else needs to change.
        sender: cleanPublic(senderMap[pm.from_user] || null)
      })),
      sent:      (sent || []).map(mapPriorityMsg),
      remaining: limit - used,
      limit
    });
  } catch(e) {
    console.error('Get priority messages error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── WHO LIKED YOU ──
// Free members may see a blur of who liked them, never the photo. The blur has to be in the pixels we
// send: a CSS blur is one click to remove, and a Cloudinary blur URL still carries the original's path.
// So the server fetches a 16px blurred copy and returns the bytes. Anything it cannot blur becomes null
// (the client shows "?"), never the original URL.
const BLUR_CACHE_MAX = 500;
const BLUR_MAX_BYTES = 10 * 1024;
const blurCache = new Map(); // photo URL -> data URI
async function blurredPreview(photoUrl) {
  const prefix = `https://res.cloudinary.com/${process.env.CLOUDINARY_CLOUD_NAME}/image/upload/`;
  if (!USE_CLOUDINARY || typeof photoUrl !== 'string' || !photoUrl.startsWith(prefix)) return null;
  if (blurCache.has(photoUrl)) return blurCache.get(photoUrl);
  try {
    const r = await fetch(`${prefix}c_fill,h_16,w_16/e_blur:100/f_jpg,q_50/${photoUrl.slice(prefix.length)}`,
      { redirect: 'error', signal: AbortSignal.timeout(3000) });
    if (!r.ok || !(r.headers.get('content-type') || '').startsWith('image/jpeg')) throw new Error(`status ${r.status}`);
    const bytes = Buffer.from(await r.arrayBuffer());
    if (bytes.length > BLUR_MAX_BYTES) throw new Error('not a thumbnail');
    const uri = `data:image/jpeg;base64,${bytes.toString('base64')}`;
    if (blurCache.size >= BLUR_CACHE_MAX) blurCache.delete(blurCache.keys().next().value);
    blurCache.set(photoUrl, uri);
    return uri;
  } catch (e) {
    console.warn('[liked-me] blurred preview unavailable:', e.message);
    return null;
  }
}

app.get('/api/liked-me', auth, async (req, res) => {
  try {
    // 1. Everyone who swiped RIGHT on me
    const { data: likedSwipes } = await supabase.from('swipes')
      .select('from_user').eq('to_user', req.user.id).eq('direction', 'right');
    const likerIds = (likedSwipes || []).map(s => s.from_user);

    if (!likerIds.length) {
      return res.json({ count: 0, profiles: [], premium_required: false });
    }

    // 2. Exclude people I'm already connected with
    const { data: myConns } = await supabase.from('connections')
      .select('user1, user2')
      .or(`user1.eq.${req.user.id},user2.eq.${req.user.id}`);
    const connectedIds = new Set();
    (myConns || []).forEach(c => { connectedIds.add(c.user1); connectedIds.add(c.user2); });

    // 3. Exclude people I've already swiped on (in any direction)
    const { data: mySwiped } = await supabase.from('swipes')
      .select('to_user').eq('from_user', req.user.id);
    const swipedIds = new Set((mySwiped || []).map(s => s.to_user));

    let filteredIds = likerIds.filter(
      id => id !== req.user.id && !connectedIds.has(id) && !swipedIds.has(id)
    );

    // A liker who has since been banned or deleted - or whose users row is gone altogether - must
    // not be listed or counted: deletion here is anonymizeUser() (an UPDATE) and a ban leaves the
    // row untouched, so both used to keep appearing (a banned liker's real profile and photo were
    // shown), and the free-tier `count` included people who could never be shown.
    if (filteredIds.length) {
      const likerRows = await selectUsersByIds(filteredIds, 'id, banned, deleted_at');   // chunked: see selectUsersByIds
      const liveIds = new Set(likerRows.filter(isLiveTarget).map(u => u.id));
      filteredIds = filteredIds.filter(id => liveIds.has(id));
    }

    const count = filteredIds.length;

    // 4. Check premium status — already on req.userData from auth middleware
    if (!req.userData?.premium) {
      // Free users: return count + a blurred thumbnail and one hint only — NO id, photo URL or identifying info.
      // Returning the id would let free users call GET /api/profiles/:id to bypass premium.
      // The hint is only ever something the two have in common, or the kind of goal: never the liker's own words.
      const [previewData, { data: me }] = filteredIds.length > 0
        ? await Promise.all([
            supabase.from('users').select(`photos,${MATCH_FIELDS}`).in('id', filteredIds.slice(0, 6)),
            supabase.from('users').select(MATCH_FIELDS).eq('id', req.user.id).maybeSingle(),
          ])
        : [{ data: [] }, { data: null }];
      return res.json({
        premium_required: true,
        count,
        previews: await Promise.all((previewData.data || []).map(async u => ({
          photo: await blurredPreview((u.photos || [])[0]),
          hint: matchFields(me || {}, u).insight,
        }))),
      });
    }

    // 5. Premium users: return full profiles
    if (!filteredIds.length) {
      return res.json({ count: 0, profiles: [], premium_required: false });
    }
    // req.userData can be the short cached row, so what the match needs is read here.
    const [likers, { data: me, error: meErr }] = await Promise.all([
      selectUsersByIds(filteredIds, '*'),
      supabase.from('users').select(MATCH_FIELDS).eq('id', req.user.id).maybeSingle(),
    ]);
    if (meErr) console.error('Liked me: own profile lookup failed:', meErr.message); // the list still shows, without the match
    res.json({
      count,
      profiles: likers.filter(cleanPublic).map(u => ({ ...cleanPublic(u), ...(me ? matchFields(me, u) : {}) }))
        .sort((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0)),
      premium_required: false,
    });
  } catch(e) {
    console.error('Liked me error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── REPORT ──
app.post('/api/report', auth, reportLimiter, async (req, res) => {
  try {
    const { targetId, reason } = req.body;
    if (!targetId || !reason) return res.status(400).json({ error: 'Required fields missing' });
    if (targetId === req.user.id) return res.status(400).json({ error: 'Cannot report yourself' });

    // The target must be a live account (see isLiveTarget) — previously unchecked here, so a report
    // against a nonexistent, already-banned or already-soft-deleted id was silently accepted and
    // stored as junk (reports.target_id has no FK constraint at all). Bound-check only (matches
    // /api/report/illegal-content's own targetId guard just below in this file) — users.id is a
    // free-form text primary key, not guaranteed to be a UUID, so this deliberately does NOT assume
    // a specific id shape the way isValidId() (swipe/connect, A11) does; a real DB lookup decides
    // existence either way. Same uniform 404 as every other isLiveTarget site, before the dedupe
    // check or any write.
    if (typeof targetId !== 'string' || targetId.length > 64) return res.status(400).json({ error: 'Invalid targetId' });
    const { data: target, error: targetErr } = await supabase.from('users')
      .select('id, banned, deleted_at').eq('id', targetId).maybeSingle();
    if (targetErr) throw targetErr;
    if (!isLiveTarget(target)) return res.status(404).json({ error: 'User not found' });

    // Dedup: one ORDINARY report per (reporter, target) pair. The reports table
    // also holds illegal-content reports (type='illegal_content', same
    // from_user/target_id) - a separate channel that must not count here. This
    // used to be maybeSingle() on (reporter, target) without looking at `type`:
    // ONE illegal-content row made an ordinary report "already reported", and
    // TWO made maybeSingle() return an error (multiple rows) which was ignored,
    // so the dedupe failed open and every further report applied another -10
    // trust penalty. `type` is set only by the server, so report text cannot
    // spoof it. A lookup failure now fails closed (nothing recorded, no penalty).
    const { data: dupRows, error: dupErr } = await supabase.from('reports')
      .select('id').eq('from_user', req.user.id).eq('target_id', targetId)
      .or('type.is.null,type.neq.illegal_content').limit(1);
    if (dupErr) {
      console.error('Report dedupe lookup failed:', dupErr.message);
      return res.status(500).json({ error: 'Failed to process your report. Please try again' });
    }
    if (dupRows && dupRows.length) return res.status(400).json({ error: 'You have already reported this user' });

    // A21: the dedupe SELECT above and this INSERT are not atomic - two concurrent identical
    // reports from the same reporter could both pass the check before either commits, each insert
    // its own row. reports_ordinary_dedup_uidx (migrations/024) closes the window: a second
    // concurrent insert for the same (reporter, target) hits 23505, and the race loser stops here -
    // same outward response as the pre-check dedupe, and it never reaches the block below either.
    const reportId = uuidv4();
    const { error: insertErr } = await supabase.from('reports').insert({
      id: reportId, from_user: req.user.id, target_id: targetId,
      reason: String(reason).slice(0, 500),   // cap length
      created_at: new Date().toISOString()
    });
    if (insertErr) {
      if (insertErr.code === '23505') return res.status(400).json({ error: 'You have already reported this user' });
      console.error('Report insert failed:', insertErr.message);
      return res.status(500).json({ error: 'Failed to process your report. Please try again' });
    }

    // A22: a report is corroborating evidence, not itself a moderation penalty. trust_score is
    // calcTrust's stateless profile-quality value - it is never written here (see
    // migrations/025_moderation_events.sql for the full audit finding: nine other write paths,
    // including every login, silently overwrote whatever penalty used to be written into this same
    // column). A moderation_event is recorded only when this report is corroborated by an
    // independently weak reputation - at least 3 peer reviews (the same sample-size bar calcTrust's
    // own peer-review bonus already uses) averaging under 3.0 - and it snapshots that evidence as it
    // stood at this moment; a later review does not retroactively change a past event. Nothing yet
    // reads this table to derive a standing value or gate any surface on it (deferred, not in A22).
    const { data: reviewRows, error: reviewErr } = await supabase.from('user_reviews')
      .select('rating').eq('reviewed_id', targetId);
    if (reviewErr) {
      console.error('Moderation-event review lookup failed:', reviewErr.message);
    } else {
      const reviewCount = reviewRows.length;
      const avgRating = reviewCount > 0 ? reviewRows.reduce((s, rv) => s + rv.rating, 0) / reviewCount : null;
      if (reviewCount >= 3 && avgRating < 3.0) {
        const { error: modErr } = await supabase.from('moderation_events').insert({
          user_id: targetId, event_type: 'report_corroborated', weight: -10,
          source_id: reportId, actor_id: req.user.id, reason: String(reason).slice(0, 500),
          review_count_at_creation: reviewCount, avg_rating_at_creation: avgRating,
        });
        // 23505 here would mean this exact report already backed an event (not reachable today -
        // the dedupe above already limits this code path to once per report - kept as defense in
        // depth, same posture as the rest of this table's design).
        if (modErr && modErr.code !== '23505') console.error('Moderation event insert failed:', modErr.message);
      }
    }
    res.json({ ok: true });
  } catch(e) {
    console.error('Report error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── DSA ILLEGAL CONTENT REPORT (Art. 16 — separate channel from social reports) ──
const DSA_CATEGORIES = ['CSAM','Terrorism','Hate Speech','Fraud','Non-Consensual Intimate Images','Violence','Other'];
app.post('/api/report/illegal-content', auth, dsaReportLimiter, async (req, res) => {
  try {
    const { targetId, category, description } = req.body;
    if (!targetId || !category || !DSA_CATEGORIES.includes(category))
      return res.status(400).json({ error: 'targetId and valid category required', categories: DSA_CATEGORIES });
    const cleanDesc = description ? String(description).slice(0, 2000) : '';
    // targetId is user-supplied and goes straight into queries and the stored
    // row: it must be a plain, bounded string (a number, object, array or
    // 5000-char string used to be accepted and stored as-is).
    if (typeof targetId !== 'string' || targetId.length > 64)
      return res.status(400).json({ error: 'Invalid targetId' });
    // Same rule as the ordinary report route: you cannot report yourself.
    if (targetId === req.user.id) return res.status(400).json({ error: 'Cannot report yourself' });
    // The target must be a real, live account. A nonexistent or soft-deleted
    // target used to be accepted ("Report received") and stored as an orphan
    // row that also inflated the DSA transparency counts. Deleted and
    // nonexistent answer identically, so this cannot be used to probe which
    // ids were ever real accounts.
    const { data: target, error: targetErr } = await supabase.from('users')
      .select('id, deleted_at').eq('id', targetId).maybeSingle();
    if (targetErr) {
      console.error(`[DSA] target lookup failed from=${req.user.id} target=${targetId}: ${targetErr.message}`);
      return res.status(503).json({ error: 'Service temporarily unavailable. Please retry' });
    }
    if (!target || target.deleted_at) return res.status(404).json({ error: 'Target not found' });
    // Duplicates collapse: the same reporter reporting the same target for the
    // same category again adds nothing (idempotent 200, no second row).
    // Category is the "[DSA:<category>]" prefix the route itself writes to
    // `reason`; only server-typed rows are considered. NOTE: this is a
    // check-then-insert, so two truly simultaneous identical requests can both
    // pass it; a unique index would close that and needs a schema change (left
    // to the moderation-workflow schema).
    const { data: prior, error: priorErr } = await supabase.from('reports')
      .select('id, reason').eq('from_user', req.user.id).eq('target_id', targetId)
      .eq('type', 'illegal_content').limit(50);
    if (priorErr) {
      console.error(`[DSA] FAILED to persist illegal-content report from=${req.user.id} target=${targetId} category=${category}: could not check for a duplicate: ${priorErr.message}`);
      return res.status(500).json({ error: 'Failed to record your report. Please try again', code: 'REPORT_NOT_PERSISTED' });
    }
    const dupRow = (prior || []).find(r => typeof r.reason === 'string' && r.reason.startsWith(`[DSA:${category}]`));
    if (dupRow) {
      console.log(`[DSA] duplicate report from=${req.user.id} target=${targetId} category=${category} collapsed into report=${dupRow.id}`);
      return res.json({ ok: true, message: 'Report received. Our team will review within 24 hours.', duplicate: true });
    }
    // The report MUST be durably recorded before we tell the reporter it was
    // received (DSA Art. 16). supabase-js returns {error} rather than throwing:
    // this INSERT used to be unchecked, so with reports.type missing it was
    // rejected while the endpoint answered "Report received". If it fails, stop
    // here — no success response and no follow-on side effects for a report
    // that was never recorded.
    const reportId = uuidv4();
    const { error: reportInsertErr } = await supabase.from('reports').insert({
      id: reportId, from_user: req.user.id, target_id: targetId,
      reason: `[DSA:${category}] ${cleanDesc}`,
      type: 'illegal_content',
      created_at: new Date().toISOString(),
    });
    if (reportInsertErr) {
      console.error(`[DSA] FAILED to persist illegal-content report from=${req.user.id} target=${targetId} category=${category}: ${reportInsertErr.message}`);
      return res.status(500).json({ error: 'Failed to record your report. Please try again', code: 'REPORT_NOT_PERSISTED' });
    }
    // STOPGAP (audit A7): this endpoint no longer restricts any account. It used
    // to set users.banned = true on the target from ONE report by ANY authenticated
    // account - no target validation, no self/admin guard, no review, no expiry -
    // so a single request could ban an arbitrary user (an admin, a deleted account,
    // or the reporter themselves). The report is still recorded above; severe
    // categories are flagged in the log for manual review, and restricting an
    // account is a moderator action (POST /api/admin/ban) until the reviewed
    // hold/threshold workflow replaces this.
    if (category === 'CSAM' || category === 'Terrorism') {
      console.warn(`[DSA] HIGH-SEVERITY report from=${req.user.id} target=${targetId} category=${category} report=${reportId} — recorded; no automatic action taken, needs manual review`);
    }
    console.log(`[DSA] report from=${req.user.id} target=${targetId} category=${category} report=${reportId}`);
    res.json({ ok: true, message: 'Report received. Our team will review within 24 hours.' });
  } catch(e) {
    console.error('DSA report error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── BLOCK ──
app.post('/api/block', auth, async (req, res) => {
  try {
    const { targetId } = req.body;
    if (!targetId) return res.status(400).json({ error: 'targetId required' });
    if (!isValidId(targetId)) return res.status(400).json({ error: 'Invalid user id' });
    if (targetId === req.user.id) return res.status(400).json({ error: 'Cannot block yourself' });

    // The target must be a live account (see isLiveTarget): this used to check only the id's shape,
    // so blocking a nonexistent, banned or deleted id stored a junk block row and answered ok. Same
    // uniform 404 and same predicate as the report route.
    const { data: target, error: targetErr } = await supabase.from('users')
      .select('id, banned, deleted_at').eq('id', targetId).maybeSingle();
    if (targetErr) throw targetErr;
    if (!isLiveTarget(target)) return res.status(404).json({ error: 'User not found' });

    // Every write below is checked: "blocked" must mean the block row is stored AND the connection,
    // messages and swipes are gone. A failure at any step answers 500 instead of ok, so the client
    // never tells someone they are protected when they are not. The block row goes first and the
    // whole sequence is idempotent, so a retry after a partial failure just finishes the teardown.
    // A 23505 on the block insert is a concurrent duplicate block - already stored.
    const { data: existing, error: existingErr } = await supabase.from('blocks')
      .select('id').eq('from_user', req.user.id).eq('to_user', targetId).maybeSingle();
    if (existingErr) throw existingErr;
    if (!existing) {
      const { error: blockErr } = await supabase.from('blocks').insert({
        from_user: req.user.id, to_user: targetId, created_at: new Date().toISOString()
      });
      if (blockErr && blockErr.code !== '23505') throw blockErr;
    }

    // Remove any existing connection so the blocked user can no longer message
    const { data: conn, error: connErr } = await supabase.from('connections')
      .select('id')
      .or(`and(user1.eq.${req.user.id},user2.eq.${targetId}),and(user1.eq.${targetId},user2.eq.${req.user.id})`)
      .maybeSingle();
    if (connErr) throw connErr;
    if (conn) {
      await deleteConversation(conn.id);
    }

    // Remove swipes in both directions so they can't re-match
    const { error: swipeDelErr } = await supabase.from('swipes').delete()
      .or(`and(from_user.eq.${req.user.id},to_user.eq.${targetId}),and(from_user.eq.${targetId},to_user.eq.${req.user.id})`);
    if (swipeDelErr) throw swipeDelErr;

    res.json({ ok: true });
  } catch(e) {
    console.error('Block error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── WORKS ──
// BUG FIX 3: Added worksLimiter + per-user cap (20) + sanitize all fields + URL validation
const SAFE_URL_REGEX = /^https?:\/\/[^\s<>"']+$/i;
app.post('/api/works', worksLimiter, auth, upload.single('image'), async (req, res) => {
  try {
    let { title, description, url } = req.body;
    if (!title) return res.status(400).json({ error: 'Title required' });

    // Sanitize and cap all text fields
    title       = sanitize(String(title)).slice(0, 120);
    description = sanitize(String(description || '')).slice(0, 500);

    // URL must be http/https — reject javascript: and data: schemes
    if (url && url.trim()) {
      url = url.trim();
      if (!SAFE_URL_REGEX.test(url)) return res.status(400).json({ error: 'Invalid URL. It must start with http:// or https://' });
      url = url.slice(0, 300);
    } else {
      url = '';
    }

    // Per-user cap: max 20 works
    const { count: workCount } = await supabase.from('works')
      .select('*', { count: 'exact', head: true }).eq('user_id', req.user.id);
    if ((workCount || 0) >= 20) return res.status(400).json({ error: 'Maximum 20 works allowed' });

    const work = {
      id: uuidv4(), user_id: req.user.id, title, description, url,
      image: req.file ? getFileUrl(req.file) : '',
      created_at: new Date().toISOString()
    };
    const { data: inserted } = await supabase.from('works').insert(work).select().single();
    res.json(inserted || work);
  } catch(e) {
    console.error('Create work error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/works/:id', auth, async (req, res) => {
  try {
    const { data: work } = await supabase.from('works')
      .select('id').eq('id', req.params.id).eq('user_id', req.user.id).maybeSingle();
    if (!work) return res.status(404).json({ error: 'Not found' });
    await supabase.from('works').delete().eq('id', req.params.id).eq('user_id', req.user.id);
    res.json({ ok: true });
  } catch(e) {
    console.error('Delete work error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── CONVERSATION STARTERS ──
app.get('/api/conversation-starters/:connId', auth, async (req, res) => {
  try {
    const { data: conn } = await supabase.from('connections')
      .select('*').eq('id', req.params.connId).maybeSingle();
    if (!conn || (conn.user1 !== req.user.id && conn.user2 !== req.user.id))
      return res.status(403).json({ error: 'Access denied' });

    const otherId = conn.user1 === req.user.id ? conn.user2 : conn.user1;
    const [{ data: me }, { data: other }] = await Promise.all([
      supabase.from('users').select('*').eq('id', req.user.id).maybeSingle(),
      supabase.from('users').select('*').eq('id', otherId).maybeSingle(),
    ]);
    if (!me || !other) return res.status(404).json({ error: 'Not found' });

    const prompts = [];
    const sharedInterests = (me.interests || []).filter(i =>
      (other.interests || []).map(x => x.toLowerCase()).includes(i.toLowerCase())
    );
    if (sharedInterests.length >= 1) prompts.push(`What got you into ${sharedInterests[0]}?`);
    if (sharedInterests.length >= 2)
      prompts.push(`Are you more focused on ${sharedInterests[0]} or ${sharedInterests[1]} these days?`);

    const intentPrompts = {
      'collaborate':         `What kind of projects are you looking to collaborate on right now?`,
      'learn-mentorship':    `What's the skill you're most focused on developing this year?`,
      'exchange-ideas':      `What idea have you been sitting on lately that you haven't had a chance to share?`,
      'explore-network':     `What kind of connections have been most valuable to you so far?`,
      'build-relationships': `What does a meaningful professional relationship look like to you?`,
    };
    const otherIntentSlug = canonicalIntentSlug(other.intent);   // A19b: resolve before the lookup
    if (otherIntentSlug && intentPrompts[otherIntentSlug]) prompts.push(intentPrompts[otherIntentSlug]);
    if (other.working_on && other.working_on.trim())
      prompts.push(`I saw you're working on "${other.working_on.trim().slice(0,60)}". What's the biggest challenge right now?`);
    if (other.currently_exploring && other.currently_exploring.trim())
      prompts.push(`What sparked your interest in ${other.currently_exploring.trim().slice(0,50)}?`);

    const fallbacks = [
      "What's one thing you've learned recently that surprised you?",
      "What problem are you most excited to be working on?",
      "What does your ideal collaboration look like?",
      "What's the best conversation you've had in the last month?",
    ];
    let fi = 0;
    while (prompts.length < 3 && fi < fallbacks.length) prompts.push(fallbacks[fi++]);

    res.json({ prompts: prompts.slice(0, 5) });
  } catch(e) {
    console.error('Conversation starters error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── FIXED: ADMIN ROUTES ──
app.use('/api/admin', adminLimiter);

// Cross-site request guard for admin changes. The admin page now signs in with the session cookie, so a change
// (POST/PUT/PATCH/DELETE) must also carry the page's own X-BYN-Admin header, which another website's form or
// script cannot add without a CORS preflight that this server refuses, and, when the browser sends an Origin, that
// origin must be one of ours. /api/admin/bootstrap is left out: it is called with ADMIN_SECRET, not a cookie.
const ADMIN_WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
app.use('/api/admin', (req, res, next) => {
  if (!ADMIN_WRITE_METHODS.has(req.method) || req.path === '/bootstrap') return next();
  // A request that carries its own Bearer token can't be forged by another site (a browser never adds one by
  // itself), so only cookie-authenticated changes need the page header.
  if (/^Bearer\s+\S/i.test(req.headers.authorization || '')) return next();
  const origin = req.headers.origin;
  if (origin && !ALLOWED_ORIGINS.includes(origin)) return res.status(403).json({ error: 'Cross-site admin request refused' });
  if (req.headers['x-byn-admin'] !== '1') return res.status(403).json({ error: 'Admin request missing its page header' });
  next();
});

// Every admin change leaves a row in audit_logs. ban/verify/upgrade/delete already write their own row with the
// target; this covers every other admin change (agent tasks, workflows, memory, LangGraph runs) by method and path.
const SELF_AUDITED_ADMIN_PATHS = new Set(['/ban', '/verify', '/upgrade', '/bootstrap']);
app.use('/api/admin', (req, res, next) => {
  if (!ADMIN_WRITE_METHODS.has(req.method)) return next();
  if (SELF_AUDITED_ADMIN_PATHS.has(req.path) || (req.method === 'DELETE' && /^\/users\/[^/]+$/.test(req.path))) return next();
  res.on('finish', () => {
    if (req.user?.id && res.statusCode < 400) auditLog(req.user.id, `${req.method} ${req.path}`.slice(0, 200), null);
  });
  next();
});

app.get('/api/admin/users', adminAuth, async (req, res) => {
  try {
    const { data: allUsers } = await supabase.from('users').select('*').order('created_at', { ascending: false }).limit(1000);
    res.json((allUsers || []).map(u => {
      const u2 = clean(u);
      delete u2.birth_date; // nothing on the admin page needs these two
      delete u2.gender;
      // Locked spec: "active" BYN user = email_verified AND onboarding
      // complete. Admin still shows every account (including incomplete
      // registrations, for moderation visibility) — this only labels which
      // ones are which, rather than a normal user being indistinguishable
      // from an abandoned/incomplete one.
      // Uses the shared isActiveUser rule (no hand-copied duplicate to drift), and a banned or
      // deleted account is never "active": neither a ban nor anonymizeUser() touches
      // onboarding_stage / email_verified, so both used to keep reading is_active:true.
      u2.is_active = isActiveUser(u) && !u.banned && !u.deleted_at;
      return u2;
    }));
  } catch(e) {
    console.error('Admin users error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/admin/ban', adminAuth, async (req, res) => {
  try {
    const { targetId, banned } = req.body;
    const { data: user } = await supabase.from('users').select('id').eq('id', targetId).maybeSingle();
    if (!user) return res.status(404).json({ error: 'Not found' });
    // supabase-js returns {error} rather than throwing: this UPDATE used to be
    // unchecked, so a failed write answered {ok:true} (and wrote an audit row)
    // for a ban/unban that never happened.
    const { error: banErr } = await supabase.from('users').update({ banned: !!banned }).eq('id', targetId);
    if (banErr) {
      console.error(`Admin ban FAILED to apply (${banned ? 'ban' : 'unban'} ${targetId}):`, banErr.message);
      return res.status(500).json({ error: 'Failed to update the account restriction', code: 'BAN_NOT_APPLIED' });
    }
    authCacheInvalidate(targetId); // banned just changed
    if (!(await auditAdminAction(res, req.user.id, banned ? 'ban' : 'unban', targetId))) return;
    res.json({ ok: true });
  } catch(e) {
    console.error('Admin ban error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/admin/verify', adminAuth, async (req, res) => {
  try {
    const { targetId } = req.body;
    const { data: user } = await supabase.from('users').select('*').eq('id', targetId).maybeSingle();
    if (!user) return res.status(404).json({ error: 'Not found' });
    const verification = { status: 'verified', confidence: 100, verified_at: new Date().toISOString() };
    const merged = { ...user, verification };
    await supabase.from('users').update({
      verification, trust_score: await trustFor(merged)
    }).eq('id', targetId);
    if (!(await auditAdminAction(res, req.user.id, 'verify', targetId))) return;
    res.json({ ok: true });
  } catch(e) {
    console.error('Admin verify error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/admin/upgrade', adminAuth, async (req, res) => {
  try {
    const { targetId, premium } = req.body;
    const { data: user } = await supabase.from('users').select('id').eq('id', targetId).maybeSingle();
    if (!user) return res.status(404).json({ error: 'Not found' });
    // Locked spec, admin grants/revocations: a grant clears premium_expires_at
    // to NULL, making it unambiguously perpetual regardless of any prior
    // dated (paid/referral) expiry already on the account — an admin action
    // is presumed to mean "this user has Premium, full stop", not "extend
    // whatever they already had". A revoke leaves expires_at untouched
    // (irrelevant once premium is false; no need to clear it).
    const updates = premium ? { premium: true, premium_expires_at: null } : { premium: false };
    await supabase.from('users').update(updates).eq('id', targetId);
    authCacheInvalidate(targetId); // premium just changed
    if (!(await auditAdminAction(res, req.user.id, premium ? 'grant_premium' : 'revoke_premium', targetId))) return;
    res.json({ ok: true });
  } catch(e) {
    console.error('Admin upgrade error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// FIXED: Full cascade delete including swipes, priority_msgs, and works
app.delete('/api/admin/users/:id', adminAuth, async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) return res.status(400).json({ error: 'Invalid user id' });
    if (id === req.user.id) return res.status(400).json({ error: 'Cannot delete your own account' });
    const { data: user } = await supabase.from('users').select('id, role').eq('id', id).maybeSingle();
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (user.role === 'admin') return res.status(403).json({ error: 'Cannot delete another admin' });
    // Cascade: remove the target's own records. Connections and the other
    // party's messages are left intact (see anonymizeUser).
    // A7: reports are durable evidence (see the identical note in DELETE /api/me) - deliberately not
    // deleted here either.
    await deleteMessages('sender_id', id);
    await supabase.from('swipes').delete().or(`from_user.eq.${id},to_user.eq.${id}`);
    await supabase.from('priority_msgs').delete().or(`from_user.eq.${id},to_user.eq.${id}`);
    await supabase.from('blocks').delete().or(`from_user.eq.${id},to_user.eq.${id}`);
    await supabase.from('works').delete().eq('user_id', id);
    await supabase.from('user_education').delete().eq('user_id', id);
    await supabase.from('user_work').delete().eq('user_id', id);
    await supabase.from('user_intents').delete().eq('user_id', id);
    await supabase.from('user_acquisition').delete().eq('user_id', id);
    await supabase.from('push_subscriptions').delete().eq('user_id', id);
    // payments: retained, see the note in DELETE /api/me.
    if (!(await clearWhyNowData(id)) || !(await eraseCirclePosts(id))) return res.status(500).json({ error: 'Failed to delete user' });
    const { error: adminDelErr } = await supabase.from('users').update(anonymizeUser(id)).eq('id', id);
    if (adminDelErr) { console.error('Admin delete error:', adminDelErr); return res.status(500).json({ error: 'Failed to delete user' }); }
    authCacheInvalidate(id); // deleted_at just changed
    await deleteContactSharingData(id); // AFTER deleted_at is set - see the race note on the helper
    await deleteConnectedAccounts(id);
    if (!(await auditAdminAction(res, req.user.id, 'delete_user', id))) return;
    res.json({ ok: true });
  } catch(e) {
    console.error('Admin delete error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// FIXED: Efficient analytics using DB count queries instead of loading all rows
app.get('/api/admin/analytics', adminAuth, async (req, res) => {
  try {
    const now         = Date.now();
    const oneDayAgo   = new Date(now - 24 * 3600 * 1000).toISOString();
    const oneWeekAgo  = new Date(now - 7 * 24 * 3600 * 1000).toISOString();

    const [
      { count: totalUsers },
      { count: completedCount },
      { count: dau },
      { count: wau },
      { count: premiumCount },
      { count: verifiedCount }
    ] = await Promise.all([
      supabase.from('users').select('*', { count: 'exact', head: true }),
      supabase.from('users').select('*', { count: 'exact', head: true }).eq('is_profile_complete', true),
      supabase.from('users').select('*', { count: 'exact', head: true }).gte('last_active', oneDayAgo),
      supabase.from('users').select('*', { count: 'exact', head: true }).gte('last_active', oneWeekAgo),
      // Same rule as the "Premium" badge on each admin row (isPremiumActive: premium AND a NULL or
      // future expiry) restricted to live accounts: a deleted user keeps premium=true on its
      // anonymized shell, and a lapsed one keeps it until the next write - both used to be counted.
      supabase.from('users').select('*', { count: 'exact', head: true }).eq('premium', true)
        .is('deleted_at', null).or(`premium_expires_at.is.null,premium_expires_at.gt.${new Date(now).toISOString()}`),
      supabase.from('users').select('*', { count: 'exact', head: true }).contains('verification', { status: 'verified' }),
    ]);

    const { data: allConns } = await supabase.from('connections').select('id, active');
    const totalConns = (allConns || []).length;

    // For distinct connections with messages, query with a reasonable limit
    const { data: msgConnIds } = await supabase.from('messages')
      .select('connection_id')
      .limit(100000);
    const connsWithMsg = new Set((msgConnIds || []).map(m => m.connection_id)).size;

    const { count: msgCount }    = await supabase.from('messages').select('*', { count: 'exact', head: true });
    const { count: reportCount } = await supabase.from('reports').select('*', { count: 'exact', head: true });
    const { count: blockCount }  = await supabase.from('blocks').select('*', { count: 'exact', head: true });

    // Extra numbers for the admin overview (2027-01-01). All read-only, from tables the app already keeps.
    // A failure here leaves that number out (null) rather than failing the whole overview.
    const startOfToday = new Date(new Date(now).setUTCHours(0, 0, 0, 0)).toISOString();
    const thirtyDaysAgo = new Date(now - 30 * 24 * 3600 * 1000).toISOString();
    const countOrNull = r => (r && !r.error ? (r.count || 0) : null);
    const [signupsToday, signups7d, signups30d, reports7d, paidRows] = await Promise.all([
      supabase.from('users').select('*', { count: 'exact', head: true }).is('deleted_at', null).gte('created_at', startOfToday),
      supabase.from('users').select('*', { count: 'exact', head: true }).is('deleted_at', null).gte('created_at', oneWeekAgo),
      supabase.from('users').select('*', { count: 'exact', head: true }).is('deleted_at', null).gte('created_at', thirtyDaysAgo),
      supabase.from('reports').select('*', { count: 'exact', head: true }).gte('created_at', oneWeekAgo),
      supabase.from('payments').select('plan, currency, amount, refunded_amount, created_at').eq('status', 'paid').limit(100000),
    ]);
    // Revenue per currency in whole units (paise/cents / 100), net of refunds, plus paid orders per plan.
    let revenue = null, paidByPlan = null, paidCount = null, revenue30d = null;
    if (paidRows && !paidRows.error) {
      revenue = {}; revenue30d = {}; paidByPlan = {}; paidCount = 0;
      for (const p of paidRows.data || []) {
        const net = Math.max(0, (Number(p.amount) || 0) - (Number(p.refunded_amount) || 0)) / 100;
        const cur = p.currency || '?';
        revenue[cur] = (revenue[cur] || 0) + net;
        if (p.created_at >= thirtyDaysAgo) revenue30d[cur] = (revenue30d[cur] || 0) + net;
        const key = `${p.plan || '?'} ${cur}`;
        paidByPlan[key] = (paidByPlan[key] || 0) + 1;
        paidCount += 1;
      }
    }

    res.json({
      users:                    totalUsers || 0,
      dau: dau || 0,
      wau: wau || 0,
      premium:                  premiumCount || 0,
      verified:                 verifiedCount || 0,
      profile_completion_rate:  totalUsers ? Math.round((completedCount || 0) / totalUsers * 100) + '%' : '0%',
      connections:              totalConns,
      active_connections:       (allConns || []).filter(c => c.active).length,
      match_to_conversation_rate: totalConns ? Math.round(connsWithMsg / totalConns * 100) + '%' : '0%',
      messages:  msgCount    || 0,
      reports:   reportCount || 0,
      blocks:    blockCount  || 0,
      signups_today: countOrNull(signupsToday),
      signups_7d:    countOrNull(signups7d),
      signups_30d:   countOrNull(signups30d),
      reports_7d:    countOrNull(reports7d),
      paid_orders:   paidCount,
      paid_by_plan:  paidByPlan,
      revenue,
      revenue_30d:   revenue30d,
    });
  } catch(e) {
    console.error('Admin analytics error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Daily series for the admin charts (2027-01-02): sign-ups, finished sign-ups and paid orders/revenue per day for
// the last N days (7 to 90, default 30), in UTC days. Read-only, from users and payments. Nothing new is tracked:
// "active" has no history (only last_active), so it is a snapshot by how recently members were last seen.
app.get('/api/admin/trends', adminAuth, async (req, res) => {
  try {
    const days = Math.min(90, Math.max(7, parseInt(req.query.days, 10) || 30));
    const now = Date.now();
    const start = new Date(new Date(now).setUTCHours(0, 0, 0, 0) - (days - 1) * 86400000);
    const startIso = start.toISOString();
    const dayKey = iso => String(iso || '').slice(0, 10);
    const keys = Array.from({ length: days }, (_, i) => new Date(start.getTime() + i * 86400000).toISOString().slice(0, 10));
    const ago = d => new Date(now - d * 86400000).toISOString();
    const [joined, done, paid, seen1, seen7, seen30, everyone] = await Promise.all([
      supabase.from('users').select('created_at').is('deleted_at', null).gte('created_at', startIso).limit(100000),
      supabase.from('users').select('onboarding_completed_at').is('deleted_at', null).gte('onboarding_completed_at', startIso).limit(100000),
      supabase.from('payments').select('created_at, plan, currency, amount, refunded_amount').eq('status', 'paid').gte('created_at', startIso).limit(100000),
      supabase.from('users').select('*', { count: 'exact', head: true }).is('deleted_at', null).gte('last_active', ago(1)),
      supabase.from('users').select('*', { count: 'exact', head: true }).is('deleted_at', null).gte('last_active', ago(7)),
      supabase.from('users').select('*', { count: 'exact', head: true }).is('deleted_at', null).gte('last_active', ago(30)),
      supabase.from('users').select('*', { count: 'exact', head: true }).is('deleted_at', null),
    ]);
    for (const r of [joined, done, paid, seen1, seen7, seen30, everyone]) if (r.error) throw r.error;
    const signups = Object.fromEntries(keys.map(k => [k, 0]));
    const finished = Object.fromEntries(keys.map(k => [k, 0]));
    for (const u of joined.data || []) { const k = dayKey(u.created_at); if (k in signups) signups[k] += 1; }
    for (const u of done.data || []) { const k = dayKey(u.onboarding_completed_at); if (k in finished) finished[k] += 1; }
    const orders = Object.fromEntries(keys.map(k => [k, 0]));
    const revenue = {}; // currency -> { day: whole units after refunds }
    for (const p of paid.data || []) {
      const k = dayKey(p.created_at); if (!(k in orders)) continue;
      orders[k] += 1;
      const cur = p.currency || '?';
      revenue[cur] = revenue[cur] || Object.fromEntries(keys.map(d => [d, 0]));
      revenue[cur][k] += Math.max(0, (Number(p.amount) || 0) - (Number(p.refunded_amount) || 0)) / 100;
    }
    const total = everyone.count || 0, a1 = seen1.count || 0, a7 = seen7.count || 0, a30 = seen30.count || 0;
    res.json({
      days: keys,
      signups: keys.map(k => signups[k]),
      finished: keys.map(k => finished[k]),
      paid_orders: keys.map(k => orders[k]),
      revenue: Object.fromEntries(Object.entries(revenue).map(([c, m]) => [c, keys.map(k => Math.round(m[k] * 100) / 100)])),
      // Snapshot: how recently members were last seen. Buckets don't overlap and add up to total.
      last_seen: { today: a1, week: a7 - a1, month: a30 - a7, older: Math.max(0, total - a30), total },
    });
  } catch (e) {
    console.error('Admin trends error:', e.message || e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Swiping and when members are active, for the admin page (2027-01-02). Read-only, from what BYN already keeps:
// swipes (one row per pair, created_at moves to the latest swipe on that pair) and messages. There is no record
// of app opens, so "active times" means when members swiped or sent messages, counted by hour and weekday in
// India time (UTC+5:30). Message text is never read, only sender_id and created_at.
const IST_OFFSET_MS = 330 * 60 * 1000;
app.get('/api/admin/engagement', adminAuth, async (req, res) => {
  try {
    const days = Math.min(90, Math.max(7, parseInt(req.query.days, 10) || 30));
    const now = Date.now();
    const start = new Date(new Date(now).setUTCHours(0, 0, 0, 0) - (days - 1) * 86400000);
    const keys = Array.from({ length: days }, (_, i) => new Date(start.getTime() + i * 86400000).toISOString().slice(0, 10));
    const [allSwipes, msgs, members] = await Promise.all([
      supabase.from('swipes').select('from_user, direction, created_at').limit(200000),
      supabase.from('messages').select('sender_id, created_at').gte('created_at', start.toISOString()).limit(200000),
      supabase.from('users').select('*', { count: 'exact', head: true }).is('deleted_at', null).eq('onboarding_stage', 'complete'),
    ]);
    for (const r of [allSwipes, msgs, members]) if (r.error) throw r.error;

    const right = Object.fromEntries(keys.map(k => [k, 0])), left = Object.fromEntries(keys.map(k => [k, 0]));
    const perMember = {};            // user id -> { swipes, right, last }  (all time)
    const heat = Array.from({ length: 7 }, () => Array(24).fill(0)); // [weekday Mon=0][hour] in IST
    const swipedIn7 = new Set(), swipedInRange = new Set();
    const week = now - 7 * 86400000, startMs = start.getTime();
    const addHeat = iso => {
      const t = new Date(iso).getTime(); if (!Number.isFinite(t) || t < startMs) return;
      const d = new Date(t + IST_OFFSET_MS);
      heat[(d.getUTCDay() + 6) % 7][d.getUTCHours()] += 1;
    };
    for (const w of allSwipes.data || []) {
      const m = perMember[w.from_user] || (perMember[w.from_user] = { swipes: 0, right: 0, last: null });
      m.swipes += 1; if (w.direction === 'right') m.right += 1;
      if (!m.last || w.created_at > m.last) m.last = w.created_at;
      const t = new Date(w.created_at).getTime();
      if (t >= week) swipedIn7.add(w.from_user);
      if (t >= startMs) {
        swipedInRange.add(w.from_user);
        const k = String(w.created_at).slice(0, 10);
        if (k in right) (w.direction === 'right' ? right : left)[k] += 1;
        addHeat(w.created_at);
      }
    }
    const messagers = new Set();
    for (const m of msgs.data || []) { messagers.add(m.sender_id); addHeat(m.created_at); }
    res.json({
      days: keys,
      swipes_right: keys.map(k => right[k]),
      swipes_left: keys.map(k => left[k]),
      swipers_7d: swipedIn7.size,
      swipers_in_range: swipedInRange.size,
      messagers_in_range: messagers.size,
      joined_members: members.count || 0,
      ever_swiped: Object.keys(perMember).length,
      per_member: perMember,
      heat_ist: heat,
    });
  } catch (e) {
    console.error('Admin engagement error:', e.message || e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Read-only view of payment records and the refund / dispute ledger (migration 027), so a refund or
// chargeback can be seen and reconciled without database access. No write endpoint by design.
app.get('/api/admin/payments', adminAuth, async (req, res) => {
  try {
    const { data: payments, error: payErr } = await supabase.from('payments')
      .select('id, user_id, razorpay_payment_id, plan, currency, amount, status, refunded_amount, entitlement_reversed_days, reversed_at, created_at')
      .order('created_at', { ascending: false }).limit(500);
    if (payErr) throw payErr;
    const { data: events, error: evErr } = await supabase.from('payment_events')
      .select('event_id, event_type, razorpay_payment_id, entity_id, amount, currency, entity_status, payment_row_id, outcome, detail, received_at')
      .order('received_at', { ascending: false }).limit(200);
    if (evErr) throw evErr;
    res.json({ payments: payments || [], events: events || [] });
  } catch(e) {
    console.error('Admin payments error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

function normalizeSource(src) {
  const map = {
    'LinkedIn':        'linkedin',
    'Instagram':       'instagram',
    'Twitter/X':       'twitter',
    'WhatsApp':        'whatsapp',
    'Friend/Referral': 'referral',
    'Google Search':   'google',
    'Community/Event': 'community',
    'YouTube':         'youtube',
    'Other':           'unknown',
  };
  return src ? (map[src] || 'unknown') : 'unknown';
}

// ── REPORTS FROM MEMBERS ──
// The newest reports of every kind, for the admin page's Reports tab: member and illegal-content
// reports (`reports`) and Circle post reports (`circle_post_reports`). Read-only; acting on one uses
// the existing ban route. A failed query answers 500: an empty list must mean "no reports".
const ADMIN_REPORTS_LIMIT = 200; // per table
app.get('/api/admin/reports', adminAuth, async (req, res) => {
  try {
    const [memberReports, postReports] = await Promise.all([
      supabase.from('reports').select('id,from_user,target_id,reason,type,created_at')
        .order('created_at', { ascending: false }).limit(ADMIN_REPORTS_LIMIT),
      supabase.from('circle_post_reports').select('id,from_user,post_id,reason,created_at')
        .order('created_at', { ascending: false }).limit(ADMIN_REPORTS_LIMIT),
    ]);
    if (memberReports.error) throw memberReports.error;
    if (postReports.error) throw postReports.error;

    const postIds = [...new Set(postReports.data.map(r => r.post_id))];
    const posts = new Map();
    for (let i = 0; i < postIds.length; i += USER_ID_CHUNK) {
      const { data, error } = await supabase.from('circle_posts').select('id,user_id,text')
        .in('id', postIds.slice(i, i + USER_ID_CHUNK));
      if (error) throw error;
      data.forEach(p => posts.set(p.id, p));
    }

    // A post report is also filed in `reports`, where it outlives the post (see POST .../report). Shown once:
    // the copy appears only when the original is gone.
    const listed = new Set(postReports.data.map(r => `${r.from_user} ${r.post_id}`));
    const isCopy = r => listed.has(`${r.from_user} ${/^Circles post (\S+) \(/.exec(r.reason || '')?.[1]}`);

    const rows = [
      ...memberReports.data.filter(r => !isCopy(r)).map(r => ({
        id: r.id, kind: r.type === 'illegal_content' ? 'illegal_content' : 'member',
        reason: r.reason, created_at: r.created_at, from: r.from_user, about: r.target_id,
      })),
      ...postReports.data.map(r => ({
        id: r.id, kind: 'post', reason: r.reason, created_at: r.created_at, from: r.from_user,
        about: posts.get(r.post_id)?.user_id, post_text: posts.get(r.post_id)?.text || null, // '' = erased with its account
      })),
    ].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

    const userIds = [...new Set(rows.flatMap(r => [r.from, r.about]).filter(Boolean))];
    const users = new Map((await selectUsersByIds(userIds, 'id,name,email,role,banned,deleted_at')).map(u => [u.id, {
      id: u.id, name: u.name, email: u.deleted_at ? null : u.email, // a deleted account's address is a placeholder
      is_admin: u.role === 'admin', banned: !!u.banned, deleted: !!u.deleted_at,
    }]));

    res.json({
      reports: rows.map(({ from, about, ...r }) => ({ ...r, reporter: users.get(from) ?? null, reported: users.get(about) ?? null })),
      // More exist than are shown.
      truncated: memberReports.data.length === ADMIN_REPORTS_LIMIT || postReports.data.length === ADMIN_REPORTS_LIMIT,
    });
  } catch(e) {
    console.error('Admin reports error:', e.message);
    res.status(500).json({ error: 'Could not load reports' });
  }
});

// ── DSA TRANSPARENCY REPORT (Art. 15) ──
app.get('/api/admin/dsa-report', adminAuth, async (req, res) => {
  try {
    const { data: illegal, error: illegalErr } = await supabase.from('reports')
      .select('reason,created_at,target_id').eq('type', 'illegal_content').order('created_at', { ascending: false });
    // "Social" = everything that is not an illegal-content report. Ordinary user
    // reports (POST /api/report) never set `type`, so they are NULL — and
    // `.not('type','eq',...)` alone excludes NULLs (NOT (NULL = x) is NULL, not
    // true), which would have reported 0 social reports forever.
    const { data: social, error: socialErr } = await supabase.from('reports')
      .select('reason,created_at').or('type.is.null,type.neq.illegal_content').order('created_at', { ascending: false });
    const { count: bannedCount, error: bannedErr } = await supabase.from('users')
      .select('*', { count: 'exact', head: true }).eq('banned', true);
    // A transparency report built from failed queries would present zeros as
    // fact (that is exactly what it did while reports.type was missing).
    if (illegalErr || socialErr || bannedErr) {
      console.error('[DSA] transparency report query failed:', (illegalErr || socialErr || bannedErr).message);
      return res.status(500).json({ error: 'Failed to build the DSA report' });
    }

    const categoryCounts = {};
    (illegal || []).forEach(r => {
      const match = r.reason.match(/^\[DSA:([^\]]+)\]/);
      const cat = match ? match[1] : 'Unknown';
      categoryCounts[cat] = (categoryCounts[cat] || 0) + 1;
    });

    res.json({
      generated_at: new Date().toISOString(),
      illegal_content_reports: (illegal || []).length,
      illegal_content_by_category: categoryCounts,
      social_reports: (social || []).length,
      total_banned_users: bannedCount || 0,
      report_log: (illegal || []).map(r => ({
        created_at: r.created_at,
        reason: r.reason,
        target_id: r.target_id,
      })),
    });
  } catch(e) {
    console.error('DSA report error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/admin/onboarding/funnel', adminAuth, async (req, res) => {
  try {
    const now    = Date.now();
    const ago24h = new Date(now - 24 * 60 * 60 * 1000).toISOString();
    const ago7d  = new Date(now -  7 * 24 * 60 * 60 * 1000).toISOString();

    const STAGES     = ['acquisition', 'intent', 'profile', 'complete'];
    const PRE_STAGES = ['acquisition', 'intent', 'profile'];

    const [
      stageCounts,
      { count: photosCount },
      stuck24h,
      stuck7d,
      { count: gateFail },
      { data: completedSample },
      { data: allAcq },
      { data: completedIds },
    ] = await Promise.all([
      // Users at each onboarding stage
      Promise.all(STAGES.map(s =>
        supabase.from('users').select('*', { count: 'exact', head: true })
          .eq('email_verified', true).eq('onboarding_stage', s)
      )),
      // Users who uploaded at least one photo (verified, any stage)
      supabase.from('users').select('*', { count: 'exact', head: true })
        .eq('email_verified', true)
        .not('photos', 'is', null)
        .filter('photos', 'neq', '[]'),
      // Stuck >24h at pre-complete stages
      Promise.all(PRE_STAGES.map(s =>
        supabase.from('users').select('*', { count: 'exact', head: true })
          .eq('email_verified', true).eq('onboarding_stage', s).lt('created_at', ago24h)
      )),
      // Stuck >7d (almost certainly abandoned)
      Promise.all(PRE_STAGES.map(s =>
        supabase.from('users').select('*', { count: 'exact', head: true })
          .eq('email_verified', true).eq('onboarding_stage', s).lt('created_at', ago7d)
      )),
      // Completed onboarding but blocked by profile_score < 70
      supabase.from('users').select('*', { count: 'exact', head: true })
        .eq('onboarding_stage', 'complete').eq('is_profile_complete', false),
      // Sample of completed users with timestamps for avg time calculation
      supabase.from('users')
        .select('onboarding_completed_at, created_at')
        .eq('is_profile_complete', true)
        .not('onboarding_completed_at', 'is', null)
        .limit(500),
      // Acquisition source for all users
      supabase.from('user_acquisition').select('user_id, source'),
      // IDs of profile-complete users for source attribution
      supabase.from('users').select('id').eq('is_profile_complete', true),
    ]);

    const byStage = {};
    STAGES.forEach((s, i) => { byStage[s] = stageCounts[i].count || 0; });

    const stuckDay  = {};
    const stuckWeek = {};
    PRE_STAGES.forEach((s, i) => {
      stuckDay[s]  = stuck24h[i].count || 0;
      stuckWeek[s] = stuck7d[i].count  || 0;
    });

    const totalVerified = STAGES.reduce((n, s) => n + byStage[s], 0);
    const completed     = byStage.complete || 0;

    // Cumulative "reached" counts for 5-stage funnel display
    const reached = {
      acquisition: totalVerified,
      intent:      byStage.intent  + byStage.profile + byStage.complete,
      profile:     byStage.profile + byStage.complete,
      photos:      photosCount || 0,
      complete:    completed,
    };

    // Avg completion time from onboarding_completed_at (requires migration 001)
    let avg_completion_seconds = null;
    if (completedSample && completedSample.length > 0) {
      const totalMs = completedSample.reduce((sum, u) => {
        const ms = new Date(u.onboarding_completed_at) - new Date(u.created_at);
        return sum + (ms > 0 ? ms : 0);
      }, 0);
      avg_completion_seconds = Math.round(totalMs / completedSample.length / 1000);
    }

    // Source attribution breakdown
    const source_breakdown = {};
    if (allAcq && completedIds) {
      const completedSet = new Set(completedIds.map(u => u.id));
      for (const row of allAcq) {
        const key = normalizeSource(row.source);
        if (!source_breakdown[key]) source_breakdown[key] = { total: 0, completed: 0, rate: 0 };
        source_breakdown[key].total++;
        if (completedSet.has(row.user_id)) source_breakdown[key].completed++;
      }
      for (const v of Object.values(source_breakdown)) {
        v.rate = v.total ? Math.round(v.completed / v.total * 100) : 0;
      }
    }

    // Best converting source (min 3 entries to be statistically meaningful)
    const best_source = Object.entries(source_breakdown)
      .filter(([, v]) => v.total >= 3)
      .sort((a, b) => b[1].rate - a[1].rate)[0]?.[0] || null;

    res.json({
      reached,
      by_stage:               byStage,
      stuck_over_24h:         stuckDay,
      stuck_over_7d:          stuckWeek,
      gate_failures:          gateFail || 0,
      total_verified:         totalVerified,
      funnel_completion_rate: totalVerified
        ? Math.round(completed / totalVerified * 100) + '%'
        : '0%',
      avg_completion_seconds,
      source_breakdown,
      best_source,
    });
  } catch(e) {
    console.error('Onboarding funnel error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/admin/audit', adminAuth, async (req, res) => {
  // Reads the persisted history (migrations/023) — newest first, the latest
  // 200, ties on created_at broken by id so the order is deterministic. Same
  // response shape as before ({adminId, action, targetId, at}). A read failure
  // is an error, NOT a fallback to a partial in-memory list.
  try {
    const { data, error } = await supabase.from('audit_logs')
      .select('id, admin_id, action, target_id, created_at')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(200);
    if (error) {
      console.error('[audit] failed to read audit_logs:', error.message);
      return res.status(500).json({ error: 'Failed to read the audit log' });
    }
    res.json((data || []).map(r => ({ adminId: r.admin_id, action: r.action, targetId: r.target_id, at: r.created_at })));
  } catch (e) {
    console.error('[audit] failed to read audit_logs:', e.message);
    res.status(500).json({ error: 'Failed to read the audit log' });
  }
});

// ── PHASE 10 — SEO Analytics Dashboard ────────────────────────────────────────
app.get('/api/admin/seo', adminAuth, (req, res) => {
  const BASE = process.env.BASE_URL || 'https://buildyournetwork.online';
  const pages = SEO_PAGES.map(p => {
    const views   = seoPageViews.get(p.slug) || 0;
    const signups = seoSignups.get(p.slug)   || 0;
    return {
      url:      BASE + (p.slug ? '/' + p.slug : '/'),
      slug:     p.slug || '',
      label:    p.label,
      schema:   p.schema,
      priority: p.priority,
      views,
      signups,
      cvr: views > 0 ? Math.round(signups / views * 100) + '%' : 'n/a',
    };
  }).sort((a, b) => b.views - a.views);

  const totalViews   = pages.reduce((s, p) => s + p.views,   0);
  const totalSignups = pages.reduce((s, p) => s + p.signups, 0);

  // ── City breakdown: aggregate views/signups across all pages for each city ──
  const cityData = {};
  const citySlugs = Object.keys(CITIES);
  citySlugs.forEach(cs => {
    const cityPages = pages.filter(p => p.slug.endsWith('-' + cs) || p.slug === 'networking-in-' + cs);
    const views = cityPages.reduce((s, p) => s + p.views, 0);
    const signups = cityPages.reduce((s, p) => s + p.signups, 0);
    cityData[cs] = { city: CITIES[cs].name, pages: cityPages.length, views, signups, cvr: views > 0 ? Math.round(signups / views * 100) + '%' : 'n/a' };
  });
  const top_cities = Object.values(cityData).sort((a, b) => b.views - a.views).slice(0, 6);

  // ── Intent pattern breakdown ──
  const intentPatterns = ['networking-in-', 'founders-in-', 'startup-founders-', 'find-cofounders-', 'startup-networking-'];
  const top_intents = intentPatterns.map(pat => {
    const pp = pages.filter(p => p.slug.startsWith(pat));
    const v = pp.reduce((s, p) => s + p.views, 0);
    const sg = pp.reduce((s, p) => s + p.signups, 0);
    return { pattern: '/' + pat + ':city', page_count: pp.length, views: v, signups: sg, cvr: v > 0 ? Math.round(sg / v * 100) + '%' : 'n/a' };
  }).sort((a, b) => b.views - a.views);

  // ── Blog performance ──
  const blogPages   = pages.filter(p => p.slug.startsWith('blog/'));
  const blogIndex   = pages.find(p => p.slug === 'blog');
  const top_blog    = blogPages.slice(0, 10);
  const blogViews   = blogPages.reduce((s, p) => s + p.views, 0) + (blogIndex?.views || 0);
  const blogSignups = blogPages.reduce((s, p) => s + p.signups, 0) + (blogIndex?.signups || 0);

  // ── Schema coverage count ──
  const schema_coverage = {};
  SEO_PAGES.forEach(p => {
    (p.schema || '').split('+').forEach(s => { schema_coverage[s] = (schema_coverage[s] || 0) + 1; });
  });

  // ── Segment summary ──
  const staticLandingPages = pages.filter(p => !p.slug.includes('/') && !p.slug.includes('-in-') && !p.slug.startsWith('networking-in-') && !p.slug.startsWith('founders-in-') && !p.slug.startsWith('startup-founders-') && !p.slug.startsWith('find-cofounders-') && !p.slug.startsWith('startup-networking-'));

  res.json({
    as_of:         new Date().toISOString(),
    note:          'View/signup counts reset on each deploy. Pair with Google Search Console for persistent data.',
    // Totals
    total_pages:   SEO_PAGES.length,
    total_views:   totalViews,
    total_signups: totalSignups,
    overall_cvr:   totalViews > 0 ? Math.round(totalSignups / totalViews * 100) + '%' : 'n/a',
    // Infrastructure
    indexnow:      INDEXNOW_KEY ? 'configured ✓' : 'not configured',
    gsc:           process.env.GSC_VERIFICATION ? 'configured ✓' : 'not configured',
    bing:          process.env.BING_VERIFICATION ? 'configured ✓' : 'not configured',
    // Page segment counts
    segments: {
      static_landing_pages: staticLandingPages.length,
      city_pages:           Object.keys(CITIES).length,
      intent_pages:         6 * Object.keys(CITIES).length,
      category_pages:       CATEGORY_SLUGS.length * Object.keys(CITIES).length,
      blog_pages:           blogPages.length,
      blog_views:           blogViews,
      blog_signups:         blogSignups,
    },
    // Breakdowns
    top_10_pages:  pages.slice(0, 10),
    top_cities,
    top_intents,
    top_blog,
    schema_coverage,
    // Full sorted list
    pages,
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// AI OPERATING SYSTEM — Admin Agent Routes
// ═══════════════════════════════════════════════════════════════════════════════

function requireAgents(res) {
  if (!agentOrchestrator) {
    res.status(503).json({ error: 'Agent system initializing. Retry in a few seconds.' });
    return false;
  }
  return true;
}

// List available agents, scheduler status, and workflow templates
app.get('/api/admin/agents', adminAuth, (req, res) => {
  if (!agentOrchestrator) return res.status(503).json({ error: 'Agent system initializing.' });
  const agents = Object.entries(agentOrchestrator.agents).map(([name, ag]) => ({
    name,
    prompt_preview: ag.systemPrompt.slice(0, 200),
    claude_ready: !!ag.client,
  }));
  res.json({
    agents,
    anthropic_configured: !!process.env.ANTHROPIC_API_KEY,
    scheduler: agentScheduler ? agentScheduler.status() : null,
    workflow_templates: workflowEngine
      ? ['seo_audit', 'content_review', 'security_review', 'founder_acquisition', 'product_review']
      : [],
  });
});

// Revenue snapshot — the exact aggregate numbers the growth agent reasons over, plus the
// rule-based diagnosis. Read-only and needs no ANTHROPIC_API_KEY.
app.get('/api/admin/growth/snapshot', adminAuth, async (req, res) => {
  try {
    const { collectGrowthSnapshot, diagnose, listWaitingMembers, listInterestedMembers } = await import('./agents/growth-metrics.js');
    // `waiting` and `interested` have names and emails for the founder to write to; the agent only ever gets `snapshot`.
    const [snapshot, waiting, interested] = await Promise.all([
      collectGrowthSnapshot(supabase), listWaitingMembers(supabase),
      // null = unknown, never an empty list: a failed read must not look like "nobody wants it".
      listInterestedMembers(supabase).catch(e => { console.error('Premium interest list error:', e.message); return null; }),
    ]);
    res.json({ snapshot, diagnosis: diagnose(snapshot), waiting, interested });
  } catch (e) {
    console.error('Growth snapshot error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Create a queued task
app.post('/api/admin/agents/task', adminAuth, async (req, res) => {
  if (!requireAgents(res)) return;
  try {
    const { type, agent, payload, priority } = req.body;
    if (!type || !agent) return res.status(400).json({ error: 'type and agent required' });
    const task = await agentOrchestrator.createTask({
      type: String(type).trim(),
      agent: String(agent).trim(),
      payload: payload || {},
      priority: Number(priority) || 5,
      createdBy: req.user.id,
    });
    res.json({ ok: true, task });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// Execute a pending/failed task now (sync — times out at 60s max via client)
app.post('/api/admin/agents/task/:id/execute', adminAuth, async (req, res) => {
  if (!requireAgents(res)) return;
  try {
    const result = await agentOrchestrator.executeTask(req.params.id);
    res.json({ ok: true, result });
  } catch (e) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Retry a failed task
app.post('/api/admin/agents/task/:id/retry', adminAuth, async (req, res) => {
  if (!requireAgents(res)) return;
  try {
    await agentOrchestrator.retryTask(req.params.id);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

// List tasks with optional filters
app.get('/api/admin/agents/tasks', adminAuth, async (req, res) => {
  if (!requireAgents(res)) return;
  try {
    const { status, agent, limit } = req.query;
    const tasks = await agentOrchestrator.listTasks({
      status: status || undefined,
      agent: agent || undefined,
      limit: Math.min(Number(limit) || 50, 200),
    });
    res.json({ tasks });
  } catch (e) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Get a single task with full result and logs
app.get('/api/admin/agents/task/:id', adminAuth, async (req, res) => {
  if (!requireAgents(res)) return;
  try {
    const task = await agentOrchestrator.getTask(req.params.id);
    res.json(task);
  } catch (e) {
    res.status(404).json({ error: e.message });
  }
});

// Run agent directly (no task record created — for quick queries)
app.post('/api/admin/agents/run', adminAuth, async (req, res) => {
  if (!requireAgents(res)) return;
  try {
    const { agent, message, context } = req.body;
    if (!agent || !message) return res.status(400).json({ error: 'agent and message required' });
    const result = await agentOrchestrator.runDirect(
      String(agent).trim(),
      String(message),
      context || {}
    );
    res.json({ ok: true, result });
  } catch (e) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

// List agent memory entries
app.get('/api/admin/agents/memory', adminAuth, async (req, res) => {
  if (!agentMemory) return res.status(503).json({ error: 'Agent memory initializing.' });
  try {
    const { agent, category, limit } = req.query;
    const entries = await agentMemory.list({
      agent: agent || undefined,
      category: category || undefined,
      limit: Math.min(Number(limit) || 100, 500),
    });
    res.json({ entries });
  } catch (e) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Delete a memory entry
app.delete('/api/admin/agents/memory/:id', adminAuth, async (req, res) => {
  if (!agentMemory) return res.status(503).json({ error: 'Agent memory initializing.' });
  try {
    await agentMemory.delete(req.params.id);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── WORKFLOW ROUTES ──

function requireWorkflows(res) {
  if (!workflowEngine) { res.status(503).json({ error: 'Workflow engine initializing.' }); return false; }
  return true;
}

// List workflows
app.get('/api/admin/agents/workflows', adminAuth, async (req, res) => {
  if (!requireWorkflows(res)) return;
  try {
    const { status, limit } = req.query;
    const workflows = await workflowEngine.list({ status: status || undefined, limit: Math.min(Number(limit) || 50, 200) });
    res.json({ workflows });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Internal server error' }); }
});

// Create and start a workflow from a template
app.post('/api/admin/agents/workflow', adminAuth, async (req, res) => {
  if (!requireWorkflows(res)) return;
  try {
    const { template, context } = req.body;
    if (!template) return res.status(400).json({ error: 'template required' });
    const wf = await workflowEngine.create({ template, context: context || {}, createdBy: req.user.id });
    res.json({ ok: true, workflow: wf });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

// Get single workflow details
app.get('/api/admin/agents/workflow/:id', adminAuth, async (req, res) => {
  if (!requireWorkflows(res)) return;
  try {
    const wf = await workflowEngine.get(req.params.id);
    res.json(wf);
  } catch (e) { res.status(404).json({ error: e.message }); }
});

// Advance one step
app.post('/api/admin/agents/workflow/:id/advance', adminAuth, async (req, res) => {
  if (!requireWorkflows(res)) return;
  try {
    const wf = await workflowEngine.advance(req.params.id);
    res.json({ ok: true, workflow: wf });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Internal server error' }); }
});

// Run all remaining steps (sync — may take 30-90s for multi-step workflows)
app.post('/api/admin/agents/workflow/:id/run-all', adminAuth, async (req, res) => {
  if (!requireWorkflows(res)) return;
  try {
    const wf = await workflowEngine.runAll(req.params.id);
    res.json({ ok: true, workflow: wf });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Internal server error' }); }
});

// Pause a running workflow
app.post('/api/admin/agents/workflow/:id/pause', adminAuth, async (req, res) => {
  if (!requireWorkflows(res)) return;
  try { await workflowEngine.pause(req.params.id); res.json({ ok: true }); }
  catch (e) { console.error(e); res.status(500).json({ error: 'Internal server error' }); }
});

// Resume a paused workflow
app.post('/api/admin/agents/workflow/:id/resume', adminAuth, async (req, res) => {
  if (!requireWorkflows(res)) return;
  try { await workflowEngine.resume(req.params.id); res.json({ ok: true }); }
  catch (e) { console.error(e); res.status(500).json({ error: 'Internal server error' }); }
});

// Scheduler live status
app.get('/api/admin/agents/scheduler', adminAuth, (req, res) => {
  res.json(agentScheduler ? agentScheduler.status() : { active: false, reason: 'not initialized' });
});

// ═══════════════════════════════════════════════════════════════════════════════
// LANGGRAPH ORCHESTRATOR BRIDGE — proxies to services/ai-orchestrator (Python)
// Falls back gracefully if the LangGraph service is not running.
// ═══════════════════════════════════════════════════════════════════════════════

const LANGGRAPH_URL    = process.env.LANGGRAPH_URL    || 'http://localhost:8000';
const ORCH_SECRET      = process.env.ORCHESTRATOR_SECRET || '';
const LANGGRAPH_ENABLED = !!process.env.LANGGRAPH_URL;

async function lgFetch(path, opts = {}, { retries = 2, timeoutMs = 90_000 } = {}) {
  const { default: nodeFetch } = await import('node-fetch').catch(() => ({ default: null }));
  const fetchFn = nodeFetch || globalThis.fetch;
  if (!fetchFn) throw new Error('No fetch available');
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const r = await fetchFn(LANGGRAPH_URL + path, {
        ...opts,
        headers: {
          'Content-Type':          'application/json',
          'x-orchestrator-secret': ORCH_SECRET,
          ...(opts.headers || {}),
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      const body = await r.json();
      if (!r.ok) throw new Error(body?.detail || `Orchestrator ${r.status}`);
      return body;
    } catch (err) {
      lastErr = err;
      // Don't retry on auth or bad-request errors
      if (err.message?.includes('401') || err.message?.includes('400')) throw err;
      if (attempt < retries) await new Promise(r => setTimeout(r, 500 * (attempt + 1)));
    }
  }
  throw lastErr;
}

// LangGraph service status
app.get('/api/admin/langgraph/status', adminAuth, async (req, res) => {
  if (!LANGGRAPH_ENABLED) return res.json({ enabled: false, message: 'Set LANGGRAPH_URL to enable' });
  try {
    const data = await lgFetch('/health');
    res.json({ enabled: true, ...data });
  } catch (e) {
    res.json({ enabled: true, reachable: false, error: e.message });
  }
});

// Graph topology
app.get('/api/admin/langgraph/topology', adminAuth, async (req, res) => {
  try { res.json(await lgFetch('/graph/topology')); }
  catch (e) { res.status(503).json({ error: 'Service unavailable' }); }
});

// Run workflow (sync)
app.post('/api/admin/langgraph/run', adminAuth, async (req, res) => {
  try {
    const { task_type, payload } = req.body;
    if (!task_type) return res.status(400).json({ error: 'task_type required' });
    const data = await lgFetch('/run', {
      method: 'POST',
      body: JSON.stringify({ task_type, payload: payload || {} }),
    });
    res.json(data);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Internal server error' }); }
});

// Queue async workflow
app.post('/api/admin/langgraph/run/async', adminAuth, async (req, res) => {
  try {
    const { task_type, payload } = req.body;
    if (!task_type) return res.status(400).json({ error: 'task_type required' });
    const data = await lgFetch('/run/async', {
      method: 'POST',
      body: JSON.stringify({ task_type, payload: payload || {} }),
    });
    res.json(data);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Internal server error' }); }
});

// List executions
app.get('/api/admin/langgraph/executions', adminAuth, async (req, res) => {
  try {
    const qs = new URLSearchParams({ limit: req.query.limit || 50, ...(req.query.status ? { status: req.query.status } : {}) });
    res.json(await lgFetch(`/executions?${qs}`));
  } catch (e) { res.status(503).json({ error: 'Service unavailable' }); }
});

// Get single execution + traces
app.get('/api/admin/langgraph/execution/:id', adminAuth, async (req, res) => {
  try { res.json(await lgFetch(`/execution/${req.params.id}`)); }
  catch (e) { res.status(404).json({ error: e.message }); }
});

// ── ADMIN BOOTSTRAP ──
// BUG FIX 2: bootstrapLimiter (10/hr) prevents brute-forcing ADMIN_SECRET
app.post('/api/admin/bootstrap', bootstrapLimiter, async (req, res) => {
  try {
    let { email, secret } = req.body;
    if (!timingSafeStringEqual(secret, ADMIN_SECRET)) return res.status(403).json({ error: 'Invalid secret' });
    if (!email) return res.status(400).json({ error: 'Email required' });
    email = String(email).trim().toLowerCase();
    const { data: user } = await supabase.from('users')
      .select('id').eq('email', email).maybeSingle();
    if (!user) return res.status(404).json({ error: 'User not found' });
    await supabase.from('users').update({ role: 'admin' }).eq('id', user.id);
    authCacheInvalidate(user.id); // role just changed
    res.json({ ok: true });
  } catch(e) {
    console.error('Admin bootstrap error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
// PAYMENTS — Razorpay
// ═══════════════════════════════════════════════════════════════════════════════

// Plan definitions — amounts in smallest currency unit (paise for INR, cents for USD)
const PLANS = {
  monthly: {
    INR: { amount: 24900, label: '₹249/month', base: 249, gst: 0, currency: 'INR' },
    USD: { amount: 1900,  label: '$19/month',  base: 19,  gst: 0, currency: 'USD' },
    days: 30,
  },
  quarterly: {
    INR: { amount: 59900, label: '₹599/quarter', base: 599, gst: 0, currency: 'INR' },
    USD: { amount: 3900,  label: '$39/quarter',  base: 39,  gst: 0, currency: 'USD' },
    days: 90,
  },
  yearly: {
    INR: { amount: 199900, label: '₹1,999/year', base: 1999, gst: 0, currency: 'INR' },
    USD: { amount: 12900,  label: '$129/year',   base: 129,  gst: 0, currency: 'USD' },
    days: 365,
  },
};
const planPrice = (plan, currency) => (Object.hasOwn(PLANS, plan) ? PLANS[plan][currency] : undefined);
const INVALID_PLAN = 'Invalid plan. Choose monthly, quarterly or yearly';

// ── PAYMENT SESSION — issues a short-lived scoped token so the full JWT never touches a URL ──
// Mobile app calls this, gets payment_token (15 min), opens upgrade?s=payment_token
app.post('/api/payments/session', auth, (req, res) => {
  const paymentToken = jwt.sign(
    { id: req.user.id, scope: 'payment' },
    JWT_SECRET,
    { expiresIn: '15m' }
  );
  res.json({ payment_token: paymentToken });
});

// ── GET PAYMENT CONFIG (public — used by upgrade page before auth) ──
app.get('/api/payments/config', (req, res) => {
  res.json({
    key_id:  process.env.RAZORPAY_KEY_ID || '',
    enabled: !!razorpay && !PAYMENTS_PAUSED,
    plans: {
      monthly:   { INR: PLANS.monthly.INR,   USD: PLANS.monthly.USD   },
      quarterly: { INR: PLANS.quarterly.INR, USD: PLANS.quarterly.USD },
      yearly:    { INR: PLANS.yearly.INR,    USD: PLANS.yearly.USD    },
    },
  });
});

// ── PREMIUM INTEREST: "Notify me" on the upgrade page while checkout is off ──
// Stored in the existing feedback table, one row per member. The admin sees the list with the revenue
// snapshot (agents/growth-metrics.js listInterestedMembers); nothing is sent automatically.
const PREMIUM_INTEREST_CATEGORY = 'Premium interest'; // must match agents/growth-metrics.js
async function hasPremiumInterest(userId) {
  const { data, error } = await supabase.from('feedback').select('id')
    .eq('user_id', userId).eq('category', PREMIUM_INTEREST_CATEGORY).limit(1);
  if (error) throw new Error(error.message);
  return !!data?.length;
}
app.get('/api/premium-interest', auth, async (req, res) => {
  try { res.json({ interested: await hasPremiumInterest(req.user.id) }); }
  catch (e) {
    console.error('Premium interest read error:', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});
app.post('/api/premium-interest', auth, eventsLimiter, async (req, res) => {
  try {
    const plan = req.body?.plan;
    const cur = req.body?.currency === 'USD' ? 'USD' : 'INR';
    const price = planPrice(plan, cur);
    if (!price) return res.status(400).json({ error: INVALID_PLAN });
    if (!(await hasPremiumInterest(req.user.id))) {
      const { error } = await supabase.from('feedback').insert({
        user_id: req.user.id, category: PREMIUM_INTEREST_CATEGORY,
        message: price.label, created_at: new Date().toISOString(),
      });
      if (error) throw new Error(error.message);
    }
    res.json({ ok: true, interested: true });
  } catch (e) {
    console.error('Premium interest save error:', e.message);
    res.status(500).json({ error: 'Could not save that. Please try again.' });
  }
});

// ── CREATE ORDER ──
app.post('/api/payments/create-order', auth, async (req, res) => {
  try {
    if (PAYMENTS_PAUSED) return res.status(503).json({ error: 'Premium is not on sale yet' });
    if (!razorpay) return res.status(503).json({ error: 'Payments not configured on this server' });
    // Must be called with a payment-scoped token (not the full auth JWT)
    if (req.user.scope !== 'payment') return res.status(403).json({ error: 'Use a payment session token. Call POST /api/payments/session first' });

    const { plan, currency } = req.body;
    const cur = (currency === 'USD') ? 'USD' : 'INR';
    const planDetails = planPrice(plan, cur);
    if (!planDetails) return res.status(400).json({ error: INVALID_PLAN });

    // Reuse a recent unpaid order for the same purchase instead of minting a duplicate. This used to
    // answer 409 "wait 15 minutes", which locked out anyone who closed the Razorpay window and came
    // straight back. A Razorpay order stays payable until it is paid and can be paid only once, so
    // handing the same one back is safe. Currency and amount must match: the order was priced with them.
    const { data: openOrders } = await supabase.from('payments')
      .select('id, amount, currency').eq('user_id', req.user.id).eq('plan', plan).eq('status', 'created')
      .eq('currency', cur).eq('amount', planDetails.amount)
      .gte('created_at', new Date(Date.now() - 15 * 60 * 1000).toISOString()) // within 15 min
      .order('created_at', { ascending: false }).limit(1);
    if (openOrders?.length) {
      const open = openOrders[0];
      return res.json({ order_id: open.id, amount: open.amount, currency: open.currency, plan, label: planDetails.label });
    }

    const receipt = `byn_${req.user.id}_${Date.now()}`.slice(0, 40);
    const order = await razorpay.orders.create({
      amount:   planDetails.amount,
      currency: cur,
      receipt,
      notes:    { userId: req.user.id, plan, currency: cur },
    });

    // Record pending payment in DB
    await supabase.from('payments').insert({
      id:                order.id,
      user_id:           req.user.id,
      razorpay_order_id: order.id,
      plan,
      currency:          cur,
      amount:            planDetails.amount,
      status:            'created',
      created_at:        new Date().toISOString(),
    });

    res.json({
      order_id: order.id,
      amount:   order.amount,
      currency: order.currency,
      plan,
      label:    planDetails.label,
    });
  } catch(e) {
    console.error('Create order error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── PAYMENT ENTITLEMENT: ATOMIC + IDEMPOTENT ──
// The ONLY place a paid payment becomes a premium entitlement — used by both
// /api/payments/verify and the Razorpay webhook. Everything that must happen
// together (lock the payment row, re-check it is still unpaid, mark it paid,
// extend premium) runs inside ONE Postgres transaction —
// process_payment_entitlement(), migrations/022 — so:
//   * one payment -> one grant, however many verify/webhook calls race: the
//     function locks the payment row, so concurrent callers queue behind it and
//     the losers see status='paid' and get outcome 'already_processed';
//   * a failure applying the entitlement rolls the "paid" marker back too, so a
//     payment can never be left paid without its entitlement (the old code
//     marked it paid even when the premium write had failed).
// `storedPlan` MUST be the plan read from the payment/order row (A4) — the
// function re-checks it against the stored row and the days come from PLANS.
// Fails closed: if the RPC errors (including migration 022 not applied) this
// throws, the caller answers 5xx, nothing is granted, and Razorpay retries the
// webhook.
async function processPaymentEntitlement(orderId, paymentId, storedPlan) {
  const planDef = PLANS[storedPlan] || PLANS.monthly;
  const { data, error } = await supabase.rpc('process_payment_entitlement', {
    p_order_id:   orderId,
    p_payment_id: paymentId,
    p_plan:       storedPlan,
    p_days:       planDef.days,
  });
  if (error) {
    console.error('[payments] process_payment_entitlement failed (has migrations/022 been applied?):', error.message);
    throw new Error(`process_payment_entitlement: ${error.message}`);
  }
  const outcome = data && data.outcome;
  if (outcome === 'granted') {
    authCacheInvalidate(data.user_id); // premium just changed
    return { granted: true, outcome, expiresAt: data.expires_at, userId: data.user_id };
  }
  if (outcome === 'already_processed' || outcome === 'not_found') return { granted: false, outcome };
  // A refund / lost dispute for this payment was recorded BEFORE its capture was processed (Razorpay can
  // deliver out of order): migration 027 marks the payment refunded / chargeback_lost and grants nothing.
  if (outcome === 'already_reversed') return { granted: false, outcome, userId: data.user_id };
  throw new Error(`process_payment_entitlement: unexpected result ${JSON.stringify(data)}`);
}

// ── REFUND / DISPUTE REVERSALS (migration 027) ──
// One refund.* / payment.dispute.* webhook event -> process_payment_reversal(): ledger row (idempotent on
// the Razorpay event id), payment status, and - only for a FULL refund or a LOST dispute - removal of
// exactly the days that payment contributed. Partial refund / dispute opened = record only. All of it is
// one Postgres transaction; any failure throws so the webhook answers 5xx and Razorpay redelivers.
const PAYMENT_REVERSAL_EVENT_RE = /^(refund\.|payment\.dispute\.)/;
const SLACK_PAYMENTS_WEBHOOK_URL = process.env.SLACK_PAYMENTS_WEBHOOK_URL || null;
async function handlePaymentReversalEvent(event, rawBody, eventIdHeader) {
  const entity = event.payload?.refund?.entity || event.payload?.dispute?.entity;
  const paymentId = entity?.payment_id;
  if (!entity || typeof paymentId !== 'string' || !paymentId) {
    // Nothing a retry could fix: acknowledge, but leave a trace.
    console.warn(`[payments/webhook] ${event.event}: no entity / payment_id in the payload - acknowledged, not recorded`);
    return;
  }
  // x-razorpay-event-id is unique per event and is the idempotency key. If Razorpay ever omits it, a hash of the
  // exact signed body is just as stable across redeliveries of the same event.
  const eventId = (typeof eventIdHeader === 'string' && eventIdHeader)
    ? eventIdHeader
    : 'body-sha256:' + crypto.createHash('sha256').update(rawBody).digest('hex');
  const planDays = Object.fromEntries(Object.entries(PLANS).map(([k, v]) => [k, v.days]));
  const { data, error } = await supabase.rpc('process_payment_reversal', {
    p_event_id:      eventId,
    p_event_type:    event.event,
    p_payment_id:    paymentId,
    p_entity_id:     typeof entity.id === 'string' ? entity.id : null,
    p_amount:        Number.isInteger(entity.amount) ? entity.amount : null,
    p_currency:      typeof entity.currency === 'string' ? entity.currency : null,
    p_entity_status: typeof entity.status === 'string' ? entity.status : null,
    p_payload:       entity,
    p_plan_days:     planDays,
  });
  if (error) {
    console.error('[payments] process_payment_reversal failed (has migrations/027 been applied?):', error.message);
    throw new Error(`process_payment_reversal: ${error.message}`);
  }
  const outcome = data && data.outcome;
  console.log(`[payments/webhook] ${event.event} payment=${paymentId} outcome=${outcome}${data?.detail ? ' ' + data.detail : ''}`);
  if (data?.user_changed && data.user_id) authCacheInvalidate(data.user_id); // premium just changed
  // Alert on what a human should look at: an opened dispute (response deadline), and anything we could not match
  // or refused to interpret. Fire-and-forget, never load-bearing; a no-op unless the optional URL is configured.
  if (event.event === 'payment.dispute.created' || outcome === 'unmatched' || outcome === 'rejected') {
    sendSlackWebhook(SLACK_PAYMENTS_WEBHOOK_URL,
      `BYN payments: ${event.event} for ${paymentId} -> ${outcome}${event.event === 'payment.dispute.created' ? ' (respond to the dispute in the Razorpay dashboard before its deadline)' : ''}`)
      .catch(e => console.error('Payments Slack alert failed:', e.message));
  }
}

// ── VERIFY PAYMENT + ACTIVATE PREMIUM ──
app.post('/api/payments/verify', auth, async (req, res) => {
  try {
    if (!razorpay) return res.status(503).json({ error: 'Payments not configured' });
    if (req.user.scope !== 'payment') return res.status(403).json({ error: 'Use a payment session token' });

    // `plan` is deliberately NOT used as an entitlement input — see the
    // orderRec lookup below. It is only captured to flag a mismatch.
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature, plan: clientPlan } = req.body;
    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature)
      return res.status(400).json({ error: 'Missing payment fields' });

    // Verify HMAC-SHA256 signature — this is the only trustworthy confirmation
    const body     = `${razorpay_order_id}|${razorpay_payment_id}`;
    const expected = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(body).digest('hex');

    if (expected !== razorpay_signature)
      return res.status(400).json({ error: 'Invalid payment signature, possible tampering' });

    // SECURITY: Order-ownership check — a valid signature only proves the
    // {order_id, payment_id} pair was really paid, not that the caller is who
    // paid. Without this, anyone who captures another user's client-side
    // Razorpay callback (order_id/payment_id/signature are all visible in the
    // browser) could race their own /verify call in first and get premium
    // activated on their own account for someone else's payment.
    //
    // The order row is also the ONLY source of truth for which plan was
    // purchased (written server-side at create-order, from the plan/currency
    // the server priced the Razorpay order with). The signature covers
    // order_id|payment_id only, so a client-supplied `plan` is unauthenticated
    // input and must never decide the entitlement.
    const { data: orderRec } = await supabase.from('payments')
      .select('user_id, plan').eq('id', razorpay_order_id).maybeSingle();
    if (!orderRec) return res.status(404).json({ error: 'Order not found' });
    if (orderRec.user_id !== req.user.id)
      return res.status(403).json({ error: 'This order does not belong to you' });
    if (clientPlan !== undefined && clientPlan !== orderRec.plan) {
      console.warn(`[payments/verify] client plan ${JSON.stringify(clientPlan)} != stored order plan ${JSON.stringify(orderRec.plan)} (order ${razorpay_order_id}); using the stored plan`);
    }

    // BUG FIX 1: Replay-attack guard — reject any payment_id already consumed by a DIFFERENT user.
    // Without this, anyone holding a valid {order_id, payment_id, signature} tuple can
    // replay it on a different account and get free premium.
    // IMPORTANT: If the SAME user's payment was already recorded (e.g. webhook fired before
    // the client verify call), treat it as success — don't punish the legitimate buyer.
    const { data: existingPayment } = await supabase.from('payments')
      .select('id, user_id, status')
      .eq('razorpay_payment_id', razorpay_payment_id)
      .maybeSingle();
    if (existingPayment) {
      if (existingPayment.user_id === req.user.id) {
        // Refunded / lost to a dispute (migration 027): the buyer must not be shown the premium success screen.
        if (existingPayment.status === 'refunded' || existingPayment.status === 'chargeback_lost')
          return res.status(409).json({ error: 'This payment was refunded or reversed' });
        // Same user — already activated (webhook was faster). Return success so the
        // client transitions to the premium success screen correctly.
        const { data: me } = await supabase.from('users').select('*').eq('id', req.user.id).maybeSingle();
        return res.json({ ok: true, user: me ? clean(me) : null, alreadyActivated: true });
      }
      // Different user attempting to redeem someone else's payment — block it.
      return res.status(409).json({ error: 'Payment already redeemed, replay attack detected' });
    }

    // Activate premium — extends from whichever is later, current expiry or
    // now, rather than replacing it (locked spec, repurchase-before-expiry
    // decision: a user with remaining paid time left must not lose it to a
    // second purchase) — atomically and idempotently: see
    // processPaymentEntitlement. Same stored-plan derivation as the webhook,
    // through the very same function, so both paths grant identical
    // entitlements from the same persisted row.
    const result = await processPaymentEntitlement(razorpay_order_id, razorpay_payment_id, orderRec.plan);
    if (result.outcome === 'not_found') return res.status(404).json({ error: 'Order not found' });
    // The payment was refunded / lost to a dispute before this verify ran: nothing was granted.
    if (result.outcome === 'already_reversed') return res.status(409).json({ error: 'This payment was refunded or reversed' });
    if (!result.granted) {
      // Lost the race to a concurrent verify/webhook that processed this
      // payment first: the entitlement was applied exactly once, by them.
      // Treat exactly like "already activated" above — success for the buyer,
      // no second grant, no second e-mail.
      const { data: me } = await supabase.from('users').select('*').eq('id', req.user.id).maybeSingle();
      return res.json({ ok: true, user: me ? clean(me) : null, alreadyActivated: true });
    }
    const expiresAt = result.expiresAt;

    // Send confirmation email (non-blocking) — only the request that actually
    // granted reaches this point, so it is sent once per processed payment.
    const { data: u } = await supabase.from('users')
      .select('email, name').eq('id', req.user.id).maybeSingle();
    if (u && ResendClient) {
      const planLabel = { quarterly: 'Quarterly', yearly: 'Yearly' }[orderRec.plan] || 'Monthly';
      ResendClient.emails.send({
        from: EMAIL_FROM,
        to:   u.email,
        subject: '🎉 Welcome to BYN Premium!',
        html: `
          <div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:32px">
            <h2 style="color:#0F766E">You're Premium! 🎉</h2>
            <p>Hi ${greetingName(u.name)},</p>
            <p>Your <strong>BYN ${planLabel} Premium</strong> is now active. Here's what you unlocked:</p>
            <ul style="color:#374151;line-height:2">
              <li>✅ 200 connects a day (was 30)</li>
              <li>✅ See everyone who wants to connect with you</li>
              <li>✅ 20 priority messages/month</li>
              <li>✅ Priority badge on your profile</li>
            </ul>
            <p>Active until: <strong>${new Date(expiresAt).toLocaleDateString('en-IN', { day:'numeric', month:'long', year:'numeric' })}</strong></p>
            <p style="color:#6B7280;font-size:13px">Build Your Network · buildyournetwork.online</p>
          </div>`,
      }).catch(() => {});
    }

    res.json({ ok: true, premium: true, expires_at: expiresAt });
  } catch(e) {
    console.error('Verify payment error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── RAZORPAY WEBHOOK (server-to-server, Razorpay signs the body) ──
// Set webhook URL in Razorpay dashboard: https://buildyournetwork.online/api/payments/webhook
// Events to subscribe: payment.captured, plus refund.processed, refund.failed, payment.dispute.created,
// payment.dispute.won, payment.dispute.lost (and optionally the other refund.* / payment.dispute.* events -
// they are recorded without effect). Enable the refund/dispute ones only once migration 027 and this code are live.
app.post('/api/payments/webhook', async (req, res) => {
  try {
    // BUG FIX 10: Webhook secret must be its own env var — never fall back to key_secret
    // (they are different values; Razorpay signs webhooks with a separate secret)
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!webhookSecret) {
      console.error('RAZORPAY_WEBHOOK_SECRET not configured — rejecting webhook');
      return res.status(503).json({ error: 'Webhook not configured' });
    }

    const sig  = req.headers['x-razorpay-signature'];
    const body = req.rawBody; // raw Buffer captured by express.json verify callback
    const expected = crypto.createHmac('sha256', webhookSecret).update(body).digest('hex');

    if (!timingSafeStringEqual(sig, expected)) return res.status(400).json({ error: 'Invalid webhook signature' });

    const event = JSON.parse(body.toString());
    if (event.event === 'payment.captured') {
      const payment  = event.payload.payment.entity;
      const orderId  = payment.order_id;
      const payId    = payment.id;

      // Find the pending payment record
      const { data: payRec } = await supabase.from('payments')
        .select('*').eq('razorpay_order_id', orderId).maybeSingle();
      // 'created' = not yet processed. Any other status (paid, refunded, disputed, ...) is already
      // processed; the authoritative check is still the row lock inside the function.
      if (payRec && payRec.status === 'created') {
        // Same atomic, idempotent path as /api/payments/verify (see
        // processPaymentEntitlement) — both paths must agree, since either can
        // be the one that actually lands first for a given purchase, and they
        // routinely arrive together. The `status !== 'paid'` check above is
        // only a cheap shortcut on a possibly-stale read; the authoritative
        // "already paid?" check happens under a row lock inside the function.
        // Throws on failure -> 500 below -> Razorpay redelivers.
        await processPaymentEntitlement(payRec.id, payId, payRec.plan);
      }
    } else if (PAYMENT_REVERSAL_EVENT_RE.test(String(event.event || ''))) {
      // Refunds and disputes (migration 027). Throws on failure -> 500 below -> Razorpay redelivers.
      await handlePaymentReversalEvent(event, body, req.headers['x-razorpay-event-id']);
    }
    res.json({ ok: true });
  } catch(e) {
    console.error('Webhook error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── RESEND WEBHOOK (proactive suppression tracking) ──
// Optional, additive hardening beyond the reactive suppression check in
// sendOtpEmail(): a bounce/complaint can happen on an address we haven't
// tried again yet (e.g. it just went bad at the provider's end), so this
// lets Resend tell us before our own next attempt instead of only finding
// out reactively. Not required for the core fix — issueAndSendOtp() already
// stops retrying an address the moment WE get a suppression-shaped rejection
// from our own send call, with or without this endpoint configured.
//
// To activate: in the Resend dashboard, add a webhook pointing at
// https://buildyournetwork.online/api/webhooks/resend, subscribed to
// email.bounced and email.complained, then set RESEND_WEBHOOK_SECRET to the
// "whsec_..." signing secret it gives you. Until that env var is set this
// route safely no-ops (503, does not crash, does not affect email sending).
// Resend signs webhooks using the Svix format: HMAC-SHA256 over
// "{svix-id}.{svix-timestamp}.{raw body}", secret is base64 after "whsec_",
// signature header holds one or more space-separated "v1,<base64>" values.
app.post('/api/webhooks/resend', async (req, res) => {
  try {
    const webhookSecret = process.env.RESEND_WEBHOOK_SECRET;
    if (!webhookSecret) {
      console.error('RESEND_WEBHOOK_SECRET not configured — rejecting webhook');
      return res.status(503).json({ error: 'Webhook not configured' });
    }

    const svixId        = req.headers['svix-id'];
    const svixTimestamp = req.headers['svix-timestamp'];
    const svixSignature  = req.headers['svix-signature'];
    if (!svixId || !svixTimestamp || !svixSignature || !req.rawBody) {
      return res.status(400).json({ error: 'Missing webhook signature headers' });
    }

    const secretKey = Buffer.from(webhookSecret.replace(/^whsec_/, ''), 'base64');
    const signedContent = `${svixId}.${svixTimestamp}.${req.rawBody.toString()}`;
    const expected = crypto.createHmac('sha256', secretKey).update(signedContent).digest('base64');

    const providedSigs = String(svixSignature).split(' ').map(s => s.split(',')[1]).filter(Boolean);
    const valid = providedSigs.some(sig => {
      try { return timingSafeStringEqual(sig, expected); } catch { return false; }
    });
    if (!valid) return res.status(400).json({ error: 'Invalid webhook signature' });

    const event = JSON.parse(req.rawBody.toString());
    if (event.type === 'email.bounced' || event.type === 'email.complained') {
      const recipients = [].concat(event.data?.to || []).filter(Boolean);
      for (const rawEmail of recipients) {
        const email = String(rawEmail).trim().toLowerCase();
        await supabase.from('users').update({
          email_suppressed: true,
          email_suppressed_reason: event.type === 'email.bounced' ? 'bounced' : 'complained',
          email_suppressed_at: new Date().toISOString(),
        }).eq('email', email);
        console.log(`[ResendWebhook] Marked suppressed: ${maskEmail(email)} (${event.type})`);
      }
    }
    res.json({ ok: true });
  } catch(e) {
    console.error('Resend webhook error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
// ONBOARDING
// ═══════════════════════════════════════════════════════════════════════════════

const onboardingLimiter = rateLimit({ windowMs: 60*1000, max: 20, message: { error: 'Slow down' } });

const ACQUISITION_SOURCES = [
  'LinkedIn','Instagram','Twitter/X','WhatsApp','Friend/Referral',
  'Google Search','Community/Event','YouTube','Other',
];
const VALID_INTENTS = [
  'Networking','Find Opportunities','Build Startup Connections','Find Co-founder',
  'Hiring','Find Clients','Mentorship','Learn from People','Community','Investment Opportunities',
];
// Maps display-intent to legacy intent key used by the match engine
const INTENT_LEGACY_MAP = {
  'Networking':                'explore-network',
  'Find Opportunities':        'explore-network',
  'Build Startup Connections': 'build-relationships',
  'Find Co-founder':           'collaborate',
  'Hiring':                    'build-relationships',
  'Find Clients':              'build-relationships',
  'Mentorship':                'learn-mentorship',
  'Learn from People':         'learn-mentorship',
  'Community':                 'build-relationships',
  'Investment Opportunities':  'explore-network',
};
const VALID_EXP_LEVELS    = ['Beginner','Intermediate','Advanced','Expert'];
const VALID_EMP_TYPES     = ['Full-time','Part-time','Freelancer','Founder','Self-employed','Student','Intern','Consultant','Open to Work','Other'];
const VALID_LINK_PLATFORMS = ['linkedin','twitter','portfolio','website','github','instagram'];
// Non-global URL test (avoids lastIndex stateful bug of /gi regex used with .test())
const URL_TEST_RE = /^https?:\/\/[^\s<>"']+$/i;

// GET /api/onboarding/stage
app.get('/api/onboarding/stage', auth, async (req, res) => {
  try {
    // req.userData may be the narrow, TTL-cached auth slice (id/banned/
    // premium/password_changed_at/deleted_at/role only — see authCacheSet),
    // which never carries onboarding_stage. Reading it directly on a cache
    // hit silently falls back to 'acquisition' regardless of the real
    // stage — reproduced directly: a DB-'complete' user got 'acquisition'
    // back from this endpoint while the auth cache was warm. Same fix as
    // the onboarding POST handlers below: reject the cached shape and
    // fetch the real row.
    let user = req.userData;
    if (user._cached) {
      const { data: fresh } = await supabase.from('users').select('*').eq('id', req.user.id).maybeSingle();
      if (!fresh) return res.status(404).json({ error: 'Not found' });
      user = fresh;
    }
    const stage = user.onboarding_stage || 'acquisition';
    if (!JOIN_PROOF_ON || stage === 'complete') return res.json({ stage });
    const proof = await hasConnection(user.id);
    if (proof.error) return res.status(503).json({ error: 'Service temporarily unavailable. Please try again shortly.' });
    // proof_required: the rule is on. proof_missing: this member still has to connect something.
    res.json({ stage, proof_required: true, proof_missing: !proof.yes });
  } catch(e) {
    console.error('Onboarding stage error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /api/onboarding/acquisition — Screen 1: "How did you hear about us?"
app.post('/api/onboarding/acquisition', onboardingLimiter, auth, async (req, res) => {
  try {
    // req.userData may be the narrow, TTL-cached auth slice (id/banned/
    // premium/password_changed_at/deleted_at/role only — see authCacheSet)
    // on a cache hit; it never carries email_verified or onboarding_stage.
    // Same reasoning and same fix as profileGuard/trustGuard/discoverGuard
    // above: reject the cached shape and fetch the real row.
    let user = req.userData;
    if (user._cached) {
      const { data: fresh } = await supabase.from('users').select('*').eq('id', req.user.id).maybeSingle();
      if (!fresh) return res.status(404).json({ error: 'Not found' });
      user = fresh;
    }
    // Verify-before-onboard: onboarding must not be reachable on an
    // unverified account.
    if (!user.email_verified) return res.status(403).json({ error: 'Verify your email first', code: 'EMAIL_NOT_VERIFIED' });
    const stage = user.onboarding_stage || 'acquisition';
    // 2026-11-30 onboarding redesign: this question is no longer the first
    // screen. The web app asks it, optionally, after onboarding (on the
    // "first matches" screen), so it is accepted at ANY stage. It only
    // advances the stage when it is answered first (older clients' order);
    // first-touch storage below means a repeat answer changes nothing.

    const { source, referral } = req.body;
    if (!source || !ACQUISITION_SOURCES.includes(source)) {
      return res.status(400).json({ error: 'Please select where you heard about us' });
    }
    const cleanReferral = (source === 'Friend/Referral' && referral)
      ? String(referral).trim().slice(0, 50) || null
      : null;

    // A24: first-touch attribution. A referred signup (POST /api/auth/magic-link/request with a
    // ref_code) already inserts { source: 'Friend/Referral', referral: referrer.id } here - an
    // objective, code-verified signal - before this screen is ever shown. This upsert used to be an
    // ordinary insert-or-REPLACE (`onConflict: 'user_id'` alone), so every user's generic self-report
    // here unconditionally overwrote that verified attribution, deterministically, on every referred
    // signup that completed onboarding - not a race, since onboarding always runs strictly after
    // signup. `ignoreDuplicates: true` makes this INSERT ... ON CONFLICT (user_id) DO NOTHING instead
    // of DO UPDATE: if a row already exists for this user (from signup, or - see below - from this
    // same screen), it is left untouched; only a user with no prior recorded source gets this one
    // written. Atomic at the database level, so this is also what makes concurrent submissions from
    // the same user converge on a single, stable, first-written value instead of racing each other -
    // still gated on `stage === 'acquisition'` above, so a genuine second submission after the stage
    // has already advanced still 409s, same as before; a client retry after a dropped response is a
    // harmless no-op either way, exactly the case the original comment ("so retries ... don't 500")
    // was written for.
    const { error: upsertErr } = await supabase.from('user_acquisition').upsert(
      { user_id: user.id, source, referral: cleanReferral },
      { onConflict: 'user_id', ignoreDuplicates: true }
    );
    if (upsertErr) throw new Error(upsertErr.message);

    let nextStage = stage;
    if (stage === 'acquisition') {
      const { error: updateErr } = await supabase.from('users')
        .update({ onboarding_stage: 'intent' }).eq('id', user.id);
      if (updateErr) throw new Error(updateErr.message);
      nextStage = 'intent';
    }

    const elapsedAcq = Math.round((Date.now() - new Date(user.created_at).getTime()) / 1000);
    console.log(`[Onboarding] userId=${user.id} acquisition answered at stage=${stage} elapsed=${elapsedAcq}s source=${source}`);
    res.json({ stage: nextStage });
  } catch(e) {
    console.error('Onboarding acquisition error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /api/onboarding/intent — Screen 2: "What brings you here?"
app.post('/api/onboarding/intent', onboardingLimiter, auth, async (req, res) => {
  try {
    // See /api/onboarding/acquisition above for why this re-fetch exists.
    let user = req.userData;
    if (user._cached) {
      const { data: fresh } = await supabase.from('users').select('*').eq('id', req.user.id).maybeSingle();
      if (!fresh) return res.status(404).json({ error: 'Not found' });
      user = fresh;
    }
    if (!user.email_verified) return res.status(403).json({ error: 'Verify your email first', code: 'EMAIL_NOT_VERIFIED' });
    const stage = user.onboarding_stage || 'acquisition';
    // Intent is now the FIRST screen; the acquisition question is optional
    // and asked later, so 'acquisition' (not yet answered) is accepted too.
    // 'profile' is accepted so "Back" from the profile step can change it.
    if (!['acquisition', 'intent', 'profile'].includes(stage)) return res.status(409).json({ error: 'Wrong onboarding stage', stage });

    const { intents } = req.body;
    if (!Array.isArray(intents) || intents.length === 0) {
      return res.status(400).json({ error: 'Please select at least one intent' });
    }
    const invalid = intents.filter(i => !VALID_INTENTS.includes(i));
    if (invalid.length) return res.status(400).json({ error: 'Invalid intent values: ' + invalid.join(', ') });

    const deduped = [...new Set(intents)];
    if (stage === 'profile') {
      // A changed answer (via Back) replaces the earlier one.
      const { error: delErr } = await supabase.from('user_intents').delete().eq('user_id', user.id);
      if (delErr) throw new Error(delErr.message);
    }
    const rows = deduped.map(intent => ({ id: uuidv4(), user_id: user.id, intent }));
    const { error: upsertErr } = await supabase.from('user_intents')
      .upsert(rows, { onConflict: 'user_id,intent', ignoreDuplicates: true });
    if (upsertErr) throw new Error(upsertErr.message);

    // Populate legacy `intent` field so match engine still works
    const legacyIntent = INTENT_LEGACY_MAP[deduped[0]] || 'explore-network';
    const { error: updateErr } = await supabase.from('users')
      .update({ onboarding_stage: 'profile', intent: legacyIntent }).eq('id', user.id);
    if (updateErr) throw new Error(updateErr.message);

    const elapsedInt = Math.round((Date.now() - new Date(user.created_at).getTime()) / 1000);
    console.log(`[Onboarding] userId=${user.id} stage=profile elapsed=${elapsedInt}s intents=${deduped.join(',')}`);
    res.json({ stage: 'profile' });
  } catch(e) {
    console.error('Onboarding intent error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /api/onboarding/profile — Screen 3: "Complete your profile"
// Every field is optional per submission — but onboarding only actually
// completes once PROFILE_COMPLETION_THRESHOLD is met (see below). A user
// can resubmit this endpoint repeatedly while stage stays 'profile',
// accumulating fields across attempts, exactly like an empty submission
// always could before.
app.post('/api/onboarding/profile', onboardingLimiter, auth, async (req, res) => {
  try {
    // See /api/onboarding/acquisition above for why this re-fetch exists —
    // doubly so here: below this point user.skills/user.interests are read
    // to merge into (not replace), which a narrow cached object would
    // silently treat as empty arrays.
    let user = req.userData;
    if (user._cached) {
      const { data: fresh } = await supabase.from('users').select('*').eq('id', req.user.id).maybeSingle();
      if (!fresh) return res.status(404).json({ error: 'Not found' });
      user = fresh;
    }
    if (!user.email_verified) return res.status(403).json({ error: 'Verify your email first', code: 'EMAIL_NOT_VERIFIED' });
    const stage = user.onboarding_stage || 'acquisition';
    if (stage !== 'profile') return res.status(409).json({ error: 'Wrong onboarding stage', stage });
    // The joining rule. The message names the site because the mobile apps have no screen for this step.
    if (JOIN_PROOF_ON) {
      const proof = await hasConnection(user.id);
      if (proof.error) return res.status(503).json({ error: 'Service temporarily unavailable. Please try again shortly.' });
      if (!proof.yes) return res.status(403).json({ error: 'To join BYN, connect LinkedIn, GitHub or a work email at buildyournetwork.online first.', code: 'JOIN_PROOF_REQUIRED' });
    }

    const { headline, bio, profession, company_name, industry, experience_level, location, interests, working_on, currently_exploring, skills, education, work, social_links } = req.body;

    // Validate
    const errors = [];
    const company = whyNow.validateProfileFields({ company_name }, user, Date.now());
    if (company.error) errors.push({ field: 'company_name', error: company.error });
    let cleanHeadline = headline ? String(headline).trim().slice(0, 80) : undefined;
    if (cleanHeadline === '') cleanHeadline = undefined;

    let cleanBio = (bio !== undefined && bio !== null) ? String(bio).trim() : undefined;
    if (cleanBio === '') cleanBio = undefined;
    if (cleanBio !== undefined && cleanBio.length < 10) {
      errors.push({ field: 'bio', error: 'Bio must be at least 10 characters long.' });
    }
    if (cleanBio && cleanBio.length > 180) cleanBio = cleanBio.slice(0, 180);

    const cleanExp = (experience_level && VALID_EXP_LEVELS.includes(experience_level)) ? experience_level : undefined;
    if (experience_level && !cleanExp) errors.push({ field: 'experience_level', error: 'Invalid experience level' });

    if (errors.length) return res.status(400).json({ errors });

    // Build user updates. onboarding_stage is NOT set unconditionally here
    // anymore — it's decided below, once profile_score is known, so that
    // "onboarding complete" and "passes profileGuard" can never disagree
    // (previously any submission, including a fully empty one, flipped
    // onboarding_stage to 'complete' regardless of profile_score, which is
    // exactly how a user could finish onboarding and then immediately hit
    // profileGuard's 403 PROFILE_INCOMPLETE on their first Connect/Swipe).
    const userUpdates = {};
    if (cleanHeadline !== undefined) userUpdates.headline  = sanitize(cleanHeadline);
    if (cleanBio      !== undefined) userUpdates.bio       = sanitize(cleanBio);
    if (profession) userUpdates.profession  = sanitize(String(profession).trim().slice(0, 100));
    // This screen says the company is shown on the profile (migration 032).
    if (company.updates.company_name) Object.assign(userUpdates, { company_name: company.updates.company_name, company_public: true });
    if (industry)   userUpdates.industry    =sanitize(String(industry).trim().slice(0, 100));
    if (cleanExp)   userUpdates.experience_level = cleanExp;
    if (location)   userUpdates.location    = sanitize(String(location).trim().slice(0, 100));
    if (working_on) userUpdates.working_on  = sanitize(String(working_on).trim().slice(0, 200));
    if (currently_exploring) userUpdates.currently_exploring = sanitize(String(currently_exploring).trim().slice(0, 200));

    // Skills — merge into existing skills[] array
    if (Array.isArray(skills) && skills.length) {
      const newSkills = [...new Set(skills.map(s => sanitize(String(s).trim())).filter(Boolean))].slice(0, 10);
      userUpdates.skills = [...new Set([...(user.skills || []), ...newSkills])];
    }

    // Interests — merge into existing interests[] array
    if (Array.isArray(interests) && interests.length) {
      const newInts = [...new Set(interests.map(i => sanitize(String(i).trim())).filter(Boolean))];
      userUpdates.interests = [...new Set([...(user.interests || []), ...newInts])];
    }

    // Social links — map platform names directly to user columns
    if (Array.isArray(social_links)) {
      for (const link of social_links) {
        if (!link || !VALID_LINK_PLATFORMS.includes(link.platform)) continue;
        const rawUrl = link.url ? String(link.url).trim() : '';
        if (!rawUrl || !URL_TEST_RE.test(rawUrl)) continue;
        userUpdates[link.platform] = sanitize(rawUrl.slice(0, 300));
      }
    }

    // Recalculate scores with updated values before writing
    const merged = { ...user, ...userUpdates };
    userUpdates.trust_score         = await trustFor(merged);
    userUpdates.profile_score       = calcProfileScore(merged);
    userUpdates.is_profile_complete = isProfileComplete(merged);

    // 2026-11-30 redesign ("value first"): onboarding now finishes with just
    // a photo (plus the name and goal it already has), so people reach
    // Discover and see real matches before being asked for more. The full
    // bar (isProfileComplete: score >= 70 + photo) is unchanged and still
    // enforced by profileGuard on Connect / Swipe / Circles, where the web
    // app asks for the missing pieces inline. A photo stays required here
    // because Discover can neither show nor serve anyone without one.
    // 2026-12-30 (user's decision): role, what they're working on and a bio are
    // required too, so nobody joins as a face with nothing to go on. What they
    // did send is still saved, and members who had already joined aren't affected.
    // Who they'd like to meet is asked on the goal screen, so it goes first.
    const missing = [
      !hasDisplayableChar(merged.currently_exploring) && { field: 'currently_exploring', error: 'Say who you would like to meet to continue' },
      !(merged.photos || []).length && { field: 'photo', error: 'Add a profile photo to continue' },
      !hasDisplayableChar(merged.profession) && { field: 'profession', error: 'Add your role to continue' },
      !hasDisplayableChar(merged.working_on) && { field: 'working_on', error: 'Say what you are working on to continue' },
      !(hasDisplayableChar(merged.bio) && merged.bio.trim().length >= 10) && { field: 'bio', error: 'Write a short bio, at least 10 characters, to continue' },
    ].filter(Boolean);
    const qualifies = missing.length === 0;
    if (qualifies) {
      userUpdates.onboarding_stage = 'complete';
      userUpdates.onboarding_completed_at = new Date().toISOString();
      if (JOIN_PROOF_ON) userUpdates.joined_with_proof = true; // from here on they must keep one
    }

    const { error: updateErr } = await saveWithoutMissing(userUpdates, u => supabase.from('users').update(u).eq('id', user.id));
    if (updateErr) throw new Error(updateErr.message);
    if (qualifies && JOIN_PROOF_ON) {
      // Disconnected between the check above and joining: they haven't joined after all.
      const still = await hasConnection(user.id);
      if (still.yes === false) {
        const { error: undoErr } = await supabase.from('users').update({ onboarding_stage: 'profile', onboarding_completed_at: null, joined_with_proof: false }).eq('id', user.id);
        if (undoErr) throw new Error(undoErr.message);
        return res.status(403).json({ error: 'Connect LinkedIn, GitHub or a work email first.', code: 'JOIN_PROOF_REQUIRED' });
      }
    }

    // Education entries
    if (Array.isArray(education) && education.length) {
      const seenEdu = new Set();
      for (const entry of education) {
        const school     = entry.school     ? sanitize(String(entry.school).trim().slice(0, 200))     : null;
        const university = entry.university ? sanitize(String(entry.university).trim().slice(0, 200)) : null;
        const degree     = entry.degree     ? sanitize(String(entry.degree).trim().slice(0, 100))     : null;
        const field      = entry.field      ? sanitize(String(entry.field).trim().slice(0, 100))      : null;
        if (!school && !university && !degree && !field) continue;
        const key = [school, university, degree, field].join('|');
        if (seenEdu.has(key)) continue;
        seenEdu.add(key);
        // DB duplicate check using exact field matching
        let q = supabase.from('user_education').select('id').eq('user_id', user.id);
        q = school     ? q.eq('school', school)         : q.is('school', null);
        q = university ? q.eq('university', university) : q.is('university', null);
        q = degree     ? q.eq('degree', degree)         : q.is('degree', null);
        q = field      ? q.eq('field', field)           : q.is('field', null);
        const { data: dup } = await q.maybeSingle();
        if (dup) continue;
        await supabase.from('user_education').insert({ id: uuidv4(), user_id: user.id, school, university, degree, field });
      }
    }

    // Work entries
    if (Array.isArray(work) && work.length) {
      const seenWork = new Set();
      for (const entry of work) {
        const company   = entry.company   ? sanitize(String(entry.company).trim().slice(0, 200))   : null;
        const job_title = entry.job_title ? sanitize(String(entry.job_title).trim().slice(0, 200)) : null;
        const work_ind  = entry.industry  ? sanitize(String(entry.industry).trim().slice(0, 100))  : null;
        const emp_type  = (entry.employment_type && VALID_EMP_TYPES.includes(entry.employment_type)) ? entry.employment_type : null;
        if (!company && !job_title) continue;
        const key = [company, job_title].join('|');
        if (seenWork.has(key)) continue;
        seenWork.add(key);
        let q = supabase.from('user_work').select('id').eq('user_id', user.id);
        q = company   ? q.eq('company', company)     : q.is('company', null);
        q = job_title ? q.eq('job_title', job_title) : q.is('job_title', null);
        const { data: dup } = await q.maybeSingle();
        if (dup) continue;
        await supabase.from('user_work').insert({ id: uuidv4(), user_id: user.id, company, job_title, industry: work_ind, employment_type: emp_type });
      }
    }

    const elapsedPro = Math.round((Date.now() - new Date(user.created_at).getTime()) / 1000);
    console.log(`[Onboarding] userId=${user.id} stage=${qualifies ? 'complete' : 'profile(retry)'} elapsed=${elapsedPro}s score=${userUpdates.profile_score} gate=${qualifies ? 'pass' : 'fail'}`);

    if (!qualifies) {
      // Same code/shape as before, so existing clients keep working.
      return res.status(403).json({
        error: missing[0].error,
        missing: missing.map(m => m.field),
        code: 'PROFILE_INCOMPLETE',
        profile_score: userUpdates.profile_score,
        required_score: PROFILE_COMPLETION_THRESHOLD,
        photo_required: !(merged.photos || []).length,
        checklist: profileScoreChecklist(merged),
      });
    }

    res.json({
      stage: 'complete',
      trust_score: userUpdates.trust_score,
      profile_score: userUpdates.profile_score,
      // Whether Connect/Swipe will already work, and what's left if not, so
      // the client can say so up front instead of on the first 403.
      is_profile_complete: userUpdates.is_profile_complete,
      required_score: PROFILE_COMPLETION_THRESHOLD,
      checklist: profileScoreChecklist(merged),
    });
  } catch(e) {
    console.error('Onboarding profile error:', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── PROFILE COMPLETION NUDGE ──
// Runs hourly. Targets users whose account is 24-48h old, onboarding is
// complete, but profile_score < 70 and they have a push token.
// The 24-48h window is self-expiring — no new DB column needed, each user
// can only fall inside it once.
async function sendProfileNudges() {
  try {
    const now   = Date.now();
    const lo    = new Date(now - 48 * 60 * 60 * 1000).toISOString();
    const hi    = new Date(now - 24 * 60 * 60 * 1000).toISOString();
    const { data: users } = await supabase.from('users')
      .select('id, profile_score, photos, push_token')
      .eq('onboarding_stage', 'complete')
      .eq('is_profile_complete', false)
      .not('push_token', 'is', null)
      .gt('created_at', lo)
      .lt('created_at', hi);
    if (!users || users.length === 0) return;
    for (const user of users) {
      // A photo is part of "complete": someone whose score already clears the bar but who has
      // no photo is not "0 points away" - the photo is the one thing missing.
      const noPhoto = (user.photos || []).length < 1;
      const gap = PROFILE_COMPLETION_THRESHOLD - (user.profile_score || 0);
      await sendPush(
        [user.id],
        'Complete your BYN profile',
        noPhoto
          ? 'Add a profile photo to finish your profile and unlock Discovery.'
          : `You're ${gap} points from unlocking Discovery. Add photos or interests to get started.`,
        { screen: 'ProfileComplete' }
      );
    }
    console.log(`[NudgePush] Sent profile nudge to ${users.length} user(s)`);
  } catch(e) {
    console.error('[NudgePush] Error:', e.message);
  }
}

// ── PUBLIC STATS (cached, no auth) ──
let _pubStats = null, _pubStatsTs = 0;
app.get('/api/stats/public', async (req, res) => {
  if (_pubStats && Date.now() - _pubStatsTs < 300_000) return res.json(_pubStats);
  try {
    const [{ count: users, error: usersErr }, { count: connections, error: connErr }] = await Promise.all([
      // Real total headcount, not just fully-discoverable profiles -- was
      // undercounting real signups (is_profile_complete=true only) by more
      // than half. Excludes soft-deleted and banned accounts, which aren't
      // real active professionals to claim publicly.
      supabase.from('users').select('*', { count: 'exact', head: true })
        .is('deleted_at', null)
        .or('banned.is.null,banned.eq.false'),
      // A connections row only ever exists because a mutual match happened --
      // 'connected' is not a real status value anywhere in this codebase
      // (only 'pending' and legacy 'active' text are used), so this always
      // returned 0 regardless of actual matches made. Count every row: this
      // is a cumulative "matches made" stat, not a "currently active" one.
      supabase.from('connections').select('*', { count: 'exact', head: true }),
    ]);
    // A failed count used to become 0 and was CACHED for 5 minutes, so a
    // database outage published "0 users" as if it were real. Never cache
    // or publish a number the database didn't actually return.
    if (usersErr || connErr) throw new Error((usersErr || connErr).message);
    _pubStats = { users: users || 0, connections: connections || 0 };
    _pubStatsTs = Date.now();
    res.json(_pubStats);
  } catch(e) {
    console.error('[stats/public] count failed:', e.message);
    if (_pubStats) return res.json(_pubStats); // last real value beats a fake zero
    res.status(503).json({ error: 'Stats temporarily unavailable' });
  }
});

// ── REFERRAL — short link redirect ──
app.get('/r/:code', (req, res) => {
  const code = String(req.params.code).replace(/[^a-f0-9]/gi, '').slice(0, 8);
  res.redirect(302, `/app?ref=${encodeURIComponent(code)}`);
});

// ── REFERRAL — user's own link + count ──
app.get('/api/profile/referral', auth, async (req, res) => {
  try {
    const code  = req.user.id.slice(0, 8);
    // Verified count, not raw — the milestone only ever counted verified
    // referrals (locked spec), so this is the number that actually reflects
    // progress toward it. Showing the raw (unverified-included) count would
    // mislead a user into thinking they're closer to the reward than they
    // are.
    const { count } = await supabase.from('users')
      .select('*', { count: 'exact', head: true })
      .eq('referred_by', req.user.id)
      .eq('email_verified', true);
    const base = (process.env.BASE_URL || 'https://buildyournetwork.online').replace(/\/$/, '');
    res.json({ code, link: `${base}/r/${code}`, count: count || 0 });
  } catch(e) { res.status(500).json({ error: 'Internal server error' }); }
});

// ── FRONTEND EVENT LOG ──
// Fire-and-forget from webapp.html. Logs to Railway console — no DB table needed.
const EVENT_ALLOWLIST = new Set([
  'cta_click', 'signup_opened', 'signup_completed',
  'profile_completed', 'upgrade_clicked',
]);
app.post('/api/events', eventsLimiter, (req, res) => {
  try {
    const { event, props = {} } = req.body || {};
    if (!event || !EVENT_ALLOWLIST.has(event)) {
      return res.status(400).json({ error: 'Unknown event' });
    }
    let userId = 'anon';
    try {
      const decoded = jwt.verify(
        (req.headers.authorization || '').replace(/^Bearer\s+/i, ''),
        JWT_SECRET,
      );
      if (decoded?.id) userId = decoded.id;
    } catch(_) {}
    const sanitize = (v) => String(v).slice(0, 50).replace(/[\r\n]/g, ' ');
    const parts = [`[Event] event=${event}`, `userId=${userId}`];
    if (props.source) parts.push(`source=${sanitize(props.source)}`);
    if (props.button) parts.push(`button=${sanitize(props.button)}`);
    if (props.screen) parts.push(`screen=${sanitize(props.screen)}`);
    console.log(parts.join(' '));
    res.json({ ok: true });
  } catch(e) {
    res.status(500).json({ error: 'Event log failed' });
  }
});

// ── WEB PUSH ──
app.get('/api/push/vapid-public-key', (req, res) => {
  if (!process.env.VAPID_PUBLIC_KEY) return res.status(503).json({ error: 'Push not configured' });
  res.json({ publicKey: process.env.VAPID_PUBLIC_KEY });
});

app.post('/api/push/subscribe', auth, async (req, res) => {
  try {
    const { subscription } = req.body;
    if (!subscription?.endpoint) return res.status(400).json({ error: 'Invalid subscription' });
    await supabase.from('push_subscriptions').upsert({
      user_id:      req.user.id,
      endpoint:     subscription.endpoint,
      subscription: subscription,
      updated_at:   new Date().toISOString(),
    }, { onConflict: 'user_id,endpoint' });
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to save subscription' });
  }
});

app.delete('/api/push/subscribe', auth, async (req, res) => {
  try {
    const { endpoint } = req.body;
    if (endpoint) {
      await supabase.from('push_subscriptions').delete().eq('user_id', req.user.id).eq('endpoint', endpoint);
    } else {
      await supabase.from('push_subscriptions').delete().eq('user_id', req.user.id);
    }
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to remove subscription' });
  }
});

// ── INTENT CIRCLES ──────────────────────────────────────────────────────────
const CIRCLE_TAGS = [
  'Building','Learning','Solving','Seeking','Progress',
  'Launching','Hiring','Fundraising','Collab','Open Source'
];

// Exact fields ComposePost.tsx sends — nothing else is stored
const ALLOWED_META_KEYS = ['looking_for','building','current_goal','open_to','industry','skill_level','location','timeline'];
function sanitizeStructuredMeta(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const key of ALLOWED_META_KEYS) {
    const val = raw[key];
    if (val && typeof val === 'string' && val.trim()) out[key] = val.trim().slice(0, 200);
  }
  return out;
}

const CIRCLE_TEXT_MAX = 5000; // 250 words is the real limit; this stops 250 enormous "words"

function circleWordCount(text) {
  return (text || '').trim().split(/\s+/).filter(Boolean).length;
}

// ── PUBLIC INDEXING (AEO) — Phase 1 helpers ──────────────────────────────────
// See migrations/018_circles_public_indexing.sql for the locked exposure
// policy this implements. These two functions produce the ONLY text that is
// ever allowed to leave the server for an unauthenticated request — never
// the raw post `text` field.

const CIRCLE_PII_PATTERNS = [
  // Email addresses and UPI IDs (handle@bank / handle@psp share email syntax)
  /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
  /\b[\w.-]{2,}@[a-zA-Z][\w]{1,}\b/g,
  // Phone numbers — 8+ digits with optional +, spaces, hyphens
  /(?:\+?\d[\d\-\s]{7,}\d)/g,
  // IFSC codes (4 letters, 0, 6 alnum)
  /\b[A-Z]{4}0[A-Z0-9]{6}\b/g,
  // Long digit runs — bank account / card-like numbers
  /\b\d{9,18}\b/g,
];

function redactCirclePII(str) {
  let out = str;
  for (const re of CIRCLE_PII_PATTERNS) out = out.replace(re, '[redacted]');
  return out;
}

// Separately-stored excerpt, never a raw slice of `text`: cuts at the first
// sentence boundary within ~120 chars, else at a word boundary, then strips
// PII. This is what the unauthenticated public endpoint is allowed to return.
function buildPublicExcerpt(text) {
  const clean = (text || '').trim().replace(/\s+/g, ' ');
  if (!clean) return '';
  const CAP = 120;
  let cut = clean.slice(0, CAP);
  const sentenceEnd = clean.slice(0, CAP + 20).search(/[.!?](\s|$)/);
  if (sentenceEnd !== -1 && sentenceEnd <= CAP + 20) {
    cut = clean.slice(0, sentenceEnd + 1);
  } else if (clean.length > CAP) {
    const lastSpace = cut.lastIndexOf(' ');
    cut = (lastSpace > CAP * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[,;:\-–—]+$/, '') + '…';
  }
  return redactCirclePII(cut).trim();
}

function decodeHtmlEntities(str) {
  if (!str) return str;
  return str
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'")
    .replace(/&mdash;/g, '—').replace(/&ndash;/g, '–').replace(/&hellip;/g, '…')
    .replace(/&rsquo;/g, '’').replace(/&lsquo;/g, '‘')
    .replace(/&rdquo;/g, '”').replace(/&ldquo;/g, '“')
    .replace(/&nbsp;/g, ' ').replace(/&copy;/g, '©').replace(/&trade;/g, '™')
    .replace(/&reg;/g, '®').replace(/&bull;/g, '•').replace(/&middot;/g, '·');
}

// In-memory link preview cache — max 200 entries, 5-min TTL
const lpCache = new Map();
const LP_TTL  = 5 * 60 * 1000;

// SSRF guard: resolve hostname and reject private/loopback/link-local IPs
function isPrivateIPv4(ip) {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some(isNaN)) return false;
  return p[0] === 127 || p[0] === 10 ||
    (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
    (p[0] === 192 && p[1] === 168) ||
    (p[0] === 169 && p[1] === 254) ||
    p[0] === 0;
}
async function isBlockedHost(hostname) {
  try {
    const addresses = await dns.promises.resolve(hostname);
    return addresses.some(ip => isPrivateIPv4(ip) || ip === '::1');
  } catch {
    return true; // unresolvable — block it
  }
}

// SSRF-safe fetch — re-checks isBlockedHost() on every redirect hop instead of
// only the initial URL. `fetch(url, {redirect:'follow'})` alone doesn't do this:
// a public URL that 302s to http://169.254.169.254/... or an internal hostname
// would sail through the one-time check and get fetched anyway.
async function safeFetchFollowingRedirects(startUrl, options = {}, maxRedirects = 5) {
  let currentUrl = startUrl;
  for (let i = 0; i <= maxRedirects; i++) {
    const parsed = new URL(currentUrl);
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    if (await isBlockedHost(parsed.hostname)) return null;
    const res = await fetch(currentUrl, { ...options, redirect: 'manual' });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = res.headers.get('location');
      if (!location) return null;
      currentUrl = new URL(location, currentUrl).href;
      continue;
    }
    return res;
  }
  return null; // too many redirects
}

async function fetchLinkPreview(url) {
  const cached = lpCache.get(url);
  if (cached && Date.now() - cached.ts < LP_TTL) return cached.data;

  // SSRF guard — block private/loopback/link-local IPs before any network call
  try {
    if (await isBlockedHost(new URL(url).hostname)) return null;
  } catch { return null; }

  // YouTube oEmbed — free, no auth, returns title + thumbnail
  const ytMatch = url.match(/(?:youtube\.com\/watch\?(?:.*&)?v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
  if (ytMatch) {
    try {
      const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`;
      const oRes = await fetch(oembedUrl, { signal: AbortSignal.timeout(6000) });
      if (oRes.ok) {
        const d = await oRes.json();
        const preview = {
          url,
          title: d.title || null,
          description: null,
          image: d.thumbnail_url || `https://img.youtube.com/vi/${ytMatch[1]}/hqdefault.jpg`,
          domain: 'youtube.com',
        };
        if (lpCache.size >= 200) lpCache.delete(lpCache.keys().next().value);
        lpCache.set(url, { data: preview, ts: Date.now() });
        return preview;
      }
    } catch (e) {
      console.error('[link-preview] YouTube oEmbed error:', e.message);
    }
  }

  try {
    const res = await safeFetchFollowingRedirects(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!res || !res.ok) {
      console.log(`[link-preview] ${res ? `HTTP ${res.status}` : 'blocked or unreachable'} for ${url}`);
      return null;
    }
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('html')) {
      console.log(`[link-preview] non-HTML (${ct}) for ${url}`);
      return null;
    }
    const contentLength = parseInt(res.headers.get('content-length') || '0', 10);
    if (contentLength > 512000) return null;
    const html = (await res.text()).slice(0, 512000);
    const getOg = (prop) => {
      const m = html.match(new RegExp(`<meta[^>]+property=["']og:${prop}["'][^>]*content=["']([^"']+)["']`, 'i'))
             || html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:${prop}["']`, 'i'));
      return decodeHtmlEntities(m?.[1]?.trim() || null);
    };
    const getTwitter = (name) => {
      const m = html.match(new RegExp(`<meta[^>]+name=["']twitter:${name}["'][^>]*content=["']([^"']+)["']`, 'i'))
             || html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*name=["']twitter:${name}["']`, 'i'));
      return decodeHtmlEntities(m?.[1]?.trim() || null);
    };
    const getMeta = (name) => {
      const m = html.match(new RegExp(`<meta[^>]+name=["']${name}["'][^>]*content=["']([^"']+)["']`, 'i'))
             || html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*name=["']${name}["']`, 'i'));
      return decodeHtmlEntities(m?.[1]?.trim() || null);
    };
    const titleMatch = html.match(/<title[^>]*>([^<]{1,200})<\/title>/i);
    const domain = new URL(url).hostname.replace(/^www\./, '');
    let image = getOg('image') || getTwitter('image');
    if (image && !image.startsWith('http')) {
      try { image = new URL(image, url).href; } catch { image = null; }
    }
    const preview = {
      url,
      title:       getOg('title')       || getTwitter('title')       || decodeHtmlEntities(titleMatch?.[1]?.trim()) || null,
      description: getOg('description') || getTwitter('description') || getMeta('description') || null,
      image,
      domain,
    };
    if (lpCache.size >= 200) lpCache.delete(lpCache.keys().next().value);
    lpCache.set(url, { data: preview, ts: Date.now() });
    return preview;
  } catch (e) {
    console.error(`[link-preview] error for ${url}:`, e.message);
    return null;
  }
}

app.post('/api/circles/link-preview', auth, linkPreviewLimiter, async (req, res) => {
  try {
    const { url } = req.body;
    if (!url || typeof url !== 'string') return res.status(400).json({ error: 'url required' });
    let parsed;
    try { parsed = new URL(url.trim()); } catch { return res.status(400).json({ error: 'Invalid URL' }); }
    if (!['http:', 'https:'].includes(parsed.protocol)) return res.status(400).json({ error: 'Invalid URL' });
    const preview = await fetchLinkPreview(parsed.href);
    if (!preview) return res.status(502).json({ error: 'Could not fetch preview' });
    res.json(preview);
  } catch (e) {
    console.error('[link-preview]', e.message);
    res.status(502).json({ error: 'Preview fetch failed' });
  }
});

// The composer sends the preview object it showed, older clients a plain URL. Only the URL is trusted:
// the title, text and image are always the server's own reading of that page (cached from the composer's
// preview call), so a post cannot carry a made-up card. A slow or unreadable page still keeps its link.
async function resolveCircleLinks(raw) {
  const urls = [];
  for (const l of Array.isArray(raw) ? raw : []) {
    const value = typeof l === 'string' ? l : l?.url;
    if (typeof value !== 'string' || value.length > 2000) continue;
    try {
      const u = new URL(value.trim());
      if (['http:', 'https:'].includes(u.protocol) && !urls.includes(u.href)) urls.push(u.href);
    } catch { /* not a URL: dropped */ }
  }
  return Promise.all(urls.slice(0, 3).map(async url => {
    let timer;
    const preview = await Promise.race([
      fetchLinkPreview(url).catch(() => null),
      new Promise(r => { timer = setTimeout(() => r(null), 4000); }),
    ]);
    clearTimeout(timer);
    return preview || bareCircleLink(url);
  }));
}
function bareCircleLink(url) {
  let domain = url;
  try { domain = new URL(url).hostname.replace(/^www\./, ''); } catch { /* keep the raw text */ }
  return { url, title: null, description: null, image: null, domain };
}

app.post('/api/circles/posts', auth, profileGuard, circlePostLimiter, async (req, res) => {
  try {
    const { text, tags, structured_meta, links, group_id } = req.body;
    if (!text || typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'Text required' });
    if (text.length > CIRCLE_TEXT_MAX) return res.status(400).json({ error: 'Post is too long' });
    if (circleWordCount(text) > 250) return res.status(400).json({ error: 'Post exceeds 250 words' });
    if (!Array.isArray(tags) || tags.length === 0) return res.status(400).json({ error: 'Select at least one tag' });
    if (tags.length > 3) return res.status(400).json({ error: 'Max 3 tags allowed' });
    const validTags = tags.filter(t => CIRCLE_TAGS.includes(t));
    if (validTags.length === 0) return res.status(400).json({ error: 'Invalid tags' });
    if (Array.isArray(links) && links.length > 3) return res.status(400).json({ error: 'Max 3 links' });

    let groupId = null;
    if (group_id) {
      const { data: membership } = await supabase.from('circle_group_members')
        .select('id').eq('group_id', group_id).eq('user_id', req.user.id).maybeSingle();
      if (!membership) return res.status(403).json({ error: 'Join this circle before posting to it' });
      groupId = group_id;
    }

    const id = `cp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const { error } = await supabase.from('circle_posts').insert({
      id,
      user_id: req.user.id,
      text: text.trim(),
      tags: validTags,
      structured_meta: sanitizeStructuredMeta(structured_meta),
      links: await resolveCircleLinks(links),
      group_id: groupId,
      created_at: new Date().toISOString(),
    });
    if (error) throw error;
    res.status(201).json({ ok: true, id });
  } catch (e) {
    console.error('[circles/posts POST]', e.message);
    res.status(500).json({ error: 'Failed to create post' });
  }
});

app.delete('/api/circles/posts/:id', auth, async (req, res) => {
  try {
    const { data, error } = await supabase.from('circle_posts')
      .select('user_id, group_id').eq('id', req.params.id).single();
    if (error || !data) return res.status(404).json({ error: 'Post not found' });
    // The author, a site admin, or an admin of the circle the post is in (their space to moderate).
    const mayDelete = data.user_id === req.user.id || req.userData?.role === 'admin'
      || (!!data.group_id && await requireGroupAdmin(data.group_id, req.user.id));
    if (!mayDelete) return res.status(403).json({ error: 'Forbidden' });
    const { error: delErr } = await supabase.from('circle_posts').delete().eq('id', req.params.id);
    if (delErr) throw delErr;
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to delete post' });
  }
});

app.patch('/api/circles/posts/:id', auth, async (req, res) => {
  try {
    const { text } = req.body;
    if (!text || typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'Text required' });
    if (text.length > CIRCLE_TEXT_MAX) return res.status(400).json({ error: 'Post is too long' });
    if (circleWordCount(text) > 250) return res.status(400).json({ error: 'Post exceeds 250 words' });
    const { data, error } = await supabase.from('circle_posts')
      .select('user_id, created_at, public_opt_in').eq('id', req.params.id).single();
    if (error || !data) return res.status(404).json({ error: 'Post not found' });
    if (data.user_id !== req.user.id) return res.status(403).json({ error: 'Forbidden' });
    const ageMin = (Date.now() - new Date(data.created_at).getTime()) / 60000;
    if (ageMin > 30) return res.status(403).json({ error: 'Edit window has closed (30 min limit)' });
    const updates = { text: text.trim() };
    // Locked exposure policy: any edit invalidates public eligibility and, if
    // opted in, restarts the 72h moderation window from this edit rather than
    // the original opt-in — the 30-min edit window makes this unreachable
    // today (opt-in→indexed always takes ≥72h), but that's an implicit
    // coincidence, not a guarantee, so this stays explicit.
    if (data.public_opt_in) {
      updates.public_opt_in_at = new Date().toISOString();
      updates.indexed_at = null;
    }
    const { error: updateError } = await supabase.from('circle_posts')
      .update(updates).eq('id', req.params.id);
    if (updateError) throw updateError;
    res.json({ ok: true });
  } catch (e) {
    console.error('[circles/posts PATCH]', e.message);
    res.status(500).json({ error: 'Failed to update post' });
  }
});

// ── PUBLIC INDEXING (AEO) — Phase 1 endpoints ────────────────────────────────
// Locked exposure policy: migrations/018_circles_public_indexing.sql.
// Eligibility for indexed_at is decided ONLY by the sweep job below, never by
// these endpoints or any client-supplied flag — opt-in just starts the clock.

app.post('/api/circles/posts/:id/public-opt-in', auth, async (req, res) => {
  try {
    const { data: post, error } = await supabase.from('circle_posts')
      .select('user_id, group_id, text, public_opt_in').eq('id', req.params.id).single();
    if (error || !post) return res.status(404).json({ error: 'Post not found' });
    if (post.user_id !== req.user.id) return res.status(403).json({ error: 'Forbidden' });
    if (post.public_opt_in) return res.json({ ok: true }); // already opted in — don't reset the clock

    if (circleWordCount(post.text) < 15) {
      return res.status(400).json({ error: 'Post is too short to be eligible (15-word minimum)' });
    }
    if (!post.group_id) return res.status(400).json({ error: 'Only posts in a Circle group are eligible' });

    // Checkpoint 1 of "zero reports at both checkpoints" — the other is the
    // 72h sweep. Author-unrestricted is implied here (they're an active,
    // authenticated, non-deleted user making this request), but re-checked
    // explicitly again at the sweep and at read time regardless.
    const [{ data: group }, { count: reportCount }] = await Promise.all([
      supabase.from('circle_groups').select('privacy').eq('id', post.group_id).maybeSingle(),
      supabase.from('circle_post_reports').select('id', { count: 'exact', head: true }).eq('post_id', req.params.id),
    ]);
    if (!group || group.privacy !== 'public') {
      return res.status(400).json({ error: 'Only posts in a public Circle are eligible' });
    }
    if ((reportCount || 0) > 0) {
      return res.status(400).json({ error: 'This post has been reported and is not eligible' });
    }

    const { error: optErr } = await supabase.from('circle_posts').update({
      public_opt_in: true,
      public_opt_in_at: new Date().toISOString(),
      indexed_at: null,
    }).eq('id', req.params.id);
    if (optErr) throw optErr;
    res.json({ ok: true });
  } catch (e) {
    console.error('[circles/public-opt-in]', e.message);
    res.status(500).json({ error: 'Failed to opt in' });
  }
});

app.post('/api/circles/posts/:id/public-opt-out', auth, async (req, res) => {
  try {
    const { data: post, error } = await supabase.from('circle_posts')
      .select('user_id, indexed_at').eq('id', req.params.id).single();
    if (error || !post) return res.status(404).json({ error: 'Post not found' });
    if (post.user_id !== req.user.id) return res.status(403).json({ error: 'Forbidden' });
    // Immediate revocation: cleared right away regardless of sweep timing.
    // revoked_at is set (only) if the post was actually live-public, so the
    // public endpoint can 410 rather than 404 it. External caches may still
    // retain the content — acknowledged residual risk, not something a
    // takedown endpoint can guarantee away.
    // Saying "removed" when the write failed would leave the post public against the author's wish.
    const { error: optErr } = await supabase.from('circle_posts').update({
      public_opt_in: false, public_opt_in_at: null, indexed_at: null,
      ...(post.indexed_at ? { revoked_at: new Date().toISOString() } : {}),
    }).eq('id', req.params.id);
    if (optErr) throw optErr;
    res.json({ ok: true });
  } catch (e) {
    console.error('[circles/public-opt-out]', e.message);
    res.status(500).json({ error: 'Failed to opt out' });
  }
});

// Minimal post-level report primitive — did not exist before (see migration
// 018). Dedup per (post, reporter) via the DB unique constraint. A report on
// an already-indexed post immediately clears indexed_at rather than waiting
// for the next sweep — defense in depth beyond the locked spec's literal
// "zero reports at both checkpoints" wording.
app.post('/api/circles/posts/:id/report', circleGroupActionLimiter, auth, async (req, res) => {
  try {
    const { reason } = req.body;
    const post = await loadCirclePostFor(req.params.id, req.user.id, 'id, user_id, group_id, text, indexed_at');
    if (!post) return res.status(404).json({ error: 'Post not found' });
    if (post.user_id === req.user.id) return res.status(400).json({ error: 'Cannot report your own post' });

    const { error: insertError } = await supabase.from('circle_post_reports').insert({
      id: uuidv4(), post_id: req.params.id, from_user: req.user.id,
      reason: reason ? String(reason).slice(0, 500) : null,
      created_at: new Date().toISOString(),
    });
    if (insertError) {
      if (insertError.code === '23505') return res.status(400).json({ error: 'You have already reported this post' });
      throw insertError;
    }

    if (post.indexed_at) {
      await supabase.from('circle_posts')
        .update({ indexed_at: null, revoked_at: new Date().toISOString() })
        .eq('id', req.params.id);
    }

    // Deleting the post also deletes its rows in circle_post_reports, so a copy goes in `reports`, which stays.
    // The admin list (GET /api/admin/reports) shows the pair once. That table keeps one ordinary report
    // per (reporter, target): a second post by the same author is then a 23505, fine.
    const { error: reportErr } = await supabase.from('reports').insert({
      id: uuidv4(), from_user: req.user.id, target_id: post.user_id,
      reason: `Circles post ${post.id} (${String(reason || 'no reason given').slice(0, 120)}): "${(post.text || '').slice(0, 240)}"`.slice(0, 500),
      created_at: new Date().toISOString(),
    });
    if (reportErr && reportErr.code !== '23505') console.error('[circles/posts report] not filed for moderators:', reportErr.message);
    res.json({ ok: true });
  } catch (e) {
    console.error('[circles/posts report]', e.message);
    res.status(500).json({ error: 'Failed to report post' });
  }
});

// Unauthenticated. Returns ONLY the sanitized excerpt — never raw `text`,
// replies, like/collaborate counts, or a profile link. indexed_at gates
// existence, but eligibility is re-verified live here too rather than
// trusting that column alone — a report or ban landing between sweep runs
// must not leave a stale post visible. Same 404 on "not found" and
// "not eligible" so existence of ineligible posts isn't enumerable.
app.get('/api/circles/public/:id', async (req, res) => {
  try {
    const { data: post, error } = await supabase.from('circle_posts')
      .select('id, user_id, tags, group_id, created_at, indexed_at, revoked_at, public_opt_in, public_excerpt')
      .eq('id', req.params.id).single();
    // "Never eligible / never existed" (404) vs "was public, now revoked"
    // (410) — the locked spec's "immediate revocation -> 410/noindex" only
    // means something to a crawler if these are actually distinguishable.
    // The Phase 2 SSR page is responsible for turning a 410 here into an
    // HTTP 410 response + noindex meta tag; this endpoint just signals it.
    if (error || !post || !post.indexed_at || !post.public_opt_in) {
      if (post?.revoked_at) return res.status(410).set('Cache-Control', 'no-store').json({ error: 'Gone' });
      return res.status(404).json({ error: 'Not found' });
    }

    const [{ data: group }, { count: reportCount }, { data: author }] = await Promise.all([
      supabase.from('circle_groups').select('id, name, privacy').eq('id', post.group_id).maybeSingle(),
      supabase.from('circle_post_reports').select('id', { count: 'exact', head: true }).eq('post_id', post.id),
      supabase.from('users').select('name, banned, deleted_at').eq('id', post.user_id).maybeSingle(),
    ]);
    const stillEligible = group && group.privacy === 'public'
      && (reportCount || 0) === 0
      && author && !author.banned && !author.deleted_at;
    if (!stillEligible) {
      // Live check failed even though indexed_at was set — self-heal so the
      // next request 410s immediately instead of re-doing this every time.
      // This post WAS just served as public, so revoked_at (not a plain
      // 404) is the correct signal from here on.
      supabase.from('circle_posts')
        .update({ indexed_at: null, revoked_at: new Date().toISOString() })
        .eq('id', post.id).then(() => {}, () => {});
      return res.status(410).set('Cache-Control', 'no-store').json({ error: 'Gone' });
    }

    res.set('Cache-Control', 'public, max-age=300');
    res.json({
      id: post.id,
      excerpt: post.public_excerpt || '',
      tags: post.tags || [],
      group_name: group.name,
      author_first_name: (author.name || '').trim().split(/\s+/)[0] || null,
      created_at: post.created_at,
    });
  } catch (e) {
    console.error('[circles/public GET]', e.message);
    res.status(500).json({ error: 'Failed to load post' });
  }
});

// Unauthenticated. Phase 3 (sitemap + /c discovery page) — same eligibility
// reasoning as GET /api/circles/public/:id (indexed_at gate + a live
// re-verification, not a blind trust of that column), just batched instead
// of one row at a time so this scales to a list. Returns the same sanitized
// shape as the single-post endpoint: excerpt only, never raw text, no
// replies/counts/profile links. This is strictly additive — the locked
// exposure policy and the single-post endpoint above are untouched.
// Shared by GET /api/circles/public-index (below) and GET /sitemap.xml
// (Phase 3 — see the "SITEMAP" section). Kept as one function so the
// eligibility reasoning can never drift between the two callers: an
// indexed_at gate plus a live re-verification, not a blind trust of that
// column (same principle as GET /api/circles/public/:id).
async function getPublicCircleIndexEntries(limit) {
  const cappedLimit = Math.min(Math.max(1, limit || 500), 1000);
  const { data: posts, error } = await supabase.from('circle_posts')
    .select('id, public_excerpt, tags, group_id, user_id, created_at, indexed_at')
    .not('indexed_at', 'is', null)
    .order('indexed_at', { ascending: false })
    .limit(cappedLimit);
  if (error) throw error;
  if (!posts || posts.length === 0) return [];

  const groupIds = [...new Set(posts.map(p => p.group_id))];
  const postIds  = posts.map(p => p.id);
  const userIds  = [...new Set(posts.map(p => p.user_id))];

  const [{ data: groups }, { data: reports }, { data: authors }] = await Promise.all([
    supabase.from('circle_groups').select('id, name, privacy').in('id', groupIds),
    supabase.from('circle_post_reports').select('post_id').in('post_id', postIds),
    supabase.from('users').select('id, name, banned, deleted_at').in('id', userIds),
  ]);
  const groupMap    = new Map((groups  || []).map(g => [g.id, g]));
  const reportedSet = new Set((reports || []).map(r => r.post_id));
  const authorMap   = new Map((authors || []).map(u => [u.id, u]));

  return posts
    .filter(p => {
      const group  = groupMap.get(p.group_id);
      const author = authorMap.get(p.user_id);
      return group && group.privacy === 'public'
        && !reportedSet.has(p.id)
        && author && !author.banned && !author.deleted_at;
    })
    .map(p => ({
      id: p.id,
      excerpt: p.public_excerpt || '',
      tags: p.tags || [],
      group_name: groupMap.get(p.group_id)?.name || '',
      author_first_name: (authorMap.get(p.user_id)?.name || '').trim().split(/\s+/)[0] || null,
      created_at: p.created_at,
      indexed_at: p.indexed_at,
    }));
}

app.get('/api/circles/public-index', async (req, res) => {
  try {
    const entries = await getPublicCircleIndexEntries(parseInt(req.query.limit));
    res.set('Cache-Control', 'public, max-age=300');
    res.json({ posts: entries });
  } catch (e) {
    console.error('[circles/public-index]', e.message);
    res.status(500).json({ error: 'Failed to load index' });
  }
});

function circleRelevanceScore(me, post) {
  const ageHours = (Date.now() - new Date(post.created_at).getTime()) / 3600000;
  const trust    = post.author?.trust_score || 0;
  const metaFill = Object.values(post.structured_meta || {}).filter(v => v && String(v).trim()).length;
  let score = trust * 0.3 + (1 / (ageHours + 1)) * 40 + metaFill * 2;
  if (!me) return score;

  const mySkills     = (me.skills    || []).map(s => s.toLowerCase());
  const authorSkills = (post.author?.skills    || []).map(s => s.toLowerCase());
  score += Math.min(mySkills.filter(s => authorSkills.includes(s)).length * 6, 18);

  const lookingFor = (post.structured_meta?.looking_for || '').toLowerCase();
  if (mySkills.length && mySkills.some(s => lookingFor.includes(s))) score += 22;

  const myInterests     = (me.interests    || []).map(s => s.toLowerCase());
  const authorInterests = (post.author?.interests || []).map(s => s.toLowerCase());
  score += Math.min(myInterests.filter(s => authorInterests.includes(s)).length * 5, 15);

  const meLat = parseFloat(me.lat);
  const meLng = parseFloat(me.lng);
  const aLat  = parseFloat(post.author?.lat);
  const aLng  = parseFloat(post.author?.lng);
  if (!isNaN(meLat) && !isNaN(meLng) && !isNaN(aLat) && !isNaN(aLng)) {
    const d = haversine(meLat, meLng, aLat, aLng);
    score += d < 10 ? 20 : d < 50 ? 15 : d < 200 ? 8 : 3;
  } else if (me.location && post.author?.location &&
             me.location.toLowerCase() === (post.author.location || '').toLowerCase()) {
    score += 20;
  }
  return score;
}

const CIRCLE_POOL = 200; // newest posts the ranked / filtered feeds choose from
const CIRCLE_POST_SELECT = `id, text, tags, structured_meta, links, created_at, user_id, group_id,
        author:users!circle_posts_user_id_fkey(id, name, photos, intent, trust_score, verification, last_active, headline, skills, interests, lat, lng, location, banned, deleted_at)`;

// Map(group_id -> 'admin' | 'member') for every circle the user is in.
async function myCircleRoles(userId) {
  const { data, error } = await supabase.from('circle_group_members').select('group_id, role').eq('user_id', userId);
  if (error) throw error;
  return new Map((data || []).map(m => [m.group_id, m.role]));
}

// Extras around a post (labels, counts, flags): a failed lookup costs that extra, never the feed.
async function circleExtra(label, query) {
  const { data, error } = await query;
  if (error) console.error(`[circles] ${label} lookup failed:`, error.message);
  return data || [];
}

async function myReportedCirclePosts(userId) {
  const rows = await circleExtra('reported posts', supabase.from('circle_post_reports').select('post_id').eq('from_user', userId));
  return new Set(rows.map(r => r.post_id));
}

// Rows -> what the client gets. Drops the author fields used only for ranking, and adds likes, the
// circle's name, whether the caller already raised a hand, an open chat with the author if there is
// one, and - on the caller's OWN posts only - who raised a hand.
async function presentCirclePosts(posts, callerId, roles, blocked) {
  if (!posts.length) return [];
  const ids = posts.map(p => p.id);
  const own = posts.filter(p => p.user_id === callerId);
  const ownIds = own.map(p => p.id);
  const groupIds = [...new Set(posts.map(p => p.group_id).filter(Boolean))];
  const none = Promise.resolve([]);
  const [likes, groups, sent, received, conns, optIns] = await Promise.all([
    circleExtra('likes', supabase.from('circle_post_likes').select('post_id, user_id').in('post_id', ids)),
    groupIds.length ? circleExtra('circle names', supabase.from('circle_groups').select('id, name, privacy').in('id', groupIds)) : none,
    circleExtra('sent interest', supabase.from('notifications').select('ref_id')
      .eq('actor_id', callerId).eq('type', 'circle_collaborate').in('ref_id', ids)),
    ownIds.length ? circleExtra('received interest', supabase.from('notifications').select('ref_id, actor_id')
      .eq('user_id', callerId).eq('type', 'circle_collaborate').in('ref_id', ownIds)) : none,
    own.length < posts.length ? openCircleConnections(callerId) : none,
    own.some(p => p.group_id) ? circleExtra('web preview state', supabase.from('circle_posts').select('id, public_opt_in').in('id', ownIds)) : none,
  ]);

  const actorIds = [...new Set(received.map(n => n.actor_id).filter(id => id && !blocked.has(id)))];
  const actors = actorIds.length
    ? await circleExtra('interested people', supabase.from('users').select('id, name, photos, headline, banned, deleted_at').in('id', actorIds.slice(0, 100)))
    : [];
  const actorMap = new Map(actors.filter(isLiveTarget).map(u => [u.id, { id: u.id, name: u.name, photo: u.photos?.[0] || null, headline: u.headline || null }]));

  const likeCounts = {};
  const likedByMe = new Set();
  likes.forEach(l => {
    likeCounts[l.post_id] = (likeCounts[l.post_id] || 0) + 1;
    if (l.user_id === callerId) likedByMe.add(l.post_id);
  });
  const groupMap = new Map(groups.map(g => [g.id, g]));
  const sentSet = new Set(sent.map(n => n.ref_id));
  const connByUser = new Map(conns.map(c => [c.user1 === callerId ? c.user2 : c.user1, c.id]));
  const optedIn = new Set(optIns.filter(r => r.public_opt_in).map(r => r.id));

  return posts.map(p => {
    // Strip private author fields: never send lat/lng/skills/interests/location to the client
    // eslint-disable-next-line no-unused-vars
    const { lat, lng, skills, interests, location, last_active, banned, deleted_at, ...author } = p.author;
    const isOwn = p.user_id === callerId;
    return {
      ...p,
      author,
      links: (Array.isArray(p.links) ? p.links : []).map(l => typeof l === 'string' ? bareCircleLink(l) : l).filter(l => l?.url),
      like_count: likeCounts[p.id] || 0,
      liked_by_me: likedByMe.has(p.id),
      group: groupMap.get(p.group_id) || null,
      can_delete: isOwn || roles.get(p.group_id) === 'admin',
      ...(isOwn
        ? {
            interested: [...new Set(received.filter(n => n.ref_id === p.id).map(n => n.actor_id))].map(id => actorMap.get(id)).filter(Boolean),
            public_opt_in: optedIn.has(p.id),
          }
        : { interest_sent: sentSet.has(p.id), connection_id: connByUser.get(p.user_id) || null }),
    };
  });
}

// Conversations the user can open right now: active, or matched and not yet expired (same rule as
// GET /api/connections).
async function openCircleConnections(userId) {
  const rows = await circleExtra('connections', supabase.from('connections').select('id, user1, user2, active, expires_at')
    .or(`user1.eq.${userId},user2.eq.${userId}`));
  return rows.filter(c => c.active || new Date(c.expires_at) > new Date());
}

// One post, for a notification or a shared link. It may sit in a circle or far down the feed, so
// "load the feed and scroll to it" could not find it.
app.get('/api/circles/posts/:id', auth, async (req, res) => {
  try {
    if (!(await loadCirclePostFor(req.params.id, req.user.id, 'id, user_id, group_id'))) return res.status(404).json({ error: 'Post not found' });
    const [{ data: post, error }, roles, blocked] = await Promise.all([
      supabase.from('circle_posts').select(CIRCLE_POST_SELECT).eq('id', req.params.id).maybeSingle(),
      myCircleRoles(req.user.id), blockedCounterparts(req.user.id),
    ]);
    if (error) throw error;
    if (!post?.author) return res.status(404).json({ error: 'Post not found' });
    res.json({ post: (await presentCirclePosts([post], req.user.id, roles, blocked))[0] });
  } catch (e) {
    console.error('[circles/posts GET]', e.message);
    res.status(500).json({ error: 'Failed to load post' });
  }
});

app.get('/api/circles/feed', auth, async (req, res) => {
  try {
    const { tags, offset = '0', limit = '20', mode = 'for-you', group_id } = req.query;
    const off = Math.max(0, parseInt(offset) || 0);
    const lim = Math.min(Math.max(1, parseInt(limit) || 20), 50);
    // The caller's profile is read in two places: the near-me filter (lat / lng / location) and
    // the relevance ranking used by every non-"all", non-group feed (skills / interests / lat /
    // lng / location). On a warm auth-cache hit req.userData is the narrow cached slice, which
    // carries NONE of those - so a user with a location got { posts: [], noLocation: true } from
    // near-me, and for-you silently lost all its personalisation (the web app warms the cache
    // with GET /api/me on every page load). Fetch the current row instead, but only in the modes
    // that actually read it: mode=all and group feeds never touch `me`, so they pay nothing.
    // ('circles' is in date order and does not read it either.) None of these lookups needs another's
    // answer, so they share one round trip to the database.
    const needsMe = (mode === 'near-me' || (!group_id && !['all', 'circles'].includes(mode))) && (!req.userData || req.userData._cached);
    const nothing = Promise.resolve({ data: null, error: null });
    const [fresh, group_, roles, blocked, hidden] = await Promise.all([
      needsMe ? supabase.from('users').select('id, skills, interests, lat, lng, location').eq('id', req.user.id).maybeSingle() : nothing,
      group_id ? supabase.from('circle_groups').select('privacy').eq('id', group_id).maybeSingle() : nothing,
      myCircleRoles(req.user.id), blockedCounterparts(req.user.id), myReportedCirclePosts(req.user.id),
    ]);
    if (fresh.error || group_.error) throw fresh.error || group_.error;
    const me = needsMe ? fresh.data : req.userData;
    if (group_id) {
      const group = group_.data;
      if (!group) return res.status(404).json({ error: 'Circle not found' });
      if (group.privacy === 'private' && !roles.has(group_id)) return res.status(403).json({ error: 'This circle is private' });
    }
    const myGroupIds = [...roles.keys()];
    if (mode === 'circles' && !group_id && !myGroupIds.length) return res.json({ posts: [], hasMore: false, noCircles: true });

    const tagArr = tags ? String(tags).split(',').map(t => t.trim()).filter(t => CIRCLE_TAGS.includes(t)) : [];
    // Open posts plus posts from circles the caller joined (each labelled with its circle). Posts in
    // circles they have not joined never appear here.
    const rawPage = async (from, count) => {
      let query = supabase.from('circle_posts').select(CIRCLE_POST_SELECT)
        .order('created_at', { ascending: false }).range(from, from + count - 1);
      if (group_id) query = query.eq('group_id', group_id);
      else if (mode === 'circles') query = query.in('group_id', myGroupIds);
      else if (myGroupIds.length) query = query.or(`group_id.is.null,group_id.in.(${myGroupIds.join(',')})`); // ids come from the database
      else query = query.is('group_id', null);
      if (tagArr.length) query = query.overlaps('tags', tagArr);
      const { data, error } = await query;
      if (error) throw error;
      return data || [];
    };

    // author is a LEFT JOIN (no !inner), and deletion here is anonymizeUser() (an UPDATE), so a
    // deleted or banned author's row still joins. Same predicates every other "show me another user"
    // surface uses: a live account (isLiveTarget), no block in either direction. Posts the caller
    // reported are hidden from them too.
    const visible = p => p.author && isLiveTarget(p.author) && !blocked.has(p.user_id) && !hidden.has(p.id);

    let page, nextOffset, hasMore;
    if (mode === 'near-me' || (!group_id && !['all', 'circles'].includes(mode))) {
      // Filtered (Near Me) and ranked (For You) feeds work on the newest CIRCLE_POOL posts and page
      // through the RESULT. Doing it page by page meant "best for you" was only the best of the last
      // 20, and a page whose posts were all far away came back empty and ended the scroll.
      let pool = (await rawPage(0, CIRCLE_POOL)).filter(visible);
      if (mode === 'near-me') {
        const meLat = parseFloat(me?.lat);
        const meLng = parseFloat(me?.lng);
        if (!isNaN(meLat) && !isNaN(meLng)) {
          pool = pool.filter(p => {
            const aLat = parseFloat(p.author?.lat);
            const aLng = parseFloat(p.author?.lng);
            if (isNaN(aLat) || isNaN(aLng)) return false;
            return haversine(meLat, meLng, aLat, aLng) <= 150;
          });
        } else if (me?.location) {
          const myCity = me.location.toLowerCase();
          pool = pool.filter(p => (p.author?.location || '').toLowerCase() === myCity);
        } else {
          return res.json({ posts: [], hasMore: false, noLocation: true });
        }
      }
      if (!group_id) {
        pool = pool.map(p => ({ p, s: circleRelevanceScore(me, p) })).sort((a, b) => b.s - a.s).map(x => x.p);
      }
      page = pool.slice(off, off + lim);
      nextOffset = off + page.length;
      hasMore = nextOffset < pool.length;
    } else {
      // Latest, My circles and a single circle: newest first. Keep reading until the page is full, so
      // hidden posts never leave a short or empty page in the middle of the feed.
      page = [];
      nextOffset = off;
      hasMore = true;
      for (let i = 0; i < 5 && hasMore && page.length < lim; i++) {
        const rows = await rawPage(nextOffset, lim);
        hasMore = rows.length === lim;
        for (const row of rows) {
          if (page.length === lim) { hasMore = true; break; }
          nextOffset++;
          if (visible(row)) page.push(row);
        }
      }
    }

    // next_offset counts rows read, not posts shown: a client that adds up what it received would
    // drift by every hidden post and load some posts twice.
    res.json({ posts: await presentCirclePosts(page, req.user.id, roles, blocked), hasMore, next_offset: nextOffset });
  } catch (e) {
    console.error('[circles/feed]', e.message);
    res.status(500).json({ error: 'Failed to fetch feed' });
  }
});

// ── CIRCLE GROUPS ────────────────────────────────────────────────────────────
// Joinable communities within Circles. A group has members with role
// 'admin'|'member'; the creator is auto-added as the first admin. Posts with
// group_id set live in that group's own feed (see /api/circles/feed above),
// not the global one.

async function attachMyRole(groups, userId) {
  if (groups.length === 0) return groups;
  const groupIds = groups.map(g => g.id);
  const [roles, { data: allMembers, error: membersErr }, recent] = await Promise.all([
    myCircleRoles(userId),
    supabase.from('circle_group_members').select('group_id').in('group_id', groupIds),
    circleExtra('recent posts', supabase.from('circle_posts').select('group_id').in('group_id', groupIds)
      .gte('created_at', new Date(Date.now() - 7 * 24 * 3600000).toISOString())),
  ]);
  if (membersErr) throw membersErr;
  const tally = rows => rows.reduce((m, r) => { m[r.group_id] = (m[r.group_id] || 0) + 1; return m; }, {});
  const countByGroup = tally(allMembers || []);
  const postsByGroup = tally(recent);
  return groups.map(g => ({ ...g, my_role: roles.get(g.id) || null, member_count: countByGroup[g.id] || 0, posts_this_week: postsByGroup[g.id] || 0 }));
}

// Invitations. A private circle said "invite only" but there was no way to invite anyone, so its
// creator could never have a second member. An invitation is a circle_invite notification (no new
// table): it lets that person join, and it counts only while its sender could still send it - an admin
// for a private circle, any member for a public one.
async function pendingCircleInvites(userId, onlyGroupId) {
  let q = supabase.from('notifications').select('ref_id, actor_id').eq('user_id', userId).eq('type', 'circle_invite');
  if (onlyGroupId) q = q.eq('ref_id', onlyGroupId);
  const { data: rows, error } = await q;
  if (error) throw error;
  const invites = (rows || []).filter(r => r.actor_id && r.ref_id);
  if (!invites.length) return [];
  const groupIds = [...new Set(invites.map(i => i.ref_id))];
  const [{ data: groups, error: gErr }, { data: senders, error: sErr }, roles, blocked] = await Promise.all([
    supabase.from('circle_groups').select('id, name, description, photo_url, privacy, creator_id, created_at').in('id', groupIds),
    supabase.from('circle_group_members').select('group_id, user_id, role').in('group_id', groupIds).in('user_id', [...new Set(invites.map(i => i.actor_id))]),
    myCircleRoles(userId), blockedCounterparts(userId),
  ]);
  if (gErr || sErr) throw gErr || sErr;
  return (groups || []).filter(g => !roles.has(g.id) && invites.some(i => i.ref_id === g.id && !blocked.has(i.actor_id)
    && (senders || []).some(s => s.group_id === g.id && s.user_id === i.actor_id && (g.privacy !== 'private' || s.role === 'admin'))));
}

app.post('/api/circle-groups', circleGroupCreateLimiter, auth, profileGuard, async (req, res) => {
  try {
    const { name, description, privacy } = req.body;
    if (!name || typeof name !== 'string' || !name.trim()) return res.status(400).json({ error: 'Name required' });
    if (name.trim().length > 60) return res.status(400).json({ error: 'Name too long (60 char max)' });
    if (description && String(description).length > 300) return res.status(400).json({ error: 'Description too long (300 char max)' });
    const priv = privacy === 'private' ? 'private' : 'public';

    const id = uuidv4();
    const { error: groupErr } = await supabase.from('circle_groups').insert({
      id, name: sanitize(name).slice(0, 60), description: description ? sanitize(String(description)).slice(0, 300) : null,
      privacy: priv, creator_id: req.user.id, created_at: new Date().toISOString(),
    });
    if (groupErr) throw groupErr;
    const { error: memberErr } = await supabase.from('circle_group_members').insert({
      id: uuidv4(), group_id: id, user_id: req.user.id, role: 'admin', joined_at: new Date().toISOString(),
    });
    if (memberErr) {
      // A circle nobody belongs to can never be managed: undo it rather than list it.
      await supabase.from('circle_groups').delete().eq('id', id);
      throw memberErr;
    }
    res.status(201).json({ ok: true, id });
  } catch (e) {
    console.error('[circle-groups POST]', e.message);
    res.status(500).json({ error: 'Failed to create circle' });
  }
});

app.get('/api/circle-groups', auth, async (req, res) => {
  try {
    const { mine } = req.query;
    if (mine === 'true') {
      const [roles, invited] = await Promise.all([myCircleRoles(req.user.id), pendingCircleInvites(req.user.id)]);
      const invites = await attachMyRole(invited, req.user.id);
      if (roles.size === 0) return res.json({ groups: [], invites });
      const { data: groups, error } = await supabase.from('circle_groups')
        .select('id, name, description, photo_url, privacy, creator_id, created_at')
        .in('id', [...roles.keys()]).order('created_at', { ascending: false });
      if (error) throw error;
      return res.json({ groups: await attachMyRole(groups || [], req.user.id), invites });
    }
    // Discover: public groups only
    const { data: groups, error } = await supabase.from('circle_groups')
      .select('id, name, description, photo_url, privacy, creator_id, created_at')
      .eq('privacy', 'public').order('created_at', { ascending: false }).limit(50);
    if (error) throw error;
    // Circles with something going on first (sort is stable: ties stay newest first)
    const withRole = await attachMyRole(groups || [], req.user.id);
    withRole.sort((a, b) => b.posts_this_week - a.posts_this_week || b.member_count - a.member_count);
    res.json({ groups: withRole });
  } catch (e) {
    console.error('[circle-groups GET]', e.message);
    res.status(500).json({ error: 'Failed to fetch circles' });
  }
});

app.get('/api/circle-groups/:id', auth, async (req, res) => {
  try {
    const { data: group, error } = await supabase.from('circle_groups')
      .select('id, name, description, photo_url, privacy, creator_id, created_at')
      .eq('id', req.params.id).maybeSingle();
    if (error || !group) return res.status(404).json({ error: 'Circle not found' });
    const [withRole] = await attachMyRole([group], req.user.id);
    // Someone invited sees what they were invited to (name, description, size), not the posts.
    const invited = !withRole.my_role && (await pendingCircleInvites(req.user.id, group.id)).length > 0;
    if (group.privacy === 'private' && !withRole.my_role && !invited) return res.status(403).json({ error: 'This circle is private' });
    res.json({ ...withRole, invited });
  } catch (e) {
    console.error('[circle-groups/:id GET]', e.message);
    res.status(500).json({ error: 'Failed to fetch circle' });
  }
});

// Name and description only. Privacy is fixed at creation: opening a private circle would expose
// posts people wrote for its members.
app.patch('/api/circle-groups/:id', circleGroupActionLimiter, auth, async (req, res) => {
  try {
    if (!await requireGroupAdmin(req.params.id, req.user.id)) return res.status(403).json({ error: 'Admins only' });
    const { name, description } = req.body;
    if (typeof name !== 'string' || !name.trim()) return res.status(400).json({ error: 'Name required' });
    if (name.trim().length > 60) return res.status(400).json({ error: 'Name too long (60 char max)' });
    if (description && String(description).length > 300) return res.status(400).json({ error: 'Description too long (300 char max)' });
    const { error } = await supabase.from('circle_groups')
      .update({ name: name.trim(), description: description ? String(description).trim() || null : null }).eq('id', req.params.id);
    if (error) throw error;
    res.json({ ok: true });
  } catch (e) {
    console.error('[circle-groups PATCH]', e.message);
    res.status(500).json({ error: 'Failed to update circle' });
  }
});

// Who the caller may invite: their own connections who are not in the circle yet.
async function invitableConnections(groupId, callerId) {
  const conns = await openCircleConnections(callerId);
  const otherIds = [...new Set(conns.map(c => c.user1 === callerId ? c.user2 : c.user1))];
  if (!otherIds.length) return [];
  const [people, { data: members, error }, blocked] = await Promise.all([
    selectUsersByIds(otherIds, 'id, name, photos, headline, banned, deleted_at'),
    supabase.from('circle_group_members').select('user_id').eq('group_id', groupId),
    blockedCounterparts(callerId),
  ]);
  if (error) throw error;
  const inCircle = new Set((members || []).map(m => m.user_id));
  return people.filter(u => isLiveTarget(u) && !blocked.has(u.id) && !inCircle.has(u.id));
}
// The circle if the caller may invite to it, else null after answering.
async function circleForInviting(req, res) {
  const [{ data: group, error }, roles] = await Promise.all([
    supabase.from('circle_groups').select('id, name, privacy').eq('id', req.params.id).maybeSingle(),
    myCircleRoles(req.user.id),
  ]);
  if (error) throw error;
  const role = group && roles.get(group.id);
  if (!role) { res.status(404).json({ error: 'Circle not found' }); return null; }
  if (group.privacy === 'private' && role !== 'admin') { res.status(403).json({ error: 'Only admins can invite people to a private circle' }); return null; }
  return group;
}

app.get('/api/circle-groups/:id/invitable', auth, async (req, res) => {
  try {
    const group = await circleForInviting(req, res);
    if (!group) return;
    const [people, sent] = await Promise.all([
      invitableConnections(group.id, req.user.id),
      circleExtra('sent invites', supabase.from('notifications').select('user_id').eq('ref_id', group.id).eq('type', 'circle_invite')),
    ]);
    const invited = new Set(sent.map(n => n.user_id));
    res.json({ people: people.map(u => ({ id: u.id, name: u.name, photo: u.photos?.[0] || null, headline: u.headline || null, invited: invited.has(u.id) })) });
  } catch (e) {
    console.error('[circle-groups/invitable]', e.message);
    res.status(500).json({ error: 'Failed to load your connections' });
  }
});

app.post('/api/circle-groups/:id/invite', circleGroupActionLimiter, auth, async (req, res) => {
  try {
    const group = await circleForInviting(req, res);
    if (!group) return;
    const target = (await invitableConnections(group.id, req.user.id)).find(u => u.id === req.body.userId);
    if (!target) return res.status(400).json({ error: 'You can invite your connections who are not in this circle yet' });
    // One invitation from each sender: repeated taps never notify the same person again.
    const { data: existing, error: exErr } = await supabase.from('notifications').select('id')
      .eq('user_id', target.id).eq('ref_id', group.id).eq('type', 'circle_invite').eq('actor_id', req.user.id).limit(1);
    if (exErr) throw exErr;
    if (existing?.length) return res.json({ ok: true });
    const { data: actor } = await supabase.from('users').select('name, photos').eq('id', req.user.id).single();
    const { error } = await supabase.from('notifications').insert({
      id: uuidv4(), user_id: target.id, type: 'circle_invite', actor_id: req.user.id,
      actor_name: actor?.name || 'Someone', actor_photo: actor?.photos?.[0] || null,
      ref_id: group.id, ref_type: 'circle_group', ref_text: group.name, read: false, created_at: new Date().toISOString(),
    });
    if (error) throw error;
    const title = `${actor?.name || 'Someone'} invited you to a circle`;
    sendPush([target.id], title, group.name, { screen: 'Circles', groupId: group.id }).catch(() => {});
    sendWebPush([target.id], title, group.name, { screen: 'Circles', groupId: group.id }).catch(() => {});
    res.json({ ok: true });
  } catch (e) {
    console.error('[circle-groups/invite]', e.message);
    res.status(500).json({ error: 'Failed to send invitation' });
  }
});

app.post('/api/circle-groups/:id/decline', circleGroupActionLimiter, auth, async (req, res) => {
  try {
    const { error } = await supabase.from('notifications').delete()
      .eq('user_id', req.user.id).eq('ref_id', req.params.id).eq('type', 'circle_invite');
    if (error) throw error;
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to decline invitation' });
  }
});

app.get('/api/circle-groups/:id/members', auth, async (req, res) => {
  try {
    const { data: membership } = await supabase.from('circle_group_members')
      .select('id').eq('group_id', req.params.id).eq('user_id', req.user.id).maybeSingle();
    if (!membership) return res.status(403).json({ error: 'Join this circle to see its members' });
    const { data: members, error } = await supabase.from('circle_group_members')
      .select('user_id, role, joined_at, user:users!circle_group_members_user_id_fkey(id, name, photos, headline, trust_score, banned, deleted_at)')
      .eq('group_id', req.params.id).order('joined_at', { ascending: true });
    if (error) throw error;
    // Same rule as the feed: no banned, deleted or blocked people.
    const blocked = await blockedCounterparts(req.user.id);
    res.json({ members: (members || []).filter(m => isLiveTarget(m.user) && !blocked.has(m.user_id)).map(m => {
      // eslint-disable-next-line no-unused-vars
      const { banned, deleted_at, ...user } = m.user;
      return { ...m, user };
    }) });
  } catch (e) {
    res.status(500).json({ error: 'Failed to fetch members' });
  }
});

app.post('/api/circle-groups/:id/join', circleGroupActionLimiter, auth, profileGuard, async (req, res) => {
  try {
    const { data: group } = await supabase.from('circle_groups').select('privacy').eq('id', req.params.id).maybeSingle();
    if (!group) return res.status(404).json({ error: 'Circle not found' });
    const { data: existing } = await supabase.from('circle_group_members')
      .select('id').eq('group_id', req.params.id).eq('user_id', req.user.id).maybeSingle();
    if (existing) return res.json({ ok: true });
    if (group.privacy === 'private' && !(await pendingCircleInvites(req.user.id, req.params.id)).length) {
      return res.status(403).json({ error: 'This circle is invite-only' });
    }
    const { error } = await supabase.from('circle_group_members').insert({
      id: uuidv4(), group_id: req.params.id, user_id: req.user.id, role: 'member', joined_at: new Date().toISOString(),
    });
    if (error && error.code !== '23505') throw error; // 23505: a double tap already joined
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to join circle' });
  }
});

app.post('/api/circle-groups/:id/leave', circleGroupActionLimiter, auth, async (req, res) => {
  try {
    const { data: members, error } = await supabase.from('circle_group_members')
      .select('id, user_id, role').eq('group_id', req.params.id);
    if (error) throw error;
    const me = (members || []).find(m => m.user_id === req.user.id);
    if (!me) return res.status(404).json({ error: 'Not a member of this circle' });

    if ((members || []).length === 1) {
      // Last member leaving — delete the group entirely rather than orphan it.
      const { error: delErr } = await supabase.from('circle_groups').delete().eq('id', req.params.id);
      if (delErr) throw delErr;
      return res.json({ ok: true, groupDeleted: true });
    }
    const admins = (members || []).filter(m => m.role === 'admin');
    if (me.role === 'admin' && admins.length === 1) {
      return res.status(400).json({ error: 'Promote another member to admin before leaving' });
    }
    const { error: leaveErr } = await supabase.from('circle_group_members').delete().eq('id', me.id);
    if (leaveErr) throw leaveErr;
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to leave circle' });
  }
});

async function requireGroupAdmin(groupId, userId) {
  const { data: membership } = await supabase.from('circle_group_members')
    .select('role').eq('group_id', groupId).eq('user_id', userId).maybeSingle();
  return membership?.role === 'admin';
}

app.post('/api/circle-groups/:id/members/:userId/promote', circleGroupActionLimiter, auth, async (req, res) => {
  try {
    if (!await requireGroupAdmin(req.params.id, req.user.id)) return res.status(403).json({ error: 'Admins only' });
    const { error } = await supabase.from('circle_group_members')
      .update({ role: 'admin' }).eq('group_id', req.params.id).eq('user_id', req.params.userId);
    if (error) throw error;
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to promote member' });
  }
});

app.post('/api/circle-groups/:id/members/:userId/demote', circleGroupActionLimiter, auth, async (req, res) => {
  try {
    if (!await requireGroupAdmin(req.params.id, req.user.id)) return res.status(403).json({ error: 'Admins only' });
    const { data: group } = await supabase.from('circle_groups').select('creator_id').eq('id', req.params.id).maybeSingle();
    if (group?.creator_id === req.params.userId) return res.status(400).json({ error: "The circle's creator stays an admin" });
    const { data: members, error: membersErr } = await supabase.from('circle_group_members')
      .select('user_id, role').eq('group_id', req.params.id);
    if (membersErr) throw membersErr;
    const admins = (members || []).filter(m => m.role === 'admin');
    if (admins.length === 1 && admins[0].user_id === req.params.userId) {
      return res.status(400).json({ error: 'A circle must have at least one admin' });
    }
    const { error } = await supabase.from('circle_group_members')
      .update({ role: 'member' }).eq('group_id', req.params.id).eq('user_id', req.params.userId);
    if (error) throw error;
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to demote member' });
  }
});

app.post('/api/circle-groups/:id/members/:userId/remove', circleGroupActionLimiter, auth, async (req, res) => {
  try {
    if (!await requireGroupAdmin(req.params.id, req.user.id)) return res.status(403).json({ error: 'Admins only' });
    const { data: group } = await supabase.from('circle_groups').select('creator_id').eq('id', req.params.id).maybeSingle();
    if (group?.creator_id === req.params.userId) return res.status(400).json({ error: "Can't remove the circle's creator" });
    if (req.params.userId === req.user.id) return res.status(400).json({ error: 'Use leave instead of remove for yourself' });
    const { error } = await supabase.from('circle_group_members')
      .delete().eq('group_id', req.params.id).eq('user_id', req.params.userId);
    if (error) throw error;
    // Their old invitation must not let them straight back into a private circle.
    const { error: invErr } = await supabase.from('notifications').delete()
      .eq('user_id', req.params.userId).eq('ref_id', req.params.id).eq('type', 'circle_invite');
    if (invErr) throw invErr;
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to remove member' });
  }
});

app.delete('/api/circle-groups/:id', auth, async (req, res) => {
  try {
    const { data: group } = await supabase.from('circle_groups').select('creator_id').eq('id', req.params.id).maybeSingle();
    if (!group) return res.status(404).json({ error: 'Circle not found' });
    if (group.creator_id !== req.user.id) return res.status(403).json({ error: "Only the circle's creator can delete it" });
    const { error: delErr } = await supabase.from('circle_groups').delete().eq('id', req.params.id);
    if (delErr) throw delErr;
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to delete circle' });
  }
});

// ── NOTIFICATIONS ────────────────────────────────────────────────────────────

// Like and collaborate write an in-app notification AND a push to the post's author, carrying the
// actor's name and photo. Neither checked blocks or whether the author is still a live account, so a
// blocked user could still notify the person who blocked them, and a banned/deleted author's posts
// could still be interacted with. Such a post is treated exactly like a nonexistent one (the same
// uniform 404 every block-aware route gives), so a blocked user cannot tell they were blocked.
async function circlePostAuthorReachable(post, callerId) {
  if (post.user_id === callerId) return true;
  const { data: author, error } = await supabase.from('users')
    .select('id, banned, deleted_at').eq('id', post.user_id).maybeSingle();
  if (error) throw error;
  if (!isLiveTarget(author)) return false;
  return !(await isBlockedEitherWay(callerId, post.user_id));   // post.user_id comes from the database
}

// The post if the caller may see it, else null: its author is reachable (above) and, in a private
// circle, the caller is a member. `columns` must include user_id and group_id.
async function loadCirclePostFor(postId, callerId, columns) {
  const { data: post, error } = await supabase.from('circle_posts').select(columns).eq('id', postId).maybeSingle();
  if (error) throw error;
  if (!post || !(await circlePostAuthorReachable(post, callerId))) return null;
  if (!post.group_id) return post;
  const { data: group, error: gErr } = await supabase.from('circle_groups').select('privacy').eq('id', post.group_id).maybeSingle();
  if (gErr) throw gErr;
  return group && (group.privacy !== 'private' || (await myCircleRoles(callerId)).has(post.group_id)) ? post : null;
}

app.post('/api/circles/posts/:id/like', circleGroupActionLimiter, auth, async (req, res) => {
  try {
    const post = await loadCirclePostFor(req.params.id, req.user.id, 'user_id, text, group_id');
    if (!post) return res.status(404).json({ error: 'Post not found' });

    const { data: existing } = await supabase.from('circle_post_likes')
      .select('id').eq('post_id', req.params.id).eq('user_id', req.user.id).maybeSingle();

    if (existing) {
      const { error: unlikeErr } = await supabase.from('circle_post_likes').delete().eq('id', existing.id);
      if (unlikeErr) throw unlikeErr;
    } else {
      const { error: likeErr } = await supabase.from('circle_post_likes').insert({
        id: uuidv4(), post_id: req.params.id, user_id: req.user.id,
        created_at: new Date().toISOString(),
      });
      if (likeErr && likeErr.code !== '23505') throw likeErr; // 23505: a double tap already liked it
      if (post.user_id !== req.user.id) {
        // Dedupe — one notification per (actor, post), same as collaborate
        const { data: existingNotif } = await supabase.from('notifications')
          .select('id').eq('actor_id', req.user.id).eq('ref_id', req.params.id).eq('type', 'circle_like')
          .maybeSingle();
        if (!existingNotif) {
          const { data: actor } = await supabase
            .from('users').select('name, photos').eq('id', req.user.id).single();
          const actorName  = actor?.name  || 'Someone';
          const actorPhoto = actor?.photos?.[0] || null;
          await supabase.from('notifications').insert({
            id: uuidv4(),
            user_id: post.user_id,
            type: 'circle_like',
            actor_id: req.user.id,
            actor_name: actorName,
            actor_photo: actorPhoto,
            ref_id: req.params.id,
            ref_type: 'circle_post',
            ref_text: post.text.slice(0, 120),
            read: false,
            created_at: new Date().toISOString(),
          });
          // Same rule as GET /api/notifications. A failed lookup hides the name.
          const { data: author } = await supabase.from('users').select('premium, premium_expires_at').eq('id', post.user_id).maybeSingle();
          const pushTitle = `❤️ ${isPremiumActive(author) ? actorName : 'Someone'} liked your post`;
          const pushBody  = post.text.slice(0, 80);
          sendPush([post.user_id], pushTitle, pushBody, { screen: 'Circles', postId: req.params.id }).catch(() => {});
          sendWebPush([post.user_id], pushTitle, pushBody, { screen: 'Circles', postId: req.params.id }).catch(() => {});
        }
      }
    }

    const { count } = await supabase.from('circle_post_likes')
      .select('*', { count: 'exact', head: true }).eq('post_id', req.params.id);
    res.json({ liked: !existing, likeCount: count ?? 0 });
  } catch (e) {
    console.error('[circles/like]', e.message);
    res.status(500).json({ error: 'Failed to update like' });
  }
});

app.post('/api/circles/posts/:id/collaborate', circleGroupActionLimiter, auth, async (req, res) => {
  try {
    const post = await loadCirclePostFor(req.params.id, req.user.id, 'user_id, text, group_id');
    if (!post) return res.status(404).json({ error: 'Post not found' });
    if (post.user_id === req.user.id) return res.status(400).json({ error: 'Cannot collaborate on own post' });

    // Deduplicate — one notification per (actor, post)
    const { data: existing } = await supabase.from('notifications')
      .select('id').eq('actor_id', req.user.id).eq('ref_id', req.params.id).eq('type', 'circle_collaborate')
      .maybeSingle();
    if (existing) return res.json({ ok: true });

    const { data: actor } = await supabase
      .from('users').select('name, photos').eq('id', req.user.id).single();
    const actorName  = actor?.name  || 'Someone';
    const actorPhoto = actor?.photos?.[0] || null;
    const notifId = uuidv4();
    const { error: notifErr } = await supabase.from('notifications').insert({
      id: notifId,
      user_id: post.user_id,
      type: 'circle_collaborate',
      actor_id: req.user.id,
      actor_name: actorName,
      actor_photo: actorPhoto,
      ref_id: req.params.id,
      ref_type: 'circle_post',
      ref_text: post.text.slice(0, 120),
      read: false,
      created_at: new Date().toISOString(),
    });
    if (notifErr) throw notifErr; // the notification IS the interest: without it nobody was told
    const pushTitle = `🤝 ${actorName} wants to collaborate`;
    const pushBody  = post.text.slice(0, 80);
    sendPush([post.user_id], pushTitle, pushBody, { screen: 'Circles', postId: req.params.id }).catch(() => {});
    sendWebPush([post.user_id], pushTitle, pushBody, { screen: 'Circles', postId: req.params.id }).catch(() => {});
    res.json({ ok: true });
  } catch (e) {
    console.error('[circles/collaborate]', e.message);
    res.status(500).json({ error: 'Failed to record collaboration' });
  }
});

// ── COMPANY NEWS REMINDER: answering it in the app ──
// keep: the news stays as it is and the reminder goes. remove: the news is taken off the profile, then the same.
// Update is done in Edit profile, whose save clears the reminder (PUT /api/me).
async function clearNewsReminder(userId) {
  const { error } = await supabase.from('notifications').delete().eq('user_id', userId).eq('type', 'news_reminder');
  if (error) console.error('[NewsReminder] clear failed:', error.message);
  return !error;
}
app.post('/api/notifications/news-reminder', auth, async (req, res) => {
  try {
    const action = req.body?.action;
    if (action !== 'keep' && action !== 'remove') return res.status(400).json({ error: 'action must be keep or remove' });
    let user = null;
    if (action === 'remove') {
      const { data, error } = await supabase.from('users').update({ company_update: null }).eq('id', req.user.id).select().single();
      if (error) {
        console.error('[NewsReminder] remove failed:', error.message);
        return res.status(500).json({ error: 'That didn’t save. Please try again' });
      }
      authCacheInvalidate(req.user.id);
      user = clean(data);
    }
    if (!(await clearNewsReminder(req.user.id)) && action === 'keep') {
      return res.status(500).json({ error: 'That didn’t save. Please try again' });
    }
    res.json({ ok: true, ...(user && { user }) });
  } catch (e) {
    console.error('[NewsReminder] answer failed:', e.message);
    res.status(500).json({ error: 'That didn’t save. Please try again' });
  }
});

app.get('/api/notifications', auth, async (req, res) => {
  try {
    const { data, error } = await supabase.from('notifications')
      .select('*')
      .eq('user_id', req.user.id)
      .order('created_at', { ascending: false })
      .limit(50);
    if (error) throw error;
    // Who liked a post follows the same rule as who chose Connect on you: Premium members see the name, others
    // see that somebody did. Interest and invitations keep the name: that person wrote to them on purpose.
    const hide = !req.userData?.premium;
    res.json({ notifications: (data || []).map(n => (hide && n.type === 'circle_like' ? { ...n, actor_id: null, actor_name: null, actor_photo: null } : n)) });
  } catch (e) {
    console.error('[notifications GET]', e.message);
    res.status(500).json({ error: 'Failed to fetch notifications' });
  }
});

app.get('/api/notifications/unread-count', auth, async (req, res) => {
  try {
    const { count, error } = await supabase.from('notifications')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', req.user.id)
      .eq('read', false);
    if (error) throw error;
    res.json({ count: count ?? 0 });
  } catch (e) {
    res.status(500).json({ error: 'Failed to fetch count' });
  }
});

app.patch('/api/notifications/read', auth, async (req, res) => {
  try {
    const { error } = await supabase.from('notifications')
      .update({ read: true })
      .eq('user_id', req.user.id)
      .eq('read', false);
    if (error) throw error;
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to mark as read' });
  }
});

// ── FALLBACK ──
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.get('*', (req, res) => res.status(404).json({ error: 'Not found' }));

app.use((err, req, res, _next) => {
  console.error('[Unhandled]', err?.message || err);
  if (res.headersSent) return;
  // A file we refuse is theirs to change, so say what is wrong with it.
  if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'That picture is too large. Please choose one under 8 MB.' });
  if (err?.message === WRONG_FILE_TYPE) return res.status(400).json({ error: WRONG_FILE_TYPE });
  res.status(500).json({ error: 'Internal server error' });
});

// ── 24H EXPIRY WARNING ──
// Runs hourly alongside sendProfileNudges.
// Finds pending connections expiring in 23–25h and sends one push to BOTH
// users. Tracks warned connection IDs in-memory — resets on redeploy (acceptable:
// worst case the notification is sent again after a restart, which is harmless).
const _expiryWarnedIds = new Set();
async function sendExpiryWarnings() {
  try {
    const now = Date.now();
    const lo  = new Date(now + 23 * 3600000).toISOString(); // expires > now+23h
    const hi  = new Date(now + 25 * 3600000).toISOString(); // expires < now+25h
    const { data: conns } = await supabase.from('connections')
      .select('id, user1, user2')
      .eq('status', 'pending')
      .eq('active', false)
      .gt('expires_at', lo)
      .lt('expires_at', hi);
    if (!conns || conns.length === 0) return;

    // Fetch names for all involved users
    const userIds = [...new Set(conns.flatMap(c => [c.user1, c.user2]))];
    const { data: usersData } = await supabase.from('users')
      .select('id, name').in('id', userIds);
    const nameMap = Object.fromEntries((usersData || []).map(u => [u.id, u.name || 'Someone']));

    let warned = 0;
    for (const conn of conns) {
      if (_expiryWarnedIds.has(conn.id)) continue;
      _expiryWarnedIds.add(conn.id);
      const name1 = nameMap[conn.user1] || 'Someone';
      const name2 = nameMap[conn.user2] || 'Someone';
      sendPush([conn.user1], '⏰ Connection expiring soon',
        `Your connection with ${name2} expires in 24 hours. Start the conversation.`,
        { screen: 'Chat', connectionId: conn.id }).catch(() => {});
      sendPush([conn.user2], '⏰ Connection expiring soon',
        `Your connection with ${name1} expires in 24 hours. Start the conversation.`,
        { screen: 'Chat', connectionId: conn.id }).catch(() => {});
      sendWebPush([conn.user1], '⏰ Connection expiring soon',
        `Your connection with ${name2} expires in 24 hours. Start the conversation.`,
        { screen: 'Chat', connectionId: conn.id }).catch(() => {});
      sendWebPush([conn.user2], '⏰ Connection expiring soon',
        `Your connection with ${name1} expires in 24 hours. Start the conversation.`,
        { screen: 'Chat', connectionId: conn.id }).catch(() => {});
      warned++;
    }
    if (warned) console.log(`[ExpiryWarn] Sent 24h warning to ${warned} connection(s)`);
  } catch (e) {
    console.error('[ExpiryWarn] Error:', e.message);
  }
}

// ── PREMIUM EXPIRY SWEEP ──
// isPremiumActive() (see the predicate near the auth cache) is already the
// real-time source of truth for every authorization decision — this sweep
// changes nothing about correctness. It exists only for eventual
// consistency of the raw `premium` boolean itself: admin-dashboard
// aggregate counts (e.g. GET /api/admin/analytics' verifiedCount-style
// .eq('premium', true) queries) read that column directly, not through the
// predicate, and would otherwise keep counting an expired user as premium
// forever. Runs hourly; also invalidates the auth cache for anyone it
// flips, tightening the ≤30s staleness window for a warm-cached session
// past its expiry.
//
// premium_expires_at IS NOT NULL is a hard requirement in the WHERE clause
// below, not just a filter — it makes it structurally impossible for this
// sweep to ever touch a legacy/admin perpetual (NULL-expiry) grant. Do not
// remove it or "simplify" this into a plain premium_expires_at <= now()
// check; that would revoke exactly the accounts the locked spec requires
// this fix to never touch.
async function runPremiumExpirySweep() {
  try {
    const nowIso = new Date().toISOString();
    const { data: expired } = await supabase.from('users')
      .select('id')
      .eq('premium', true)
      .not('premium_expires_at', 'is', null)
      .lte('premium_expires_at', nowIso);
    if (!expired || expired.length === 0) return;

    const ids = expired.map(u => u.id);
    await supabase.from('users').update({ premium: false }).in('id', ids);
    ids.forEach(id => authCacheInvalidate(id));
    console.log(`[PremiumSweep] Flipped ${ids.length} expired premium account(s) to premium:false`);
  } catch (e) {
    console.error('[PremiumSweep] Error:', e.message);
  }
}

// ── CONVERSATION NUDGE (48h silence) ──
// Runs daily. Finds active connections where the last message was sent >48h ago
// and the connection has at least 1 message. Sends one push to the user who sent
// the last message.
// Tracks nudged connections in-memory (Map of connectionId → lastNudgedAt).
// NOTE: This map resets on every redeploy — worst case a nudge is resent after
// restart, which is acceptable. Add a DB column (e.g. last_nudge_sent_at on
// connections) to make it fully persistent.
const _conversationNudgeMap = new Map(); // connectionId → timestamp of last nudge
const NUDGE_COOLDOWN_MS = 72 * 3600000; // 72h — don't nudge same connection again within 3 days
async function sendConversationNudges() {
  try {
    const now       = Date.now();
    const cutoff48h = new Date(now - 48 * 3600000).toISOString();

    // Find active connections that have at least 1 message
    const { data: activeConns } = await supabase.from('connections')
      .select('id, user1, user2')
      .eq('active', true);
    if (!activeConns || activeConns.length === 0) return;

    // Gather the last message for each active connection
    const connIds = activeConns.map(c => c.id);
    const { data: lastMsgs } = await supabase.from('messages')
      .select('connection_id, sender_id, created_at')
      .in('connection_id', connIds)
      .order('created_at', { ascending: false })
      .limit(connIds.length * 5); // one per connection is enough; oversample for safety

    // Build map: connectionId → most recent message
    const lastMsgMap = {};
    for (const m of (lastMsgs || [])) {
      if (!lastMsgMap[m.connection_id]) lastMsgMap[m.connection_id] = m;
    }

    // Collect sender names for all last-message senders
    const senderIds = [...new Set(Object.values(lastMsgMap).map(m => m.sender_id))];
    let nameMap = {};
    if (senderIds.length > 0) {
      const { data: senders } = await supabase.from('users')
        .select('id, name').in('id', senderIds);
      nameMap = Object.fromEntries((senders || []).map(u => [u.id, u.name || 'Someone']));
    }

    // Also need the recipient name per connection
    const recipientIds = [];
    for (const conn of activeConns) {
      const last = lastMsgMap[conn.id];
      if (!last) continue;
      const recipientId = last.sender_id === conn.user1 ? conn.user2 : conn.user1;
      recipientIds.push(recipientId);
    }
    const uniqueRecipientIds = [...new Set(recipientIds)];
    let recipientNameMap = {};
    if (uniqueRecipientIds.length > 0) {
      const { data: recs } = await supabase.from('users')
        .select('id, name').in('id', uniqueRecipientIds);
      recipientNameMap = Object.fromEntries((recs || []).map(u => [u.id, u.name || 'Someone']));
    }

    let nudged = 0;
    for (const conn of activeConns) {
      const last = lastMsgMap[conn.id];
      if (!last) continue; // no messages at all — skip
      if (new Date(last.created_at).getTime() >= now - 48 * 3600000) continue; // active within 48h — skip
      if (new Date(last.created_at).getTime() < now - 14 * 24 * 3600000) continue; // >14 days stale — too cold, skip

      const lastNudge = _conversationNudgeMap.get(conn.id);
      if (lastNudge && (now - lastNudge) < NUDGE_COOLDOWN_MS) continue; // cooled down — skip

      const senderId    = last.sender_id;
      const recipientId = senderId === conn.user1 ? conn.user2 : conn.user1;
      const recipientName = recipientNameMap[recipientId] || 'your connection';

      _conversationNudgeMap.set(conn.id, now);
      sendPush([senderId],
        '💬 Don\'t let it go cold',
        `Continue your conversation with ${recipientName}.`,
        { screen: 'ChatDetail', connectionId: conn.id }).catch(() => {});
      sendWebPush([senderId],
        '💬 Don\'t let it go cold',
        `Continue your conversation with ${recipientName}.`,
        { screen: 'ChatDetail', connectionId: conn.id }).catch(() => {});
      nudged++;
    }
    if (nudged) console.log(`[ConvNudge] Sent conversation nudge to ${nudged} connection(s)`);
  } catch (e) {
    console.error('[ConvNudge] Error:', e.message);
  }
}

// ── COMPANY NEWS REMINDER (weekly) ──
// Runs hourly, but sends only in the Indian daytime. Each member with a company gets at most one reminder a week
// (why-now.js newsReminderDue), by app push and browser push, and none while they have it switched off in their
// profile. news_reminded_at is claimed before sending, so a restart or a second server never sends it twice.
let _newsReminderSchemaWarned = false;
async function sendNewsReminders() {
  if (!WHY_NOW_ENABLED) return;
  try {
    const now = Date.now();
    const istHour = new Date(now + 5.5 * 3600000).getUTCHours();
    if (istHour < 10 || istHour >= 19) return; // no pings at night
    const weekAgo = new Date(now - whyNow.NEWS_REMINDER_DAYS * 24 * 3600000).toISOString();
    const { data: users, error } = await supabase.from('users')
      .select('id, email, created_at, onboarding_stage, deleted_at, banned, company_name, company_update, news_reminders, news_reminded_at')
      .eq('onboarding_stage', 'complete')
      .eq('news_reminders', true)
      .not('company_name', 'is', null)
      .is('deleted_at', null)
      .lt('created_at', weekAgo)
      .or(`news_reminded_at.is.null,news_reminded_at.lt.${weekAgo}`)
      .limit(500);
    if (error) {
      if (isMissingSchema(error)) {
        if (!_newsReminderSchemaWarned) console.error('[NewsReminder] apply migrations/034_news_reminders.sql; no reminders sent until then');
        _newsReminderSchemaWarned = true;
        return;
      }
      throw error;
    }
    let sent = 0;
    for (const u of users || []) {
      if (!whyNowOnFor(u) || !whyNow.newsReminderDue(u, now)) continue;
      // Claim it first. If another run got there since the read, nothing comes back and nothing is sent.
      const { data: claimed, error: claimErr } = await supabase.from('users')
        .update({ news_reminded_at: new Date(now).toISOString() })
        .eq('id', u.id)
        .or(`news_reminded_at.is.null,news_reminded_at.lt.${weekAgo}`)
        .select('id');
      if (claimErr || !claimed?.length) continue;
      const { title, body, news } = whyNow.newsReminderText(u, now);
      // In the app's own notifications too, so members without push see it. One at a time: last week's goes.
      await supabase.from('notifications').delete().eq('user_id', u.id).eq('type', 'news_reminder');
      const { error: notifErr } = await supabase.from('notifications').insert({
        id: uuidv4(), user_id: u.id, type: 'news_reminder', actor_id: null, actor_name: null, actor_photo: null,
        ref_id: null, ref_type: 'company_news', ref_text: news ? news.slice(0, 120) : null, // their own news, shown back to them
        read: false, created_at: new Date(now).toISOString(),
      });
      if (notifErr) console.error('[NewsReminder] in-app notification failed:', notifErr.message);
      sendPush([u.id], title, body, { screen: 'EditProfile' }).catch(() => {});
      sendWebPush([u.id], title, body, { screen: 'EditProfile' }).catch(() => {});
      sent++;
    }
    if (sent) console.log(`[NewsReminder] Sent the weekly company news reminder to ${sent} member(s)`);
  } catch (e) {
    console.error('[NewsReminder] Error:', e.message);
  }
}

// ── START SERVER ──
app.listen(PORT, () => {
  console.log(`[${new Date().toISOString()}] Server on port ${PORT}`);
  console.log(`Supabase URL: ${process.env.SUPABASE_URL ? 'configured ✓' : 'MISSING ✗'}`);
  console.log(`Supabase Key: ${process.env.SUPABASE_SERVICE_ROLE_KEY ? 'configured ✓' : 'MISSING ✗'}`);

  // Profile nudge: run immediately then every hour
  sendProfileNudges();
  setInterval(sendProfileNudges, 60 * 60 * 1000);

  // 24h expiry warning: run hourly alongside profile nudge
  sendExpiryWarnings();
  setInterval(sendExpiryWarnings, 60 * 60 * 1000);

  // Premium expiry sweep: run hourly — see runPremiumExpirySweep for why
  // this exists despite isPremiumActive() already being real-time-correct.
  runPremiumExpirySweep();
  setInterval(runPremiumExpirySweep, 60 * 60 * 1000);

  // Data retention: GDPR Art. 5(1)(e) storage limitation — runs every 24 hours
  async function runRetentionCycle() {
    try {
      const cutoff18m = new Date(Date.now() - 18 * 30 * 24 * 3600 * 1000).toISOString();
      const warnDeadline = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();

      // supabase-js returns {error}, it does not throw: these queries used to
      // ignore it, so with users.deletion_scheduled_at missing (migrations/023)
      // every query below failed silently and the cycle "ran" without ever
      // scheduling or deleting anything. Every query error is now checked and
      // logged, and a failed query aborts the cycle before any destructive step.
      let warned = 0, deleted = 0;

      // Step 1: schedule deletion for inactive accounts not yet warned
      const { data: toWarn, error: warnQueryErr } = await supabase.from('users')
        .select('id, email, name')
        .lt('last_active', cutoff18m)
        .is('deletion_scheduled_at', null)
        .neq('role', 'admin')
        .limit(100);
      if (warnQueryErr) {
        console.error('[Retention] Step 1 query (accounts to schedule) FAILED — cycle aborted, nothing scheduled or deleted:', warnQueryErr.message);
        return;
      }

      for (const u of (toWarn || [])) {
        const { error: scheduleErr } = await supabase.from('users')
          .update({ deletion_scheduled_at: warnDeadline })
          .eq('id', u.id);
        if (scheduleErr) {
          // Nothing was scheduled, so do NOT tell the user their account will be deleted.
          console.error(`[Retention] FAILED to schedule deletion for ${u.id} — no warning e-mail sent:`, scheduleErr.message);
          continue;
        }
        warned++;
        if (ResendClient && u.email) {
          ResendClient.emails.send({
            from: EMAIL_FROM,
            to: u.email,
            subject: 'Your Build Your Network account will be deleted in 30 days',
            html: `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:32px"><h2 style="color:#0F766E">Account Deletion Notice</h2><p>Hi ${greetingName(u.name)},</p><p>Your Build Your Network account has been inactive for over 18 months. To comply with our data retention policy, your account and all associated data will be permanently deleted in <strong>30 days</strong>.</p><p>To keep your account, simply <a href="https://app.buildyournetwork.online" style="color:#0F766E">log in</a> before then.</p><p style="font-size:12px;color:#9CA3AF">Build Your Network · buildyournetwork.online</p></div>`,
          }).catch(() => {});
        }
      }

      // Step 2: hard-delete accounts past their deletion_scheduled_at
      const now = new Date().toISOString();
      const { data: toDelete, error: deleteQueryErr } = await supabase.from('users')
        .select('id')
        .lt('deletion_scheduled_at', now)
        .neq('role', 'admin')
        .limit(50);
      if (deleteQueryErr) {
        console.error('[Retention] Step 2 query (accounts due for deletion) FAILED — nothing deleted:', deleteQueryErr.message);
        return;
      }

      for (const u of (toDelete || [])) {
        const id = u.id;
        // Only this user's own messages are removed -- connections and the
        // other party's messages are left intact (see anonymizeUser).
        // A7: reports are durable evidence (see the identical note in DELETE /api/me) - deliberately
        // not deleted here either.
        await deleteMessages('sender_id', id);
        await supabase.from('swipes').delete().or(`from_user.eq.${id},to_user.eq.${id}`);
        await supabase.from('priority_msgs').delete().or(`from_user.eq.${id},to_user.eq.${id}`);
        await supabase.from('blocks').delete().or(`from_user.eq.${id},to_user.eq.${id}`);
        await supabase.from('works').delete().eq('user_id', id);
        await supabase.from('user_education').delete().eq('user_id', id);
        await supabase.from('user_work').delete().eq('user_id', id);
        await supabase.from('user_intents').delete().eq('user_id', id);
        await supabase.from('user_acquisition').delete().eq('user_id', id);
        await supabase.from('push_subscriptions').delete().eq('user_id', id);
        // payments: retained, see the note in DELETE /api/me.
        if (!(await clearWhyNowData(id)) || !(await eraseCirclePosts(id))) continue; // logged there; the account stays due and is retried next cycle
        const { error: anonymizeErr } = await supabase.from('users').update(anonymizeUser(id)).eq('id', id);
        if (anonymizeErr) {
          console.error(`[Retention] FAILED to anonymize ${id} (its related data was already removed):`, anonymizeErr.message);
          continue;
        }
        authCacheInvalidate(id); // deleted_at just changed
        await deleteContactSharingData(id); // AFTER deleted_at is set - see the race note on the helper
        await deleteConnectedAccounts(id);
        deleted++;
        console.log(`[Retention] Deleted inactive account ${id}`);
      }

      if (warned || deleted) {
        console.log(`[Retention] Warned: ${warned}, Deleted: ${deleted}`);
      }
    } catch(e) {
      console.error('[Retention] Cycle error:', e.message);
    }
  }
  runRetentionCycle();
  setInterval(runRetentionCycle, 24 * 60 * 60 * 1000);

  // Why Now clean-up: old reports and the daily match totals. Separate from the cycle above, which returns
  // early when one of its own queries fails.
  runWhyNowDaily();
  setInterval(runWhyNowDaily, 24 * 60 * 60 * 1000);

  // Trust scores: five minutes after a start (TRUST_REFRESH_DELAY_MS overrides), then daily.
  const runTrustRefresh = () => refreshAllTrust().catch(e => console.error('[trust] daily refresh stopped:', e.message));
  setTimeout(runTrustRefresh, Number(process.env.TRUST_REFRESH_DELAY_MS) || 5 * 60 * 1000);
  setInterval(runTrustRefresh, 24 * 60 * 60 * 1000);

  // Contact-sharing reconciliation: retries any contact-data cleanup owed by a deleted account until it
  // succeeds (see reconcileContactSharing). Run at start, then hourly; CONTACT_RECONCILE_INTERVAL_MS overrides.
  const contactReconcileMs = Math.max(1000, Number(process.env.CONTACT_RECONCILE_INTERVAL_MS) || 60 * 60 * 1000);
  const runContactReconcile = () => reconcileContactSharing().catch(e => console.error('[ContactReconcile] Sweep error:', e.message));
  runContactReconcile();
  setInterval(runContactReconcile, contactReconcileMs);
  if (ANY_CONNECT_ON) {
    const runConnectedReconcile = () => reconcileConnectedAccounts().catch(e => console.error('[connected] Sweep error:', e.message));
    runConnectedReconcile();
    setInterval(runConnectedReconcile, contactReconcileMs);
  }

  // Weekly company news reminder: checked hourly, sent in the daytime, once a week per member.
  sendNewsReminders();
  setInterval(sendNewsReminders, 60 * 60 * 1000);

  // Conversation nudge: run daily
  sendConversationNudges();
  setInterval(sendConversationNudges, 24 * 60 * 60 * 1000);

  // Circles public indexing (AEO) sweep — locked exposure policy, see
  // migrations/018_circles_public_indexing.sql. This is the ONLY place
  // indexed_at is ever set. Runs hourly; each opted-in post is evaluated
  // once its 72h window (anchored to public_opt_in_at, not created_at) has
  // elapsed. A failure here is NOT retried indefinitely — it cancels the
  // opt-in outright, per the locked spec, rather than leaving it pending.
  async function runCirclesPublicIndexingSweep() {
    try {
      const cutoff = new Date(Date.now() - 72 * 3600 * 1000).toISOString();
      const { data: candidates, error } = await supabase.from('circle_posts')
        .select('id, text, user_id, group_id, public_opt_in_at')
        .eq('public_opt_in', true)
        .is('indexed_at', null)
        .lte('public_opt_in_at', cutoff)
        .limit(100);
      if (error) throw error;
      if (!candidates || candidates.length === 0) return;

      let indexed = 0, cancelled = 0;
      for (const post of candidates) {
        const [{ data: group }, { count: reportCount }, { data: author }] = await Promise.all([
          supabase.from('circle_groups').select('privacy').eq('id', post.group_id).maybeSingle(),
          supabase.from('circle_post_reports').select('id', { count: 'exact', head: true }).eq('post_id', post.id),
          supabase.from('users').select('banned, deleted_at').eq('id', post.user_id).maybeSingle(),
        ]);
        const eligible = group && group.privacy === 'public'
          && (reportCount || 0) === 0
          && author && !author.banned && !author.deleted_at
          && circleWordCount(post.text) >= 15;

        if (eligible) {
          await supabase.from('circle_posts').update({
            public_excerpt: buildPublicExcerpt(post.text),
            indexed_at: new Date().toISOString(),
          }).eq('id', post.id);
          indexed++;
        } else {
          // Outright cancellation, not a retry — a future opt-in starts a
          // fresh full 72h window rather than silently re-qualifying.
          await supabase.from('circle_posts').update({
            public_opt_in: false, public_opt_in_at: null,
          }).eq('id', post.id);
          cancelled++;
        }
      }
      if (indexed || cancelled) {
        console.log(`[CirclesIndexing] Indexed: ${indexed}, Cancelled: ${cancelled}`);
      }
    } catch (e) {
      console.error('[CirclesIndexing] Sweep error:', e.message);
    }
  }
  runCirclesPublicIndexingSweep();
  setInterval(runCirclesPublicIndexingSweep, 60 * 60 * 1000);

  // IndexNow — submit all indexable URLs to Bing/Yandex/Seznam on every deploy
  if (INDEXNOW_KEY) {
    setImmediate(() => {
      const BASE = process.env.BASE_URL || 'https://buildyournetwork.online';
      const host = BASE.replace(/^https?:\/\//, '');
      const citySlugUrls    = Object.keys(CITIES).map(s => BASE + '/networking-in-' + s);
      const intentSlugUrls  = ['founders-in-','startup-founders-','find-cofounders-','startup-networking-','professional-networking-']
                                .flatMap(p => Object.keys(CITIES).map(s => BASE + '/' + p + s));
      const globalCityUrls  = [...Object.keys(US_CITIES), ...Object.keys(EU_CITIES)].map(s => BASE + '/networking-in-' + s);
      const blogUrls        = ARTICLES.map(a => BASE + '/blog/' + a.slug);
      const indexNowUrls = [
        BASE + '/',
        BASE + '/what-is-byn',
        BASE + '/networking-for-founders',
        BASE + '/linkedin-alternative',
        BASE + '/linkedin-vs-byn',
        BASE + '/meetup-alternative',
        BASE + '/best-networking-platform-for-founders',
        BASE + '/networking-for-entrepreneurs',
        BASE + '/networking-for-creators',
        BASE + '/networking-for-freelancers',
        BASE + '/startup-community-india',
        BASE + '/business-networking-app',
        BASE + '/networking-for-investors',
        BASE + '/find-cofounders',
        BASE + '/startup-founders-india',
        BASE + '/professional-networking',
        BASE + '/build-professional-network',
        BASE + '/find-startup-mentor',
        BASE + '/angel-investors-india',
        BASE + '/startup-networking-events',
        BASE + '/startup-networking-us',
        BASE + '/startup-networking-europe',
        BASE + '/startup-networking-uk',
        BASE + '/startup-networking-dubai',
        BASE + '/startup-networking-turkey',
        BASE + '/startup-networking-kenya',
        BASE + '/startup-networking-south-africa',
        BASE + '/startup-networking-australia',
        BASE + '/startup-networking-singapore',
        BASE + '/blog',
        ...blogUrls,
        ...citySlugUrls,
        ...intentSlugUrls,
        ...globalCityUrls,
      ];
      const body = JSON.stringify({ host, key: INDEXNOW_KEY, urlList: indexNowUrls });
      const inReq = https.request({
        hostname: 'api.indexnow.org',
        path: '/IndexNow',
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) },
      }, (inRes) => {
        console.log('[SEO] IndexNow submission status:', inRes.statusCode);
      });
      inReq.on('error', (e) => console.warn('[SEO] IndexNow error:', e.message));
      inReq.write(body);
      inReq.end();
    });
  }
});