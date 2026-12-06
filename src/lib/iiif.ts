import type { IIIFPage } from "./types";

/** Page images are requested at this height instead of full resolution. */
const PAGE_IMAGE_HEIGHT = 1200;

/**
 * IIIF Image API URLs end in {region}/{size}/{rotation}/{quality}.{format}.
 * https://iiif.io/api/image/3.0/#4-image-requests
 */
const IMAGE_API_PATH =
  /\/(full|square|(?:pct:)?[\d.]+,[\d.]+,[\d.]+,[\d.]+)\/([^/]+)\/(!?[\d.]+)\/((?:default|color|gray|grey|bitonal|native)\.[a-z0-9]+)$/i;

/**
 * Returns an IIIF Image API URL for the same region at a reading size. Only the size
 * segment changes; URLs that are not Image API requests are returned unchanged.
 */
export function resizeIIIFImageUrl(url: string): string {
  return url.replace(
    IMAGE_API_PATH,
    (_match, region, _size, rotation, quality) => `/${region}/,${PAGE_IMAGE_HEIGHT}/${rotation}/${quality}`
  );
}

/**
 * Extracts the label from an IIIF label: a string (2.x) or a language map (3.0).
 */
function extractLabel(label: unknown): string | undefined {
  if (!label) return undefined;
  if (typeof label === "string") return label;
  if (typeof label === "object") {
    const values = Object.values(label as Record<string, string[]>);
    if (values.length > 0 && Array.isArray(values[0])) {
      return values[0][0];
    }
  }
  return undefined;
}

/**
 * Parses an IIIF Presentation 3.0 or 2.x manifest into its page images.
 */
export function parseIIIFManifest(manifest: IIIFManifestData): IIIFPage[] {
  const pages: IIIFPage[] = [];

  // IIIF 3.0: canvases hold annotation pages whose first annotation paints the image.
  if (Array.isArray(manifest.items)) {
    for (const canvas of manifest.items) {
      if (canvas.type !== "Canvas") continue;
      const body = canvas.items?.[0]?.items?.[0]?.body;
      if (!body?.id) continue;

      pages.push({
        id: canvas.id || String(pages.length),
        label: extractLabel(canvas.label),
        imageUrl: resizeIIIFImageUrl(body.id),
        width: canvas.width || body.width || 1000,
        height: canvas.height || body.height || 1400,
      });
    }
  }

  // IIIF 2.x: the first sequence lists canvases with image resources.
  const canvases = Array.isArray(manifest.sequences) ? manifest.sequences[0]?.canvases : undefined;
  for (const canvas of canvases ?? []) {
    const imageId = canvas.images?.[0]?.resource?.["@id"];
    if (!imageId) continue;

    pages.push({
      id: canvas["@id"] || String(pages.length),
      label: extractLabel(canvas.label) || `Page ${pages.length + 1}`,
      imageUrl: resizeIIIFImageUrl(imageId),
      width: canvas.width || 1000,
      height: canvas.height || 1400,
    });
  }

  return pages;
}

export interface IIIFManifestData {
  items?: IIIFCanvas[];
  sequences?: { canvases?: IIIFCanvas[] }[];
  [key: string]: unknown;
}

interface IIIFCanvas {
  id?: string;
  "@id"?: string;
  type?: string;
  label?: unknown;
  width?: number;
  height?: number;
  items?: { items?: { body?: { id?: string; width?: number; height?: number } }[] }[];
  images?: { resource?: { "@id"?: string } }[];
}
