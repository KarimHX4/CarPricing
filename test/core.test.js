import { test } from 'node:test';
import assert from 'node:assert/strict';

import { normalizePlate, parseVersion, parseRegCheckXml, mapRegCheck, demoVehicle } from '../server/plate.js';
import { estimate, theoreticalValue, fitShrunk } from '../server/pricing.js';
import { extractJson } from '../server/claude.js';
import { normalizeDepartement, regionOfDepartement } from '../server/regions.js';
import { cleanListing } from '../server/research.js';
import { getRegion } from '../server/regions.js';

test('plaques', () => {
  assert.equal(normalizePlate('ab123cd'), 'AB-123-CD');
  assert.equal(normalizePlate(' AB-123-cd '), 'AB-123-CD');
  assert.equal(normalizePlate('1234 AB 59'), '1234AB59');
  assert.equal(normalizePlate('nimportequoi'), null);
});

test('finition lue dans le libellé de version', () => {
  assert.deepEqual(parseVersion('308 1.2 PURETECH 130 S&S EAT8 ALLURE'), { finition: 'ALLURE', gtLine: false, boite: 'Automatique' });
  const gt = parseVersion('308 1.5 BLUEHDI 130 S&S GT LINE');
  assert.equal(gt.finition, 'GT LINE');
  assert.equal(gt.gtLine, true);
  assert.equal(parseVersion('308 2.0 BLUEHDI 180 EAT8 GT').finition, 'GT');
  assert.equal(parseVersion('308 2.0 BLUEHDI 180 EAT8 GT').gtLine, false);
  assert.equal(parseVersion('CLIO V 1.0 TCE 90 INTENS').finition, 'INTENS');
});

test('réponse RegCheck', () => {
  const json = JSON.stringify({
    Description: 'PEUGEOT 308', RegistrationYear: '2019',
    ExtendedData: { marque: 'PEUGEOT', modele: '308', libVersion: '1.2 PURETECH 130 S&S BVM6 ALLURE', datePremiereMiseCirculation: '15/06/2019', puissanceDyn: '130', puissance: '7', carburantVersion: 'ESSENCE', valeurANeufSRA: '27100', CNIT: 'M10PGTVP000X000' },
  }).replace(/"/g, '&quot;');
  const xml = `<?xml version="1.0"?><Vehicle><vehicleJson>${json}</vehicleJson></Vehicle>`;
  const v = mapRegCheck(parseRegCheckXml(xml), 'AB-123-CD');
  assert.equal(v.marque, 'PEUGEOT');
  assert.equal(v.finition, 'ALLURE');
  assert.equal(v.gtLine, false);
  assert.equal(v.dateMiseEnCirculation, '2019-06-15');
  assert.equal(v.prixNeuf, 27100);
  assert.equal(v.boite, 'Manuelle');
});

test('extraction JSON', () => {
  assert.deepEqual(extractJson('blabla\n```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(extractJson('Voici {pas du json} puis {"annonces":[{"prix":1}],"note":"x"} fin'), { annonces: [{ prix: 1 }], note: 'x' });
  assert.equal(extractJson('rien'), null);
});

test('départements → régions', () => {
  assert.equal(normalizeDepartement('59000'), '59');
  assert.equal(normalizeDepartement('2'), '02');
  assert.equal(normalizeDepartement('20090'), '2A');
  assert.equal(regionOfDepartement('62'), 'hdf');
  assert.equal(regionOfDepartement('75'), 'idf');
});

test('nettoyage d’annonce', () => {
  const r = getRegion('hdf');
  assert.equal(cleanListing({ prix: 12000, km: 80000, annee: 2019, url: 'https://x.fr/a', departement: '59' }, r).region, 'hdf');
  assert.equal(cleanListing({ prix: 12000, km: 80000, annee: 2019, url: 'pas-une-url' }, r), null);
  assert.equal(cleanListing({ prix: 'NC', km: 80000, annee: 2019, url: 'https://x.fr/b' }, r), null);
});

test('moindres carrés : retrouve des coefficients connus', () => {
  const X = [], y = [];
  for (let i = 0; i < 40; i++) {
    const age = (i % 7) + 1, km = (i * 7919) % 15;
    X.push([1, age, km]);
    y.push(10 - 0.1 * age - 0.04 * km);
  }
  const b = fitShrunk(X, y, [0, -0.2, 0], 0.001);
  assert.ok(Math.abs(b[1] + 0.1) < 1e-3 && Math.abs(b[2] + 0.04) < 1e-3);
});

// Marché synthétique : prix connu, on vérifie que l'estimation retombe dessus.
function market(n, { neuf = 29000, bias = {} } = {}) {
  const now = new Date('2026-12-19');
  const out = [];
  let s = 42;
  const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  for (let i = 0; i < n; i++) {
    const annee = 2017 + (i % 5);
    const age = (now - new Date(Date.UTC(annee, 6, 1))) / (365.25 * 864e5);
    const km = 20000 + Math.round(r() * 120000);
    const pro = i % 2 === 0;
    const region = i % 3 === 0 ? 'hdf' : i % 3 === 1 ? 'idf' : 'ara';
    const logp = Math.log(neuf * 0.8) - 0.12 * age - 0.035 * (km / 10000) + (pro ? 0.08 : 0) + (bias[region] || 0) + (r() - 0.5) * 0.06;
    out.push({ url: `https://x.fr/${i}`, prix: Math.round(Math.exp(logp)), km, annee, vendeur: pro ? 'pro' : 'particulier', region, finition: 'ALLURE' });
  }
  return { out, now };
}

test('estimation : retrouve le prix d’un marché synthétique', () => {
  const { out, now } = market(30);
  const v = { ...demoVehicle(), dateMiseEnCirculation: '2019-06-15', finition: 'ALLURE' };
  const est = estimate(v, 90000, out, { regionId: 'france' }, undefined, now);
  const age = (now - new Date('2019-06-15')) / (365.25 * 864e5);
  const truth = 29000 * 0.8 * Math.exp(-0.12 * age - 0.035 * 9);
  const err = Math.abs(est.resume.prixAnnonceMarche - truth) / truth;
  assert.ok(err < 0.04, `écart ${(err * 100).toFixed(1)} % (estimé ${est.resume.prixAnnonceMarche}, vrai ${Math.round(truth)})`);
  assert.ok(est.resume.prixVenteRealiste < est.resume.prixAnnonceMarche);
  assert.ok(est.resume.repriseEstimee < est.resume.prixVenteRealiste);
  assert.equal(est.confiance, 'haute');
});

test('estimation : effet région et aberrations', () => {
  const { out, now } = market(45, { bias: { idf: 0.08, hdf: -0.06 } });
  out.push({ url: 'https://x.fr/arnaque', prix: 3000, km: 60000, annee: 2020, vendeur: 'particulier', region: 'hdf' });
  const v = { ...demoVehicle(), dateMiseEnCirculation: '2019-06-15' };
  const est = estimate(v, 90000, out, { regionId: 'hdf' }, undefined, now);
  const idf = est.regions.find((r) => r.id === 'idf');
  const hdf = est.regions.find((r) => r.id === 'hdf');
  assert.ok(idf.ecartPct > hdf.ecartPct, 'IDF doit sortir plus chère que HDF');
  assert.ok(est.points.find((p) => p.url === 'https://x.fr/arnaque').ecartee, "l'annonce à 3 000 € doit être écartée");
});

test('estimation sans annonces : repli sur la cote théorique', () => {
  const v = { ...demoVehicle(), dateMiseEnCirculation: '2019-06-15' };
  const est = estimate(v, 90000, [], {}, undefined, new Date('2026-12-19'));
  assert.equal(est.resume.methode, 'theorique');
  assert.ok(est.resume.prixVenteRealiste > 5000 && est.resume.prixVenteRealiste < 20000);
  assert.equal(est.confiance, 'faible');
  assert.ok(theoreticalValue(29000, 1, 13000) > theoreticalValue(29000, 5, 65000));
});
