/**
 * Fetches archive files (PDFs, IIIF manifests) for the proxy routes, which exist because
 * these hosts do not send CORS headers. Only archive hosts are reachable, over HTTPS,
 * and every redirect hop is checked against the same allowlist.
 */

/** Domains whose host and subdomains serve archive content. */
const ARCHIVE_DOMAINS = ["gpura.org", "keraladigitalarchive.org"];

/** Individual hosts on shared services, where only this exact host is the archive's. */
const ARCHIVE_HOSTS = [
  "kerala-digital-archive.sgp1.digitaloceanspaces.com",
  "keralaarchives.sfo3.digitaloceanspaces.com",
];

const MAX_REDIRECTS = 3;
const RESPONSE_HEADERS_TIMEOUT_MS = 15_000;

export class ProxyError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

export function isArchiveUrl(url: URL): boolean {
  if (url.protocol !== "https:" || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return (
    ARCHIVE_HOSTS.includes(host) ||
    ARCHIVE_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`))
  );
}

function parseArchiveUrl(value: string, base?: URL): URL {
  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    throw new ProxyError("Invalid URL", 400);
  }
  if (!isArchiveUrl(url)) throw new ProxyError("URL not allowed", 403);
  return url;
}

/**
 * Fetches an archive URL, following redirects only to other archive URLs. The timeout
 * covers waiting for response headers, so a large body can still stream for as long as it takes.
 */
export async function fetchArchiveUrl(value: string, init: RequestInit = {}): Promise<Response> {
  let url = parseArchiveUrl(value);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RESPONSE_HEADERS_TIMEOUT_MS);

  try {
    for (let redirects = 0; ; redirects += 1) {
      const response = await fetch(url, { ...init, redirect: "manual", signal: controller.signal });
      const location = response.headers.get("location");
      if (response.status < 300 || response.status >= 400 || !location) return response;

      await response.body?.cancel();
      if (redirects >= MAX_REDIRECTS) throw new ProxyError("Too many redirects", 502);
      url = parseArchiveUrl(location, url);
    }
  } catch (error) {
    if (error instanceof ProxyError) throw error;
    if (controller.signal.aborted) throw new ProxyError("Upstream timed out", 504);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
