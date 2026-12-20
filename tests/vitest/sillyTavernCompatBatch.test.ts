import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createKernel } from "../../src/kernel/Kernel";
import { CompatibilityRuntimeService } from "../../src/application/services/CompatibilityRuntimeService";
import { PromptService } from "../../src/application/services/PromptService";
import {
  buildSillyTavernInjectionPromptSections,
  buildSillyTavernWorldInfoNodes,
  sillyTavernCompatibilityRuntimePlugin,
  mountRuntimeProfile,
  type RuntimePluginDefinition,
  type RuntimeProfileDefinition,
} from "../../src/application/runtimePlugins";
import { applyInChatPromptNodes } from "../../src/application/services/prompt/PromptRequestShaper";
import { buildPresetPromptPlan } from "../../src/application/services/prompt/PresetPromptCompatibility";
import {
  createPromptMacroVariableScope,
  replacePromptMacros,
  type PromptMacroParams,
} from "../../src/application/services/prompt/PromptMacroFormatter";
import { formatTriggeredLorebookEntries } from "../../src/application/services/prompt/PromptLorebookFormatter";
import { DEFAULT_SETTINGS } from "../../src/hooks/settings/defaults";
import { SILLY_TAVERN_COMPATIBILITY_PLUGIN_ID } from "../../src/application/compatibility/contracts";
import type { CharacterCard, ChatSession, LorebookEntry } from "../../src/types";

function makeBaseMacroParams(overrides: Partial<PromptMacroParams> = {}): PromptMacroParams {
  return {
    char: "艾莉丝",
    user: "旅人",
    description: "酒馆老板",
    personality: "爽朗",
    scenario: "王都",
    userPersona: "冒险者",
    mes_example: "",
    ...overrides,
  };
}

const CORE_PLUGIN: RuntimePluginDefinition = {
  id: "mobile-tavern.legacy-runtime",
  version: "1.0.0",
  configSchema: z.undefined(),
  setup: () => undefined,
};

function makeCompatProfile(): RuntimeProfileDefinition {
  return {
    id: "test.tavern.compat",
    version: 1,
    plugins: [
      { id: CORE_PLUGIN.id, version: CORE_PLUGIN.version },
      { id: SILLY_TAVERN_COMPATIBILITY_PLUGIN_ID, version: sillyTavernCompatibilityRuntimePlugin.version },
    ],
    contributions: {
      "compat.codec": ["compat.sillytavern.codec.prompt-preset"],
      "compat.prompt-section": [
        "compat.sillytavern.prompt.mvu-state",
        "compat.sillytavern.prompt.world-info",
        "compat.sillytavern.prompt.injection-prompts",
      ],
      "compat.context-source": ["compat.sillytavern.context.mvu-state"],
      "compat.transform": ["compat.sillytavern.transform.regex"],
      "compat.state-reducer": ["compat.sillytavern.state.mvu"],
      "compat.world-info-resolver": ["compat.sillytavern.world-info"],
      "compat.renderer": ["compat.sillytavern.renderer"],
    },
  };
}

describe("SillyTavern 1.19.0 兼容批修复回归", () => {
  it("post_history_instructions 与预设 postHistoryPrompt 注入及 forbid_overrides 生效", async () => {
    const kernel = createKernel();
    const runtime = new CompatibilityRuntimeService();
    await kernel.registerService(runtime.name, runtime);
    const service = new PromptService();
    service.init(kernel);

    const settings = structuredClone(DEFAULT_SETTINGS);
    settings.promptConfig.roleplayMode = true;
    settings.promptConfig.usePostHistory = true;
    settings.promptConfig.postHistoryPrompt = "PRESET_POST_HISTORY";
    settings.promptConfig.customPrompts = [];

    const char: CharacterCard = {
      id: "c1",
      name: "Alice",
      description: "d",
      personality: "p",
      scenario: "s",
      first_mes: "hi",
      mes_example: "",
      system_prompt: "CHAR_SYS",
      post_history_instructions: "CHAR_POST",
      extensions: {},
    };
    const chat: ChatSession = {
      id: "s1",
      characterId: "c1",
      title: "t",
      createdAt: 0,
      summaries: [],
      messages: [{ id: "m1", sender: "user", content: "hello", timestamp: 0 }],
    };

    // 默认允许覆盖：角色卡 post_history_instructions 覆盖预设 postHistoryPrompt
    const overridden = service.assemblePrompt({ character: char, chat, settings, userInput: "next" });
    expect(overridden.messages.at(-1)?.content).toBe("CHAR_POST");
    expect(overridden.systemInstruction).toContain("CHAR_SYS");

    // 预设声明 forbid_overrides 时阻止角色卡覆写 main 与 post_history_instructions
    settings.promptConfig.customPrompts = [
      { id: "main", identifier: "main", name: "Main", role: "system", content: "LOCKED_MAIN", enabled: true, forbid_overrides: true },
      { id: "jb", identifier: "jailbreak", name: "JB", role: "system", content: "LOCKED_JB", enabled: true, forbid_overrides: true },
    ];
    const locked = service.assemblePrompt({ character: char, chat, settings, userInput: "next" });
    expect(locked.systemInstruction).not.toContain("CHAR_SYS");
    expect(locked.messages.at(-1)?.content).toBe("PRESET_POST_HISTORY");
    await kernel.destroy();
  });

  it("preset / world-info @Depth / author_note 使用统一负值 order 且不插进 presetRoleMessages", () => {
    const presetConfig = structuredClone(DEFAULT_SETTINGS.promptConfig);
    presetConfig.mainPrompt = "M";
    presetConfig.customPrompts = [
      {
        id: "role-pre",
        name: "Pre",
        role: "user",
        content: "PRE_ROLE",
        enabled: true,
      },
      {
        id: "inchat-preset",
        name: "PresetInChat",
        role: "system",
        content: "PRESET_ORDER_50",
        enabled: true,
        injection_position: 1,
        injection_depth: 1,
        injection_order: 50,
      },
    ];
    const presetPlan = buildPresetPromptPlan(
      presetConfig,
      "normal",
      replacePromptMacros,
      makeBaseMacroParams(),
    );
    const wiNodes = buildSillyTavernWorldInfoNodes(
      [{
        id: "wi-high",
        keys: [],
        content: "WI_ORDER_200",
        constant: true,
        enabled: true,
        position: "in_chat",
        depth: 1,
        order: 200,
      }],
      (entry) => entry.content,
    );
    const authorNodes = buildSillyTavernInjectionPromptSections({
      character: {
        id: "c",
        name: "Alice",
        description: "",
        personality: "",
        scenario: "",
        first_mes: "",
        mes_example: "",
        extensions: { depth_prompt: { prompt: "CHAR_NOTE_100", depth: 1, role: "system", order: 100 } },
      },
      chat: { id: "s", characterId: "c", title: "", createdAt: 0, summaries: [], messages: [] },
      settings: structuredClone(DEFAULT_SETTINGS),
      hasVariableListEntry: false,
    });

    const baseMessages = [
      { role: "system" as const, content: "SYS" },
      { role: "user" as const, content: "PRE_ROLE" },
      { role: "user" as const, content: "U1" },
    ];
    const injected = applyInChatPromptNodes(
      baseMessages,
      [...presetPlan.inChatNodes, ...wiNodes, ...authorNodes],
      1 + presetPlan.roleMessages.length,
    );

    // 同一 depth=1 下按 ST order 降序：200 -> 100 -> 50
    expect(injected.map((m) => m.content)).toEqual([
      "SYS",
      "PRE_ROLE",
      "WI_ORDER_200",
      "CHAR_NOTE_100",
      "PRESET_ORDER_50",
      "U1",
    ]);

    // depth 大于历史长度时仍不得插到 PRE_ROLE 之前
    const deep = applyInChatPromptNodes(
      baseMessages,
      [{ content: "DEEP", metadata: { position: "in_chat", depth: 9, role: "system", order: 1 } }],
      1 + presetPlan.roleMessages.length,
    );
    expect(deep.map((m) => m.content)).toEqual(["SYS", "PRE_ROLE", "DEEP", "U1"]);
  });

  it("wi_format 不会误展开 $& 等特殊替换字符", () => {
    const out = formatTriggeredLorebookEntries(
      [{ id: "e1", keys: [], content: "价格 $& 和 $$1", constant: true, enabled: true }],
      makeBaseMacroParams(),
      replacePromptMacros,
      {},
      "<wi>{0}</wi>",
    );
    expect(out).toBe("<wi>价格 $& 和 $$1</wi>");
  });

  it("世界书 outlet(7) 条目通过 {{outlet::name}} 展开且不泄漏到 after_char_def", async () => {
    const kernel = createKernel();
    const runtime = new CompatibilityRuntimeService();
    await kernel.registerService(runtime.name, runtime);
    runtime.registerWorldInfoResolver({
      id: "test.wi",
      version: "1.0.0",
      resolve: (req) => req.entries.filter((e) => e.enabled),
    });
    runtime.registerPromptSection({
      id: "test.wi.nodes",
      version: "1.0.0",
      build: (req) => buildSillyTavernWorldInfoNodes(req.triggeredLorebookEntries ?? [], (e) => e.content),
    });
    const service = new PromptService();
    service.init(kernel);

    const settings = structuredClone(DEFAULT_SETTINGS);
    settings.promptConfig.roleplayMode = true;
    settings.promptConfig.customPrompts = [
      { id: "slot", name: "Slot", role: "system", content: "状态栏={{outlet::status}}", enabled: true },
    ];
    const character: CharacterCard = {
      id: "c1",
      name: "Alice",
      description: "",
      personality: "",
      scenario: "",
      first_mes: "",
      mes_example: "",
      extensions: {},
      lorebookEntries: [{
        id: "outlet-entry",
        keys: [],
        content: "HP:100",
        constant: true,
        enabled: true,
        position: "after_char_def",
        sourceMetadata: { position: 7, outlet_name: "status" },
      }],
    };
    const result = service.assemblePrompt({
      character,
      chat: { id: "s", characterId: "c1", title: "", createdAt: 0, summaries: [], messages: [] },
      settings,
      userInput: "看状态",
    });

    expect(result.systemInstruction).toContain("状态栏=HP:100");
    expect(result.systemInstruction).not.toContain("World Info (after_char_def)");
    await kernel.destroy();
  });

  it("PromptService 透出 timedWorldInfoUpdate 并在多轮中维持 sticky/cooldown", async () => {
    const kernel = createKernel();
    const runtime = new CompatibilityRuntimeService();
    await kernel.registerService(runtime.name, runtime);
    const { resolveSillyTavernWorldInfo } = await import("../../src/compatibility/sillytavern/worldInfoResolver");
    runtime.registerWorldInfoResolver({
      id: "test.st.wi",
      version: "1.0.0",
      resolve: resolveSillyTavernWorldInfo,
    });
    runtime.registerPromptSection({
      id: "test.st.wi.nodes",
      version: "1.0.0",
      build: (req) => buildSillyTavernWorldInfoNodes(req.triggeredLorebookEntries ?? [], (e) => e.content),
    });
    const service = new PromptService();
    service.init(kernel);

    const stickyEntry: LorebookEntry = {
      id: "buff",
      keys: ["喝醉"],
      content: "眩晕状态",
      constant: false,
      enabled: true,
      sticky: 2,
      cooldown: 1,
    };
    const character: CharacterCard = {
      id: "c1",
      name: "Alice",
      description: "",
      personality: "",
      scenario: "",
      first_mes: "",
      mes_example: "",
      lorebookEntries: [stickyEntry],
    };
    const settings = structuredClone(DEFAULT_SETTINGS);
    settings.promptConfig.roleplayMode = true;

    const turn0 = service.assemblePrompt({
      character,
      chat: { id: "s1", characterId: "c1", title: "", createdAt: 0, summaries: [], messages: [] },
      settings,
      userInput: "喝醉了",
    });
    expect(turn0.systemInstruction).toContain("眩晕状态");
    expect(turn0.timedWorldInfoUpdate?.sticky.buff).toMatchObject({ start: 0, end: 2 });

    const turn1 = service.assemblePrompt({
      character,
      chat: {
        id: "s1",
        characterId: "c1",
        title: "",
        createdAt: 0,
        summaries: [],
        messages: [{ id: "m1", sender: "user", content: "hi", timestamp: 0 }],
        runtimePluginState: { [SILLY_TAVERN_COMPATIBILITY_PLUGIN_ID]: { timedWorldInfo: turn0.timedWorldInfoUpdate } },
      },
      settings,
      userInput: "天气不错",
    });
    expect(turn1.systemInstruction).toContain("眩晕状态");
    await kernel.destroy();
  });

  it("支持 ST 1.19.0 扩展纯函数宏与单次组装变量宏扩展", () => {
    const scope = createPromptMacroVariableScope();
    const params = makeBaseMacroParams({
      variableScope: scope,
      input: "出发吧",
      model: "gpt-4o",
      charVersion: "2.3",
      maxContext: 8000,
      maxResponse: 1000,
      messages: [
        { id: "1", sender: "user", content: "第一句", timestamp: 1000 },
        { id: "2", sender: "assistant", content: "第二句", timestamp: 2000 },
      ],
    });

    expect(replacePromptMacros("A{{//注释}}B{{noop}}{{space::2}}C{{newline}}D", params)).toBe("AB  C\nD");
    expect(replacePromptMacros("{{reverse::abc}}", params)).toBe("cba");
    expect(replacePromptMacros("{{if char}}YES{{else}}NO{{/if}}", params)).toBe("YES");
    expect(replacePromptMacros("{{if !char}}YES{{else}}NO{{/if}}", params)).toBe("NO");
    expect(replacePromptMacros("{{trim}}  ok  {{/trim}}", params)).toBe("ok");
    expect(replacePromptMacros("{{isodate}}", params)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(replacePromptMacros("{{isotime}}", params)).toMatch(/^\d{2}:\d{2}$/);
    expect(replacePromptMacros("{{roll::1d1+4}}", params)).toBe("5");
    expect(replacePromptMacros("{{random::x::y}}", params)).toMatch(/^[xy]$/);
    expect(replacePromptMacros("{{pick::alpha::beta}}", params)).toBe(replacePromptMacros("{{pick::alpha::beta}}", params));
    expect(replacePromptMacros("{{input}}|{{model}}|{{charVersion}}|{{maxPrompt}}", params))
      .toBe("出发吧|gpt-4o|2.3|7000");
    expect(replacePromptMacros("{{lastMessage}}|{{lastMessageId}}|{{lastUserMessage}}|{{lastCharMessage}}", params))
      .toBe("第二句|1|第一句|第二句");

    expect(replacePromptMacros(
      "{{setvar::n::2}}{{addvar::n::3}}{{incvar::n}}|{{decvar::n}}|{{hasvar::n}}|{{deletevar::n}}{{hasvar::n}}",
      params,
    )).toBe("6|5|true|false");
    expect(replacePromptMacros(
      "{{setvarkey::bag::gold::100}}{{getvarkey::bag::gold}}",
      params,
    )).toBe("100");
  });

  it("挂载兼容插件后 WORLD_INFO(5) 正则在世界书注入阶段生效", async () => {
    const kernel = createKernel();
    const runtime = new CompatibilityRuntimeService();
    await kernel.registerService(runtime.name, runtime);
    const mounted = await mountRuntimeProfile({
      kernel,
      profile: makeCompatProfile(),
      plugins: [CORE_PLUGIN, sillyTavernCompatibilityRuntimePlugin],
    });
    const service = new PromptService();
    service.init(kernel);

    const settings = structuredClone(DEFAULT_SETTINGS);
    settings.promptConfig.roleplayMode = true;
    settings.globalRegexScripts = [{
      id: "wi-clean",
      scriptName: "世界书替换",
      findRegex: "OLD_LORE",
      replaceString: "NEW_LORE",
      disabled: false,
      placement: [5],
      promptOnly: true,
    }];
    const character: CharacterCard = {
      id: "c1",
      name: "Alice",
      description: "",
      personality: "",
      scenario: "",
      first_mes: "",
      mes_example: "",
      lorebookEntries: [{
        id: "w1",
        keys: [],
        content: "prefix OLD_LORE suffix",
        constant: true,
        enabled: true,
      }],
    };
    const res = service.assemblePrompt({
      character,
      chat: { id: "s1", characterId: "c1", title: "", createdAt: 0, summaries: [], messages: [] },
      settings,
      userInput: "hi",
    });
    expect(res.systemInstruction).toContain("NEW_LORE");
    expect(res.systemInstruction).not.toContain("OLD_LORE");
    await mounted.dispose();
    await kernel.destroy();
  });
});
