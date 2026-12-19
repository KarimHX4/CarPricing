// Calcul de l'estimation à partir des annonces comparables.
//
// Modèle : log(prix) = b0 + b1·âge + b2·(km/10 000) + b3·[vendeur pro] + b4·[même finition]
// Ajusté par moindres carrés « rappelés » vers des coefficients a priori réalistes
// (une voiture perd ~7 %/an et ~3 % par 10 000 km, en plus l'un de l'autre), ce qui évite les aberrations
// quand il y a peu d'annonces. Les annonces aberrantes sont écartées (résidu > 3 MAD).

export const PARAMS = {
  prior: { age: -0.075, km: -0.03, pro: 0.08, finition: 0.05 },
  priorWeight: 2,         // poids du prior, en « annonces fictives »
  negociation: 0.05,      // écart moyen entre prix affiché et prix conclu entre particuliers
  margeReprise: 0.20,     // ce que garde un pro entre reprise et revente (préparation, garantie, marge)
  kmParAn: 13000,         // kilométrage annuel « normal »
  etat: { excellent: 0.04, bon: 0, moyen: -0.07, 'a-revoir': -0.15 },
};

const round = (x, step = 50) => (x == null || !Number.isFinite(x) ? null : Math.round(x / step) * step);

export function ageYears({ dateMiseEnCirculation, annee }, now = new Date()) {
  let d;
  if (dateMiseEnCirculation) d = new Date(dateMiseEnCirculation);
  else if (annee) d = new Date(Date.UTC(annee, 6, 1)); // milieu d'année
  else return null;
  return Math.max(0, (now - d) / (365.25 * 24 * 3600e3));
}

export function normFinition(s) {
  return s ? String(s).toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim() : null;
}

function sameFinition(a, target) {
  const x = normFinition(a), t = normFinition(target);
  if (!x || !t) return null;
  return x === t || x.startsWith(t + ' ') || t.startsWith(x + ' ') ? 1 : 0;
}

export function dedupe(listings) {
  const seen = new Set();
  const out = [];
  for (const l of listings) {
    // Une même page peut contenir plusieurs annonces : on dédoublonne sur prix + km + année.
    const k = `${l.prix}|${l.km}|${l.annee}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(l);
  }
  return out;
}

// --- Algèbre linéaire minimale ---------------------------------------------
function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/** Moindres carrés avec rappel vers b0 (sauf l'intercept). */
export function fitShrunk(X, y, b0, lambda) {
  const p = X[0].length;
  const A = Array.from({ length: p }, () => new Array(p).fill(0));
  const v = new Array(p).fill(0);
  for (let i = 0; i < X.length; i++) {
    for (let j = 0; j < p; j++) {
      v[j] += X[i][j] * y[i];
      for (let k = 0; k < p; k++) A[j][k] += X[i][j] * X[i][k];
    }
  }
  for (let j = 1; j < p; j++) { A[j][j] += lambda; v[j] += lambda * b0[j]; }
  return solve(A, v);
}

const median = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);

/** Cote théorique à partir du prix neuf (garde-fou, pas une source). */
export function theoreticalValue(prixNeuf, age, km, p = PARAMS) {
  if (!prixNeuf || age == null) return null;
  const base = prixNeuf * 0.82 * Math.pow(0.9, age);
  const kmNormal = p.kmParAn * Math.max(age, 0.5);
  const adj = Math.max(-0.25, Math.min(0.25, -0.03 * ((km - kmNormal) / 10000)));
  return base * (1 + adj);
}

/**
 * @param vehicle  véhicule normalisé
 * @param km       kilométrage du véhicule
 * @param listings annonces (toutes régions confondues)
 * @param opts     { regionId, etat, cotes, regionsNames }
 */
export function estimate(vehicle, km, listings, opts = {}, p = PARAMS, now = new Date()) {
  const targetAge = ageYears(vehicle, now);
  const theo = theoreticalValue(vehicle.prixNeuf, targetAge, km, p);
  const etatAdj = p.etat[opts.etat] ?? 0;
  const regionId = opts.regionId || 'france';

  const comps = dedupe(listings).map((l) => ({
    ...l,
    age: ageYears({ annee: l.annee }, now),
    fin: sameFinition(l.finition, vehicle.finition),
  }));

  const knownSame = comps.filter((c) => c.fin === 1).length;
  const knownDiff = comps.filter((c) => c.fin === 0).length;
  const useFin = knownSame >= 3 && knownDiff >= 3;

  const features = (c) => [1, c.age, c.km / 10000, c.vendeur === 'pro' ? 1 : 0, ...(useFin ? [c.fin ?? 0.5] : [])];
  const b0 = [0, p.prior.age, p.prior.km, p.prior.pro, ...(useFin ? [p.prior.finition] : [])];

  let model = null;
  let kept = comps;
  if (comps.length >= 3) {
    for (let pass = 0; pass < 2; pass++) {
      const X = kept.map(features);
      const y = kept.map((c) => Math.log(c.prix));
      // Intercept de départ = moyenne des log-prix ajustés par le prior.
      b0[0] = y.reduce((s, v, i) => s + v - dot(X[i].slice(1), b0.slice(1)), 0) / y.length;
      const b = fitShrunk(X, y, b0, p.priorWeight);
      if (!b) break;
      const resid = kept.map((c, i) => y[i] - dot(X[i], b));
      const mad = median(resid.map((r) => Math.abs(r - median(resid)))) * 1.4826;
      model = { b, resid, mad };
      if (pass === 0) {
        const thr = Math.max(0.12, 3 * mad);
        const filtered = kept.filter((_, i) => Math.abs(resid[i]) <= thr);
        if (filtered.length === kept.length || filtered.length < 3) break;
        kept = filtered;
      }
    }
  }

  const keyOf = (c) => `${c.url}|${c.prix}|${c.km}`;
  const outliers = new Set(comps.filter((c) => !kept.includes(c)).map(keyOf));
  const target = { age: targetAge, km, vendeur: 'particulier', fin: 1 };
  let resume;
  let sigma = null;
  let regions = [];
  let courbe = [];

  if (model) {
    const { b, resid } = model;
    sigma = Math.sqrt(resid.reduce((s, r) => s + r * r, 0) / Math.max(1, resid.length - b.length + 1));
    sigma = Math.min(0.35, Math.max(0.04, sigma));

    // Effet région : résidu moyen des annonces de la région, rapetissé si peu d'annonces.
    const byRegion = new Map();
    kept.forEach((c, i) => {
      if (!c.region) return;
      if (!byRegion.has(c.region)) byRegion.set(c.region, []);
      byRegion.get(c.region).push(resid[i]);
    });
    const effect = (id) => {
      const r = byRegion.get(id) || [];
      return r.length ? (r.reduce((s, x) => s + x, 0) / r.length) * (r.length / (r.length + 3)) : 0;
    };
    regions = [...byRegion.entries()].map(([id, r]) => ({
      id,
      nom: opts.regionsNames?.[id] || id,
      n: r.length,
      ecartPct: Math.round((Math.exp(effect(id)) - 1) * 1000) / 10,
    }));
    const regEff = regionId === 'france' ? 0 : effect(regionId);
    for (const r of regions) {
      r.prixAnnonce = round(Math.exp(dot(features(target), b) + effect(r.id)) * (1 + etatAdj), 100);
    }
    regions.sort((a, b2) => b2.prixAnnonce - a.prixAnnonce);

    const logPart = dot(features(target), b) + regEff;
    const logPro = dot(features({ ...target, vendeur: 'pro' }), b) + regEff;
    const annonce = Math.exp(logPart) * (1 + etatAdj);
    const annoncePro = Math.exp(logPro) * (1 + etatAdj);
    const half = 0.67 * sigma;

    resume = {
      methode: 'annonces',
      prixAnnonceMarche: round(annonce, 100),
      prixVenteRealiste: round(annonce * (1 - p.negociation), 100),
      fourchetteBasse: round(annonce * (1 - p.negociation) * Math.exp(-half), 100),
      fourchetteHaute: round(annonce * (1 - p.negociation) * Math.exp(half), 100),
      prixAnnoncePro: round(annoncePro, 100),
      repriseEstimee: round(annoncePro * (1 - p.margeReprise), 100),
      coteTheorique: round(theo, 100),
      decoteParAn: Math.round((1 - Math.exp(b[1])) * 1000) / 10,
      decotePar10000km: Math.round((1 - Math.exp(b[2])) * 1000) / 10,
      primePro: Math.round((Math.exp(b[3]) - 1) * 1000) / 10,
      primeFinition: useFin ? Math.round((Math.exp(b[4]) - 1) * 1000) / 10 : null,
    };

    const kms = kept.map((c) => c.km);
    const kmMin = Math.min(km, ...kms), kmMax = Math.max(km, ...kms);
    for (let i = 0; i <= 20; i++) {
      const k = kmMin + ((kmMax - kmMin) * i) / 20;
      courbe.push({ km: Math.round(k), prix: round(Math.exp(dot(features({ ...target, km: k }), b) + regEff) * (1 + etatAdj), 10) });
    }
  } else {
    const cotes = (opts.cotes || []).map((c) => Number(c.valeur)).filter((x) => x > 0);
    const base = cotes.length ? median(cotes) : theo;
    resume = base ? {
      methode: cotes.length ? 'cotes' : 'theorique',
      prixAnnonceMarche: round(base * 1.05 * (1 + etatAdj), 100),
      prixVenteRealiste: round(base * (1 + etatAdj), 100),
      fourchetteBasse: round(base * 0.88 * (1 + etatAdj), 100),
      fourchetteHaute: round(base * 1.12 * (1 + etatAdj), 100),
      prixAnnoncePro: round(base * 1.15 * (1 + etatAdj), 100),
      repriseEstimee: round(base * 1.15 * (1 - p.margeReprise) * (1 + etatAdj), 100),
      coteTheorique: round(theo, 100),
    } : { methode: 'aucune' };
  }

  const cotesPubliees = (opts.cotes || []).filter((c) => Number(c.valeur) > 0);
  const n = kept.length;
  const sameFin = kept.filter((c) => c.fin === 1).length;
  let confiance = 'faible';
  if (model && n >= 15 && sigma < 0.15) confiance = 'haute';
  else if (model && n >= 7 && sigma < 0.22) confiance = 'moyenne';

  return {
    region: regionId,
    km,
    ageAns: targetAge != null ? Math.round(targetAge * 10) / 10 : null,
    comparables: n,
    memeFinition: sameFin,
    annoncesEcartees: outliers.size,
    dispersionPct: sigma != null ? Math.round(sigma * 1000) / 10 : null,
    confiance,
    resume,
    regions,
    cotesPubliees,
    courbe,
    points: comps.map((c) => ({
      url: c.url, source: c.source, titre: c.titre, prix: c.prix, km: c.km, annee: c.annee,
      finition: c.finition, vendeur: c.vendeur, ville: c.ville, departement: c.departement,
      region: c.region, ecartee: outliers.has(keyOf(c)), memeFinition: c.fin === 1,
    })),
    hypotheses: {
      negociation: p.negociation, margeReprise: p.margeReprise, etat: opts.etat || 'bon', ajustementEtat: etatAdj,
    },
  };
}
