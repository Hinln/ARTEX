"use client";

// Shared pieces for LLM retry configuration: per-layer "attempts + interval" for the five retry layers.
//
// Five layers, inner to outer: connect (SDK) → empty response (SDK) → same-provider safe window → round-robin circuit breaker → intent rerun.
// The first three follow the endpoint, so each model configuration can override the global defaults; the last two are process-level, with a single global copy.
//
// All inputs follow the same "blank = not configured" semantics, consistent with backend db.RetryRule:
//   Attempts   blank/0 = use built-in default | -1 = disable this retry layer | >0 = use this count
//   Interval   blank/0 = use this layer's native exponential backoff | >0 = use this fixed interval in milliseconds

import * as React from "react";

import { Loader2Icon, SaveIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";
import type { LLMRetryOverride, LLMRetryPolicy, LLMRetryRule } from "@/lib/types";

export const ZERO_RULE: LLMRetryRule = { attempts: 0, interval_ms: 0 };
export const ZERO_OVERRIDE: LLMRetryOverride = {
  connect: ZERO_RULE,
  empty: ZERO_RULE,
  stream: ZERO_RULE,
};
const ZERO_POLICY: LLMRetryPolicy = {
  ...ZERO_OVERRIDE,
  breaker: ZERO_RULE,
  intent: ZERO_RULE,
};

type LayerMeta = {
  title: string;
    /** Where this retry layer happens and who executes it */
  where: string;
    /** Which errors reach this layer, down to status codes, so nobody has to guess */
  trigger: string;
    /** Errors that look similar but do NOT reach this layer, so users don't mistake a no-op for a bug */
  skips?: string;
  desc: string;
  attemptsLabel: string;
    /** Default value when attempts is left blank, used as the placeholder */
  defAttempts: number;
    /** Default strategy when interval is left blank, used as the placeholder */
  defInterval: string;
    /** Meaning of entering -1 for attempts */
  offHint: string;
};

export const RETRY_LAYERS = {
  connect: {
        title: "Connect retry",
        where: "SDK · before receiving 200",
    trigger:
            "Cannot connect or have not yet received 200: network-layer errors such as connection reset / read-write timeout / DNS failure, plus HTTP 408, 429, 500, 502, 503, 504.",
        skips: "All other status codes (400 / 401 / 403 / 404 / 413 / 422, etc.) are deterministic rejections that would fail the same way if resent, so they are thrown upward immediately.",
        desc: "Resends the same request as-is. Once the stream has started (200 already received), a mid-stream disconnect is no longer handled by this layer.",
        attemptsLabel: "Retry attempts",
    defAttempts: 3,
        defInterval: "0.5s→1s→2s exponential (capped at 8s)",
        offHint: "-1 = never retry; failures are thrown upward immediately",
  },
  empty: {
        title: "Empty-response retry",
        where: "SDK · openai format only",
    trigger:
            "HTTP 200 with a normal stop finish_reason, but the whole response contains no content block at all. Gateway empty frames, dropped thinking-field frames and sampling hiccups all look like this.",
        skips: "Responses with no content due to max_tokens truncation do not count (that must be solved by raising the output limit; resending would just hit it again).",
        desc: "Resends the entire prompt, so it is expensive on long contexts; keep the attempt count small.",
        attemptsLabel: "Retry attempts",
    defAttempts: 2,
        defInterval: "0.5s→1s→2s exponential (capped at 8s)",
        offHint: "-1 = hand over the empty response as-is",
  },
  stream: {
        title: "Same-provider safe-window retry",
        where: "This project · before any output is delivered",
    trigger:
            "Failure occurs after the stream is established (200 received): mid-stream disconnect, provider overloaded, 429 / 5xx error events within the stream, and not a single token has been delivered to the caller yet.",
    skips:
            "Quota exhausted (402 / insufficient_quota, handed to round-robin to switch configuration), context too long (413 / context length, handed to compaction), and deterministic rejections 400 / 401 / 403 / 404 / 422 are not retried.",
        desc: "Replays the same request on the same configuration. Since no output has been delivered yet, replaying does not duplicate model output or tool execution.",
        attemptsLabel: "Retry attempts",
    defAttempts: 2,
        defInterval: "0.5s→1s exponential (capped at 4s)",
        offHint: "-1 = hand a dropped stream directly to the outer intent rerun",
  },
  breaker: {
        title: "Round-robin circuit breaker",
        where: "This project · process-level, one global copy",
    trigger:
            "The breaker trips when transient failures (429, 5xx, network errors) accumulate consecutively to the threshold; deterministic failures such as insufficient balance (402), invalid key (401 / 403) and model not found (404) ignore the threshold and trip on the first occurrence.",
        skips: "A single success resets the count, so an occasionally flaky configuration will not slowly accumulate to a trip.",
        desc: "After tripping, it enters a cooldown, during which round-robin skips this configuration. State is persisted and survives restarts.",
        attemptsLabel: "Consecutive failures before tripping",
    defAttempts: 3,
        defInterval: "1min→5min→30min stepped",
        offHint: "-1 = transient failures never trip the breaker (deterministic failures still do)",
  },
  intent: {
        title: "Intent rerun",
        where: "This project · process-level, one global copy",
    trigger:
            "None of the earlier layers caught it: the worker ended with model_error, either because all inner retries were exhausted, or because the stream dropped after it had begun delivering output (replay is unsafe then, so the whole run must restart).",
        skips: "Quota exhaustion is already handled by round-robin switching configuration and is not rerun here; when a task is paused / terminated / wrapping up, it yields immediately without consuming backoff time.",
        desc: "Reruns the whole intent from the start. It is the outermost layer, so one rerun multiplies the attempt counts of the inner layers again.",
        attemptsLabel: "Rerun attempts",
    defAttempts: 2,
        defInterval: "Fixed 3s",
        offHint: "-1 = no rerun; the intent is marked blocked directly",
  },
} satisfies Record<string, LayerMeta>;

type LayerKey = keyof typeof RETRY_LAYERS;

/** Human-readable milliseconds, used only to echo next to the input so you don't have to count zeros. */
function humanMs(ms: number) {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${Number((ms / 1000).toFixed(2))}s`;
  return `${Number((ms / 60_000).toFixed(2))}min`;
}

/** Controlled number input: empty string ↔ 0; intermediate states ("-", "1e") stay local as-is and don't disturb the parent. */
function NumField({
  id,
  value,
  onChange,
  placeholder,
  min,
}: {
  id: string;
  value: number;
  onChange: (n: number) => void;
  placeholder: string;
  min: number;
}) {
  const [text, setText] = React.useState(value === 0 ? "" : String(value));
    // Follow when the parent replaces the whole set of values (policy loaded, configuration switched); typing never reaches here,
    // because by then value already equals the parsed result of the local text.
  React.useEffect(() => {
    const incoming = value === 0 ? "" : String(value);
    setText((cur) => (Number(cur || 0) === value ? cur : incoming));
  }, [value]);
  return (
    <Input
      id={id}
      type="number"
      min={min}
      className="w-28 shrink-0"
      value={text}
      placeholder={placeholder}
      onChange={(e) => {
        setText(e.target.value);
        const n = Number(e.target.value);
        onChange(e.target.value.trim() === "" || !Number.isFinite(n) ? 0 : Math.trunc(n));
      }}
    />
  );
}

/** The two knobs of one retry layer. idPrefix keeps the label's htmlFor intact when the same page renders it multiple times. */
export function RetryRuleFields({
  layer,
  idPrefix,
  value,
  onChange,
  compact,
}: {
  layer: LayerKey;
  idPrefix: string;
  value: LLMRetryRule;
  onChange: (r: LLMRetryRule) => void;
    /** true = compact version in the configuration drawer: omits the expanded description and keeps only the line "which errors reach this layer" */
  compact?: boolean;
}) {
  const meta = RETRY_LAYERS[layer];
  const human = humanMs(value.interval_ms);
  return (
    <div className={compact ? "grid gap-2" : "grid gap-3 rounded-lg border p-3"}>
      <div className="grid gap-0.5">
        <div className="flex flex-wrap items-baseline gap-2">
          <Label className="text-sm">{meta.title}</Label>
          <span className="text-muted-foreground text-xs">{meta.where}</span>
        </div>
        {/* Which errors reach this layer, down to status codes. If a knob has no visible effect, the error most likely doesn't land on this layer at all. */}
        <p className="text-muted-foreground text-xs">
          <span className="font-medium text-foreground">Trigger</span>: {meta.trigger}
        </p>
        {!compact && meta.skips && (
          <p className="text-muted-foreground text-xs">
            <span className="font-medium text-foreground">Not this layer</span>: {meta.skips}
          </p>
        )}
        {!compact && <p className="text-muted-foreground text-xs">{meta.desc}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-2">
          <Label htmlFor={`${idPrefix}-${layer}-n`} className="text-muted-foreground text-xs">
            {meta.attemptsLabel}
          </Label>
          <NumField
            id={`${idPrefix}-${layer}-n`}
            min={-1}
            value={value.attempts}
            placeholder={`Default ${meta.defAttempts}`}
            onChange={(n) => onChange({ ...value, attempts: n })}
          />
        </div>
        <div className="flex items-center gap-2">
          <Label htmlFor={`${idPrefix}-${layer}-ms`} className="text-muted-foreground text-xs">
            Interval ms
          </Label>
          <NumField
            id={`${idPrefix}-${layer}-ms`}
            min={0}
            value={value.interval_ms}
            placeholder="Default backoff"
            onChange={(n) => onChange({ ...value, interval_ms: n })}
          />
          <span className="text-muted-foreground text-xs">{human ? `Fixed ${human}` : meta.defInterval}</span>
        </div>
      </div>
      {!compact && <p className="text-muted-foreground text-xs">Blank = use default; {meta.offHint}.</p>}
    </div>
  );
}

/** The three override layers in the model configuration drawer (the three that follow the endpoint). */
export function ProfileRetryFields({
  value,
  onChange,
}: {
  value: LLMRetryOverride;
  onChange: (o: LLMRetryOverride) => void;
}) {
  return (
    <div className="grid gap-3 rounded-lg border p-3">
      <div className="grid gap-0.5">
        <Label className="text-sm">Retry override</Label>
        <p className="text-muted-foreground text-xs">
          Applies only to this configuration and overrides the global defaults in “Retry & Backoff”. Leave a field blank = follow global; attempts -1 = disable this retry layer;
          a non-blank interval replaces exponential backoff with a fixed interval. Circuit breaker and intent rerun are process-level and can only be tuned on the global page.
        </p>
      </div>
      {(["connect", "empty", "stream"] as const).map((k) => (
        <div key={k} className="border-t pt-3 first:border-t-0 first:pt-0">
          <RetryRuleFields
            compact
            layer={k}
            idPrefix="pf"
            value={value[k]}
            onChange={(r) => onChange({ ...value, [k]: r })}
          />
        </div>
      ))}
    </div>
  );
}

/** "Retry & Backoff" tab: global defaults for the five layers. */
export function RetryPolicyPanel() {
  const [policy, setPolicy] = React.useState<LLMRetryPolicy>(ZERO_POLICY);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const p = await api.llmRetryPolicy();
      setPolicy({ ...ZERO_POLICY, ...p });
    } catch (e) {
      toast.error(`Failed to load retry policy: ${(e as Error).message}`);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    if (saving) return;
    setSaving(true);
    try {
      // The backend clamps out-of-range values back into range and returns them; refresh with the returned values so what you see is what is stored.
      const saved = await api.saveLLMRetryPolicy(policy);
      setPolicy({ ...ZERO_POLICY, ...saved });
      toast.success("Saved, effective immediately (calls already in flight still use the old parameters)");
    } catch (e) {
      toast.error(`Save failed: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  }

  const set = (k: LayerKey) => (r: LLMRetryRule) => setPolicy((p) => ({ ...p, [k]: r }));

  if (loading) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-dashed p-10 text-muted-foreground text-sm">
        <Loader2Icon className="size-4 animate-spin" /> Loading retry policy…
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      <div className="rounded-lg border bg-muted/30 p-3 text-muted-foreground text-xs leading-relaxed">
        A failed model call passes through five retry layers in turn, from inner to outer:
        <span className="text-foreground"> Connect → Empty response → Same-provider safe window → Round-robin circuit breaker → Intent rerun</span>
        . Outer layers only run once the inner ones are exhausted, so attempt counts
        <span className="text-foreground">multiply</span>
        : maxing out every layer means a single blip can burn dozens of requests.
        All blank means the current defaults, behaving exactly as if this page did not exist. The first three layers can be overridden individually in each model configuration.
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {(Object.keys(RETRY_LAYERS) as LayerKey[]).map((k) => (
          <RetryRuleFields key={k} layer={k} idPrefix="gl" value={policy[k]} onChange={set(k)} />
        ))}
      </div>

      <div className="flex gap-2">
        <Button onClick={save} disabled={saving}>
          {saving ? <Loader2Icon className="animate-spin" /> : <SaveIcon />}
          Save
        </Button>
        <Button variant="outline" onClick={() => setPolicy(ZERO_POLICY)} disabled={saving}>
          Restore all defaults
        </Button>
      </div>
    </div>
  );
}
