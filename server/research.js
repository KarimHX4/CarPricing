// Les trois recherches confiées à Claude : fiche du véhicule, annonces comparables, conseils.
import { research } from './claude.js';
import { generate, geminiGrounded } from './llm.js';
import { searchProvider, multiSearch, isKeyless } from './search.js';
import { cached } from './cache.js';
import { normalizeDepartement, regionOfDepartement } from './regions.js';
import { parseVersion } from './plate.js';

const SYSTEM = `Tu es un expert du marché automobile d'occasion en France.
Règles strictes :
- Tu t'appuies uniquement sur ce que tu trouves avec la recherche web. Tu n'inventes jamais une annonce, un prix, un kilométrage ou une URL.
- Si une information est incertaine, tu le dis dans le champ prévu ("confiance", "note") au lieu de la deviner.
- Les prix sont en euros TTC, les kilométrages en km, sans espaces ni symboles dans le JSON.
- Ta réponse se termine par UN SEUL bloc \`\`\`json valide, conforme au schéma demandé.`;

const SYSTEM_DOCS = `Tu es un expert du marché automobile d'occasion en France.
On te fournit des pages web numérotées, trouvées par un moteur de recherche.
Règles strictes :
- Tu utilises UNIQUEMENT le contenu de ces pages, plus tes connaissances générales pour les fiches techniques (en le signalant dans "confiance").
- Tu n'inventes jamais une annonce, un prix, un kilométrage ou une URL. Une URL d'annonce est soit l'URL de la page [n] où l'annonce figure, soit un lien présent dans le texte de cette page.
- Les prix sont en euros TTC, les kilométrages en km, sans espaces ni symboles dans le JSON.
- Ta réponse est UN SEUL bloc \`\`\`json valide, conforme au schéma demandé.`;

const MAX_DOC_CHARS = Number(process.env.MAX_DOC_CHARS || 120000);

/**
 * Exécute une tâche de recherche avec le fournisseur configuré.
 * - tavily : recherches Tavily (requêtes construites par le code) puis extraction par l'IA (Gemini ou Claude)
 * - gemini : Gemini + Google Search en un seul appel
 * - claude : Claude + recherche web Anthropic
 */
export async function runTask({ prompt, queries = [], maxSearches = 8, city, maxTokens }) {
  const provider = searchProvider();
  if (provider === 'claude') {
    return research({ system: SYSTEM, prompt, maxSearches, city, maxTokens });
  }
  if (provider === 'gemini') {
    return geminiGrounded({ system: SYSTEM, prompt });
  }
  if (provider === 'tavily') {
    const { docs, searches } = await multiSearch(queries.slice(0, maxSearches));
    let total = 0;
    const kept = [];
    for (const d of docs) {
      if (total + d.content.length > MAX_DOC_CHARS) break;
      kept.push(d);
      total += d.content.length;
    }
    const corpus = kept.map((d, i) => `[${i + 1}] ${d.title}\nURL : ${d.url}\n${d.content}`).join('\n\n=====\n\n');
    const r = await generate({
      system: SYSTEM_DOCS,
      prompt: `${prompt}\n\nPAGES TROUVÉES (${kept.length}) :\n\n${corpus || '(aucune page)'}`,
    });
    return { data: r.data, text: r.text, sources: kept.map((d) => ({ url: d.url, title: d.title })), searches };
  }
  throw new Error('Aucune recherche web configurée (TAVILY_API_KEY, GEMINI_API_KEY ou ANTHROPIC_API_KEY).');
}

/** « 1.2 PURETECH 130 » à partir du libellé de version. */
export function motorKeywords(v) {
  const fin = parseVersion(v.version || '').finition;
  let s = ` ${String(v.version || '').toUpperCase()} `;
  for (const w of [v.marque, v.modele, fin].filter(Boolean)) s = s.replace(` ${String(w).toUpperCase()} `, ' ');
  s = s.replace(/\s(I{1,3}|IV|V|VI|VII|VIII)(?=\s)/g, ' ');
  s = s.replace(/\s(S&S|S\/S|STT|EAT\d|BVM\d|BVA\d?|EDC\d?|DSG\d?|CVT|AUTO|BUSINESS|\d+CV)(?=\s)/g, ' ');
  const tokens = s.trim().split(/\s+/).filter(Boolean).slice(0, 3);
  if (tokens.length) return tokens.join(' ');
  return [v.energie, v.puissanceDin && `${v.puissanceDin} ch`].filter(Boolean).join(' ');
}

const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

export function describeVehicle(v) {
  return [
    `${v.marque || ''} ${v.modele || ''}`.trim(),
    v.version && `version « ${v.version} »`,
    v.finition && `finition ${v.finition}`,
    v.energie, v.boite && `boîte ${v.boite}`,
    v.puissanceDin && `${v.puissanceDin} ch`,
    v.puissanceFiscale && `${v.puissanceFiscale} CV fiscaux`,
    v.dateMiseEnCirculation ? `1re mise en circulation ${v.dateMiseEnCirculation}` : v.annee && `année ${v.annee}`,
    v.carrosserie,
    v.cnit && `CNIT ${v.cnit}`,
    v.tvv && `TVV ${v.tvv}`,
  ].filter(Boolean).join(', ');
}

// ---------------------------------------------------------------------------
// 1. Fiche du véhicule : finition exacte, équipements de série, options courantes.
// ---------------------------------------------------------------------------
export function vehicleSheet(v) {
  const prompt = `Véhicule identifié par la carte grise (données SIV) : ${describeVehicle(v)}.

Retrouve sa fiche complète, comme le ferait un site de décodage payant ${v.tvv ? `(code type-variante-version D.2 de la carte grise : ${v.tvv})` : ''} :
1. La désignation commerciale exacte, la génération/phase et la finition. Dis explicitement si c'est une finition « GT Line » (ou équivalent sportif de la marque) ou non, en t'appuyant sur le libellé de version.
2. La motorisation détaillée (moteur, cylindrée, puissance, couple, boîte, norme Euro, Crit'Air, consommation mixte).
3. Le prix catalogue neuf de cette version à l'époque.
4. Les principaux équipements de série de cette finition à cette date.
5. Les options les plus courantes sur cette version, avec leur prix neuf si trouvé. Précise que les options réellement montées sur CE véhicule ne se lisent qu'avec le VIN (numéro E de la carte grise) auprès du réseau de la marque.
6. Les points de fiabilité connus de ce moteur / modèle (rappels, défauts récurrents).

Schéma JSON :
{
  "designation": "string", "generation": "string", "finition": "string", "gt_line": true|false, "gt_line_explication": "string",
  "motorisation": { "moteur": "string", "cylindree_cm3": number|null, "puissance_ch": number|null, "couple_nm": number|null, "boite": "string", "norme_euro": "string|null", "crit_air": "string|null", "conso_mixte_l100": number|null },
  "prix_neuf_catalogue": number|null,
  "equipements_serie": ["string"],
  "options_courantes": [{ "nom": "string", "prix_neuf": number|null }],
  "fiabilite": ["string"],
  "confiance": "haute|moyenne|faible",
  "note": "string"
}`;
  const base = `${v.marque} ${v.modele}`;
  const fin = v.finition || '';
  const queries = [
    { query: `${base} ${v.version || ''} fiche technique ${v.annee || ''}`, maxResults: 6 },
    { query: `${base} ${fin} ${v.annee || ''} équipements de série options prix neuf`, maxResults: 6 },
    { query: `${base} ${motorKeywords(v)} fiabilité problèmes connus`, maxResults: 5 },
  ];
  if (v.tvv) queries.unshift({ query: `${base} "${v.tvv}"`, maxResults: 5 });
  else if (v.cnit) queries.unshift({ query: `"${v.cnit}"`, maxResults: 5 });
  return cached(['sheet', v.version, v.marque, v.modele, v.annee, v.cnit, v.tvv], 24 * 30, async () => {
    const r = await runTask({ prompt, queries, maxSearches: isKeyless() ? 2 : 6, maxTokens: 8000 });
    return { ...(r.data || {}), sources: r.sources.slice(0, 15), searches: r.searches };
  });
}

// ---------------------------------------------------------------------------
// 2. Annonces comparables dans une région.
// ---------------------------------------------------------------------------
export async function marketListings(v, km, region, sources) {
  const zone = region.id === 'france'
    ? 'toute la France métropolitaine'
    : `la région ${region.nom} (départements ${region.departements.join(', ')})`;
  const sites = sources.filter((s) => s.type !== 'cote');
  const coteSites = sources.filter((s) => s.type.includes('cote'));
  const yearMin = (v.annee || 2015) - 2;
  const yearMax = (v.annee || 2015) + 2;

  const prompt = `Je veux estimer le prix de vente de ce véhicule d'occasion : ${describeVehicle(v)}, ${km} km.

Mission : trouver un maximum d'annonces COMPARABLES actuellement en ligne dans ${zone}.
- Même modèle et même génération, même énergie, puissance proche (±20 %), années ${yearMin} à ${yearMax}. Toutes finitions acceptées, mais note la finition de chaque annonce.
- Sites à privilégier : ${sites.map((s) => `${s.nom} (${s.domaine})`).join(', ')}.
- Vise 15 à 30 annonces, issues de plusieurs sites. Ne garde que celles dont tu as vu le prix ET le kilométrage. Une page de résultats peut contenir plusieurs annonces : relève-les toutes.
- Note si le vendeur est un professionnel ou un particulier, et le département (ou le code postal).
${coteSites.length ? `- Relève aussi, s'ils sont publics, les cotes ou prix moyens affichés pour ce modèle par : ${coteSites.map((s) => s.nom).join(', ')}.` : ''}

Schéma JSON :
{
  "annonces": [{ "source": "string", "url": "string", "titre": "string", "prix": number, "km": number, "annee": number, "finition": "string|null", "motorisation": "string|null", "boite": "Manuelle|Automatique|null", "vendeur": "pro|particulier|inconnu", "ville": "string|null", "departement": "string|null" }],
  "cotes": [{ "source": "string", "url": "string|null", "valeur": number, "note": "string" }],
  "note": "string"
}`;

  const where = region.id === 'france' ? '' : region.nom;
  const what = `${v.marque} ${v.modele} ${motorKeywords(v)} occasion`;
  const queries = [
    // Sans compte Tavily (limite horaire), on regroupe les sites en 2 recherches au lieu de 4.
    ...chunk(sites, isKeyless() ? Math.ceil(sites.length / 2) || 1 : 3).map((g) => ({ query: `${what} ${where}`.trim(), domains: g.map((s) => s.domaine), maxResults: isKeyless() ? 10 : 8 })),
    { query: `${what} ${v.annee || ''} ${where} prix`.trim(), maxResults: 8 },
  ];
  if (coteSites.length) queries.push({ query: `cote ${v.marque} ${v.modele} ${motorKeywords(v)} ${v.annee || ''}`, domains: coteSites.map((s) => s.domaine), maxResults: 5 });

  return cached(['listings', v.marque, v.modele, v.version, v.annee, Math.round(km / 5000), region.id, sites.map((s) => s.id)], 12, async () => {
    const r = await runTask({
      prompt,
      queries,
      maxSearches: Number(process.env.SEARCHES_PER_REGION || (isKeyless() ? 3 : 6)),
      city: region.ville,
      maxTokens: 16000,
    });
    const d = r.data || {};
    const hosts = searchProvider() === 'tavily' ? new Set(r.sources.map((x) => hostOf(x.url))) : null;
    const annonces = (d.annonces || [])
      .map((a) => cleanListing(a, region))
      .filter(Boolean)
      .filter((a) => !hosts || hosts.has(hostOf(a.url)));
    return { region: region.id, annonces, cotes: (d.cotes || []).filter((c) => Number(c.valeur) > 0), note: d.note || '', sources: r.sources.slice(0, 40), searches: r.searches };
  });
}

export function cleanListing(a, region) {
  const prix = Number(a.prix);
  const km = Number(a.km);
  const annee = Number(a.annee);
  if (!(prix > 500 && prix < 500000) || !(km >= 0 && km < 600000) || !(annee > 1980)) return null;
  if (!a.url || !/^https?:\/\//.test(a.url)) return null;
  const departement = normalizeDepartement(a.departement);
  return {
    source: a.source || hostOf(a.url),
    url: a.url,
    titre: a.titre || '',
    prix, km, annee,
    finition: a.finition || null,
    motorisation: a.motorisation || null,
    boite: a.boite || null,
    vendeur: ['pro', 'particulier'].includes(a.vendeur) ? a.vendeur : 'inconnu',
    ville: a.ville || null,
    departement,
    region: regionOfDepartement(departement) || (region.id !== 'france' ? region.id : null),
  };
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

// ---------------------------------------------------------------------------
// 3. Conseils de vente.
// ---------------------------------------------------------------------------
export async function sellingAdvice(v, km, sheet, estimate, regionName) {
  const prompt = `Véhicule : ${describeVehicle(v)}, ${km} km. Finition GT Line : ${sheet?.gt_line === true ? 'oui' : sheet?.gt_line === false ? 'non' : 'inconnu'}.
Estimation calculée à partir des annonces (${estimate.comparables} annonces comparables) pour ${regionName} :
${JSON.stringify(estimate.resume, null, 1)}
Comparaison par région : ${JSON.stringify(estimate.regions?.map((r) => ({ region: r.nom, ecart_pct: r.ecartPct, n: r.n })) || [])}
Fiabilité connue : ${JSON.stringify(sheet?.fiabilite || [])}

Appuie-toi sur la demande actuelle pour ce modèle (popularité, motorisations et finitions les plus recherchées, effet des ZFE / Crit'Air, saison) puis donne des recommandations concrètes au vendeur.

Schéma JSON :
{
  "attractivite": "forte|moyenne|faible",
  "resume": "string (3 phrases max)",
  "prix_annonce_conseille": number,
  "prix_plancher": number,
  "pourquoi_recherche": ["string"],
  "points_faibles": ["string"],
  "versions_plus_recherchees": ["string (ex : telle finition est plus demandée car …)"],
  "conseils_vente": ["string"],
  "meilleur_canal": "string",
  "meilleure_region": "string",
  "timing": "string"
}`;
  const queries = [
    { query: `${v.marque} ${v.modele} occasion ${v.annee || ''} marché demande cote`, maxResults: 6 },
    { query: `${v.marque} ${v.modele} quelle motorisation finition choisir occasion`, maxResults: 6 },
  ];
  const r = await runTask({ prompt, queries, maxSearches: isKeyless() ? 1 : 3, city: 'Paris', maxTokens: 6000 });
  return { ...(r.data || {}), sources: r.sources.slice(0, 12) };
}
