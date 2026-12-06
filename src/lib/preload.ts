/**
 * Preloading utilities for IIIF documents
 */

import { parseIIIFManifest } from "./iiif";

// Track preloaded URLs to avoid duplicate requests
const preloadedUrls = new Set<string>();
const preloadedManifests = new Map<string, string[]>(); // manifest URL -> page URLs

/**
 * Preload an image URL in the background
 * Uses requestIdleCallback for low-priority loading
 */
export function preloadImage(url: string): void {
  if (preloadedUrls.has(url)) return;
  preloadedUrls.add(url);

  const load = () => {
    const img = new Image();
    img.src = url;
  };

  // Use requestIdleCallback if available, otherwise setTimeout
  if (typeof requestIdleCallback !== "undefined") {
    requestIdleCallback(load, { timeout: 3000 });
  } else {
    setTimeout(load, 100);
  }
}

/**
 * Preload multiple images with staggered timing
 */
function preloadImages(urls: string[], delayMs = 200): void {
  urls.forEach((url, index) => {
    setTimeout(() => preloadImage(url), index * delayMs);
  });
}

/**
 * Fetch and parse IIIF manifest, then preload first N pages
 */
export async function preloadIIIFManifest(
  manifestUrl: string,
  pagesToPreload = 4
): Promise<void> {
  const known = preloadedManifests.get(manifestUrl);
  if (known) {
    preloadImages(known.slice(0, pagesToPreload));
    return;
  }

  try {
    // Use proxy to avoid CORS
    const proxyUrl = `/api/manifest?url=${encodeURIComponent(manifestUrl)}`;
    const response = await fetch(proxyUrl);
    if (!response.ok) return;

    const pageUrls = parseIIIFManifest(await response.json()).map((page) => page.imageUrl);
    preloadedManifests.set(manifestUrl, pageUrls);
    preloadImages(pageUrls.slice(0, pagesToPreload));
  } catch {
    // Silently fail - preloading is best-effort
  }
}
