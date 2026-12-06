import { NextRequest, NextResponse } from "next/server";
import { CACHE_HEADERS } from "@/lib/cache";
import { fetchArchiveUrl, ProxyError } from "@/server/archive-proxy";

/**
 * Proxy endpoint to fetch IIIF manifests (avoids CORS issues)
 */
export async function GET(request: NextRequest) {
  const url = request.nextUrl.searchParams.get("url");

  if (!url) {
    return NextResponse.json({ error: "Missing manifest URL" }, { status: 400 });
  }

  try {
    const response = await fetchArchiveUrl(url, {
      headers: { Accept: "application/json" },
      next: { revalidate: 172800 }, // Cache for 48 hours
    });

    if (!response.ok) {
      await response.body?.cancel();
      return NextResponse.json(
        { error: `Failed to fetch manifest: ${response.status}` },
        { status: response.status }
      );
    }

    const manifest = await response.json();

    return NextResponse.json(manifest, {
      headers: {
        "Cache-Control": CACHE_HEADERS.DEFAULT,
      },
    });
  } catch (error) {
    if (error instanceof ProxyError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Manifest proxy error:", error);
    return NextResponse.json({ error: "Failed to fetch manifest" }, { status: 500 });
  }
}
