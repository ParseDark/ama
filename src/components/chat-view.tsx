import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { useChat } from "@ai-sdk/react";
import {
  lastAssistantMessageIsCompleteWithApprovalResponses,
  type UIMessage,
} from "ai";
import {
  Globe,
  Trash2,
  Plus,
  History,
  Settings as SettingsIcon,
  Camera,
  ArrowUp,
  ArrowDown,
  Square,
  X,
  Sparkles,
} from "lucide-react";
import { Menu } from "@base-ui/react/menu";
import { LocalChatTransport } from "@/lib/local-chat-transport";
import { withoutRetiredWorkspaceTools } from "@/lib/retired-workspace-tools";
import { saveSession, deleteSession } from "@/lib/sessions";
import { captureActiveTab } from "@/lib/active-tab";
import { captureFullPage } from "@/lib/full-page-capture";
import { logMemoryEvent } from "@/lib/memory/store";
import { runLearning } from "@/lib/memory/learning";
import { isReadyToSuggest } from "@/lib/memory/merger";
import { useMemory } from "@/hooks/use-memory";
import { useActiveTab } from "@/hooks/use-active-tab";
import { useComposerFocus } from "@/hooks/use-composer-focus";
import { useChatScroll } from "@/hooks/use-chat-scroll";
import { hostnameOf } from "@/lib/url";
import {
  requestedComposerTool,
  type ComposerToolCatalog,
} from "@/lib/composer-tools";
import type { Settings } from "@/lib/settings";
import { updateSettings } from "@/lib/settings";
import { Button } from "./ui/button";
import { Tooltip } from "./ui/tooltip";
import { ModelPicker } from "./model-picker";
import { ChatMessage } from "./chat-message";
import { MemorySuggestion } from "./memory-suggestion";
import { ContextMeter, currentModelInfo, lastUsage } from "./context-meter";
import { CompactControls } from "./compact-controls";
import { useCompact } from "@/hooks/use-compact";
import { CommandMenu } from "./command-menu";
import { MemorySaveForm } from "./memory-save-form";
import {
  commandQuery,
  matchingCommands,
  parseComposerCommand,
  type ComposerCommand,
  type ComposerCommandId,
} from "@/lib/composer-commands";
export function ChatView({
  id,
  initialMessages,
  settings,
  active = true,
  onSettingsChange,
  onNew,
  onClearError,
  onHistory,
  onSettings,
  onMemory,
}: {
  id: string;
  initialMessages: UIMessage[];
  settings: Settings;
  active?: boolean;
  onSettingsChange: (s: Settings) => void;
  onNew: () => void;
  onClearError: (error: unknown) => void;
  onHistory: () => void;
  onSettings: () => void;
  onMemory: () => void;
}) {
  const transport = useMemo(
    () =>
      new LocalChatTransport({
        saveSettings: async (s) => {
          await updateSettings(() => s);
        },
      }),
    [],
  );
  const {
    messages,
    status,
    error,
    sendMessage,
    stop,
    setMessages,
    regenerate,
    addToolApprovalResponse,
  } = useChat({
    id,
    messages: initialMessages,
    transport,
    onFinish: ({ message, isAbort, isError, isDisconnect }) => {
      // useChat may cancel stream consumption before transport abort metadata is
      // delivered. Finalize locally so stopped/error history never claims success.
      if (!isAbort && !isError && !isDisconnect) return;
      const generationStats = transport.interruptStats(
        id,
        isAbort ? "stopped" : "error",
      );
      if (!generationStats) return;
      setMessages((current) =>
        current.map((m) =>
          m.id === message.id
            ? { ...m, metadata: { ...(m.metadata as object), generationStats } }
            : m,
        ),
      );
    },
    sendAutomaticallyWhen: ({ messages }) =>
      lastAssistantMessageIsCompleteWithApprovalResponses({
        messages: withoutRetiredWorkspaceTools(messages.slice(-1)),
      }),
  });
  const currentModel = settings.providers[settings.provider];
  useEffect(
    () => () => transport.clearCapture(),
    [
      transport,
      id,
      settings.provider,
      currentModel.model,
      currentModel.baseURL,
      currentModel.apiKey,
    ],
  );
  const tab = useActiveTab(),
    domain = hostnameOf(tab?.url),
    { memories, enabled } = useMemory();
  const [text, setText] = useState(""),
    [images, setImages] = useState<string[]>([]),
    [captureError, setCaptureError] = useState(""),
    [capturing, setCapturing] = useState(false);
  const composer = useRef<HTMLTextAreaElement>(null);
  useComposerFocus(composer, active);
  const scrollerRef = useRef<HTMLElement>(null),
    contentRef = useRef<HTMLDivElement>(null),
    busy = status === "submitted" || status === "streaming",
    clearing = useRef(false);
  const { showScrollToLatest, scrollToLatest, pinToBottom } = useChatScroll({
    scrollerRef,
    contentRef,
    active,
    hasMessages: messages.length > 0,
    messages,
    status,
  });
  useEffect(() => {
    if (!busy && !clearing.current && messages.length)
      void saveSession(id, messages);
  }, [messages, busy, id]);
  useEffect(() => {
    if (status !== "ready") return;
    const timer = setTimeout(() => void runLearning(), 300000);
    return () => clearTimeout(timer);
  }, [status, messages]);
  // Remount first so a user who types immediately lands in the new chat. The
  // old ID is tombstoned afterwards; a running tool cannot resurrect its data.
  const clear = useCallback(() => {
    clearing.current = true;
    transport.clearCapture();
    stop();
    setMessages([]);
    setImages([]);
    setCaptureError("");
    onNew();
    void deleteSession(id).catch(onClearError);
  }, [id, stop, setMessages, onNew, onClearError, transport]);
  useEffect(() => {
    const fn = () => void clear();
    window.addEventListener("ama:clear-chat", fn);
    return () => window.removeEventListener("ama:clear-chat", fn);
  }, [clear]);
  const compactControl = useCompact({ id, messages, busy, transport });
  const compacting = compactControl.running;
  const [caret, setCaret] = useState(0),
    [selectionEnd, setSelectionEnd] = useState(0);
  const [composerFocused, setComposerFocused] = useState(false),
    [composing, setComposing] = useState(false);
  const [menuDismissed, setMenuDismissed] = useState(false),
    [commandIndex, setCommandIndex] = useState(0);
  const [commandError, setCommandError] = useState(""),
    [commandNotice, setCommandNotice] = useState("");
  const [memoryDraft, setMemoryDraft] = useState<{
    text: string;
    domain?: string;
    incognito?: boolean;
  } | null>(null);
  const query = commandQuery(text, caret, selectionEnd);
  const [toolCatalog, setToolCatalog] = useState<ComposerToolCatalog>({
    tools: [],
    errors: [],
  });
  const [toolsLoading, setToolsLoading] = useState(false);
  const [catalogVersion, setCatalogVersion] = useState(0);
  const wantsTools = active && composerFocused && query !== null;
  useEffect(() => {
    if (!wantsTools) return;
    let alive = true;
    setToolsLoading(true);
    const timeout = setTimeout(() => {
      if (alive) {
        setToolsLoading(false);
        setToolCatalog((c) => ({
          ...c,
          errors: [
            "Tool discovery is taking longer than expected. Check MCP settings or retry.",
          ],
        }));
      }
    }, 8000);
    void transport
      .composerTools(id, (catalog) => {
        if (alive) setToolCatalog(catalog);
      })
      .then((catalog) => {
        if (alive) setToolCatalog(catalog);
      })
      .catch((e) => {
        if (alive)
          setToolCatalog({
            tools: [],
            errors: [e instanceof Error ? e.message : String(e)],
          });
      })
      .finally(() => {
        clearTimeout(timeout);
        if (alive) setToolsLoading(false);
      });
    return () => {
      alive = false;
      clearTimeout(timeout);
    };
  }, [
    wantsTools,
    transport,
    id,
    settings.mcpServers,
    settings.webSearch,
    catalogVersion,
  ]);
  const commands = matchingCommands(query?.query ?? "", toolCatalog.tools);
  const selectedIndex = Math.min(
    commandIndex,
    Math.max(0, commands.length - 1),
  );
  const menuOpen =
    active &&
    composerFocused &&
    !composing &&
    !menuDismissed &&
    query !== null &&
    memoryDraft === null;
  const reasons: Partial<Record<ComposerCommandId, string>> = {
    compact: images.length
      ? "Remove screenshots before running a command."
      : compactControl.disabledReason,
    memory: !enabled
      ? "Memory is off. Open @memory-list to enable it."
      : busy || compacting
        ? "Wait for the current reply or Compact to finish."
        : images.length
          ? "Remove screenshots before running a command."
          : "",
    tools: images.length ? "Remove screenshots before running a command." : "",
    "memory-list": images.length
      ? "Remove screenshots before running a command."
      : "",
  };
  const completeCommand = (command: ComposerCommand) => {
    if (!query) return;
    if (reasons[command.id]) {
      setCommandError(reasons[command.id]!);
      return;
    }
    const value =
      text.slice(0, query.start) + `@${command.id} ` + text.slice(query.end);
    const position = query.start + command.id.length + 2;
    setText(value);
    setCaret(position);
    setSelectionEnd(position);
    setMenuDismissed(true);
    setCommandError("");
    requestAnimationFrame(() => {
      composer.current?.focus();
      composer.current?.setSelectionRange(position, position);
    });
  };
  const send = (value = text) => {
    const command = parseComposerCommand(value);
    setCommandError("");
    setCommandNotice("");
    if (command?.id === "tools") {
      if (command.argument) {
        setCommandError(
          "@tools does not accept arguments. Choose a tool from the menu.",
        );
        return;
      }
      setText("@tool:");
      setCaret(6);
      setSelectionEnd(6);
      setMenuDismissed(false);
      setCatalogVersion((v) => v + 1);
      requestAnimationFrame(() => composer.current?.focus());
      return;
    }
    const selectedTool = requestedComposerTool(value);
    if (selectedTool) {
      if (!toolCatalog.tools.some((t) => t.name === selectedTool.name)) {
        setCommandError("Tool unavailable. Type @tools to refresh the list.");
        return;
      }
      if (!selectedTool.argument) {
        setCommandError(
          "Describe what you want this tool to do before sending. The model prepares arguments; normal approvals still apply.",
        );
        return;
      }
    }
    if (command) {
      if (images.length) {
        setCommandError(
          "Commands do not use screenshots. Remove the attachments or send a normal message.",
        );
        return;
      }
      if (reasons[command.id]) {
        setCommandError(reasons[command.id]!);
        return;
      }
      if (command.id !== "memory" && command.argument) {
        setCommandError(
          `@${command.id} does not accept text. Send the message separately.`,
        );
        return;
      }
      setMenuDismissed(true);
      if (command.id === "memory") {
        setMemoryDraft({
          text: command.argument,
          domain,
          incognito: tab?.incognito,
        });
        return;
      }
      setText("");
      if (command.id === "memory-list") onMemory();
      else void compactControl.compact();
      return;
    }
    if (!selectedTool && /^\s*@[^\s@]*(?:\s|$)/u.test(value)) {
      setCommandError(
        "Unknown command. Type @ to choose an available command, or write a normal message.",
      );
      return;
    }
    if (
      busy ||
      compacting ||
      memoryDraft !== null ||
      (!value.trim() && !images.length)
    )
      return;
    const content =
      value.trim() ||
      (images.length ? "What is shown in this screenshot?" : "");
    pinToBottom();
    void sendMessage({
      text: content,
      files: images.map((url) => ({
        type: "file" as const,
        mediaType: "image/jpeg",
        url,
      })),
      metadata: { domain, incognito: tab?.incognito ?? false },
    });
    setText("");
    setImages([]);
  };
  const attach = async (full: boolean) => {
    setCapturing(true);
    setCaptureError("");
    try {
      const image = await (full ? captureFullPage() : captureActiveTab());
      setImages((v) => [...v, image]);
    } catch (e) {
      setCaptureError(e instanceof Error ? e.message : String(e));
    } finally {
      setCapturing(false);
    }
  };
  const usage = lastUsage(messages);
  const suggestion = enabled
    ? memories.find(
        (m) =>
          isReadyToSuggest(m) &&
          (m.scope === "global" || m.scope === `domain:${domain}`),
      )
    : undefined;
  return (
    <div className="chat-view">
      <header className="chat-header">
        <div className="page-badge" title={tab?.url}>
          {tab?.favIconUrl ? (
            <img src={tab.favIconUrl} alt="" />
          ) : (
            <Globe size={15} />
          )}
          <span>{tab?.title ?? "Current page"}</span>
        </div>
        <div className="row header-actions">
          <Tooltip label="Clear chat (⌥⇧L)">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Clear chat (⌥⇧L)"
              onClick={() => void clear()}
            >
              <Trash2 size={16} />
            </Button>
          </Tooltip>
          <Tooltip label="New chat">
            <Button
              variant="ghost"
              size="icon"
              aria-label="New chat"
              onClick={onNew}
            >
              <Plus size={18} />
            </Button>
          </Tooltip>
          <Tooltip label="Chats">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Chats"
              onClick={onHistory}
            >
              <History size={17} />
            </Button>
          </Tooltip>
          <Tooltip label="Settings">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Settings"
              onClick={onSettings}
            >
              <SettingsIcon size={17} />
            </Button>
          </Tooltip>
        </div>
      </header>
      <div className="message-stage">
        <main ref={scrollerRef} className="message-scroller">
          <div ref={contentRef} className="message-list">
            {settings.dangerMode === true && (
              <p className="hint" role="status">
                Danger mode ON · Memory and browser actions run without
                approval.
              </p>
            )}
            {messages.length ? (
              messages.map((m, i) => (
                <ChatMessage
                  key={m.id}
                  message={m}
                  streaming={
                    busy && i === messages.length - 1 && m.role === "assistant"
                  }
                  onApproval={(v) => void addToolApprovalResponse(v)}
                />
              ))
            ) : (
              <div className="chat-empty">
                <div className="ama-mark">
                  <Sparkles size={26} />
                </div>
                <span className="eyebrow">A LITTLE MORE CONTEXT</span>
                <h1>Ask about this page</h1>
                <p>
                  The current tab is read as Markdown each time you send a
                  message.
                </p>
                <div className="suggestions">
                  {[
                    "总结一下这个页面",
                    "What are the key points?",
                    "这个项目是做什么的？怎么上手？",
                  ].map((t) => (
                    <button key={t} onClick={() => send(t)}>
                      {t}
                      <ArrowUp size={13} />
                    </button>
                  ))}
                </div>
              </div>
            )}
            {status === "submitted" && <p className="reading">Reading page…</p>}
          </div>
        </main>
        {showScrollToLatest && (
          <button
            type="button"
            className="scroll-to-latest"
            onClick={scrollToLatest}
          >
            <ArrowDown size={14} />
            <span>回到最新</span>
          </button>
        )}
      </div>
      <div className="composer-area">
        {suggestion && <MemorySuggestion memory={suggestion} />}{" "}
        {(error || captureError) && (
          <div className="alert" role="alert">
            {captureError || error?.message}
            {error && (
              <Button
                size="sm"
                variant="ghost"
                disabled={compacting}
                onClick={() => {
                  pinToBottom();
                  void regenerate();
                }}
              >
                Retry
              </Button>
            )}
          </div>
        )}
        <CompactControls control={compactControl} />
        {commandError && (
          <p className="alert" role="alert">
            {commandError}
          </p>
        )}
        {commandNotice && (
          <p className="hint" role="status">
            {commandNotice}
          </p>
        )}
        {memoryDraft !== null && (
          <MemorySaveForm
            initialText={memoryDraft.text}
            domain={memoryDraft.domain}
            incognito={memoryDraft.incognito}
            enabled={enabled}
            onCancel={() => {
              setMemoryDraft(null);
              requestAnimationFrame(() => composer.current?.focus());
            }}
            onSaved={(saved) => {
              setMemoryDraft(null);
              setText("");
              setCommandNotice(`Memory saved: ${saved}`);
              requestAnimationFrame(() => composer.current?.focus());
            }}
          />
        )}
        <div className="composer">
          {menuOpen && (
            <CommandMenu
              commands={commands}
              selected={selectedIndex}
              reasons={reasons}
              onSelect={completeCommand}
              onHighlight={setCommandIndex}
              loading={toolsLoading}
              errors={toolCatalog.errors}
            />
          )}
          {images.length > 0 && (
            <div className="attachments">
              {images.map((url, i) => (
                <div key={i}>
                  <img src={url} alt={`Screenshot ${i + 1}`} />
                  <button
                    aria-label={`Remove screenshot ${i + 1}`}
                    onClick={() =>
                      setImages((v) => v.filter((_, n) => n !== i))
                    }
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
          <textarea
            ref={composer}
            aria-label="Message"
            placeholder="Ask anything, or type @ for commands…"
            value={text}
            aria-autocomplete="list"
            aria-haspopup="listbox"
            aria-controls={menuOpen ? "composer-commands" : undefined}
            aria-expanded={menuOpen}
            aria-activedescendant={
              menuOpen && commands[selectedIndex]
                ? `command-${commands[selectedIndex].id}`
                : undefined
            }
            disabled={memoryDraft !== null}
            onFocus={() => setComposerFocused(true)}
            onBlur={() => setComposerFocused(false)}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
            onSelect={(e) => {
              setCaret(e.currentTarget.selectionStart);
              setSelectionEnd(e.currentTarget.selectionEnd);
            }}
            onChange={(e) => {
              setText(e.target.value);
              setCaret(e.target.selectionStart);
              setSelectionEnd(e.target.selectionEnd);
              setMenuDismissed(false);
              setCommandIndex(0);
              setCommandError("");
              setCommandNotice("");
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || composing || e.keyCode === 229)
                return;
              if (menuOpen) {
                if (e.key === "Escape") {
                  e.preventDefault();
                  setMenuDismissed(true);
                  return;
                }
                if (
                  (e.key === "ArrowDown" || e.key === "ArrowUp") &&
                  commands.length
                ) {
                  e.preventDefault();
                  setCommandIndex(
                    (selectedIndex +
                      (e.key === "ArrowDown" ? 1 : -1) +
                      commands.length) %
                      commands.length,
                  );
                  return;
                }
                if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
                  if (commands[selectedIndex]) {
                    e.preventDefault();
                    completeCommand(commands[selectedIndex]);
                    return;
                  }
                }
              }
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                send();
              }
            }}
          />
          <div className="composer-toolbar">
            <Menu.Root>
              <Menu.Trigger
                className="camera-button"
                aria-label="Attach screenshot"
                disabled={capturing || memoryDraft !== null}
              >
                <Camera size={17} />
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Positioner side="top" sideOffset={8}>
                  <Menu.Popup className="menu-popup">
                    <Menu.Item onClick={() => void attach(false)}>
                      Visible area
                    </Menu.Item>
                    <Menu.Item onClick={() => void attach(true)}>
                      Full page
                    </Menu.Item>
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.Root>
            <ModelPicker settings={settings} onChange={onSettingsChange} />
            <span className="spacer" />
            {busy ? (
              <Button
                size="icon"
                aria-label="Stop"
                onClick={() => {
                  stop();
                  if (!tab?.incognito)
                    void logMemoryEvent({
                      ts: Date.now(),
                      type: "stop",
                      domain,
                      sessionId: id,
                    });
                }}
              >
                <Square size={14} />
              </Button>
            ) : (
              <Button
                size="icon"
                aria-label="Send"
                disabled={
                  capturing ||
                  compacting ||
                  memoryDraft !== null ||
                  (!text.trim() && !images.length)
                }
                onClick={() => send()}
              >
                <ArrowUp size={17} />
              </Button>
            )}
          </div>
        </div>
        <div className={`composer-footer${usage ? " has-status" : ""}`}>
          {usage ? (
            <>
              <ContextMeter
                settings={settings}
                usage={usage}
                info={currentModelInfo(settings)}
                infoFetched={
                  settings.providers[settings.provider]?.modelInfo !== undefined
                }
              />
              <span
                className="composer-shortcuts"
                aria-label="Keyboard shortcuts"
              >
                <kbd>@</kbd> · <kbd>↵</kbd>
              </span>
            </>
          ) : (
            <span className="composer-hint-text">
              <kbd>@</kbd> commands · <kbd>↵</kbd> to send
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
