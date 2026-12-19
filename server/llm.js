// Fournisseurs d'IA : Gemini (gratuit, par défaut) ou Claude (payant, en option).
// Toutes les fonctions renvoient { text, data } où data est le JSON extrait de la réponse.
import { extractJson } from './claude.js';

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

export function llmProvider() {
  const forced = (process.env.LLM_PROVIDER || '').toLowerCase();
  if (forced === 'gemini' && process.env.GEMINI_API_KEY) return 'gemini';
  if (forced === 'anthropic' && process.env.ANTHROPIC_API_KEY) return 'anthropic';
  if (process.env.GEMINI_API_KEY) return 'gemini';
  if (process.env.ANTHROPIC_API_KEY) return 'anthropic';
  return null;
}

export const geminiModel = () => process.env.GEMINI_MODEL || 'gemini-3.8-flash';

async function geminiCall(model, body, attempt = 0) {
  let res;
  try {
    res = await fetch(`${GEMINI_URL}/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(180000),
    });
  } catch (e) {
    throw new Error(`Impossible de joindre Gemini (${e.name === 'TimeoutError' ? 'délai dépassé' : 'connexion internet ou pare-feu ?'}).`);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = json?.error?.message || `HTTP ${res.status}`;
    // Surcharge passagère (ou limite par minute) : une nouvelle tentative après une pause.
    if ((res.status === 503 || res.status === 500 || (res.status === 429 && /minute|per_minute|retry/i.test(msg))) && attempt < 2) {
      await new Promise((r) => setTimeout(r, 4000 * (attempt + 1)));
      return geminiCall(model, body, attempt + 1);
    }
    if ((res.status === 400 || res.status === 403) && /API key|API_KEY|permission|unauthenticated/i.test(msg)) throw new Error('Clé Gemini refusée : vérifie-la dans Réglages.');
    if (res.status === 404 && /model/i.test(msg)) throw new Error(`Modèle Gemini « ${model} » introuvable : choisis-en un autre dans Réglages avancés.`);
    const err = new Error(res.status === 429 ? `Quota Gemini atteint (offre gratuite) : ${msg}` : `Gemini : ${msg}`);
    err.status = res.status;
    throw err;
  }
  return json;
}

function geminiText(json) {
  const parts = json?.candidates?.[0]?.content?.parts || [];
  return parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('\n');
}

/**
 * Appel Gemini simple (sans recherche). images : [{ mimeType, data(base64) }].
 */
export async function geminiGenerate({ system, prompt, images = [], model = geminiModel(), temperature = 0.2 }) {
  const parts = [{ text: prompt }, ...images.map((i) => ({ inline_data: { mime_type: i.mimeType, data: i.data } }))];
  const json = await geminiCall(model, {
    systemInstruction: system ? { parts: [{ text: system }] } : undefined,
    contents: [{ role: 'user', parts }],
    generationConfig: { temperature, maxOutputTokens: 16384 },
  });
  const text = geminiText(json);
  return { text, data: extractJson(text) };
}

/**
 * Gemini avec l'outil Google Search (« grounding »). Gratuit seulement sur certains modèles
 * (gemini-2.5-flash-lite au moment de l'écriture) : voir README.
 */
export async function geminiGrounded({ system, prompt, model = process.env.GEMINI_GROUNDING_MODEL || 'gemini-2.5-flash-lite' }) {
  const json = await geminiCall(model, {
    systemInstruction: system ? { parts: [{ text: system }] } : undefined,
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    tools: [{ google_search: {} }],
    generationConfig: { temperature: 0.2, maxOutputTokens: 16384 },
  }).catch((e) => {
    if (/introuvable|404|not found|permission|403|not supported|billing|paid/i.test(e.message)) {
      throw new Error('La recherche Google gratuite de Gemini n’est pas ouverte à ta clé. Ajoute une clé Tavily gratuite dans Réglages, ou utilise la version locale (elle cherche sans clé Tavily).');
    }
    throw e;
  });
  const text = geminiText(json);
  const meta = json?.candidates?.[0]?.groundingMetadata || {};
  const sources = (meta.groundingChunks || []).map((c) => c.web).filter(Boolean).map((w) => ({ url: w.uri, title: w.title || w.uri }));
  return { text, data: extractJson(text), sources, searches: (meta.webSearchQueries || []).length };
}

async function anthropicGenerate({ system, prompt, images = [] }) {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, dangerouslyAllowBrowser: typeof window !== 'undefined' });
  const content = [
    ...images.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.mimeType, data: i.data } })),
    { type: 'text', text: prompt },
  ];
  const res = await client.messages.create({
    model: process.env.CLAUDE_MODEL || 'claude-sonnet-5-5', max_tokens: 12000, system, messages: [{ role: 'user', content }],
  });
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
  return { text, data: extractJson(text) };
}

/** Génération avec le fournisseur configuré. */
export async function generate(opts) {
  const p = llmProvider();
  if (p === 'gemini') return geminiGenerate(opts);
  if (p === 'anthropic') return anthropicGenerate(opts);
  throw new Error('Aucune IA configurée (GEMINI_API_KEY ou ANTHROPIC_API_KEY).');
}
