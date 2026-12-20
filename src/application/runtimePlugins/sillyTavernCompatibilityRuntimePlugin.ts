import {
  cleanTavernHelperBridge,
  cleanIsolatedBridgeHost,
  createIsolatedMessageIframeSrcDoc,
  createIsolatedScriptIframeSrcDoc,
  createMessageIframeSrcDoc as createSillyTavernMessageIframeSrcDoc,
  createScriptIframeSrcDoc as createSillyTavernScriptIframeSrcDoc,
  getBridgeParams,
  hasCardScripts,
  initTavernHelperBridge,
  initTavernHelperMocks,
  initIsolatedBridgeHost,
  initializeMvuFromCharacter,
  notifyVariablesUpdated,
  parseMvuMessage,
} from "../../compatibility/sillytavern";
import { applySillyTavernRegexScripts } from "../../compatibility/sillytavern/mvuParser";
import { RegexPlacement } from "../../compatibility/sillytavern/regexEngine";
import { resolveSillyTavernWorldInfo } from "../../compatibility/sillytavern/worldInfoResolver";
import { purgeCompatibilityDomResidue } from "../../compatibility/sillytavern/parentDomResidue";
import { startCompatibilityDomResidueGuard } from "../../compatibility/sillytavern/parentDomResidue";
import {
  sillyTavernPromptPresetCodec,
} from "../../infrastructure/compat/sillytavern";
import { z } from "zod";
import type { CharacterCard, ChatSession, LorebookEntry } from "../../types";
import {
  SILLY_TAVERN_COMPATIBILITY_PLUGIN_ID,
  type CompatibilityBackgroundScript,
  type CompatibilityBridgeParams,
  type CompatibilityPromptSectionRequest,
  type CompatibilityRendererDefinition,
  type CompatibilityStateUpdater,
  type ICompatibilityRuntimeService,
} from "../compatibility/contracts";
import {
  formatMvuVariablesForPrompt,
  replacePromptMacros,
} from "../services/prompt/PromptMacroFormatter";
import { registerRuntimeCapabilities } from "../bootstrap/capabilityRegistry";
import { KernelServices } from "../serviceContracts";
import type { PromptNode } from "../services/prompt/types";
import { defineRuntimePlugin } from "./contracts";
import {
  COMPATIBILITY_CODEC_CAPABILITY,
  COMPATIBILITY_CONTEXT_SOURCE_CAPABILITY,
  COMPATIBILITY_PROMPT_SECTION_CAPABILITY,
  COMPATIBILITY_RENDERER_CAPABILITY,
  COMPATIBILITY_STATE_REDUCER_CAPABILITY,
  COMPATIBILITY_TRANSFORM_CAPABILITY,
  COMPATIBILITY_WORLD_INFO_RESOLVER_CAPABILITY,
} from "./capabilityCatalog";
import { contributeRuntimeCapability } from "./capabilityTokens";

const CONTRIBUTION_VERSION = "1.0.0";
const STATE_NAMESPACE = SILLY_TAVERN_COMPATIBILITY_PLUGIN_ID;

interface SillyTavernCompatibilityWindow extends Window {
  _?: unknown;
  TavernHelperMvuLibs?: { defineStore?: unknown };
  TavernHelperIsSending?: boolean;
  TavernHelperStreamingMessageId?: string | null;
}

const renderer: CompatibilityRendererDefinition = {
  id: "compat.sillytavern.renderer",
  version: CONTRIBUTION_VERSION,
  initializeGlobals: initTavernHelperMocks,
  areRuntimeLibrariesReady(securityMode) {
    if (securityMode === "isolated") return true;
    if (typeof window === "undefined") return false;
    const compatibilityWindow = window as SillyTavernCompatibilityWindow;
    return Boolean(compatibilityWindow._ && compatibilityWindow.TavernHelperMvuLibs?.defineStore);
  },
  hasCardScripts,
  listBackgroundScripts: readBackgroundScripts,
  getIframePolicy(securityMode) {
    return securityMode === "trusted"
      ? {
          isolated: false,
          sandbox: "allow-scripts allow-same-origin allow-modals allow-popups allow-popups-to-escape-sandbox",
        }
      : { isolated: true, sandbox: "allow-scripts" };
  },
  createScriptIframeSrcDoc(content, scriptId, loopProtection, securityMode) {
    if (securityMode === "trusted") {
      return createSillyTavernScriptIframeSrcDoc(content, scriptId, loopProtection);
    }
    return createIsolatedScriptIframeSrcDoc(
      content,
      scriptId,
      getBridgeParams()?.activeSession?.variables,
      loopProtection,
    );
  },
  createMessageIframeSrcDoc(content, messageId, loopProtection, securityMode) {
    if (securityMode === "trusted") {
      if (content.includes("window.__TH_MESSAGE_ID")) return content;
      return createSillyTavernMessageIframeSrcDoc(content, messageId, loopProtection);
    }
    return createIsolatedMessageIframeSrcDoc(
      content,
      messageId,
      getBridgeParams()?.activeSession?.variables,
    );
  },
  initializeBridge(params) {
    initTavernHelperBridge(adaptBridgeParams(params));
    initIsolatedBridgeHost();
  },
  updateBridge(update) {
    const params = getBridgeParams();
    if (!params) return;
    Object.assign(params, {
      ...update,
      activeSession: update.activeSession === undefined
        ? params.activeSession
        : projectSessionForLegacyBridge(update.activeSession),
    });
  },
  getBridgeParams,
  getGenerationState() {
    if (typeof window === "undefined") {
      return { isSending: false, streamingMessageId: null };
    }
    const compatibilityWindow = window as SillyTavernCompatibilityWindow;
    return {
      isSending: compatibilityWindow.TavernHelperIsSending === true,
      streamingMessageId: compatibilityWindow.TavernHelperStreamingMessageId ?? null,
    };
  },
  setGenerationState(update) {
    if (typeof window === "undefined") return;
    const compatibilityWindow = window as SillyTavernCompatibilityWindow;
    if (update.isSending !== undefined) {
      compatibilityWindow.TavernHelperIsSending = update.isSending;
    }
    if (update.streamingMessageId !== undefined) {
      compatibilityWindow.TavernHelperStreamingMessageId = update.streamingMessageId;
    }
  },
  cleanBridge() {
    cleanIsolatedBridgeHost();
    try {
      cleanTavernHelperBridge();
    } catch {
      // 尚未绑定运行 Kernel 时事件总线为空，无需阻断 Profile 卸载。
    }
    renderer.setGenerationState({ isSending: false, streamingMessageId: null });
  },
  purgeDomResidue() {
    return purgeCompatibilityDomResidue();
  },
  startDomResidueGuard() {
    const guard = startCompatibilityDomResidueGuard();
    return () => guard.dispose();
  },
};

type PromptRole = "system" | "user" | "assistant";

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function promptRole(value: unknown): PromptRole {
  return value === "user" || value === "assistant" ? value : "system";
}

/** ST 世界书条目的 role 是数字枚举：0=system、1=user、2=assistant。 */
const ST_WORLD_INFO_ROLES: Readonly<Record<number, PromptRole>> = {
  0: "system",
  1: "user",
  2: "assistant",
};

function worldInfoEntryRole(entry: LorebookEntry): PromptRole {
  const source = asRecord(entry.sourceMetadata);
  const raw = source.role ?? asRecord(source.extensions).role;
  if (raw === "user" || raw === "assistant" || raw === "system") return raw;
  const index = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
  return Number.isFinite(index) ? ST_WORLD_INFO_ROLES[index] ?? "system" : "system";
}

function promptText(value: unknown): string {
  if (typeof value === "string") return value;
  const record = asRecord(value);
  for (const key of ["prompt", "content", "text"]) {
    if (typeof record[key] === "string") return record[key] as string;
  }
  return "";
}

function promptRecords(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  return value && typeof value === "object" ? [value] : [];
}

/** 读取 ST card extensions.depth_prompt，不让通用 Prompt 层了解来源字段。 */
function readDepthPrompts(character: CharacterCard): Array<{
  content: string;
  depth: number;
  role: PromptRole;
  order: number;
  allowWIScan: boolean;
}> {
  const extensions = asRecord(character.extensions);
  const rawPrompts = extensions.depth_prompt ?? extensions.depthPrompt;
  return promptRecords(rawPrompts).flatMap((raw) => {
    const record = asRecord(raw);
    const content = promptText(raw);
    if (!content) return [];
    const rawDepth = record.depth;
    const depth = typeof rawDepth === "number" && Number.isFinite(rawDepth)
      ? Math.max(0, rawDepth)
      : 4;
    const rawOrder = record.order ?? record.injection_order;
    const order = typeof rawOrder === "number" && Number.isFinite(rawOrder) ? rawOrder : 100;
    const allowWIScan = record.allowWIScan === true || record.allow_wi_scan === true || record.scan === true;
    return [{ content, depth, role: promptRole(record.role), order, allowWIScan }];
  });
}

/** 兼容旧 chat_metadata 的 author note；新会话通过插件命名空间保存。 */
function readAuthorNote(chat: ChatSession): {
  content: string;
  depth: number;
  role: PromptRole;
  order: number;
  allowWIScan: boolean;
} | null {
  const state = readNamespacedState(chat);
  const raw = state.authorNote ?? state.author_note ?? state.authorsNote;
  if (raw === undefined) return null;
  const record = asRecord(raw);
  const content = promptText(raw);
  if (!content || record.enabled === false) return null;
  const rawDepth = record.depth;
  const rawOrder = record.order ?? record.injection_order;
  const order = typeof rawOrder === "number" && Number.isFinite(rawOrder) ? rawOrder : 100;
  return {
    content,
    depth: typeof rawDepth === "number" && Number.isFinite(rawDepth) ? Math.max(0, rawDepth) : 4,
    role: promptRole(record.role),
    order,
    allowWIScan: record.allowWIScan === true || record.allow_wi_scan === true || record.scan === true,
  };
}

/** 兼容插件专用的 Character Note / Depth Prompt 结构化 Prompt Nodes。 */
export function buildSillyTavernInjectionPromptSections(
  request: CompatibilityPromptSectionRequest,
) {
  const authorNote = readAuthorNote(request.chat);
  const injections = [
    ...readDepthPrompts(request.character).map((item) => ({ ...item, kind: "depth_prompt" as const })),
    ...(authorNote
      ? [{ ...authorNote, kind: "author_note" as const }]
      : []),
  ];
  const variables = readNamespacedState(request.chat);
  const macroParams = {
    char: request.character.name,
    user: request.settings.userName || "user",
    description: request.character.description || "无",
    personality: request.character.personality || "无",
    scenario: request.character.scenario || "无",
    userPersona: request.settings.userInfo || "无",
    mes_example: request.character.mes_example || "",
    variables,
    // 深度提示词 / 作者注与预设区块共享同一份组装变量：前面模块 set、这里 get 要读得到。
    variableScope: request.variableScope,
  };
  return injections.flatMap((item, index) => {
    const content = replacePromptMacros(item.content, macroParams);
    if (!content) return [];
    return [{
      id: `sillytavern_${item.kind}_${index}`,
      phase: "Context" as const,
      type: "Context" as const,
      priority: "High" as const,
      mutable: true,
      title: item.kind === "author_note" ? "Author's Note" : "Character Depth Prompt",
      content,
      metadata: {
        compatibility: "sillytavern",
        injection: item.kind,
        depth: item.depth,
        role: item.role,
        // 与 PresetPromptCompatibility / 世界书 @Depth 统一负值升序约定（ST 高 order 优先）。
        order: -item.order,
        allowWIScan: item.allowWIScan,
        position: "in_chat",
      },
    }];
  });
}

function readWorldInfoPositionNumber(entry: LorebookEntry): number | undefined {
  const source = asRecord(entry.sourceMetadata);
  const raw = source.position ?? asRecord(source.extensions).position;
  const num = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
  return Number.isFinite(num) ? num : undefined;
}

function readWorldInfoOutletName(entry: LorebookEntry): string | undefined {
  const source = asRecord(entry.sourceMetadata);
  const raw = source.outletName ?? source.outlet_name
    ?? asRecord(source.extensions).outletName ?? asRecord(source.extensions).outlet_name;
  return typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
}

/** 收集 ST `world_info_position.outlet (7)` 条目，供宏层 `{{outlet::name}}` 消费。 */
export function collectSillyTavernWorldInfoOutlets(
  entries: readonly LorebookEntry[],
  format: (entry: LorebookEntry) => string,
): Record<string, string[]> {
  const outlets: Record<string, string[]> = {};
  for (const entry of entries) {
    const stPos = readWorldInfoPositionNumber(entry);
    if (stPos !== 7) continue;
    const name = readWorldInfoOutletName(entry);
    if (!name) continue;
    const content = format(entry);
    if (!content) continue;
    outlets[name] = [...(outlets[name] ?? []), content];
  }
  return outlets;
}

/**
 * 世界书条目的分块：常规位置归入上下文块；ST 的 atDepth 条目按 `(depth, role, order)`
 * 单独成节点，统一采用 `-order` 与预设 `in_chat`、作者注对齐排序坐标系。
 * `outlet (7)` 条目由宏层 `{{outlet::name}}` 插入，不再混入 `after_char_def`。
 */
export function buildSillyTavernWorldInfoNodes(
  entries: readonly LorebookEntry[],
  format: (entry: LorebookEntry) => string,
): PromptNode[] {
  const groups = new Map<string, string[]>();
  const depthGroups = new Map<string, {
    depth: number;
    role: PromptRole;
    order: number;
    contents: string[];
  }>();
  for (const entry of entries) {
    const stPos = readWorldInfoPositionNumber(entry);
    // outlet(7) 条目通过 {{outlet::name}} 宏消费，不自动拼进 after_char_def。
    if (stPos === 7) continue;
    const content = format(entry);
    if (!content) continue;
    if (entry.position === "in_chat" || stPos === 4) {
      const depth = typeof entry.depth === "number" && Number.isFinite(entry.depth)
        ? Math.max(0, Math.floor(entry.depth))
        : 4;
      const role = worldInfoEntryRole(entry);
      const order = typeof entry.order === "number" && Number.isFinite(entry.order) ? entry.order : 100;
      const key = `${depth}:${role}:${order}`;
      const group = depthGroups.get(key) ?? { depth, role, order, contents: [] };
      group.contents.push(content);
      depthGroups.set(key, group);
      continue;
    }
    const group = stPos === 2
      ? "an_top"
      : stPos === 3
        ? "an_bottom"
        : stPos === 5
          ? "em_top"
          : stPos === 6
            ? "em_bottom"
            : (entry.position === "before_char_def" || entry.position === "top" || stPos === 0)
              ? "before_char_def"
              : "after_char_def";
    groups.set(group, [...(groups.get(group) ?? []), content]);
  }
  const sectionNodes: PromptNode[] = [...groups.entries()].map(([group, contents]) => {
    const slot = group === "before_char_def"
      ? "world_info_before"
      : group === "after_char_def"
        ? "world_info_after"
        : undefined;
    return {
      id: `sillytavern_world_info_${group}`,
      phase: "Context",
      type: "Context",
      priority: group === "before_char_def" ? "High" : "Normal",
      mutable: true,
      title: `World Info (${group})`,
      content: contents.join("\n\n"),
      ...(slot ? { metadata: { slot } } : {}),
    };
  });
  const outletNodes: PromptNode[] = [];
  for (const entry of entries) {
    if (readWorldInfoPositionNumber(entry) !== 7) continue;
    const outletName = readWorldInfoOutletName(entry);
    if (!outletName) continue;
    const content = format(entry);
    if (!content) continue;
    outletNodes.push({
      id: `sillytavern_world_info_outlet_${outletName}_${entry.id}`,
      phase: "Context",
      type: "Context",
      priority: "Normal",
      mutable: true,
      title: `World Info Outlet (${outletName})`,
      content,
      metadata: {
        compatibility: "sillytavern",
        position: "outlet",
        outletName,
      },
    });
  }
  const depthNodes: PromptNode[] = [...depthGroups.entries()].map(([key, group]) => ({
    id: `sillytavern_world_info_depth_${key}`,
    phase: "Context",
    type: "Context",
    priority: "Normal",
    mutable: true,
    title: `World Info (@Depth ${group.depth})`,
    content: group.contents.join("\n\n"),
    metadata: {
      compatibility: "sillytavern",
      position: "in_chat",
      depth: group.depth,
      role: group.role,
      // 与 PresetPromptCompatibility / author_note 统一负值升序约定（ST 高 order 优先）。
      order: -group.order,
    },
  }));
  return [...sectionNodes, ...outletNodes, ...depthNodes];
}

/** 受信 SillyTavern Compatibility Runtime；与用户安装的沙箱插件物理分离。 */
export const sillyTavernCompatibilityRuntimePlugin = defineRuntimePlugin({
  id: SILLY_TAVERN_COMPATIBILITY_PLUGIN_ID,
  version: CONTRIBUTION_VERSION,
  requires: ["mobile-tavern.legacy-runtime"],
  configSchema: z.undefined(),
  capabilitySlots: [
    COMPATIBILITY_CODEC_CAPABILITY,
    COMPATIBILITY_PROMPT_SECTION_CAPABILITY,
    COMPATIBILITY_CONTEXT_SOURCE_CAPABILITY,
    COMPATIBILITY_TRANSFORM_CAPABILITY,
    COMPATIBILITY_STATE_REDUCER_CAPABILITY,
    COMPATIBILITY_WORLD_INFO_RESOLVER_CAPABILITY,
    COMPATIBILITY_RENDERER_CAPABILITY,
  ],
  capabilities: [
    contributeRuntimeCapability(
      COMPATIBILITY_CODEC_CAPABILITY,
      "compat.sillytavern.codec.prompt-preset",
    ),
    contributeRuntimeCapability(
      COMPATIBILITY_PROMPT_SECTION_CAPABILITY,
      "compat.sillytavern.prompt.mvu-state",
    ),
    contributeRuntimeCapability(
      COMPATIBILITY_PROMPT_SECTION_CAPABILITY,
      "compat.sillytavern.prompt.world-info",
    ),
    contributeRuntimeCapability(
      COMPATIBILITY_PROMPT_SECTION_CAPABILITY,
      "compat.sillytavern.prompt.injection-prompts",
    ),
    contributeRuntimeCapability(
      COMPATIBILITY_CONTEXT_SOURCE_CAPABILITY,
      "compat.sillytavern.context.mvu-state",
    ),
    contributeRuntimeCapability(
      COMPATIBILITY_TRANSFORM_CAPABILITY,
      "compat.sillytavern.transform.regex",
    ),
    contributeRuntimeCapability(
      COMPATIBILITY_STATE_REDUCER_CAPABILITY,
      "compat.sillytavern.state.mvu",
    ),
    contributeRuntimeCapability(
      COMPATIBILITY_WORLD_INFO_RESOLVER_CAPABILITY,
      "compat.sillytavern.world-info",
    ),
    contributeRuntimeCapability(
      COMPATIBILITY_RENDERER_CAPABILITY,
      "compat.sillytavern.renderer",
    ),
  ],
  setup({ kernel, scope, profile }): void {
    const runtime = kernel.getService<ICompatibilityRuntimeService>(KernelServices.CompatibilityRuntime);
    scope.add(registerRuntimeCapabilities(kernel, [{
      id: "compat.sillytavern",
      kind: "compatibility",
      providedBy: SILLY_TAVERN_COMPATIBILITY_PLUGIN_ID,
      permissions: [],
      lifecycle: "lazy",
    }]));
    if (isContributionEnabled(profile, "compat.codec", "compat.sillytavern.codec.prompt-preset")) {
      // Codec 定义由 Compatibility 侧单点提供，插件只负责按 Profile 贡献 Slot 注册。
      scope.add(runtime.registerCodec(sillyTavernPromptPresetCodec));
    }
    if (isContributionEnabled(profile, "compat.context-source", "compat.sillytavern.context.mvu-state")) {
      // ⚠️ 死缝：该贡献目前没有任何生产消费方（MVU 走 compat.sillytavern.prompt.mvu-state 区块）。
      // 保留注册只为维持既有 Profile 声明与守卫口径一致；禁止为它新增消费者（见设计文档的路径收敛）。
      scope.add(runtime.registerContextSource({
      id: "compat.sillytavern.context.mvu-state",
      version: CONTRIBUTION_VERSION,
      read: readNamespacedState,
      }));
    }
    if (isContributionEnabled(profile, "compat.transform", "compat.sillytavern.transform.regex")) {
      scope.add(runtime.registerTransform({
      id: "compat.sillytavern.transform.regex",
      version: CONTRIBUTION_VERSION,
      transform(request) {
        if (!request.character) return request.text;
        return applySillyTavernRegexScripts(
          request.text,
          request.character,
          request.isAiMessage,
          request.charName,
          request.userName,
          request.mode === "display" ? "render" : request.mode,
          request.signal,
          {
            globalRegexScripts: request.globalRegexScripts,
            presetRegexScripts: request.presetRegexScripts,
            depth: request.depth,
            isEdit: request.isEdit,
            placement: request.placement,
            replaceMacros: request.replaceMacros,
          },
        );
      },
      }));
    }
    if (isContributionEnabled(profile, "compat.state-reducer", "compat.sillytavern.state.mvu")) {
      scope.add(runtime.registerStateReducer({
      id: "compat.sillytavern.state.mvu",
      version: CONTRIBUTION_VERSION,
      initialize: initializeMvuFromCharacter,
      reduce: ({ text, currentState, signal }) => parseMvuMessage(text, currentState, signal),
      read: readNamespacedState,
      write: writeNamespacedState,
      notify(session, messageId) {
        notifyVariablesUpdated(projectSessionForLegacyBridge(session)!, messageId);
      },
      }));
    }
    if (isContributionEnabled(profile, "compat.world-info-resolver", "compat.sillytavern.world-info")) {
      scope.add(runtime.registerWorldInfoResolver({
        id: "compat.sillytavern.world-info",
        version: CONTRIBUTION_VERSION,
        resolve: resolveSillyTavernWorldInfo,
      }));
    }
    if (isContributionEnabled(profile, "compat.prompt-section", "compat.sillytavern.prompt.mvu-state")) {
      scope.add(runtime.registerPromptSection({
      id: "compat.sillytavern.prompt.mvu-state",
      version: CONTRIBUTION_VERSION,
      build({ character, chat, settings, hasVariableListEntry }) {
        if (!settings.enableScriptExecution || !hasCardScripts(character) || hasVariableListEntry) {
          return [];
        }
        const content = formatMvuVariablesForPrompt(readNamespacedState(chat), character);
        return content ? [{
          id: "mvu_variables",
          phase: "Context",
          type: "Context",
          priority: "High",
          mutable: true,
          title: "Variables State",
          content,
        }] : [];
      },
      }));
    }
    if (isContributionEnabled(profile, "compat.prompt-section", "compat.sillytavern.prompt.world-info")) {
      scope.add(runtime.registerPromptSection({
        id: "compat.sillytavern.prompt.world-info",
        version: CONTRIBUTION_VERSION,
        build({ character, chat, settings, triggeredLorebookEntries = [], variableScope }) {
          if (triggeredLorebookEntries.length === 0) return [];
          const variables = readNamespacedState(chat);
          const macroParams = {
            char: character.name,
            user: settings.userName || "user",
            description: character.description || "无",
            personality: character.personality || "无",
            scenario: character.scenario || "无",
            userPersona: settings.userInfo || "无",
            mes_example: character.mes_example || "",
            variables,
            // 世界书条目与预设区块共享同一份组装变量，保持与 ST 单次替换一致的可见性。
            variableScope,
          };
          const format = (entry: (typeof triggeredLorebookEntries)[number]): string => {
            const expanded = replacePromptMacros(entry.content, macroParams);
            // 对齐 ST world-info.js:5204-5207：宏展开后应用 WORLD_INFO(5) prompt 正则，空结果跳过。
            const regexDepth = entry.position === "in_chat" ? (entry.depth ?? 4) : undefined;
            const content = applySillyTavernRegexScripts(
              expanded,
              character,
              undefined,
              character.name,
              settings.userName || "user",
              "prompt",
              undefined,
              {
                globalRegexScripts: settings.globalRegexScripts,
                presetRegexScripts: settings.presetRegexScripts,
                depth: regexDepth,
                placement: RegexPlacement.WORLD_INFO,
              },
            );
            if (!content) return "";
            // 预设声明的 wi_format 与通用世界书路径保持同一口径（{0} 承载条目正文，回调避免 $ 展开）。
            const worldInfoFormat = settings.promptConfig?.worldInfoFormat;
            const formatted = worldInfoFormat && worldInfoFormat.trim()
              ? worldInfoFormat.replace(/\{0\}/g, () => content)
              : content;
            return entry.addMemo && entry.comment
              ? `[设定及备注: ${entry.comment}]\n${formatted}`
              : formatted;
          };
          return buildSillyTavernWorldInfoNodes(triggeredLorebookEntries, format);
        },
      }));
    }
    if (isContributionEnabled(profile, "compat.prompt-section", "compat.sillytavern.prompt.injection-prompts")) {
      scope.add(runtime.registerPromptSection({
        id: "compat.sillytavern.prompt.injection-prompts",
        version: CONTRIBUTION_VERSION,
        build: buildSillyTavernInjectionPromptSections,
      }));
    }
    if (isContributionEnabled(profile, "compat.renderer", renderer.id)) {
      scope.add(runtime.registerRenderer(renderer));
    }
  },
});

function isContributionEnabled(
  profile: { readonly contributionOrder: Readonly<Record<string, readonly string[]>> },
  slotId: string,
  contributionId: string,
): boolean {
  return profile.contributionOrder[slotId]?.includes(contributionId) === true;
}

function readNamespacedState(session: ChatSession): Record<string, unknown> {
  const namespaced = session.runtimePluginState?.[STATE_NAMESPACE];
  if (namespaced && typeof namespaced === "object" && !Array.isArray(namespaced)) {
    return namespaced as Record<string, unknown>;
  }
  const legacy = session.variables;
  return legacy && typeof legacy === "object" && !Array.isArray(legacy)
    ? legacy as Record<string, unknown>
    : {};
}

function writeNamespacedState(
  session: ChatSession,
  state: Record<string, unknown>,
): ChatSession {
  return {
    ...session,
    variables: undefined,
    runtimePluginState: {
      ...session.runtimePluginState,
      [STATE_NAMESPACE]: structuredClone(state),
    },
  };
}

function projectSessionForLegacyBridge(session: ChatSession | null): ChatSession | null {
  if (!session) return null;
  return {
    ...session,
    variables: structuredClone(readNamespacedState(session)),
  };
}

function normalizeSessionFromLegacyBridge(session: ChatSession): ChatSession {
  const state = session.variables;
  return state && typeof state === "object" && !Array.isArray(state)
    ? writeNamespacedState(session, state as Record<string, unknown>)
    : { ...session, variables: undefined };
}

function adaptBridgeParams(params: CompatibilityBridgeParams): CompatibilityBridgeParams {
  return {
    ...params,
    activeSession: projectSessionForLegacyBridge(params.activeSession),
    setSessions(update: CompatibilityStateUpdater<ChatSession[]>) {
      params.setSessions((previous) => {
        const projected = previous.map((session) => projectSessionForLegacyBridge(session)!);
        const next = typeof update === "function" ? update(projected) : update;
        return next.map(normalizeSessionFromLegacyBridge);
      });
    },
    saveSession(session) {
      return params.saveSession(normalizeSessionFromLegacyBridge(session));
    },
  };
}

function readBackgroundScripts(character: CharacterCard | null): CompatibilityBackgroundScript[] {
  const scripts = character?.extensions?.tavern_helper?.scripts;
  if (!Array.isArray(scripts)) return [];
  return scripts.flatMap((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const script = item as Record<string, unknown>;
    if (typeof script.content !== "string" || !script.content) return [];
    return [{
      id: typeof script.id === "string" && script.id ? script.id : `script-${index}`,
      name: typeof script.name === "string" && script.name ? script.name : "unnamed",
      content: script.content,
      enabled: script.enabled !== false,
    }];
  });
}
