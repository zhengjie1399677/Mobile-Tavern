/**
 * 故事年表摘要预算裁剪与审计口径一致性测试。
 *
 * 历史缺陷：PromptService 写死 `limit = 5` 仅保留最近 5 幕，且 MemoryAudit 统计全量摘要，
 * 导致长线对话只输入最近 5 幕、记忆抽屉显示的条目数与实际发包不一致。
 */
import { describe, expect, it } from "vitest";
import type { CharacterCard, ChatSession, UserSettings } from "@/src/types";
import type { IKernel } from "@/src/application/serviceContracts";
import { PromptService } from "@/src/application/services/PromptService";
import { buildMemoryAuditSnapshot } from "@/src/application/services/memory/MemoryAudit";
import {
  formatStoryTimelineSummaries,
  formatStoryTimelineSummaryLine,
  resolveSummaryBudgetForSettings,
  resolveSummaryBudgetTokens,
  selectStoryTimelineSummaries,
  type SummarySectionEntry,
} from "@/src/application/services/prompt/PromptMemorySection";
import { estimatePromptTokens } from "@/src/application/services/prompt/PromptTextUtils";

function makeSummary(index: number, content: string): SummarySectionEntry {
  return {
    timeTag: `第${index}幕`,
    location: "酒馆",
    content,
  };
}

function makeSettings(apiOverrides: Record<string, unknown> = {}): UserSettings {
  return {
    userName: "旅人",
    userInfo: "",
    api: {
      type: "openai-compat",
      baseUrl: "https://api.unknownproxy.example/v1",
      apiKey: "test-key",
      modelName: "custom-unknown-model",
      ...apiOverrides,
    },
    memory: { recentTurns: 4 },
    promptConfig: {
      roleplayMode: true,
      mainPrompt: "System rules.",
      useJailbreak: false,
      jailbreakPrompt: "",
    },
    enableTableMemory: false,
    enableReplySuggestions: false,
  } as unknown as UserSettings;
}

describe("故事年表摘要预算裁剪", () => {
  it("按上下文窗口推导预算并守住小窗口比例与上下限", () => {
    expect(resolveSummaryBudgetTokens()).toBe(4800);
    expect(resolveSummaryBudgetTokens(0)).toBe(4800);
    expect(resolveSummaryBudgetTokens(-100)).toBe(4800);
    expect(resolveSummaryBudgetTokens(Number.NaN)).toBe(4800);
    expect(resolveSummaryBudgetTokens(1000)).toBe(300);
    expect(resolveSummaryBudgetTokens(2000)).toBe(600);
    expect(resolveSummaryBudgetTokens(4000)).toBe(1000);
    expect(resolveSummaryBudgetTokens(8000)).toBe(1200);
    expect(resolveSummaryBudgetTokens(32000)).toBe(4800);
    expect(resolveSummaryBudgetTokens(128000)).toBe(19200);
    expect(resolveSummaryBudgetTokens(1000000)).toBe(32000);
  });

  it("未配置 contextLimit 时区分已知模型与未知模型/中转站", () => {
    expect(resolveSummaryBudgetForSettings(makeSettings())).toBe(4800);
    expect(resolveSummaryBudgetForSettings(makeSettings({
      baseUrl: "https://api.openai.com/v1",
      modelName: "gpt-4o",
    }))).toBe(19200);
    expect(resolveSummaryBudgetForSettings(makeSettings({
      baseUrl: "https://api.openai.com/v1",
      modelName: "gpt-4o",
      contextLimit: 8000,
    }))).toBe(1200);
    expect(resolveSummaryBudgetForSettings(makeSettings({
      contextLimit: 0,
    }))).toBe(4800);
    expect(resolveSummaryBudgetForSettings(makeSettings({
      contextLimit: -1,
    }))).toBe(4800);
    expect(resolveSummaryBudgetForSettings(makeSettings({
      contextLimit: Number.NaN,
    }))).toBe(4800);
  });

  it("空摘要返回空数组，非法预算统一回退到默认摘要预算", () => {
    expect(selectStoryTimelineSummaries([], 4800)).toEqual([]);

    const summaries = Array.from({ length: 12 }, (_, idx) => makeSummary(idx + 1, "a".repeat(500)));
    const expected = selectStoryTimelineSummaries(summaries, resolveSummaryBudgetTokens(), (text) => text.length);

    expect(selectStoryTimelineSummaries(summaries, 0, (text) => text.length)).toEqual(expected);
    expect(selectStoryTimelineSummaries(summaries, -1, (text) => text.length)).toEqual(expected);
    expect(selectStoryTimelineSummaries(summaries, Number.NaN, (text) => text.length)).toEqual(expected);
    expect(selectStoryTimelineSummaries(summaries, Number.POSITIVE_INFINITY, (text) => text.length)).toEqual(expected);
  });

  it("预算充足时保留超过 5 幕并保持正序", () => {
    const summaries = Array.from({ length: 12 }, (_, idx) => makeSummary(idx + 1, `事件${idx + 1}`));
    const selected = selectStoryTimelineSummaries(summaries, 4800, (text) => text.length);

    expect(selected).toHaveLength(12);
    expect(selected[0].timeTag).toBe("第1幕");
    expect(selected[11].timeTag).toBe("第12幕");
  });

  it("超出预算时从最早一幕开始裁剪并保留最新连续幕段", () => {
    const summaries = Array.from({ length: 6 }, (_, idx) => makeSummary(idx + 1, "1234567890"));
    // 单行 "[第1幕 | 酒馆] 1234567890" 长度 21；加换行 1 token，3 条 = 21 + 22 + 22 = 65
    const selected = selectStoryTimelineSummaries(summaries, 65, (text) => text.length);

    expect(selected.map((s) => s.timeTag)).toEqual(["第4幕", "第5幕", "第6幕"]);
  });

  it("默认估算器下按中英混排 token 预算裁剪", () => {
    const summaries = Array.from({ length: 6 }, (_, idx) =>
      makeSummary(idx + 1, `剧情${idx + 1}: event-${idx + 1}`),
    );
    const lastTwoTokens =
      estimatePromptTokens(formatStoryTimelineSummaryLine(summaries[5]))
      + estimatePromptTokens(formatStoryTimelineSummaryLine(summaries[4]))
      + 1;
    const selected = selectStoryTimelineSummaries(summaries, lastTwoTokens);

    expect(selected.map((s) => s.timeTag)).toEqual(["第5幕", "第6幕"]);
  });

  it("即使单条摘要超出预算也至少保留最新 1 幕", () => {
    const summaries = [
      makeSummary(1, "旧事件".repeat(10)),
      makeSummary(2, "最新超长事件".repeat(10)),
    ];
    const selected = selectStoryTimelineSummaries(summaries, 10, (text) => text.length);

    expect(selected.map((s) => s.timeTag)).toEqual(["第2幕"]);
  });

  it("格式化摘要行时对缺失字段做空串兜底", () => {
    const malformed = {
      timeTag: undefined,
      location: undefined,
      content: undefined,
    } as unknown as SummarySectionEntry;
    expect(formatStoryTimelineSummaryLine(malformed)).toBe("[ | ] ");
  });

  it("MemoryAudit 与实际预算裁剪后的摘要口径一致并透出截断信息", () => {
    const summaries = Array.from({ length: 30 }, (_, idx) =>
      makeSummary(idx + 1, "超长剧情记录".repeat(20)),
    );
    const session = {
      id: "session-summary-audit",
      summaries,
      tableMemory: [],
    } as unknown as ChatSession;
    const settings = makeSettings({ contextLimit: 8000 });

    const estimate = (text: string) => text.length;
    const expectedSelected = selectStoryTimelineSummaries(summaries, 1200, estimate);
    const expectedContent = formatStoryTimelineSummaries(expectedSelected);

    const snapshot = buildMemoryAuditSnapshot({
      session,
      query: "继续",
      recalled: [],
      settings,
      estimateTokens: estimate,
    });
    const summaryAudit = snapshot.sources.find((item) => item.key === "memory.summaries");

    expect(expectedSelected.length).toBeGreaterThan(5);
    expect(expectedSelected.length).toBeLessThan(summaries.length);
    expect(summaryAudit).toMatchObject({
      included: true,
      count: expectedSelected.length,
      totalCount: summaries.length,
      truncatedCount: summaries.length - expectedSelected.length,
      characters: expectedContent.length,
      estimatedTokens: expectedContent.length,
    });
  });

  it("MemoryAudit 未裁剪摘要时不附加 totalCount/truncatedCount", () => {
    const summaries = Array.from({ length: 3 }, (_, idx) => makeSummary(idx + 1, `短事件${idx + 1}`));
    const session = {
      id: "session-summary-untruncated",
      summaries,
      tableMemory: [],
    } as unknown as ChatSession;

    const snapshot = buildMemoryAuditSnapshot({
      session,
      query: "继续",
      recalled: [],
      settings: makeSettings({ contextLimit: 8000 }),
      estimateTokens: (text) => text.length,
    });
    const summaryAudit = snapshot.sources.find((item) => item.key === "memory.summaries");

    expect(summaryAudit?.count).toBe(3);
    expect(summaryAudit?.totalCount).toBeUndefined();
    expect(summaryAudit?.truncatedCount).toBeUndefined();
  });

  it("PromptService.assemblePrompt 在预算充足时保留超过 5 幕，超预算时从最早裁剪", () => {
    const service = new PromptService();
    const mockKernel = {
      hasService: () => false,
      getService: () => null,
    } as unknown as IKernel;
    service.init(mockKernel);

    const character = {
      id: "char-1",
      name: "Alice",
      description: "Bartender",
      personality: "",
      scenario: "",
      system_prompt: "",
      mes_example: "",
    } as unknown as CharacterCard;

    const ampleSummaries = Array.from({ length: 8 }, (_, idx) => makeSummary(idx + 1, `剧情锚点-${idx + 1}`));
    const ampleResult = service.assemblePrompt({
      character,
      chat: {
        id: "chat-ample",
        messages: [{ id: "m1", sender: "user", content: "hi" }],
        summaries: ampleSummaries,
        tableMemory: [],
      } as unknown as ChatSession,
      userInput: "继续",
      settings: makeSettings(),
      globalLorebook: [],
      recalledMemories: [],
    });

    for (const item of ampleSummaries) {
      expect(ampleResult.systemInstruction).toContain(item.content);
    }

    const longSummaries = Array.from({ length: 12 }, (_, idx) =>
      makeSummary(idx + 1, `第${idx + 1}幕超长锚点` + "剧情".repeat(60)),
    );
    const tightResult = service.assemblePrompt({
      character,
      chat: {
        id: "chat-tight",
        messages: [{ id: "m1", sender: "user", content: "hi" }],
        summaries: longSummaries,
        tableMemory: [],
      } as unknown as ChatSession,
      userInput: "继续",
      settings: makeSettings({ contextLimit: 4000 }),
      globalLorebook: [],
      recalledMemories: [],
    });

    expect(tightResult.systemInstruction).not.toContain(longSummaries[0].timeTag + " | ");
    expect(tightResult.systemInstruction).not.toContain(longSummaries[8].timeTag + " | ");
    expect(tightResult.systemInstruction).toContain(longSummaries[9].timeTag + " | ");
    expect(tightResult.systemInstruction).toContain(longSummaries[11].timeTag + " | ");
  });
});
