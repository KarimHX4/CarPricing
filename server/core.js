// Logique commune au serveur (Express) et à la version en ligne (navigateur seul).
// Ne dépend d'aucun module propre à Node : les clés sont lues dans process.env (réel ou simulé).
import { REGIONS, getRegion } from './regions.js';
import { SOURCES, pickSources } from './sources.js';
import { lookupPlate, parseVersion } from './plate.js';
import { llmProvider, geminiModel, geminiGenerate } from './llm.js';
import { searchProvider, tavilySearch, isKeyless } from './search.js';
import { readCarteGrise } from './cartegrise.js';
import { vehicleSheet, marketListings, sellingAdvice } from './research.js';
import { estimate } from './pricing.js';
import { demoSheet, demoListings, demoAdvice } from './demo.js';

export function getConfig(extra = {}) {
  const llm = llmProvider();
  return {
    ia: llm,
    recherche: searchProvider(),
    sansCle: searchProvider() === 'tavily' && isKeyless(),
    modele: llm === 'gemini' ? geminiModel() : llm === 'anthropic' ? (process.env.CLAUDE_MODEL || 'claude-sonnet-5-5') : null,
    plaque: !!process.env.REGCHECK_USERNAME,
    regions: REGIONS.map(({ id, nom }) => ({ id, nom })),
    sources: SOURCES,
    ...extra,
  };
}

export async function testService(service) {
  const t0 = Date.now();
  try {
    let detail = '';
    if (service === 'gemini') {
      if (!process.env.GEMINI_API_KEY) throw new Error('Aucune clé Gemini enregistrée.');
      const r = await geminiGenerate({ prompt: 'Réponds uniquement par le mot OK.' });
      detail = `réponse « ${r.text.trim().slice(0, 20)} » du modèle ${geminiModel()}`;
    } else if (service === 'tavily') {
      const r = await tavilySearch('Peugeot 308 occasion', { maxResults: 1, rawChars: 0 });
      detail = isKeyless()
        ? `la recherche sans compte répond (${r.length} résultat${r.length > 1 ? 's' : ''})`
        : `${r.length} résultat${r.length > 1 ? 's' : ''} (1 crédit utilisé)`;
    } else if (service === 'anthropic') {
      if (!process.env.ANTHROPIC_API_KEY) throw new Error('Aucune clé Anthropic enregistrée.');
      const { default: Anthropic } = await import('@anthropic-ai/sdk');
      await new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, dangerouslyAllowBrowser: typeof window !== 'undefined' }).messages.create({
        model: process.env.CLAUDE_MODEL || 'claude-sonnet-5-5', max_tokens: 5, messages: [{ role: 'user', content: 'OK' }],
      });
      detail = 'clé acceptée';
    } else if (service === 'regcheck') {
      if (!process.env.REGCHECK_USERNAME) throw new Error('Aucun identifiant RegCheck enregistré.');
      const r = await fetch(`https://www.regcheck.org.uk/ajax/getcredits.aspx?username=${encodeURIComponent(process.env.REGCHECK_USERNAME)}`);
      const credits = Number((await r.text()).trim());
      if (!Number.isFinite(credits)) throw new Error('Identifiant inconnu.');
      if (credits <= 0) throw new Error('Identifiant reconnu, mais plus aucun crédit.');
      detail = `${credits} crédit${credits > 1 ? 's' : ''} restant${credits > 1 ? 's' : ''}`;
    } else {
      throw new Error('Service inconnu.');
    }
    return { ok: true, detail, ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

export async function lookupVehicle(plaque) {
  if (!process.env.REGCHECK_USERNAME && searchProvider()) {
    throw new Error('Aucun lecteur de plaque configuré (RegCheck est payant). Prends en photo la carte grise ou saisis le véhicule à la main.');
  }
  const { brut, ...v } = await lookupPlate(plaque, { username: process.env.REGCHECK_USERNAME });
  return v;
}

export async function readCg(image) {
  if (!llmProvider()) throw new Error('La lecture de carte grise nécessite une clé Gemini (gratuite) ou Anthropic.');
  return readCarteGrise(image);
}

export function sanitizeVehicle(v = {}) {
  const out = {
    plaque: v.plaque || null, source: v.source || 'Saisie manuelle', demo: !!v.demo,
    marque: str(v.marque), modele: str(v.modele), libelleModele: str(v.libelleModele), version: str(v.version),
    finition: str(v.finition), gtLine: !!v.gtLine, energie: str(v.energie), boite: str(v.boite),
    puissanceDin: numOrNull(v.puissanceDin), puissanceFiscale: numOrNull(v.puissanceFiscale), cylindree: numOrNull(v.cylindree),
    carrosserie: str(v.carrosserie), places: numOrNull(v.places), co2: numOrNull(v.co2), cnit: str(v.cnit), tvv: str(v.tvv), vin: str(v.vin),
    dateMiseEnCirculation: /^\d{4}-\d{2}-\d{2}$/.test(v.dateMiseEnCirculation || '') ? v.dateMiseEnCirculation : null,
    annee: numOrNull(v.annee), prixNeuf: numOrNull(v.prixNeuf),
  };
  if (!out.annee && out.dateMiseEnCirculation) out.annee = Number(out.dateMiseEnCirculation.slice(0, 4));
  if (out.version && !out.finition) {
    const p = parseVersion(out.version);
    out.finition = p.finition; out.gtLine = p.gtLine; out.boite ||= p.boite;
  }
  return out;
}
const str = (s) => (s == null || s === '' ? null : String(s).slice(0, 200));
const numOrNull = (n) => (n === '' || n == null || !Number.isFinite(Number(n)) ? null : Number(n));

/** Vérifie la demande d'estimation. Renvoie { error } ou les paramètres prêts à l'emploi. */
export function prepareEstimate(body = {}) {
  const vehicle = sanitizeVehicle(body.vehicle);
  const km = Math.round(Number(body.km));
  if (!vehicle.marque || !vehicle.modele || !vehicle.annee) return { error: 'Véhicule incomplet (marque, modèle, année).' };
  if (!(km >= 0 && km < 1e6)) return { error: 'Kilométrage invalide.' };
  const region = getRegion(body.region);
  const compare = [...new Set([region.id, ...(body.compare || [])])].map(getRegion);
  return { vehicle, km, region, compare, sources: pickSources(body.sources), etat: body.etat || 'bon' };
}

/** Déroule l'estimation et publie chaque étape via send(event, data). */
export async function runEstimate({ vehicle, km, region, compare, sources, etat }, send, isClosed = () => false) {
  const demo = !searchProvider();
  try {
    send('start', { demo, vehicle, km, region: region.nom, regions: compare.map((r) => r.nom) });

    send('step', { id: 'fiche', status: 'en-cours', label: 'Fiche du véhicule (finition, équipements, prix neuf)' });
    let sheetP = (demo ? Promise.resolve(demoSheet(vehicle)) : vehicleSheet(vehicle))
      .then((s) => { send('sheet', s); send('step', { id: 'fiche', status: 'ok' }); return s; })
      .catch((e) => { send('step', { id: 'fiche', status: 'erreur', detail: e.message }); return null; });
    // Finition inconnue (carte grise, saisie libre) : on attend la fiche pour chercher les bonnes annonces.
    if (!vehicle.finition) {
      const s = await sheetP;
      if (s?.finition) { vehicle.finition = String(s.finition).toUpperCase(); vehicle.gtLine = !!s.gt_line; }
      if (!vehicle.version && s?.designation) vehicle.version = s.designation;
      sheetP = Promise.resolve(s);
    }

    const listingResults = await Promise.all(compare.map(async (r) => {
      const id = `annonces-${r.id}`;
      send('step', { id, status: 'en-cours', label: `Annonces comparables — ${r.nom}` });
      try {
        const out = demo ? demoListings(vehicle, km, r) : await marketListings(vehicle, km, r, sources);
        send('step', { id, status: 'ok', detail: `${out.annonces.length} annonces, ${out.searches} recherches` });
        send('listings', { region: r.id, nom: r.nom, count: out.annonces.length, note: out.note });
        return out;
      } catch (e) {
        send('step', { id, status: 'erreur', detail: e.message });
        return { annonces: [], cotes: [], sources: [] };
      }
    }));
    if (isClosed()) return;

    const all = listingResults.flatMap((r) => r.annonces);
    const cotes = listingResults.flatMap((r) => r.cotes || []);
    const sheet = await sheetP;
    const v2 = { ...vehicle, prixNeuf: vehicle.prixNeuf || sheet?.prix_neuf_catalogue || null };
    const regionsNames = Object.fromEntries(REGIONS.map((r) => [r.id, r.nom]));

    send('step', { id: 'calcul', status: 'en-cours', label: 'Calcul de l’estimation' });
    const est = estimate(v2, km, all, { regionId: region.id, etat, cotes, regionsNames });
    est.regionNom = region.nom;
    est.demo = demo;
    est.sources = dedupeSources(listingResults.flatMap((r) => r.sources || []));
    send('estimate', est);
    send('step', { id: 'calcul', status: 'ok', detail: `${est.comparables} annonces retenues` });

    send('step', { id: 'conseils', status: 'en-cours', label: 'Recommandations de l’IA' });
    try {
      const advice = demo ? demoAdvice(est) : await sellingAdvice(v2, km, sheet, est, region.nom);
      send('advice', advice);
      send('step', { id: 'conseils', status: 'ok' });
    } catch (e) {
      send('step', { id: 'conseils', status: 'erreur', detail: e.message });
    }
    send('done', {});
  } catch (e) {
    send('fatal', { error: e.message });
  }
}

function dedupeSources(list) {
  const m = new Map();
  for (const s of list) if (s?.url && !m.has(s.url)) m.set(s.url, s);
  return [...m.values()];
}

