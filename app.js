const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const state = {
  user: null,
  limit: 20,
  products: [],
  history: [],
  ai: { connected: false, model: '' },
  billingConfigured: false,
  currentSection: 'dashboard'
};

const sectionMeta = {
  dashboard: ['OVERVIEW', 'Dashboard'],
  replies: ['WHATSAPP ASSISTANT', 'AI Replies'],
  products: ['PRODUCT CATALOG', 'Products'],
  captions: ['INSTAGRAM COPY', 'Captions'],
  broadcasts: ['WHATSAPP CAMPAIGNS', 'Broadcasts'],
  history: ['CONTENT LIBRARY', 'History'],
  pricing: ['BILLING', 'Plans'],
  settings: ['WORKSPACE', 'Settings']
};

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>'"]/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
  })[char]);
}

function initials(name) {
  return String(name || 'U').split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
}

function timeAgo(value) {
  if (!value) return '';
  const raw = String(value);
  const date = new Date(raw.replace(' ', 'T') + (raw.includes('Z') ? '' : 'Z'));
  const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 604800) return `${Math.floor(seconds / 86400)}d ago`;
  return date.toLocaleDateString();
}

function iconFor(type) {
  return type === 'reply' ? '💬' : type === 'caption' ? '✎' : '◖';
}

function firstOutput(item) {
  if (item.type === 'reply') return Array.isArray(item.output) ? item.output[0] || '' : '';
  if (item.type === 'caption') return item.output?.caption || '';
  return typeof item.output === 'string' ? item.output : '';
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  let data = {};
  try { data = await response.json(); } catch { data = {}; }
  if (!response.ok) {
    const error = new Error(data.error || 'Request failed.');
    error.status = response.status;
    throw error;
  }
  return data;
}

function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove('show'), 1900);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const box = document.createElement('textarea');
    box.value = text;
    box.style.position = 'fixed';
    box.style.opacity = '0';
    document.body.appendChild(box);
    box.select();
    document.execCommand('copy');
    box.remove();
  }
  showToast('Copied to clipboard ✓');
}

function shareWhatsApp(text) {
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
}

function setButtonLoading(button, loading, label) {
  if (!button) return;
  if (loading) {
    button.dataset.original = button.innerHTML;
    button.disabled = true;
    button.innerHTML = `<span>${escapeHTML(label || 'Working…')}</span>`;
  } else {
    button.disabled = false;
    if (button.dataset.original) button.innerHTML = button.dataset.original;
  }
}

function updateUsage(count = state.user?.usageCount || 0, limit = state.limit) {
  if (!state.user) return;
  state.user.usageCount = Number(count);
  state.limit = Number(limit);
  $('#usageCount').textContent = state.user.usageCount;
  $('#usageLimit').textContent = state.limit;
  const percent = Math.min(100, (state.user.usageCount / state.limit) * 100);
  $('#usageBar').style.width = `${percent}%`;
  const left = Math.max(0, state.limit - state.user.usageCount);
  $('#usageMessage').textContent = `${left} generation${left === 1 ? '' : 's'} left today.`;
}

function updateUserUI() {
  const user = state.user;
  if (!user) return;
  $('#userInitials').textContent = initials(user.name);
  $('#sideBusinessName').textContent = user.businessName;
  $('#sideUserEmail').textContent = user.email;
  $('#planSideBadge').textContent = user.plan.toUpperCase();
  $('#welcomeTitle').textContent = `Good to see you, ${user.name.split(' ')[0]}.`;
  updateUsage(user.usageCount, state.limit);

  $('#settingsName').value = user.name || '';
  $('#settingsBusiness').value = user.businessName || '';
  $('#settingsIndustry').value = user.industry || '';
  $('#settingsLanguage').value = user.defaultLanguage || 'hinglish';
  $('#settingsTone').value = user.defaultTone || 'friendly';
  $('#settingsContext').value = user.businessContext || '';

  ['reply', 'caption', 'broadcast'].forEach((prefix) => {
    $(`#${prefix}Language`).value = user.defaultLanguage || 'hinglish';
    $(`#${prefix}Tone`).value = user.defaultTone || 'friendly';
  });

  const isPro = user.plan === 'pro';
  $('#upgradeBtn').disabled = isPro;
  $('#upgradeBtn').innerHTML = isPro ? '<span>Pro plan active ✓</span>' : '<span>Upgrade to Pro</span><b>→</b>';
}

function showAuth() {
  state.user = null;
  $('#appView').classList.add('hidden');
  $('#authView').classList.remove('hidden');
  document.body.style.overflow = '';
}

async function showApp(payload) {
  state.user = payload.user;
  state.limit = payload.limit || 20;
  state.ai = payload.ai || state.ai;
  state.billingConfigured = Boolean(payload.billingConfigured);
  $('#authView').classList.add('hidden');
  $('#appView').classList.remove('hidden');
  updateUserUI();
  updateAIStatus();
  navigate('dashboard');
  await Promise.all([loadProducts(), loadDashboard()]);
}

function updateAIStatus() {
  const chip = $('#aiStatus');
  if (state.ai.connected) {
    chip.classList.add('online');
    chip.innerHTML = '<i></i>Live AI connected';
  } else {
    chip.classList.remove('online');
    chip.innerHTML = '<i></i>Local engine active';
  }
}

function closeMobileMenu() {
  $('#sidebar').classList.remove('open');
  $('#mobileOverlay').classList.remove('show');
}

async function navigate(section) {
  if (!sectionMeta[section]) return;
  state.currentSection = section;
  $$('.app-section').forEach((view) => view.classList.toggle('active', view.dataset.view === section));
  $$('.app-nav-item').forEach((button) => button.classList.toggle('active', button.dataset.section === section));
  $('#pageEyebrow').textContent = sectionMeta[section][0];
  $('#pageTitle').textContent = sectionMeta[section][1];
  closeMobileMenu();
  window.scrollTo({ top: 0, behavior: 'smooth' });

  if (section === 'dashboard') await loadDashboard();
  if (section === 'products') await loadProducts();
  if (section === 'history') await loadHistory();
  if (section === 'pricing') await loadBilling();
}

async function init() {
  try {
    const data = await api('/api/me');
    await showApp(data);
  } catch (error) {
    showAuth();
  }
}

/* Auth */
$$('.auth-tab').forEach((button) => {
  button.addEventListener('click', () => {
    $$('.auth-tab').forEach((item) => item.classList.toggle('active', item === button));
    $('#registerForm').classList.toggle('hidden', button.dataset.authTab !== 'register');
    $('#loginForm').classList.toggle('hidden', button.dataset.authTab !== 'login');
  });
});

$('#registerForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = $('button[type="submit"]', form);
  const errorEl = $('[data-form-error="register"]');
  errorEl.textContent = '';
  setButtonLoading(button, true, 'Creating workspace…');
  const values = Object.fromEntries(new FormData(form));
  try {
    const data = await api('/api/auth/register', { method: 'POST', body: JSON.stringify(values) });
    await showApp(data);
    showToast('Workspace created 🎉');
  } catch (error) {
    errorEl.textContent = error.message;
  } finally {
    setButtonLoading(button, false);
  }
});

$('#loginForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = $('button[type="submit"]', form);
  const errorEl = $('[data-form-error="login"]');
  errorEl.textContent = '';
  setButtonLoading(button, true, 'Logging in…');
  const values = Object.fromEntries(new FormData(form));
  try {
    const data = await api('/api/auth/login', { method: 'POST', body: JSON.stringify(values) });
    await showApp(data);
    showToast('Welcome back ✓');
  } catch (error) {
    errorEl.textContent = error.message;
  } finally {
    setButtonLoading(button, false);
  }
});

$('#logoutBtn').addEventListener('click', async () => {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* clear UI anyway */ }
  showAuth();
});

$$('[data-section]').forEach((button) => button.addEventListener('click', () => navigate(button.dataset.section)));
$('#openSidebar').addEventListener('click', () => { $('#sidebar').classList.add('open'); $('#mobileOverlay').classList.add('show'); });
$('#closeSidebar').addEventListener('click', closeMobileMenu);
$('#mobileOverlay').addEventListener('click', closeMobileMenu);

/* Dashboard */
async function loadDashboard() {
  if (!state.user) return;
  try {
    const data = await api('/api/dashboard');
    $('#metricTotal').textContent = data.metrics.totalGenerations;
    $('#metricReplies').textContent = data.metrics.replies;
    $('#metricProducts').textContent = data.metrics.products;
    $('#metricTime').textContent = data.metrics.estimatedMinutesSaved;
    const list = $('#dashboardRecent');
    if (!data.recent.length) {
      list.innerHTML = '<div class="empty-mini">Nothing generated yet. Create your first reply.</div>';
      return;
    }
    list.innerHTML = data.recent.map((item) => `
      <div class="recent-item">
        <span class="recent-icon">${iconFor(item.type)}</span>
        <div><b>${escapeHTML(item.title || item.inputText)}</b><small>${escapeHTML(firstOutput(item))}</small></div>
        <time>${escapeHTML(timeAgo(item.createdAt))}</time>
      </div>
    `).join('');
  } catch (error) {
    if (error.status === 401) showAuth();
  }
}

/* Products */
function productOptionHTML(product) {
  return `<option value="${product.id}">${escapeHTML(product.name)}${product.price ? ` — ${escapeHTML(product.price)}` : ''}</option>`;
}

function updateProductSelect() {
  const select = $('#replyProduct');
  const current = select.value;
  select.innerHTML = '<option value="">No specific product</option>' + state.products.filter((p) => p.active).map(productOptionHTML).join('');
  if ([...select.options].some((option) => option.value === current)) select.value = current;
}

function renderProducts() {
  const query = $('#productSearch').value.trim().toLowerCase();
  const filtered = state.products.filter((product) => `${product.name} ${product.sku}`.toLowerCase().includes(query));
  $('#productCountLabel').textContent = `${filtered.length} product${filtered.length === 1 ? '' : 's'}`;
  const grid = $('#productGrid');
  if (!filtered.length) {
    grid.innerHTML = `<div class="full-empty"><span>▦</span><h3>${query ? 'No matching products' : 'No products yet'}</h3><p>${query ? 'Try another search.' : 'Add your first product with verified price, stock and details.'}</p>${query ? '' : '<button type="button" class="secondary-btn" data-add-product>＋ Add first product</button>'}</div>`;
    $('[data-add-product]', grid)?.addEventListener('click', () => openProductModal());
    return;
  }
  grid.innerHTML = filtered.map((product) => `
    <article class="product-card ${product.active ? '' : 'inactive'}">
      <div class="product-card-head">
        <span>${escapeHTML(product.name.slice(0, 1).toUpperCase())}</span>
        <div class="product-menu">
          <button type="button" data-edit-product="${product.id}" title="Edit">✎</button>
          <button type="button" data-delete-product="${product.id}" title="Delete">×</button>
        </div>
      </div>
      <h3>${escapeHTML(product.name)}</h3>
      <span class="product-sku">${escapeHTML(product.sku || 'NO SKU')}${product.active ? '' : ' • INACTIVE'}</span>
      <div class="product-meta"><div><span>PRICE</span><b>${escapeHTML(product.price || 'Not set')}</b></div><div><span>STOCK</span><b>${escapeHTML(product.stock || 'Not set')}</b></div></div>
      <p class="product-details">${escapeHTML(product.details || 'No additional details saved.')}</p>
    </article>
  `).join('');
  $$('[data-edit-product]', grid).forEach((button) => button.addEventListener('click', () => openProductModal(Number(button.dataset.editProduct))));
  $$('[data-delete-product]', grid).forEach((button) => button.addEventListener('click', () => deleteProduct(Number(button.dataset.deleteProduct))));
}

async function loadProducts() {
  if (!state.user) return;
  try {
    const data = await api('/api/products');
    state.products = data.products;
    updateProductSelect();
    renderProducts();
  } catch (error) {
    if (error.status === 401) showAuth();
  }
}

function openProductModal(productId = null) {
  const product = state.products.find((item) => item.id === productId);
  $('#productForm').reset();
  $('#productId').value = product?.id || '';
  $('#productModalTitle').textContent = product ? 'Edit product' : 'Add product';
  $('#productName').value = product?.name || '';
  $('#productSku').value = product?.sku || '';
  $('#productPrice').value = product?.price || '';
  $('#productStock').value = product?.stock || '';
  $('#productDetails').value = product?.details || '';
  $('#productActive').checked = product?.active ?? true;
  $('#productActiveRow').classList.toggle('hidden', !product);
  $('#productError').textContent = '';
  $('#productModal').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  setTimeout(() => $('#productName').focus(), 50);
}

function closeProductModal() {
  $('#productModal').classList.add('hidden');
  document.body.style.overflow = '';
}

$('#addProductBtn').addEventListener('click', () => openProductModal());
$$('[data-close-modal]').forEach((item) => item.addEventListener('click', closeProductModal));
$('#productSearch').addEventListener('input', renderProducts);

$('#productForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const id = Number($('#productId').value) || null;
  const button = $('button[type="submit"]', event.currentTarget);
  $('#productError').textContent = '';
  const payload = {
    name: $('#productName').value.trim(),
    sku: $('#productSku').value.trim(),
    price: $('#productPrice').value.trim(),
    stock: $('#productStock').value.trim(),
    details: $('#productDetails').value.trim(),
    active: $('#productActive').checked
  };
  setButtonLoading(button, true, 'Saving…');
  try {
    await api(id ? `/api/products/${id}` : '/api/products', { method: id ? 'PUT' : 'POST', body: JSON.stringify(payload) });
    closeProductModal();
    await Promise.all([loadProducts(), loadDashboard()]);
    showToast(id ? 'Product updated ✓' : 'Product added ✓');
  } catch (error) {
    $('#productError').textContent = error.message;
  } finally {
    setButtonLoading(button, false);
  }
});

async function deleteProduct(id) {
  const product = state.products.find((item) => item.id === id);
  if (!product || !window.confirm(`Delete ${product.name}?`)) return;
  try {
    await api(`/api/products/${id}`, { method: 'DELETE' });
    await Promise.all([loadProducts(), loadDashboard()]);
    showToast('Product deleted');
  } catch (error) {
    showToast(error.message);
  }
}

/* Reply generator */
$('#replyMessage').addEventListener('input', () => { $('#replyCharCount').textContent = $('#replyMessage').value.length; });
$$('.sample-chips button').forEach((button) => button.addEventListener('click', () => {
  $('#replyMessage').value = button.textContent;
  $('#replyMessage').dispatchEvent(new Event('input'));
  $('#replyMessage').focus();
}));

function setResultView(prefix, view) {
  $(`#${prefix}Empty`).classList.toggle('hidden', view !== 'empty');
  $(`#${prefix}Loading`).classList.toggle('hidden', view !== 'loading');
  const resultId = prefix === 'reply' ? 'replyResults' : `${prefix}Result`;
  $(`#${resultId}`).classList.toggle('hidden', view !== 'result');
}

function updateModeBadge(id, mode) {
  const badge = $(id);
  badge.textContent = mode === 'ai' ? 'LIVE AI' : mode === 'fallback' ? 'SAFE FALLBACK' : 'LOCAL ENGINE';
  badge.classList.toggle('ai', mode === 'ai');
}

function renderReplies(replies) {
  const root = $('#replyResults');
  root.innerHTML = replies.map((reply, index) => `
    <article class="reply-card">
      <div class="reply-card-head"><span>OPTION 0${index + 1}</span></div>
      <p>${escapeHTML(reply)}</p>
      <div class="reply-actions"><button type="button" data-copy-reply="${index}">⧉ Copy</button><button type="button" data-share-reply="${index}">↗ WhatsApp</button></div>
    </article>
  `).join('');
  $$('[data-copy-reply]', root).forEach((button) => button.addEventListener('click', () => copyText(replies[Number(button.dataset.copyReply)])));
  $$('[data-share-reply]', root).forEach((button) => button.addEventListener('click', () => shareWhatsApp(replies[Number(button.dataset.shareReply)])));
}

$('#generateRepliesBtn').addEventListener('click', async () => {
  const button = $('#generateRepliesBtn');
  const message = $('#replyMessage').value.trim();
  $('#replyError').textContent = '';
  if (message.length < 2) { $('#replyError').textContent = 'Customer message likho pehle.'; $('#replyMessage').focus(); return; }
  setResultView('reply', 'loading');
  setButtonLoading(button, true, 'Generating replies…');
  try {
    const data = await api('/api/ai/replies', {
      method: 'POST',
      body: JSON.stringify({
        message,
        productId: $('#replyProduct').value ? Number($('#replyProduct').value) : null,
        facts: $('#replyFacts').value.trim(),
        language: $('#replyLanguage').value,
        tone: $('#replyTone').value
      })
    });
    renderReplies(data.replies);
    updateModeBadge('#replyModeBadge', data.mode);
    setResultView('reply', 'result');
    updateUsage(data.usageCount, data.limit);
    loadDashboard();
  } catch (error) {
    setResultView('reply', 'empty');
    $('#replyError').textContent = error.message;
    if (error.status === 401) showAuth();
  } finally {
    setButtonLoading(button, false);
  }
});

/* Caption generator */
$('#generateCaptionBtn').addEventListener('click', async () => {
  const button = $('#generateCaptionBtn');
  const topic = $('#captionTopic').value.trim();
  $('#captionError').textContent = '';
  if (topic.length < 3) { $('#captionError').textContent = 'Post kis baare mein hai, woh likho.'; $('#captionTopic').focus(); return; }
  setResultView('caption', 'loading');
  setButtonLoading(button, true, 'Generating caption…');
  try {
    const data = await api('/api/ai/caption', {
      method: 'POST',
      body: JSON.stringify({
        topic,
        facts: $('#captionFacts').value.trim(),
        callToAction: $('#captionCta').value.trim(),
        language: $('#captionLanguage').value,
        tone: $('#captionTone').value
      })
    });
    const result = data.result;
    $('#captionResult').innerHTML = `
      <article class="output-card"><div class="output-card-head"><span>MAIN CAPTION</span><button type="button" class="copy-mini" data-copy-caption="main">⧉ Copy</button></div><p>${escapeHTML(result.caption)}</p></article>
      <article class="output-card"><div class="output-card-head"><span>SHORT VERSION</span><button type="button" class="copy-mini" data-copy-caption="short">⧉ Copy</button></div><p>${escapeHTML(result.shortCaption)}</p></article>
      <article class="output-card"><div class="output-card-head"><span>HASHTAGS</span><button type="button" class="copy-mini" data-copy-caption="tags">⧉ Copy</button></div><div class="hashtag-list">${result.hashtags.map((tag) => `<span>${escapeHTML(tag)}</span>`).join('')}</div></article>
    `;
    $('[data-copy-caption="main"]').addEventListener('click', () => copyText(result.caption));
    $('[data-copy-caption="short"]').addEventListener('click', () => copyText(result.shortCaption));
    $('[data-copy-caption="tags"]').addEventListener('click', () => copyText(result.hashtags.join(' ')));
    updateModeBadge('#captionModeBadge', data.mode);
    setResultView('caption', 'result');
    updateUsage(data.usageCount, data.limit);
    loadDashboard();
  } catch (error) {
    setResultView('caption', 'empty');
    $('#captionError').textContent = error.message;
  } finally {
    setButtonLoading(button, false);
  }
});

/* Broadcast generator */
$('#generateBroadcastBtn').addEventListener('click', async () => {
  const button = $('#generateBroadcastBtn');
  const offer = $('#broadcastOffer').value.trim();
  $('#broadcastError').textContent = '';
  if (offer.length < 3) { $('#broadcastError').textContent = 'Offer ya update likho pehle.'; $('#broadcastOffer').focus(); return; }
  setResultView('broadcast', 'loading');
  setButtonLoading(button, true, 'Generating broadcast…');
  try {
    const data = await api('/api/ai/broadcast', {
      method: 'POST',
      body: JSON.stringify({
        offer,
        audience: $('#broadcastAudience').value.trim(),
        expiry: $('#broadcastExpiry').value.trim(),
        facts: $('#broadcastFacts').value.trim(),
        language: $('#broadcastLanguage').value,
        tone: $('#broadcastTone').value
      })
    });
    $('#broadcastResult').innerHTML = `<article class="output-card"><div class="output-card-head"><span>READY TO SEND</span></div><p>${escapeHTML(data.message)}</p><div class="broadcast-actions"><button type="button" class="secondary-btn" data-copy-broadcast>⧉ Copy</button><button type="button" class="primary-btn" data-share-broadcast>↗ WhatsApp</button></div></article>`;
    $('[data-copy-broadcast]').addEventListener('click', () => copyText(data.message));
    $('[data-share-broadcast]').addEventListener('click', () => shareWhatsApp(data.message));
    updateModeBadge('#broadcastModeBadge', data.mode);
    setResultView('broadcast', 'result');
    updateUsage(data.usageCount, data.limit);
    loadDashboard();
  } catch (error) {
    setResultView('broadcast', 'empty');
    $('#broadcastError').textContent = error.message;
  } finally {
    setButtonLoading(button, false);
  }
});

/* History */
function renderHistory() {
  const root = $('#historyList');
  if (!state.history.length) {
    root.innerHTML = '<div class="full-empty"><span>↺</span><h3>No history yet</h3><p>Your generated content will be saved here.</p></div>';
    return;
  }
  root.innerHTML = state.history.map((item) => `
    <article class="history-card">
      <span class="history-type-icon">${iconFor(item.type)}</span>
      <div class="history-main">
        <header><b>${escapeHTML(item.title || item.inputText)}</b><span>${escapeHTML(item.type)}</span></header>
        <div class="history-output">${escapeHTML(firstOutput(item))}</div>
      </div>
      <div class="history-actions"><button type="button" data-copy-history="${item.id}" title="Copy">⧉</button><button type="button" data-delete-history="${item.id}" title="Delete">×</button></div>
    </article>
  `).join('');
  $$('[data-copy-history]', root).forEach((button) => button.addEventListener('click', () => {
    const item = state.history.find((row) => row.id === Number(button.dataset.copyHistory));
    const text = item.type === 'reply' ? item.output.join('\n\n') : item.type === 'caption' ? `${item.output.caption}\n\n${item.output.hashtags.join(' ')}` : item.output;
    copyText(text);
  }));
  $$('[data-delete-history]', root).forEach((button) => button.addEventListener('click', () => deleteHistory(Number(button.dataset.deleteHistory))));
}

async function loadHistory() {
  try {
    const type = $('#historyFilter').value;
    const data = await api(`/api/history${type ? `?type=${encodeURIComponent(type)}` : ''}`);
    state.history = data.history;
    renderHistory();
  } catch (error) {
    showToast(error.message);
  }
}

$('#historyFilter').addEventListener('change', loadHistory);
async function deleteHistory(id) {
  if (!window.confirm('Delete this history item?')) return;
  try {
    await api(`/api/history/${id}`, { method: 'DELETE' });
    await Promise.all([loadHistory(), loadDashboard()]);
    showToast('History item deleted');
  } catch (error) { showToast(error.message); }
}

/* Settings */
$('#settingsForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('button[type="submit"]', event.currentTarget);
  $('#settingsMessage').textContent = '';
  setButtonLoading(button, true, 'Saving…');
  try {
    const data = await api('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({
        name: $('#settingsName').value.trim(),
        businessName: $('#settingsBusiness').value.trim(),
        industry: $('#settingsIndustry').value.trim(),
        defaultLanguage: $('#settingsLanguage').value,
        defaultTone: $('#settingsTone').value,
        businessContext: $('#settingsContext').value.trim()
      })
    });
    state.user = data.user;
    updateUserUI();
    $('#settingsMessage').style.color = 'var(--accent)';
    $('#settingsMessage').textContent = 'Settings saved ✓';
    showToast('Business settings saved');
  } catch (error) {
    $('#settingsMessage').style.color = 'var(--danger)';
    $('#settingsMessage').textContent = error.message;
  } finally {
    setButtonLoading(button, false);
  }
});

/* Billing */
function loadRazorpayScript() {
  if (typeof window.Razorpay === 'function') return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-razorpay-checkout]');
    if (existing) {
      existing.addEventListener('load', resolve, { once: true });
      existing.addEventListener('error', () => reject(new Error('Payment checkout could not load.')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.dataset.razorpayCheckout = 'true';
    script.addEventListener('load', resolve, { once: true });
    script.addEventListener('error', () => reject(new Error('Payment checkout could not load.')), { once: true });
    document.head.appendChild(script);
  });
}

async function loadBilling() {
  try {
    const data = await api('/api/billing/status');
    state.billingConfigured = data.configured;
    const isPro = data.plan === 'pro';
    $('#billingNote').textContent = isPro
      ? 'Your Pro plan is active.'
      : data.configured
        ? 'Razorpay is connected. Test payment is ready.'
        : 'Add Razorpay test keys in .env to activate checkout.';
  } catch (error) { showToast(error.message); }
}

$('#upgradeBtn').addEventListener('click', async () => {
  const button = $('#upgradeBtn');
  if (state.user.plan === 'pro') return;
  if (!state.billingConfigured) {
    $('#billingNote').textContent = 'Razorpay is not configured. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in .env.';
    showToast('Razorpay keys needed');
    return;
  }
  setButtonLoading(button, true, 'Creating payment…');
  try {
    await loadRazorpayScript();
    const order = await api('/api/billing/order', { method: 'POST' });
    const checkout = new window.Razorpay({
      key: order.keyId,
      amount: order.amount,
      currency: order.currency,
      name: 'ReplyPilot AI',
      description: 'Pro monthly plan',
      order_id: order.orderId,
      prefill: { name: state.user.name, email: state.user.email },
      theme: { color: '#b6f35f' },
      handler: async (response) => {
        try {
          const verified = await api('/api/billing/verify', { method: 'POST', body: JSON.stringify(response) });
          state.user = verified.user;
          state.limit = verified.limit;
          updateUserUI();
          showToast('Pro activated 🎉');
          loadBilling();
        } catch (error) {
          showToast(error.message);
        }
      }
    });
    checkout.open();
  } catch (error) {
    showToast(error.message);
  } finally {
    setButtonLoading(button, false);
  }
});

/* Keyboard and modal convenience */
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('#productModal').classList.contains('hidden')) closeProductModal();
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && state.currentSection === 'replies') $('#generateRepliesBtn').click();
});

init();
