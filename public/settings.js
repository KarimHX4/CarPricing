// Fenêtre « Réglages & clés » : saisie, test et enregistrement des clés API.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let onChangeCb = () => {};
let current = null;

export function initSettings({ onChange }) {
  onChangeCb = onChange;
  const dlg = $('#settings');

  $('#open-settings').addEventListener('click', () => openSettings());
  dlg.addEventListener('close', () => { $('#settings-msg').textContent = ''; });

  dlg.querySelectorAll('.svc').forEach((svc) => {
    const input = svc.querySelector('[data-field]');
    svc.querySelector('.show')?.addEventListener('click', () => {
      input.type = input.type === 'password' ? 'text' : 'password';
    });
    svc.querySelector('.clear').addEventListener('click', async () => {
      input.value = '';
      await save({ [input.dataset.field]: '' }, `${label(svc)} effacée.`);
    });
    svc.querySelector('.test').addEventListener('click', () => test(svc));
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); test(svc); } });
  });
  dlg.querySelectorAll('select[data-field]').forEach((sel) => sel.addEventListener('change', () => save({ [sel.dataset.field]: sel.value }, 'Réglage enregistré.')));
  $('#settings-save').addEventListener('click', async () => {
    const patch = typed();
    if (!Object.keys(patch).length) { $('#settings-msg').textContent = 'Rien de nouveau à enregistrer.'; return; }
    await save(patch, 'Enregistré.');
  });
}

const label = (svc) => svc.querySelector('h3').textContent.replace(/^\d\s*/, '').split('—')[0].trim();

function typed() {
  const patch = {};
  document.querySelectorAll('#settings input[data-field]').forEach((i) => { if (i.value.trim()) patch[i.dataset.field] = i.value.trim(); });
  return patch;
}

export async function openSettings(focusSvc) {
  const dlg = $('#settings');
  await refresh();
  if (!dlg.open) dlg.showModal();
  const web = document.body.dataset.hebergement === 'web';
  const target = focusSvc ? dlg.querySelector(`.svc[data-svc="${focusSvc}"]`) : [...dlg.querySelectorAll(web ? '.svc' : '.svc:not([data-optional])')].find((s) => !current?.[s.dataset.key]?.set);
  if (web) dlg.querySelector('.svc[data-svc="tavily"] .tuto-more')?.setAttribute('open', '');
  const first = dlg.querySelector('.svc');
  if (target) {
    target.closest('details')?.setAttribute('open', '');
    if (target === first) dlg.querySelector('.dlg-body').scrollTop = 0;
    else target.scrollIntoView({ block: 'start' });
    target.querySelector('input')?.focus({ preventScroll: target === first });
  }
}

async function refresh() {
  const res = await fetch('/api/settings');
  if (!res.ok) {
    $('#settings-msg').textContent = (await res.json().catch(() => ({}))).error || 'Réglages indisponibles.';
    return;
  }
  current = await res.json();
  render();
}

function render() {
  document.querySelectorAll('#settings .svc').forEach((svc) => {
    const st = current[svc.dataset.key] || {};
    const el = svc.querySelector('.svc-status');
    el.className = `svc-status ${st.set ? 'ok' : 'missing'}`;
    const optional = svc.dataset.optional === '1' && document.body.dataset.hebergement !== 'web';
    el.className = `svc-status ${st.set || optional ? 'ok' : 'missing'}`;
    el.textContent = st.set ? `✓ configurée (${st.value}, via ${st.source})` : optional ? '✓ sans compte (~30 recherches / heure)' : 'Pas encore configurée';
    svc.classList.toggle('done', !!st.set || optional);
  });
  document.querySelectorAll('#settings select[data-field]').forEach((sel) => {
    sel.value = current[sel.dataset.field]?.value || '';
  });
}

async function save(patch, okMsg) {
  const msg = $('#settings-msg');
  msg.className = 'hint';
  msg.textContent = 'Enregistrement…';
  const res = await fetch('/api/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { msg.className = 'hint err'; msg.textContent = data.error || 'Échec de l’enregistrement.'; return false; }
  current = data.settings;
  for (const k of Object.keys(patch)) {
    const i = document.querySelector(`#settings input[data-field="${k}"]`);
    if (i) { i.value = ''; i.type = i.dataset.field === 'REGCHECK_USERNAME' ? 'text' : 'password'; }
  }
  render();
  msg.className = data.warnings?.length ? 'hint warn' : 'hint ok';
  msg.textContent = [okMsg, ...(data.warnings || [])].join(' ');
  onChangeCb();
  return true;
}

async function test(svc) {
  const input = svc.querySelector('[data-field]');
  const out = svc.querySelector('.test-result');
  const btn = svc.querySelector('.test');
  if (input.value.trim() && !(await save({ [input.dataset.field]: input.value.trim() }, 'Clé enregistrée.'))) return;
  if (!current?.[svc.dataset.key]?.set && (svc.dataset.optional !== '1' || document.body.dataset.hebergement === 'web')) { out.className = 'test-result err'; out.textContent = 'Colle d’abord la clé dans le champ.'; return; }
  btn.disabled = true;
  out.className = 'test-result';
  out.innerHTML = '<span class="spin"></span> Test en cours…';
  try {
    const r = await (await fetch('/api/settings/test', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ service: svc.dataset.svc }) })).json();
    out.className = `test-result ${r.ok ? 'ok' : 'err'}`;
    out.textContent = r.ok ? `✓ Ça marche : ${r.detail}.` : `✕ ${r.error}`;
  } catch (e) {
    out.className = 'test-result err';
    out.textContent = `✕ ${e.message}`;
  } finally {
    btn.disabled = false;
  }
}

export { esc };
