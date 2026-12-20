import type {
  CompatibilityWorldInfoResolverRequest,
  WorldInfoGlobalScanData,
} from "../../application/compatibility/contracts";
import type { LorebookEntry, Message } from "../../types";
import {
  evaluateVariableCondition,
  type VariableConditionContext,
} from "../../domain/conditions";
import { normalizeSelectiveLogic } from "../../utils/cardParser";
import { resolveWorldInfoBudgetChars } from "../../domain/lorebookBudget";
import { recordLorebookBudgetDrop, recordLorebookHit } from "../../domain/lorebookAudit";
import { isPotentiallyCatastrophicRegex } from "./regexEngine";

/** 上下文窗口未知时的默认预算；调用方按真实上下文传入 `budgetChars` 时会覆盖它。 */
const DEFAULT_PROMPT_BUDGET_CHARS = resolveWorldInfoBudgetChars();
const DEFAULT_SCAN_CHARS = 8000;
/** 与 SillyTavern `world_info_depth` 默认值一致：未声明 scan_depth 时只扫最近 2 条消息。 */
const DEFAULT_SCAN_DEPTH = 2;

type SelectiveLogic = "AND_ANY" | "AND_ALL" | "NOT_ANY" | "NOT_ALL" | "NONE";

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function sourceValue(entry: LorebookEntry, key: string): unknown {
  const source = asRecord(entry.sourceMetadata);
  if (source[key] !== undefined) return source[key];
  return asRecord(source.extensions)[key];
}

function sourceBoolean(entry: LorebookEntry, ...keys: string[]): boolean | undefined {
  for (const key of keys) {
    const value = sourceValue(entry, key);
    if (typeof value === "boolean") return value;
  }
  return undefined;
}

function sourceNumber(entry: LorebookEntry, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const value = sourceValue(entry, key);
    const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
    if (Number.isFinite(number)) return number;
  }
  return undefined;
}

function sourceString(entry: LorebookEntry, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = sourceValue(entry, key);
    if (typeof value === "string") return value;
  }
  return undefined;
}

/**
 * 解析 ST `delay_until_recursion`：
 * 勾选框默认值为布尔 `true`，语义等价于等级 `1`（见 ST world-info.js:3783, 4756）。
 */
function resolveDelayUntilRecursion(entry: LorebookEntry): number {
  const raw = sourceValue(entry, "delay_until_recursion")
    ?? sourceValue(entry, "delayUntilRecursion")
    ?? entry.delayUntilRecursion;
  if (raw === true) return 1;
  if (raw === false || raw === null || raw === undefined) return 0;
  const parsed = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

/**
 * 次要关键词策略。来源里的 ST 枚举优先（历史数据归一字段可能来自旧编码），
 * 其次是归一字段本身；两者都没有时按 ST 默认的 AND ANY 处理。
 */
function selectiveLogic(entry: LorebookEntry, secondaryKeyCount: number): SelectiveLogic {
  const fromSource = normalizeSelectiveLogic(sourceValue(entry, "selectiveLogic"));
  if (fromSource) return fromSource;
  if (entry.selectiveLogic === "NONE") return "NONE";
  const fromEntry = normalizeSelectiveLogic(entry.selectiveLogic);
  if (fromEntry) return fromEntry;
  return secondaryKeyCount > 0 ? "AND_ANY" : "NONE";
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesKey(key: string, entry: LorebookEntry, scanText: string): boolean {
  const trimmed = key.trim();
  if (!trimmed) return false;
  const caseSensitive = sourceBoolean(entry, "case_sensitive", "caseSensitive") ?? entry.caseSensitive ?? false;
  const useRegex = sourceBoolean(entry, "use_regex", "useRegex") ?? entry.useRegex ?? false;
  // 对齐 ST world-info.js:339-342：即使未显式开启 useRegex，`/pattern/flags` 字面量也按正则识别。
  const slashMatch = trimmed.match(/^\/(.+)\/([dgimsuvy]*)$/i);
  if (useRegex || slashMatch) {
    try {
      const pattern = slashMatch?.[1] ?? trimmed;
      if (isPotentiallyCatastrophicRegex(pattern)) {
        return caseSensitive
          ? scanText.includes(trimmed)
          : scanText.toLocaleLowerCase().includes(trimmed.toLocaleLowerCase());
      }
      const sourceFlags = slashMatch?.[2] ?? "";
      // 若是显式 `/pattern/flags` 字面量则尊重其 flags（与 ST 一致）；仅无斜杠的 useRegex 按 caseSensitive 兜底。
      const flags = slashMatch
        ? sourceFlags
        : caseSensitive
          ? ""
          : "i";
      return new RegExp(pattern, flags).test(scanText);
    } catch {
      return caseSensitive
        ? scanText.includes(trimmed)
        : scanText.toLocaleLowerCase().includes(trimmed.toLocaleLowerCase());
    }
  }

  const haystack = caseSensitive ? scanText : scanText.toLocaleLowerCase();
  const needle = caseSensitive ? trimmed : trimmed.toLocaleLowerCase();
  const matchWholeWords = sourceBoolean(entry, "match_whole_words", "matchWholeWords") ?? false;
  if (matchWholeWords && needle.split(/\s+/).length === 1) {
    return new RegExp(`(?:^|\\W)(${escapeRegExp(needle)})(?:$|\\W)`).test(haystack);
  }
  return haystack.includes(needle);
}

function formatMessageForScan(
  message: Message,
  charName?: string,
  userName?: string,
): string {
  if (!charName && !userName) return message.content;
  const senderName = message.sender === "assistant"
    ? charName
    : message.sender === "user"
      ? userName
      : undefined;
  return senderName ? `${senderName}: ${message.content}` : message.content;
}

function appendGlobalScanData(
  entry: LorebookEntry,
  base: string,
  globalScanData?: WorldInfoGlobalScanData,
): string {
  if (!globalScanData) return base;
  const parts = [base];
  if (sourceBoolean(entry, "matchPersonaDescription", "match_persona_description") && globalScanData.personaDescription) {
    parts.push(globalScanData.personaDescription);
  }
  if (sourceBoolean(entry, "matchCharacterDescription", "match_character_description") && globalScanData.characterDescription) {
    parts.push(globalScanData.characterDescription);
  }
  if (sourceBoolean(entry, "matchCharacterPersonality", "match_character_personality") && globalScanData.characterPersonality) {
    parts.push(globalScanData.characterPersonality);
  }
  if (sourceBoolean(entry, "matchCharacterDepthPrompt", "match_character_depth_prompt") && globalScanData.characterDepthPrompt) {
    parts.push(globalScanData.characterDepthPrompt);
  }
  if (sourceBoolean(entry, "matchScenario", "match_scenario") && globalScanData.scenario) {
    parts.push(globalScanData.scenario);
  }
  if (sourceBoolean(entry, "matchCreatorNotes", "match_creator_notes") && globalScanData.creatorNotes) {
    parts.push(globalScanData.creatorNotes);
  }
  return parts.join("\n");
}

function scanTextFor(
  messages: readonly Message[],
  userInput: string,
  depth: number,
  charName?: string,
  userName?: string,
): string {
  const recentMessages = depth > 0 ? messages.slice(-depth) : [];
  const head = depth > 0 ? (userName ? `${userName}: ${userInput}` : userInput) : "";
  const lines = [head, ...recentMessages.map((message) => formatMessageForScan(message, charName, userName))]
    .filter(Boolean);
  const text = lines.join("\n");
  return text.length > DEFAULT_SCAN_CHARS ? text.slice(-DEFAULT_SCAN_CHARS) : text;
}

/**
 * 对齐 ST world-info.js:5080：只有 `prevent_recursion` 阻止条目内容向下触发其他条目；
 * `exclude_recursion` 仅禁止该条目被其他条目递归触发（incoming）。
 */
function contributesToRecursion(entry: LorebookEntry): boolean {
  if (entry.preventRecursion === true) return false;
  return sourceBoolean(entry, "prevent_recursion", "preventRecursion") !== true;
}

/** 读取条目开头声明的 ST 修饰符（`@@activate` / `@@dont_activate`）。 */
function readEntryDecorators(entry: LorebookEntry): { activate: boolean; dontActivate: boolean } {
  let activate = false;
  let dontActivate = false;
  for (const line of (entry.content ?? "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("@@")) break;
    const lowered = trimmed.toLowerCase();
    if (lowered === "@@activate") activate = true;
    else if (lowered === "@@dont_activate") dontActivate = true;
  }
  return { activate, dontActivate };
}

function passesTriggersFilter(entry: LorebookEntry, generationType?: string): boolean {
  if (!generationType) return true;
  const raw = sourceValue(entry, "triggers");
  if (!Array.isArray(raw) || raw.length === 0) return true;
  const triggers = raw.filter((item): item is string => typeof item === "string" && item.length > 0);
  return triggers.length === 0 || triggers.includes(generationType);
}

function passesCharacterFilter(
  entry: LorebookEntry,
  charName?: string,
  characterTags?: readonly string[],
): boolean {
  const rawFilter = sourceValue(entry, "characterFilter") ?? sourceValue(entry, "character_filter");
  if (!rawFilter || typeof rawFilter !== "object" || Array.isArray(rawFilter)) return true;
  const filter = rawFilter as Record<string, unknown>;
  const names = Array.isArray(filter.names)
    ? filter.names.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : [];
  const tags = Array.isArray(filter.tags)
    ? filter.tags.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : [];
  if (names.length === 0 && tags.length === 0) return true;
  const isExclude = filter.isExclude === true;
  const nameHit = Boolean(charName && names.includes(charName));
  const tagHit = Boolean(characterTags?.some((tag) => tags.includes(tag)));
  const matched = nameHit || tagHit;
  return isExclude ? !matched : matched;
}

function readKeyList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((key): key is string => typeof key === "string").map((key) => key.trim()).filter(Boolean);
  }
  if (typeof raw === "string") {
    return raw.split(",").map((key) => key.trim()).filter(Boolean);
  }
  if (raw && typeof raw === "object") {
    // 历史数据里出现过把关键词存成对象（索引 → 字符串）的写法。
    return Object.values(raw as Record<string, unknown>)
      .filter((key): key is string => typeof key === "string")
      .map((key) => key.trim())
      .filter(Boolean);
  }
  return [];
}

function readSecondaryKeys(entry: LorebookEntry): string[] {
  // 字段声明是 string[]，但编辑器历史上会把逗号分隔字符串直接写进来，两边都要兼容。
  const own: unknown = entry.secondary_keys;
  const normalized = Array.isArray(own)
    ? own.filter((key): key is string => typeof key === "string").map((key) => key.trim()).filter(Boolean)
    : typeof own === "string"
      ? own.split(",").map((key) => key.trim()).filter(Boolean)
      : [];
  if (normalized.length > 0) return normalized;
  // 早期导入只把 ST 原生命名字段留在了 sourceMetadata 里。
  const fromSource = sourceValue(entry, "keysecondary");
  return readKeyList(fromSource);
}

/**
 * 主关键词归一到字符串数组。
 * 字段声明是 string[]，但编辑器历史上会把逗号分隔字符串直接写进来（`InlineEntryForm` 的输入框），
 * 旧数据与第三方导入也可能留下对象；不归一就会在 `keys.some` 处抛 TypeError 让整轮世界书解析失败。
 */
function readPrimaryKeys(entry: LorebookEntry): string[] {
  const own = readKeyList(entry.keys);
  if (own.length > 0) return own;
  const fromSource = sourceValue(entry, "key") ?? sourceValue(entry, "keys");
  return readKeyList(fromSource);
}

function passesSecondaryKeys(entry: LorebookEntry, match: (key: string) => boolean): boolean {
  // ST：selective 为 false 时次关键词完全不参与判定。
  if (sourceBoolean(entry, "selective") === false) return true;
  const keys = readSecondaryKeys(entry);
  if (keys.length === 0) return true;
  const matched = keys.map(match);
  switch (selectiveLogic(entry, keys.length)) {
    case "AND_ANY": return matched.some(Boolean);
    case "AND_ALL": return matched.every(Boolean);
    case "NOT_ANY": return !matched.some(Boolean);
    case "NOT_ALL": return !matched.every(Boolean);
    default: return true;
  }
}

function entryOrder(entry: LorebookEntry): number {
  return sourceNumber(entry, "order", "insertion_order") ?? entry.order ?? 100;
}

function computeGroupScore(entry: LorebookEntry, match: (key: string) => boolean): number {
  const primary = readPrimaryKeys(entry);
  if (primary.length === 0) return 0;
  let score = primary.filter(match).length;
  if (sourceBoolean(entry, "selective") !== false) {
    const secondary = readSecondaryKeys(entry);
    const logic = selectiveLogic(entry, secondary.length);
    if (secondary.length > 0 && (logic === "AND_ANY" || logic === "AND_ALL")) {
      const secondaryHits = secondary.filter(match).length;
      if (logic === "AND_ANY" || secondaryHits === secondary.length) {
        score += secondaryHits;
      }
    }
  }
  return score;
}

/**
 * 同一 inclusion group 内只保留胜出条目：
 * 优先保留 `groupOverride`，其次在启用 `useGroupScoring` 时按匹配得分取高者，
 * 否则按 `groupWeight` / `order` 确定性裁决（避免测试与重生成抖动）。
 */
function resolveInclusionGroups(
  candidates: ReadonlyArray<{ entry: LorebookEntry; score: number; pinned: boolean }>,
): LorebookEntry[] {
  const grouped = new Map<string, Array<{ entry: LorebookEntry; score: number; pinned: boolean }>>();
  for (const item of candidates) {
    if (item.pinned) continue;
    const group = sourceString(item.entry, "group")?.trim();
    if (!group) continue;
    const bucket = grouped.get(group) ?? [];
    bucket.push(item);
    grouped.set(group, bucket);
  }
  if (grouped.size === 0) return candidates.map((item) => item.entry);

  const droppedIds = new Set<string>();
  for (const members of grouped.values()) {
    if (members.length <= 1) continue;
    const overrides = members.filter((m) => sourceBoolean(m.entry, "groupOverride", "group_override") === true);
    const pool = overrides.length > 0 ? overrides : members;
    const useScoring = pool.some((m) => sourceBoolean(m.entry, "useGroupScoring", "use_group_scoring") === true);
    const sorted = [...pool].sort((left, right) => {
      if (useScoring && right.score !== left.score) return right.score - left.score;
      const weightLeft = sourceNumber(left.entry, "groupWeight", "group_weight") ?? 100;
      const weightRight = sourceNumber(right.entry, "groupWeight", "group_weight") ?? 100;
      if (weightRight !== weightLeft) return weightRight - weightLeft;
      return entryOrder(right.entry) - entryOrder(left.entry);
    });
    const winnerId = sorted[0].entry.id;
    for (const member of members) {
      if (member.entry.id !== winnerId) droppedIds.add(member.entry.id);
    }
  }
  return candidates
    .filter((item) => !droppedIds.has(item.entry.id))
    .map((item) => item.entry);
}

/**
 * SillyTavern 1.19.0 World Info 兼容解析器。
 * 该文件只属于 Compatibility Runtime；通用 Prompt 层不解释 sourceMetadata。
 */
export function resolveSillyTavernWorldInfo(
  request: CompatibilityWorldInfoResolverRequest,
): readonly LorebookEntry[] {
  if (request.entries.length === 0) return [];

  const currentTurn = request.messages.length;
  const rawTimed = request.timedState ??
    (request.conditionContext?.session?.timedWorldInfo as CompatibilityWorldInfoResolverRequest["timedState"]);

  const timedState = {
    sticky: { ...(rawTimed?.sticky ?? {}) },
    cooldown: { ...(rawTimed?.cooldown ?? {}) },
    delayCounters: { ...(rawTimed?.delayCounters ?? {}) },
  };

  // 1. 清理过期并推进时效状态（Sticky 结束后若有 Cooldown 则无缝进入冷却）
  for (const [id, effect] of Object.entries(timedState.sticky)) {
    if (currentTurn >= effect.end) {
      delete timedState.sticky[id];
      const entry = request.entries.find((e) => e.id === id);
      const cooldownRounds = entry ? (sourceNumber(entry, "cooldown") ?? entry.cooldown ?? 0) : 0;
      if (cooldownRounds > 0) {
        timedState.cooldown[id] = { start: currentTurn, end: currentTurn + cooldownRounds };
      }
    }
  }

  for (const [id, effect] of Object.entries(timedState.cooldown)) {
    if (currentTurn >= effect.end) {
      delete timedState.cooldown[id];
    }
  }

  const entries = request.entries
    .filter((e) => !e.disabled && e.enabled && e.content)
    .map((entry, index) => ({ entry, index }))
    .sort((left, right) => entryOrder(right.entry) - entryOrder(left.entry) || left.index - right.index)
    .map(({ entry }) => entry);

  const availableDelayLevels = [...new Set(
    entries.map(resolveDelayUntilRecursion).filter((level) => level > 0),
  )].sort((a, b) => a - b);
  let currentRecursionDelayLevel = availableDelayLevels.shift() ?? 0;

  const activatedCandidates: Array<{ entry: LorebookEntry; score: number; pinned: boolean }> = [];
  const activeIds = new Set<string>();
  const audit = request.audit;
  const scanCache = new Map<number, string>();
  let recursionText = "";
  let pass = 0;
  let shouldContinue = true;
  const isRecursiveAllowed = request.recursive !== false;
  const maxPasses = isRecursiveAllowed
    ? Math.min(8, Math.max(1, request.maxRecursionDepth ?? 3) + availableDelayLevels.length)
    : 1;
  const conditionContext = (request.conditionContext ?? {}) as VariableConditionContext;
  const substituteKey = (key: string): string =>
    request.substituteMacros ? request.substituteMacros(key) : key;

  const getScanText = (entry: LorebookEntry, depth: number): string => {
    const base = scanCache.get(depth) ?? scanTextFor(
      request.messages,
      request.userInput,
      depth,
      request.charName,
      request.userName,
    );
    scanCache.set(depth, base);
    const withGlobal = appendGlobalScanData(entry, base, request.globalScanData);
    return recursionText
      ? (withGlobal ? `${withGlobal}\n${recursionText}` : recursionText)
      : withGlobal;
  };

  while (shouldContinue && pass < maxPasses) {
    shouldContinue = false;
    pass += 1;
    const isRecursionPass = pass > 1;
    const newEntriesInPass: LorebookEntry[] = [];

    for (const entry of entries) {
      if (activeIds.has(entry.id)) continue;
      if (!passesTriggersFilter(entry, request.generationType)) continue;
      if (!passesCharacterFilter(entry, request.charName, request.characterTags)) continue;
      if (!evaluateVariableCondition(entry.condition, conditionContext)) continue;

      const isSticky = Boolean(timedState.sticky[entry.id] && currentTurn < timedState.sticky[entry.id].end);
      const isCooldown = Boolean(timedState.cooldown[entry.id] && currentTurn < timedState.cooldown[entry.id].end);

      // 冷却中且非强制 Sticky 时静默跳过
      if (isCooldown && !isSticky) continue;

      const delayUntil = resolveDelayUntilRecursion(entry);
      // 对齐 ST world-info.js:4860-4873：
      // 1. 非递归阶段（pass === 1）必须抑制带 delay_until_recursion 的非 sticky 条目；
      // 2. 递归阶段需达到对应延迟等级，且 exclude_recursion 禁止被递归触发。
      if (!isRecursionPass && delayUntil > 0 && !isSticky) continue;
      if (isRecursionPass && delayUntil > 0 && delayUntil > currentRecursionDelayLevel && !isSticky) continue;
      if (isRecursionPass) {
        const excludeRecursion = sourceBoolean(entry, "exclude_recursion", "excludeRecursion") ?? entry.excludeRecursion ?? false;
        if (excludeRecursion && !isSticky) continue;
      }

      const decorators = readEntryDecorators(entry);
      if (decorators.dontActivate) continue;

      const isConstant = entry.constant || sourceBoolean(entry, "constant_active") === true;
      let isTriggered = decorators.activate || isConstant || isSticky;
      let matchedKey: string | undefined;
      let matchScore = 0;

      if (!isTriggered) {
        const scanDepth = sourceNumber(entry, "scan_depth", "scanDepth") ?? entry.scanDepth ?? DEFAULT_SCAN_DEPTH;
        const scanText = getScanText(entry, scanDepth);
        if (scanText) {
          const match = (rawKey: string) => {
            const expanded = substituteKey(rawKey).trim();
            return expanded.length > 0 && matchesKey(expanded, entry, scanText);
          };
          const primaryMatch = readPrimaryKeys(entry).find(match);
          const hasMatch = primaryMatch !== undefined && passesSecondaryKeys(entry, match);

          if (hasMatch) {
            const delayReq = sourceNumber(entry, "delay") ?? entry.delay ?? 0;
            // ST 语义：聊天楼层数不足 delay 时抑制该条目，并非「连续命中 N 次」计数。
            if (delayReq > 0 && request.messages.length < delayReq) continue;

            const useProbability = sourceBoolean(entry, "useProbability", "use_probability") ?? true;
            const probability = sourceNumber(entry, "probability") ?? entry.probability ?? 100;
            if (!useProbability || probability >= 100 || Math.random() * 100 <= probability) {
              isTriggered = true;
              matchedKey = primaryMatch;
              matchScore = computeGroupScore(entry, match);
            }
          }
        }
      }

      if (isTriggered) {
        activatedCandidates.push({
          entry,
          score: matchScore,
          pinned: decorators.activate || isConstant || isSticky,
        });
        activeIds.add(entry.id);
        if (audit) {
          recordLorebookHit(audit, {
            entryId: entry.id,
            trigger: isSticky ? "sticky" : isConstant ? "constant" : "keyword",
            ...(matchedKey ? { matchedKey } : {}),
          });
        }
        newEntriesInPass.push(entry);

        // 如果新触发且具有 sticky 或 cooldown，设置时效
        const stickyRounds = sourceNumber(entry, "sticky") ?? entry.sticky ?? 0;
        const cooldownRounds = sourceNumber(entry, "cooldown") ?? entry.cooldown ?? 0;

        if (stickyRounds > 0 && !timedState.sticky[entry.id]) {
          timedState.sticky[entry.id] = { start: currentTurn, end: currentTurn + stickyRounds };
        } else if (cooldownRounds > 0 && !timedState.sticky[entry.id] && !timedState.cooldown[entry.id]) {
          timedState.cooldown[entry.id] = { start: currentTurn, end: currentTurn + cooldownRounds };
        }
      }
    }

    if (isRecursiveAllowed && pass < maxPasses) {
      let appendedRecursion = false;
      for (const entry of newEntriesInPass) {
        if (contributesToRecursion(entry)) {
          recursionText += `\n${entry.content}`;
          appendedRecursion = true;
        }
      }
      if (appendedRecursion) {
        shouldContinue = true;
      } else if (recursionText && availableDelayLevels.length > 0) {
        // 对齐 ST world-info.js:4754-4762：当前递归层无新命中时推进到下一个延迟等级。
        currentRecursionDelayLevel = availableDelayLevels.shift()!;
        shouldContinue = true;
      }
    }
  }

  // 同步时效状态给调用方
  request.onUpdateTimedState?.(timedState);
  if (request.conditionContext?.session) {
    (request.conditionContext.session as Record<string, unknown>).timedWorldInfo = timedState;
  }

  const activeEntries = resolveInclusionGroups(activatedCandidates);

  // 预算按 SillyTavern 的 `world_info_budget`（上下文 25%）折算；调用方给出更精确的
  // 上下文窗口时以调用方为准，避免小预算把命中条目整批丢弃。
  const budgetChars = typeof request.budgetChars === "number" && Number.isFinite(request.budgetChars) && request.budgetChars > 0
    ? request.budgetChars
    : DEFAULT_PROMPT_BUDGET_CHARS;
  let budgetUsed = 0;
  return activeEntries.filter((entry) => {
    const ignoreBudget = sourceBoolean(entry, "ignore_budget", "ignoreBudget") === true;
    if (ignoreBudget) return true;
    const length = entry.content.length;
    if (length > budgetChars || budgetUsed + length > budgetChars) {
      if (audit) recordLorebookBudgetDrop(audit, entry.id, length);
      return false;
    }
    budgetUsed += length;
    return true;
  });
}
