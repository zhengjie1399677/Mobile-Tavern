/**
 * 运行期按 `prompt_order` 交错编排的完整执行器（从 PromptService 拆分，保持主服务精简）。
 *
 * 复用与常规路径完全一致的世界书、表格记忆、历史格式化、in_chat 注入、请求整形与审计管线，
 * 仅改变相对位置提示词与 8 个通用 `PromptMarkerSlot` 的顺序展开策略；不识别任何生态私有 identifier。
 */
import type {
  CharacterCard,
  ChatSession,
  CustomPromptBlock,
  LorebookEntry,
  TableMemorySheet,
  UserSettings,
} from "../../../types";
import type { PromptMarkerSlot } from "../../../domain/prompts/promptAssemblyTypes";
import { DEFAULT_REPLY_CHOICES_EXAMPLE, DEFAULT_REPLY_SUGGESTIONS_PROMPT } from "../../../defaults/suggestionsPrompt";
import { DEFAULT_TABLE_MEMORY_PROMPT } from "../../../defaults/promptTemplates";
import {
  formatTableMemoryColumnConstraint,
  getTableMemoryColumnDefinitions,
} from "../../../domain/memory/tableMemorySchema";
import type { ICompatibilityRuntimeService } from "../../compatibility/contracts";
import { buildPromptAuditSectionsFromNodes } from "./PromptAuditSections";
import { withTurnAudit } from "./PromptAuditAssembly";
import type { PromptAssemblyResult } from "./PromptAssemblyResult";
import { buildOutputExampleSectionContent, checkPromptAssemblyAborted } from "./PromptAssemblySupport";
import { formatPromptChatHistory, selectPromptHistoryMessages, type FormattedPromptHistoryMessage } from "./PromptHistoryFormatter";
import { formatTriggeredLorebookEntries } from "./PromptLorebookFormatter";
import { collectOutletNodes, expandOutletMacros } from "./PromptMacroBuiltins";
import { replacePromptMacros, type PromptMacroParams } from "./PromptMacroFormatter";
import {
  buildStoryTimelineSummaryText,
  formatRecalledMemoriesSection,
  formatTableMemorySection,
} from "./PromptMemorySection";
import { applyPresetFieldFormat, buildPostHistoryInjectionNodes } from "./PresetPromptCompatibility";
import {
  assembleOrderedSegments,
  evaluateOrderedPresetBlocks,
  type PromptMarkerSlotResolver,
} from "./PromptOrderAssembly";
import { applyInChatPromptNodes, formatPromptHistoryMessages, shapePromptRequest } from "./PromptRequestShaper";
import { resolveEffectiveContextWindow } from "./contextWindow";
import { resolveTurnWorldInfo } from "./promptWorldInfo";
import type { PromptNode } from "./types";

export const MEMORY_EXTRACTION_PROTOCOL_TEXT = `要求根据输出示例，在 <memory_extraction> 标签对应的位置提取本轮的新实体和事件，以帮助系统记录故事发展。
格式要求：使用 <memory_extraction> 标签包裹一个极简的 JSON 对象，其中包含 "entities"、"events" 和 "relations" 字段。必须是合法 JSON，不要添加任何多余文字。
entities 项使用 {"name":"实体名","type":"character|location|item|organization|concept","first_seen":true|false}；events 项使用 {"summary":"简洁事实","participants":["相关实体"]}。
relations 项只记录当前明确成立、未来可能变化的事实，使用 {"subject":"主语实体","predicate":"稳定关系名","object":"宾语实体或值","confidence":0到1}；例如居住地、持有物、关系状态。各项没有内容时输出空数组。`;

export interface OrderedTurnAssemblyInput {
  character: CharacterCard;
  chat: ChatSession;
  userInput: string;
  settings: UserSettings;
  globalLorebook: LorebookEntry[];
  recalledForPrompt: readonly unknown[];
  macroParams: PromptMacroParams;
  generationType: string;
  operationSignal?: AbortSignal;
  compatibilityRuntime: ICompatibilityRuntimeService | null;
  compatibilityState: Record<string, unknown>;
  resolveMarkerSlot: PromptMarkerSlotResolver;
  replaceMacros: (text: string, params: PromptMacroParams) => string;
  estimateTokens: (text: string) => number;
  cleanNameForApi: (name: string | undefined, fallback: string) => string | undefined;
  initDefaultTableSheets: (characterName: string) => TableMemorySheet[];
}

export function buildOrderedRoleplayPromptAssembly(input: OrderedTurnAssemblyInput): PromptAssemblyResult {
  const {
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
    compatibilityState,
    resolveMarkerSlot,
    replaceMacros,
    estimateTokens,
    cleanNameForApi,
    initDefaultTableSheets,
  } = input;

  const worldInfoBuilt = resolveTurnWorldInfo({
    character,
    chat,
    userInput,
    settings,
    globalLorebook,
    resolver: compatibilityRuntime?.getWorldInfoResolver() ?? null,
    variables: compatibilityState,
    substituteMacros: (text) => replaceMacros(text, macroParams),
    generationType,
  });
  const hasCompatibilityWorldInfo = Boolean(compatibilityRuntime?.getWorldInfoResolver());
  const hasVariableListEntry = worldInfoBuilt.entries.some((e) =>
    e.content && /\{\{format_message_variable::/i.test(e.content),
  );
  const lorebookText = formatTriggeredLorebookEntries(
    worldInfoBuilt.entries,
    macroParams,
    replaceMacros,
    compatibilityState,
    settings.promptConfig?.worldInfoFormat,
  );

  // 延迟构造兼容节点，确保排在 world_info_* marker 前方的预设 setvar 已写入 variableScope。
  let compatBuilt: {
    nodes: PromptNode[];
    outlets: Record<string, string[]>;
    worldInfoBefore?: PromptNode;
    worldInfoAfter?: PromptNode;
  } | null = null;
  const ensureCompatBuilt = () => {
    if (compatBuilt) return compatBuilt;
    const nodes = compatibilityRuntime?.buildPromptSections({
      character,
      chat,
      settings,
      hasVariableListEntry,
      userInput,
      triggeredLorebookEntries: worldInfoBuilt.entries,
      variableScope: macroParams.variableScope,
    }) ?? [];
    const outlets = collectOutletNodes(nodes);
    const worldInfoBefore = hasCompatibilityWorldInfo
      ? nodes.find((node) => node.metadata?.slot === "world_info_before")
      : (lorebookText
          ? {
              id: "lorebook",
              phase: "Context" as const,
              type: "Context" as const,
              priority: "Normal" as const,
              mutable: true,
              title: "Reference Lore",
              content: lorebookText,
            }
          : undefined);
    const worldInfoAfter = hasCompatibilityWorldInfo
      ? nodes.find((node) => node.metadata?.slot === "world_info_after")
      : undefined;
    compatBuilt = { nodes, outlets, worldInfoBefore, worldInfoAfter };
    return compatBuilt;
  };

  const makeSlotNode = (
    slot: Exclude<PromptMarkerSlot, "chat_history">,
    id: string,
    title: string,
    content: string,
    type: PromptNode["type"] = "Context",
    priority: PromptNode["priority"] = "High",
    mutable = false,
  ): PromptNode | undefined => (content ? { id, phase: "Context", type, priority, mutable, title, content, metadata: { slot } } : undefined);

  const ordered = evaluateOrderedPresetBlocks({
    promptConfig: settings.promptConfig,
    generationType,
    replaceMacros: replacePromptMacros,
    macroParams,
    resolveSlot: resolveMarkerSlot,
    slotNodes: {
      user_persona: () => makeSlotNode(
        "user_persona",
        "user_persona",
        "User Persona",
        settings.userInfo ? replaceMacros(settings.userInfo, macroParams) : "",
      ),
      char_description: () => makeSlotNode(
        "char_description",
        "char_description",
        "Character Description",
        replaceMacros(character.description || "", macroParams),
      ),
      char_personality: () => makeSlotNode(
        "char_personality",
        "char_personality",
        "Character Personality",
        applyPresetFieldFormat(character.personality || "", settings.promptConfig?.personalityFormat, replaceMacros, macroParams),
      ),
      scenario: () => makeSlotNode(
        "scenario",
        "char_scenario",
        "Scenario",
        applyPresetFieldFormat(character.scenario || "", settings.promptConfig?.scenarioFormat, replaceMacros, macroParams),
      ),
      dialogue_examples: () => makeSlotNode(
        "dialogue_examples",
        "dialogue_examples",
        "Dialogue Examples",
        replaceMacros(character.mes_example || "", macroParams),
        "Reference",
        "Normal",
        true,
      ),
      world_info_before: () => ensureCompatBuilt().worldInfoBefore,
      world_info_after: () => ensureCompatBuilt().worldInfoAfter,
    },
  });

  const compat = ensureCompatBuilt();
  const hasOutlets = Object.keys(compat.outlets).length > 0;
  const expandOutlets = (text: string): string => (hasOutlets ? expandOutletMacros(text, compat.outlets) : text);

  // 未被预设 marker 消费的宿主上下文与记忆段追加至历史之前，绝不静默丢失。
  const extraBeforeNodes: PromptNode[] = [];
  const pushFallbackSlot = (node: PromptNode | undefined): void => {
    if (node?.content.trim()) extraBeforeNodes.push({ ...node, content: expandOutlets(node.content) });
  };
  if (!ordered.consumedSlots.has("user_persona") && settings.userInfo) {
    pushFallbackSlot(makeSlotNode("user_persona", "user_persona", "User Persona", replaceMacros(settings.userInfo, macroParams)));
  }
  if (!ordered.consumedSlots.has("char_description") && character.description) {
    pushFallbackSlot(makeSlotNode("char_description", "char_description", "Character Description", replaceMacros(character.description, macroParams)));
  }
  if (!ordered.consumedSlots.has("char_personality") && character.personality) {
    pushFallbackSlot(makeSlotNode("char_personality", "char_personality", "Character Personality", applyPresetFieldFormat(character.personality, settings.promptConfig?.personalityFormat, replaceMacros, macroParams)));
  }
  if (!ordered.consumedSlots.has("scenario") && character.scenario) {
    pushFallbackSlot(makeSlotNode("scenario", "char_scenario", "Scenario", applyPresetFieldFormat(character.scenario, settings.promptConfig?.scenarioFormat, replaceMacros, macroParams)));
  }
  if (!ordered.consumedSlots.has("dialogue_examples") && character.mes_example) {
    pushFallbackSlot(makeSlotNode("dialogue_examples", "dialogue_examples", "Dialogue Examples", replaceMacros(character.mes_example, macroParams), "Reference", "Normal", true));
  }
  if (!ordered.forbidMainOverride && character.system_prompt) {
    const content = replaceMacros(character.system_prompt, macroParams);
    if (content) extraBeforeNodes.push({ id: "char_specific_prompt", phase: "Context", type: "Context", priority: "High", mutable: false, title: "Character Specific Prompt", content });
  }
  if (!ordered.consumedSlots.has("world_info_before")) pushFallbackSlot(compat.worldInfoBefore);
  if (!ordered.consumedSlots.has("world_info_after")) pushFallbackSlot(compat.worldInfoAfter);
  for (const node of compat.nodes) {
    if (node.metadata?.position === "in_chat" || node.metadata?.position === "outlet") continue;
    if (node.metadata?.slot === "world_info_before" || node.metadata?.slot === "world_info_after") continue;
    if (!node.content) continue;
    extraBeforeNodes.push({ ...node, content: expandOutlets(node.content) });
  }

  const summaryText = buildStoryTimelineSummaryText(chat.summaries, settings, estimateTokens);
  if (summaryText) extraBeforeNodes.push({ id: "summary", phase: "Context", type: "Context", priority: "High", mutable: true, title: "Story Timeline Summary", content: summaryText });
  if (settings.enableTableMemory) {
    const activeSheets = (chat.tableMemory && chat.tableMemory.length > 0)
      ? chat.tableMemory
      : initDefaultTableSheets(character.name || "char");
    const enabledSheets = activeSheets.filter((sheet) => sheet.enable);
    if (enabledSheets.length > 0) {
      const tableContent = formatTableMemorySection(
        enabledSheets,
        settings.promptConfig?.tableMemoryPrompt || DEFAULT_TABLE_MEMORY_PROMPT,
        (sheet) => getTableMemoryColumnDefinitions(sheet as TableMemorySheet).map(formatTableMemoryColumnConstraint).join("；"),
      );
      if (tableContent) extraBeforeNodes.push({ id: "table_memory", phase: "Context", type: "Context", priority: "Normal", mutable: true, title: "Table Memory", content: tableContent });
    }
  }
  const recalledText = formatRecalledMemoriesSection([...recalledForPrompt]);
  if (recalledText) extraBeforeNodes.push({ id: "recalled_memories", phase: "Context", type: "Context", priority: "Low", mutable: true, title: "Relevant Memories", content: recalledText });

  const extraAfterNodes: PromptNode[] = [];
  if (settings.memory?.enableRecall !== false) {
    extraAfterNodes.push({ id: "memory_extraction", phase: "Protocol", type: "Instruction", priority: "Normal", mutable: false, title: "Memory Extraction Protocol", content: MEMORY_EXTRACTION_PROTOCOL_TEXT });
  }
  if (settings.enableReplySuggestions) {
    extraAfterNodes.push({ id: "reply_suggestions", phase: "Protocol", type: "Instruction", priority: "Normal", mutable: false, title: "Reply Suggestions Protocol", content: `${settings.replySuggestionsPrompt || DEFAULT_REPLY_SUGGESTIONS_PROMPT}` });
  }
  const outputExample = buildOutputExampleSectionContent(settings, DEFAULT_REPLY_CHOICES_EXAMPLE);
  if (outputExample) extraAfterNodes.push({ id: "output_example", phase: "Generation", type: "Instruction", priority: "Highest", mutable: false, title: "输出示例", content: outputExample });

  const assembled = assembleOrderedSegments({
    beforeHistorySegments: ordered.beforeHistorySegments.map((seg) => ({
      ...seg,
      node: { ...seg.node, content: expandOutlets(seg.node.content) },
    })),
    afterHistorySegments: ordered.afterHistorySegments.map((seg) => ({
      ...seg,
      node: { ...seg.node, content: expandOutlets(seg.node.content) },
    })),
    extraBeforeNodes,
    extraAfterNodes,
  });

  const postHistoryNodes = buildPostHistoryInjectionNodes(
    character,
    settings.promptConfig,
    ordered.forbidPostHistoryOverride,
    replacePromptMacros,
    macroParams,
  );
  const resolvedInChatNodes = [...compat.nodes, ...ordered.inChatNodes, ...postHistoryNodes].map((node) => ({
    ...node,
    content: expandOutlets(node.content),
  }));

  const rawRecentTurns = typeof settings.memory?.recentTurns === "number" && !isNaN(settings.memory.recentTurns) ? settings.memory.recentTurns : 6;
  const recentTurns = Math.max(1, rawRecentTurns);
  const validChatMessages = chat.messages ? [...chat.messages] : [];
  const fixedTokens =
    assembled.beforeMessages.reduce((sum, message) => sum + estimateTokens(message.content), 0)
    + assembled.afterMessages.reduce((sum, message) => sum + estimateTokens(message.content), 0)
    + resolvedInChatNodes
      .filter((node) => node.metadata?.position === "in_chat")
      .reduce((sum, node) => sum + estimateTokens(node.content), 0);
  const safeLimit = resolveEffectiveContextWindow(settings);

  let orderedHistory: FormattedPromptHistoryMessage[] = [];
  if (ordered.includeChatHistory) {
    let currentTurns = Math.min(recentTurns, validChatMessages.length);
    while (currentTurns > 0) {
      checkPromptAssemblyAborted(operationSignal);
      const activeMessagesToSend = selectPromptHistoryMessages(validChatMessages, currentTurns);
      orderedHistory = formatPromptChatHistory({
        activeMessages: activeMessagesToSend,
        allMessages: validChatMessages,
        character,
        settings,
        macroParams,
        operationSignal,
        compatibilityRuntime,
        replaceMacros,
        cleanNameForApi,
        wrapAssistantCenter: true,
        includeFirstGreetingTags: true,
        defaultReplyChoicesExample: DEFAULT_REPLY_CHOICES_EXAMPLE,
      });
      const historyTokens = orderedHistory.reduce((sum, item) => sum + estimateTokens(item.content), 0);
      if (fixedTokens + historyTokens <= safeLimit) break;
      currentTurns--;
    }
  }

  // 对齐 ST 1.19.0：in_chat 深度注入相对 chat_history 末尾计算，
  // depth=0 落在最后一条历史消息之后、afterHistory 之前；depth 超长停在历史开头。
  const historyMessages = formatPromptHistoryMessages(
    orderedHistory,
    settings.api.sendNames,
    settings.promptConfig?.namesBehavior,
  );
  const injectedHistory = applyInChatPromptNodes(historyMessages, resolvedInChatNodes, 0);
  const shaped = shapePromptRequest(
    [...assembled.beforeMessages, ...injectedHistory, ...assembled.afterMessages],
    settings.promptConfig.requestShaping,
  );

  const macroVariableMutations = macroParams.variableScope?.snapshotMutations?.() ?? null;
  return withTurnAudit({
    version: 1,
    systemInstruction: assembled.systemInstruction,
    dynamicInstruction: "",
    history: orderedHistory,
    userInput,
    messages: shaped.messages,
    diagnostics: [],
    traces: [],
    stopSequences: shaped.stopSequences,
    requestShaping: shaped.report,
    ...(worldInfoBuilt.timedWorldInfoUpdate ? { timedWorldInfoUpdate: worldInfoBuilt.timedWorldInfoUpdate } : {}),
    ...(macroVariableMutations ? { macroVariableMutations } : {}),
  }, {
    sessionId: chat.id,
    generationType,
    report: worldInfoBuilt.report,
    allEntries: worldInfoBuilt.allEntries,
    characterEntries: character.lorebookEntries,
    sections: buildPromptAuditSectionsFromNodes(assembled.keptNodes),
    droppedSectionIds: [],
  });
}

export function createMarkerSlotResolver(
  compatibilityRuntime: ICompatibilityRuntimeService | null,
): PromptMarkerSlotResolver {
  return (block: Pick<CustomPromptBlock, "marker" | "markerSlot" | "identifier" | "id">): PromptMarkerSlot | undefined => {
    if (block.markerSlot) return block.markerSlot;
    return compatibilityRuntime?.getCodec("sillytavern.prompt-preset")?.resolvePromptMarkerSlot?.(block);
  };
}
