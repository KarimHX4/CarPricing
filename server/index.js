import 'dotenv/config';
import express from 'express';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadSettings, publicSettings, saveSettings } from './settings.js';
import { getConfig, testService, lookupVehicle, readCg, prepareEstimate, runEstimate } from './core.js';
import { llmProvider } from './llm.js';
import { searchProvider } from './search.js';

loadSettings();

const app = express();
app.use(express.json({ limit: '15mb' }));
app.use(express.static(join(dirname(fileURLToPath(import.meta.url)), '..', 'public')));

app.get('/api/config', (_req, res) => res.json(getConfig({ hebergement: 'local' })));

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

app.post('/api/settings/test', localOnly, async (req, res) => res.json(await testService(req.body?.service)));

app.post('/api/vehicle', async (req, res) => {
  try {
    res.json(await lookupVehicle(req.body?.plaque));
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post('/api/carte-grise', async (req, res) => {
  try {
    res.json(await readCg(req.body?.image));
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post('/api/estimate', async (req, res) => {
  const params = prepareEstimate(req.body);
  if (params.error) return res.status(400).json({ error: params.error });

  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache', connection: 'keep-alive' });
  const keepAlive = setInterval(() => res.write(': ping\n\n'), 15000);
  let closed = false;
  res.on('close', () => { closed = true; clearInterval(keepAlive); });
  await runEstimate(params, (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`), () => closed);
  clearInterval(keepAlive);
  res.end();
});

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
