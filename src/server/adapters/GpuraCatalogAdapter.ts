import type {
  ArchiveItem,
  DocumentSource,
  Facets,
  ItemDetail,
  MediaFile,
  SearchFilters,
  SearchRequest,
  SearchResponse,
  TileRequest,
} from "@/lib/types";
import { TIME_RANGES } from "@/lib/types";
import { getCache, CACHE_TTL } from "@/lib/cache";
import { toCdnUrl } from "@/lib/covers";
import type { DataAdapter } from "./DataAdapter";

/**
 * Adapter for gpura.org's public catalog API, documented at https://gpura.org/api-mcp/.
 * Items are identified by their catalog slug, which is what the detail endpoint accepts.
 */
const API_BASE = `${(process.env.GPURA_BASE_URL || "https://gpura.org").replace(/\/+$/, "")}/api/catalog`;
const MAX_PER_PAGE = 100;
const TILE_PAGE_SIZE = 50;
const INDEX_CONCURRENCY = 4;
/** Per attempt, so one hung connection is retried instead of holding the request open. */
const FETCH_TIMEOUT_MS = 10_000;

/**
 * Catalog type and format names that map to the app's canonical types.
 * Items matching none of them are books.
 */
const CANONICAL_TYPE_BY_NAME: Record<string, string> = {
  periodical: "periodical",
  newspaper: "newspaper",
  manuscript: "manuscript",
  "palm leaves": "manuscript",
  map: "map",
  image: "image",
  photograph: "image",
  audio: "audio",
  video: "video",
};

type Ref = { id: number; name: string };

type CatalogItem = {
  id: number;
  slug: string;
  title: string;
  alternate_title?: string;
  year: number | null;
  authors: Ref[];
  languages: (Ref & { code: string })[];
  types: Ref[];
  formats: Ref[];
  cover?: string | null;
  url: string;
};

type CatalogItemDetail = CatalogItem & {
  abstract?: string;
  license?: string;
  organizations: (Ref & { role: string })[];
  subjects: Ref[];
  collections: { id: number; title: string }[];
  files: { format: string; size: number; url: string }[];
  iiif: { title: string; manifest: string }[];
};

type CatalogList<T> = {
  total: number;
  page: number;
  pages: number;
  results: T[];
};

type Taxonomy = {
  languageIds: Map<string, number>;
  /** Facet parameters that select each canonical type, e.g. manuscript -> format=1&format=2. */
  typeParams: Map<string, [facet: "type" | "format", id: number][]>;
};

/**
 * A catalog query for some filters. `exact` is false when the API cannot express every
 * filter, so results still need applyFilters. `null` means nothing can match.
 */
type CatalogQuery = { params: URLSearchParams; exact: boolean } | null;

const taxonomyCache = getCache<Taxonomy>("gpura-taxonomy", 1);
const indexCache = getCache<ArchiveItem[]>("gpura-index", 1);
const tilePagesCache = getCache<number>("gpura-tile-pages");
let taxonomyPromise: Promise<Taxonomy> | null = null;
let indexPromise: Promise<ArchiveItem[]> | null = null;

class NotFoundError extends Error {}

class ClientError extends Error {}

async function fetchJson<T>(path: string, params?: URLSearchParams, attempts = 5): Promise<T> {
  const url = `${API_BASE}${path}${params?.size ? `?${params}` : ""}`;

  for (let attempt = 1; ; attempt += 1) {
    let retryAfterMs: number | null = null;
    try {
      const response = await fetch(url, {
        headers: { Accept: "application/json" },
        next: { revalidate: 300 },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (response.status === 404) {
        throw new NotFoundError(`Not found: ${url}`);
      }
      if (!response.ok) {
        const message = `gpura catalog API error: ${response.status} for ${url}`;
        // Only rate limits and server errors are worth retrying.
        if (response.status !== 429 && response.status < 500) throw new ClientError(message);
        const retryAfter = Number(response.headers.get("retry-after"));
        if (retryAfter > 0) retryAfterMs = Math.min(retryAfter * 1000, 10_000);
        throw new Error(message);
      }
      return (await response.json()) as T;
    } catch (error) {
      if (error instanceof NotFoundError || error instanceof ClientError || attempt >= attempts) {
        throw error;
      }
      // Back off 0.5s, 2s, 4.5s, 8s so a brief upstream outage does not fail a build.
      const delay = retryAfterMs ?? Math.min(attempt * attempt * 500, 8_000);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

function canonicalType(item: CatalogItem): string {
  for (const ref of [...item.formats, ...item.types]) {
    const type = CANONICAL_TYPE_BY_NAME[ref.name.toLowerCase()];
    if (type) return type;
  }
  return "book";
}

function toArchiveItem(item: CatalogItem): ArchiveItem {
  return {
    id: item.slug,
    title: item.title || item.alternate_title || "Untitled",
    year: item.year,
    language: item.languages[0]?.code ?? null,
    type: canonicalType(item),
    collection: null,
    authors: item.authors.length > 0 ? item.authors.map((author) => author.name) : undefined,
    thumbnailUrl: item.cover ? toCdnUrl(item.cover) : null,
    sourceUrl: item.url,
  };
}

function toItemDetail(item: CatalogItemDetail): ItemDetail {
  const publishers = item.organizations
    .filter((org) => org.role === "publisher")
    .map((org) => org.name);
  const media: MediaFile[] = [
    ...item.iiif.map((entry, index) => ({
      id: `iiif-${index}`,
      type: "iiif" as const,
      url: entry.manifest,
      title: entry.title,
    })),
    ...item.files.map((file, index) => ({
      id: `file-${index}`,
      type: file.format === "pdf" ? ("pdf" as const) : ("other" as const),
      url: file.url,
      mimeType: file.format === "pdf" ? "application/pdf" : null,
    })),
  ];
  const pdf = item.files.find((file) => file.format === "pdf");
  const documentSource: DocumentSource | null = item.iiif[0]
    ? { type: "iiif", url: item.iiif[0].manifest }
    : pdf
      ? { type: "pdf", url: pdf.url }
      : null;

  return {
    ...toArchiveItem(item),
    collection: item.collections[0]?.title ?? null,
    description: item.abstract || null,
    subjects: item.subjects.length > 0 ? item.subjects.map((subject) => subject.name) : undefined,
    publisher: publishers.length > 0 ? [...new Set(publishers)].join(", ") : null,
    rights: item.license || null,
    fullImageUrl: item.cover ? toCdnUrl(item.cover) : null,
    media: media.length > 0 ? media : undefined,
    documentSource,
  };
}

async function getTaxonomy(): Promise<Taxonomy> {
  const cached = taxonomyCache.get("all", CACHE_TTL.DEFAULT);
  if (cached) return cached;

  taxonomyPromise ??= (async () => {
    const perPage = new URLSearchParams({ per_page: String(MAX_PER_PAGE) });
    const [languages, types, formats] = await Promise.all([
      fetchJson<CatalogList<Ref & { code: string }>>("/facets/languages/", perPage),
      fetchJson<CatalogList<Ref>>("/facets/types/", perPage),
      fetchJson<CatalogList<Ref>>("/facets/formats/", perPage),
    ]);

    const typeParams: Taxonomy["typeParams"] = new Map();
    const addTypeParams = (facet: "type" | "format", refs: Ref[]) => {
      for (const ref of refs) {
        const type = CANONICAL_TYPE_BY_NAME[ref.name.toLowerCase()];
        if (!type) continue;
        typeParams.set(type, [...(typeParams.get(type) ?? []), [facet, ref.id]]);
      }
    };
    addTypeParams("format", formats.results);
    addTypeParams("type", types.results);

    const taxonomy: Taxonomy = {
      languageIds: new Map(languages.results.map((language) => [language.code, language.id])),
      typeParams,
    };
    taxonomyCache.set("all", taxonomy);
    return taxonomy;
  })().finally(() => {
    taxonomyPromise = null;
  });

  return taxonomyPromise;
}

function selectedYearRanges(periods: string[] = []): { min?: number; max?: number }[] {
  return periods.flatMap((label): { min?: number; max?: number }[] => {
    const predefined = TIME_RANGES.find((range) => range.label === label);
    if (predefined) return [{ min: predefined.min, max: predefined.max }];

    const range = label.match(/^(\d{3,4})\s*[–-]\s*(\d{3,4})$/);
    if (range) return [{ min: parseInt(range[1], 10), max: parseInt(range[2], 10) }];

    const year = label.match(/^(\d{3,4})$/);
    if (year) return [{ min: parseInt(year[1], 10), max: parseInt(year[1], 10) }];

    return [];
  });
}

function applyFilters(items: ArchiveItem[], filters?: SearchFilters): ArchiveItem[] {
  if (!filters) return items;
  const ranges = selectedYearRanges(filters.periods);

  return items.filter((item) => {
    if (filters.languages?.length && !(item.language && filters.languages.includes(item.language))) {
      return false;
    }
    if (filters.types?.length && !(item.type && filters.types.includes(item.type))) {
      return false;
    }
    if (filters.collections?.length && !(item.collection && filters.collections.includes(item.collection))) {
      return false;
    }
    const hasYearFilter = filters.yearMin !== undefined || filters.yearMax !== undefined || ranges.length > 0;
    if (hasYearFilter && item.year == null) return false;
    if (filters.yearMin !== undefined && item.year! < filters.yearMin) return false;
    if (filters.yearMax !== undefined && item.year! > filters.yearMax) return false;
    if (
      ranges.length > 0 &&
      !ranges.some((range) => item.year! >= (range.min ?? -Infinity) && item.year! <= (range.max ?? Infinity))
    ) {
      return false;
    }
    return true;
  });
}

async function buildCatalogQuery(q: string | undefined, filters: SearchFilters = {}): Promise<CatalogQuery> {
  const params = new URLSearchParams();
  let exact = true;

  if (q?.trim()) params.set("q", q.trim());

  if (filters.languages?.length || filters.types?.length) {
    const taxonomy = await getTaxonomy();

    if (filters.languages?.length) {
      const ids = filters.languages.flatMap((code) => taxonomy.languageIds.get(code) ?? []);
      if (ids.length === 0) return null;
      for (const id of ids) params.append("language", String(id));
    }

    if (filters.types?.length) {
      // Books are every item without another canonical type, which the API cannot select.
      if (filters.types.includes("book")) {
        exact = false;
      } else {
        const matching = filters.types.filter((type) => taxonomy.typeParams.has(type));
        if (matching.length === 0) return null;
        if (matching.length === 1) {
          for (const [facet, id] of taxonomy.typeParams.get(matching[0])!) {
            params.append(facet, String(id));
          }
        } else {
          // Different facets combine with AND in the API, so an OR across types is filtered here.
          exact = false;
        }
      }
    }
  }

  let from = filters.yearMin;
  let to = filters.yearMax;
  const ranges = selectedYearRanges(filters.periods);
  if (ranges.length === 1) {
    if (ranges[0].min !== undefined) from = Math.max(from ?? -Infinity, ranges[0].min);
    if (ranges[0].max !== undefined) to = Math.min(to ?? Infinity, ranges[0].max);
  } else if (ranges.length > 1) {
    exact = false;
  }
  if (from !== undefined) params.set("from", String(from));
  if (to !== undefined) params.set("to", String(to));

  if (filters.collections?.length) exact = false;

  return { params, exact };
}

function computeFacets(items: ArchiveItem[]): Facets {
  const languages: Record<string, number> = {};
  const types: Record<string, number> = {};
  const collections: Record<string, number> = {};
  let min: number | null = null;
  let max: number | null = null;

  for (const item of items) {
    if (item.language) languages[item.language] = (languages[item.language] || 0) + 1;
    if (item.type) types[item.type] = (types[item.type] || 0) + 1;
    if (item.collection) collections[item.collection] = (collections[item.collection] || 0) + 1;
    if (item.year != null) {
      if (min === null || item.year < min) min = item.year;
      if (max === null || item.year > max) max = item.year;
    }
  }

  return { languages, types, collections, years: { min, max } };
}

/**
 * Every catalog item, newest first. Used when the API cannot express a filter.
 */
async function getFullIndex(): Promise<ArchiveItem[]> {
  const cached = indexCache.get("all", CACHE_TTL.DEFAULT);
  if (cached) return cached;

  indexPromise ??= (async () => {
    const pageParams = (page: number) =>
      new URLSearchParams({ sort: "newest", per_page: String(MAX_PER_PAGE), page: String(page) });
    const first = await fetchJson<CatalogList<CatalogItem>>("/items/", pageParams(1));
    const pages: CatalogItem[][] = [first.results];

    for (let start = 2; start <= first.pages; start += INDEX_CONCURRENCY) {
      const batch = Array.from(
        { length: Math.min(INDEX_CONCURRENCY, first.pages - start + 1) },
        (_, offset) => fetchJson<CatalogList<CatalogItem>>("/items/", pageParams(start + offset))
      );
      pages.push(...(await Promise.all(batch)).map((page) => page.results));
    }

    const seen = new Set<string>();
    const items = pages
      .flat()
      .filter((item) => !seen.has(item.slug) && seen.add(item.slug))
      .map(toArchiveItem);
    indexCache.set("all", items);
    return items;
  })().finally(() => {
    indexPromise = null;
  });

  return indexPromise;
}

function shuffleWithSeed<T>(array: T[], seed: number): T[] {
  const result = [...array];
  let s = seed;
  for (let i = result.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const j = s % (i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export class GpuraCatalogAdapter implements DataAdapter {
  async search(req: SearchRequest): Promise<SearchResponse> {
    const page = req.page || 1;
    const pageSize = Math.min(req.pageSize || 40, MAX_PER_PAGE);
    const query = await buildCatalogQuery(req.q, req.filters);

    if (!query) return { items: [], total: 0, facets: computeFacets([]) };

    if (!query.exact && !query.params.has("q")) {
      const filtered = applyFilters(await getFullIndex(), req.filters);
      const items = filtered.slice((page - 1) * pageSize, page * pageSize);
      return { items, total: filtered.length, facets: computeFacets(items) };
    }

    query.params.set("sort", "newest");
    query.params.set("page", String(page));
    query.params.set("per_page", String(pageSize));

    let list: CatalogList<CatalogItem>;
    try {
      list = await fetchJson<CatalogList<CatalogItem>>("/items/", query.params);
    } catch (error) {
      // The API answers 404 for an empty result set or a page past the end.
      if (error instanceof NotFoundError) return { items: [], total: 0, facets: computeFacets([]) };
      throw error;
    }

    const pageItems = list.results.map(toArchiveItem);
    if (query.exact) {
      return { items: pageItems, total: list.total, facets: computeFacets(pageItems) };
    }

    // A text search with a filter the API cannot express: filter this page and estimate the total.
    const items = applyFilters(pageItems, req.filters);
    const total =
      items.length === 0 ? -1 : Math.round((list.total * items.length) / Math.max(pageItems.length, 1));
    return { items, total, facets: computeFacets(pageItems) };
  }

  async fetchTile(req: TileRequest): Promise<ArchiveItem[]> {
    const seed = req.seed || 0;
    const absX = Math.abs(req.tileX) + (req.tileX < 0 ? 100 : 0);
    const absY = Math.abs(req.tileY) + (req.tileY < 0 ? 100 : 0);
    const tileSeed = absX * 1000 + absY + seed;
    // Prime strides spread adjacent tiles across the catalog.
    const slot = absX * 7 + absY * 11 + seed;

    let items: ArchiveItem[];
    try {
      const query = await buildCatalogQuery(req.q, req.filters);
      if (!query) return [];

      if (!query.exact && !query.params.has("q")) {
        const filtered = applyFilters(await getFullIndex(), req.filters);
        const windowSize = TILE_PAGE_SIZE;
        const windows = Math.max(1, Math.ceil(filtered.length / windowSize));
        const start = (slot % windows) * windowSize;
        items = filtered.slice(start, start + windowSize);
      } else {
        const key = query.params.toString();
        const fetchPage = (page: number) => {
          const params = new URLSearchParams(query.params);
          params.set("sort", (absX + absY + seed) % 2 === 0 ? "newest" : "oldest");
          params.set("per_page", String(TILE_PAGE_SIZE));
          params.set("page", String(page));
          return fetchJson<CatalogList<CatalogItem>>("/items/", params);
        };

        const knownPages = tilePagesCache.get(key, CACHE_TTL.DEFAULT);
        let list = await fetchPage(knownPages ? (slot % knownPages) + 1 : 1);
        if (!knownPages) {
          const pages = Math.max(1, list.pages);
          tilePagesCache.set(key, pages);
          const page = (slot % pages) + 1;
          if (page !== 1) list = await fetchPage(page);
        }
        items = applyFilters(list.results.map(toArchiveItem), req.filters);
      }
    } catch (error) {
      if (!(error instanceof NotFoundError)) console.error("Error fetching tile items:", error);
      return [];
    }

    const withCovers = items.filter((item) => item.thumbnailUrl);
    return shuffleWithSeed(withCovers, tileSeed).slice(0, req.limit);
  }

  async getItem(id: string): Promise<ItemDetail | null> {
    try {
      const item = await fetchJson<CatalogItemDetail>(`/items/${encodeURIComponent(id)}/`);
      return toItemDetail(item);
    } catch (error) {
      if (!(error instanceof NotFoundError)) console.error(`Error fetching item ${id}:`, error);
      return null;
    }
  }
}
