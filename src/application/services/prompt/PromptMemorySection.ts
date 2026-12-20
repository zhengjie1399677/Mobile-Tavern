/**
 * 旧路径（非自由编排）下召回记忆与剧情摘要区块的裁剪与格式化。
 *
 * 从 PromptService 抽出：该文件已贴近 QUALITY-TYPES 的 1000 行硬上限，
 * 而 C1b/C4 还会继续在该文件接线通用上下文来源，因此把这部分职责独立收口。
 */
import type { UserSettings } from "../../../types";
import {
  DEFAULT_FALLBACK_CONTEXT_WINDOW,
  resolveEffectiveContextWindow,
} from "./contextWindow";
import { estimatePromptTokens } from "./PromptTextUtils";

interface RecalledMemoryEntry {
  kind?: "fact" | "event";
  turnIndex?: number;
  content?: string;
  role?: "user" | "assistant" | string;
}

export interface SummarySectionEntry {
  timeTag: string;
  location: string;
  content: string;
}

/** 剧情摘要默认占上下文窗口的比例。 */
const DEFAULT_SUMMARY_CONTEXT_SHARE = 0.15;
/** 模型上下文窗口未知时的保守默认值（与世界书默认 32k 对齐）。 */
const FALLBACK_SUMMARY_CONTEXT_WINDOW = DEFAULT_FALLBACK_CONTEXT_WINDOW;
/** 小上下文模型保底的摘要 token 预算上限（仍不超过窗口比例上限）。 */
const MIN_SUMMARY_BUDGET_TOKENS = 1000;
/** 极小上下文窗口下，摘要预算允许占用的最高比例。 */
const MAX_SMALL_WINDOW_SUMMARY_SHARE = 0.3;
/** 超大上下文模型的摘要 token 预算上限，避免单轮发包无界膨胀。 */
const MAX_SUMMARY_BUDGET_TOKENS = 32000;

/** 按上下文窗口推导剧情摘要 token 预算。 */
export function resolveSummaryBudgetTokens(contextWindow?: number): number {
  const window = typeof contextWindow === "number" && Number.isFinite(contextWindow) && contextWindow > 0
    ? contextWindow
    : FALLBACK_SUMMARY_CONTEXT_WINDOW;
  const raw = Math.round(window * DEFAULT_SUMMARY_CONTEXT_SHARE);
  const windowCap = Math.max(1, Math.floor(window * MAX_SMALL_WINDOW_SUMMARY_SHARE));
  const minBudget = Math.min(MIN_SUMMARY_BUDGET_TOKENS, windowCap);
  return Math.min(MAX_SUMMARY_BUDGET_TOKENS, Math.max(minBudget, raw));
}

/**
 * 根据当前用户设置与已知模型能力推导剧情摘要 token 预算。
 * 未知模型或第三方中转站未命中能力表时回退到 32k 保守默认值（4800 tokens），
 * 避免被 DEFAULT_CAPABILITIES 的 200k 占位值放大到 30000 tokens。
 */
export function resolveSummaryBudgetForSettings(settings: UserSettings): number {
  return resolveSummaryBudgetTokens(resolveEffectiveContextWindow(settings));
}

/** 格式化单条剧情摘要卡片；缺失字段按空串兜底，避免输出 undefined。 */
export function formatStoryTimelineSummaryLine(entry: SummarySectionEntry): string {
  return `[${entry.timeTag ?? ""} | ${entry.location ?? ""}] ${entry.content ?? ""}`;
}

/**
 * 按 token 预算从最新一幕向前挑选剧情摘要，并返回正序列表。
 * 若 budgetTokens 非正数或非有限数，统一回退到 resolveSummaryBudgetTokens() 默认预算；
 * 只要存在摘要，至少保留最新 1 幕，避免超长单条被静默丢弃。
 */
export function selectStoryTimelineSummaries<T extends SummarySectionEntry>(
  summaries: readonly T[],
  budgetTokens: number,
  estimateTokens: (text: string) => number = estimatePromptTokens,
): T[] {
  if (summaries.length === 0) return [];
  const safeBudget = typeof budgetTokens === "number" && Number.isFinite(budgetTokens) && budgetTokens > 0
    ? budgetTokens
    : resolveSummaryBudgetTokens();
  const selected: T[] = [];
  let usedTokens = 0;

  for (let index = summaries.length - 1; index >= 0; index -= 1) {
    const entry = summaries[index];
    // 按单行 + 1 token 换行分隔累加，对 ASCII 换行略偏保守，避免超预算。
    const lineTokens = estimateTokens(formatStoryTimelineSummaryLine(entry)) + (selected.length > 0 ? 1 : 0);
    if (selected.length > 0 && usedTokens + lineTokens > safeBudget) {
      break;
    }
    selected.push(entry);
    usedTokens += lineTokens;
  }

  selected.reverse();
  return selected;
}

/** 格式化选中的剧情摘要列表。 */
export function formatStoryTimelineSummaries(summaries: readonly SummarySectionEntry[]): string {
  return summaries.map(formatStoryTimelineSummaryLine).join("\n");
}

/** 按当前设置与模型能力裁剪并格式化剧情摘要区块；无摘要时返回空字符串。 */
export function buildStoryTimelineSummaryText(
  summaries: readonly SummarySectionEntry[] | undefined,
  settings: UserSettings,
  estimateTokens: (text: string) => number = estimatePromptTokens,
): string {
  if (!summaries || summaries.length === 0) return "";
  const selected = selectStoryTimelineSummaries(
    summaries,
    resolveSummaryBudgetForSettings(settings),
    estimateTokens,
  );
  return formatStoryTimelineSummaries(selected);
}

export interface TableMemorySheetLike {
  name: string;
  description?: string;
  enable?: boolean;
  columns: string[];
  rows: string[][];
}

/** 格式化已启用的表格记忆区块。 */
export function formatTableMemorySection(
  enabledSheets: readonly TableMemorySheetLike[],
  rawPrompt: string,
  formatColumnConstraint: (sheet: TableMemorySheetLike) => string,
): string {
  const sheetsMarkdown = enabledSheets.map((sheet) => {
    const title = `### 表格：${sheet.name}`;
    const desc = sheet.description ? `*用途说明: ${sheet.description}*` : "";
    const constraints = formatColumnConstraint(sheet);
    const schema = constraints ? `*字段约束: ${constraints}*` : "";
    const header = `| ${sheet.columns.join(" | ")} |`;
    const divider = `| ${sheet.columns.map(() => "---").join(" | ")} |`;
    const rows = sheet.rows.map((row) => `| ${row.join(" | ")} |`).join("\n");
    return `${title}\n${desc}\n${schema}\n${header}\n${divider}\n${rows}`;
  }).join("\n\n");
  return rawPrompt.replace(/\{\{sheets_markdown\}\}/g, () => sheetsMarkdown);
}

/** 把召回记忆格式化为 Relevant Memories 区块内容；空输入返回空字符串。 */
export function formatRecalledMemoriesSection(recalledMemories: readonly unknown[]): string {
  if (recalledMemories.length === 0) return "";
  return recalledMemories
    .map((item: unknown) => {
      const entry = item as RecalledMemoryEntry;
      return entry.kind === "fact"
        ? `[当前事实｜第 ${entry.turnIndex} 轮起]: ${entry.content}`
        : `[第 ${entry.turnIndex} 轮 - ${entry.role === "user" ? "用户" : "角色"}]: ${entry.content}`;
    })
    .join("\n");
}
