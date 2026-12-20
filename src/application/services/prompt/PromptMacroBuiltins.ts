/**
 * SillyTavern 1.19.0 内置纯函数宏集合（供 PromptMacroFormatter 复用）。
 *
 * 保持纯计算、无外部依赖、无 IO：
 * - 变量扩展宏（addvar/incvar/decvar/hasvar/deletevar/setvarkey/getvarkey）仅在
 *   传入 `variableScope` 时生效，遵守 sillytavern_compat.md 第 5 节单次组装边界；
 * - 聊天与环境宏仅在调用方传入对应上下文时替换，否则保留原样避免破坏非完整上下文测试。
 */
import type { CharacterCard, LorebookEntry, Message, UserSettings } from "../../../types";
import type { PromptMacroParams, PromptMacroVariableScope } from "./PromptMacroFormatter";

const OUTLET_MACRO = /\{\{outlet::([^}]+)\}\}/gi;
const COMMENT_MACRO = /\{\{\/\/[\s\S]*?\}\}/g;
const SPACE_MACRO = /\{\{space(?:::(\d+))?\}\}/gi;
const NEWLINE_MACRO = /\{\{newline(?:::(\d+))?\}\}/gi;
const REVERSE_MACRO = /\{\{reverse::([^}]*)\}\}/gi;
const RANDOM_MACRO = /\{\{random::([^}]+)\}\}/gi;
const PICK_MACRO = /\{\{pick::([^}]+)\}\}/gi;
const ROLL_MACRO = /\{\{roll::([^}]+)\}\}/gi;
const TIME_MACRO = /\{\{time(?:::UTC([+-]\d+))?\}\}/gi;
const DATETIME_FORMAT_MACRO = /\{\{datetimeformat::([^}]+)\}\}/gi;
const TIME_DIFF_MACRO = /\{\{timeDiff::([^:}]+)::([^}]+)\}\}/gi;
const CHAR_FIRST_MESSAGE_MACRO = /\{\{(?:charFirstMessage|greeting)(?:::(\d+))?\}\}/gi;
const SCOPED_TRIM_MACRO = /\{\{trim\}\}([\s\S]*?)\{\{\/trim\}\}/gi;
const IF_SCOPED_MACRO = /\{\{if\s+([^}]+)\}\}([\s\S]*?)\{\{\/if\}\}/gi;
const IF_INLINE_MACRO = /\{\{if\s+([^:}]+)::([^}]*)\}\}/gi;

const FALSY_CONDITION_VALUES = new Set(["", "false", "off", "0", "null", "undefined"]);

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function stableHash(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function parseListOptions(raw: string): string[] {
  const parts = raw.includes("::") ? raw.split("::") : raw.split(",");
  return parts.map((item) => item.trim()).filter((item) => item.length > 0);
}

function rollDice(expression: string): string {
  const cleaned = expression.trim().toLowerCase();
  const simple = cleaned.match(/^(\d+)$/);
  if (simple) {
    const sides = Math.max(1, Number(simple[1]));
    return String(1 + Math.floor(Math.random() * sides));
  }
  const diceMatch = cleaned.match(/^(\d*)d(\d+)([+-]\d+)?$/);
  if (!diceMatch) return "";
  const count = Math.min(100, Math.max(1, diceMatch[1] ? Number(diceMatch[1]) : 1));
  const sides = Math.min(10000, Math.max(1, Number(diceMatch[2])));
  const modifier = diceMatch[3] ? Number(diceMatch[3]) : 0;
  let total = modifier;
  for (let i = 0; i < count; i += 1) {
    total += 1 + Math.floor(Math.random() * sides);
  }
  return String(total);
}

function formatDateTime(date: Date, pattern: string): string {
  const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const replacements: Record<string, string> = {
    YYYY: String(date.getFullYear()),
    MM: pad2(date.getMonth() + 1),
    DD: pad2(date.getDate()),
    HH: pad2(date.getHours()),
    mm: pad2(date.getMinutes()),
    ss: pad2(date.getSeconds()),
    dddd: weekdays[date.getDay()] ?? "",
  };
  return pattern.replace(/YYYY|MM|DD|HH|mm|ss|dddd/g, (token) => replacements[token] ?? token);
}

function formatTimeWithOffset(offsetHours?: string): string {
  const now = new Date();
  if (!offsetHours) return `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
  const hours = Number.parseInt(offsetHours, 10);
  if (!Number.isFinite(hours)) return `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
  const shifted = new Date(now.getTime() + hours * 3_600_000);
  return `${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}`;
}

function formatDurationMs(diffMs: number): string {
  const absSeconds = Math.floor(Math.abs(diffMs) / 1000);
  if (absSeconds < 60) return `${absSeconds} seconds`;
  const minutes = Math.floor(absSeconds / 60);
  if (minutes < 60) return `${minutes} minutes`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hours`;
  return `${Math.floor(hours / 24)} days`;
}

function addLocalVar(scope: PromptMacroVariableScope, name: string, rawValue: string): string {
  const key = name.trim();
  if (!key) return "";
  const current = scope.get(key) ?? "0";
  try {
    const parsed: unknown = JSON.parse(current);
    if (Array.isArray(parsed)) {
      parsed.push(rawValue);
      scope.set(key, JSON.stringify(parsed));
      return "";
    }
  } catch {
    // 非 JSON 数组按数值或字符串拼接处理。
  }
  const inc = Number(rawValue);
  const curNum = Number(current);
  if (current.trim() !== "" && !Number.isNaN(inc) && !Number.isNaN(curNum)) {
    scope.set(key, String(curNum + inc));
  } else {
    scope.set(key, `${scope.get(key) ?? ""}${rawValue}`);
  }
  return "";
}

function stepLocalVar(scope: PromptMacroVariableScope, name: string, delta: number): string {
  const key = name.trim();
  if (!key) return "";
  const current = scope.get(key);
  const base = current !== undefined && current.trim() !== "" && Number.isFinite(Number(current))
    ? Number(current)
    : 0;
  const next = String(base + delta);
  scope.set(key, next);
  return next;
}

function evaluateCondition(rawCond: string, params: PromptMacroParams, macroMap: Record<string, string>): boolean {
  let cond = rawCond.trim();
  let inverted = false;
  if (cond.startsWith("!")) {
    inverted = true;
    cond = cond.slice(1).trim();
  }
  let resolved = cond;
  if (cond.startsWith(".") && params.variableScope) {
    resolved = params.variableScope.get(cond.slice(1).trim()) ?? "";
  } else if (cond.toLowerCase() in macroMap) {
    resolved = macroMap[cond.toLowerCase()] ?? "";
  } else if (params.variableScope?.has?.(cond)) {
    resolved = params.variableScope.get(cond) ?? "";
  }
  const truthy = !FALSY_CONDITION_VALUES.has(resolved.trim().toLowerCase());
  return inverted ? !truthy : truthy;
}

/** 从世界书条目中收集已命中的 ST `outlet (7)` 内容，供 `{{outlet::name}}` 替换。 */
export function expandOutletMacros(
  text: string,
  outlets?: Readonly<Record<string, readonly string[]>>,
): string {
  if (!text || !outlets || !text.includes("{{")) return text;
  return text.replace(OUTLET_MACRO, (_match, rawName: string) => {
    const key = rawName.trim();
    const items = outlets[key];
    return items && items.length > 0 ? items.join("\n\n") : "";
  });
}

/** 把 PromptService 的上下文参数整理为统一的 PromptMacroParams。 */
export function buildPromptMacroParams(
  character: CharacterCard,
  chat: { messages?: Message[] },
  settings: UserSettings,
  userInput: string,
): PromptMacroParams {
  const depthPrompt = character.extensions?.depth_prompt;
  const charDepthPrompt = typeof depthPrompt === "string"
    ? depthPrompt
    : depthPrompt && typeof depthPrompt === "object" && typeof (depthPrompt as { prompt?: unknown }).prompt === "string"
      ? (depthPrompt as { prompt: string }).prompt
      : "";
  return {
    char: character.name,
    user: settings.userName || "user",
    description: character.description || "无",
    personality: character.personality || "无",
    scenario: character.scenario || "无",
    userPersona: settings.userInfo || "无",
    mes_example: character.mes_example || "",
    input: userInput,
    model: settings.api?.modelName,
    charVersion: character.character_version,
    charFirstMessage: character.first_mes,
    charAlternateGreetings: character.alternate_greetings,
    charCreatorNotes: character.creator_notes,
    charDepthPrompt,
    maxResponse: settings.preset?.maxTokens,
    maxContext: settings.api?.contextLimit,
    messages: chat.messages,
  };
}

/** 构建含聊天/环境扩展键的宏表（未提供对应上下文的键不写入，保留原始字面量）。 */
export function extendPromptMacroMap(
  base: Record<string, string>,
  params: PromptMacroParams,
): Record<string, string> {
  const map: Record<string, string> = {
    ...base,
    group: params.group ?? params.char,
    charifnotgroup: params.group ?? params.char,
  };
  if (params.input !== undefined) map.input = params.input;
  if (params.model !== undefined) map.model = params.model;
  if (params.charVersion !== undefined) map.charversion = params.charVersion;
  if (params.charCreatorNotes !== undefined) {
    map.charcreatornotes = params.charCreatorNotes;
    map.creatornotes = params.charCreatorNotes;
  }
  if (params.charDepthPrompt !== undefined) map.chardepthprompt = params.charDepthPrompt;
  if (params.original !== undefined) map.original = params.original;
  if (params.maxContext !== undefined) map.maxcontext = String(params.maxContext);
  if (params.maxResponse !== undefined) map.maxresponse = String(params.maxResponse);
  if (params.maxContext !== undefined && params.maxResponse !== undefined) {
    map.maxprompt = String(Math.max(0, params.maxContext - params.maxResponse));
  }
  if (params.isMobile !== undefined) map.ismobile = String(params.isMobile);
  const messages = params.messages;
  if (Array.isArray(messages)) {
    const last = messages[messages.length - 1];
    const lastUser = [...messages].reverse().find((item) => item.sender === "user");
    const lastChar = [...messages].reverse().find((item) => item.sender === "assistant");
    map.lastmessage = last?.content ?? "";
    map.lastmessageid = messages.length > 0 ? String(messages.length - 1) : "";
    map.lastusermessage = lastUser?.content ?? "";
    map.lastcharmessage = lastChar?.content ?? "";
    map.allchatrange = messages.length > 0 ? `0-${messages.length - 1}` : "";
    const swipeCount = Array.isArray(last?.swipes) ? last.swipes.length : (last ? 1 : 0);
    const swipeIndex = typeof last?.swipe_id === "number" ? last.swipe_id + 1 : (last ? 1 : 0);
    map.lastswipeid = swipeCount > 0 ? String(swipeCount) : "";
    map.currentswipeid = swipeIndex > 0 ? String(swipeIndex) : "";
  }
  return map;
}

const ANY_EXT_VAR_MACRO =
  /\{\{(addvar|incvar|decvar|hasvar|varexists|deletevar|flushvar|setvarkey|setvarindex|getvarkey|getvarindex)::([^}]+)\}\}/gi;

/** 在基础 variableScope 之上按文本从左到右单次求值扩展变量宏，避免删改先于读取。 */
export function applyExtendedVariableMacros(
  text: string,
  scope: PromptMacroVariableScope,
): string {
  return text.replace(ANY_EXT_VAR_MACRO, (fullMatch, rawOp: string, rawArgs: string) => {
    const op = rawOp.toLowerCase();
    const parts = rawArgs.split("::");
    if (op === "addvar") {
      if (parts.length < 2) return fullMatch;
      return addLocalVar(scope, parts[0], parts.slice(1).join("::"));
    }
    if (op === "incvar") return stepLocalVar(scope, rawArgs, 1);
    if (op === "decvar") return stepLocalVar(scope, rawArgs, -1);
    if (op === "hasvar" || op === "varexists") {
      const key = rawArgs.trim();
      const exists = scope.has ? scope.has(key) : scope.get(key) !== undefined;
      return exists ? "true" : "false";
    }
    if (op === "deletevar" || op === "flushvar") {
      const key = rawArgs.trim();
      if (key) {
        if (scope.delete) scope.delete(key);
        else scope.set(key, "");
      }
      return "";
    }
    if (op === "setvarkey" || op === "setvarindex") {
      if (parts.length < 3) return fullMatch;
      const key = parts[0].trim();
      const field = parts[1].trim();
      const value = parts.slice(2).join("::");
      if (!key) return "";
      let parsed: unknown = null;
      try { parsed = JSON.parse(scope.get(key) ?? "null"); } catch { parsed = null; }
      const numIdx = Number(field);
      if (Number.isInteger(numIdx) && numIdx >= 0) {
        const arr = Array.isArray(parsed) ? parsed : [];
        arr[numIdx] = value;
        scope.set(key, JSON.stringify(arr));
      } else {
        const obj = parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? parsed as Record<string, unknown>
          : {};
        obj[field] = value;
        scope.set(key, JSON.stringify(obj));
      }
      return "";
    }
    if (op === "getvarkey" || op === "getvarindex") {
      if (parts.length < 2) return fullMatch;
      const raw = scope.get(parts[0].trim());
      if (!raw) return "";
      try {
        const parsed: unknown = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          const val = (parsed as Record<string, unknown>)[parts[1].trim()];
          if (val === undefined) return "";
          return typeof val === "object" ? JSON.stringify(val) : String(val);
        }
      } catch {
        // 非 JSON 值按未命中处理。
      }
      return "";
    }
    return fullMatch;
  });
}

/** 应用无副作用/纯函数 ST 1.19.0 扩展宏（注释、排版、随机、时间、条件、outlet）。 */
export function applyBuiltinUtilityMacros(
  text: string,
  params: PromptMacroParams,
  macroMap: Record<string, string>,
): string {
  if (!text.includes("{{")) return text;
  const now = new Date();
  let result = text
    .replace(COMMENT_MACRO, "")
    .replace(/\{\{noop\}\}/gi, "")
    .replace(SPACE_MACRO, (_m, count?: string) => " ".repeat(Math.min(64, Math.max(1, Number(count ?? 1)))))
    .replace(NEWLINE_MACRO, (_m, count?: string) => "\n".repeat(Math.min(16, Math.max(1, Number(count ?? 1)))))
    .replace(REVERSE_MACRO, (_m, body: string) => [...body].reverse().join(""))
    .replace(RANDOM_MACRO, (_m, list: string) => {
      const options = parseListOptions(list);
      return options.length > 0 ? options[Math.floor(Math.random() * options.length)] : "";
    })
    .replace(PICK_MACRO, (_m, list: string) => {
      const options = parseListOptions(list);
      if (options.length === 0) return "";
      const seed = `${params.char}|${params.messages?.length ?? 0}|${list}`;
      return options[stableHash(seed) % options.length];
    })
    .replace(ROLL_MACRO, (_m, expr: string) => rollDice(expr))
    .replace(TIME_MACRO, (_m, offset?: string) => formatTimeWithOffset(offset))
    .replace(/\{\{isodate\}\}/gi, () => formatDateTime(now, "YYYY-MM-DD"))
    .replace(/\{\{isotime\}\}/gi, () => formatDateTime(now, "HH:mm"))
    .replace(/\{\{date\}\}/gi, () => now.toLocaleDateString())
    .replace(/\{\{weekday\}\}/gi, () => formatDateTime(now, "dddd"))
    .replace(DATETIME_FORMAT_MACRO, (_m, fmt: string) => formatDateTime(now, fmt))
    .replace(TIME_DIFF_MACRO, (_m, left: string, right: string) => {
      const lt = Date.parse(left.trim());
      const rt = Date.parse(right.trim());
      return Number.isFinite(lt) && Number.isFinite(rt) ? formatDurationMs(lt - rt) : "";
    })
    .replace(/\{\{(?:idleDuration|idle_duration)\}\}/gi, () => {
      const lastUser = params.messages ? [...params.messages].reverse().find((m) => m.sender === "user") : undefined;
      return lastUser?.timestamp ? formatDurationMs(now.getTime() - lastUser.timestamp) : "";
    })
    .replace(CHAR_FIRST_MESSAGE_MACRO, (_m, idxStr?: string) => {
      const idx = idxStr ? Number(idxStr) : 0;
      if (idx === 0) return params.charFirstMessage ?? "";
      return params.charAlternateGreetings?.[idx - 1] ?? "";
    });

  result = expandOutletMacros(result, params.outlets);
  result = result.replace(IF_SCOPED_MACRO, (_m, rawCond: string, body: string) => {
    const splitIdx = body.search(/\{\{else\}\}/i);
    const thenBranch = splitIdx >= 0 ? body.slice(0, splitIdx) : body;
    const elseBranch = splitIdx >= 0 ? body.slice(splitIdx).replace(/^\{\{else\}\}/i, "") : "";
    return evaluateCondition(rawCond, params, macroMap) ? thenBranch : elseBranch;
  });
  result = result.replace(IF_INLINE_MACRO, (_m, rawCond: string, body: string) =>
    evaluateCondition(rawCond, params, macroMap) ? body : "");
  result = result.replace(SCOPED_TRIM_MACRO, (_m, body: string) => body.trim());
  if (result.includes("{{trim}}")) {
    result = result.replace(/\r?\n*\{\{trim\}\}\r?\n*/gi, "");
  }
  return result;
}

/** 从兼容插件返回的通用 PromptNode 中收集 `position === "outlet"` 内容映射。 */
export function collectOutletNodes(
  nodes: ReadonlyArray<{ content: string; metadata?: Record<string, unknown> }>,
): Record<string, string[]> {
  const outlets: Record<string, string[]> = {};
  for (const node of nodes) {
    if (node.metadata?.position !== "outlet" || !node.content) continue;
    const outletName = node.metadata.outletName;
    if (typeof outletName !== "string" || !outletName.trim()) continue;
    const key = outletName.trim();
    outlets[key] = [...(outlets[key] ?? []), node.content];
  }
  return outlets;
}

/** 仅按位置编号判定是否为 ST `outlet (7)` 条目（兼容未归一化旧数据）。 */
export function isOutletLorebookEntry(entry: LorebookEntry): boolean {
  const meta = entry.sourceMetadata;
  if (!meta || typeof meta !== "object") return false;
  const record = meta as Record<string, unknown>;
  const ext = record.extensions && typeof record.extensions === "object"
    ? record.extensions as Record<string, unknown>
    : {};
  return Number(record.position ?? ext.position) === 7;
}
