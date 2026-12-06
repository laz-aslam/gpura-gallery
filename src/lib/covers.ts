/**
 * Cover images live in DigitalOcean Spaces buckets. Each bucket also has a CDN endpoint
 * (Cloudflare, cached for a week), which serves the same files many times faster.
 */
const SPACES_ORIGIN = /^https:\/\/([a-z0-9-]+)\.([a-z0-9]+)\.digitaloceanspaces\.com\//;

/** Serves a Spaces URL from the bucket's CDN endpoint; other URLs are returned unchanged. */
export function toCdnUrl(url: string): string {
  return url.replace(SPACES_ORIGIN, "https://$1.$2.cdn.digitaloceanspaces.com/");
}

/**
 * The 200px version of an 800px `/large/` cover, about a tenth of its size, or null
 * when the archive keeps no smaller copy of this cover.
 */
export function smallCoverUrl(url: string): string | null {
  return url.includes("/large/") ? url.replace("/large/", "/medium/") : null;
}
