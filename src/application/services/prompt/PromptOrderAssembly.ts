/**
 * 按预设 `prompt_order`（即 `customPrompts` 来源顺序）交错组装消息列表。
 *
 * 只消费由 Compatibility Codec 归一化后的中立 `PromptMarkerSlot` 与 `PromptNode.metadata.slot`，
 * 不反向识别任何来源生态（如 SillyTavern）的 identifier（见 `COMPAT-DATA`）。
 *
 * 只有当预设中存在至少一个启用的、非 `in_chat`、且具有有效 `PromptMarkerSlot` 的块时才会启用；
 * 其余预设继续沿用固定 4 层 `PromptCompiler` 路径，确保零行为漂移（`CHANGE-SAFE`）。
 */
import type { CustomPromptBlock, PromptConfig } from "../../../types";
import type { PromptMarkerSlot, PromptMessage, PromptMessageRole } from "../../../domain/prompts/promptAssemblyTypes";
import { isInChatInjectionBlock, isSameSourcePromptBlock } from "../../../domain/prompts/promptSourceBlocks";
import { expandOutletMacros } from "./PromptMacroBuiltins";
import type { PromptMacroParams } from "./PromptMacroFormatter";
import {
  readPresetOverrideFlags,
  type PresetInChatNode,
} from "./PresetPromptCompatibility";
import type { PromptNode } from "./types";

export type PromptMarkerSlotResolver = (
  block: Pick<CustomPromptBlock, "marker" | "markerSlot" | "identifier" | "id">,
) => PromptMarkerSlot | undefined;

export function defaultResolveMarkerSlot(
  block: Pick<CustomPromptBlock, "marker" | "markerSlot" | "identifier" | "id">,
): PromptMarkerSlot | undefined {
  return block.markerSlot;
}

/** 判定当前预设是否应走按 `prompt_order` 交错编排路径。 */
export function hasOrderedMarkerBlocks(
  blocks: readonly CustomPromptBlock[] | undefined,
  resolveSlot: PromptMarkerSlotResolver = defaultResolveMarkerSlot,
): boolean {
  if (!Array.isArray(blocks) || blocks.length === 0) return false;
  return blocks.some((block) =>
    block.enabled
    && !isInChatInjectionBlock(block)
    && resolveSlot(block) !== undefined);
}

interface OrderedSegment {
  role: PromptMessageRole;
  node: PromptNode;
}

export interface OrderedPresetEvaluation {
  beforeHistorySegments: OrderedSegment[];
  afterHistorySegments: OrderedSegment[];
  hasChatHistoryAnchor: boolean;
  includeChatHistory: boolean;
  inChatNodes: PresetInChatNode[];
  consumedSlots: Set<PromptMarkerSlot>;
  forbidMainOverride: boolean;
  forbidPostHistoryOverride: boolean;
}

function matchesInjectionTrigger(
  triggers: readonly string[] | undefined,
  generationType: string,
): boolean {
  if (!Array.isArray(triggers) || triggers.length === 0) return true;
  return triggers.includes(generationType);
}

/**
 * 第一阶段：按 `customPrompts` 来源顺序一次性求值所有启用块的宏（保留 `setvar` → `getvar` 顺序），
 * 并拆出 `inChatNodes`、`forbid_*` 标记与前后相对片段占位。
 */
export function evaluateOrderedPresetBlocks(input: {
  promptConfig: PromptConfig | undefined;
  generationType: string;
  replaceMacros: (text: string, params: PromptMacroParams) => string;
  macroParams: PromptMacroParams;
  resolveSlot: PromptMarkerSlotResolver;
  slotNodes: Partial<Record<Exclude<PromptMarkerSlot, "chat_history">, PromptNode | (() => PromptNode | undefined) | undefined>>;
  outlets?: Readonly<Record<string, readonly string[]>>;
}): OrderedPresetEvaluation {
  const {
    promptConfig,
    generationType,
    replaceMacros,
    macroParams,
    resolveSlot,
    slotNodes,
    outlets,
  } = input;
  const sourceBlocks = promptConfig?.customPrompts ?? [];
  const { forbidMainOverride, forbidPostHistoryOverride } = readPresetOverrideFlags(sourceBlocks);
  const expand = (text: string): string => (outlets && Object.keys(outlets).length > 0 ? expandOutletMacros(text, outlets) : text);

  const beforeHistorySegments: OrderedSegment[] = [];
  const afterHistorySegments: OrderedSegment[] = [];
  const inChatNodes: PresetInChatNode[] = [];
  const consumedSlots = new Set<PromptMarkerSlot>();

  let hasChatHistoryAnchor = false;
  let chatHistoryDisabled = false;
  let sawHistoryMarker = false;

  const topMain = promptConfig?.useMainPrompt === false ? "" : (promptConfig?.mainPrompt ?? "");
  const topJailbreak = promptConfig?.useJailbreak === false ? "" : (promptConfig?.jailbreakPrompt ?? "");
  let hasMainBlock = false;
  let hasJailbreakBlock = false;

  for (const block of sourceBlocks) {
    const slot = resolveSlot(block);
    if (slot === "chat_history") {
      if (!block.enabled) {
        if (!hasChatHistoryAnchor) chatHistoryDisabled = true;
        continue;
      }
      hasChatHistoryAnchor = true;
      sawHistoryMarker = true;
      consumedSlots.add("chat_history");
      continue;
    }

    if (!block.enabled) continue;

    if (isInChatInjectionBlock(block)) {
      if (!matchesInjectionTrigger(block.injection_trigger, generationType)) continue;
      const evaluated = expand(replaceMacros(block.content, macroParams));
      if (!evaluated.trim()) continue;
      inChatNodes.push({
        content: evaluated,
        metadata: {
          position: "in_chat",
          depth: block.injection_depth ?? 4,
          role: block.role,
          order: -(block.injection_order ?? 100),
        },
      });
      continue;
    }

    if (isSameSourcePromptBlock(block, "main", topMain)) hasMainBlock = true;
    if (isSameSourcePromptBlock(block, "jailbreak", topJailbreak)) hasJailbreakBlock = true;

    const target = sawHistoryMarker ? afterHistorySegments : beforeHistorySegments;

    if (slot) {
      consumedSlots.add(slot);
      const rawSlot = slotNodes[slot];
      const slotNode = typeof rawSlot === "function" ? rawSlot() : rawSlot;
      if (!slotNode || !slotNode.content.trim()) continue;
      target.push({
        role: block.role,
        node: {
          ...slotNode,
          content: expand(slotNode.content),
        },
      });
      continue;
    }

    // 未知 marker 若无正文则安全跳过，避免产出空段落。
    const evaluated = expand(replaceMacros(block.content, macroParams));
    if (!evaluated.trim()) continue;
    target.push({
      role: block.role,
      node: {
        id: `preset_${block.id || block.identifier || target.length}`,
        phase: sawHistoryMarker ? "Generation" : "Engine",
        type: "Instruction",
        priority: "High",
        mutable: false,
        title: block.name || block.identifier || "Preset Prompt",
        content: evaluated,
      },
    });
  }

  // 若顶层 mainPrompt / jailbreakPrompt 未被同源块覆盖，按默认语义保留不丢内容。
  if (topMain.trim() && !hasMainBlock) {
    const mainContent = expand(replaceMacros(topMain, macroParams));
    if (mainContent.trim()) {
      beforeHistorySegments.unshift({
        role: "system",
        node: {
          id: "core_rules",
          phase: "Engine",
          type: "Instruction",
          priority: "Highest",
          mutable: false,
          title: "Core Rules",
          content: mainContent,
        },
      });
    }
  }
  if (topJailbreak.trim() && !hasJailbreakBlock) {
    const jailbreakContent = expand(replaceMacros(topJailbreak, macroParams));
    if (jailbreakContent.trim()) {
      afterHistorySegments.push({
        role: "system",
        node: {
          id: "jailbreak",
          phase: "Generation",
          type: "Instruction",
          priority: "High",
          mutable: false,
          title: "Jailbreak",
          content: jailbreakContent,
        },
      });
    }
  }

  // 对齐 ST 排序：同一 depth 下 order 升序（负值表示高 injection_order 优先）。
  inChatNodes.sort((left, right) =>
    left.metadata.depth - right.metadata.depth
    || left.metadata.order - right.metadata.order);

  return {
    beforeHistorySegments,
    afterHistorySegments,
    hasChatHistoryAnchor,
    includeChatHistory: hasChatHistoryAnchor || !chatHistoryDisabled,
    inChatNodes,
    consumedSlots,
    forbidMainOverride,
    forbidPostHistoryOverride,
  };
}

/** 将连续同为 `system` 的相邻片段合并为单条 system 消息，保留 `user`/`assistant` 真实角色边界。 */
export function mergeSegmentsToMessages(segments: readonly OrderedSegment[]): PromptMessage[] {
  const messages: PromptMessage[] = [];
  for (const segment of segments) {
    const content = segment.node.content;
    if (!content.trim()) continue;
    const prev = messages[messages.length - 1];
    if (segment.role === "system" && prev?.role === "system") {
      prev.content = `${prev.content}\n\n${content}`;
    } else {
      messages.push({ role: segment.role, content });
    }
  }
  return messages;
}

/** 构造完整请求消息列表：先对历史单独执行 `in_chat` 注入，再拼入前后有序片段。 */
export function assembleOrderedSegments(input: {
  beforeHistorySegments: readonly OrderedSegment[];
  afterHistorySegments: readonly OrderedSegment[];
  extraBeforeNodes: readonly PromptNode[];
  extraAfterNodes: readonly PromptNode[];
}): {
  beforeSegments: OrderedSegment[];
  afterSegments: OrderedSegment[];
  beforeMessages: PromptMessage[];
  afterMessages: PromptMessage[];
  keptNodes: PromptNode[];
  systemInstruction: string;
} {
  const beforeSegments: OrderedSegment[] = [
    ...input.beforeHistorySegments,
    ...input.extraBeforeNodes
      .filter((node) => node.content.trim().length > 0)
      .map((node) => ({ role: "system" as const, node })),
  ];
  const afterSegments: OrderedSegment[] = [
    ...input.afterHistorySegments,
    ...input.extraAfterNodes
      .filter((node) => node.content.trim().length > 0)
      .map((node) => ({ role: "system" as const, node })),
  ];
  const beforeMessages = mergeSegmentsToMessages(beforeSegments);
  const afterMessages = mergeSegmentsToMessages(afterSegments);
  const keptNodes = [...beforeSegments, ...afterSegments].map((segment) => segment.node);
  const systemInstruction = [...beforeMessages, ...afterMessages]
    .filter((message) => message.role === "system")
    .map((message) => message.content)
    .join("\n\n");

  return {
    beforeSegments,
    afterSegments,
    beforeMessages,
    afterMessages,
    keptNodes,
    systemInstruction,
  };
}
