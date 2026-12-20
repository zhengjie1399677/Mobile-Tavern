import type { CharacterCard, Message, UserSettings } from "../../../types";
import type { ICompatibilityRuntimeService } from "../../compatibility/contracts";
import type { PromptMacroParams } from "./PromptMacroFormatter";

export interface FormattedPromptHistoryMessage {
  role: "user" | "model" | "assistant";
  name?: string;
  content: string;
}

export function hasConfiguredRegexScripts(character: CharacterCard, settings: UserSettings): boolean {
  const characterScripts = character.extensions?.regex_scripts;
  return (Array.isArray(characterScripts) && characterScripts.length > 0)
    || (characterScripts !== null && typeof characterScripts === "object")
    || (settings.globalRegexScripts?.length ?? 0) > 0
    || (settings.presetRegexScripts?.length ?? 0) > 0;
}

export function selectPromptHistoryMessages(
  messages: readonly Message[],
  recentTurns: number,
): Message[] {
  if (messages.length === 0) return [];
  const firstMsg = messages[0];
  const isFirstMsgGreeting = Boolean(firstMsg && firstMsg.sender === "assistant");
  if (messages.length > recentTurns) {
    if (isFirstMsgGreeting) {
      return [
        firstMsg,
        ...messages.slice(-(recentTurns - 1)),
      ];
    }
    return messages.slice(-recentTurns);
  }
  return [...messages];
}

export interface FormatPromptChatHistoryParams {
  activeMessages: readonly Message[];
  allMessages: readonly Message[];
  character: CharacterCard;
  settings: UserSettings;
  macroParams: PromptMacroParams;
  operationSignal?: AbortSignal;
  compatibilityRuntime: ICompatibilityRuntimeService | null;
  replaceMacros: (text: string, params: PromptMacroParams) => string;
  cleanNameForApi: (name: string | undefined, fallback: string) => string | undefined;
  wrapAssistantCenter?: boolean;
  includeFirstGreetingTags?: boolean;
  defaultReplyChoicesExample?: string;
}

/** 统一格式化并合并相邻同角色的历史消息，消除角色扮演与非角色扮演分支的重复实现。 */
export function formatPromptChatHistory(
  params: FormatPromptChatHistoryParams,
): FormattedPromptHistoryMessage[] {
  const {
    activeMessages,
    allMessages,
    character,
    settings,
    macroParams,
    operationSignal,
    compatibilityRuntime,
    replaceMacros,
    cleanNameForApi,
    wrapAssistantCenter = false,
    includeFirstGreetingTags = false,
    defaultReplyChoicesExample = "",
  } = params;
  const shouldApplyRegex = hasConfiguredRegexScripts(character, settings);

  const rawHistory: FormattedPromptHistoryMessage[] = activeMessages.map((msg, idx) => {
    let role: "user" | "model" | "assistant" = "user";
    let content = msg.content;
    // 发送给 AI 时应用 promptOnly 正则清理（如隐藏 <StatusPlaceHolderImpl/> 和 <UpdateVariable> 块）
    if (shouldApplyRegex) {
      const isAi = msg.sender === "assistant";
      content = compatibilityRuntime?.transformText({
        text: content,
        character,
        isAiMessage: isAi,
        depth: allMessages.length - 1 - allMessages.indexOf(msg),
        charName: character.name,
        userName: settings.userName,
        mode: "prompt",
        signal: operationSignal,
        globalRegexScripts: settings.globalRegexScripts,
        presetRegexScripts: settings.presetRegexScripts,
      }) ?? content;
    }
    const name = msg.sender === "assistant"
      ? cleanNameForApi(character.name, "char")
      : (msg.sender === "user" ? cleanNameForApi(settings.userName, "user") : undefined);

    if (msg.sender === "assistant") {
      role = settings.api.type === "openai-compat" ? "assistant" : "model";
      if (settings.promptConfig?.instructTemplate !== "default") {
        const prefix = replaceMacros(settings.promptConfig?.assistantPrefix || "", macroParams);
        const suffix = replaceMacros(settings.promptConfig?.assistantSuffix || "", macroParams);
        content = `${prefix}${content}${suffix}`;
      }
      if (wrapAssistantCenter && content && !content.includes("<center>")) {
        content = `<center>\n${content.trim()}\n</center>`;
      }
      // 如果是第一条 assistant 历史开场消息，动态补充缺失的结构标签以对齐输出规范。
      if (includeFirstGreetingTags && idx === 0) {
        if (settings.enableReplySuggestions && !content.includes("<suggestions>")) {
          content += `\n\n<suggestions>\n${defaultReplyChoicesExample}\n</suggestions>`;
        }
        if (settings.memory?.enableRecall !== false && !content.includes("<memory_extraction>")) {
          content += `\n\n<memory_extraction>\n{\n  "entities": [],\n  "events": [],\n  "relations": []\n}\n</memory_extraction>`;
        }
      }
    } else if (msg.sender === "system") {
      role = "user";
      content = msg.content;
    } else {
      role = "user";
      const msgContent = content;
      if (settings.promptConfig?.instructTemplate !== "default") {
        const prefix = replaceMacros(settings.promptConfig?.userPrefix || "", macroParams);
        const suffix = replaceMacros(settings.promptConfig?.userSuffix || "", macroParams);
        content = `${prefix}${msgContent}${suffix}`;
      } else {
        content = msgContent;
      }
    }

    return { role, name, content };
  });

  const chatHistory: FormattedPromptHistoryMessage[] = [];
  for (const item of rawHistory) {
    if (chatHistory.length > 0 && chatHistory[chatHistory.length - 1].role === item.role) {
      chatHistory[chatHistory.length - 1].content += "\n\n" + item.content;
    } else {
      chatHistory.push({
        role: item.role,
        name: item.name,
        content: item.content,
      });
    }
  }
  return chatHistory;
}
