"use client";

import { useEffect, useRef, useCallback, useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { collectTileItems, layoutSearchResults, useCanvasStore } from "@/store/canvas-store";
import { useDeviceType } from "@/hooks/useDeviceType";
import { CanvasItemCard } from "./CanvasItemCard";
import { getVisibleTiles, cullItems, TILE_DIMENSIONS, repackItemsToGrid, hasActiveFilters } from "@/lib/canvas-utils";

/** Fraction of momentum velocity kept per 60 Hz frame; applied per millisecond so all refresh rates glide alike. */
const FRICTION_PER_FRAME = 0.92;
const FRAME_MS = 1000 / 60;
/** Velocities in px/ms. A release faster than START starts momentum, which stops below STOP. */
const MOMENTUM_START_VELOCITY = 1.5 / FRAME_MS;
const MOMENTUM_STOP_VELOCITY = 0.3 / FRAME_MS;
/** A pointer held still this long before release does not fling. */
const MAX_RELEASE_PAUSE_MS = 80;
const WHEEL_PAN_SPEED = 1.2;
const WHEEL_LINE_HEIGHT = 16;

export function InfiniteCanvas() {
  const containerRef = useRef<HTMLDivElement>(null);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const velocityRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const lastTimeRef = useRef<number>(0);
  const momentumRef = useRef<number | null>(null);
  const tileLoadTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const hasDraggedRef = useRef(false); // Track if actual movement occurred
  const { isTouch } = useDeviceType();

  const {
    cameraX,
    cameraY,
    viewportWidth,
    viewportHeight,
    isDragging,
    query,
    filters,
    tiles,
    isSearchMode,
    search,
  } = useCanvasStore(
    useShallow((s) => ({
      cameraX: s.cameraX,
      cameraY: s.cameraY,
      viewportWidth: s.viewportWidth,
      viewportHeight: s.viewportHeight,
      isDragging: s.isDragging,
      query: s.query,
      filters: s.filters,
      tiles: s.tiles,
      isSearchMode: s.isSearchMode,
      search: s.search,
    }))
  );
  // Actions never change, so reading them once keeps them out of every render's comparison.
  const { pan, setViewport, setDragging, loadTile, setSelectedItem, loadMoreSearchResults } =
    useCanvasStore.getState();

  // Handle viewport resize
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const updateSize = () => {
      const rect = container.getBoundingClientRect();
      setViewport(rect.width, rect.height);
    };

    updateSize();

    const observer = new ResizeObserver(updateSize);
    observer.observe(container);

    return () => observer.disconnect();
  }, [setViewport]);

  const loadVisibleTiles = useCallback(() => {
    if (viewportWidth === 0 || viewportHeight === 0) return;

    const visibleTiles = getVisibleTiles(
      cameraX,
      cameraY,
      viewportWidth,
      viewportHeight
    );

    const shouldPrefetchFilteredTiles = hasActiveFilters(filters) && !isSearchMode;
    const tileEntries = new Map<string, { tileX: number; tileY: number }>();

    for (const tile of visibleTiles) {
      tileEntries.set(`${tile.tileX},${tile.tileY}`, tile);
    }

    if (shouldPrefetchFilteredTiles) {
      const centerTileX = Math.floor((-cameraX + viewportWidth / 2) / TILE_DIMENSIONS.width);
      const centerTileY = Math.floor((-cameraY + viewportHeight / 2) / TILE_DIMENSIONS.height);

      for (let tx = centerTileX - 2; tx <= centerTileX + 2; tx++) {
        for (let ty = centerTileY - 2; ty <= centerTileY + 2; ty++) {
          tileEntries.set(`${tx},${ty}`, { tileX: tx, tileY: ty });
        }
      }
    }

    // Load center tiles first
    const centerX = -cameraX + viewportWidth / 2;
    const centerY = -cameraY + viewportHeight / 2;

    const sortedTiles = Array.from(tileEntries.values()).sort((a, b) => {
      const distA = Math.abs(a.tileX * TILE_DIMENSIONS.width - centerX) + 
                    Math.abs(a.tileY * TILE_DIMENSIONS.height - centerY);
      const distB = Math.abs(b.tileX * TILE_DIMENSIONS.width - centerX) + 
                    Math.abs(b.tileY * TILE_DIMENSIONS.height - centerY);
      return distA - distB;
    });

    sortedTiles.forEach(({ tileX, tileY }) => {
      loadTile(tileX, tileY);
    });
  }, [cameraX, cameraY, viewportWidth, viewportHeight, loadTile, filters, isSearchMode]);

  // Load tiles once the viewport is measured and as the camera, query, or filters change:
  // debounced while dragging, immediately otherwise. Search mode shows results, not tiles.
  useEffect(() => {
    if (isSearchMode) return;

    if (tileLoadTimeoutRef.current) {
      clearTimeout(tileLoadTimeoutRef.current);
    }

    if (isDragging) {
      tileLoadTimeoutRef.current = setTimeout(loadVisibleTiles, 150);
    } else {
      loadVisibleTiles();
    }

    return () => {
      if (tileLoadTimeoutRef.current) {
        clearTimeout(tileLoadTimeoutRef.current);
      }
    };
  }, [isDragging, loadVisibleTiles, isSearchMode]);

  // Lay items out only when their data changes; panning only re-culls them below.
  const searchItems = useMemo(
    () => (isSearchMode ? layoutSearchResults(search.results, viewportWidth) : []),
    [isSearchMode, search.results, viewportWidth]
  );

  const tileItems = useMemo(() => {
    if (isSearchMode) return [];
    const allItems = collectTileItems(tiles, query, filters);
    // When filters are active, repack items into a dense grid
    return hasActiveFilters(filters) ? repackItemsToGrid(allItems) : allItems;
  }, [isSearchMode, tiles, query, filters]);

  // Load more search results when scrolling near the bottom of the current results
  useEffect(() => {
    if (!isSearchMode || !search.hasMore || search.loading || searchItems.length === 0) return;

    const lastItem = searchItems[searchItems.length - 1];
    const bottomOfContent = lastItem.y + lastItem.height;
    const viewBottom = -cameraY + viewportHeight;

    if (viewBottom > bottomOfContent - 500) {
      loadMoreSearchResults();
    }
  }, [cameraY, viewportHeight, isSearchMode, search.hasMore, search.loading, searchItems, loadMoreSearchResults]);

  const visibleItems = useMemo(
    () => cullItems(isSearchMode ? searchItems : tileItems, cameraX, cameraY, viewportWidth, viewportHeight),
    [isSearchMode, searchItems, tileItems, cameraX, cameraY, viewportWidth, viewportHeight]
  );

  const stopMomentum = useCallback(() => {
    if (momentumRef.current) {
      cancelAnimationFrame(momentumRef.current);
      momentumRef.current = null;
    }
  }, []);

  // Glide with the release velocity, decaying by elapsed time rather than per frame.
  const startMomentum = useCallback(() => {
    let last = performance.now();

    const step = (now: number) => {
      const dt = Math.min(now - last, 64); // A backgrounded tab should not jump on return.
      last = now;

      const decay = Math.pow(FRICTION_PER_FRAME, dt / FRAME_MS);
      const velocity = velocityRef.current;
      velocity.x *= decay;
      velocity.y *= decay;

      if (Math.hypot(velocity.x, velocity.y) < MOMENTUM_STOP_VELOCITY) {
        momentumRef.current = null;
        return;
      }

      pan(velocity.x * dt, velocity.y * dt);
      momentumRef.current = requestAnimationFrame(step);
    };

    momentumRef.current = requestAnimationFrame(step);
  }, [pan]);

  useEffect(() => {
    stopMomentum();
    velocityRef.current = { x: 0, y: 0 };
    lastPointerRef.current = null;
    hasDraggedRef.current = false;
    setDragging(false);
  }, [filters, isSearchMode, setDragging, stopMomentum]);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (e.button !== 0) return;

      stopMomentum();
      setDragging(true);
      hasDraggedRef.current = false;
      lastPointerRef.current = { x: e.clientX, y: e.clientY };
      lastTimeRef.current = performance.now();
      velocityRef.current = { x: 0, y: 0 };

      // Capture on the pressed element, so a click still reaches the card under it.
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
    },
    [setDragging, stopMomentum]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!isDragging || !lastPointerRef.current) return;

      const now = performance.now();
      const dt = now - lastTimeRef.current;

      const deltaX = e.clientX - lastPointerRef.current.x;
      const deltaY = e.clientY - lastPointerRef.current.y;

      // Mark as dragged if movement exceeds threshold (5px)
      if (Math.abs(deltaX) > 5 || Math.abs(deltaY) > 5) {
        hasDraggedRef.current = true;
      }

      // Velocity in px/ms, smoothed so a single jittery event does not dominate.
      if (dt > 0) {
        velocityRef.current = {
          x: (deltaX / dt) * 0.6 + velocityRef.current.x * 0.4,
          y: (deltaY / dt) * 0.6 + velocityRef.current.y * 0.4,
        };
      }

      pan(deltaX, deltaY);

      lastPointerRef.current = { x: e.clientX, y: e.clientY };
      lastTimeRef.current = now;
    },
    [isDragging, pan]
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent) => {
      if (!lastPointerRef.current) return;

      setDragging(false);
      lastPointerRef.current = null;

      const target = e.target as HTMLElement;
      if (target.hasPointerCapture(e.pointerId)) {
        target.releasePointerCapture(e.pointerId);
      }

      const pausedBeforeRelease = performance.now() - lastTimeRef.current > MAX_RELEASE_PAUSE_MS;
      const { x, y } = velocityRef.current;
      if (e.type === "pointerup" && !pausedBeforeRelease && Math.hypot(x, y) > MOMENTUM_START_VELOCITY) {
        startMomentum();
      }
    },
    [setDragging, startMomentum]
  );

  // React registers wheel listeners as passive, where preventDefault is ignored, so the
  // listener that stops the page from scrolling or zooming is attached natively.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      stopMomentum();

      // Firefox can report wheel deltas in lines rather than pixels.
      const unit = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? WHEEL_LINE_HEIGHT : 1;
      const deltaX = e.deltaX * unit * WHEEL_PAN_SPEED;
      const deltaY = e.deltaY * unit * WHEEL_PAN_SPEED;
      // Shift turns a vertical wheel into horizontal panning.
      if (e.shiftKey) {
        pan(-deltaY, 0);
      } else {
        pan(-deltaX, -deltaY);
      }
    };

    container.addEventListener("wheel", handleWheel, { passive: false });
    return () => container.removeEventListener("wheel", handleWheel);
  }, [pan, stopMomentum]);

  // Handle card click - only open if no actual dragging occurred
  const handleCardClick = useCallback(
    (itemId: string) => {
      if (!hasDraggedRef.current) {
        setSelectedItem(itemId);
      }
    },
    [setSelectedItem]
  );

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopMomentum();
      if (tileLoadTimeoutRef.current) {
        clearTimeout(tileLoadTimeoutRef.current);
      }
    };
  }, [stopMomentum]);

  return (
    <div
      ref={containerRef}
      className={`absolute inset-0 overflow-hidden ${
        isDragging ? "canvas-grabbing" : "canvas-grab"
      }`}
      // touch-action none: the canvas pans itself, so the browser must not claim touch drags.
      style={{ background: "#0a0a0a", touchAction: "none" }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onPointerLeave={handlePointerUp}
      role="application"
      aria-label={isTouch ? "Infinite canvas - swipe to explore" : "Infinite canvas - drag to pan"}
    >
      {/* Canvas layer */}
      <div
        className="absolute will-change-transform"
        style={{
          transform: `translate3d(${cameraX}px, ${cameraY}px, 0)`,
        }}
      >
        {visibleItems.map((item) => (
          <CanvasItemCard
            key={`${item.id}:${item.tileX}:${item.tileY}:${item.x}:${item.y}`}
            item={item}
            onClick={() => handleCardClick(item.id)}
          />
        ))}
      </div>

      {/* Search empty state */}
      {isSearchMode && !search.loading && search.results.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="text-center">
            <p className="text-lg" style={{ color: "rgba(255,255,255,0.5)" }}>
              No results found
            </p>
            <p className="text-sm mt-1" style={{ color: "rgba(255,255,255,0.3)" }}>
              Try a different search term
            </p>
          </div>
        </div>
      )}

      {/* Subtle vignette */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background: "radial-gradient(ellipse at center, transparent 0%, rgba(0,0,0,0.3) 100%)",
        }}
      />

    </div>
  );
}
