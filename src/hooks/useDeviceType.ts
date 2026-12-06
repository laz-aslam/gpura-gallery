"use client";

import { useSyncExternalStore } from "react";

interface DeviceType {
  isMobile: boolean;
  isTouch: boolean;
  isDesktop: boolean;
}

const MOBILE_QUERY = "(max-width: 767px)";
const TOUCH_QUERY = "(pointer: coarse)";

/** The server renders the desktop layout; the client switches after hydration if needed. */
const SERVER_SNAPSHOT: DeviceType = { isMobile: false, isTouch: false, isDesktop: true };

let snapshot = SERVER_SNAPSHOT;
/** Hybrid devices report a fine pointer until they are touched. */
let hasTouched = false;

function getSnapshot(): DeviceType {
  const isMobile = window.matchMedia(MOBILE_QUERY).matches;
  const isTouch = hasTouched || window.matchMedia(TOUCH_QUERY).matches;
  // Return the same object while nothing changed, as useSyncExternalStore requires.
  if (snapshot.isMobile !== isMobile || snapshot.isTouch !== isTouch) {
    snapshot = { isMobile, isTouch, isDesktop: !isMobile && !isTouch };
  }
  return snapshot;
}

function subscribe(onChange: () => void): () => void {
  const queries = [window.matchMedia(MOBILE_QUERY), window.matchMedia(TOUCH_QUERY)];
  const onTouch = () => {
    hasTouched = true;
    onChange();
  };

  queries.forEach((query) => query.addEventListener("change", onChange));
  window.addEventListener("touchstart", onTouch, { once: true, passive: true });
  return () => {
    queries.forEach((query) => query.removeEventListener("change", onChange));
    window.removeEventListener("touchstart", onTouch);
  };
}

/**
 * Detects device type from screen size and input capabilities
 * - isMobile: Screen width < 768px
 * - isTouch: Device has a coarse pointer (touch screen) or has been touched
 * - isDesktop: Not mobile AND not primarily touch
 */
export function useDeviceType(): DeviceType {
  return useSyncExternalStore(subscribe, getSnapshot, () => SERVER_SNAPSHOT);
}
