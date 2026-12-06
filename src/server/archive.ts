import { cache } from "react";
import { unstable_cache } from "next/cache";
import { getDataAdapter } from "@/server/adapters/DataAdapter";
import { LANGUAGE_LABELS, TYPE_LABELS, type ArchiveItem } from "@/lib/types";

const DEFAULT_LIST_LIMIT = 24;
const SITEMAP_PAGE_SIZE = 100;

const getAdapter = cache(async () => getDataAdapter());

function trimItems(items: ArchiveItem[], limit: number): ArchiveItem[] {
  return items.slice(0, limit);
}

/**
 * Lists on static pages fall back to empty when the gpura API is unavailable, so an
 * outage leaves a page without items until it revalidates instead of failing a build.
 */
async function listOrEmpty(label: string, list: () => Promise<ArchiveItem[]>): Promise<ArchiveItem[]> {
  try {
    return await list();
  } catch (error) {
    console.error(`Rendering ${label} without items:`, error);
    return [];
  }
}

export const getFeaturedItems = cache(async (limit = 12): Promise<ArchiveItem[]> =>
  listOrEmpty("featured items", async () => {
    const adapter = await getAdapter();
    const response = await adapter.search({ page: 1, pageSize: Math.max(limit, 12) });
    return trimItems(response.items, limit);
  })
);

export const getItemsByLanguage = cache(async (
  language: string,
  limit = DEFAULT_LIST_LIMIT
): Promise<ArchiveItem[]> =>
  listOrEmpty(`language ${language}`, async () => {
    const adapter = await getAdapter();
    const response = await adapter.search({
      page: 1,
      pageSize: limit,
      filters: { languages: [language] },
    });
    return response.items;
  })
);

export const getItemsByType = cache(async (
  type: string,
  limit = DEFAULT_LIST_LIMIT
): Promise<ArchiveItem[]> =>
  listOrEmpty(`type ${type}`, async () => {
    const adapter = await getAdapter();
    const response = await adapter.search({
      page: 1,
      pageSize: limit,
      filters: { types: [type] },
    });
    return response.items;
  })
);

/**
 * Every catalog item ID. Throws when any page fails, so a partial list is never cached.
 */
async function listAllItemIds(): Promise<string[]> {
  const adapter = await getDataAdapter();
  const ids = new Set<string>();

  const firstPage = await adapter.search({ page: 1, pageSize: SITEMAP_PAGE_SIZE });
  for (const item of firstPage.items) ids.add(item.id);

  const totalPages = Math.max(1, Math.ceil(firstPage.total / SITEMAP_PAGE_SIZE));
  for (let page = 2; page <= totalPages; page += 1) {
    const response = await adapter.search({ page, pageSize: SITEMAP_PAGE_SIZE });
    if (response.items.length === 0) break;
    for (const item of response.items) ids.add(item.id);
  }

  return Array.from(ids);
}

/** Reading the whole catalog takes ~100 API requests, so the list is reused for a day. */
const getCachedItemIds = unstable_cache(listAllItemIds, ["sitemap-item-ids"], { revalidate: 86400 });

/**
 * The sitemap renders on request rather than at build time, so builds do not depend on
 * the gpura API. When the API fails, it lists only static pages and retries next request.
 */
export async function getSitemapItemIds(): Promise<string[]> {
  try {
    return await getCachedItemIds();
  } catch (error) {
    console.error("Rendering the sitemap without item pages:", error);
    return [];
  }
}

export function getDiscoverLanguageLinks() {
  return Object.entries(LANGUAGE_LABELS).map(([code, label]) => ({
    href: `/discover/language/${code}`,
    code,
    label,
  }));
}

export function getDiscoverTypeLinks() {
  return Object.entries(TYPE_LABELS).map(([type, label]) => ({
    href: `/discover/type/${type}`,
    type,
    label,
  }));
}
