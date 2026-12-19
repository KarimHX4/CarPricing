// Sites d'annonces et de cotes interrogés (via la recherche web de Claude, pas de scraping direct).
export const SOURCES = [
  { id: 'lacentrale', nom: 'La Centrale', domaine: 'lacentrale.fr', type: 'annonces+cote' },
  { id: 'leboncoin', nom: 'Leboncoin', domaine: 'leboncoin.fr', type: 'annonces' },
  { id: 'autoscout24', nom: 'AutoScout24', domaine: 'autoscout24.fr', type: 'annonces' },
  { id: 'largus', nom: "L'argus", domaine: 'largus.fr', type: 'annonces+cote' },
  { id: 'paruvendu', nom: 'ParuVendu', domaine: 'paruvendu.fr', type: 'annonces' },
  { id: 'spoticar', nom: 'Spoticar (Stellantis)', domaine: 'spoticar.fr', type: 'annonces' },
  { id: 'aramisauto', nom: 'Aramisauto', domaine: 'aramisauto.com', type: 'annonces' },
  { id: 'autohero', nom: 'Autohero', domaine: 'autohero.com', type: 'annonces' },
  { id: 'capcar', nom: 'Capcar', domaine: 'capcar.fr', type: 'annonces' },
  { id: 'autosphere', nom: 'Autosphere', domaine: 'autosphere.fr', type: 'annonces' },
  { id: 'ouestfranceauto', nom: 'Ouest-France Auto', domaine: 'ouestfrance-auto.com', type: 'annonces' },
  { id: 'reezocar', nom: 'Reezocar', domaine: 'reezocar.com', type: 'annonces' },
  { id: 'autoplus', nom: 'Auto Plus (cote)', domaine: 'autoplus.fr', type: 'cote' },
  { id: 'caradisiac', nom: 'Caradisiac (cote)', domaine: 'caradisiac.com', type: 'cote' },
];

export function pickSources(ids) {
  const set = new Set(Array.isArray(ids) && ids.length ? ids : SOURCES.map((s) => s.id));
  return SOURCES.filter((s) => set.has(s.id));
}
