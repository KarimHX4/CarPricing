// Clés et réglages saisis dans la page (Réglages). Stockés en local dans data/settings.json,
// appliqués à process.env au démarrage et à chaque enregistrement. Les clés ne sont jamais renvoyées en clair.
import { readFileSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const FILE = process.env.SETTINGS_FILE || join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'settings.json');

export const FIELDS = {
  GEMINI_API_KEY: { secret: true, hint: /^[\w-]{20,}$/ },
  TAVILY_API_KEY: { secret: true, hint: /^tvly-[\w-]{10,}$/ },
  ANTHROPIC_API_KEY: { secret: true, hint: /^sk-ant-[\w-]{10,}$/ },
  REGCHECK_USERNAME: { secret: false, hint: /^\S{2,}$/ },
  GEMINI_MODEL: { secret: false, options: ['', 'gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'] },
  SEARCH_PROVIDER: { secret: false, options: ['', 'tavily', 'gemini', 'claude'] },
  LLM_PROVIDER: { secret: false, options: ['', 'gemini', 'anthropic'] },
};

const fromEnvFile = {}; // valeurs présentes avant tout réglage via la page (.env ou variables système)
let saved = {};

export function loadSettings() {
  for (const k of Object.keys(FIELDS)) if (process.env[k]) fromEnvFile[k] = process.env[k];
  try { saved = JSON.parse(readFileSync(FILE, 'utf8')) || {}; } catch { saved = {}; }
  for (const [k, v] of Object.entries(saved)) if (k in FIELDS && v) process.env[k] = v;
}

function mask(v) {
  if (!v) return '';
  return v.length <= 8 ? '••••' : `${v.slice(0, 4)}••••${v.slice(-4)}`;
}

export function publicSettings() {
  const out = {};
  for (const [k, meta] of Object.entries(FIELDS)) {
    const v = process.env[k] || '';
    out[k] = {
      set: !!v,
      source: !v ? null : saved[k] ? 'page' : 'fichier .env',
      value: meta.secret ? mask(v) : v,
      ...(meta.options ? { options: meta.options } : {}),
    };
  }
  return out;
}

/** patch : { CLE: "valeur" } ; "" efface la valeur saisie dans la page (revient au .env s'il y en a une). */
export function saveSettings(patch = {}) {
  const warnings = [];
  for (const [k, raw] of Object.entries(patch)) {
    const meta = FIELDS[k];
    if (!meta || typeof raw !== 'string') continue;
    const v = raw.trim();
    if (/[\s"'<>]/.test(v) || v.length > 400) throw new Error(`${k} : valeur invalide (espaces ou caractères interdits).`);
    if (meta.options && !meta.options.includes(v)) throw new Error(`${k} : valeur non prévue.`);
    if (v && meta.hint && !meta.hint.test(v)) warnings.push(`${k} ne ressemble pas au format habituel : vérifie le copier-coller.`);
    if (v) { saved[k] = v; process.env[k] = v; }
    else {
      delete saved[k];
      if (fromEnvFile[k]) process.env[k] = fromEnvFile[k];
      else delete process.env[k];
    }
  }
  mkdirSync(dirname(FILE), { recursive: true });
  writeFileSync(FILE, JSON.stringify(saved, null, 2), { mode: 0o600 });
  try { chmodSync(FILE, 0o600); } catch { /* Windows */ }
  return { warnings };
}
