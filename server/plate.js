// Identification du véhicule à partir de la plaque (SIV).
// Fournisseur par défaut : RegCheck (regcheck.org.uk, opération CheckFrance).
// Sans identifiant RegCheck, un véhicule de démonstration est renvoyé (marqué demo: true).

import { cached } from './cache.js';

const SIV = /^[A-Z]{2}-?\d{3}-?[A-Z]{2}$/;
const FNI = /^\d{1,4}\s?[A-Z]{1,3}\s?(\d{2}|2A|2B|97\d)$/;

export function normalizePlate(input) {
  const raw = String(input || '').toUpperCase().replace(/[\s.]/g, '').replace(/–/g, '-');
  const compact = raw.replace(/-/g, '');
  if (/^[A-Z]{2}\d{3}[A-Z]{2}$/.test(compact)) {
    return `${compact.slice(0, 2)}-${compact.slice(2, 5)}-${compact.slice(5)}`;
  }
  if (FNI.test(raw)) return raw;
  return null;
}

export function isValidPlate(input) {
  const p = normalizePlate(input);
  return !!p && (SIV.test(p) || FNI.test(p));
}

// ---- Finitions connues (repérées dans le libellé de version) ----------------
// L'ordre compte : les libellés les plus longs d'abord ("GT LINE" avant "GT").
const TRIMS = [
  'GT LINE PACK', 'GT LINE', 'GT PACK', 'GTI', 'GT', 'ALLURE PACK', 'ALLURE BUSINESS', 'ALLURE',
  'ACTIVE PACK', 'ACTIVE BUSINESS', 'ACTIVE', 'ACCESS', 'LIKE', 'STYLE', 'FELINE', 'ROADTRIP',
  'FIRST EDITION', 'PREMIERE', 'SIGNATURE', 'PREMIUM', 'BUSINESS',
  'INITIALE PARIS', 'RS LINE', 'R.S. LINE', 'ESPRIT ALPINE', 'TECHNO', 'EVOLUTION', 'ICONIC', 'INTENS', 'ZEN', 'LIFE', 'LIMITED', 'EQUILIBRE',
  'SHINE PACK', 'SHINE', 'FEEL PACK', 'FEEL', 'LIVE', 'C-SERIES', 'MAX', 'PLUS', 'YOU',
  'R-LINE', 'HIGHLINE', 'COMFORTLINE', 'TRENDLINE', 'CARAT', 'UNITED', 'MOVE',
  'ST-LINE X', 'ST-LINE', 'TITANIUM', 'TREND', 'VIGNALE', 'ACTIVE X',
  'M SPORT', 'AMG LINE', 'S LINE', 'LUXURY', 'EXECUTIVE', 'SPORT', 'DESIGN', 'ELEGANCE', 'EXCLUSIVE',
  'DYNAMIC', 'EDITION', 'XLINE', 'X-LINE', 'N LINE', 'GS LINE', 'ULTIMATE', 'ELITE', 'INTENSE',
];

export function parseVersion(libVersion = '') {
  const v = ` ${String(libVersion).toUpperCase().replace(/\s+/g, ' ')} `;
  let finition = null;
  for (const t of TRIMS) {
    const re = new RegExp(`[\\s(/-]${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[\\s)/-])`);
    if (re.test(v)) { finition = t; break; }
  }
  const gtLine = /\sGT[\s-]?LINE\s/.test(v);
  const boite = /\s(EAT\d|EAT|BVA\d*|AUTO|EDC\d*|DSG\d*|CVT|AT\d|BVA|AUTOMATIQUE)\s/.test(v)
    ? 'Automatique'
    : /\s(BVM\d*|MAN\d*|BV\d)\s/.test(v) ? 'Manuelle' : null;
  return { finition, gtLine, boite };
}

// ---- RegCheck -----------------------------------------------------------------

function decodeXml(s) {
  return s
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&');
}

export function parseRegCheckXml(xml) {
  const m = /<vehicleJson>([\s\S]*?)<\/vehicleJson>/i.exec(xml);
  if (!m) {
    const err = /<faultstring>([\s\S]*?)<\/faultstring>/i.exec(xml) || /<string[^>]*>([\s\S]*?)<\/string>/i.exec(xml);
    throw new Error(err ? decodeXml(err[1]).trim() : 'Réponse RegCheck illisible');
  }
  const json = decodeXml(m[1]).trim();
  if (!json) throw new Error('Plaque inconnue de RegCheck');
  return JSON.parse(json);
}

function num(v) {
  if (v == null || v === '') return null;
  const n = Number(String(v).replace(/[^\d.,-]/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

function toIsoDate(v) {
  if (!v) return null;
  const s = String(v).trim();
  let m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(s);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return null;
}

/** Transforme la réponse RegCheck en objet véhicule normalisé. */
export function mapRegCheck(j, plate) {
  const x = j.ExtendedData || {};
  const libVersion = x.libVersion || x.version || j.Description || '';
  const parsed = parseVersion(libVersion);
  const dateMec = toIsoDate(x.datePremiereMiseCirculation || j.RegistrationDate);
  return {
    plaque: plate,
    source: 'RegCheck (données SIV)',
    demo: false,
    marque: x.marque || j.MakeDescription?.CurrentTextValue || j.CarMake?.CurrentTextValue || null,
    modele: x.modele || x.libelleModele || j.ModelDescription?.CurrentTextValue || j.CarModel?.CurrentTextValue || null,
    libelleModele: x.libelleModele || null,
    version: libVersion || null,
    finition: parsed.finition,
    gtLine: parsed.gtLine,
    energie: x.carburantVersion || j.FuelType?.CurrentTextValue || null,
    boite: x.boiteDeVitesse || parsed.boite,
    puissanceDin: num(x.puissanceDyn),
    puissanceFiscale: num(x.puissance),
    cylindree: num(x.EngineCC || j.EngineSize?.CurrentTextValue),
    carrosserie: x.carrosserieVersion || j.BodyStyle?.CurrentTextValue || null,
    portes: null,
    places: num(x.nbPlace),
    co2: num(x.Co2),
    cnit: x.CNIT || null,
    dateMiseEnCirculation: dateMec,
    annee: dateMec ? Number(dateMec.slice(0, 4)) : num(j.RegistrationYear),
    prixNeuf: num(x.valeurANeufSRA),
    segment: x.segmentVeh || null,
    image: j.ImageUrl || null,
    brut: j,
  };
}

async function lookupRegCheck(plate, username) {
  const url = `https://www.regcheck.org.uk/api/reg.asmx/CheckFrance?RegistrationNumber=${encodeURIComponent(plate.replace(/-/g, ''))}&username=${encodeURIComponent(username)}`;
  const res = await fetch(url, { headers: { accept: 'text/xml' } });
  const text = await res.text();
  if (!res.ok) throw new Error(`RegCheck HTTP ${res.status} : ${text.slice(0, 200)}`);
  return mapRegCheck(parseRegCheckXml(text), plate);
}

export function demoVehicle(plate) {
  return {
    plaque: plate || 'AB-123-CD',
    source: 'Démonstration (aucune clé RegCheck configurée)',
    demo: true,
    marque: 'PEUGEOT',
    modele: '308',
    libelleModele: '308 II (T9) phase 2',
    version: '308 1.2 PURETECH 130 S&S EAT8 ALLURE',
    finition: 'ALLURE',
    gtLine: false,
    energie: 'Essence',
    boite: 'Automatique',
    puissanceDin: 130,
    puissanceFiscale: 7,
    cylindree: 1199,
    carrosserie: 'Berline 5 portes',
    portes: 5,
    places: 5,
    co2: 112,
    cnit: null,
    dateMiseEnCirculation: '2019-06-15',
    annee: 2019,
    prixNeuf: 29350,
    segment: 'M1',
    image: null,
  };
}

export async function lookupPlate(input, { username } = {}) {
  const plate = normalizePlate(input);
  if (!plate) throw new Error('Plaque invalide (format attendu : AB-123-CD)');
  if (!username) return demoVehicle(plate);
  return cached(['plate', plate], 24 * 30, () => lookupRegCheck(plate, username));
}
