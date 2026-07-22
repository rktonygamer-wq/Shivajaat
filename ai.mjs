const languageMap = {
  hinglish: 'natural Hinglish in Roman script',
  hindi: 'simple Hindi in Devanagari script',
  english: 'clear, simple English'
};

function clean(value, max = 4000) {
  return String(value ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, max);
}

function parseJson(raw, expectedKey) {
  const text = clean(raw, 12000).replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  try {
    const parsed = JSON.parse(text);
    return parsed?.[expectedKey] ?? parsed;
  } catch {
    return null;
  }
}

function extractOutputText(data) {
  if (typeof data.output_text === 'string') return data.output_text;
  return (data.output || [])
    .flatMap((item) => item.content || [])
    .filter((content) => content.type === 'output_text' || typeof content.text === 'string')
    .map((content) => content.text || '')
    .join('');
}

function localReplies({ message, language, tone, businessName, facts, product }) {
  const lower = message.toLowerCase();
  const name = businessName || 'our store';
  const warm = tone === 'friendly' ? ' 😊' : tone === 'premium' ? ' ✨' : '';
  const productFacts = product ? [product.name, product.price, product.stock, product.details].filter(Boolean).join(', ') : '';
  let replies;

  if (/price|cost|rate|kitne|₹|rs\.?/.test(lower)) {
    replies = [
      `Namaste${warm} ${name} mein interest dikhane ke liye thank you. Exact price confirm karne ke liye product ka naam ya photo share kar dijiye.`,
      `Ji bilkul. Product details bhej dijiye, main current price aur available offer confirm kar deta hoon.${warm}`,
      `Thank you for contacting ${name}.${warm} Please share the product name or screenshot so we can confirm the latest price.`
    ];
  } else if (/cod|delivery|shipping|pincode|pin code/.test(lower)) {
    replies = [
      `Ji${warm} delivery aur COD location par depend karte hain. Apna PIN code bhej dijiye, hum availability confirm kar denge.`,
      `Bilkul. PIN code share karte hi hum COD status aur expected delivery time check kar lenge.${warm}`,
      `Thanks for checking${warm} Please send your PIN code so we can verify COD and delivery availability.`
    ];
  } else if (/discount|offer|last price|kam/.test(lower)) {
    replies = [
      `Ji${warm} best offer check karne ke liye product aur quantity share kar dijiye.`,
      `Hum aapko best available price dene ki koshish karenge. Product details bhej dijiye.${warm}`,
      `Thank you for your interest.${warm} Please share the product and quantity so we can check the best offer.`
    ];
  } else if (/stock|available|size|colour|color/.test(lower)) {
    replies = [
      `Ji${warm} availability check kar deta hoon. Product, size aur colour share kar dijiye.`,
      `Bilkul. Aapko kaunsa size aur colour chahiye? Details milte hi stock confirm kar denge.${warm}`,
      `Thanks for reaching out.${warm} Please share the preferred size and colour so we can verify stock.`
    ];
  } else {
    replies = [
      `Namaste${warm} ${name} se contact karne ke liye thank you. Thodi aur details share kar dijiye, hum turant help karenge.`,
      `Ji bilkul${warm} Apni requirement ya product photo bhej dijiye, hum clear information de denge.`,
      `Thank you for contacting ${name}.${warm} Please share a little more detail so we can help you quickly.`
    ];
  }

  const verified = [productFacts, clean(facts, 500)].filter(Boolean).join('. ');
  if (verified) replies[0] += ` Verified details: ${verified}`;
  if (language === 'english') return replies.map((r) => r.replace(/Namaste/g, 'Hello').replace(/Ji bilkul/g, 'Certainly').replace(/^Ji/g, 'Yes'));
  if (language === 'hindi') return replies.map((r) => r.replace(/Namaste/g, 'नमस्ते').replace(/thank you/gi, 'धन्यवाद').replace(/product/gi, 'प्रोडक्ट').replace(/details/gi, 'जानकारी'));
  return replies;
}

function localCaption({ topic, businessName, language, callToAction }) {
  const name = businessName || 'हमारा ब्रांड';
  const cta = callToAction || 'DM करें';
  if (language === 'english') return { caption: `${topic} is here ✨ Discover it at ${name}. ${cta} to know more.`, shortCaption: `${topic} ✨ ${cta}`, hashtags: ['#SmallBusiness', '#NewLaunch', '#ShopLocal', '#MadeForYou', '#TrendingNow'] };
  if (language === 'hindi') return { caption: `${topic} अब उपलब्ध है ✨ ${name} के साथ अपनी पसंद को नया अंदाज़ दें। अधिक जानकारी के लिए ${cta}।`, shortCaption: `${topic} ✨ ${cta}`, hashtags: ['#छोटाव्यापार', '#नयालॉन्च', '#लोकलखरीदें', '#नईपसंद', '#आजही'] };
  return { caption: `${topic} is finally here ✨ ${name} ke saath apni choice ko upgrade karo. Details ke liye ${cta}.`, shortCaption: `${topic} ✨ ${cta}`, hashtags: ['#SmallBusinessIndia', '#NewLaunch', '#ShopLocal', '#InstaBusiness', '#Trending'] };
}

function localBroadcast({ offer, businessName, expiry, language }) {
  const name = businessName || 'hamare store';
  const end = expiry ? ` Offer ${expiry} tak valid hai.` : '';
  if (language === 'english') return `${offer} 🎉 Now live at ${name}.${end} Reply to this message to order or ask a question.`;
  if (language === 'hindi') return `${offer} 🎉 अब ${name} पर उपलब्ध है।${end} ऑर्डर या जानकारी के लिए इस संदेश का जवाब दें।`;
  return `${offer} 🎉 Ab ${name} par live hai.${end} Order ya details ke liye isi message ka reply karein.`;
}

async function callAI({ instructions, input, key }) {
  if (!process.env.OPENAI_API_KEY) return null;
  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || 'gpt-5-mini',
      instructions,
      input: JSON.stringify(input)
    })
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`OpenAI request failed (${response.status}): ${body.slice(0, 240)}`);
  }
  const data = await response.json();
  return parseJson(extractOutputText(data), key);
}

export function aiStatus() {
  return { connected: Boolean(process.env.OPENAI_API_KEY), model: process.env.OPENAI_MODEL || 'gpt-5-mini' };
}

export async function generateReplies(payload) {
  const input = {
    businessName: clean(payload.businessName, 100), industry: clean(payload.industry, 80),
    customerMessage: clean(payload.message, 1500), verifiedBusinessFacts: clean(payload.facts, 3000) || 'No verified facts supplied',
    selectedProduct: payload.product || null, requestedLanguage: languageMap[payload.language] || languageMap.hinglish,
    requestedTone: payload.tone || 'friendly'
  };
  try {
    const result = await callAI({
      key: 'replies',
      instructions: 'You are a customer-message assistant for small Indian businesses. Write exactly three distinct WhatsApp-ready replies. Never invent price, stock, delivery date, discount, warranty, policy, or product facts. Use only verified facts supplied in the input. Ask one concise question when a necessary fact is missing. Keep each reply under 55 words. Do not mention AI. Return only valid JSON: {"replies":["...","...","..."]}.',
      input
    });
    const replies = Array.isArray(result) ? result.map((x) => clean(typeof x === 'string' ? x : x?.text, 600)).filter(Boolean).slice(0, 3) : [];
    if (replies.length === 3) return { data: replies, mode: 'ai' };
  } catch (error) {
    console.error(error.message);
  }
  return { data: localReplies(payload), mode: process.env.OPENAI_API_KEY ? 'fallback' : 'local' };
}

export async function generateCaption(payload) {
  const input = {
    businessName: clean(payload.businessName, 100), industry: clean(payload.industry, 80), topic: clean(payload.topic, 800),
    verifiedFacts: clean(payload.facts, 2500) || 'No verified facts supplied', callToAction: clean(payload.callToAction, 120),
    requestedLanguage: languageMap[payload.language] || languageMap.hinglish, requestedTone: payload.tone || 'friendly'
  };
  try {
    const result = await callAI({
      key: 'caption',
      instructions: 'Write honest Instagram marketing copy for a small business. Do not invent discounts, prices, ingredients, results, scarcity, or product claims. Return only JSON: {"caption":"...","shortCaption":"...","hashtags":["#...","#...","#...","#...","#..."]}. Caption must be under 90 words.',
      input
    });
    if (result && typeof result === 'object' && result.caption) return { data: { caption: clean(result.caption, 1200), shortCaption: clean(result.shortCaption, 300), hashtags: Array.isArray(result.hashtags) ? result.hashtags.map((x) => clean(x, 50)).filter(Boolean).slice(0, 8) : [] }, mode: 'ai' };
  } catch (error) {
    console.error(error.message);
  }
  return { data: localCaption(payload), mode: process.env.OPENAI_API_KEY ? 'fallback' : 'local' };
}

export async function generateBroadcast(payload) {
  const input = {
    businessName: clean(payload.businessName, 100), industry: clean(payload.industry, 80), offerOrUpdate: clean(payload.offer, 1000),
    audience: clean(payload.audience, 200), expiry: clean(payload.expiry, 120), verifiedFacts: clean(payload.facts, 2500) || 'No verified facts supplied',
    requestedLanguage: languageMap[payload.language] || languageMap.hinglish, requestedTone: payload.tone || 'friendly'
  };
  try {
    const result = await callAI({
      key: 'message',
      instructions: 'Write one WhatsApp broadcast message for a small business. Use only verified facts. Never invent urgency, price, discount, expiry, availability, or guarantees. Keep it under 85 words and include a reply-based call to action. Return only JSON: {"message":"..."}.',
      input
    });
    if (typeof result === 'string' && result.trim()) return { data: clean(result, 1400), mode: 'ai' };
  } catch (error) {
    console.error(error.message);
  }
  return { data: localBroadcast(payload), mode: process.env.OPENAI_API_KEY ? 'fallback' : 'local' };
}
