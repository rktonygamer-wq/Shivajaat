import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dataDir = path.join(__dirname, 'data');
const dbPath = process.env.DATABASE_PATH || path.join(dataDir, 'replypilot.json');

fs.mkdirSync(dataDir, { recursive: true });

const empty = () => ({
  nextIds: { users: 1, products: 1, generations: 1, payments: 1 },
  users: [],
  products: [],
  generations: [],
  payments: []
});

let state = empty();
try {
  if (fs.existsSync(dbPath)) state = { ...empty(), ...JSON.parse(fs.readFileSync(dbPath, 'utf8')) };
} catch (error) {
  console.error('Database file could not be read. Starting with a new database.', error.message);
}

function persist() {
  const temp = `${dbPath}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(state, null, 2));
  fs.renameSync(temp, dbPath);
}

function now() {
  return new Date().toISOString();
}

export function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    businessName: user.businessName,
    industry: user.industry,
    defaultLanguage: user.defaultLanguage,
    defaultTone: user.defaultTone,
    businessContext: user.businessContext,
    plan: user.plan,
    usageCount: user.usageCount,
    usageDate: user.usageDate,
    createdAt: user.createdAt
  };
}

export function createUser(input) {
  const user = {
    id: state.nextIds.users++,
    name: input.name,
    email: input.email,
    passwordHash: input.passwordHash,
    businessName: input.businessName,
    industry: input.industry || 'Retail',
    defaultLanguage: 'hinglish',
    defaultTone: 'friendly',
    businessContext: '',
    plan: 'free',
    usageCount: 0,
    usageDate: new Date().toISOString().slice(0, 10),
    createdAt: now(),
    updatedAt: now()
  };
  state.users.push(user);
  persist();
  return user;
}

export function findUserByEmail(email) {
  return state.users.find((user) => user.email === email) || null;
}

export function getUserById(id) {
  return state.users.find((user) => user.id === Number(id)) || null;
}

export function updateUser(id, patch) {
  const user = getUserById(id);
  if (!user) return null;
  Object.assign(user, patch, { updatedAt: now() });
  persist();
  return user;
}

export function resetDailyUsageIfNeeded(id) {
  const user = getUserById(id);
  if (!user) return null;
  const today = new Date().toISOString().slice(0, 10);
  if (user.usageDate !== today) {
    user.usageDate = today;
    user.usageCount = 0;
    user.updatedAt = now();
    persist();
  }
  return user;
}

export function incrementUsage(id) {
  const user = getUserById(id);
  if (!user) return null;
  user.usageCount += 1;
  user.updatedAt = now();
  persist();
  return user;
}

export function listProducts(userId) {
  return state.products.filter((p) => p.userId === Number(userId)).sort((a, b) => Number(b.active) - Number(a.active) || b.id - a.id);
}

export function getProduct(userId, id) {
  return state.products.find((p) => p.userId === Number(userId) && p.id === Number(id)) || null;
}

export function createProduct(userId, input) {
  const product = {
    id: state.nextIds.products++,
    userId: Number(userId),
    name: input.name,
    sku: input.sku || '',
    price: input.price || '',
    stock: input.stock || '',
    details: input.details || '',
    active: true,
    createdAt: now(),
    updatedAt: now()
  };
  state.products.push(product);
  persist();
  return product;
}

export function updateProduct(userId, id, patch) {
  const product = getProduct(userId, id);
  if (!product) return null;
  Object.assign(product, patch, { updatedAt: now() });
  persist();
  return product;
}

export function deleteProduct(userId, id) {
  const index = state.products.findIndex((p) => p.userId === Number(userId) && p.id === Number(id));
  if (index < 0) return false;
  state.products.splice(index, 1);
  persist();
  return true;
}

export function createGeneration(userId, input) {
  const generation = {
    id: state.nextIds.generations++,
    userId: Number(userId),
    type: input.type,
    title: input.title || '',
    inputText: input.inputText,
    output: input.output,
    language: input.language || '',
    tone: input.tone || '',
    createdAt: now()
  };
  state.generations.push(generation);
  persist();
  return generation;
}

export function listGenerations(userId, type = null, limit = 100) {
  return state.generations
    .filter((g) => g.userId === Number(userId) && (!type || g.type === type))
    .sort((a, b) => b.id - a.id)
    .slice(0, limit);
}

export function deleteGeneration(userId, id) {
  const index = state.generations.findIndex((g) => g.userId === Number(userId) && g.id === Number(id));
  if (index < 0) return false;
  state.generations.splice(index, 1);
  persist();
  return true;
}

export function dashboard(userId) {
  const generations = state.generations.filter((g) => g.userId === Number(userId));
  const count = (type) => generations.filter((g) => g.type === type).length;
  return {
    metrics: {
      totalGenerations: generations.length,
      replies: count('reply'),
      captions: count('caption'),
      broadcasts: count('broadcast'),
      products: state.products.filter((p) => p.userId === Number(userId) && p.active).length,
      estimatedMinutesSaved: generations.length * 3
    },
    recent: [...generations].sort((a, b) => b.id - a.id).slice(0, 5)
  };
}

export function createPayment(userId, input) {
  const payment = {
    id: state.nextIds.payments++,
    userId: Number(userId),
    provider: 'razorpay',
    orderId: input.orderId,
    paymentId: '',
    amount: input.amount,
    currency: input.currency || 'INR',
    status: 'created',
    createdAt: now(),
    updatedAt: now()
  };
  state.payments.push(payment);
  persist();
  return payment;
}

export function getPaymentByOrder(userId, orderId) {
  return state.payments.find((p) => p.userId === Number(userId) && p.orderId === orderId) || null;
}

export function markPaymentPaid(id, paymentId) {
  const payment = state.payments.find((p) => p.id === Number(id));
  if (!payment) return null;
  payment.paymentId = paymentId;
  payment.status = 'paid';
  payment.updatedAt = now();
  persist();
  return payment;
}
