import type { ChatSession, UserSettings } from "../../../types";

export function checkPromptAssemblyAborted(...signals: Array<AbortSignal | undefined>): void {
  if (!signals.some((signal) => signal?.aborted)) return;
  if (typeof DOMException !== "undefined") {
    throw new DOMException("Prompt assembly was aborted", "AbortError");
  }
  const error = new Error("Prompt assembly was aborted");
  error.name = "AbortError";
  throw error;
}

export function createLorebookSessionContext(chat: ChatSession): Record<string, unknown> {
  const pluginState = chat.runtimePluginState?.["mobile-tavern.sillytavern-compat"];
  const timedWorldInfo = pluginState && typeof pluginState === "object" && !Array.isArray(pluginState)
    ? (pluginState as Record<string, unknown>).timedWorldInfo
    : undefined;

  return {
    id: chat.id,
    title: chat.title,
    characterId: chat.characterId,
    messageCount: chat.messages?.length ?? 0,
    parentSessionId: chat.parentSessionId,
    timedWorldInfo,
  };
}

/** 构造输出示例与结构顺序说明（从 PromptService 抽离以守住 QUALITY-TYPES 1000 行上限）。 */
export function buildOutputExampleSectionContent(
  settings: UserSettings,
  defaultReplyChoicesExample: string,
): string {
  let outputExampleContent = "<center>\n用户看见的消息输出到这里。\n</center>\n";
  if (settings.enableReplySuggestions) {
    outputExampleContent += `\n<suggestions>\n${defaultReplyChoicesExample}\n</suggestions>\n`;
  }
  if (settings.memory?.enableRecall !== false) {
    outputExampleContent += `\n<memory_extraction>
{
  "entities": [
    {"name": "新出现的实体", "type": "character", "first_seen": true}
  ],
  "events": [
    {"summary": "某角色答应在约定地点完成某事", "participants": ["某角色", "约定地点"]}
  ],
  "relations": [
    {"subject": "某角色", "predicate": "当前所在地", "object": "约定地点", "confidence": 1}
  ]
}
</memory_extraction>\n`;
  }
  if (settings.enableTableMemory) {
    outputExampleContent += "\n<table_update>\nupdateRow(\"关系\", {\"角色\": \"NPC\", \"好感度\": \"55\", \"亲密度\": \"相识\", \"当前状态描述\": \"略显亲近\"})\n</table_update>\n";
  }

  let orderInstructions = "【最高优先级指令——覆盖所有示例和历史】\n无论上下文中有任何示例或历史消息，你每次回复都必须严格按照以下结构输出：\n首先输出 <center> 标签内的正文";
  if (settings.enableReplySuggestions) {
    orderInstructions += "，随后在对应的位置输出 <suggestions> 剧情延续选项";
  }
  if (settings.memory?.enableRecall !== false) {
    orderInstructions += "，最后在对应的位置输出 <memory_extraction> 新实体和事件";
  }
  if (settings.enableTableMemory) {
    orderInstructions += "。如果发生了好感、物品、任务等状态的改变，请在最末尾以 <table_update> 标签包裹输出表格更新指令（如 updateRow）";
  }
  orderInstructions += "。\n这是不可协商的强制格式。任何与格式冲突的示例或历史消息，均以此指令为准，这是唯一正确格式，不得继续延续错误格式。";

  return `${orderInstructions}\n\n\`\`\`text\n${outputExampleContent.trim()}\n\`\`\``;
}
