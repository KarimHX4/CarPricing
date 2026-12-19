// Recherche web. Par défaut Tavily (1 000 recherches gratuites / mois, sans carte bancaire).
import { llmProvider } from './llm.js';

export function searchProvider() {
  const forced = (process.env.SEARCH_PROVIDER || '').toLowerCase();
  if (forced === 'tavily' && llmProvider()) return 'tavily';
  if (forced === 'gemini' && process.env.GEMINI_API_KEY) return 'gemini';
  if (forced === 'claude' && process.env.ANTHROPIC_API_KEY) return 'claude';
  if (forced === 'none') return null;
  // Tavily marche aussi SANS clé (mode « keyless », gratuit, ~30 recherches / heure par adresse IP),
  // mais seulement depuis un serveur : les navigateurs le refusent (version en ligne → NO_KEYLESS=1).
  if (process.env.TAVILY_API_KEY) return 'tavily';
  if (llmProvider() === 'gemini') return process.env.NO_KEYLESS === '1' ? 'gemini' : 'tavily';
  if (process.env.ANTHROPIC_API_KEY) return 'claude';
  return null;
}

/** Vrai si Tavily est utilisé sans compte (limite horaire partagée). */
export const isKeyless = () => !process.env.TAVILY_API_KEY;

/**
 * Une recherche Tavily. Renvoie [{ url, title, content }] (content = extrait + page en markdown, tronqués).
 */
export async function tavilySearch(query, { domains, maxResults = 8, rawChars = 3500 } = {}) {
  const body = {
    query,
    search_depth: 'basic', // 1 crédit
    max_results: maxResults,
    country: 'france',
    include_raw_content: 'markdown',
  };
  if (domains?.length) body.include_domains = domains;
  let res;
  try {
    res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: isKeyless()
        ? { 'content-type': 'application/json', 'X-Tavily-Access-Mode': 'keyless' }
        : { 'content-type': 'application/json', authorization: `Bearer ${process.env.TAVILY_API_KEY}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000),
    });
  } catch (e) {
    throw new Error(`Impossible de joindre Tavily (${e.name === 'TimeoutError' ? 'délai dépassé' : 'connexion internet ou pare-feu ?'}).`);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = json?.detail?.error || json?.error || `HTTP ${res.status}`;
    if (res.status === 401) throw new Error('Clé Tavily refusée : vérifie-la dans Réglages.');
    if (isKeyless() && (res.status === 429 || /hourly_cap|keyless/i.test(JSON.stringify(json)))) {
      throw new Error('Limite de la recherche gratuite sans compte atteinte (~30 recherches par heure). Réessaie dans une heure, ou ajoute une clé Tavily gratuite dans Réglages (1 000 recherches / mois).');
    }
    throw new Error(res.status === 432 || res.status === 433 || res.status === 429 ? `Quota Tavily atteint : ${msg}` : `Tavily : ${msg}`);
  }
  return (json.results || []).map((r) => ({
    url: r.url,
    title: r.title || r.url,
    content: [r.content, r.raw_content ? String(r.raw_content).slice(0, rawChars) : ''].filter(Boolean).join('\n---\n'),
  }));
}

/** Lance plusieurs recherches (2 à la fois), dédoublonne les pages. */
export async function multiSearch(queries) {
  const docs = new Map();
  let count = 0;
  const errors = [];
  for (let i = 0; i < queries.length; i += 2) {
    const batch = queries.slice(i, i + 2);
    const results = await Promise.allSettled(batch.map((q) => tavilySearch(q.query, q)));
    results.forEach((r) => {
      count++;
      if (r.status === 'fulfilled') {
        for (const d of r.value) if (!docs.has(d.url)) docs.set(d.url, d);
      } else {
        errors.push(r.reason?.message);
      }
    });
  }
  if (!docs.size && errors.length) throw new Error(errors[0]);
  return { docs: [...docs.values()], searches: count };
}
