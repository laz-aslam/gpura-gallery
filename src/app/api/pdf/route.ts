import { NextRequest, NextResponse } from "next/server";
import { CACHE_HEADERS } from "@/lib/cache";
import { fetchArchiveUrl, ProxyError } from "@/server/archive-proxy";

/** Upstream headers that describe the bytes being streamed, including range responses. */
const PASSTHROUGH_HEADERS = ["content-length", "content-range", "accept-ranges", "etag", "last-modified"];

/**
 * PDF Proxy API - streams archive PDFs from their hosts, which send no CORS headers,
 * so react-pdf can render them. Range requests pass through, which lets pdf.js show
 * the first pages before the whole file arrives.
 */
export async function GET(request: NextRequest) {
  const url = request.nextUrl.searchParams.get("url");

  if (!url) {
    return NextResponse.json({ error: "Missing url parameter" }, { status: 400 });
  }

  try {
    const range = request.headers.get("range");
    const upstream = await fetchArchiveUrl(url, {
      headers: {
        Accept: "application/pdf",
        // Byte ranges and Content-Length must describe the file as stored, not a compressed copy.
        "Accept-Encoding": "identity",
        "User-Agent": "gpura-gallery/1.0",
        ...(range ? { Range: range } : {}),
      },
      cache: "no-store",
    });

    if (!upstream.ok) {
      await upstream.body?.cancel();
      return NextResponse.json(
        { error: `Failed to fetch PDF: ${upstream.status}` },
        { status: upstream.status }
      );
    }

    const headers = new Headers({
      "Content-Type": "application/pdf",
      "Cache-Control": CACHE_HEADERS.STATIC,
    });
    for (const name of PASSTHROUGH_HEADERS) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }

    return new NextResponse(upstream.body, { status: upstream.status, headers });
  } catch (error) {
    if (error instanceof ProxyError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("PDF proxy error:", error);
    return NextResponse.json({ error: "Failed to fetch PDF" }, { status: 500 });
  }
}
