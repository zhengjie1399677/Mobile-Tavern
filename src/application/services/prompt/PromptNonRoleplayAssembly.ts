import { DEFAULT_REPLY_SUGGESTIONS_PROMPT } from "../../../defaults/suggestionsPrompt";
import { DEFAULT_REASONING_GUIDANCE_PROMPT } from "../../../defaults/promptTemplates";
import type { CharacterCard, ChatSession, LorebookEntry, UserSettings } from "../../../types";
import type { ICompatibilityRuntimeService } from "../../compatibility/contracts";
import type { PromptAssemblyResult } from "./PromptAssemblyResult";
import { withTurnAudit } from "./PromptAuditAssembly";
import { formatPromptChatHistory, selectPromptHistoryMessages } from "./PromptHistoryFormatter";
import type { PresetInChatNode } from "./PresetPromptCompatibility";
import type { PromptMacroParams } from "./PromptMacroFormatter";
import { applyInChatPromptNodes, buildPromptRequestMessages, shapePromptRequest } from "./PromptRequestShaper";
import { resolveTurnWorldInfo } from "./promptWorldInfo";

export interface BuildNonRoleplayPromptParams {
  character: CharacterCard;
  chat: ChatSession;
  userInput: string;
  settings: UserSettings;
  globalLorebook: LorebookEntry[];
  macroParams: PromptMacroParams;
  presetInjectionNodes: readonly PresetInChatNode[];
  generationType: string;
  operationSignal?: AbortSignal;
  compatibilityRuntime: ICompatibilityRuntimeService | null;
  variables: Record<string, unknown>;
  replaceMacros: (text: string, params: PromptMacroParams) => string;
  cleanNameForApi: (name: string | undefined, fallback: string) => string | undefined;
}

/** 组装 `roleplayMode === false` 分支的提示词结果（从 PromptService 抽离以控制文件体积）。 */
export function buildNonRoleplayPromptAssembly(
  params: BuildNonRoleplayPromptParams,
): PromptAssemblyResult {
  const {
    character,
    chat,
    userInput,
    settings,
    globalLorebook,
    macroParams,
    presetInjectionNodes,
    generationType,
    operationSignal,
    compatibilityRuntime,
    variables,
    replaceMacros,
    cleanNameForApi,
  } = params;

  const totalRawMessages = chat.messages ? [...chat.messages] : [];
  const activeMessagesToSend = selectPromptHistoryMessages(
    totalRawMessages,
    settings.memory.recentTurns,
  );
  const chatHistory = formatPromptChatHistory({
    activeMessages: activeMessagesToSend,
    allMessages: totalRawMessages,
    character,
    settings,
    macroParams,
    operationSignal,
    compatibilityRuntime,
    replaceMacros,
    cleanNameForApi,
  });

  let cleanSystem = "";
  if (character.system_prompt) {
    cleanSystem += `${replaceMacros(character.system_prompt, macroParams)}\n\n`;
  }
  const diagsVal = replaceMacros(character.mes_example || "", macroParams);
  if (diagsVal) {
    cleanSystem += `=== Dialogue Examples ===\n${diagsVal}\n\n`;
  }
  if (settings.userInfo) {
    cleanSystem += `=== User Persona ===\n${replaceMacros(settings.userInfo, macroParams)}\n\n`;
  }

  const { entries: activeEntries, allEntries, report: lorebookAudit, timedWorldInfoUpdate } = resolveTurnWorldInfo({
    character,
    chat,
    userInput,
    settings,
    globalLorebook,
    resolver: compatibilityRuntime?.getWorldInfoResolver() ?? null,
    variables,
    substituteMacros: (text) => replaceMacros(text, macroParams),
    generationType,
  });
  const hasCompatibilityWorldInfo = Boolean(compatibilityRuntime?.getWorldInfoResolver());
  const hasVariableListEntry = activeEntries.some((entry) =>
    entry.content && /\{\{format_message_variable::/i.test(entry.content),
  );
  const compatibilityNodes = compatibilityRuntime?.buildPromptSections({
    character,
    chat,
    settings,
    hasVariableListEntry,
    userInput,
    triggeredLorebookEntries: activeEntries,
    variableScope: macroParams.variableScope,
  }) ?? [];
  const compatibilityWorldInfo = hasCompatibilityWorldInfo
    ? compatibilityNodes
      .filter((node) => node.id.startsWith("sillytavern_world_info_"))
      .map((node) => node.content)
      .join("\n\n")
    : "";

  if (activeEntries.length > 0) {
    const lore = compatibilityWorldInfo || activeEntries.map((entry) => entry.content).join("\n\n");
    cleanSystem += `=== Reference Lore ===\n${lore}\n\n`;
  }

  const modelName = (settings.api?.modelName || "").toLowerCase();
  const isDeepSeek = modelName.includes("deepseek") || modelName.includes("r1") || modelName.includes("reasoner");
  const enableGuidance = settings.promptConfig?.enableReasoningGuidance !== undefined
    ? settings.promptConfig.enableReasoningGuidance
    : isDeepSeek;
  const reasoningGuidance = enableGuidance
    ? `\n\n${settings.promptConfig?.reasoningGuidancePrompt || DEFAULT_REASONING_GUIDANCE_PROMPT}\n`
    : "";

  let finalSystem = cleanSystem.trim();
  if (settings.enableReplySuggestions) {
    finalSystem += `\n\n${settings.replySuggestionsPrompt || DEFAULT_REPLY_SUGGESTIONS_PROMPT}`;
  }

  const systemInstruction = (finalSystem + reasoningGuidance).trim();
  const promptMessages = applyInChatPromptNodes(
    buildPromptRequestMessages(
      systemInstruction,
      chatHistory,
      settings.api.sendNames,
      settings.promptConfig?.namesBehavior,
    ),
    [...compatibilityNodes, ...presetInjectionNodes],
  );
  const shaped = shapePromptRequest(
    promptMessages,
    settings.promptConfig.requestShaping,
  );
  return withTurnAudit({
    version: 1,
    systemInstruction,
    dynamicInstruction: "",
    history: chatHistory,
    userInput,
    messages: shaped.messages,
    diagnostics: [],
    traces: [],
    stopSequences: shaped.stopSequences,
    requestShaping: shaped.report,
    ...(timedWorldInfoUpdate ? { timedWorldInfoUpdate } : {}),
  }, {
    sessionId: chat.id,
    generationType,
    report: lorebookAudit,
    allEntries,
    characterEntries: character.lorebookEntries,
    sections: [],
  });
}
