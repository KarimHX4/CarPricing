import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'carpricing-'));
process.env.SETTINGS_FILE = join(dir, 'settings.json');
process.env.TAVILY_API_KEY = 'tvly-depuis-le-fichier-env';
delete process.env.GEMINI_API_KEY;
const { loadSettings, saveSettings, publicSettings } = await import('../server/settings.js');
loadSettings();

test('les clés saisies dans la page sont appliquées, masquées et enregistrées', () => {
  const { warnings } = saveSettings({ GEMINI_API_KEY: '  AIzaSyABCDEFGHIJKLMNOPQRSTUV1234  ' });
  assert.equal(warnings.length, 0);
  assert.equal(process.env.GEMINI_API_KEY, 'AIzaSyABCDEFGHIJKLMNOPQRSTUV1234');
  const pub = publicSettings();
  assert.equal(pub.GEMINI_API_KEY.set, true);
  assert.equal(pub.GEMINI_API_KEY.source, 'page');
  assert.ok(!pub.GEMINI_API_KEY.value.includes('ABCDEFGHIJ'), 'la clé ne doit jamais repartir en clair');
  assert.equal(JSON.parse(readFileSync(process.env.SETTINGS_FILE, 'utf8')).GEMINI_API_KEY, 'AIzaSyABCDEFGHIJKLMNOPQRSTUV1234');
});

test('effacer revient à la valeur du .env', () => {
  saveSettings({ TAVILY_API_KEY: 'tvly-saisie-dans-la-page' });
  assert.equal(process.env.TAVILY_API_KEY, 'tvly-saisie-dans-la-page');
  saveSettings({ TAVILY_API_KEY: '' });
  assert.equal(process.env.TAVILY_API_KEY, 'tvly-depuis-le-fichier-env');
  assert.equal(publicSettings().TAVILY_API_KEY.source, 'fichier .env');
});

test('valeurs refusées ou signalées', () => {
  assert.throws(() => saveSettings({ GEMINI_API_KEY: 'clé avec espace' }));
  assert.throws(() => saveSettings({ SEARCH_PROVIDER: 'bing' }));
  assert.equal(saveSettings({ TAVILY_API_KEY: 'pas-une-cle-tavily' }).warnings.length, 1);
  saveSettings({ NIMPORTE: 'quoi' });
  assert.equal(process.env.NIMPORTE, undefined);
});
