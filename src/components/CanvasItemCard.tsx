"use client";

import { useState, memo, useCallback, type MouseEvent } from "react";
import { smallCoverUrl } from "@/lib/covers";
import type { CanvasItem } from "@/lib/types";

interface CanvasItemCardProps {
  item: CanvasItem;
  onClick: () => void;
}

function CanvasItemCardComponent({ item, onClick }: CanvasItemCardProps) {
  // The small cover appears first; the full cover then fades in over it once loaded.
  const fullUrl = item.thumbnailUrl;
  const smallUrl = fullUrl ? smallCoverUrl(fullUrl) : null;
  const [baseUrl, setBaseUrl] = useState(smallUrl ?? fullUrl);
  // If no thumbnail URL, don't render at all
  const [imageState, setImageState] = useState<"loading" | "loaded" | "error">(
    fullUrl ? "loading" : "error"
  );
  const [fullLoaded, setFullLoaded] = useState(false);

  const handleLoad = useCallback(() => setImageState("loaded"), []);
  const handleError = useCallback(() => {
    // A cover without a small copy falls back to the full cover before the card gives up.
    if (fullUrl && baseUrl !== fullUrl) {
      setBaseUrl(fullUrl);
    } else {
      setImageState("error");
    }
  }, [baseUrl, fullUrl]);

  // Don't render cards without valid thumbnails or failed images
  if (!fullUrl || !baseUrl || imageState === "error") {
    return null;
  }

  const href = `/${item.id}`;

  const handleLinkClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (
      e.button !== 0 ||
      e.metaKey ||
      e.ctrlKey ||
      e.shiftKey ||
      e.altKey
    ) {
      return;
    }

    e.preventDefault();
    onClick();
  };

  return (
    <a
      href={href}
      className="canvas-card"
      style={{
        left: item.x,
        top: item.y,
        width: item.width,
        height: item.height,
        transform: item.rotation ? `rotate(${item.rotation}deg)` : undefined,
      }}
      onClick={handleLinkClick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick();
        }
      }}
      aria-label={`Open ${item.title}`}
    >
      {/* Loading skeleton */}
      {imageState === "loading" && (
        <div
          className="absolute inset-0"
          style={{ 
            background: "linear-gradient(135deg, #1a1a1a 0%, #252525 50%, #1a1a1a 100%)",
            backgroundSize: "200% 200%",
            animation: "shimmer 1.5s ease-in-out infinite",
          }}
        />
      )}

      {/* Image */}
      <img
        src={baseUrl}
        alt={item.title}
        className={`w-full h-full object-cover transition-opacity duration-200 ${
          imageState === "loaded" ? "opacity-100" : "opacity-0"
        }`}
        onLoad={handleLoad}
        onError={handleError}
        loading="lazy"
        decoding="async"
        draggable={false}
      />

      {/* Full cover, sharp on high-density screens and when the card scales up on hover */}
      {imageState === "loaded" && baseUrl !== fullUrl && (
        <img
          src={fullUrl}
          alt=""
          aria-hidden="true"
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${
            fullLoaded ? "opacity-100" : "opacity-0"
          }`}
          onLoad={() => setFullLoaded(true)}
          decoding="async"
          draggable={false}
        />
      )}

      {/* Hover overlay with title */}
      <div className="card-overlay">
        <p className="text-white text-xs font-medium leading-tight line-clamp-2">
          {item.title}
        </p>
        {item.year && (
          <p className="text-white/60 text-[10px] mt-1">{item.year}</p>
        )}
      </div>
    </a>
  );
}

export const CanvasItemCard = memo(CanvasItemCardComponent, (prev, next) => {
  return (
    prev.item.id === next.item.id &&
    prev.item.x === next.item.x &&
    prev.item.y === next.item.y &&
    prev.item.thumbnailUrl === next.item.thumbnailUrl
  );
});
