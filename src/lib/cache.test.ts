import { describe, expect, it } from "vitest";
import { getCache } from "./cache";

const HOUR = 60 * 60 * 1000;

describe("getCache", () => {
  it("keeps at most maxEntries, evicting the least recently used", () => {
    const cache = getCache<string>("test-lru", 2);
    cache.set("a", "A");
    cache.set("b", "B");
    // Reading "a" makes "b" the least recently used entry.
    expect(cache.get("a", HOUR)).toBe("A");
    cache.set("c", "C");

    expect(cache.size()).toBe(2);
    expect(cache.get("b", HOUR)).toBeNull();
    expect(cache.get("a", HOUR)).toBe("A");
    expect(cache.get("c", HOUR)).toBe("C");
  });

  it("does not count overwriting a key as a new entry", () => {
    const cache = getCache<number>("test-overwrite", 2);
    cache.set("a", 1);
    cache.set("b", 2);
    cache.set("a", 3);

    expect(cache.size()).toBe(2);
    expect(cache.get("a", HOUR)).toBe(3);
    expect(cache.get("b", HOUR)).toBe(2);
  });
});
