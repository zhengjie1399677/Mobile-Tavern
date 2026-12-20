import { describe, expect, it } from "vitest";
import {
  readSillyTavernPresetPrompts,
  resolveSillyTavernMarkerSlot,
  sillyTavernPromptPresetCodec,
} from "../../src/infrastructure/compat/sillytavern/promptPresetAdapter";
import { PromptService } from "../../src/application/services/PromptService";
import { CompatibilityRuntimeService } from "../../src/application/services/CompatibilityRuntimeService";
import { KernelServices } from "../../src/application/serviceContracts";
import type { IKernel } from "../../src/application/serviceContracts";
import type { CharacterCard, ChatSession, CustomPromptBlock, UserSettings } from "../../src/types";
import type { PromptNode } from "../../src/application/services/prompt/types";
import {
  assembleOrderedSegments,
  evaluateOrderedPresetBlocks,
  hasOrderedMarkerBlocks,
} from "../../src/application/services/prompt/PromptOrderAssembly";
import { createPromptMacroVariableScope, replacePromptMacros } from "../../src/application/services/prompt/PromptMacroFormatter";

function createTestKernel(options?: { withCompatWorldInfo?: boolean }): IKernel {
  const compat = new CompatibilityRuntimeService();
  const services = new Map<string, unknown>([[KernelServices.CompatibilityRuntime, compat]]);
  const kernel = {
    hasService: (name: string) => services.has(name),
    getService: <T,>(name: string) => services.get(name) as T,
  } as unknown as IKernel;
  compat.init(kernel);
  compat.registerCodec(sillyTavernPromptPresetCodec);
  if (options?.withCompatWorldInfo) {
    compat.registerWorldInfoResolver({
      id: "compat.test.wi-resolver",
      version: "1.0.0",
      resolve: (req) => req.entries,
    });
    compat.registerPromptSection({
      id: "compat.test.wi-sections",
      version: "1.0.0",
      build: (req) => {
        const before = (req.triggeredLorebookEntries ?? [])
          .filter((e) => e.position === "before_char_def")
          .map((e) => (e.content && req.variableScope ? replacePromptMacros(e.content, { char: req.character.name, user: "U", description: "", personality: "", scenario: "", variableScope: req.variableScope }) : e.content))
          .join("\n\n");
        const after = (req.triggeredLorebookEntries ?? [])
          .filter((e) => e.position === "after_char_def")
          .map((e) => e.content)
          .join("\n\n");
        const nodes: PromptNode[] = [];
        if (before) {
          nodes.push({ id: "sillytavern_world_info_before_char_def", phase: "Context", type: "Context", priority: "High", mutable: true, title: "WI Before", content: before, metadata: { slot: "world_info_before" } });
        }
        if (after) {
          nodes.push({ id: "sillytavern_world_info_after_char_def", phase: "Context", type: "Context", priority: "Normal", mutable: true, title: "WI After", content: after, metadata: { slot: "world_info_after" } });
        }
        return nodes;
      },
    });
  }
  return kernel;
}

function createBaseSettings(customPrompts: CustomPromptBlock[]): UserSettings {
  return {
    api: {
      provider: "openai",
      baseUrl: "https://example.invalid/v1",
      apiKey: "",
      modelName: "test-model",
      contextLimit: 32000,
      sendNames: false,
    },
    userName: "主人",
    userInfo: "玩家人设内容",
    memory: { recentTurns: 6, enableRecall: false },
    enableTableMemory: false,
    enableReplySuggestions: false,
    promptConfig: {
      roleplayMode: true,
      useMainPrompt: false,
      useJailbreak: false,
      mainPrompt: "",
      jailbreakPrompt: "",
      customPrompts,
      requestShaping: { enabled: false, mergeAdjacentMessages: false, squashSystemMessages: false, assistantPrefill: "", stopSequences: [] },
    },
  } as unknown as UserSettings;
}

const sampleCharacter: CharacterCard = {
  id: "char-order-1",
  name: "小猫娘",
  description: "角色描述正文",
  personality: "活泼可爱",
  scenario: "深夜茶室",
  first_mes: "",
  mes_example: "示例对话内容",
  system_prompt: "",
  post_history_instructions: "",
  lorebookEntries: [
    { id: "wi-b", keys: [], content: "前置世界书:{{getvar::tone}}", constant: true, enabled: true, position: "before_char_def", order: 10 },
    { id: "wi-a", keys: [], content: "后置世界书内容", constant: true, enabled: true, position: "after_char_def", order: 10 },
  ],
};

const sampleChat: ChatSession = {
  id: "chat-order-1",
  characterId: "char-order-1",
  title: "测试会话",
  messages: [
    { id: "m1", sender: "user", content: "第一句用户消息", timestamp: 1 },
    { id: "m2", sender: "assistant", content: "第一句回复", timestamp: 2 },
    { id: "m3", sender: "user", content: "最新用户消息", timestamp: 3 },
  ],
  createdAt: 1,
  updatedAt: 3,
} as ChatSession;

describe("prompt_order markerSlot 交错编排", () => {
  it("Codec 将 8 个 ST 标准 marker 映射为中立 markerSlot，并兼容旧预设无 markerSlot 回退", () => {
    const blocks = readSillyTavernPresetPrompts({
      prompts: [
        { identifier: "worldInfoBefore", name: "WI Before", role: "system", marker: true, content: "" },
        { identifier: "personaDescription", name: "Persona", role: "system", marker: true, content: "" },
        { identifier: "charDescription", name: "Char Desc", role: "system", marker: true, content: "" },
        { identifier: "charPersonality", name: "Char Pers", role: "system", marker: true, content: "" },
        { identifier: "scenario", name: "Scenario", role: "system", marker: true, content: "" },
        { identifier: "worldInfoAfter", name: "WI After", role: "system", marker: true, content: "" },
        { identifier: "dialogueExamples", name: "Examples", role: "system", marker: true, content: "" },
        { identifier: "chatHistory", name: "History", role: "system", marker: true, content: "" },
        { identifier: "unknownCustomMarker", name: "Unknown", role: "system", marker: true, content: "" },
      ],
      prompt_order: [{
        character_id: 100001,
        order: [
          { identifier: "worldInfoBefore", enabled: true },
          { identifier: "personaDescription", enabled: true },
          { identifier: "charDescription", enabled: true },
          { identifier: "charPersonality", enabled: true },
          { identifier: "scenario", enabled: true },
          { identifier: "worldInfoAfter", enabled: true },
          { identifier: "dialogueExamples", enabled: true },
          { identifier: "chatHistory", enabled: true },
          { identifier: "unknownCustomMarker", enabled: true },
        ],
      }],
    });

    expect(blocks.map((b) => b.markerSlot)).toEqual([
      "world_info_before",
      "user_persona",
      "char_description",
      "char_personality",
      "scenario",
      "world_info_after",
      "dialogue_examples",
      "chat_history",
      undefined,
    ]);

    expect(resolveSillyTavernMarkerSlot({ id: "x", identifier: "charDescription", marker: true })).toBe("char_description");
    expect(resolveSillyTavernMarkerSlot({ id: "x", identifier: "charDescription", marker: false })).toBeUndefined();
  });

  it("按 prompt_order 交错展开槽位、保持角色边界，且 setvar 延迟生效到 world_info_before", () => {
    const service = new PromptService();
    service.init(createTestKernel({ withCompatWorldInfo: true }));

    const blocks = readSillyTavernPresetPrompts({
      prompts: [
        { identifier: "pre", name: "前置", role: "system", content: "{{setvar::tone::温柔}}<wrap_user>" },
        { identifier: "personaDescription", name: "Persona", role: "system", marker: true, content: "" },
        { identifier: "closeUser", name: "收口user", role: "system", content: "</wrap_user>" },
        { identifier: "worldInfoBefore", name: "WI Before", role: "system", marker: true, content: "" },
        { identifier: "openChar", name: "开char", role: "system", content: "<wrap_char>" },
        { identifier: "charDescription", name: "Char Desc", role: "system", marker: true, content: "" },
        { identifier: "charPersonality", name: "Char Pers", role: "system", marker: true, content: "" },
        { identifier: "closeChar", name: "收口char", role: "system", content: "</wrap_char>" },
        { identifier: "scenario", name: "Scenario", role: "system", marker: true, content: "" },
        { identifier: "worldInfoAfter", name: "WI After", role: "system", marker: true, content: "" },
        { identifier: "dialogueExamples", name: "Examples", role: "system", marker: true, content: "" },
        { identifier: "preHistoryUser", name: "历史前用户引导", role: "user", content: "历史即将开始" },
        { identifier: "chatHistory", name: "History", role: "system", marker: true, content: "" },
        { identifier: "afterHistorySys", name: "历史后指令", role: "system", content: "历史结束请按格式回复" },
        { identifier: "inChatD0", name: "深度0注入", role: "system", content: "D0_NODE", injection_position: 1, injection_depth: 0, injection_order: 100 },
        { identifier: "inChatD99", name: "超深注入", role: "system", content: "D99_NODE", injection_position: 1, injection_depth: 99, injection_order: 100 },
      ],
      prompt_order: [{
        character_id: 100001,
        order: [
          { identifier: "pre", enabled: true },
          { identifier: "personaDescription", enabled: true },
          { identifier: "closeUser", enabled: true },
          { identifier: "worldInfoBefore", enabled: true },
          { identifier: "openChar", enabled: true },
          { identifier: "charDescription", enabled: true },
          { identifier: "charPersonality", enabled: true },
          { identifier: "closeChar", enabled: true },
          { identifier: "scenario", enabled: true },
          { identifier: "worldInfoAfter", enabled: true },
          { identifier: "dialogueExamples", enabled: true },
          { identifier: "preHistoryUser", enabled: true },
          { identifier: "chatHistory", enabled: true },
          { identifier: "afterHistorySys", enabled: true },
          { identifier: "inChatD0", enabled: true },
          { identifier: "inChatD99", enabled: true },
        ],
      }],
    });

    const result = service.assemblePrompt({
      character: sampleCharacter,
      chat: sampleChat,
      userInput: "最新用户消息",
      settings: createBaseSettings(blocks),
    });

    const msgs = result.messages ?? [];
    expect(msgs[0].role).toBe("system");
    const sys = msgs[0].content;
    const positions = [
      "<wrap_user>",
      "玩家人设内容",
      "</wrap_user>",
      "前置世界书:温柔",
      "<wrap_char>",
      "角色描述正文",
      "活泼可爱",
      "</wrap_char>",
      "深夜茶室",
      "后置世界书内容",
      "示例对话内容",
    ].map((token) => sys.indexOf(token));
    positions.forEach((pos) => expect(pos).toBeGreaterThanOrEqual(0));
    for (let i = 1; i < positions.length; i += 1) {
      expect(positions[i]).toBeGreaterThan(positions[i - 1]);
    }

    // 历史前 user 引导、超深 D99、聊天历史、D0、历史后指令的精确顺序
    expect(msgs[1]).toEqual({ role: "user", content: "历史即将开始" });
    expect(msgs[2]).toEqual({ role: "system", content: "D99_NODE" });
    expect(msgs[3].content).toContain("第一句用户消息");
    expect(msgs[4].content).toContain("第一句回复");
    expect(msgs[5].content).toContain("最新用户消息");
    expect(msgs[6]).toEqual({ role: "system", content: "D0_NODE" });
    expect(msgs[7].role).toBe("system");
    expect(msgs[7].content).toContain("历史结束请按格式回复");
    expect(result.audit?.prompt.sections.some((s) => s.id === "char_description")).toBe(true);
    expect(result.audit?.prompt.droppedSectionIds).toBeUndefined();
  });

  it("旧预设不含 markerSlot 时经 Codec 回退识别；显式禁用 chatHistory 时跳过历史", () => {
    const legacyBlocks: CustomPromptBlock[] = [
      { id: "p1", identifier: "personaDescription", name: "Persona", role: "system", content: "", enabled: true, marker: true },
      { id: "p2", identifier: "chatHistory", name: "History", role: "system", content: "", enabled: false, marker: true },
      { id: "p3", identifier: "tail", name: "Tail", role: "assistant", content: "预留结尾", enabled: true },
    ];
    expect(hasOrderedMarkerBlocks(legacyBlocks, resolveSillyTavernMarkerSlot)).toBe(true);
    const service = new PromptService();
    service.init(createTestKernel());
    const result = service.assemblePrompt({
      character: { ...sampleCharacter, lorebookEntries: [] },
      chat: sampleChat,
      userInput: "最新用户消息",
      settings: createBaseSettings(legacyBlocks),
    });
    const contents = (result.messages ?? []).map((m) => m.content).join("\n");
    expect(contents).toContain("玩家人设内容");
    expect(contents).toContain("角色描述正文");
    expect(contents).toContain("预留结尾");
    expect(contents).not.toContain("第一句用户消息");
    expect(contents).not.toContain("最新用户消息");
  });

  it("无启用 markerSlot 时保持原有 4 层固定组装行为不变", () => {
    const blocks: CustomPromptBlock[] = [
      { id: "plain", name: "Plain", role: "system", content: "普通模组内容", enabled: true },
    ];
    expect(hasOrderedMarkerBlocks(blocks, resolveSillyTavernMarkerSlot)).toBe(false);
    const service = new PromptService();
    service.init(createTestKernel());
    const result = service.assemblePrompt({
      character: { ...sampleCharacter, lorebookEntries: [] },
      chat: sampleChat,
      userInput: "最新用户消息",
      settings: createBaseSettings(blocks),
    });
    expect(result.systemInstruction).toContain("提示词执行层级规范");
    expect(result.systemInstruction).toContain("普通模组内容");
  });

  it("evaluateOrderedPresetBlocks + assembleOrderedSegments 兼容空槽位与未消费上下文保留", () => {
    const evaluated = evaluateOrderedPresetBlocks({
      promptConfig: {
        useMainPrompt: true,
        mainPrompt: "顶层主指令",
        useJailbreak: false,
        customPrompts: [
          { id: "m1", name: "Desc", role: "system", content: "", enabled: true, marker: true, markerSlot: "char_description" },
          { id: "m2", name: "EmptyScen", role: "system", content: "", enabled: true, marker: true, markerSlot: "scenario" },
        ],
      } as UserSettings["promptConfig"],
      generationType: "normal",
      replaceMacros: replacePromptMacros,
      macroParams: { char: "A", user: "B", description: "", personality: "", scenario: "", variableScope: createPromptMacroVariableScope({}) },
      resolveSlot: (b) => b.markerSlot,
      slotNodes: {
        char_description: { id: "char_description", phase: "Context", type: "Context", priority: "High", mutable: false, title: "Desc", content: "DESC" },
      },
    });
    expect(evaluated.hasChatHistoryAnchor).toBe(false);
    expect(evaluated.includeChatHistory).toBe(true);
    const assembled = assembleOrderedSegments({
      beforeHistorySegments: evaluated.beforeHistorySegments,
      afterHistorySegments: evaluated.afterHistorySegments,
      extraBeforeNodes: [{ id: "extra", phase: "Context", type: "Context", priority: "Normal", mutable: true, title: "Extra", content: "EXTRA" }],
      extraAfterNodes: [],
    });
    expect(assembled.beforeMessages).toHaveLength(1);
    expect(assembled.beforeMessages[0].content).toBe("顶层主指令\n\nDESC\n\nEXTRA");
  });
});
