import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type FakeItem = { slug: string; year: number | null; type?: string; format?: string };

const catalogItem = ({ slug, year, type, format }: FakeItem) => ({
  id: slug.length,
  slug,
  title: slug,
  year,
  authors: [],
  languages: [{ id: 7, name: "Malayalam", code: "ml" }],
  types: type ? [{ id: 0, name: type }] : [],
  formats: format ? [{ id: 0, name: format }] : [],
  cover: `https://kerala-digital-archive.sgp1.digitaloceanspaces.com/large/${slug}.jpg`,
  url: `https://gpura.org/items/${slug}/`,
});

const list = (results: unknown[], total = results.length) => ({ total, page: 1, pages: 1, results });

/** A catalog of five items with ids that differ from the canonical type names. */
const CATALOG: FakeItem[] = [
  { slug: "weekly", year: 1931, type: "Periodical" },
  { slug: "daily", year: 1950, type: "Newspaper" },
  { slug: "novel", year: 1931 },
  { slug: "olas", year: 1820, format: "Palm leaves" },
  { slug: "photo", year: 1960, type: "Photograph" },
];

let requests: URL[];

function routeCatalog(url: URL) {
  if (url.pathname.endsWith("/facets/languages/")) {
    return list([{ id: 7, name: "Malayalam", code: "ml" }]);
  }
  if (url.pathname.endsWith("/facets/types/")) {
    return list([
      { id: 3, name: "Periodical" },
      { id: 4, name: "Newspaper" },
      { id: 5, name: "Photograph" },
    ]);
  }
  if (url.pathname.endsWith("/facets/formats/")) {
    return list([{ id: 9, name: "Palm leaves" }]);
  }
  if (url.pathname.endsWith("/items/")) {
    // Filtered queries answer with a single page claiming a larger total, as a real filtered page would.
    if (url.searchParams.has("type")) return list([catalogItem(CATALOG[0])], 42);
    return list(CATALOG.map(catalogItem));
  }
  throw new Error(`Unexpected request ${url}`);
}

async function loadAdapter() {
  // Fresh modules give each test empty taxonomy and index caches.
  vi.resetModules();
  const { GpuraCatalogAdapter } = await import("./GpuraCatalogAdapter");
  return new GpuraCatalogAdapter();
}

beforeEach(() => {
  requests = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      requests.push(url);
      return Response.json(routeCatalog(url));
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GpuraCatalogAdapter.search", () => {
  it("sends filters the API can express as catalog ids and trusts its total", async () => {
    const adapter = await loadAdapter();

    const response = await adapter.search({
      filters: { languages: ["ml"], types: ["periodical"], periods: ["1900–1947"] },
    });

    const itemsRequest = requests.find((url) => url.pathname.endsWith("/items/"))!;
    expect(itemsRequest.searchParams.getAll("language")).toEqual(["7"]);
    expect(itemsRequest.searchParams.getAll("type")).toEqual(["3"]);
    expect(itemsRequest.searchParams.get("from")).toBe("1900");
    expect(itemsRequest.searchParams.get("to")).toBe("1947");
    expect(response.total).toBe(42);
  });

  it("selects manuscripts by format rather than type", async () => {
    const adapter = await loadAdapter();

    await adapter.search({ filters: { types: ["manuscript"] } });

    const itemsRequest = requests.find((url) => url.pathname.endsWith("/items/"))!;
    expect(itemsRequest.searchParams.getAll("format")).toEqual(["9"]);
    expect(itemsRequest.searchParams.has("type")).toBe(false);
  });

  it("filters the full index when types are combined, since the API would AND them", async () => {
    const adapter = await loadAdapter();

    const response = await adapter.search({ filters: { types: ["periodical", "newspaper"] } });

    expect(response.items.map((item) => item.id)).toEqual(["weekly", "daily"]);
    expect(response.total).toBe(2);
    // Covers are served from the bucket's CDN endpoint rather than the bucket itself.
    expect(response.items[0].thumbnailUrl).toBe(
      "https://kerala-digital-archive.sgp1.cdn.digitaloceanspaces.com/large/weekly.jpg"
    );
    expect(requests.some((url) => url.searchParams.has("type"))).toBe(false);
  });

  it("treats items without another canonical type as books", async () => {
    const adapter = await loadAdapter();

    const response = await adapter.search({ filters: { types: ["book"], periods: ["1900–1947"] } });

    expect(response.items.map((item) => item.id)).toEqual(["novel"]);
  });

  it("matches any of several periods", async () => {
    const adapter = await loadAdapter();

    const response = await adapter.search({ filters: { periods: ["Before 1900", "1948–1955"] } });

    expect(response.items.map((item) => item.id)).toEqual(["daily", "olas"]);
  });

  it("returns nothing without requesting items for a language the catalog lacks", async () => {
    const adapter = await loadAdapter();

    const response = await adapter.search({ filters: { languages: ["xx"] } });

    expect(response).toMatchObject({ items: [], total: 0 });
    expect(requests.some((url) => url.pathname.endsWith("/items/"))).toBe(false);
  });
});
