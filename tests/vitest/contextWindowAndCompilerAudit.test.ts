import { describe, expect, it } from "vitest";
import type { CharacterCard, ChatSession, UserSettings } from "@/src/types";
import type { IKernel } from "@/src/application/serviceContracts";
import { PromptService } from "@/src/application/services/PromptService";
import { PromptCompiler } from "@/src/application/services/prompt/PromptCompiler";
import {
  DEFAULT_FALLBACK_CONTEXT_WINDOW,
  resolveEffectiveContextWindow,
} from "@/src/application/services/prompt/contextWindow";
import { resolveWorldInfoBudgetForSettings } from "@/src/application/services/prompt/worldInfoBudget";
import type { PromptSection, RuntimeContext } from "@/src/application/services/prompt/types";

function makeSettings(apiOverrides: Record<string, unknown> = {}): UserSettings {
  return {
    userName: "旅人",
    userInfo: "",
    api: {
      type: "openai-compat",
      baseUrl: "https://relay.example.invalid/v1",
      apiKey: "test-key",
      modelName: "unknown-relay-model",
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

describe("上下文窗口兜底统一与编译器裁剪审计", () => {
  it("未知模型/中转站在未配置 contextLimit 时回退到 32k 而非 200k", () => {
    expect(resolveEffectiveContextWindow(makeSettings())).toBe(DEFAULT_FALLBACK_CONTEXT_WINDOW);
    expect(resolveWorldInfoBudgetForSettings(makeSettings())).toBe(DEFAULT_FALLBACK_CONTEXT_WINDOW);

    expect(resolveEffectiveContextWindow(makeSettings({
      contextLimit: 0,
    }))).toBe(DEFAULT_FALLBACK_CONTEXT_WINDOW);

    expect(resolveEffectiveContextWindow(makeSettings({
      contextLimit: Number.NaN,
    }))).toBe(DEFAULT_FALLBACK_CONTEXT_WINDOW);

    expect(resolveEffectiveContextWindow(makeSettings({
      baseUrl: "https://api.openai.com/v1",
      modelName: "gpt-4o",
    }))).toBe(128000);
    expect(resolveWorldInfoBudgetForSettings(makeSettings({
      baseUrl: "https://api.openai.com/v1",
      modelName: "gpt-4o",
    }))).toBe(128000);

    expect(resolveEffectiveContextWindow(makeSettings({
      baseUrl: "https://api.openai.com/v1",
      modelName: "gpt-4o",
      contextLimit: 8192,
    }))).toBe(8192);
  });

  it("PromptCompiler.compileWithReport 准确区分保留与被裁剪节点", () => {
    const compiler = new PromptCompiler();
    const sections: PromptSection[] = [
      {
        id: "core_rules",
        phase: "Engine",
        enabled: true,
        compile: () => ({
          id: "core_rules",
          phase: "Engine",
          type: "Instruction",
          priority: "Highest",
          mutable: false,
          title: "Core",
          content: "核心指令",
        }),
      },
      {
        id: "recalled_memories",
        phase: "Context",
        enabled: true,
        compile: () => ({
          id: "recalled_memories",
          phase: "Context",
          type: "Context",
          priority: "Low",
          mutable: true,
          title: "Recall",
          content: "记忆".repeat(400),
        }),
      },
    ];
    const context: RuntimeContext = {
      settings: makeSettings({ contextLimit: 600 }),
      modelCapabilities: {},
      enabledFeatures: { tableMemory: false, replySuggestions: false, memoryRecall: true },
      repetitionDetected: false,
    };

    const result = compiler.compileWithReport(sections, context);
    expect(result.keptNodes.map((n) => n.id)).toContain("core_rules");
    expect(result.droppedNodes.map((n) => n.id)).toEqual(["recalled_memories"]);
    expect(result.text).not.toContain("记忆".repeat(20));
    expect(compiler.compile(sections, context)).toBe(result.text);
  });

  it("PromptService.assemblePrompt 审计只列出实际保留分区并透出 droppedSectionIds", () => {
    const service = new PromptService();
    service.init({
      hasService: () => false,
      getService: () => null,
    } as unknown as IKernel);

    const character = {
      id: "char-1",
      name: "Alice",
      description: "Bartender",
      personality: "",
      scenario: "",
      system_prompt: "",
      mes_example: "",
    } as unknown as CharacterCard;

    const assembled = service.assemblePrompt({
      character,
      chat: {
        id: "chat-trim",
        messages: [{ id: "m1", sender: "user", content: "hi" }],
        summaries: [{ timeTag: "第1幕", location: "酒馆", content: "短摘要" }],
        tableMemory: [],
      } as unknown as ChatSession,
      userInput: "继续",
      settings: makeSettings({ contextLimit: 1000 }),
      globalLorebook: [],
      recalledMemories: [
        { kind: "event", turnIndex: 1, role: "user", content: "很长的回忆".repeat(80) },
      ],
    });

    expect(assembled.audit?.prompt.droppedSectionIds).toContain("recalled_memories");
    expect(assembled.audit?.prompt.sections.map((s) => s.id)).not.toContain("recalled_memories");
  });
});
