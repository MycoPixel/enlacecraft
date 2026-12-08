// @vitest-environment jsdom
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  clearLookupCache,
  MAX_LOOKUP_CACHE_ENTRIES,
  readLookupCache,
  writeLookupCache,
} from "./lookupCache";

describe("lookupCache", () => {
  beforeEach(() => {
    clearLookupCache();
  });

  test("returns null for a miss", () => {
    expect(readLookupCache("name:caffeine")).toBeNull();
  });

  test("round-trips a successful answer", () => {
    writeLookupCache("name:caffeine", "SDF");
    expect(readLookupCache("name:caffeine")).toBe("SDF");
  });

  test("keeps only the most recent entries", () => {
    for (let i = 0; i < MAX_LOOKUP_CACHE_ENTRIES + 2; i++) {
      writeLookupCache(`name:${i}`, `value-${i}`);
    }
    expect(readLookupCache("name:0")).toBeNull();
    expect(readLookupCache("name:1")).toBeNull();
    expect(readLookupCache("name:2")).toBe("value-2");
  });

  test("a read refreshes recency so a hot entry survives", () => {
    writeLookupCache("hot", "hot-value");
    for (let i = 0; i < MAX_LOOKUP_CACHE_ENTRIES - 1; i++) {
      writeLookupCache(`cold:${i}`, "cold-value");
    }
    expect(readLookupCache("hot")).toBe("hot-value");
    writeLookupCache("newest", "newest-value");
    expect(readLookupCache("hot")).toBe("hot-value");
    expect(readLookupCache("cold:0")).toBeNull();
  });

  test("ignores corrupt persisted data", async () => {
    localStorage.setItem("enlacecraft-lookup-cache", "{not json");
    // A fresh module state re-reads localStorage, unlike the instance already
    // imported at the top of this file (whose memory cache is populated).
    vi.resetModules();
    const fresh = await import("./lookupCache");
    expect(() => fresh.readLookupCache("anything")).not.toThrow();
    expect(fresh.readLookupCache("anything")).toBeNull();
  });

  test("drops entries older than the cache lifetime", () => {
    // Reach into the persisted shape rather than waiting 30 days.
    const old = Date.now() - 31 * 24 * 60 * 60 * 1000;
    localStorage.setItem(
      "enlacecraft-lookup-cache",
      JSON.stringify([{ key: "name:old", value: "stale", savedAt: old }]),
    );
    vi.resetModules();
    return import("./lookupCache").then((fresh) => {
      expect(fresh.readLookupCache("name:old")).toBeNull();
    });
  });
});
