/**
 * 轻量内存级 LLM 与自动总结诊断快照。
 *
 * - 零持久化、不进入 UnifiedAppContext，避免高频状态抖动。
 * - 只保留最近一次请求、参数自愈重试与自动总结冷却状态，供工作台 ApiHealthWidget 即时展示。
 */
export interface LlmRequestDiagnostic {
  readonly model: string;
  readonly stream: boolean;
  readonly ok: boolean;
  readonly status: number;
  readonly durationMs: number;
  readonly retryCount: number;
  readonly strippedFields: readonly string[];
  readonly timestamp: number;
}

export interface AutoSummaryDiagnostic {
  readonly status: "ok" | "cooldown" | "skipped";
  readonly sessionId: string;
  readonly failures: number;
  readonly retryAfterMs: number | null;
  readonly timestamp: number;
}

export interface LlmDiagnosticsSnapshot {
  readonly lastRequest: LlmRequestDiagnostic | null;
  readonly autoSummary: AutoSummaryDiagnostic | null;
}

const EMPTY_SNAPSHOT: LlmDiagnosticsSnapshot = {
  lastRequest: null,
  autoSummary: null,
};

let snapshot: LlmDiagnosticsSnapshot = EMPTY_SNAPSHOT;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function getLlmDiagnosticsSnapshot(): LlmDiagnosticsSnapshot {
  return snapshot;
}

export function subscribeLlmDiagnostics(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function recordLlmRequestDiagnostic(event: LlmRequestDiagnostic): void {
  snapshot = { ...snapshot, lastRequest: event };
  emit();
}

export function recordAutoSummaryDiagnostic(event: AutoSummaryDiagnostic): void {
  snapshot = { ...snapshot, autoSummary: event };
  emit();
}

export function resetLlmDiagnosticsForTest(): void {
  snapshot = EMPTY_SNAPSHOT;
  listeners.clear();
}
