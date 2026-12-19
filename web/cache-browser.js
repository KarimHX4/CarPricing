// Cache de la version en ligne : localStorage du navigateur (remplace server/cache.js).
const PREFIX = 'carpricing.cache.';

function hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16);
}

export async function cached(keyParts, ttlHours, compute) {
  const key = PREFIX + hash(JSON.stringify(keyParts));
  try {
    const { savedAt, value } = JSON.parse(localStorage.getItem(key) || 'null') || {};
    if (savedAt && Date.now() - savedAt < ttlHours * 3600e3) return value;
  } catch { /* rien en cache */ }
  const value = await compute();
  try {
    localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), value }));
  } catch {
    // Stockage plein : on vide l'ancien cache et on réessaie une fois.
    try {
      Object.keys(localStorage).filter((k) => k.startsWith(PREFIX)).forEach((k) => localStorage.removeItem(k));
      localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), value }));
    } catch { /* tant pis */ }
  }
  return value;
}
