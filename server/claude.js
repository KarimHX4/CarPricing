// Appels à Claude (API Anthropic) avec l'outil de recherche web côté serveur.
import Anthropic from '@anthropic-ai/sdk';

let client = null;
let clientKey = null;
function getClient() {
  if (!client || clientKey !== process.env.ANTHROPIC_API_KEY) {
    clientKey = process.env.ANTHROPIC_API_KEY;
    client = new Anthropic({ apiKey: clientKey, dangerouslyAllowBrowser: typeof window !== 'undefined' });
  }
  return client;
}

export const hasClaude = () => !!process.env.ANTHROPIC_API_KEY;

const MODEL = () => process.env.CLAUDE_MODEL || 'claude-sonnet-5-5';
const SEARCH_TOOL = () => process.env.WEB_SEARCH_TOOL || 'web_search_20260318';

/**
 * Lance une recherche : Claude cherche sur le web et termine par un bloc JSON.
 * Renvoie { data, text, sources:[{url,title}], searches }.
 */
export async function research({ system, prompt, maxSearches = 8, city, allowedDomains, maxTokens = 12000 }) {
  const tool = { type: SEARCH_TOOL(), name: 'web_search', max_uses: maxSearches };
  if (process.env.WEB_SEARCH_DIRECT === '1') tool.allowed_callers = ['direct'];
  if (allowedDomains?.length) tool.allowed_domains = allowedDomains;
  if (city) tool.user_location = { type: 'approximate', city, country: 'FR', timezone: 'Europe/Paris' };

  const tools = maxSearches > 0 ? [tool] : [];
  if (maxSearches > 0 && process.env.WEB_FETCH_TOOL) {
    tools.push({ type: process.env.WEB_FETCH_TOOL, name: 'web_fetch', max_uses: Math.ceil(maxSearches / 2) });
  }

  const messages = [{ role: 'user', content: prompt }];
  const texts = [];
  const sources = new Map();
  let searches = 0;

  for (let i = 0; i < 8; i++) {
    const res = await getClient().messages.create({ model: MODEL(), max_tokens: maxTokens, system, messages, tools });
    searches += res.usage?.server_tool_use?.web_search_requests || 0;
    collect(res.content, texts, sources);
    if (res.stop_reason === 'pause_turn') {
      messages.push({ role: 'assistant', content: res.content });
      continue;
    }
    break;
  }
  const text = texts.join('\n');
  return { data: extractJson(text), text, sources: [...sources.values()], searches };
}

function collect(blocks, texts, sources) {
  const walk = (b) => {
    if (!b || typeof b !== 'object') return;
    if (Array.isArray(b)) return b.forEach(walk);
    if (b.type === 'text') {
      texts.push(b.text);
      for (const c of b.citations || []) if (c.url) sources.set(c.url, { url: c.url, title: c.title || c.url });
    }
    if (b.type === 'web_search_result' && b.url && !sources.has(b.url)) {
      sources.set(b.url, { url: b.url, title: b.title || b.url, seen: true });
    }
    if (b.content) walk(b.content);
  };
  walk(blocks);
}

/** Extrait le dernier objet JSON du texte (bloc ```json ou accolades équilibrées). */
export function extractJson(text) {
  if (!text) return null;
  const fences = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]);
  for (const f of fences.reverse()) {
    try { return JSON.parse(f); } catch { /* suivant */ }
  }
  // Sinon : le plus grand objet {...} équilibré et valide.
  let best = null;
  for (let start = text.indexOf('{'); start >= 0; start = text.indexOf('{', start + 1)) {
    if (best && best.end > start) continue; // déjà contenu dans le meilleur objet
    let depth = 0, inStr = false, esc = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) {
        const chunk = text.slice(start, i + 1);
        if (!best || chunk.length > best.chunk.length) {
          try { JSON.parse(chunk); best = { chunk, end: i }; } catch { /* invalide */ }
        }
        break;
      }
    }
  }
  return best ? JSON.parse(best.chunk) : null;
}
