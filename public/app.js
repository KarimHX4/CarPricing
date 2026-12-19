import { initSettings, openSettings } from './settings.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : null);
const num = (n) => (n == null || n === '' ? null : Number(n));
const eur = (n) => { const x = num(n); return x == null || !Number.isFinite(x) ? '—' : `${Math.round(x).toLocaleString('fr-FR')} €`; };
const kmf = (n) => { const x = num(n); return x == null || !Number.isFinite(x) ? '—' : `${Math.round(x).toLocaleString('fr-FR')} km`; };
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : s);

let CONFIG = null;
let mode = 'cg'; // 'cg' = carte grise / saisie, 'plaque'
let cgExtra = {};
const state = { vehicle: null, sheet: null, estimate: null, advice: null, steps: new Map() };

// ---------------------------------------------------------------- init
init();
async function init() {
  initSettings({ onChange: refreshConfig });
  await refreshConfig();

  const regionSel = $('#region');
  regionSel.innerHTML = CONFIG.regions.map((r) => `<option value="${r.id}">${esc(r.nom)}</option>`).join('');
  regionSel.value = store('region') || 'hdf';
  $('#compare').innerHTML = CONFIG.regions.map((r) => chip(r.id, r.nom, ['france', 'idf'].includes(r.id))).join('');
  $('#sources').innerHTML = CONFIG.sources.map((s) => chip(s.id, s.nom, true, s.type === 'cote' ? 'cote' : '')).join('');
  try {
    const saved = JSON.parse(store('sources') || 'null');
    if (saved) document.querySelectorAll('#sources input').forEach((i) => (i.checked = saved.includes(i.value)));
  } catch { /* */ }

  $('#src-all').addEventListener('click', () => { document.querySelectorAll('#sources input').forEach((i) => (i.checked = true)); updateHint(); });
  $('#src-none').addEventListener('click', () => { document.querySelectorAll('#sources input').forEach((i) => (i.checked = false)); updateHint(); });
  for (const el of ['#compare', '#sources', '#region']) $(el).addEventListener('change', updateHint);
  updateHint();

  $('#km').addEventListener('input', (e) => {
    const digits = e.target.value.replace(/\D/g, '').slice(0, 7);
    e.target.value = digits ? Number(digits).toLocaleString('fr-FR') : '';
  });
  for (const el of [$('#plaque'), document.querySelector('[data-m="plaque"]')]) el.addEventListener('input', formatPlate);

  $('#tab-btn-cg').addEventListener('click', () => setMode('cg'));
  $('#tab-btn-plaque').addEventListener('click', () => setMode('plaque'));
  setMode(CONFIG.plaque || !CONFIG.recherche ? 'plaque' : 'cg');

  $('#cg-file').addEventListener('change', (e) => { onCarteGrise(e.target.files?.[0]); e.target.value = ''; });
  const drop = $('#drop');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); onCarteGrise(e.dataTransfer.files?.[0]); });

  $('#form').addEventListener('submit', onSubmit);
  $('#again').addEventListener('click', () => { window.scrollTo({ top: 0, behavior: 'smooth' }); $('#km').focus(); });
  $('#print').addEventListener('click', () => window.print());
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-open-settings]');
    if (t) openSettings(t.dataset.openSettings || undefined);
  });
}

function store(k, v) {
  try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { return null; }
  return null;
}

async function refreshConfig() {
  CONFIG = await (await fetch('/api/config')).json();
  document.body.dataset.hebergement = CONFIG.hebergement || 'local';
  if (CONFIG.hebergement === 'web') document.querySelector('#settings option[value="claude"]')?.remove();
  renderStatus();
  if (CONFIG.regions && $('#tab-btn-plaque')) setMode(mode);
  updateHint();
}

function renderStatus() {
  const chips = [
    ['IA', CONFIG.ia === 'gemini' ? 'Gemini' : CONFIG.ia === 'anthropic' ? 'Claude' : null, 'gemini'],
    ['Recherche', CONFIG.sansCle ? 'Tavily (sans compte)' : { tavily: 'Tavily', gemini: 'Google (Gemini)', claude: 'Claude' }[CONFIG.recherche] || null, CONFIG.ia ? 'tavily' : 'gemini'],
  ];
  $('#status-chips').innerHTML = chips.map(([k, v, svc]) =>
    `<button type="button" class="chip-status ${v ? 'ok' : 'missing'}" data-open-settings="${svc}" title="${v ? 'Configuré' : 'À configurer'}">${k} : ${esc(v || 'à configurer')}</button>`).join('');

  const banners = [];
  if (!CONFIG.recherche) {
    banners.push(`<div class="banner onboard">
      <div><b>Mode démo : les annonces affichées sont simulées.</b><br>${CONFIG.hebergement === 'web'
        ? 'Pour de vraies estimations, ajoute une clé <b>Gemini</b> gratuite, et de préférence une clé <b>Tavily</b> gratuite pour les annonces. Le tuto pas à pas est dans les réglages.'
        : 'Pour de vraies estimations, ajoute <b>une seule clé gratuite : Gemini</b>, sans carte bancaire. Le tuto pas à pas est dans les réglages, ça prend 3 minutes.'}</div>
      <button type="button" class="btn" data-open-settings="">Configurer les clés</button></div>`);
  } else if (!CONFIG.ia) {
    banners.push('<div class="banner">Il manque la clé <b>Gemini</b> pour lire les pages trouvées. <button type="button" class="link" data-open-settings="gemini">Ajouter</button></div>');
  } else if (CONFIG.recherche === 'gemini') {
    banners.push('<div class="banner"><b>Recherche via la recherche Google de Gemini</b> (expérimental) : elle n’est pas ouverte à toutes les clés, et les liens d’annonces ne sont pas vérifiables. <button type="button" class="link" data-open-settings="tavily">Ajoute une clé Tavily gratuite</button> pour des résultats fiables.</div>');
  }
  $('#banners').innerHTML = banners.join('');
}

function setMode(m) {
  mode = m;
  const cg = m === 'cg';
  $('#tab-btn-cg').setAttribute('aria-selected', String(cg));
  $('#tab-btn-plaque').setAttribute('aria-selected', String(!cg));
  $('#tab-cg').hidden = !cg;
  $('#tab-plaque').hidden = cg;
  $('#drop').hidden = !CONFIG.ia;
  if (!CONFIG.ia && cg) $('#cg-status').innerHTML = 'Lecture de la photo : <button type="button" class="link" data-open-settings="gemini">ajoute la clé Gemini (gratuite)</button>, ou remplis les champs.';
  else if ($('#cg-status').dataset.filled !== '1') $('#cg-status').textContent = '';
  const note = $('#plate-note');
  if (CONFIG.plaque) note.textContent = 'Plaque lue dans le fichier des cartes grises via RegCheck (1 crédit par plaque, mis en cache 30 jours).';
  else if (!CONFIG.recherche) note.textContent = 'Mode démo : n’importe quelle plaque renvoie une Peugeot 308 fictive.';
  else if (CONFIG.hebergement === 'web') note.innerHTML = 'Dans la version en ligne, la plaque ne peut pas être lue (RegCheck, payant, n’est disponible qu’en version locale). Utilise l’onglet <button type="button" class="link" id="go-cg">Carte grise ou saisie</button> : c’est gratuit.';
  else note.innerHTML = 'La lecture de plaque passe par RegCheck, payant après 10 essais. <button type="button" class="link" data-open-settings="regcheck">Configurer RegCheck</button> ou utilise l’onglet <button type="button" class="link" id="go-cg">Carte grise ou saisie</button> (gratuit).';
  $('#go-cg')?.addEventListener('click', () => setMode('cg'));
}

function updateHint() {
  const nSrc = document.querySelectorAll('#sources input:checked').length;
  $('#src-count').textContent = `${nSrc} site${nSrc > 1 ? 's' : ''}`;
  if (!CONFIG) return;
  const n = selectedCompare().length + 1;
  $('#cost-hint').textContent = CONFIG.recherche === 'tavily' && CONFIG.sansCle
    ? `${n} zone${n > 1 ? 's' : ''} · environ ${n * 3 + 3} recherches (gratuit sans compte, ~30 / heure) · 1 à 2 min`
    : CONFIG.recherche === 'tavily'
    ? `${n} zone${n > 1 ? 's' : ''} · environ ${n * 6 + 5} recherches Tavily (sur 1 000 gratuites / mois) · 1 à 2 min`
    : CONFIG.recherche ? `${n} zone${n > 1 ? 's' : ''} · 1 à 3 min` : 'Mode démo · résultat immédiat';
}

function chip(value, label, checked, cls = '') {
  return `<label class="chip ${cls}"><input type="checkbox" value="${esc(value)}" ${checked ? 'checked' : ''}><span>${esc(label)}</span></label>`;
}
const selectedCompare = () => [...document.querySelectorAll('#compare input:checked')].map((i) => i.value).filter((v) => v !== $('#region').value);
const selectedSources = () => [...document.querySelectorAll('#sources input:checked')].map((i) => i.value);

function formatPlate(e) {
  const c = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  e.target.value = /^[A-Z]{2}\d/.test(c) ? [c.slice(0, 2), c.slice(2, 5), c.slice(5, 7)].filter(Boolean).join('-') : c;
}

// ---------------------------------------------------------------- carte grise
async function onCarteGrise(file) {
  if (!file) return;
  const status = $('#cg-status');
  status.className = 'hint';
  status.innerHTML = '<span class="spin"></span> Lecture de la carte grise…';
  try {
    if (!/^image\//.test(file.type)) throw new Error('Ce fichier n’est pas une image.');
    const image = await shrink(file, 1800);
    const res = await fetch('/api/carte-grise', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ image }) });
    const v = await res.json();
    if (!res.ok) throw new Error(v.error);
    let filled = 0;
    for (const el of document.querySelectorAll('[data-m]')) {
      const val = v[el.dataset.m];
      if (val == null || val === '') continue;
      if (el.tagName === 'SELECT' && ![...el.options].some((o) => o.value === String(val))) el.add(new Option(val, val));
      el.value = val;
      el.classList.add('filled');
      filled++;
    }
    cgExtra = { vin: v.vin, places: v.places, co2: v.co2, cylindree: v.cylindree, carrosserie: v.carrosserie, puissanceFiscale: v.puissanceFiscale, source: v.source };
    status.className = 'hint ok';
    status.dataset.filled = '1';
    status.textContent = `✓ ${filled} champs remplis depuis la carte grise. Vérifie-les (en surbrillance) et complète le modèle si besoin.${v.remarque ? ` Remarque : ${v.remarque}` : ''}`;
  } catch (err) {
    status.className = 'hint err';
    status.textContent = err.message;
  }
}

function shrink(file, max) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL('image/jpeg', 0.88));
    };
    img.onerror = () => reject(new Error('Image illisible (essaie en JPEG ou PNG).'));
    img.src = URL.createObjectURL(file);
  });
}

function manualVehicle() {
  const v = { source: 'Saisie manuelle', ...cgExtra };
  document.querySelectorAll('[data-m]').forEach((el) => (v[el.dataset.m] = el.value.trim()));
  if (v.dateMiseEnCirculation) v.annee = Number(v.dateMiseEnCirculation.slice(0, 4));
  v.marque = v.marque ? v.marque.toUpperCase() : '';
  v.modele = v.modele ? v.modele.toUpperCase() : '';
  v.finition = v.finition ? v.finition.toUpperCase() : null;
  v.gtLine = /GT[\s-]?LINE/i.test(`${v.finition || ''} ${v.version || ''}`);
  return v;
}

// ---------------------------------------------------------------- flux principal
function formError(msg, focusEl) {
  const el = $('#form-error');
  el.hidden = !msg;
  el.textContent = msg || '';
  if (msg && focusEl) focusEl.focus();
  return !msg;
}

async function onSubmit(e) {
  e.preventDefault();
  const kmRaw = $('#km').value.replace(/\D/g, '');
  const km = Number(kmRaw);
  if (!kmRaw) return formError('Indique le kilométrage.', $('#km'));
  if (km > 900000) return formError('Kilométrage invalide.', $('#km'));
  let manual = null;
  if (mode === 'cg') {
    manual = manualVehicle();
    if (!manual.marque) return formError('Indique la marque (ou lis la carte grise en photo).', document.querySelector('[data-m="marque"]'));
    if (!manual.modele) return formError('Indique le modèle.', document.querySelector('[data-m="modele"]'));
    if (!manual.annee || manual.annee < 1950 || manual.annee > new Date().getFullYear()) return formError('Indique la date de 1re mise en circulation.', document.querySelector('[data-m="dateMiseEnCirculation"]'));
  } else if (!$('#plaque').value.trim()) {
    return formError('Indique la plaque.', $('#plaque'));
  }
  formError('');

  const region = $('#region').value;
  store('region', region);
  store('sources', JSON.stringify(selectedSources()));
  if (!selectedSources().length) return formError('Coche au moins un site à interroger.');

  Object.assign(state, { vehicle: null, sheet: null, estimate: null, advice: null, steps: new Map() });
  $('#go').disabled = true;
  $('#go').textContent = 'Estimation en cours…';
  $('#progress').hidden = false;
  $('#results').hidden = true;
  $('#advice-card').hidden = true;
  renderSteps();
  const t0 = Date.now();
  const timer = setInterval(() => { $('#elapsed').textContent = `${Math.round((Date.now() - t0) / 1000)} s`; }, 1000);
  $('#progress').scrollIntoView({ behavior: 'smooth', block: 'start' });

  try {
    if (manual) {
      state.vehicle = manual;
    } else {
      setStep('plaque', 'en-cours', 'Identification de la plaque');
      const res = await fetch('/api/vehicle', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ plaque: $('#plaque').value }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      state.vehicle = data;
      setStep('plaque', 'ok', null, data.demo ? 'véhicule de démonstration' : `${data.marque} ${data.modele}`);
    }
    $('#results').hidden = false;
    renderVehicle();
    renderPricePlaceholder();
    await stream('/api/estimate', { vehicle: state.vehicle, km, region, compare: selectedCompare(), sources: selectedSources(), etat: $('#etat').value }, onEvent);
  } catch (err) {
    setStep('erreur', 'erreur', 'Erreur', err.message);
  } finally {
    clearInterval(timer);
    $('#go').disabled = false;
    $('#go').textContent = 'Estimer le prix';
  }
}

async function stream(url, body, cb) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const ev = /^event: (.+)$/m.exec(chunk)?.[1];
      const data = /^data: (.+)$/m.exec(chunk)?.[1];
      if (ev && data) cb(ev, JSON.parse(data));
    }
  }
}

function onEvent(type, d) {
  if (type === 'step') setStep(d.id, d.status, d.label, d.detail);
  if (type === 'start' && d.vehicle) { state.vehicle = { ...state.vehicle, ...d.vehicle }; }
  if (type === 'sheet') { state.sheet = d; renderVehicle(); renderSheet(); }
  if (type === 'estimate') { state.estimate = d; renderPrice(); renderRegions(); renderChart(); renderTable(); renderSources(); }
  if (type === 'advice') { state.advice = d; renderAdvice(); renderSources(); }
  if (type === 'fatal') setStep('erreur', 'erreur', 'Erreur', d.error);
  if (type === 'done') { $('#progress').hidden = true; $('#price-card').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
}

function setStep(id, status, label, detail) {
  const s = state.steps.get(id) || {};
  state.steps.set(id, { ...s, status, label: label || s.label, detail: detail ?? s.detail });
  renderSteps();
}
function renderSteps() {
  $('#steps').innerHTML = [...state.steps.values()].map((s) => {
    const ico = s.status === 'ok' ? '✓' : s.status === 'erreur' ? '✕' : '<span class="spin" aria-label="en cours"></span>';
    return `<li><span class="ico ${s.status === 'erreur' ? 'error' : ''}">${ico}</span><span>${esc(s.label)} ${s.detail ? `<span class="detail ${s.status === 'erreur' ? 'error' : ''}">— ${esc(s.detail)}</span>` : ''}</span></li>`;
  }).join('');
}

// ---------------------------------------------------------------- rendu
function renderVehicle() {
  const v = state.vehicle, s = state.sheet || {};
  if (!v) return;
  const finition = s.finition || v.finition;
  const gt = s.gt_line ?? v.gtLine;
  const mot = s.motorisation || {};
  const rows = [
    ['Motorisation', mot.moteur || [v.cylindree && `${(v.cylindree / 1000).toFixed(1)} L`, v.energie].filter(Boolean).join(' ')],
    ['Puissance', [mot.puissance_ch || v.puissanceDin ? `${mot.puissance_ch || v.puissanceDin} ch` : null, v.puissanceFiscale ? `${v.puissanceFiscale} CV` : null, mot.couple_nm ? `${mot.couple_nm} Nm` : null].filter(Boolean).join(' · ')],
    ['Boîte', mot.boite || v.boite],
    ['1re mise en circulation', v.dateMiseEnCirculation ? new Date(v.dateMiseEnCirculation).toLocaleDateString('fr-FR') : v.annee],
    ['Carrosserie', v.carrosserie],
    ['Norme / Crit’Air', [mot.norme_euro, mot.crit_air && `Crit’Air ${mot.crit_air}`].filter(Boolean).join(' · ')],
    ['Conso. mixte', mot.conso_mixte_l100 ? `${mot.conso_mixte_l100} L/100 km` : null],
    ['CO₂', v.co2 ? `${v.co2} g/km` : null],
    ['Prix neuf', v.prixNeuf ? `${eur(v.prixNeuf)} (SRA)` : s.prix_neuf_catalogue ? `${eur(s.prix_neuf_catalogue)} (catalogue)` : null],
    ['Type (D.2)', v.tvv],
    ['CNIT', v.cnit],
    ['VIN', v.vin],
    ['Source', v.source],
  ].filter(([, val]) => val);

  $('#vehicle-card').innerHTML = `
    <h2>Le véhicule</h2>
    <p class="v-title">${esc(cap(v.marque))} ${esc(v.modele)} ${v.plaque ? `<span class="muted">· ${esc(v.plaque)}</span>` : ''}</p>
    <p class="v-version">${esc(s.designation || v.version || '')}${s.generation ? ` — ${esc(s.generation)}` : ''}</p>
    <div class="badges">
      ${finition ? `<span class="badge">Finition ${esc(finition)}</span>` : ''}
      <span class="badge ${gt ? 'yes' : 'no'}">GT Line : ${gt ? 'oui' : 'non'}</span>
      ${v.demo ? '<span class="badge">Démo</span>' : ''}
    </div>
    ${s.gt_line_explication ? `<p class="muted">${esc(s.gt_line_explication)}</p>` : ''}
    <dl class="specs">${rows.map(([k, val]) => `<dt>${esc(k)}</dt><dd>${esc(val)}</dd>`).join('')}</dl>`;
}

function renderSheet() {
  const s = state.sheet;
  if (!s) return;
  const eq = (s.equipements_serie || []).slice(0, 30);
  const opts = s.options_courantes || [];
  $('#sheet-card').innerHTML = `
    <h2>Équipements et options</h2>
    ${eq.length ? `<h3>De série sur cette finition</h3><ul>${eq.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="muted">Équipements non trouvés.</p>'}
    ${opts.length ? `<h3>Options courantes sur cette version</h3><ul>${opts.map((o) => `<li>${esc(o.nom)}${o.prix_neuf ? ` <span class="muted">(${eur(o.prix_neuf)} neuf)</span>` : ''}</li>`).join('')}</ul>` : ''}
    <p class="muted">Les options réellement montées sur ta voiture se vérifient avec le VIN (case E de la carte grise) auprès d’un concessionnaire de la marque.</p>
    ${(s.fiabilite || []).length ? `<h3>Points de fiabilité connus</h3><ul>${s.fiabilite.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
    ${s.note ? `<p class="muted">${esc(s.note)}</p>` : ''}`;
}

function renderPricePlaceholder() {
  $('#price-card').innerHTML = '<h2>Prix estimé</h2><p class="muted"><span class="spin"></span> Collecte des annonces en cours…</p>';
  for (const id of ['#regions-card', '#sheet-card', '#chart-card', '#table-card', '#sources-card']) $(id).innerHTML = '';
}

function renderPrice() {
  const e = state.estimate, r = e.resume || {};
  if (r.methode === 'aucune') {
    $('#price-card').innerHTML = '<h2>Prix estimé</h2><p class="error">Pas assez de données pour estimer ce véhicule. Élargis les régions ou les sources.</p>';
    return;
  }
  const conf = { haute: ['var(--good)', 'Confiance haute'], moyenne: ['var(--warn)', 'Confiance moyenne'], faible: ['var(--bad)', 'Confiance faible'] }[e.confiance];
  const methode = { annonces: `${e.comparables} annonces comparables${e.annoncesEcartees ? ` (${e.annoncesEcartees} écartées)` : ''}`, cotes: 'cotes publiées (trop peu d’annonces)', theorique: 'décote théorique seulement (aucune annonce exploitable)' }[r.methode];
  $('#price-card').innerHTML = `
    <h2>Prix estimé — ${esc(e.regionNom)}</h2>
    <div class="eyebrow">Prix de vente réaliste entre particuliers</div>
    <div class="big">${eur(r.prixVenteRealiste)}</div>
    <div class="range">fourchette ${eur(r.fourchetteBasse)} – ${eur(r.fourchetteHaute)}</div>
    <div class="tiles">
      <div class="tile"><div class="t">Prix d’annonce du marché</div><div class="v">${eur(r.prixAnnonceMarche)}</div><div class="s">ce que demandent les particuliers</div></div>
      <div class="tile"><div class="t">Prix chez un pro</div><div class="v">${eur(r.prixAnnoncePro)}</div><div class="s">avec garantie, préparé</div></div>
      <div class="tile"><div class="t">Reprise estimée</div><div class="v">${eur(r.repriseEstimee)}</div><div class="s">si tu vends à un pro</div></div>
      ${r.coteTheorique ? `<div class="tile"><div class="t">Cote théorique</div><div class="v">${eur(r.coteTheorique)}</div><div class="s">décote depuis le prix neuf</div></div>` : ''}
      ${e.cotesPubliees?.length ? e.cotesPubliees.slice(0, 2).map((c) => `<div class="tile"><div class="t">Cote ${esc(c.source)}</div><div class="v">${eur(c.valeur)}</div><div class="s">${esc(c.note || '')}</div></div>`).join('') : ''}
    </div>
    <div class="confidence"><span class="dot" style="background:${conf[0]}"></span>${conf[1]} · ${esc(methode)}${e.dispersionPct ? ` · dispersion ±${e.dispersionPct} %` : ''}</div>
    ${r.decoteParAn != null ? `<p class="facts">Sur ce marché : −${r.decoteParAn} % par an, −${r.decotePar10000km} % par 10 000 km, les pros affichent +${r.primePro} %${r.primeFinition != null ? `, même finition : ${r.primeFinition > 0 ? '+' : ''}${r.primeFinition} %` : ''}. État retenu : ${esc(e.hypotheses.etat)}.</p>` : ''}
    ${e.demo ? '<p class="banner"><b>Données simulées</b> (mode démo) : ces prix ne reflètent pas le marché réel.</p>' : ''}`;
}

function renderRegions() {
  const e = state.estimate;
  const regs = (e.regions || []).filter((r) => r.prixAnnonce);
  if (!regs.length) { $('#regions-card').innerHTML = '<h2>Par région</h2><p class="muted">Pas assez d’annonces localisées pour comparer les régions.</p>'; return; }
  const maxAbs = Math.max(2, ...regs.map((r) => Math.abs(r.ecartPct)));
  $('#regions-card').innerHTML = `
    <h2>Ce que vaut la voiture selon la région</h2>
    <p class="muted">Prix d’annonce particulier estimé pour ta voiture dans chaque région, et écart avec la moyenne nationale${e.demo ? ' (données simulées)' : ''}. Moins de 3 annonces : indicatif (barre pâle).</p>
    <div class="bars">${regs.map((r) => {
      const w = (Math.abs(r.ecartPct) / maxAbs) * 50;
      return `
      <div class="bar-row ${r.id === e.region ? 'me' : ''} ${r.n < 3 ? 'thin' : ''}" data-tip="${esc(`${r.nom} : ${eur(r.prixAnnonce)} — ${r.ecartPct > 0 ? '+' : ''}${r.ecartPct} % vs moyenne, ${r.n} annonce${r.n > 1 ? 's' : ''}`)}">
        <span class="bar-label">${esc(r.nom)}</span>
        <span class="bar-track"><span class="bar ${r.ecartPct >= 0 ? 'pos' : 'neg'}" style="width:${Math.max(0.5, w)}%"></span></span>
        <span class="bar-val">${eur(r.prixAnnonce)}<span class="bar-sub">${r.ecartPct > 0 ? '+' : ''}${r.ecartPct} % · ${r.n} ann.</span></span>
      </div>`;
    }).join('')}
    </div>
    ${regs.length < 2 ? '<p class="muted">Coche d’autres régions dans « Comparer » pour voir les écarts.</p>' : ''}`;
  bindTips($('#regions-card'));
}

function renderChart() {
  const e = state.estimate;
  const pts = e.points || [];
  if (!pts.length) { $('#chart-card').innerHTML = ''; return; }
  const W = 1000, H = 420, m = { l: 72, r: 24, t: 16, b: 44 };
  const target = { km: e.km, prix: e.resume.prixAnnonceMarche };
  const xs = [...pts.map((p) => p.km), target.km], ys = [...pts.map((p) => p.prix), target.prix || 0].filter(Boolean);
  const x0 = 0, x1 = niceMax(Math.max(1000, ...xs) * 1.05);
  const y0 = Math.max(0, niceFloor(Math.min(...ys) * 0.9)), y1 = niceMax(Math.max(...ys) * 1.05);
  const X = (v) => m.l + ((v - x0) / (x1 - x0)) * (W - m.l - m.r);
  const Y = (v) => H - m.b - ((v - y0) / (y1 - y0)) * (H - m.t - m.b);
  const xt = ticks(x0, x1, 6), yt = ticks(y0, y1, 5);
  const color = (p) => (p.vendeur === 'pro' ? 'var(--series-2)' : p.vendeur === 'particulier' ? 'var(--series-1)' : 'var(--neutral-mark)');
  const curve = (e.courbe || []).map((c, i) => `${i ? 'L' : 'M'}${X(c.km).toFixed(1)},${Y(c.prix).toFixed(1)}`).join('');

  const svg = `
  <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Prix des annonces selon le kilométrage">
    <g class="grid">${yt.map((t) => `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(t)}" y2="${Y(t)}"/>`).join('')}</g>
    <g class="axis">
      ${yt.map((t) => `<text x="${m.l - 10}" y="${Y(t) + 4}" text-anchor="end">${(t / 1000).toLocaleString('fr-FR')} k€</text>`).join('')}
      ${xt.map((t) => `<text x="${X(t)}" y="${H - m.b + 22}" text-anchor="middle">${(t / 1000).toLocaleString('fr-FR')} k km</text>`).join('')}
    </g>
    ${curve ? `<path d="${curve}" fill="none" stroke="var(--text-secondary)" stroke-width="2" stroke-dasharray="6 5"/>` : ''}
    ${pts.map((p, i) => `
      <g class="pt" data-i="${i}">
        <circle cx="${X(p.km)}" cy="${Y(p.prix)}" r="12" fill="transparent"/>
        <circle cx="${X(p.km)}" cy="${Y(p.prix)}" r="5" fill="${p.ecartee ? 'none' : color(p)}" stroke="${p.ecartee ? 'var(--neutral-mark)' : 'var(--surface-1)'}" stroke-width="2"/>
      </g>`).join('')}
    ${target.prix ? `
      <g data-tip="${esc(`Ta voiture : ${kmf(target.km)}, prix d’annonce estimé ${eur(target.prix)}`)}">
        <rect x="${X(target.km) - 8}" y="${Y(target.prix) - 8}" width="16" height="16" transform="rotate(45 ${X(target.km)} ${Y(target.prix)})" fill="var(--text-primary)" stroke="var(--surface-1)" stroke-width="2"/>
        <text x="${X(target.km) + 14}" y="${Y(target.prix) - 12}" fill="var(--text-primary)" font-size="13" font-weight="700" stroke="var(--surface-1)" stroke-width="4" paint-order="stroke">Ta voiture</text>
      </g>` : ''}
  </svg>`;

  $('#chart-card').innerHTML = `
    <div class="chart-head">
      <h2>Annonces : prix selon le kilométrage${e.demo ? ' (données simulées)' : ''}</h2>
      <div class="legend">
        <span><i style="background:var(--series-1)"></i>Particulier</span>
        <span><i style="background:var(--series-2)"></i>Professionnel</span>
        <span><i style="background:var(--neutral-mark)"></i>Vendeur inconnu</span>
        <span><i class="ring"></i>Écartée (aberrante)</span>
        <span><i class="line"></i>Modèle, même âge</span>
        <span><i class="diamond"></i>Ta voiture</span>
      </div>
    </div>
    ${svg}
    <p class="muted">Clique sur un point pour ouvrir l’annonce. Les années diffèrent : la courbe en pointillés ramène tout à l’âge de ta voiture.</p>`;

  $('#chart-card').querySelectorAll('.pt').forEach((g) => {
    const p = pts[g.dataset.i];
    g.dataset.tip = `${p.titre || p.source}\n${eur(p.prix)} · ${kmf(p.km)} · ${p.annee}\n${p.finition || 'finition ?'} · ${p.vendeur} · ${p.ville || p.departement || ''}${p.ecartee ? '\nÉcartée du calcul' : ''}`;
    g.addEventListener('click', () => safeUrl(p.url) && window.open(p.url, '_blank', 'noopener'));
  });
  bindTips($('#chart-card'));
}

function renderTable() {
  const e = state.estimate;
  const pts = [...(e.points || [])];
  if (!pts.length) { $('#table-card').innerHTML = ''; return; }
  let sortKey = 'prix', dir = 1, all = pts.length <= 15;
  const regName = Object.fromEntries(CONFIG.regions.map((r) => [r.id, r.nom]));
  const draw = () => {
    pts.sort((a, b) => (a[sortKey] > b[sortKey] ? dir : a[sortKey] < b[sortKey] ? -dir : 0));
    const th = (k, label, num) => `<th data-k="${k}" class="${num ? 'num' : ''}">${label}${sortKey === k ? (dir > 0 ? ' ↑' : ' ↓') : ''}</th>`;
    $('#table-card').innerHTML = `
      <h2>Toutes les annonces trouvées (${pts.length})</h2>
      <div class="table-wrap"><table>
        <thead><tr>${th('source', 'Source')}${th('prix', 'Prix', 1)}${th('km', 'Km', 1)}${th('annee', 'Année', 1)}${th('finition', 'Finition')}${th('vendeur', 'Vendeur')}${th('region', 'Lieu')}<th></th></tr></thead>
        <tbody>${(all ? pts : pts.slice(0, 15)).map((p) => `
          <tr class="${p.ecartee ? 'out' : ''}">
            <td>${esc(p.source)}</td><td class="num">${eur(p.prix)}</td><td class="num">${kmf(p.km)}</td><td class="num">${p.annee}</td>
            <td>${esc(p.finition || '—')}${p.memeFinition ? ' ✓' : ''}</td><td>${esc(p.vendeur)}</td>
            <td>${esc([p.ville, p.departement && `(${p.departement})`].filter(Boolean).join(' ') || regName[p.region] || '—')}</td>
            <td>${safeUrl(p.url) && !e.demo ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">voir</a>` : ''}</td>
          </tr>`).join('')}
        </tbody>
      </table></div>
      ${all ? '' : `<button class="showall" type="button">Afficher les ${pts.length} annonces</button>`}`;
    $('#table-card .showall')?.addEventListener('click', () => { all = true; draw(); });
    $('#table-card').querySelectorAll('th[data-k]').forEach((h) => h.addEventListener('click', () => {
      dir = sortKey === h.dataset.k ? -dir : 1; sortKey = h.dataset.k; draw();
    }));
  };
  draw();
}

function renderAdvice() {
  const a = state.advice;
  if (!a) return;
  const list = (title, arr) => (arr?.length ? `<div><h3>${title}</h3><ul>${arr.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : '');
  $('#advice-card').hidden = false;
  $('#advice-card').innerHTML = `
    <h2>Recommandations de l’IA</h2>
    <p>${esc(a.resume || '')}</p>
    <p>Attractivité : <span class="pill">${esc(a.attractivite || '—')}</span> · Annonce conseillée : <span class="pill">${eur(a.prix_annonce_conseille)}</span> · Ne pas descendre sous : <span class="pill">${eur(a.prix_plancher)}</span></p>
    <div class="advice-grid">
      ${list('Pourquoi elle se vend', a.pourquoi_recherche)}
      ${list('Ce qui fait baisser le prix', a.points_faibles)}
      ${list('Versions les plus recherchées', a.versions_plus_recherchees)}
      ${list('Conseils pour vendre', a.conseils_vente)}
      ${list('Où et quand', [a.meilleur_canal, a.meilleure_region, a.timing].filter(Boolean))}
    </div>`;
}

function renderSources() {
  const all = [...(state.estimate?.sources || []), ...(state.sheet?.sources || []), ...(state.advice?.sources || [])];
  const m = new Map();
  for (const s of all) if (safeUrl(s.url) && !m.has(s.url)) m.set(s.url, s);
  const list = [...m.values()].slice(0, 80);
  $('#sources-card').innerHTML = list.length
    ? `<h2>Sources consultées (${list.length})</h2><ul class="src">${list.map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title || s.url)}</a></li>`).join('')}</ul>`
    : '';
}

// ---------------------------------------------------------------- utilitaires graphiques
function niceStep(range, n) {
  if (!(range > 0)) return 1;
  const raw = range / n, p = 10 ** Math.floor(Math.log10(raw)), f = raw / p;
  return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
}
function ticks(a, b, n) { const s = niceStep(b - a, n); const out = []; for (let v = Math.ceil(a / s) * s; v <= b + 1e-9; v += s) out.push(v); return out; }
function niceMax(v) { const s = niceStep(v, 5); return Math.ceil(v / s) * s; }
function niceFloor(v) { const s = niceStep(v, 5); return Math.floor(v / s) * s; }

function bindTips(root) {
  const tip = $('#tooltip');
  root.querySelectorAll('[data-tip]').forEach((el) => {
    el.addEventListener('pointermove', (ev) => {
      tip.hidden = false;
      tip.innerHTML = esc(el.dataset.tip).replace(/\n/g, '<br>');
      const x = Math.min(ev.clientX + 14, window.innerWidth - tip.offsetWidth - 8);
      tip.style.left = `${x}px`;
      tip.style.top = `${ev.clientY + 14}px`;
    });
    el.addEventListener('pointerleave', () => (tip.hidden = true));
  });
}
