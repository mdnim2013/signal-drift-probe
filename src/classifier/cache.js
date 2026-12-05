import fs from 'fs';
import path from 'path';

const CACHE_DIR = path.resolve(process.cwd(), '.cache');
const CACHE_FILE = path.join(CACHE_DIR, 'entity-cache.json');
const TTL_MS = Math.max(1, parseInt(process.env.CACHE_TTL_DAYS || '7', 10) || 7) * 86400 * 1000;

let memStore = null;

function loadStore() {
  if (memStore) return memStore;
  try {
    if (fs.existsSync(CACHE_FILE)) {
      memStore = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')) || {};
    } else {
      memStore = {};
    }
  } catch {
    memStore = {};
  }
  return memStore;
}

export function getCachedEntity(key) {
  const store = loadStore();
  const entry = store[key];
  if (!entry) return null;
  if (Date.now() - (entry.ts || 0) > TTL_MS) {
    delete store[key];
    return null;
  }
  return entry.val;
}

export function setCachedEntity(key, val) {
  const store = loadStore();
  store[key] = { ts: Date.now(), val };
}

export function flushCache() {
  if (!memStore) return;
  try {
    if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });
    // Prune expired before writing
    const now = Date.now();
    for (const k of Object.keys(memStore)) {
      if (now - (memStore[k].ts || 0) > TTL_MS) delete memStore[k];
    }
    fs.writeFileSync(CACHE_FILE, JSON.stringify(memStore), 'utf8');
  } catch {
    // Non-fatal in read-only environments
  }
}
