// Clés de la version en ligne : gardées dans le navigateur (localStorage), jamais envoyées ailleurs
// qu'au service concerné (Google pour Gemini, Tavily pour la recherche).
const STORE = 'carpricing.keys';
export const FIELDS = {
  GEMINI_API_KEY: { secret: true, hint: /^[\w-]{20,}$/ },
  TAVILY_API_KEY: { secret: true, hint: /^tvly-[\w-]{10,}$/ },
  GEMINI_MODEL: { options: ['', 'gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'] },
  SEARCH_PROVIDER: { options: ['', 'tavily', 'gemini'] },
};

function read() {
  try { return JSON.parse(localStorage.getItem(STORE) || '{}') || {}; } catch { return {}; }
}

export function loadSettings() {
  globalThis.process ||= { env: {} };
  process.env.NO_KEYLESS = '1'; // Tavily sans compte refusé par les navigateurs
  for (const [k, v] of Object.entries(read())) if (k in FIELDS && v) process.env[k] = v;
}

const mask = (v) => (!v ? '' : v.length <= 8 ? '••••' : `${v.slice(0, 4)}••••${v.slice(-4)}`);

export function publicSettings() {
  const out = {};
  for (const [k, meta] of Object.entries(FIELDS)) {
    const v = process.env[k] || '';
    out[k] = { set: !!v, source: v ? 'ce navigateur' : null, value: meta.secret ? mask(v) : v, ...(meta.options ? { options: meta.options } : {}) };
  }
  return out;
}

export function saveSettings(patch = {}) {
  const saved = read();
  const warnings = [];
  for (const [k, raw] of Object.entries(patch)) {
    const meta = FIELDS[k];
    if (!meta || typeof raw !== 'string') continue;
    const v = raw.trim();
    if (/[\s"'<>]/.test(v) || v.length > 400) throw new Error(`${k} : valeur invalide (espaces ou caractères interdits).`);
    if (meta.options && !meta.options.includes(v)) throw new Error(`${k} : valeur non prévue.`);
    if (v && meta.hint && !meta.hint.test(v)) warnings.push(`${k} ne ressemble pas au format habituel : vérifie le copier-coller.`);
    if (v) { saved[k] = v; process.env[k] = v; } else { delete saved[k]; delete process.env[k]; }
  }
  localStorage.setItem(STORE, JSON.stringify(saved));
  return { warnings };
}
