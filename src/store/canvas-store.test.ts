import { afterEach, describe, expect, it, vi } from "vitest";
import { useCanvasStore } from "./canvas-store";

const item = (id: string) => ({
  id,
  title: id,
  year: null,
  language: null,
  type: null,
  collection: null,
  thumbnailUrl: `https://example.org/${id}.jpg`,
  sourceUrl: `https://gpura.org/items/${id}/`,
});

afterEach(() => {
  vi.unstubAllGlobals();
  useCanvasStore.getState().clearSearch();
});

describe("performSearch", () => {
  it("keeps the newest query's results when an older response arrives last", async () => {
    let releaseOld!: () => void;
    const oldResponseSent = new Promise<void>((resolve) => (releaseOld = resolve));

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const q = new URL(input, "http://localhost").searchParams.get("q");
        if (q === "old") await oldResponseSent;
        return Response.json({ items: [item(`${q}-result`)], total: 1 });
      })
    );

    const { performSearch } = useCanvasStore.getState();
    const oldSearch = performSearch("old");
    const newSearch = performSearch("new");
    await newSearch;
    releaseOld();
    await oldSearch;

    const state = useCanvasStore.getState();
    expect(state.query).toBe("new");
    expect(state.search.results.map((result) => result.id)).toEqual(["new-result"]);
  });

  it("ignores a response that arrives after the search was cleared", async () => {
    let release!: () => void;
    const responseSent = new Promise<void>((resolve) => (release = resolve));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        await responseSent;
        return Response.json({ items: [item("late")], total: 1 });
      })
    );

    const search = useCanvasStore.getState().performSearch("late");
    useCanvasStore.getState().clearSearch();
    release();
    await search;

    const state = useCanvasStore.getState();
    expect(state.isSearchMode).toBe(false);
    expect(state.search.results).toEqual([]);
  });
});
