"use client";

import { create } from "zustand";
import { canvasConfig } from "@/config/site";
import type { ArchiveItem, CanvasItem, SearchFilters } from "@/lib/types";
import {
  getTileKey,
  itemsToCanvasItems,
  hashFilters,
} from "@/lib/canvas-utils";

interface TileData {
  items: CanvasItem[];
  loading: boolean;
  error?: string;
  timestamp: number;
}

interface SearchState {
  results: ArchiveItem[];
  total: number;
  loading: boolean;
  error?: string;
  page: number;
  hasMore: boolean;
}

const CACHE_TTL = 30 * 60 * 1000; // 30 minutes
const TILE_RETRY_DELAY = 10 * 1000;
const MAX_CONCURRENT_REQUESTS = 6; // Limit concurrent fetches
const inFlightRequests = new Map<string, Promise<void>>();
let activeRequestCount = 0; // Track actual in-flight requests separately
const requestQueue: Array<{ key: string; doFetch: () => void }> = [];

/**
 * Incremented by every new search and by clearSearch. A response is applied only while
 * its search is still the latest, so a slow older query cannot overwrite a newer one.
 */
let searchGeneration = 0;

// Pick one of a few canvas arrangements per page load, so tiles vary between visits
// while staying cacheable on the server.
const sessionSeed = Math.floor(Math.random() * canvasConfig.TILE_SEED_VARIANTS);

// Process the queue when a request completes
function processQueue() {
  while (requestQueue.length > 0 && activeRequestCount < MAX_CONCURRENT_REQUESTS) {
    const next = requestQueue.shift();
    if (next) {
      activeRequestCount++;
      next.doFetch();
    }
  }
}

function matchesCurrentTileContext(
  key: string,
  query: string,
  filters: SearchFilters
): boolean {
  const filtersHash = hashFilters(filters);

  if (!query && !filtersHash) {
    return !key.includes(":");
  }

  return key.endsWith(`:${query || ""}:${filtersHash || ""}`);
}

interface CanvasState {
  cameraX: number;
  cameraY: number;
  viewportWidth: number;
  viewportHeight: number;
  tiles: Map<string, TileData>;
  query: string;
  filters: SearchFilters;
  selectedItemId: string | null;
  isDragging: boolean;
  
  // Search mode state
  isSearchMode: boolean;
  search: SearchState;

  setCamera: (x: number, y: number) => void;
  pan: (deltaX: number, deltaY: number) => void;
  setViewport: (width: number, height: number) => void;
  resetView: () => void;
  loadTile: (tileX: number, tileY: number) => Promise<void>;
  clearTiles: () => void;
  setQuery: (query: string) => void;
  setFilters: (filters: SearchFilters) => void;
  setSelectedItem: (id: string | null) => void;
  setDragging: (isDragging: boolean) => void;
  isAnyTileLoading: () => boolean;
  
  // Search mode actions
  performSearch: (query?: string) => Promise<void>;
  loadMoreSearchResults: () => Promise<void>;
  clearSearch: () => void;
}

export const useCanvasStore = create<CanvasState>((set, get) => ({
  cameraX: 0,
  cameraY: 0,
  viewportWidth: 0,
  viewportHeight: 0,
  tiles: new Map(),
  query: "",
  filters: {},
  selectedItemId: null,
  isDragging: false,
  
  // Search mode initial state
  isSearchMode: false,
  search: {
    results: [],
    total: 0,
    loading: false,
    page: 1,
    hasMore: false,
  },

  setCamera: (x, y) => set({ cameraX: x, cameraY: y }),

  pan: (deltaX, deltaY) =>
    set((state) => ({
      cameraX: state.cameraX + deltaX,
      cameraY: state.cameraY + deltaY,
    })),

  setViewport: (width, height) =>
    set({ viewportWidth: width, viewportHeight: height }),

  resetView: () => set({ cameraX: 0, cameraY: 0 }),

  loadTile: async (tileX, tileY) => {
    const state = get();
    const requestQuery = state.query;
    const requestFilters = state.filters;
    const key = getTileKey(
      tileX,
      tileY,
      requestQuery,
      hashFilters(requestFilters)
    );

    // A loaded tile stays fresh even when empty, since filters can leave a tile with no
    // matches; a failed tile is retried after a pause instead of on every camera move.
    const existing = state.tiles.get(key);
    if (existing) {
      const age = Date.now() - existing.timestamp;
      const ttl = existing.error ? TILE_RETRY_DELAY : CACHE_TTL;
      if (existing.loading || age < ttl) {
        return;
      }
    }

    if (inFlightRequests.has(key)) {
      return inFlightRequests.get(key);
    }

    // Create a promise that will be resolved when the fetch completes
    const fetchPromise = new Promise<void>((resolveOuter) => {
      const doFetch = async () => {
        set((s) => {
          const newTiles = new Map(s.tiles);
          newTiles.set(key, { items: [], loading: true, timestamp: Date.now() });
          return { tiles: newTiles };
        });

        try {
          const params = new URLSearchParams({
            tx: tileX.toString(),
            ty: tileY.toString(),
            limit: canvasConfig.ITEMS_PER_TILE.toString(),
            seed: sessionSeed.toString(),
          });

          if (requestQuery) {
            params.set("q", requestQuery);
          }

          if (Object.keys(requestFilters).length > 0) {
            params.set("filters", JSON.stringify(requestFilters));
          }

          const response = await fetch(`/api/tiles?${params}`);
          if (!response.ok) {
            throw new Error(`Failed to load tile: ${response.statusText}`);
          }

          const data = await response.json();
          const items = itemsToCanvasItems(data.items, tileX, tileY);
          const latestState = get();

          if (
            latestState.query !== requestQuery ||
            hashFilters(latestState.filters) !== hashFilters(requestFilters)
          ) {
            return;
          }

          set((s) => {
            const newTiles = new Map(s.tiles);
            newTiles.set(key, { items, loading: false, timestamp: Date.now() });
            return { tiles: newTiles };
          });
        } catch (error) {
          set((s) => {
            const newTiles = new Map(s.tiles);
            newTiles.set(key, {
              items: [],
              loading: false,
              error: error instanceof Error ? error.message : "Unknown error",
              timestamp: Date.now(),
            });
            return { tiles: newTiles };
          });
        } finally {
          activeRequestCount = Math.max(0, activeRequestCount - 1);
          inFlightRequests.delete(key);
          processQueue();
          resolveOuter();
        }
      };

      // If under the limit, start immediately; otherwise queue
      if (activeRequestCount < MAX_CONCURRENT_REQUESTS) {
        activeRequestCount++;
        doFetch();
      } else {
        requestQueue.push({ key, doFetch });
      }
    });

    inFlightRequests.set(key, fetchPromise);
    return fetchPromise;
  },

  clearTiles: () => {
    inFlightRequests.clear();
    requestQueue.length = 0; // Clear pending queue
    set({ tiles: new Map() });
  },

  setQuery: (query) => {
    set({ query, cameraX: 0, cameraY: 0 }); // Reset view to center
    get().clearTiles();
  },

  setFilters: (filters) => {
    set({ filters, cameraX: 0, cameraY: 0 }); // Reset view to center
    get().clearTiles();
  },

  setSelectedItem: (id) => set({ selectedItemId: id }),
  setDragging: (isDragging) => set({ isDragging }),

  isAnyTileLoading: () => {
    const state = get();
    for (const [key, tileData] of state.tiles.entries()) {
      if (!matchesCurrentTileContext(key, state.query, state.filters)) {
        continue;
      }

      if (tileData.loading) return true;
    }
    return false;
  },

  // Search mode actions
  performSearch: async (query = "") => {
    const trimmedQuery = query.trim();
    const hasFilters = Object.values(get().filters).some((value) =>
      Array.isArray(value) ? value.length > 0 : value !== undefined
    );

    if (!trimmedQuery && !hasFilters) {
      get().clearSearch();
      return;
    }

    const generation = ++searchGeneration;

    // Clear tiles when entering search mode
    get().clearTiles();

    set({
      query: trimmedQuery,
      isSearchMode: true,
      cameraX: 0,
      cameraY: 0,
      search: {
        results: [],
        total: 0,
        loading: true,
        page: 1,
        hasMore: false,
      },
    });

    try {
      const state = get();
      const params = new URLSearchParams({
        page: "1",
        pageSize: "100",
      });

      if (trimmedQuery) {
        params.set("q", trimmedQuery);
      }

      if (Object.keys(state.filters).length > 0) {
        params.set("filters", JSON.stringify(state.filters));
      }

      const response = await fetch(`/api/search?${params}`);
      if (!response.ok) {
        throw new Error("Search failed");
      }

      const data = await response.json();
      if (generation !== searchGeneration) return;

      set({
        search: {
          results: data.items || [],
          total: data.total || 0,
          loading: false,
          page: 1,
          hasMore: (data.items?.length || 0) < (data.total || 0),
        },
      });
    } catch (error) {
      if (generation !== searchGeneration) return;
      set({
        search: {
          results: [],
          total: 0,
          loading: false,
          error: error instanceof Error ? error.message : "Search failed",
          page: 1,
          hasMore: false,
        },
      });
    }
  },

  loadMoreSearchResults: async () => {
    const state = get();
    if (!state.isSearchMode || state.search.loading || !state.search.hasMore) {
      return;
    }

    const nextPage = state.search.page + 1;
    const generation = searchGeneration;

    set((s) => ({
      search: { ...s.search, loading: true },
    }));

    try {
      const params = new URLSearchParams({
        page: nextPage.toString(),
        pageSize: "100",
      });

      if (state.query) {
        params.set("q", state.query);
      }

      if (Object.keys(state.filters).length > 0) {
        params.set("filters", JSON.stringify(state.filters));
      }

      const response = await fetch(`/api/search?${params}`);
      if (!response.ok) {
        throw new Error("Search failed");
      }

      const data = await response.json();
      if (generation !== searchGeneration) return;

      set((s) => ({
        search: {
          results: [...s.search.results, ...(data.items || [])],
          total: data.total || s.search.total,
          loading: false,
          page: nextPage,
          hasMore: s.search.results.length + (data.items?.length || 0) < (data.total || 0),
        },
      }));
    } catch (error) {
      if (generation !== searchGeneration) return;
      set((s) => ({
        search: {
          ...s.search,
          loading: false,
          error: error instanceof Error ? error.message : "Failed to load more",
        },
      }));
    }
  },

  clearSearch: () => {
    searchGeneration += 1;
    set({
      query: "",
      isSearchMode: false,
      cameraX: 0,
      cameraY: 0,
      search: {
        results: [],
        total: 0,
        loading: false,
        page: 1,
        hasMore: false,
      },
    });
    get().clearTiles();
  },
}));

/**
 * Items from the loaded tiles of the current query and filters.
 */
export function collectTileItems(
  tiles: Map<string, TileData>,
  query: string,
  filters: SearchFilters
): CanvasItem[] {
  const allItems: CanvasItem[] = [];

  tiles.forEach((tileData, key) => {
    if (!matchesCurrentTileContext(key, query, filters)) return;
    if (!tileData.loading && tileData.items.length > 0) {
      allItems.push(...tileData.items);
    }
  });

  return allItems;
}

/**
 * Lays out search results in a dense grid as wide as the viewport, skipping duplicates
 * and results without a thumbnail.
 */
export function layoutSearchResults(results: ArchiveItem[], viewportWidth: number): CanvasItem[] {
  const { CARD_WIDTH, CARD_HEIGHT, CARD_GAP } = canvasConfig;
  const seenIds = new Set<string>();
  const renderableResults = results.filter((item) => {
    if (seenIds.has(item.id) || !item.thumbnailUrl?.trim()) return false;
    seenIds.add(item.id);
    return true;
  });

  // Calculate how many columns fit in the viewport (responsive)
  const cardWithGap = CARD_WIDTH + CARD_GAP;
  const cols = Math.max(1, Math.floor(((viewportWidth || 1200) - CARD_GAP) / cardWithGap));

  // Match the normal browse view by packing results from the top-left edge,
  // starting below the header.
  const startX = CARD_GAP / 2;
  const startY = 80;

  return renderableResults.map((item, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);

    // Slight rotation for visual interest, between -2 and +2 degrees
    const noise = Math.sin((index + 1) * 12.9898) * 43758.5453;
    const rotation = (noise - Math.floor(noise) - 0.5) * 4;

    return {
      ...item,
      x: startX + col * cardWithGap,
      y: startY + row * (CARD_HEIGHT + CARD_GAP),
      width: CARD_WIDTH,
      height: CARD_HEIGHT,
      rotation,
      tileX: 0,
      tileY: Math.floor(index / (cols * 5)),
    };
  });
}
