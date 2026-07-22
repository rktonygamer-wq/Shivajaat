import 'node:process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  publicUser, createUser, findUserByEmail, getUserById, updateUser, resetDailyUsageIfNeeded, incrementUsage,
  listProducts, getProduct, createProduct, updateProduct, deleteProduct,
  createGeneration, listGenerations, deleteGeneration, dashboard,
  createPayment, getPaymentByOrder, markPaymentPaid
} from './db.mjs';
import { aiStatus, generateReplies, generateCaption, generateBroadcast } from './ai.mjs';

function loadEnv() {
  const envPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
    if (!(key in process.env)) process.env[key] = value;
  }
}
loadEnv();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.join(__dirname, 'public');
const port = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET || 'development-only-change-this-secret-before-deploying';
const FREE_DAILY_LIMIT = 20;
const PRO_DAILY_LIMIT = 500;
const isProduction = process.env.NODE_ENV === 'production';

const rateBuckets = new Map();
const mime = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon'
};

function json(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), ...extraHeaders });
  res.end(body);
}

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' https://checkout.razorpay.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self' https://api.razorpay.com https://*.razorpay.com; frame-src https://api.razorpay.com https://checkout.razorpay.com https://*.razorpay.com; base-uri 'self'; form-action 'self'");
}

function parseCookies(req) {
  const result = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    result[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return result;
}

function base64url(value) {
  return Buffer.from(value).toString('base64url');
}

function signSession(userId) {
  const payload = base64url(JSON.stringify({ sub: Number(userId), exp: Date.now() + 7 * 24 * 60 * 60 * 1000 }));
  const signature = crypto.createHmac('sha256', JWT_SECRET).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function verifySession(token) {
  try {
    const [payload, signature] = String(token || '').split('.');
    if (!payload || !signature) return null;
    const expected = crypto.createHmac('sha256', JWT_SECRET).update(payload).digest('base64url');
    const left = Buffer.from(signature);
    const right = Buffer.from(expected);
    if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) return null;
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data.sub || data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

function authUser(req) {
  const token = parseCookies(req).replypilot_token;
  const session = verifySession(token);
  if (!session) return null;
  return resetDailyUsageIfNeeded(session.sub);
}

function cookieHeader(token = '', clear = false) {
  const parts = [`replypilot_token=${clear ? '' : encodeURIComponent(token)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (isProduction) parts.push('Secure');
  parts.push(clear ? 'Max-Age=0' : `Max-Age=${7 * 24 * 60 * 60}`);
  return parts.join('; ');
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  try {
    const [salt, expectedHex] = stored.split(':');
    const actual = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function limitFor(user) {
  return user.plan === 'pro' ? PRO_DAILY_LIMIT : FREE_DAILY_LIMIT;
}

function clean(value, max = 1000) {
  return String(value ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, max);
}

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function validEnum(value, values, fallback) {
  return values.includes(value) ? value : fallback;
}

async function readJson(req, maxBytes = 80_000) {
  return await new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('Request body is too large.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch { reject(Object.assign(new Error('Invalid JSON body.'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

function rateLimit(req, group, limit, windowMs) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim();
  const key = `${group}:${ip}`;
  const now = Date.now();
  const current = rateBuckets.get(key);
  if (!current || current.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (current.count >= limit) return false;
  current.count += 1;
  return true;
}

function requireAuth(req, res) {
  const user = authUser(req);
  if (!user) {
    json(res, 401, { error: 'Please log in.' });
    return null;
  }
  return user;
}

function requireUsage(user, res) {
  const limit = limitFor(user);
  if (user.usageCount >= limit) {
    json(res, 429, { error: `Daily limit reached (${limit}). Upgrade or try again tomorrow.` });
    return false;
  }
  return true;
}

function productForAI(userId, productId) {
  if (!productId) return null;
  const product = getProduct(userId, productId);
  if (!product || !product.active) return null;
  return { name: product.name, sku: product.sku, price: product.price, stock: product.stock, details: product.details };
}

async function createRazorpayOrder({ amount, receipt, notes }) {
  const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64');
  const response = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount, currency: 'INR', receipt, notes })
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data?.error?.description || 'Could not create payment order.');
  return data;
}

async function handleApi(req, res, url) {
  const method = req.method || 'GET';
  const pathname = url.pathname;

  if (!rateLimit(req, 'general', 120, 60_000)) return json(res, 429, { error: 'Too many requests. Please try again shortly.' });

  if (method === 'GET' && pathname === '/api/health') {
    return json(res, 200, { ok: true, ai: aiStatus(), billingConfigured: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET) });
  }

  if (method === 'POST' && pathname === '/api/auth/register') {
    if (!rateLimit(req, 'auth', 20, 15 * 60_000)) return json(res, 429, { error: 'Too many login attempts. Try again later.' });
    const body = await readJson(req);
    const name = clean(body.name, 70);
    const email = clean(body.email, 160).toLowerCase();
    const password = String(body.password || '');
    const businessName = clean(body.businessName, 100);
    const industry = clean(body.industry, 80) || 'Retail';
    if (name.length < 2) return json(res, 400, { error: 'Name must be at least 2 characters.' });
    if (!validEmail(email)) return json(res, 400, { error: 'Enter a valid email.' });
    if (password.length < 8 || password.length > 72) return json(res, 400, { error: 'Password must be 8–72 characters.' });
    if (businessName.length < 2) return json(res, 400, { error: 'Business name is required.' });
    if (findUserByEmail(email)) return json(res, 409, { error: 'An account with this email already exists.' });
    const user = createUser({ name, email, passwordHash: hashPassword(password), businessName, industry });
    return json(res, 201, { user: publicUser(user), limit: FREE_DAILY_LIMIT, ai: aiStatus(), billingConfigured: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET) }, { 'Set-Cookie': cookieHeader(signSession(user.id)) });
  }

  if (method === 'POST' && pathname === '/api/auth/login') {
    if (!rateLimit(req, 'auth', 20, 15 * 60_000)) return json(res, 429, { error: 'Too many login attempts. Try again later.' });
    const body = await readJson(req);
    const email = clean(body.email, 160).toLowerCase();
    const password = String(body.password || '');
    const user = findUserByEmail(email);
    if (!user || !verifyPassword(password, user.passwordHash)) return json(res, 401, { error: 'Email or password is incorrect.' });
    const fresh = resetDailyUsageIfNeeded(user.id);
    return json(res, 200, { user: publicUser(fresh), limit: limitFor(fresh), ai: aiStatus(), billingConfigured: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET) }, { 'Set-Cookie': cookieHeader(signSession(user.id)) });
  }

  if (method === 'POST' && pathname === '/api/auth/logout') {
    return json(res, 200, { ok: true }, { 'Set-Cookie': cookieHeader('', true) });
  }

  const user = requireAuth(req, res);
  if (!user) return;

  if (method === 'GET' && pathname === '/api/me') {
    return json(res, 200, { user: publicUser(user), limit: limitFor(user), ai: aiStatus(), billingConfigured: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET) });
  }

  if (method === 'GET' && pathname === '/api/dashboard') return json(res, 200, dashboard(user.id));

  if (method === 'GET' && pathname === '/api/products') return json(res, 200, { products: listProducts(user.id) });

  if (method === 'POST' && pathname === '/api/products') {
    const body = await readJson(req);
    const name = clean(body.name, 120);
    if (name.length < 2) return json(res, 400, { error: 'Product name is required.' });
    const product = createProduct(user.id, { name, sku: clean(body.sku, 60), price: clean(body.price, 80), stock: clean(body.stock, 80), details: clean(body.details, 1200) });
    return json(res, 201, { product });
  }

  const productMatch = pathname.match(/^\/api\/products\/(\d+)$/);
  if (productMatch && method === 'PUT') {
    const body = await readJson(req);
    const name = clean(body.name, 120);
    if (name.length < 2) return json(res, 400, { error: 'Product name is required.' });
    const product = updateProduct(user.id, Number(productMatch[1]), { name, sku: clean(body.sku, 60), price: clean(body.price, 80), stock: clean(body.stock, 80), details: clean(body.details, 1200), active: Boolean(body.active) });
    if (!product) return json(res, 404, { error: 'Product not found.' });
    return json(res, 200, { product });
  }
  if (productMatch && method === 'DELETE') {
    if (!deleteProduct(user.id, Number(productMatch[1]))) return json(res, 404, { error: 'Product not found.' });
    return json(res, 200, { ok: true });
  }

  if (method === 'POST' && pathname === '/api/ai/replies') {
    if (!rateLimit(req, 'ai', 15, 60_000)) return json(res, 429, { error: 'Too many AI requests. Please wait a minute.' });
    if (!requireUsage(user, res)) return;
    const body = await readJson(req);
    const message = clean(body.message, 1500);
    if (message.length < 2) return json(res, 400, { error: 'Customer message is required.' });
    const language = validEnum(body.language, ['hinglish', 'hindi', 'english'], 'hinglish');
    const tone = validEnum(body.tone, ['friendly', 'professional', 'premium'], 'friendly');
    const result = await generateReplies({ message, product: productForAI(user.id, Number(body.productId) || null), facts: [user.businessContext, clean(body.facts, 2500)].filter(Boolean).join('\n'), language, tone, businessName: user.businessName, industry: user.industry });
    const fresh = incrementUsage(user.id);
    const history = createGeneration(user.id, { type: 'reply', title: message.slice(0, 80), inputText: message, output: result.data, language, tone });
    return json(res, 200, { replies: result.data, mode: result.mode, historyId: history.id, usageCount: fresh.usageCount, limit: limitFor(fresh) });
  }

  if (method === 'POST' && pathname === '/api/ai/caption') {
    if (!rateLimit(req, 'ai', 15, 60_000)) return json(res, 429, { error: 'Too many AI requests. Please wait a minute.' });
    if (!requireUsage(user, res)) return;
    const body = await readJson(req);
    const topic = clean(body.topic, 800);
    if (topic.length < 3) return json(res, 400, { error: 'Tell us what the post is about.' });
    const language = validEnum(body.language, ['hinglish', 'hindi', 'english'], 'hinglish');
    const tone = validEnum(body.tone, ['friendly', 'professional', 'premium'], 'friendly');
    const result = await generateCaption({ topic, facts: [user.businessContext, clean(body.facts, 2500)].filter(Boolean).join('\n'), callToAction: clean(body.callToAction, 120), language, tone, businessName: user.businessName, industry: user.industry });
    const fresh = incrementUsage(user.id);
    const history = createGeneration(user.id, { type: 'caption', title: topic.slice(0, 80), inputText: topic, output: result.data, language, tone });
    return json(res, 200, { result: result.data, mode: result.mode, historyId: history.id, usageCount: fresh.usageCount, limit: limitFor(fresh) });
  }

  if (method === 'POST' && pathname === '/api/ai/broadcast') {
    if (!rateLimit(req, 'ai', 15, 60_000)) return json(res, 429, { error: 'Too many AI requests. Please wait a minute.' });
    if (!requireUsage(user, res)) return;
    const body = await readJson(req);
    const offer = clean(body.offer, 1000);
    if (offer.length < 3) return json(res, 400, { error: 'Enter the offer or update.' });
    const language = validEnum(body.language, ['hinglish', 'hindi', 'english'], 'hinglish');
    const tone = validEnum(body.tone, ['friendly', 'professional', 'premium'], 'friendly');
    const result = await generateBroadcast({ offer, audience: clean(body.audience, 200), expiry: clean(body.expiry, 120), facts: [user.businessContext, clean(body.facts, 2500)].filter(Boolean).join('\n'), language, tone, businessName: user.businessName, industry: user.industry });
    const fresh = incrementUsage(user.id);
    const history = createGeneration(user.id, { type: 'broadcast', title: offer.slice(0, 80), inputText: offer, output: result.data, language, tone });
    return json(res, 200, { message: result.data, mode: result.mode, historyId: history.id, usageCount: fresh.usageCount, limit: limitFor(fresh) });
  }

  if (method === 'GET' && pathname === '/api/history') {
    const type = ['reply', 'caption', 'broadcast'].includes(url.searchParams.get('type')) ? url.searchParams.get('type') : null;
    return json(res, 200, { history: listGenerations(user.id, type, 100) });
  }

  const historyMatch = pathname.match(/^\/api\/history\/(\d+)$/);
  if (historyMatch && method === 'DELETE') {
    if (!deleteGeneration(user.id, Number(historyMatch[1]))) return json(res, 404, { error: 'History item not found.' });
    return json(res, 200, { ok: true });
  }

  if (method === 'PUT' && pathname === '/api/settings') {
    const body = await readJson(req);
    const patch = {
      name: clean(body.name, 70), businessName: clean(body.businessName, 100), industry: clean(body.industry, 80),
      defaultLanguage: validEnum(body.defaultLanguage, ['hinglish', 'hindi', 'english'], 'hinglish'),
      defaultTone: validEnum(body.defaultTone, ['friendly', 'professional', 'premium'], 'friendly'),
      businessContext: clean(body.businessContext, 3000)
    };
    if (patch.name.length < 2 || patch.businessName.length < 2 || patch.industry.length < 2) return json(res, 400, { error: 'Name, business name and business type are required.' });
    return json(res, 200, { user: publicUser(updateUser(user.id, patch)) });
  }

  if (method === 'GET' && pathname === '/api/billing/status') {
    return json(res, 200, { plan: user.plan, configured: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET), keyId: process.env.RAZORPAY_KEY_ID || '', amount: Number(process.env.RAZORPAY_PLAN_AMOUNT || 19900), currency: 'INR' });
  }

  if (method === 'POST' && pathname === '/api/billing/order') {
    if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) return json(res, 503, { error: 'Razorpay keys are not configured yet.' });
    if (user.plan === 'pro') return json(res, 400, { error: 'Your account is already on Pro.' });
    const amount = Number(process.env.RAZORPAY_PLAN_AMOUNT || 19900);
    const order = await createRazorpayOrder({ amount, receipt: `rp_${user.id}_${Date.now()}`, notes: { userId: String(user.id), plan: 'pro' } });
    createPayment(user.id, { orderId: order.id, amount, currency: 'INR' });
    return json(res, 200, { orderId: order.id, amount, currency: 'INR', keyId: process.env.RAZORPAY_KEY_ID });
  }

  if (method === 'POST' && pathname === '/api/billing/verify') {
    if (!process.env.RAZORPAY_KEY_SECRET) return json(res, 503, { error: 'Razorpay is not configured.' });
    const body = await readJson(req);
    const orderId = clean(body.razorpay_order_id, 120);
    const paymentId = clean(body.razorpay_payment_id, 120);
    const signature = clean(body.razorpay_signature, 200);
    const payment = getPaymentByOrder(user.id, orderId);
    if (!payment) return json(res, 404, { error: 'Payment order not found.' });
    const expected = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET).update(`${orderId}|${paymentId}`).digest('hex');
    const left = Buffer.from(signature);
    const right = Buffer.from(expected);
    if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) return json(res, 400, { error: 'Payment signature verification failed.' });
    markPaymentPaid(payment.id, paymentId);
    const upgraded = updateUser(user.id, { plan: 'pro' });
    return json(res, 200, { ok: true, user: publicUser(upgraded), limit: limitFor(upgraded) });
  }

  return json(res, 404, { error: 'API route not found.' });
}

function serveStatic(req, res, url) {
  let requested = decodeURIComponent(url.pathname);
  if (requested === '/') requested = '/index.html';
  const candidate = path.resolve(publicDir, `.${requested}`);
  const inside = candidate === publicDir || candidate.startsWith(`${publicDir}${path.sep}`);
  let filePath = inside && fs.existsSync(candidate) && fs.statSync(candidate).isFile() ? candidate : path.join(publicDir, 'index.html');
  const ext = path.extname(filePath).toLowerCase();
  const stat = fs.statSync(filePath);
  res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream', 'Content-Length': stat.size, 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600' });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  setSecurityHeaders(res);
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else serveStatic(req, res, url);
  } catch (error) {
    console.error(error);
    if (!res.headersSent) json(res, error.status || 500, { error: error.status ? error.message : 'Something went wrong on the server.' });
    else res.end();
  }
});

server.listen(port, () => {
  console.log(`ReplyPilot AI running on http://localhost:${port}`);
  console.log(aiStatus().connected ? `OpenAI connected (${aiStatus().model})` : 'OpenAI key missing: local smart engine active');
  console.log(process.env.RAZORPAY_KEY_ID ? 'Razorpay configured' : 'Razorpay keys missing: billing preview active');
  if (JWT_SECRET.startsWith('development-only')) console.log('WARNING: Set a strong JWT_SECRET before deployment.');
});
