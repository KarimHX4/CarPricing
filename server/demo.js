// Données SIMULÉES pour tester l'interface sans clé API. Jamais présentées comme réelles.
import { REGIONS } from './regions.js';

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

export function demoSheet(v) {
  return {
    designation: `${v.marque} ${v.modele} ${v.version}`,
    generation: v.libelleModele || '',
    finition: v.finition,
    gt_line: !!v.gtLine,
    gt_line_explication: 'Démo : déduit du libellé de version (pas de mention « GT LINE »).',
    motorisation: { moteur: '1.2 PureTech 130 S&S (démo)', cylindree_cm3: v.cylindree, puissance_ch: v.puissanceDin, couple_nm: null, boite: v.boite, norme_euro: null, crit_air: null, conso_mixte_l100: null },
    prix_neuf_catalogue: v.prixNeuf,
    equipements_serie: ['(démo) Les équipements réels sont récupérés par la recherche web quand une clé ANTHROPIC_API_KEY est configurée.'],
    options_courantes: [],
    fiabilite: [],
    confiance: 'faible',
    note: 'Fiche de démonstration.',
    sources: [],
    demo: true,
  };
}

export function demoListings(v, km, region) {
  const r = rng([...`${v.modele}${region.id}`].reduce((s, c) => s * 31 + c.charCodeAt(0), 7));
  const regionBias = { idf: 0.04, pac: 0.03, ara: 0.02, hdf: -0.03, ges: -0.02, cor: 0.05 }[region.id] || 0;
  const pool = region.id === 'france' ? REGIONS.filter((x) => x.id !== 'france') : [region];
  const out = [];
  const n = 16 + Math.floor(r() * 10);
  for (let i = 0; i < n; i++) {
    const reg = pool[Math.floor(r() * pool.length)];
    const annee = v.annee - 2 + Math.floor(r() * 5);
    const age = 2026.95 - (annee + 0.5);
    const lkm = Math.max(3000, Math.round((age * 13000 + (r() - 0.5) * 50000) / 500) * 500);
    const pro = r() < 0.55;
    const fins = ['ALLURE', 'ALLURE', 'ACTIVE', 'GT LINE', 'ALLURE PACK', null];
    const fin = fins[Math.floor(r() * fins.length)];
    const finAdj = fin === 'GT LINE' ? 0.07 : fin === 'ACTIVE' ? -0.05 : 0;
    const bias = (region.id === 'france' ? 0 : regionBias) + ({ idf: 0.04, hdf: -0.03 }[reg.id] || 0) * 0.5;
    const logp = Math.log((v.prixNeuf || 25000) * 0.8) + age * -0.075 + (lkm / 10000) * -0.03 + (pro ? 0.08 : 0) + finAdj + bias + (r() - 0.5) * 0.18;
    const dep = reg.departements[Math.floor(r() * reg.departements.length)];
    out.push({
      source: pro ? ['La Centrale', 'Spoticar (Stellantis)', 'Aramisauto', 'AutoScout24'][i % 4] : ['Leboncoin', 'La Centrale', 'ParuVendu'][i % 3],
      url: `https://exemple.invalid/demo/${region.id}/${i}`,
      titre: `${v.marque} ${v.modele} ${fin || ''} (annonce simulée)`.trim(),
      prix: Math.round(Math.exp(logp) / 100) * 100,
      km: lkm, annee, finition: fin, motorisation: '1.2 PureTech 130', boite: r() < 0.6 ? 'Automatique' : 'Manuelle',
      vendeur: pro ? 'pro' : 'particulier', ville: reg.ville, departement: dep, region: reg.id,
    });
  }
  return { region: region.id, annonces: out, cotes: [], note: 'Annonces simulées (mode démo).', sources: [], searches: 0, demo: true };
}

export function demoAdvice(estimate) {
  const s = estimate.resume || {};
  return {
    attractivite: 'moyenne',
    resume: 'Mode démo : configure ANTHROPIC_API_KEY pour obtenir de vraies recommandations basées sur le marché actuel.',
    prix_annonce_conseille: s.prixAnnonceMarche,
    prix_plancher: s.fourchetteBasse,
    pourquoi_recherche: ['(démo)'], points_faibles: ['(démo)'], versions_plus_recherchees: ['(démo)'],
    conseils_vente: ['(démo)'], meilleur_canal: '(démo)', meilleure_region: '(démo)', timing: '(démo)',
    sources: [], demo: true,
  };
}
