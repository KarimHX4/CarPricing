// Petit cache disque (data/cache) pour ne pas repayer les recherches identiques.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'cache');

export async function cached(keyParts, ttlHours, compute) {
  if (process.env.CACHE_DISABLED === '1') return compute();
  const key = createHash('sha1').update(JSON.stringify(keyParts)).digest('hex');
  const file = join(DIR, `${key}.json`);
  try {
    const { savedAt, value } = JSON.parse(await readFile(file, 'utf8'));
    if (Date.now() - savedAt < ttlHours * 3600e3) return value;
  } catch { /* pas en cache */ }
  const value = await compute();
  try {
    await mkdir(DIR, { recursive: true });
    await writeFile(file, JSON.stringify({ savedAt: Date.now(), keyParts, value }));
  } catch { /* cache best-effort */ }
  return value;
}
