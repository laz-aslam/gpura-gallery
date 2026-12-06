import { describe, expect, it } from "vitest";
import { parseIIIFManifest, resizeIIIFImageUrl } from "./iiif";

describe("resizeIIIFImageUrl", () => {
  it("changes only the size segment when the region is also 'full'", () => {
    expect(resizeIIIFImageUrl("https://iiif.example/iiif/2/page1/full/full/0/default.jpg")).toBe(
      "https://iiif.example/iiif/2/page1/full/,1200/0/default.jpg"
    );
  });

  it("keeps a pixel region, as in gpura manifests", () => {
    expect(
      resizeIIIFImageUrl("https://iiif.gpura.org/iiif/3/krishnapattu-glp__0001.jpg/0,0,6200,7200/max/0/default.jpg")
    ).toBe("https://iiif.gpura.org/iiif/3/krishnapattu-glp__0001.jpg/0,0,6200,7200/,1200/0/default.jpg");
  });

  it("keeps rotation and quality", () => {
    expect(resizeIIIFImageUrl("https://iiif.example/id/square/!800,800/90/gray.png")).toBe(
      "https://iiif.example/id/square/,1200/90/gray.png"
    );
  });

  it("leaves URLs that are not Image API requests unchanged", () => {
    const url = "https://cdn.example/full/scans/page1.jpg";
    expect(resizeIIIFImageUrl(url)).toBe(url);
  });
});

describe("parseIIIFManifest", () => {
  it("reads IIIF 3.0 canvases", () => {
    const pages = parseIIIFManifest({
      items: [
        {
          id: "c1",
          type: "Canvas",
          label: { ml: ["ഒന്ന്"] },
          width: 2000,
          height: 3000,
          items: [{ items: [{ body: { id: "https://iiif.example/p1/full/max/0/default.jpg" } }] }],
        },
        { id: "range", type: "Range" },
      ],
    });

    expect(pages).toEqual([
      {
        id: "c1",
        label: "ഒന്ന്",
        imageUrl: "https://iiif.example/p1/full/,1200/0/default.jpg",
        width: 2000,
        height: 3000,
      },
    ]);
  });

  it("reads IIIF 2.x sequences and labels unlabeled pages by position", () => {
    const pages = parseIIIFManifest({
      sequences: [
        {
          canvases: [
            { "@id": "c1", images: [{ resource: { "@id": "https://iiif.example/p1/full/full/0/default.jpg" } }] },
            { "@id": "c2", label: "Back cover", images: [{ resource: { "@id": "https://iiif.example/p2.jpg" } }] },
          ],
        },
      ],
    });

    expect(pages.map((page) => [page.label, page.imageUrl])).toEqual([
      ["Page 1", "https://iiif.example/p1/full/,1200/0/default.jpg"],
      ["Back cover", "https://iiif.example/p2.jpg"],
    ]);
  });
});
