import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchArchiveUrl, isArchiveUrl, ProxyError } from "./archive-proxy";

describe("isArchiveUrl", () => {
  it.each([
    "https://gpura.org/archive/files/2493/",
    "https://artifacts.gpura.org/public/x/x-manifest.json",
    "https://artifacts.keraladigitalarchive.org/public/x/x.pdf",
    "https://kerala-digital-archive.sgp1.digitaloceanspaces.com/original/a.pdf",
  ])("allows archive URL %s", (url) => {
    expect(isArchiveUrl(new URL(url))).toBe(true);
  });

  it.each([
    ["a lookalike host ending in an archive domain", "https://evilgpura.org/x.pdf"],
    ["an archive domain used as a subdomain", "https://gpura.org.evil.com/x.pdf"],
    ["another DigitalOcean Spaces bucket", "https://other-bucket.sgp1.digitaloceanspaces.com/x.pdf"],
    ["plain HTTP", "http://gpura.org/x.pdf"],
    ["embedded credentials", "https://user:pw@gpura.org/x.pdf"],
  ])("rejects %s", (_case, url) => {
    expect(isArchiveUrl(new URL(url))).toBe(false);
  });
});

describe("fetchArchiveUrl", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });

  it("follows redirects between archive hosts", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(redirect("https://artifacts.keraladigitalarchive.org/public/x/x.pdf"))
      .mockResolvedValueOnce(new Response("%PDF-1.4", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await fetchArchiveUrl("https://gpura.org/archive/files/1/");

    expect(await response.text()).toBe("%PDF-1.4");
    expect(String(fetchMock.mock.calls[1][0])).toBe("https://artifacts.keraladigitalarchive.org/public/x/x.pdf");
  });

  it("refuses a redirect to a host outside the archive without requesting it", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(redirect("https://attacker.example/x.pdf"));
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchArchiveUrl("https://gpura.org/archive/files/1/")).rejects.toMatchObject({
      status: 403,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects a disallowed URL before any request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchArchiveUrl("https://evilgpura.org/x.pdf")).rejects.toBeInstanceOf(ProxyError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
