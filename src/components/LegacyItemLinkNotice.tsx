"use client";

import { usePathname } from "next/navigation";

/**
 * Explains 404s for old numeric item links (such as /14552). Those used gpura.org's former
 * Omeka item IDs, which do not map to the current catalog, so they cannot be redirected.
 */
export function LegacyItemLinkNotice() {
  const pathname = usePathname();

  if (!/^\/\d+\/?$/.test(pathname ?? "")) {
    return null;
  }

  return (
    <p className="mb-8 text-sm" style={{ color: "#888" }}>
      This looks like an older gallery link. Item links changed when gpura.org moved to a new
      catalog, and old numbered links can&apos;t be matched to items. Search the gallery by
      title, or browse the{" "}
      <a href="https://gpura.org/items/" className="underline underline-offset-4 hover:text-white">
        gpura.org catalog
      </a>
      .
    </p>
  );
}
