import 'dotenv/config';
import express from 'express';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { REGIONS, getRegion } from './regions.js';
import { SOURCES, pickSources } from './sources.js';
import { lookupPlate, parseVersion } from './plate.js';
import { llmProvider, geminiModel } from './llm.js';
import { searchProvider } from './search.js';
import { readCarteGrise } from './cartegrise.js';
import { loadSettings, publicSettings, saveSettings } from './settings.js';
import { geminiGenerate } from './llm.js';
import { tavilySearch } from './search.js';

loadSettings();
import { vehicleSheet, marketListings, sellingAdvice } from './research.js';
import { estimate } from './pricing.js';
import { demoSheet, demoListings, demoAdvice } from './demo.js';

const app = express();
app.use(express.json({ limit: '15mb' }));
app.use(express.static(join(dirname(fileURLToPath(import.meta.url)), '..', 'public')));

app.get('/api/config', (_req, res) => {
  const llm = llmProvider();
  res.json({
    ia: llm,
    recherche: searchProvider(),
    modele: llm === 'gemini' ? geminiModel() : llm === 'anthropic' ? (process.env.CLAUDE_MODEL || 'claude-sonnet-5-5') : null,
    plaque: !!process.env.REGCHECK_USERNAME,
    regions: REGIONS.map(({ id, nom }) => ({ id, nom })),
    sources: SOURCES,
  });
});

// ---- Réglages (clés API), réservés à l'ordinateur qui fait tourner le serveur ----
const isLocal = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
function localOnly(req, res, next) {
  if (isLocal(req) || process.env.ALLOW_REMOTE_SETTINGS === '1') return next();
  res.status(403).json({ error: 'Les réglages ne sont modifiables que depuis l’ordinateur qui fait tourner CarPricing.' });
}

app.get('/api/settings', localOnly, (_req, res) => res.json(publicSettings()));

app.post('/api/settings', localOnly, (req, res) => {
  try {
    const { warnings } = saveSettings(req.body || {});
    res.json({ ok: true, warnings, settings: publicSettings() });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post('/api/settings/test', localOnly, async (req, res) => {
  const service = req.body?.service;
  const t0 = Date.now();
  try {
    let detail = '';
    if (service === 'gemini') {
      if (!process.env.GEMINI_API_KEY) throw new Error('Aucune clé Gemini enregistrée.');
      const r = await geminiGenerate({ prompt: 'Réponds uniquement par le mot OK.' });
      detail = `réponse « ${r.text.trim().slice(0, 20)} » du modèle ${geminiModel()}`;
    } else if (service === 'tavily') {
      if (!process.env.TAVILY_API_KEY) throw new Error('Aucune clé Tavily enregistrée.');
      const r = await tavilySearch('Peugeot 308 occasion', { maxResults: 1, rawChars: 0 });
      detail = `${r.length} résultat (1 crédit utilisé)`;
    } else if (service === 'anthropic') {
      if (!process.env.ANTHROPIC_API_KEY) throw new Error('Aucune clé Anthropic enregistrée.');
      const { default: Anthropic } = await import('@anthropic-ai/sdk');
      await new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY }).messages.create({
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
    res.json({ ok: true, detail, ms: Date.now() - t0 });
  } catch (e) {
    res.json({ ok: false, error: e.message });
  }
});

app.post('/api/vehicle', async (req, res) => {
  try {
    if (!process.env.REGCHECK_USERNAME && searchProvider()) {
      throw new Error('Aucun lecteur de plaque configuré (RegCheck est payant). Prends en photo la carte grise ou saisis le véhicule à la main.');
    }
    const v = await lookupPlate(req.body?.plaque, { username: process.env.REGCHECK_USERNAME });
    const { brut, ...publicVehicle } = v;
    res.json(publicVehicle);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post('/api/carte-grise', async (req, res) => {
  try {
    if (!llmProvider()) throw new Error('La lecture de carte grise nécessite GEMINI_API_KEY (gratuit) ou ANTHROPIC_API_KEY.');
    res.json(await readCarteGrise(req.body?.image));
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

function sanitizeVehicle(v = {}) {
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

app.post('/api/estimate', async (req, res) => {
  const vehicle = sanitizeVehicle(req.body?.vehicle);
  const km = Math.round(Number(req.body?.km));
  if (!vehicle.marque || !vehicle.modele || !vehicle.annee) return res.status(400).json({ error: 'Véhicule incomplet (marque, modèle, année).' });
  if (!(km >= 0 && km < 1e6)) return res.status(400).json({ error: 'Kilométrage invalide.' });

  const region = getRegion(req.body?.region);
  const compare = [...new Set([region.id, ...(req.body?.compare || [])])].map(getRegion);
  const sources = pickSources(req.body?.sources);
  const etat = req.body?.etat || 'bon';
  const demo = !searchProvider();

  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache', connection: 'keep-alive' });
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const keepAlive = setInterval(() => res.write(': ping\n\n'), 15000);
  let closed = false;
  res.on('close', () => { closed = true; clearInterval(keepAlive); });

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
    if (closed) return;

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
  } finally {
    clearInterval(keepAlive);
    res.end();
  }
});

function dedupeSources(list) {
  const m = new Map();
  for (const s of list) if (s?.url && !m.has(s.url)) m.set(s.url, s);
  return [...m.values()];
}

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1'; // HOST=0.0.0.0 pour l'ouvrir au réseau local (les réglages restent bloqués)
if (process.env.NODE_ENV !== 'test') {
  app.listen(PORT, HOST, () => {
    console.log(`CarPricing → http://localhost:${PORT}`);
    console.log(`IA : ${llmProvider() || 'aucune'} · recherche web : ${searchProvider() || 'aucune (mode démo, annonces simulées)'}`);
    if (!process.env.REGCHECK_USERNAME) console.log('Plaque : pas de RegCheck → photo de carte grise ou saisie manuelle.');
  });
}

export default app;
