import { describe, expect, it, vi } from "vitest";
import { MemorySummary } from "../../src/application/services/memory/MemorySummary";
import type { MemoryStorage } from "../../src/application/services/memory/MemoryStorage";
import {
  KernelServices,
  type IDatabaseService,
  type IKernel,
  type ILLMService,
  type LLMProxyRequestConfig,
} from "../../src/application/serviceContracts";
import type { ChatSession, SummaryCard, UserSettings } from "../../src/types";

function createTestSettings(): UserSettings {
  return {
    userName: "主人",
    api: {
      baseUrl: "https://example.com/v1",
      apiKey: "test-key",
      modelName: "gemini-helium",
      chatPath: "/chat/completions",
      bypassProxy: true,
      forceBasicParams: false,
    },
    memory: {
      enableAutoSummary: true,
      summaryTriggerTurns: 1,
      recentTurns: 1,
      summarySystemPrompt: "summarize",
    },
  } as unknown as UserSettings;
}

function createTestSession(): ChatSession {
  return {
    id: "sess_summary_cooldown",
    characterId: "char_1",
    title: "测试会话",
    messages: [
      { id: "m1", sender: "user", content: "你好", timestamp: 1 },
      { id: "m2", sender: "assistant", content: "喵~", timestamp: 2 },
    ],
    summaries: [],
    createdAt: 1,
    updatedAt: 2,
  } as unknown as ChatSession;
}

function createMockKernel(
  universalFetch: ILLMService["universalFetch"],
  onAppend?: (card: SummaryCard) => void,
): IKernel {
  const llmService = { universalFetch } as unknown as ILLMService;
  const dbService = {
    appendSessionSummary: async (sessionId: string, card: SummaryCard) => {
      onAppend?.(card);
      return {
        id: sessionId,
        summaries: [card],
        lastSummarizedMessageId: card.lastMessageId,
      };
    },
  } as unknown as IDatabaseService<ChatSession>;
  return {
    getService<T>(name: string): T {
      if (name === KernelServices.LLM) return llmService as unknown as T;
      if (name === KernelServices.Database) return dbService as unknown as T;
      throw new Error(`Unexpected service: ${name}`);
    },
  } as unknown as IKernel;
}

describe("MemorySummary reasoning guard and failure cooldown", () => {
  it("passes disableReasoning=true on summary requests and cools down auto-retry on empty content", async () => {
    const capturedPayloads: LLMProxyRequestConfig[] = [];
    const universalFetch = vi.fn(async (_endpoint: string, payload: LLMProxyRequestConfig) => {
      capturedPayloads.push(payload);
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "" } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const summary = new MemorySummary({} as MemoryStorage);
    summary.init(createMockKernel(universalFetch));
    const session = createTestSession();
    const settings = createTestSettings();

    await expect(summary.checkAndSummarize(session, settings, null, false)).rejects.toThrow("记忆整理失败");
    expect(universalFetch).toHaveBeenCalledTimes(1);
    expect(capturedPayloads[0]?.disableReasoning).toBe(true);

    // 同一消息边界再次触发自动总结：应直接跳过，不再重复发起 11k token 请求。
    const skipped = await summary.checkAndSummarize(session, settings, null, false);
    expect(skipped).toBe(session);
    expect(universalFetch).toHaveBeenCalledTimes(1);

    // 手动 force=true 不受冷却限制，仍应执行。
    await expect(summary.checkAndSummarize(session, settings, null, true)).rejects.toThrow("记忆整理失败");
    expect(universalFetch).toHaveBeenCalledTimes(2);
  });

  it("clears cooldown after a successful manual summary", async () => {
    let callCount = 0;
    const universalFetch = vi.fn(async () => {
      callCount += 1;
      const content = callCount === 1 ? "" : "第一幕总结完成";
      return new Response(
        JSON.stringify({ choices: [{ message: { content } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const summary = new MemorySummary({} as MemoryStorage);
    summary.init(createMockKernel(universalFetch));
    const session = createTestSession();
    const settings = createTestSettings();

    await expect(summary.checkAndSummarize(session, settings, null, false)).rejects.toThrow("记忆整理失败");
    const updated = await summary.checkAndSummarize(session, settings, null, true);
    expect(updated.summaries).toHaveLength(1);
    expect(updated.lastSummarizedMessageId).toBe("m2");
    expect(universalFetch).toHaveBeenCalledTimes(2);
  });
});
