import { NextRequest, NextResponse } from "next/server";
import { getDataAdapter } from "@/server/adapters/DataAdapter";
import { getCache, CACHE_TTL, CACHE_HEADERS } from "@/lib/cache";
import type { SearchFilters, SearchResponse } from "@/lib/types";

// In-memory cache for search results
const searchCache = getCache<SearchResponse>("search", 200);

export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const q = searchParams.get("q") || "";
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(searchParams.get("pageSize") || "50", 10) || 50));

    // Parse filters if provided
    let filters: SearchFilters | undefined;
    const filtersParam = searchParams.get("filters");
    if (filtersParam) {
      try {
        filters = JSON.parse(filtersParam);
      } catch {
        // Ignore parse errors
      }
    }

    // Allow filter-only queries (for getting count) or search queries
    const hasFilters = filters && Object.keys(filters).some(k => {
      const val = filters[k as keyof SearchFilters];
      return val !== undefined && (Array.isArray(val) ? val.length > 0 : true);
    });
    
    if (!q.trim() && !hasFilters) {
      return NextResponse.json(
        { items: [], total: 0, facets: {} },
        { status: 200 }
      );
    }

    // Create cache key
    const cacheKey = `${q}:${page}:${pageSize}:${filtersParam || ""}`;

    // Check cache
    const cached = searchCache.get(cacheKey, CACHE_TTL.DEFAULT);
    if (cached) {
      return NextResponse.json(cached, {
        headers: {
          "Cache-Control": CACHE_HEADERS.DEFAULT,
          "X-Cache": "HIT",
        },
      });
    }

    // Fetch from adapter
    const adapter = await getDataAdapter();
    const response = await adapter.search({
      q,
      filters,
      page,
      pageSize,
    });

    // Store in cache
    searchCache.set(cacheKey, response);

    return NextResponse.json(response, {
      headers: {
        "Cache-Control": CACHE_HEADERS.DEFAULT,
        "X-Cache": "MISS",
      },
    });
  } catch (error) {
    console.error("Search API error:", error);
    return NextResponse.json(
      { error: "Failed to search items", items: [], total: 0 },
      { status: 500 }
    );
  }
}
