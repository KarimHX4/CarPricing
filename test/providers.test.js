// Chaîne Tavily → Gemini testée avec un faux `fetch` (aucun appel réseau).
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { mapCarteGrise } from '../server/cartegrise.js';
import { marketListings, vehicleSheet } from '../server/research.js';
import { getRegion } from '../server/regions.js';
import { pickSources } from '../server/sources.js';
import { searchProvider } from '../server/search.js';
import { llmProvider } from '../server/llm.js';

process.env.CACHE_DISABLED = '1';
const realFetch = globalThis.fetch;
let calls;

beforeEach(() => {
  calls = [];
  process.env.GEMINI_API_KEY = 'test-gemini';
  process.env.TAVILY_API_KEY = 'test-tavily';
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.SEARCH_PROVIDER;
  delete process.env.LLM_PROVIDER;
});
afterEach(() => { globalThis.fetch = realFetch; });

function fakeFetch(geminiJson) {
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url: String(url), body, headers: init.headers });
    if (String(url).startsWith('https://api.tavily.com')) {
      return Response.json({ results: [
        { url: 'https://www.lacentrale.fr/listing?makesModelsCommercialNames=PEUGEOT%3A308', title: 'Peugeot 308 occasion Lille', content: '308 Allure 2019 85 000 km 12 490 €', raw_content: '...' },
        { url: 'https://www.paruvendu.fr/a/voiture-occasion/peugeot/308/', title: 'Peugeot 308 ParuVendu', content: '308 1.2 PureTech 130 2020 60 000 km 13 900 €' },
      ] });
    }
    if (String(url).includes('generativelanguage.googleapis.com')) {
      return Response.json({ candidates: [{ content: { parts: [{ text: '```json\n' + JSON.stringify(geminiJson) + '\n```' }] } }] });
    }
    throw new Error(`URL inattendue ${url}`);
  };
}

const v = { marque: 'PEUGEOT', modele: '308', version: '308 1.2 PURETECH 130 S&S EAT8 ALLURE', finition: 'ALLURE', annee: 2019, energie: 'Essence', puissanceDin: 130 };

test('détection des fournisseurs gratuits', () => {
  assert.equal(llmProvider(), 'gemini');
  assert.equal(searchProvider(), 'tavily');
  delete process.env.TAVILY_API_KEY;
  assert.equal(searchProvider(), 'tavily', 'sans clé Tavily : recherche sans compte');
  delete process.env.GEMINI_API_KEY;
  assert.equal(searchProvider(), null);
});

test('recherche sans compte : en-tête keyless, budget réduit', async () => {
  delete process.env.TAVILY_API_KEY;
  fakeFetch({ annonces: [], cotes: [], note: '' });
  await marketListings(v, 87000, getRegion('hdf'), pickSources());
  const tav = calls.filter((c) => c.url.startsWith('https://api.tavily.com'));
  assert.equal(tav.length, 3);
  assert.equal(tav[0].headers['X-Tavily-Access-Mode'], 'keyless');
  assert.equal(tav[0].headers.authorization, undefined);
});

test('annonces : Tavily puis extraction Gemini, liens inventés rejetés', async () => {
  fakeFetch({
    annonces: [
      { source: 'La Centrale', url: 'https://www.lacentrale.fr/listing?makesModelsCommercialNames=PEUGEOT%3A308', prix: 12490, km: 85000, annee: 2019, finition: 'ALLURE', vendeur: 'pro', departement: '59' },
      { source: 'ParuVendu', url: 'https://www.paruvendu.fr/a/voiture-occasion/peugeot/308/', prix: 13900, km: 60000, annee: 2020, vendeur: 'particulier', ville: 'Lens', departement: '62300' },
      { source: 'Inventé', url: 'https://site-invente.fr/annonce/1', prix: 9000, km: 90000, annee: 2019 },
    ],
    cotes: [], note: 'ok',
  });
  const out = await marketListings(v, 87000, getRegion('hdf'), pickSources(['lacentrale', 'leboncoin', 'paruvendu']));
  assert.equal(out.annonces.length, 2, 'l’annonce d’un site absent des résultats doit être rejetée');
  assert.equal(out.annonces[1].departement, '62');
  assert.equal(out.annonces[1].region, 'hdf');
  const tav = calls.filter((c) => c.url.startsWith('https://api.tavily.com'));
  assert.ok(tav.length >= 2);
  assert.deepEqual(tav[0].body.include_domains, ['lacentrale.fr', 'leboncoin.fr', 'paruvendu.fr']);
  assert.match(tav[0].body.query, /PEUGEOT 308 1\.2 PURETECH 130 occasion Hauts-de-France/);
  assert.equal(tav[0].headers.authorization, 'Bearer test-tavily');
  const gem = calls.find((c) => c.url.includes('gemini'));
  assert.match(gem.body.contents[0].parts[0].text, /PAGES TROUVÉES/);
  assert.equal(gem.body.tools, undefined, 'pas de Google Search payant dans ce mode');
});

test('fiche : la recherche inclut le CNIT quand il est connu', async () => {
  fakeFetch({ designation: 'Peugeot 308 II', finition: 'Allure', gt_line: false, equipements_serie: ['Clim auto'] });
  const s = await vehicleSheet({ ...v, cnit: 'M10PGTVP000X000' });
  assert.equal(s.gt_line, false);
  assert.ok(calls.some((c) => c.body.query === '"M10PGTVP000X000"'));
});

test('carte grise : champs techniques convertis, rien sur le titulaire', () => {
  const r = mapCarteGrise({
    A_immatriculation: 'ab-123-cd', B_date_premiere_immatriculation: '15/06/2019', D1_marque: 'Peugeot',
    D2_type_variante_version: '4CHNCF/1', D21_cnit: 'M10PGTVP000X000', D3_denomination_commerciale: '308',
    P2_puissance_kw: 96, P3_energie_code: 'ES', P6_puissance_fiscale: 7, S1_places: 5, V7_co2: 112,
  });
  assert.equal(r.plaque, 'AB-123-CD');
  assert.equal(r.dateMiseEnCirculation, '2019-06-15');
  assert.equal(r.puissanceDin, 131);
  assert.equal(r.energie, 'Essence');
  assert.equal(r.tvv, '4CHNCF/1');
  assert.ok(!('titulaire' in r) && !('adresse' in r));
});
