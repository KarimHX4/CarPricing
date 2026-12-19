// Lecture gratuite de la carte grise (certificat d'immatriculation) par photo, avec l'IA configurée.
import { generate } from './llm.js';
import { normalizePlate, parseVersion } from './plate.js';

const PROMPT = `Cette image est un certificat d'immatriculation français (carte grise).
Lis UNIQUEMENT les champs techniques ci-dessous. N'écris JAMAIS le nom, le prénom ni l'adresse du titulaire (champs C.1, C.3, C.4), même s'ils sont lisibles.
Si un champ est illisible ou absent, mets null. Ne devine pas.

Réponds par un seul bloc \`\`\`json :
{
  "A_immatriculation": "string|null",
  "B_date_premiere_immatriculation": "JJ/MM/AAAA|null",
  "D1_marque": "string|null",
  "D2_type_variante_version": "string|null",
  "D21_cnit": "string|null",
  "D3_denomination_commerciale": "string|null",
  "E_vin": "string|null",
  "J1_genre": "string|null",
  "J3_carrosserie": "string|null",
  "P1_cylindree_cm3": number|null,
  "P2_puissance_kw": number|null,
  "P3_energie_code": "string|null",
  "P6_puissance_fiscale": number|null,
  "S1_places": number|null,
  "V7_co2": number|null,
  "lisible": true|false,
  "remarque": "string"
}`;

const ENERGIE = {
  ES: 'Essence', GO: 'Diesel', EL: 'Électrique', GP: 'GPL', GN: 'GNV', FE: 'Superéthanol E85',
  EE: 'Hybride rechargeable essence', GL: 'Hybride rechargeable diesel',
  EH: 'Hybride essence', GH: 'Hybride diesel', EG: 'Essence + GPL', EN: 'Essence + GNV',
};

function isoDate(s) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(s || '').trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

export function mapCarteGrise(d) {
  const code = String(d.P3_energie_code || '').toUpperCase().trim();
  const date = isoDate(d.B_date_premiere_immatriculation);
  const version = [d.D3_denomination_commerciale].filter(Boolean).join(' ') || null;
  const parsed = parseVersion(version || '');
  return {
    plaque: normalizePlate(d.A_immatriculation) || null,
    source: 'Carte grise (photo lue par l’IA)',
    demo: false,
    marque: d.D1_marque ? String(d.D1_marque).toUpperCase() : null,
    modele: null, // déduit par l'utilisateur / la fiche (D.3 contient souvent modèle + finition)
    version,
    tvv: d.D2_type_variante_version || null,
    cnit: d.D21_cnit || null,
    vin: d.E_vin || null,
    finition: parsed.finition,
    gtLine: parsed.gtLine,
    energie: ENERGIE[code] || code || null,
    boite: parsed.boite,
    puissanceDin: d.P2_puissance_kw ? Math.round(Number(d.P2_puissance_kw) * 1.36) : null,
    puissanceFiscale: d.P6_puissance_fiscale ?? null,
    cylindree: d.P1_cylindree_cm3 ?? null,
    carrosserie: d.J3_carrosserie || null,
    places: d.S1_places ?? null,
    co2: d.V7_co2 ?? null,
    dateMiseEnCirculation: date,
    annee: date ? Number(date.slice(0, 4)) : null,
    prixNeuf: null,
    lisible: d.lisible !== false,
    remarque: d.remarque || '',
  };
}

/** dataUrl : "data:image/jpeg;base64,...." */
export async function readCarteGrise(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp|heic|heif));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || '');
  if (!m) throw new Error('Image invalide (JPEG, PNG ou WebP attendu).');
  const r = await generate({ prompt: PROMPT, images: [{ mimeType: m[1], data: m[2] }] });
  if (!r.data) throw new Error('La carte grise n’a pas pu être lue. Reprends la photo bien à plat, nette et sans reflet.');
  const v = mapCarteGrise(r.data);
  // Le modèle : D.3 commence en général par le nom du modèle (« 308 », « CLIO »).
  if (v.version) v.modele = v.version.split(/\s+/)[0];
  return v;
}
