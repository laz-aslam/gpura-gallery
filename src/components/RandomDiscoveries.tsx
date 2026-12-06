"use client";

import { useCallback, useEffect, useState } from "react";
import type { ArchiveItem, TileResponse } from "@/lib/types";

const PICK_COUNT = 4;
// A bounded range keeps picks varied while letting the tile cache answer repeat requests.
const TILE_RANGE = 20;
const SEED_RANGE = 10;

const randomInt = (max: number) => Math.floor(Math.random() * max);

/**
 * A few random archive items with covers, for visitors who reached a dead end.
 */
export function RandomDiscoveries() {
  const [items, setItems] = useState<ArchiveItem[] | null>(null);

  const shuffle = useCallback(async () => {
    const params = new URLSearchParams({
      tx: String(randomInt(TILE_RANGE)),
      ty: String(randomInt(TILE_RANGE)),
      seed: String(randomInt(SEED_RANGE)),
      limit: String(PICK_COUNT),
    });
    try {
      const response = await fetch(`/api/tiles?${params}`);
      if (!response.ok) throw new Error(`Tiles request failed: ${response.status}`);
      const data: TileResponse = await response.json();
      setItems(data.items);
    } catch {
      setItems([]);
    }
  }, []);

  useEffect(() => {
    // Fetch on mount so each visit gets new picks.
    void shuffle();
  }, [shuffle]);

  if (items?.length === 0) return null;

  return (
    <section className="mt-14 w-full max-w-2xl" aria-label="Random items from the archive">
      <div className="mb-4 flex items-baseline justify-between gap-4">
        <h2 className="text-sm font-medium" style={{ color: "#aaa" }}>
          Or discover something from the archive
        </h2>
        <button
          type="button"
          onClick={() => void shuffle()}
          className="text-xs underline-offset-4 hover:underline hover:text-white"
          style={{ color: "#777" }}
        >
          Shuffle
        </button>
      </div>

      <ul className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {(items ?? Array.from({ length: PICK_COUNT }, () => null)).map((item, index) => (
          <li key={item?.id ?? `placeholder-${index}`}>
            {item ? (
              <a href={`/${item.id}`} className="group block text-left">
                <div
                  className="aspect-[2/3] overflow-hidden rounded-lg"
                  style={{ background: "#1a1a1a" }}
                >
                  <img
                    src={item.thumbnailUrl ?? undefined}
                    alt=""
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
                    loading="lazy"
                    decoding="async"
                  />
                </div>
                <p className="mt-2 line-clamp-2 text-xs leading-snug text-white/80 group-hover:text-white">
                  {item.title}
                </p>
                {item.year && <p className="mt-0.5 text-[11px] text-white/40">{item.year}</p>}
              </a>
            ) : (
              <div
                className="aspect-[2/3] rounded-lg"
                style={{
                  background: "linear-gradient(135deg, #1a1a1a 0%, #252525 50%, #1a1a1a 100%)",
                  backgroundSize: "200% 200%",
                  animation: "shimmer 1.5s ease-in-out infinite",
                }}
              />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
