import { IPromptService, IKernel, IKernelService, KernelServices } from "../serviceContracts";
import { CharacterCard, ChatSession, UserSettings, LorebookEntry, Message, TableMemorySheet } from "../../types";
import { DEFAULT_REPLY_CHOICES_EXAMPLE, DEFAULT_REPLY_SUGGESTIONS_PROMPT } from "../../defaults/suggestionsPrompt";
import { DEFAULT_TABLE_MEMORY_PROMPT } from "../../defaults/promptTemplates";
import { PromptBuilder } from "./prompt/PromptBuilder";
import { PromptCompiler } from "./prompt/PromptCompiler";
import { RuntimeContext } from "./prompt/types";
import { resolveEffectiveContextWindow } from "./prompt/contextWindow";
import { hasOrderedMarkerBlocks } from "./prompt/PromptOrderAssembly";
import {
  buildOrderedRoleplayPromptAssembly,
  createMarkerSlotResolver,
  MEMORY_EXTRACTION_PROTOCOL_TEXT,
} from "./prompt/PromptOrderRunner";
import type { ICompatibilityRuntimeService } from "../compatibility/contracts";
import {
  createPromptMacroVariableScope,
  replacePromptMacros,
  type PromptMacroParams,
} from "./prompt/PromptMacroFormatter";
import {
  formatTableMemoryColumnConstraint,
  getTableMemoryColumnDefinitions,
} from "../../domain/memory/tableMemorySchema";
import {
  buildPromptMacroParams,
  collectOutletNodes,
  expandOutletMacros,
} from "./prompt/PromptMacroBuiltins";
import {
  applyPresetFieldFormat,
  buildPostHistoryInjectionNodes,
  buildPresetPromptPlan,
  insertPresetRoleMessages,
} from "./prompt/PresetPromptCompatibility";
import type { PromptAssemblyResult } from "./prompt/PromptAssemblyResult";
import type { ContextContribution } from "../../domain/contextSources/contracts";
import {
  buildStoryTimelineSummaryText,
  formatRecalledMemoriesSection,
  formatTableMemorySection,
} from "./prompt/PromptMemorySection";
import { readRecalledMemoriesFromContributions } from "../contextSources/memoryContextContribution";
import { applyInChatPromptNodes, buildPromptRequestMessages, shapePromptRequest } from "./prompt/PromptRequestShaper";
import {
  buildOutputExampleSectionContent,
  checkPromptAssemblyAborted,
} from "./prompt/PromptAssemblySupport";
import { Logger } from "../../utils/logger";
import { isDirectApiCharacter } from "../../domain/agents/directApiMode";
import { buildDirectApiPromptAssembly } from "./prompt/DirectApiPromptAssembly";
import { formatTriggeredLorebookEntries } from "./prompt/PromptLorebookFormatter";
import { resolveWorldInfoBudgetChars } from "../../domain/lorebookBudget";
import type { LorebookAuditReport } from "../../domain/lorebookAudit";
import { matchWorldInfoEntries, resolveTurnWorldInfo } from "./prompt/promptWorldInfo";
import { withTurnAudit } from "./prompt/PromptAuditAssembly";
import { buildPromptAuditSectionsFromNodes } from "./prompt/PromptAuditSections";
import {
  formatPromptChatHistory,
  selectPromptHistoryMessages,
  type FormattedPromptHistoryMessage,
} from "./prompt/PromptHistoryFormatter";
import { buildNonRoleplayPromptAssembly } from "./prompt/PromptNonRoleplayAssembly";
import {
  cleanPromptNameForApi,
  estimatePromptTokens,
  sanitizePromptName,
} from "./prompt/PromptTextUtils";
const logger = Logger.create("PromptService");

/**
 * 提示词编译与组装服务
 * 负责根据当前会话状态、设定集、记忆等，动态拼装成发送给 LLM 的系统提示词和消息历史
 */
export class PromptService implements IPromptService<CharacterCard, ChatSession, UserSettings, LorebookEntry> {
  name = "prompt";
  dependencies = [KernelServices.CompatibilityRuntime] as const;
  private kernel!: IKernel;
  // P1-1/P1-2: 服务级 AbortController（纯计算服务，主要用于契约一致性）
  private abortController: AbortController | null = null;

  /**
   * 初始化服务
   */
  init(kernel: IKernel, signal?: AbortSignal): void {
    this.kernel = kernel;
    this.abortController = new AbortController();
    if (signal) {
      if (signal.aborted) this.abortController.abort();
      else signal.addEventListener("abort", () => this.abortController?.abort());
    }
  }

  /**
   * 销毁服务，清理 abort 控制器并中止挂起任务
   */
  destroy(): void {
    this.abortController?.abort();
    this.abortController = null;
  }
  /**
   * 清洗名称以适配 API 的角色命名限制（只允许数字、字母、下划线及横杠，最大长度 64）
   */
  cleanNameForApi(name: string | undefined, fallback: string): string | undefined {
    return cleanPromptNameForApi(name, fallback);
  }

  estimateTokens(text: string): number {
    return estimatePromptTokens(text);
  }

  sanitizeName(name: string): string {
    return sanitizePromptName(name);
  }

  hasCardScripts(character: CharacterCard | null): boolean {
    return this.getCompatibilityRuntime()?.getRenderer()?.hasCardScripts(character) ?? false;
  }

  getTriggeredLorebookEntries(
    messages: Message[],
    userInput: string,
    entries: LorebookEntry[],
    maxRecursionDepth: number = 3,
    conditionContext: { variables?: Record<string, unknown>; session?: Record<string, unknown> } = {},
    budgetChars: number = resolveWorldInfoBudgetChars(),
    audit?: LorebookAuditReport,
  ): LorebookEntry[] {
    return matchWorldInfoEntries(
      messages,
      userInput,
      entries,
      { maxRecursionDepth, conditionContext, budgetChars, ...(audit ? { audit } : {}) },
      this.getCompatibilityRuntime()?.getWorldInfoResolver() ?? null,
    );
  }

  replaceMacros(
    text: string,
    params: PromptMacroParams
  ): string {
    return replacePromptMacros(text, params);
  }

  assemblePrompt(params: {
    character: CharacterCard;
    chat: ChatSession;
    userInput: string;
    settings: UserSettings;
    globalLorebook?: LorebookEntry[];
    recalledMemories?: unknown[];
    contextContributions?: readonly ContextContribution[];
    signal?: AbortSignal;
    traceId?: string;
    /** ST 注入触发类型：normal / regenerate / continue 等；缺省 normal。 */
    generationType?: string;
  }): PromptAssemblyResult {
    const {
      character,
      chat,
      userInput,
      settings,
      globalLorebook = [],
      recalledMemories,
      signal,
      traceId,
      generationType = "normal",
    } = params;
    const log = traceId ? logger.withTrace(traceId) : logger;
    checkPromptAssemblyAborted(signal, this.abortController?.signal);
    const operationSignal = signal ?? this.abortController?.signal;
    // 记忆召回已迁移到通用上下文来源缝：优先用显式形参，其次从贡献的审计数据还原。
    const recalledForPrompt = recalledMemories
      ?? readRecalledMemoriesFromContributions(params.contextContributions)
      ?? [];

    const macroParams: PromptMacroParams = buildPromptMacroParams(character, chat, settings, userInput);

    // 必须早于其他编排路径，确保严格直连不受任何角色或全局设定影响。
    if (isDirectApiCharacter(character)) return buildDirectApiPromptAssembly(chat, userInput);

    // 社区预设用 `{{setvar::名::正文}}` 写、`{{getvar::名}}` 读来做「选文风」这类跨模块取值。
    // 作用域必须覆盖整份组装：前面的模块 set、后面的模块 get 才读得到。
    // 变量宏属于兼容语义，这里只做一次组装用的工作集，播种自会话变量权威，不新增存储。
    macroParams.variableScope = createPromptMacroVariableScope(this.getCompatibilityState(chat));

    const compatibilityRuntime = this.getCompatibilityRuntime();
    const resolveMarkerSlot = createMarkerSlotResolver(compatibilityRuntime);
    if (
      settings.promptConfig?.roleplayMode !== false
      && hasOrderedMarkerBlocks(settings.promptConfig?.customPrompts, resolveMarkerSlot)
    ) {
      return buildOrderedRoleplayPromptAssembly({
        character,
        chat,
        userInput,
        settings,
        globalLorebook,
        recalledForPrompt,
        macroParams,
        generationType,
        operationSignal,
        compatibilityRuntime,
        compatibilityState: this.getCompatibilityState(chat),
        resolveMarkerSlot,
        replaceMacros: (text, p) => this.replaceMacros(text, p),
        estimateTokens: (text) => this.estimateTokens(text),
        cleanNameForApi: (name, fallback) => this.cleanNameForApi(name, fallback),
        initDefaultTableSheets: (characterName) => {
          if (!this.kernel.hasService(KernelServices.Memory)) return [];
          type MemoryStateTableLike = { initDefaultSheets(characterName: string): TableMemorySheet[] };
          type MemoryServiceLike = IKernelService & { getStateTable(): MemoryStateTableLike };
          return this.kernel.getService<MemoryServiceLike>(KernelServices.Memory).getStateTable().initDefaultSheets(characterName);
        },
      });
    }

    // 预设条目按来源顺序整体求值一次，再分流为核心规则、角色消息与按 depth 注入的节点。
    const presetPlan = buildPresetPromptPlan(
      settings.promptConfig,
      generationType,
      replacePromptMacros,
      macroParams,
    );
    const presetInjectionNodes = [
      ...presetPlan.inChatNodes,
      ...buildPostHistoryInjectionNodes(
        character,
        settings.promptConfig,
        presetPlan.forbidPostHistoryOverride,
        replacePromptMacros,
        macroParams,
      ),
    ];

    if (settings.promptConfig?.roleplayMode === false) {
      return buildNonRoleplayPromptAssembly({
        character,
        chat,
        userInput,
        settings,
        globalLorebook,
        macroParams,
        presetInjectionNodes,
        generationType,
        operationSignal,
        compatibilityRuntime: this.getCompatibilityRuntime(),
        variables: this.getCompatibilityState(chat),
        replaceMacros: (text, p) => this.replaceMacros(text, p),
        cleanNameForApi: (name, fallback) => this.cleanNameForApi(name, fallback),
      });
    }

    // 角色扮演模式 = True（默认）
    let repetitionDetected = false;
    if (chat.messages && chat.messages.length >= 4) {
      const assistantMsgs = chat.messages.filter((m) => m.sender === "assistant");
      if (assistantMsgs.length >= 2) {
        const last = assistantMsgs[assistantMsgs.length - 1].content.trim();
        const prev = assistantMsgs[assistantMsgs.length - 2].content.trim();
        if (last === prev && last.length > 0) {
          repetitionDetected = true;
        }
      }
    }

    const context: RuntimeContext = {
      settings,
      modelCapabilities: {},
      enabledFeatures: {
        tableMemory: !!settings.enableTableMemory,
        replySuggestions: !!settings.enableReplySuggestions,
        memoryRecall: recalledForPrompt.length > 0,
      },
      repetitionDetected,
    };

    const builder = new PromptBuilder();

    // ==================================================
    // 1. ENGINE 规则层（核心指令，固定不可变）
    // ==================================================
    // 「底层扮演系统指令」关闭后不再注入 mainPrompt，但启用的 system 模块仍是唯一载体；
    // user/assistant 模块保留角色并放在聊天历史之前（ST 预设大量用它们控制输出尾部）。
    const mainPromptReplaced = presetPlan.systemPrompt;
    const presetRoleMessages = presetPlan.roleMessages;

    builder.registerSection({
      id: "core_rules",
      phase: "Engine",
      enabled: !!mainPromptReplaced,
      compile: () => ({
        id: "core_rules",
        phase: "Engine",
        type: "Instruction",
        priority: "Highest",
        mutable: false,
        title: "Core Rules",
        content: mainPromptReplaced,
      }),
    });

    // ==================================================
    // 2. CONTEXT 事实上下文层（背景设定与参考事实，混合可变性）
    // ==================================================
    let userPersonaSection = "";
    if (settings.userInfo) {
      userPersonaSection = this.replaceMacros(settings.userInfo, macroParams);
    }
    builder.registerSection({
      id: "user_persona",
      phase: "Context",
      enabled: !!userPersonaSection,
      compile: () => ({
        id: "user_persona",
        phase: "Context",
        type: "Context",
        priority: "High",
        mutable: false,
        title: "User Persona",
        content: userPersonaSection,
      }),
    });

    const descriptionVal = this.replaceMacros(character.description || "", macroParams);
    // SillyTavern 的 personality_format / scenario_format 可以整段替换字段渲染；
    // 模板通过 {{personality}} / {{scenario}} 宏取回原文，未声明时保持现有行为。
    const personalityVal = applyPresetFieldFormat(
      character.personality || "",
      settings.promptConfig?.personalityFormat,
      (text, params) => this.replaceMacros(text, params),
      macroParams,
    );
    const charPersonaContent = [
      descriptionVal ? `=== Character Description ===\n${descriptionVal}` : "",
      personalityVal ? `=== Character Personality ===\n${personalityVal}` : ""
    ].filter(Boolean).join("\n\n");

    builder.registerSection({
      id: "char_persona",
      phase: "Context",
      enabled: !!charPersonaContent,
      compile: () => ({
        id: "char_persona",
        phase: "Context",
        type: "Context",
        priority: "High",
        mutable: false,
        title: "Character Persona",
        content: charPersonaContent,
      }),
    });

    const scenarioVal = applyPresetFieldFormat(
      character.scenario || "",
      settings.promptConfig?.scenarioFormat,
      (text, params) => this.replaceMacros(text, params),
      macroParams,
    );
    builder.registerSection({
      id: "char_scenario",
      phase: "Context",
      enabled: !!scenarioVal,
      compile: () => ({
        id: "char_scenario",
        phase: "Context",
        type: "Context",
        priority: "High",
        mutable: false,
        title: "Scenario",
        content: scenarioVal,
      }),
    });

    let charSpecificPrompt = "";
    if (!presetPlan.forbidMainOverride && character.system_prompt) {
      charSpecificPrompt = this.replaceMacros(character.system_prompt, macroParams);
    }
    builder.registerSection({
      id: "char_specific_prompt",
      phase: "Context",
      enabled: !!charSpecificPrompt,
      compile: () => ({
        id: "char_specific_prompt",
        phase: "Context",
        type: "Context",
        priority: "High",
        mutable: false,
        title: "Character Specific Prompt",
        content: charSpecificPrompt,
      }),
    });

    const { entries: activeEntries, allEntries, report: lorebookAudit, timedWorldInfoUpdate } = resolveTurnWorldInfo({
      character, chat, userInput, settings, globalLorebook,
      resolver: compatibilityRuntime?.getWorldInfoResolver() ?? null,
      variables: this.getCompatibilityState(chat),
      substituteMacros: (text) => this.replaceMacros(text, macroParams),
      generationType,
    });
    const hasCompatibilityWorldInfo = Boolean(compatibilityRuntime?.getWorldInfoResolver());
    // 检测是否有世界书条目使用了 {{format_message_variable::}} 宏，
    // 若有则由宏替换负责注入变量，避免与 mvu_variables section 重复注入
    const hasVariableListEntry = activeEntries.some(e =>
      e.content && /\{\{format_message_variable::/i.test(e.content)
    );
    const lorebookText = formatTriggeredLorebookEntries(
      activeEntries,
      macroParams,
      (text, params) => this.replaceMacros(text, params),
      this.getCompatibilityState(chat),
      settings.promptConfig?.worldInfoFormat,
    );

    builder.registerSection({
      id: "lorebook",
      phase: "Context",
      enabled: !hasCompatibilityWorldInfo && !!lorebookText,
      compile: () => ({
        id: "lorebook",
        phase: "Context",
        type: "Context",
        priority: "Normal",
        mutable: true,
        title: "Reference Lore",
        content: lorebookText,
      }),
    });

    const diagsVal = this.replaceMacros(character.mes_example || "", macroParams);
    builder.registerSection({
      id: "dialogue_examples",
      phase: "Context",
      enabled: !!diagsVal,
      compile: () => ({
        id: "dialogue_examples",
        phase: "Context",
        type: "Reference",
        priority: "Normal",
        mutable: true,
        title: "Dialogue Examples",
        content: diagsVal,
      }),
    });

    // ==================================================
    // 3. GENERATION 生成偏好层（叙事风格与写作约束，固定不可变）
    // ==================================================
    let jailbreakSection = "";
    // 与预设列表的「规则提示词」子条目一致：未声明时按启用处理，只有显式 false 才跳过。
    // 早先的 truthy 判定会让 UI 显示开启、运行时却不注入，用户看到的就是"开关没生效"。
    if (settings.promptConfig?.useJailbreak !== false && settings.promptConfig?.jailbreakPrompt) {
      jailbreakSection = this.replaceMacros(settings.promptConfig.jailbreakPrompt, macroParams);
    }
    builder.registerSection({
      id: "jailbreak",
      phase: "Generation",
      enabled: !!jailbreakSection,
      compile: () => ({
        id: "jailbreak",
        phase: "Generation",
        type: "Instruction",
        priority: "High",
        mutable: false,
        title: "Jailbreak",
        content: jailbreakSection,
      }),
    });

    // ==================================================
    // 4. MEMORY 记忆子层（归属于 CONTEXT 事实层，动态可变）
    // ==================================================
    // 按模型上下文窗口分配 token 预算从最新一幕向前保留，替代固定 5 幕硬截断
    const summaryText = buildStoryTimelineSummaryText(
      chat.summaries,
      settings,
      (text) => this.estimateTokens(text),
    );
    builder.registerSection({
      id: "summary",
      phase: "Context",
      enabled: !!summaryText,
      compile: () => ({
        id: "summary",
        phase: "Context",
        type: "Context",
        priority: "High",
        mutable: true,
        title: "Story Timeline Summary",
        content: summaryText,
      }),
    });

    let tableMemorySection = "";
    if (settings.enableTableMemory) {
      let activeSheets = chat.tableMemory || [];
      if (activeSheets.length === 0) {
        // 改进-2 / 7.3.1: 关键业务路径用 hasService 显式判断，不依赖 SafeProxy 降级。
        // 旧实现 getService 返回 SafeProxy（truthy），if(memoryService) 通过后整条调用链
        // 静默降级为 noop，表格记忆初始化静默失效无法排障。
        if (this.kernel.hasService(KernelServices.Memory)) {
          // 使用结构类型避免对 MemoryService 具体实现的硬依赖，仅约束本调用点所需的最小方法集。
          // 注意：getService 的泛型约束为 IKernelService，故 MemoryServiceLike 需带上 name/init/destroy
          // 等最小字段以兼容。这里用 Pick<IMemoryService<...>, "getStateTable"> + IKernelService 最小集。
          type MemoryStateTableLike = { initDefaultSheets(characterName: string): TableMemorySheet[] };
          type MemoryServiceLike = IKernelService & { getStateTable(): MemoryStateTableLike };
          const memoryService = this.kernel.getService<MemoryServiceLike>(KernelServices.Memory);
          activeSheets = memoryService.getStateTable().initDefaultSheets(character.name || "char");
        }
      }
      const enabledSheets = activeSheets.filter(s => s.enable);
      if (enabledSheets.length > 0) {
        const rawPrompt = settings.promptConfig?.tableMemoryPrompt || DEFAULT_TABLE_MEMORY_PROMPT;
        tableMemorySection = formatTableMemorySection(
          enabledSheets,
          rawPrompt,
          (sheet) => getTableMemoryColumnDefinitions(sheet as TableMemorySheet)
            .map(formatTableMemoryColumnConstraint)
            .join("；"),
        );
      }
    }
    builder.registerSection({
      id: "table_memory",
      phase: "Context",
      enabled: !!tableMemorySection,
      compile: () => ({
        id: "table_memory",
        phase: "Context",
        type: "Context",
        priority: "Normal",
        mutable: true,
        title: "Table Memory",
        content: tableMemorySection,
      }),
    });

    // ==================================================
    // 4b. MVU 角色变量状态段（归属于 CONTEXT 事实层，动态可变）
    // 若世界书条目已通过 {{format_message_variable::stat_data}} 宏注入变量，则跳过此 section 避免重复
    // ==================================================
    const compatibilityPromptNodes = this.getCompatibilityRuntime()?.buildPromptSections({
      character,
      chat,
      settings,
      hasVariableListEntry,
      userInput,
      triggeredLorebookEntries: activeEntries,
      variableScope: macroParams.variableScope,
    }) ?? [];
    const outlets = collectOutletNodes(compatibilityPromptNodes);
    const hasOutlets = Object.keys(outlets).length > 0;
    for (const node of compatibilityPromptNodes) {
      if (node.metadata?.position === "in_chat" || node.metadata?.position === "outlet") continue;
      builder.registerSection({
        id: node.id,
        phase: node.phase,
        enabled: Boolean(node.content),
        compile: () => (hasOutlets ? { ...node, content: expandOutletMacros(node.content, outlets) } : node),
      });
    }

    const recalledMemoriesSection = formatRecalledMemoriesSection(recalledForPrompt);
    builder.registerSection({
      id: "recalled_memories",
      phase: "Context",
      enabled: !!recalledMemoriesSection,
      compile: () => ({
        id: "recalled_memories",
        phase: "Context",
        type: "Context",
        priority: "Low",
        mutable: true,
        title: "Relevant Memories",
        content: recalledMemoriesSection,
      }),
    });

    // ==================================================
    // 5. PROTOCOL 输出协议层（结构化 XML/JSON 约束协议，固定不可变）
    // ==================================================
    let memoryExtractionSection = "";
    if (settings.memory?.enableRecall !== false) {
      memoryExtractionSection = MEMORY_EXTRACTION_PROTOCOL_TEXT;
    }
    builder.registerSection({
      id: "memory_extraction",
      phase: "Protocol",
      enabled: !!memoryExtractionSection,
      compile: () => ({
        id: "memory_extraction",
        phase: "Protocol",
        type: "Instruction",
        priority: "Normal",
        mutable: false,
        title: "Memory Extraction Protocol",
        content: memoryExtractionSection,
      }),
    });

    let suggestionsSection = "";
    if (settings.enableReplySuggestions) {
      suggestionsSection = `${settings.replySuggestionsPrompt || DEFAULT_REPLY_SUGGESTIONS_PROMPT}`;
    }
    builder.registerSection({
      id: "reply_suggestions",
      phase: "Protocol",
      enabled: !!suggestionsSection,
      compile: () => ({
        id: "reply_suggestions",
        phase: "Protocol",
        type: "Instruction",
        priority: "Normal",
        mutable: false,
        title: "Reply Suggestions Protocol",
        content: suggestionsSection,
      }),
    });

    const outputExampleSectionContent = buildOutputExampleSectionContent(
      settings,
      DEFAULT_REPLY_CHOICES_EXAMPLE,
    );
    builder.registerSection({
      id: "output_example",
      phase: "Generation",
      enabled: true,
      compile: () => ({
        id: "output_example",
        phase: "Generation",
        type: "Instruction",
        priority: "Highest",
        title: "输出示例",
        content: outputExampleSectionContent,
        mutable: false,
      }),
    });

    // 3. 编译组装 System Prompt（如有世界书 outlet 节点，在编译前展开 {{outlet::name}}）。
    const compiler = new PromptCompiler();
    const compileResult = compiler.compileWithReport(builder.getSections(), context);
    const compiledSystemPrompt = expandOutletMacros(
      compileResult.text,
      outlets,
    );

    const rawRecentTurns = typeof settings.memory?.recentTurns === 'number' && !isNaN(settings.memory.recentTurns) ? settings.memory.recentTurns : 6;
    const recentTurns = Math.max(1, rawRecentTurns);
    const totalRawMessages = chat.messages ? [...chat.messages] : [];
    const validChatMessages = totalRawMessages;

    let currentTurns = Math.min(recentTurns, validChatMessages.length);
    let chatHistory: FormattedPromptHistoryMessage[] = [];
    const safeLimit = resolveEffectiveContextWindow(settings);

    while (currentTurns > 0) {
      checkPromptAssemblyAborted(operationSignal);
      const activeMessagesToSend = selectPromptHistoryMessages(validChatMessages, currentTurns);
      chatHistory = formatPromptChatHistory({
        activeMessages: activeMessagesToSend,
        allMessages: validChatMessages,
        character,
        settings,
        macroParams,
        operationSignal,
        compatibilityRuntime,
        replaceMacros: (text, p) => this.replaceMacros(text, p),
        cleanNameForApi: (name, fallback) => this.cleanNameForApi(name, fallback),
        wrapAssistantCenter: true,
        includeFirstGreetingTags: true,
        defaultReplyChoicesExample: DEFAULT_REPLY_CHOICES_EXAMPLE,
      });

      const totalTokens = this.estimateTokens(compiledSystemPrompt) + chatHistory.reduce((sum, item) => sum + this.estimateTokens(item.content), 0);
      if (totalTokens <= safeLimit) {
        break;
      }
      currentTurns--;
    }

    const resolvedRoleMessages = hasOutlets
      ? presetRoleMessages.map((msg) => ({ ...msg, content: expandOutletMacros(msg.content, outlets) }))
      : presetRoleMessages;
    const resolvedInChatNodes = hasOutlets
      ? [...compatibilityPromptNodes, ...presetInjectionNodes].map((node) => ({
        ...node,
        content: expandOutletMacros(node.content, outlets),
      }))
      : [...compatibilityPromptNodes, ...presetInjectionNodes];
    // 相对位置的非 system 模块统一放在 system 之后、聊天历史之前，保持角色语义。
    const requestMessages = insertPresetRoleMessages(
      buildPromptRequestMessages(
        compiledSystemPrompt,
        chatHistory,
        settings.api.sendNames,
        settings.promptConfig?.namesBehavior,
      ),
      resolvedRoleMessages,
    );
    const shaped = shapePromptRequest(
      applyInChatPromptNodes(
        requestMessages,
        resolvedInChatNodes,
        1 + resolvedRoleMessages.length,
      ),
      settings.promptConfig.requestShaping,
    );
    const macroVariableMutations = macroParams.variableScope?.snapshotMutations?.() ?? null;
    return withTurnAudit({
      version: 1,
      systemInstruction: compiledSystemPrompt,
      dynamicInstruction: "",
      history: chatHistory,
      userInput,
      messages: shaped.messages,
      diagnostics: [],
      traces: [],
      stopSequences: shaped.stopSequences,
      requestShaping: shaped.report,
      ...(timedWorldInfoUpdate ? { timedWorldInfoUpdate } : {}),
      ...(macroVariableMutations ? { macroVariableMutations } : {}),
    }, {
      sessionId: chat.id,
      generationType,
      report: lorebookAudit,
      allEntries,
      characterEntries: character.lorebookEntries,
      sections: buildPromptAuditSectionsFromNodes(
        hasOutlets
          ? compileResult.keptNodes.map((node) => ({
            ...node,
            content: expandOutletMacros(node.content, outlets),
          }))
          : compileResult.keptNodes,
      ),
      droppedSectionIds: compileResult.droppedNodes.map((node) => node.id),
    });
  }

  private getCompatibilityState(chat: ChatSession): Record<string, unknown> {
    return this.getCompatibilityRuntime()?.readState(chat) ?? {};
  }

  private getCompatibilityRuntime(): ICompatibilityRuntimeService | null {
    if (!this.kernel || typeof this.kernel.hasService !== "function" || !this.kernel.hasService(KernelServices.CompatibilityRuntime)) {
      return null;
    }
    return this.kernel.getService<ICompatibilityRuntimeService>(KernelServices.CompatibilityRuntime);
  }
}
