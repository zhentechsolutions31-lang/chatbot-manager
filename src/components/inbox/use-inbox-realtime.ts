"use client";

import { useEffect, useRef } from "react";

/**
 * Phase 2 realtime choice: short polling every 5 seconds, paused while the
 * browser tab is hidden. Deliberately simple and swap-ready — callers only
 * supply a refresh callback, so an SSE/WebSocket transport can replace this
 * hook without changing the inbox UI.
 */
export const INBOX_POLL_MS = 5_000;

export function useInboxRealtime(refresh: () => void | Promise<void>, enabled = true) {
  const refreshRef = useRef(refresh);

  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  useEffect(() => {
    if (!enabled || typeof document === "undefined") {
      return;
    }

    let timer: ReturnType<typeof setInterval> | undefined;

    const tick = () => {
      if (!document.hidden) {
        void refreshRef.current();
      }
    };
    const start = () => {
      if (timer === undefined) {
        timer = setInterval(tick, INBOX_POLL_MS);
      }
    };
    const stop = () => {
      if (timer !== undefined) {
        clearInterval(timer);
        timer = undefined;
      }
    };
    const onVisibilityChange = () => {
      if (document.hidden) {
        stop();
      } else {
        tick(); // catch up immediately when the agent returns to the tab
        start();
      }
    };

    if (!document.hidden) {
      start();
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [enabled]);
}
