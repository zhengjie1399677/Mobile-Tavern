import type { ChatSession, UserSettings } from "../../../types";
import type {
  MemoryAuditSnapshot,
  MemoryPacketSourceAudit,
  RecalledMessage,
} from "./types";
import type { ContextContribution } from "../../../domain/contextSources/contracts";
import {
  formatStoryTimelineSummaries,
  resolveSummaryBudgetForSettings,
  selectStoryTimelineSummaries,
} from "../prompt/PromptMemorySection";

interface BuildMemoryAuditParams {
  session: ChatSession;
  query: string;
  recalled: RecalledMessage[];
  settings: UserSettings;
  estimateTokens: (text: string) => number;
  /** 通用上下文贡献（记忆之外的来源）；未接入时为空数组，行为与泛化前一致。 */
  contextContributions?: readonly ContextContribution[];
  /** 本轮最终编译入 System Prompt 的分区 ID；缺省时保持“仅看内容非空”的旧口径。 */
  compiledSectionIds?: readonly string[];
  /** 因上下文预算被 PromptCompiler 裁剪掉的分区 ID。 */
  droppedSectionIds?: readonly string[];
}

const SOURCE_LABELS: Record<string, string> = {
  "memory.summaries": "剧情摘要",
  "memory.recalled": "唤醒记忆",
  "memory.tables": "状态数据",
};

const MEMORY_SECTION_IDS: Record<string, string> = {
  "memory.summaries": "summary",
  "memory.recalled": "recalled_memories",
  "memory.tables": "table_memory",
};

/** 根据 Prompt 编排轨迹生成只读审计快照，不把运行时结果写入 ChatSession。 */
export function buildMemoryAuditSnapshot(params: BuildMemoryAuditParams): MemoryAuditSnapshot {
  const allSummaries = params.session.summaries ?? [];
  const selectedSummaries = selectStoryTimelineSummaries(
    allSummaries,
    resolveSummaryBudgetForSettings(params.settings),
    params.estimateTokens,
  );
  const truncatedSummaryCount = Math.max(0, allSummaries.length - selectedSummaries.length);
  const summaries = formatStoryTimelineSummaries(selectedSummaries);
  const recalled = params.recalled.map((item) => item.content).join("\n\n");
  const enabledTables = (params.session.tableMemory ?? []).filter((sheet) => sheet.enable !== false);
  const tables = enabledTables.map((sheet) => [
    sheet.name,
    sheet.description ?? "",
    sheet.columns.join("|"),
    ...sheet.rows.map((row) => row.join("|")),
  ].filter(Boolean).join("\n")).join("\n\n");

  const sourceValues: Array<{
    key: MemoryPacketSourceAudit["key"];
    content: string;
    count: number;
    totalCount?: number;
    truncatedCount?: number;
  }> = [
    {
      key: "memory.summaries",
      content: summaries,
      count: selectedSummaries.length,
      ...(truncatedSummaryCount > 0
        ? { totalCount: allSummaries.length, truncatedCount: truncatedSummaryCount }
        : {}),
    },
    { key: "memory.recalled", content: recalled, count: params.recalled.length },
    { key: "memory.tables", content: tables, count: enabledTables.length },
  ];

  const compiledSectionSet = params.compiledSectionIds !== undefined
    ? new Set(params.compiledSectionIds)
    : null;
  const droppedSectionSet = new Set(params.droppedSectionIds ?? []);

  const sources = sourceValues.map(({ key, content, count, totalCount, truncatedCount }): MemoryPacketSourceAudit => {
    const baseIncluded = content.length > 0 && (key !== "memory.tables" || params.settings.enableTableMemory !== false);
    const sectionId = MEMORY_SECTION_IDS[key];
    const inCompiledPrompt = compiledSectionSet === null || !sectionId || compiledSectionSet.has(sectionId);
    const dropped = Boolean(baseIncluded && compiledSectionSet !== null && sectionId && !inCompiledPrompt && droppedSectionSet.has(sectionId));
    const included = baseIncluded && inCompiledPrompt;
    return {
      key,
      label: SOURCE_LABELS[key],
      included,
      ...(dropped ? { dropped: true } : {}),
      count,
      ...(totalCount !== undefined ? { totalCount } : {}),
      ...(truncatedCount !== undefined ? { truncatedCount } : {}),
      characters: content.length,
      estimatedTokens: included ? params.estimateTokens(content) : 0,
    };
  });

  const allSources = [...sources, ...buildContextSourceAudits(params)];
  return {
    sessionId: params.session.id,
    query: params.query,
    createdAt: Date.now(),
    recalled: params.recalled,
    sources: allSources,
    totalEstimatedTokens: allSources
      .reduce((total, source) => total + source.estimatedTokens, 0),
  };
}

/** 记忆数据源已由内建条目呈现，此处只补记忆之外的上下文贡献。 */
const BUILTIN_MEMORY_KEYS = new Set(["memory.summaries", "memory.recalled", "memory.tables"]);

/**
 * 上下文审计泛化：任何通过通用来源缝进入提示词的贡献都出现在同一列表里，
 * 复用既有 UI 入口（记忆抽屉按 `sources` 渲染），无需为每个来源新建审计体系。
 */
function buildContextSourceAudits(params: BuildMemoryAuditParams): MemoryPacketSourceAudit[] {
  return (params.contextContributions ?? [])
    .filter((item: ContextContribution) => !BUILTIN_MEMORY_KEYS.has(item.macroName))
    .map((item: ContextContribution): MemoryPacketSourceAudit => {
      const contributed = item.status === "ok" || item.status === "truncated";
      const included = contributed;
      return {
        key: item.macroName,
        label: SOURCE_LABELS[item.macroName] ?? item.macroName,
        included,
        count: item.status === "empty" ? 0 : 1,
        characters: item.characters,
        estimatedTokens: included ? params.estimateTokens(item.content) : 0,
      };
    })
    // 未纳入且无问题的来源不占审计版面（内建时钟来源每轮都有内容，否则会刷满记忆抽屉）；
    // 失败与超时必须保留，它们是诊断信息。
    .filter((entry) => entry.included || entry.dropped === true || isProblemStatus(params, entry.key));
}

function isProblemStatus(params: BuildMemoryAuditParams, macroName: string): boolean {
  const contribution = (params.contextContributions ?? [])
    .find((item: ContextContribution) => item.macroName === macroName);
  return contribution?.status === "failed" || contribution?.status === "timeout";
}
