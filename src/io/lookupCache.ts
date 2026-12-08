/**
 * A tiny recent-lookup cache for the PubChem-backed searches and naming.
 *
 * The PWA's service worker already runtime-caches PubChem REST responses,
 * but the app itself cannot see that cache: on a cache miss while offline,
 * `fetch` rejects and the caller can only show a generic network error. This
 * keeps the most recent successful answers in localStorage so the search
 * box and the IUPAC name buttons can still answer previously looked-up
 * molecules (and so a repeat lookup is instant even online).
 *
 * Deliberately small and best-effort: a failed read/write (quota, private
 * mode, corrupt JSON) behaves as a cache miss and never breaks the lookup
 * that was actually requested. Entries expire after 30 days to match the
 * service worker's `pubchem-api` cache policy.
 */
const STORAGE_KEY = "enlacecraft-lookup-cache";
export const MAX_LOOKUP_CACHE_ENTRIES = 60;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

interface CacheEntry {
  value: string;
  savedAt: number;
}

/** Insertion order doubles as recency, the same LRU idiom as a Map-backed
 * cache: a read moves the entry back to the end before trimming. */
let memory: Map<string, CacheEntry> | null = null;

function load(): Map<string, CacheEntry> {
  if (memory) return memory;
  memory = new Map();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return memory;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return memory;
    const cutoff = Date.now() - MAX_AGE_MS;
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const { key, value, savedAt } = item as { key?: unknown; value?: unknown; savedAt?: unknown };
      if (typeof key !== "string" || typeof value !== "string" || typeof savedAt !== "number") continue;
      if (savedAt < cutoff) continue;
      memory.set(key, { value, savedAt });
    }
  } catch {
    // localStorage unavailable or corrupt: start empty, keep working.
  }
  return memory;
}

function persist(): void {
  if (!memory) return;
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify([...memory].map(([key, entry]) => ({ key, ...entry }))),
    );
  } catch {
    // Quota/private mode — the in-memory cache still helps this session.
  }
}

/** Returns a previously cached successful answer, or null on a miss. */
export function readLookupCache(key: string): string | null {
  const cache = load();
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.savedAt > MAX_AGE_MS) {
    cache.delete(key);
    persist();
    return null;
  }
  // Refresh recency.
  cache.delete(key);
  cache.set(key, entry);
  return entry.value;
}

/** Records a successful answer, trimming the oldest entries beyond the cap. */
export function writeLookupCache(key: string, value: string): void {
  const cache = load();
  cache.delete(key);
  cache.set(key, { value, savedAt: Date.now() });
  while (cache.size > MAX_LOOKUP_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  persist();
}

/** Clears both the in-memory and persisted cache (used by tests). */
export function clearLookupCache(): void {
  memory = new Map();
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to clear.
  }
}
