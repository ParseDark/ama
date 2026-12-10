import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";

export const BOTTOM_THRESHOLD = 40;

export function isNearBottom(
  el: Pick<HTMLElement, "scrollHeight" | "scrollTop" | "clientHeight">,
  threshold = BOTTOM_THRESHOLD,
): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= threshold;
}

export function isScrollable(
  el: Pick<HTMLElement, "scrollHeight" | "clientHeight">,
): boolean {
  return el.scrollHeight - el.clientHeight > 1;
}

export function useChatScroll({
  scrollerRef,
  contentRef,
  active,
  hasMessages,
  messages,
  status,
}: {
  scrollerRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLElement | null>;
  active: boolean;
  hasMessages: boolean;
  messages: unknown;
  status: string;
}) {
  const pinnedRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const lastScrollHeightRef = useRef(0);
  const touchStartYRef = useRef<number | null>(null);
  const wasActiveRef = useRef(active);
  const [showScrollToLatest, setShowScrollToLatest] = useState(false);

  const syncToBottom = useCallback((el: HTMLElement, smooth: boolean) => {
    const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (smooth && !reducedMotion && typeof el.scrollTo === "function") {
      lastScrollTopRef.current = el.scrollTop;
      lastScrollHeightRef.current = el.scrollHeight;
      el.scrollTo({ top: maxTop, behavior: "smooth" });
      return;
    }
    el.scrollTop = maxTop;
    lastScrollTopRef.current = el.scrollTop;
    lastScrollHeightRef.current = el.scrollHeight;
  }, []);

  const unpin = useCallback((el: HTMLElement) => {
    if (!isScrollable(el)) return;
    pinnedRef.current = false;
    if (!isNearBottom(el)) setShowScrollToLatest(true);
  }, []);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;

    const onScroll = () => {
      if (!active || el.clientHeight === 0) return;
      const prevTop = lastScrollTopRef.current;
      const prevHeight = lastScrollHeightRef.current;
      const currentTop = el.scrollTop;
      const currentHeight = el.scrollHeight;
      const nearBottom = isNearBottom(el);
      const scrolledUp =
        currentTop < prevTop - 1 &&
        (currentHeight >= prevHeight || !nearBottom);

      lastScrollTopRef.current = currentTop;
      lastScrollHeightRef.current = currentHeight;

      if (scrolledUp) {
        pinnedRef.current = false;
        setShowScrollToLatest(!nearBottom);
        return;
      }

      if (nearBottom) {
        if (
          !pinnedRef.current &&
          (currentTop > prevTop ||
            currentHeight < prevHeight ||
            !isScrollable(el))
        ) {
          pinnedRef.current = true;
        }
        setShowScrollToLatest(false);
        return;
      }

      if (!pinnedRef.current) setShowScrollToLatest(true);
    };

    const onWheel = (e: WheelEvent) => {
      if (active && el.clientHeight > 0 && e.deltaY < 0) unpin(el);
    };

    const onTouchStart = (e: TouchEvent) => {
      touchStartYRef.current = e.touches[0]?.clientY ?? null;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!active || el.clientHeight === 0) return;
      const y = e.touches[0]?.clientY;
      if (y === undefined) return;
      if (touchStartYRef.current !== null && y > touchStartYRef.current + 4) {
        unpin(el);
      }
      touchStartYRef.current = y;
    };

    const onTouchEnd = () => {
      touchStartYRef.current = null;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (!active || el.clientHeight === 0) return;
      if (e.key === "ArrowUp" || e.key === "PageUp" || e.key === "Home") {
        unpin(el);
      }
    };

    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("wheel", onWheel, { passive: true });
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: true });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", onTouchEnd, { passive: true });
    el.addEventListener("keydown", onKeyDown);

    return () => {
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
      el.removeEventListener("keydown", onKeyDown);
    };
  }, [scrollerRef, active, unpin]);

  const handleContentChange = useCallback(() => {
    const el = scrollerRef.current;
    if (!el || !active || el.clientHeight === 0) return;

    if (!hasMessages) {
      pinnedRef.current = true;
      lastScrollTopRef.current = el.scrollTop;
      lastScrollHeightRef.current = el.scrollHeight;
      setShowScrollToLatest(false);
      return;
    }

    if (pinnedRef.current) {
      syncToBottom(el, false);
      setShowScrollToLatest(false);
      return;
    }

    lastScrollHeightRef.current = el.scrollHeight;
    if (!isScrollable(el)) {
      pinnedRef.current = true;
      setShowScrollToLatest(false);
    } else {
      setShowScrollToLatest(!isNearBottom(el));
    }
  }, [scrollerRef, active, hasMessages, syncToBottom]);

  useLayoutEffect(() => {
    const el = scrollerRef.current;
    const becameActive = active && !wasActiveRef.current;
    wasActiveRef.current = active;
    if (!el || !active || el.clientHeight === 0) return;

    if (becameActive && !pinnedRef.current && hasMessages) {
      el.scrollTop = Math.min(
        lastScrollTopRef.current,
        Math.max(0, el.scrollHeight - el.clientHeight),
      );
      lastScrollTopRef.current = el.scrollTop;
      lastScrollHeightRef.current = el.scrollHeight;
      setShowScrollToLatest(!isNearBottom(el));
      return;
    }

    handleContentChange();
  }, [active, hasMessages, messages, status, scrollerRef, handleContentChange]);

  useEffect(() => {
    if (!active || typeof ResizeObserver === "undefined") return;
    const contentEl = contentRef.current;
    const scrollerEl = scrollerRef.current;
    if (!contentEl && !scrollerEl) return;

    const observer = new ResizeObserver(() => {
      handleContentChange();
    });
    if (contentEl) observer.observe(contentEl);
    if (scrollerEl) observer.observe(scrollerEl);

    return () => observer.disconnect();
  }, [active, contentRef, scrollerRef, handleContentChange]);

  const scrollToLatest = useCallback(() => {
    pinnedRef.current = true;
    setShowScrollToLatest(false);
    const el = scrollerRef.current;
    if (el && active && el.clientHeight > 0) syncToBottom(el, true);
  }, [scrollerRef, active, syncToBottom]);

  const pinToBottom = useCallback(() => {
    pinnedRef.current = true;
    setShowScrollToLatest(false);
    const el = scrollerRef.current;
    if (el && active && el.clientHeight > 0) syncToBottom(el, false);
  }, [scrollerRef, active, syncToBottom]);

  return {
    showScrollToLatest: hasMessages && showScrollToLatest,
    scrollToLatest,
    pinToBottom,
  };
}
