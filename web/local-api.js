// Version en ligne : la page tourne sans serveur. Les appels « /api/… » de la page sont servis
// ici, dans le navigateur, avec la même logique que le serveur local (server/core.js).
import { loadSettings, publicSettings, saveSettings } from './settings-browser.js';
import { getConfig, testService, lookupVehicle, readCg, prepareEstimate, runEstimate } from '../server/core.js';

loadSettings();

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

async function handle(path, method, body) {
  if (path === '/api/config') return json(getConfig({ hebergement: 'web' }));
  if (path === '/api/settings' && method === 'GET') return json(publicSettings());
  if (path === '/api/settings') {
    try { const { warnings } = saveSettings(body); return json({ ok: true, warnings, settings: publicSettings() }); } catch (e) { return json({ error: e.message }, 400); }
  }
  if (path === '/api/settings/test') return json(await testService(body?.service));
  if (path === '/api/vehicle') {
    try { return json(await lookupVehicle(body?.plaque)); } catch (e) { return json({ error: e.message }, 400); }
  }
  if (path === '/api/carte-grise') {
    try { return json(await readCg(body?.image)); } catch (e) { return json({ error: e.message }, 400); }
  }
  if (path === '/api/estimate') {
    const params = prepareEstimate(body);
    if (params.error) return json({ error: params.error }, 400);
    const enc = new TextEncoder();
    let closed = false;
    const stream = new ReadableStream({
      start(ctrl) {
        const send = (event, data) => { if (!closed) ctrl.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)); };
        runEstimate(params, send, () => closed).finally(() => { if (!closed) ctrl.close(); });
      },
      cancel() { closed = true; },
    });
    return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
  }
  return json({ error: 'Route inconnue' }, 404);
}

const nativeFetch = window.fetch.bind(window);
window.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input?.url;
  if (typeof url === 'string' && url.startsWith('/api/')) {
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : undefined;
    return handle(url.split('?')[0], method, body);
  }
  return nativeFetch(input, init);
};
