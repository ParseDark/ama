import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import type { UIMessage } from "ai";
import type { Settings, ModelInfo, ModelPricing } from "@/lib/settings";
import {
  formatCost,
  formatTokens,
  meterLevel,
  replyCost,
  type MeterLevel,
} from "@/lib/context-usage";
import type { ContextPart } from "@/lib/context-breakdown";
import type { ReplyUsage } from "@/lib/local-chat-transport";
import { catalogModelInfo } from "@/lib/model-catalog";
import { COMPACT_TRIGGER_RATIO, contextBudget } from "@/lib/compaction";

export function compactMeter(settings: Settings) {
  const budget = contextBudget(settings);
  return {
    threshold: budget.input * COMPACT_TRIGGER_RATIO,
    whole: budget.total,
    enabled: settings.compaction?.enabled !== false,
    fallback: budget.fallback,
  };
}
type CompactMarker = ReturnType<typeof compactMeter>;

const C = 2 * Math.PI * 6;

/** Ring order, labels and Tailwind colours (stroke via text-*, swatch via bg-*). */
export const BREAKDOWN_PARTS: {
  part: ContextPart;
  label: string;
  color: string;
  dot: string;
}[] = [
  {
    part: "system",
    label: "System prompt",
    color: "text-slate-400",
    dot: "bg-slate-400",
  },
  {
    part: "tools",
    label: "Tool definitions",
    color: "text-violet-500",
    dot: "bg-violet-500",
  },
  {
    part: "page",
    label: "Page content",
    color: "text-sky-500",
    dot: "bg-sky-500",
  },
  {
    part: "memory",
    label: "Memory",
    color: "text-fuchsia-500",
    dot: "bg-fuchsia-500",
  },
  {
    part: "conversation",
    label: "Earlier messages",
    color: "text-emerald-500",
    dot: "bg-emerald-500",
  },
  {
    part: "run",
    label: "Tool steps",
    color: "text-orange-500",
    dot: "bg-orange-500",
  },
  {
    part: "output",
    label: "Reply",
    color: "text-amber-400",
    dot: "bg-amber-400",
  },
];

export interface RingSegment {
  part: string;
  tokens: number;
  color: string;
}

export function Ring({
  segments,
  whole,
  className = "size-4",
  thickness = 3,
  compact,
  children,
}: {
  segments: RingSegment[];
  whole: number;
  className?: string;
  thickness?: number;
  compact?: CompactMarker;
  children?: React.ReactNode;
}) {
  const visible = segments.filter((s) => s.tokens > 0);
  let offset = 0;
  const angle = compact
    ? Math.max(0, Math.min(1, compact.threshold / whole)) * 2 * Math.PI
    : 0;
  const tick = {
    x1: 8 + 4.2 * Math.cos(angle),
    y1: 8 + 4.2 * Math.sin(angle),
    x2: 8 + 7.5 * Math.cos(angle),
    y2: 8 + 7.5 * Math.sin(angle),
  };
  return (
    <span className={`relative inline-flex shrink-0 ${className}`}>
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        data-segments={visible.length}
        className="size-full -rotate-90"
      >
        <circle
          cx="8"
          cy="8"
          r="6"
          fill="none"
          stroke="currentColor"
          strokeWidth={thickness}
          opacity={0.15}
        />
        {visible.map((segment) => {
          const length = Math.min(1, segment.tokens / Math.max(1, whole)) * C,
            circle = (
              <circle
                key={segment.part}
                cx="8"
                cy="8"
                r="6"
                fill="none"
                stroke="currentColor"
                strokeWidth={thickness}
                strokeDasharray={`${length} ${C}`}
                strokeDashoffset={-offset}
                className={segment.color}
              />
            );
          offset += length;
          return circle;
        })}
        {compact && (
          <g
            data-compact-threshold={compact.threshold}
            data-compact-ratio={compact.threshold / whole}
            data-compact-enabled={compact.enabled}
          >
            <line {...tick} stroke="var(--background)" strokeWidth={2} />
            <line
              {...tick}
              stroke="currentColor"
              strokeWidth={1}
              strokeLinecap="round"
              strokeDasharray={compact.enabled ? undefined : "0.7 0.8"}
              className={
                compact.enabled
                  ? "text-amber-500 dark:text-amber-400"
                  : "text-muted-foreground"
              }
            />
          </g>
        )}
      </svg>
      {children}
    </span>
  );
}

const levelClass = (level: MeterLevel) =>
  level === "full"
    ? "text-destructive"
    : level === "warn"
      ? "text-amber-600 dark:text-amber-400"
      : "text-muted-foreground";

const percentOf = (tokens: number, whole: number) => {
  const ratio = whole > 0 ? tokens / whole : 0;
  if (ratio > 0 && ratio < 0.01) return "<1%";
  return `${Math.round(ratio * 100)}%`;
};

export function BreakdownPopup({
  usage,
  info,
  infoFetched,
  limit,
  level,
  compact,
}: {
  usage: ReplyUsage;
  info?: ModelInfo;
  infoFetched?: boolean;
  limit?: number;
  level: MeterLevel;
  compact?: CompactMarker;
}) {
  const breakdown = usage.breakdown,
    segments = breakdown
      ? BREAKDOWN_PARTS.map((p) => ({
          ...p,
          tokens: breakdown[p.part] ?? 0,
        })).filter((p) => p.tokens > 0)
      : [
          {
            part: "output",
            label: "Reply",
            color: "text-current",
            dot: "bg-current",
            tokens: usage.contextTokens,
          },
        ],
    whole = compact?.whole ?? limit ?? usage.contextTokens,
    pricing: ModelPricing | undefined = info?.pricing;
  const limitNote = compact?.fallback
    ? `Fallback ${formatTokens(compact.whole)} window · ${
        infoFetched
          ? "model limit unknown."
          : "Fetch models in Settings to see the limit."
      }`
    : !limit
      ? infoFetched
        ? "Model context limit unknown."
        : "Fetch models in Settings to see the limit."
      : undefined;
  const hasNotes =
    level !== "ok" || info?.source === "models.dev" || Boolean(limitNote);
  return (
    <div className="p-3">
      <div className="flex items-center gap-3">
        <Ring
          segments={segments.map((s) => ({
            part: s.part,
            tokens: s.tokens,
            color: s.color,
          }))}
          whole={whole}
          compact={compact}
          className="size-12"
          thickness={2.4}
        >
          <span className="absolute inset-0 flex items-center justify-center text-[calc(10px*var(--ama-font-scale))] font-semibold tabular-nums">
            {limit
              ? percentOf(usage.contextTokens, whole)
              : formatTokens(usage.contextTokens)}
          </span>
        </Ring>
        <div className="min-w-0 flex-1">
          <div className="font-medium tabular-nums">
            {limit
              ? `${usage.contextTokens.toLocaleString("en-US")} of ${limit.toLocaleString("en-US")} tokens`
              : `${usage.contextTokens.toLocaleString("en-US")} tokens`}
          </div>
          <div className="mt-0.5 text-[calc(10px*var(--ama-font-scale))] tabular-nums opacity-75">
            Last step: {formatTokens(usage.inputTokens)} in ·{" "}
            {formatTokens(usage.outputTokens)} out
          </div>
          {pricing && (
            <div className="text-[calc(10px*var(--ama-font-scale))] tabular-nums opacity-75">
              Cost of this reply:{" "}
              {formatCost(replyCost(usage.total, usage.inputTokens, pricing))}
            </div>
          )}
        </div>
      </div>
      <div className="mt-2 border-t border-white/15 pt-2">
        <ul aria-label="Context breakdown" className="space-y-0.5">
          {segments.map((segment) => (
            <li key={segment.part} className="flex items-center gap-1.5">
              <span
                className={`size-1.5 shrink-0 rounded-full ${segment.dot}`}
              />
              <span className="min-w-0 flex-1 truncate">{segment.label}</span>
              <span className="tabular-nums">
                {formatTokens(segment.tokens)}
              </span>
              <span className="w-8 text-right tabular-nums text-[calc(10px*var(--ama-font-scale))] opacity-70">
                {percentOf(segment.tokens, whole)}
              </span>
            </li>
          ))}
        </ul>
      </div>
      <div className="mt-2 space-y-1 border-t border-white/15 pt-2 text-[calc(10px*var(--ama-font-scale))] tabular-nums">
        <div
          className="flex items-center justify-between gap-2"
          aria-label="Reply cache usage"
        >
          <span className="opacity-75">Cache</span>
          <span>
            {formatTokens(usage.total.cachedInputTokens)} /{" "}
            {formatTokens(usage.total.inputTokens)} in (
            {percentOf(usage.total.cachedInputTokens, usage.total.inputTokens)})
            {usage.total.cacheWriteTokens > 0 &&
              ` · ${formatTokens(usage.total.cacheWriteTokens)} write`}
          </span>
        </div>
        {compact && (
          <div
            className="flex items-center justify-between gap-2"
            data-compact-legend
          >
            <span className="flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className={`h-2.5 border-l-2 ${compact.enabled ? "border-amber-500 dark:border-amber-400" : "border-muted-foreground border-dashed"}`}
              />
              {compact.enabled ? "Auto compact" : "Auto compact off"}
            </span>
            <span className="opacity-75">
              ~{formatTokens(compact.threshold)} input (
              {percentOf(compact.threshold, compact.whole)})
            </span>
          </div>
        )}
      </div>
      {hasNotes && (
        <div className="mt-2 space-y-1 border-t border-white/15 pt-2 text-[calc(10px*var(--ama-font-scale))]">
          {level !== "ok" && (
            <div className="text-amber-300">
              Getting full: use Compact to summarize older history.
            </div>
          )}
          {info?.source === "models.dev" && (
            <div className="text-amber-300">
              Limit from the models.dev catalog (gateway may differ).
            </div>
          )}
          {limitNote && <div className="opacity-75">{limitNote}</div>}
        </div>
      )}
    </div>
  );
}

export function lastUsage(messages: UIMessage[]): ReplyUsage | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const usage = (messages[i].metadata as { usage?: ReplyUsage } | undefined)
      ?.usage;
    if (usage) return usage;
  }
  return undefined;
}

export function currentModelInfo(settings: Settings): ModelInfo | undefined {
  const config = settings.providers[settings.provider];
  if (!config) return undefined;
  const info =
    config.modelInfo?.[config.model] ??
    catalogModelInfo(settings.provider, config.model, config.baseURL);
  return settings.compaction?.contextTokens
    ? { ...info, contextWindowTokens: settings.compaction.contextTokens }
    : info;
}

export function ContextMeter({
  usage,
  info,
  infoFetched = false,
  settings,
}: {
  settings?: Settings;
  usage?: ReplyUsage;
  info?: ModelInfo;
  infoFetched?: boolean;
}) {
  if (!usage) return null;
  const compact = settings ? compactMeter(settings) : undefined;
  const limit =
      compact && !compact.fallback
        ? compact.whole
        : (info?.contextWindowTokens ?? info?.maxInputTokens),
    label = limit
      ? `${formatTokens(usage.contextTokens)} / ${formatTokens(limit)}`
      : `${formatTokens(usage.contextTokens)} tokens`,
    level = meterLevel(limit ? usage.contextTokens / limit : undefined),
    breakdown = usage.breakdown,
    segments = breakdown
      ? BREAKDOWN_PARTS.map((p) => ({
          ...p,
          tokens: breakdown[p.part] ?? 0,
        })).filter((p) => p.tokens > 0)
      : [
          {
            part: "output",
            label: "Reply",
            color: "text-current",
            dot: "bg-current",
            tokens: usage.contextTokens,
          },
        ],
    whole = compact?.whole ?? limit ?? usage.contextTokens,
    hasCache = usage.total.cachedInputTokens > 0,
    cacheRate = percentOf(
      usage.total.cachedInputTokens,
      usage.total.inputTokens,
    );
  return (
    <BaseTooltip.Provider delay={120} closeDelay={80}>
      <BaseTooltip.Root>
        <BaseTooltip.Trigger
          render={
            <span
              role="status"
              aria-label={`Context window: ${label}`}
              aria-description={
                compact
                  ? `${compact.enabled ? "Auto compact" : "Auto compact off"}: estimated input threshold ${Math.round(compact.threshold).toLocaleString("en-US")} tokens, ${percentOf(compact.threshold, compact.whole)} of ${compact.fallback ? "fallback " : ""}window. ${compact.enabled ? "Solid" : "Dashed"} ring tick.`
                  : undefined
              }
              className={`context-meter ${levelClass(level)}`}
            />
          }
        >
          <span className="context-meter-window">
            <Ring
              segments={segments.map((s) => ({
                part: s.part,
                tokens: s.tokens,
                color: s.color,
              }))}
              whole={whole}
              compact={compact}
              className="size-4"
            />
            <span>{label}</span>
          </span>
          <span className="context-meter-sep" aria-hidden="true" />
          <span
            className={`context-meter-cache${hasCache ? " is-hit" : ""}`}
            aria-label="Cached input this reply"
          >
            Cache {cacheRate}
          </span>
        </BaseTooltip.Trigger>
        <BaseTooltip.Portal>
          <BaseTooltip.Positioner
            side="top"
            align="start"
            sideOffset={8}
            collisionPadding={10}
            collisionAvoidance={{
              side: "shift",
              align: "shift",
              fallbackAxisSide: "none",
            }}
          >
            <BaseTooltip.Popup role="tooltip" className="tooltip context-popup">
              <BreakdownPopup
                usage={usage}
                info={info}
                infoFetched={infoFetched}
                limit={limit}
                level={level}
                compact={compact}
              />
            </BaseTooltip.Popup>
          </BaseTooltip.Positioner>
        </BaseTooltip.Portal>
      </BaseTooltip.Root>
    </BaseTooltip.Provider>
  );
}
