// Régions métropolitaines, départements et ville de référence (pour localiser la recherche web).

export const REGIONS = [
  { id: 'france', nom: 'France entière', ville: 'Paris', departements: [] },
  { id: 'ara', nom: 'Auvergne-Rhône-Alpes', ville: 'Lyon', departements: ['01', '03', '07', '15', '26', '38', '42', '43', '63', '69', '73', '74'] },
  { id: 'bfc', nom: 'Bourgogne-Franche-Comté', ville: 'Dijon', departements: ['21', '25', '39', '58', '70', '71', '89', '90'] },
  { id: 'bre', nom: 'Bretagne', ville: 'Rennes', departements: ['22', '29', '35', '56'] },
  { id: 'cvl', nom: 'Centre-Val de Loire', ville: 'Orléans', departements: ['18', '28', '36', '37', '41', '45'] },
  { id: 'cor', nom: 'Corse', ville: 'Ajaccio', departements: ['2A', '2B'] },
  { id: 'ges', nom: 'Grand Est', ville: 'Strasbourg', departements: ['08', '10', '51', '52', '54', '55', '57', '67', '68', '88'] },
  { id: 'hdf', nom: 'Hauts-de-France', ville: 'Lille', departements: ['02', '59', '60', '62', '80'] },
  { id: 'idf', nom: 'Île-de-France', ville: 'Paris', departements: ['75', '77', '78', '91', '92', '93', '94', '95'] },
  { id: 'nor', nom: 'Normandie', ville: 'Rouen', departements: ['14', '27', '50', '61', '76'] },
  { id: 'naq', nom: 'Nouvelle-Aquitaine', ville: 'Bordeaux', departements: ['16', '17', '19', '23', '24', '33', '40', '47', '64', '79', '86', '87'] },
  { id: 'occ', nom: 'Occitanie', ville: 'Toulouse', departements: ['09', '11', '12', '30', '31', '32', '34', '46', '48', '65', '66', '81', '82'] },
  { id: 'pdl', nom: 'Pays de la Loire', ville: 'Nantes', departements: ['44', '49', '53', '72', '85'] },
  { id: 'pac', nom: "Provence-Alpes-Côte d'Azur", ville: 'Marseille', departements: ['04', '05', '06', '13', '83', '84'] },
];

const BY_ID = new Map(REGIONS.map((r) => [r.id, r]));
const DEP_TO_REGION = new Map();
for (const r of REGIONS) for (const d of r.departements) DEP_TO_REGION.set(d, r.id);

export function getRegion(id) {
  return BY_ID.get(id) || BY_ID.get('france');
}

/** Normalise un code département ("2", "02", "59000" code postal, "2a") → "02" / "2A". */
export function normalizeDepartement(value) {
  if (value == null) return null;
  let s = String(value).trim().toUpperCase();
  if (!s) return null;
  if (/^\d{5}$/.test(s)) {
    if (s.startsWith('20')) return Number(s) < 20200 ? '2A' : '2B';
    s = s.slice(0, 2);
  }
  if (/^2[AB]$/.test(s)) return s;
  if (/^\d{1,3}$/.test(s)) {
    const n = Number(s);
    if (n >= 971) return String(n); // DOM
    return String(n).padStart(2, '0');
  }
  return null;
}

/** Région (id) d'un département, ou null. */
export function regionOfDepartement(dep) {
  const d = normalizeDepartement(dep);
  return d ? DEP_TO_REGION.get(d) || null : null;
}
