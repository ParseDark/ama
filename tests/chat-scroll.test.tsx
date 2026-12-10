import { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { BOTTOM_THRESHOLD, useChatScroll } from "@/hooks/use-chat-scroll";

it("handles conditional auto-scroll, upward scroll gestures, resize, and 回到最新", async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

  let scrollHeight = 1000;
  let clientHeight = 400;
  let latestState!: ReturnType<typeof useChatScroll>;
  let scrollerEl!: HTMLElement;
  let resizeCallback: (() => void) | null = null;

  class MockResizeObserver {
    constructor(cb: () => void) {
      resizeCallback = cb;
    }
    observe() {}
    disconnect() {}
  }

  vi.stubGlobal("ResizeObserver", MockResizeObserver);

  function Harness({
    active = true,
    hasMessages = true,
    messages = [{ id: "1" }],
    status = "ready",
  }: {
    active?: boolean;
    hasMessages?: boolean;
    messages?: unknown[];
    status?: string;
  }) {
    const scrollerRef = useRef<HTMLElement>(null);
    const contentRef = useRef<HTMLDivElement>(null);
    const scroll = useChatScroll({
      scrollerRef,
      contentRef,
      active,
      hasMessages,
      messages,
      status,
    });
    latestState = scroll;
    return (
      <div>
        <main
          ref={(el) => {
            scrollerRef.current = el;
            if (el && !scrollerEl) {
              scrollerEl = el;
              Object.defineProperty(el, "scrollHeight", {
                configurable: true,
                get: () => scrollHeight,
              });
              Object.defineProperty(el, "clientHeight", {
                configurable: true,
                get: () => clientHeight,
              });
            }
          }}
        >
          <div ref={contentRef} />
        </main>
        {scroll.showScrollToLatest && (
          <button type="button" onClick={scroll.scrollToLatest}>
            回到最新
          </button>
        )}
      </div>
    );
  }

  const node = document.createElement("div");
  document.body.append(node);
  const root = createRoot(node);

  const button = () => node.querySelector("button");

  try {
    // 1. Initial render scrolls to the bottom and hides "回到最新".
    await act(async () => root.render(<Harness />));
    expect(scrollerEl.scrollTop).toBe(600);
    expect(button()).toBeNull();
    expect(latestState.showScrollToLatest).toBe(false);

    const scrollToSpy = vi.fn(
      (options?: ScrollToOptions | number, _y?: number) => {
        if (typeof options === "object" && options?.top !== undefined) {
          scrollerEl.scrollTop = options.top;
          scrollerEl.dispatchEvent(new Event("scroll"));
        }
      },
    );
    scrollerEl.scrollTo = scrollToSpy as any;

    // 2. Streaming updates while pinned at bottom auto-scroll to the new bottom and keep "回到最新" hidden.
    scrollHeight = 1400;
    await act(async () =>
      root.render(
        <Harness messages={[{ id: "1" }, { id: "2" }]} status="streaming" />,
      ),
    );
    expect(scrollerEl.scrollTop).toBe(1000);
    expect(button()).toBeNull();

    // 3. Scrolling upward unpins auto-scroll, shows "回到最新" beyond BOTTOM_THRESHOLD,
    //    and subsequent message/status updates do NOT auto-scroll.
    await act(async () => {
      scrollerEl.scrollTop = 500;
      scrollerEl.dispatchEvent(new Event("scroll"));
    });
    expect(button()?.textContent).toBe("回到最新");

    scrollHeight = 1800;
    await act(async () =>
      root.render(
        <Harness
          messages={[{ id: "1" }, { id: "2" }, { id: "3" }]}
          status="streaming"
        />,
      ),
    );
    expect(scrollerEl.scrollTop).toBe(500);
    expect(button()?.textContent).toBe("回到最新");

    // 6. Scrolling manually back down near the bottom hides "回到最新" and resumes auto-scroll.
    await act(async () => {
      scrollerEl.scrollTop = 1800 - 400 - (BOTTOM_THRESHOLD - 10);
      scrollerEl.dispatchEvent(new Event("scroll"));
    });
    expect(button()).toBeNull();

    scrollHeight = 2000;
    await act(async () =>
      root.render(
        <Harness
          messages={[{ id: "1" }, { id: "2" }, { id: "3" }, { id: "4" }]}
          status="streaming"
        />,
      ),
    );
    expect(scrollerEl.scrollTop).toBe(1600);
    expect(button()).toBeNull();

    // 4. Upward wheel (deltaY < 0) immediately unpins even within BOTTOM_THRESHOLD;
    //    subsequent growth does NOT auto-scroll and shows "回到最新" once beyond threshold.
    await act(async () => {
      scrollerEl.dispatchEvent(new WheelEvent("wheel", { deltaY: -10 }));
    });
    expect(button()).toBeNull(); // still within threshold

    scrollHeight = 2200;
    await act(async () => {
      resizeCallback?.();
    });
    expect(scrollerEl.scrollTop).toBe(1600);
    expect(button()?.textContent).toBe("回到最新");

    // 7. Clicking "回到最新" calls smooth scroll, hides the button, and resumes auto-scroll.
    await act(async () => {
      button()!.click();
    });
    expect(scrollToSpy).toHaveBeenCalledWith({
      top: 1800,
      behavior: "smooth",
    });
    expect(scrollerEl.scrollTop).toBe(1800);
    expect(button()).toBeNull();

    scrollHeight = 2400;
    await act(async () =>
      root.render(
        <Harness
          messages={[
            { id: "1" },
            { id: "2" },
            { id: "3" },
            { id: "4" },
            { id: "5" },
          ]}
          status="ready"
        />,
      ),
    );
    expect(scrollerEl.scrollTop).toBe(2000);

    // 5a. Upward touch swipe unpins auto-scroll.
    await act(async () => {
      const start = new Event("touchstart") as any;
      start.touches = [{ clientY: 100 }];
      scrollerEl.dispatchEvent(start);
      const move = new Event("touchmove") as any;
      move.touches = [{ clientY: 120 }];
      scrollerEl.dispatchEvent(move);
      scrollerEl.dispatchEvent(new Event("touchend"));
    });
    scrollHeight = 2600;
    await act(async () =>
      root.render(
        <Harness
          messages={[
            { id: "1" },
            { id: "2" },
            { id: "3" },
            { id: "4" },
            { id: "5" },
          ]}
          status="streaming"
        />,
      ),
    );
    expect(scrollerEl.scrollTop).toBe(2000);
    expect(button()?.textContent).toBe("回到最新");

    // 8. Calling pinToBottom (new message sent while scrolled up) snaps to bottom and re-enables auto-scroll.
    await act(async () => {
      latestState.pinToBottom();
    });
    expect(scrollerEl.scrollTop).toBe(2200);
    expect(button()).toBeNull();

    // 5b. Keyboard PageUp unpins auto-scroll.
    await act(async () => {
      scrollerEl.dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp" }));
    });
    scrollHeight = 2800;
    await act(async () =>
      root.render(
        <Harness messages={[{ id: "1" }, { id: "6" }]} status="streaming" />,
      ),
    );
    expect(scrollerEl.scrollTop).toBe(2200);
    expect(button()?.textContent).toBe("回到最新");

    // Reset back to bottom for shrink test.
    await act(async () => {
      latestState.pinToBottom();
    });
    expect(scrollerEl.scrollTop).toBe(2400);

    // 9. Shrinking scrollHeight while at the bottom does NOT falsely unpin.
    scrollHeight = 2300;
    await act(async () => {
      scrollerEl.scrollTop = 1900;
      scrollerEl.dispatchEvent(new Event("scroll"));
    });
    scrollHeight = 2500;
    await act(async () =>
      root.render(
        <Harness messages={[{ id: "1" }, { id: "7" }]} status="streaming" />,
      ),
    );
    expect(scrollerEl.scrollTop).toBe(2100);
    expect(button()).toBeNull();

    // 10. Toggling active false -> true restores unpinned scrollTop when scrolled up,
    //     and keeps pinned chats at the bottom.
    await act(async () => {
      scrollerEl.scrollTop = 700;
      scrollerEl.dispatchEvent(new Event("scroll"));
    });
    expect(button()?.textContent).toBe("回到最新");

    await act(async () =>
      root.render(
        <Harness
          active={false}
          messages={[{ id: "1" }, { id: "7" }]}
          status="ready"
        />,
      ),
    );
    // Simulate browser resetting scrollTop to 0 when hidden.
    scrollerEl.scrollTop = 0;
    await act(async () =>
      root.render(
        <Harness
          active={true}
          messages={[{ id: "1" }, { id: "7" }]}
          status="ready"
        />,
      ),
    );
    expect(scrollerEl.scrollTop).toBe(700);
    expect(button()?.textContent).toBe("回到最新");

    // Verify pinned chat stays at bottom across active toggle.
    await act(async () => {
      latestState.pinToBottom();
    });
    scrollHeight = 2700;
    await act(async () =>
      root.render(
        <Harness
          active={false}
          messages={[{ id: "1" }, { id: "8" }]}
          status="ready"
        />,
      ),
    );
    await act(async () =>
      root.render(
        <Harness
          active={true}
          messages={[{ id: "1" }, { id: "8" }]}
          status="ready"
        />,
      ),
    );
    expect(scrollerEl.scrollTop).toBe(2300);
    expect(button()).toBeNull();

    // 11. Clearing messages (hasMessages: false) hides "回到最新".
    await act(async () => {
      scrollerEl.scrollTop = 500;
      scrollerEl.dispatchEvent(new Event("scroll"));
    });
    expect(button()?.textContent).toBe("回到最新");
    await act(async () =>
      root.render(<Harness hasMessages={false} messages={[]} status="ready" />),
    );
    expect(button()).toBeNull();
    expect(latestState.showScrollToLatest).toBe(false);
  } finally {
    await act(async () => root.unmount());
    node.remove();
    vi.unstubAllGlobals();
  }
});
