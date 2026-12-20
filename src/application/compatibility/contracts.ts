import type { EffectDisposer, IKernelService } from "../../kernel/types";
import type {
  CharacterCard,
  ChatSession,
  CompatibilityScriptSecurityMode,
  CustomPromptBlock,
  CustomWorldbook,
  LorebookEntry,
  Message,
  UserSettings,
} from "../../types";
import type { PromptMarkerSlot } from "../../domain/prompts/promptAssemblyTypes";
import type { PromptNode } from "../services/prompt/types";
import type { PromptMacroVariableScope } from "../services/prompt/PromptMacroFormatter";
import type { LorebookAuditReport } from "../../domain/lorebookAudit";

export const SILLY_TAVERN_COMPATIBILITY_PLUGIN_ID = "mobile-tavern.sillytavern-compat";

export type CompatibilityTransformMode = "display" | "prompt" | "store";

export interface CompatibilityTransformRequest {
  readonly text: string;
  readonly character: CharacterCard | null;
  readonly mode: CompatibilityTransformMode;
  readonly isAiMessage?: boolean;
  readonly charName?: string;
  readonly userName?: string;
  readonly signal?: AbortSignal;
  readonly globalRegexScripts?: readonly unknown[];
  readonly presetRegexScripts?: readonly unknown[];
  readonly messageIndex?: number;
  readonly depth?: number;
  readonly isEdit?: boolean;
  readonly placement?: number;
  readonly enableLoopProtection?: boolean;
  readonly isStreamingLastMessage?: boolean;
  /** 可选扩展宏替换器，供兼容正则引擎在需要时调用。 */
  readonly replaceMacros?: (text: string, sanitize: boolean) => string;
}

export interface CompatibilityTransformDefinition {
  readonly id: string;
  readonly version: string;
  transform(request: CompatibilityTransformRequest): string;
}

export interface CompatibilityStateReducerDefinition {
  readonly id: string;
  readonly version: string;
  initialize(character: CharacterCard | null): Record<string, unknown>;
  reduce(request: {
    readonly text: string;
    readonly currentState: Record<string, unknown>;
    readonly signal?: AbortSignal;
  }): Record<string, unknown>;
  read(session: ChatSession): Record<string, unknown>;
  write(session: ChatSession, state: Record<string, unknown>): ChatSession;
  notify(session: ChatSession, messageId?: number): void;
}

export interface CompatibilityPromptSectionRequest {
  readonly character: CharacterCard;
  readonly chat: ChatSession;
  readonly settings: UserSettings;
  readonly hasVariableListEntry: boolean;
  readonly userInput?: string;
  readonly triggeredLorebookEntries?: readonly LorebookEntry[];
  /**
   * 本次提示词组装的变量宏工作集，供 `{{setvar}}`/`{{getvar}}` 在兼容区块之间共享；
   * 未提供时不解释变量宏。权威状态仍在会话变量命名空间，本对象不持久化。
   */
  readonly variableScope?: PromptMacroVariableScope;
}

export interface CompatibilityPromptSectionDefinition {
  readonly id: string;
  readonly version: string;
  build(request: CompatibilityPromptSectionRequest): readonly PromptNode[];
}

export interface WorldInfoTimedEffect {
  start: number;
  end: number;
  protected?: boolean;
}

export interface WorldInfoTimedState {
  sticky: Record<string, WorldInfoTimedEffect>;
  cooldown: Record<string, WorldInfoTimedEffect>;
  delayCounters?: Record<string, number>;
}

export interface WorldInfoGlobalScanData {
  readonly personaDescription?: string;
  readonly characterDescription?: string;
  readonly characterPersonality?: string;
  readonly characterDepthPrompt?: string;
  readonly scenario?: string;
  readonly creatorNotes?: string;
}

export interface CompatibilityWorldInfoResolverRequest {
  readonly messages: readonly Message[];
  readonly userInput: string;
  readonly entries: readonly LorebookEntry[];
  readonly maxRecursionDepth?: number;
  readonly recursive?: boolean;
  /**
   * 世界书注入预算（字符）。缺省时解析器按 SillyTavern 的 `world_info_budget`（上下文 25%）折算，
   * 调用方（PromptService）应传入按当前模型上下文窗口推导的值。
   */
  readonly budgetChars?: number;
  readonly timedState?: WorldInfoTimedState;
  readonly onUpdateTimedState?: (nextState: WorldInfoTimedState) => void;
  /** 关键词匹配前的宏展开函数（对齐 ST world-info.js:4915 substituteParams）。 */
  readonly substituteMacros?: (text: string) => string;
  /** 发言者名称，用于 world_info_include_names 与 characterFilter。 */
  readonly charName?: string;
  readonly userName?: string;
  /** 当前触发类型（normal/regenerate/continue 等），用于 triggers 过滤。 */
  readonly generationType?: string;
  /** 角色标签，用于 characterFilter.tags 过滤。 */
  readonly characterTags?: readonly string[];
  /** 可选全局扫描字段（matchPersonaDescription 等开关开启时纳入扫描）。 */
  readonly globalScanData?: WorldInfoGlobalScanData;
  readonly conditionContext?: {
    readonly variables?: Record<string, unknown>;
    readonly session?: Record<string, unknown>;
  };
  /**
   * 可选审计收集器：传入时解析器把命中原因与被预算裁掉的条目写入其中，
   * 用于「本轮提示词」面板展示；不传入时解析行为完全不变。
   */
  readonly audit?: LorebookAuditReport;
}

/** 由兼容插件解释来源格式的 World Info 语义，通用 Prompt 层只消费结果。 */
export interface CompatibilityWorldInfoResolverDefinition {
  readonly id: string;
  readonly version: string;
  resolve(request: CompatibilityWorldInfoResolverRequest): readonly LorebookEntry[];
}

/**
 * 兼容插件的上下文来源扩展点。
 *
 * ⚠️ 死缝（2026-10-05 核实）：`readContextSources` 全仓**没有任何生产调用者**，只有接口、实现与测试。
 * MVU 状态实际是通过 `compat.sillytavern.prompt.mvu-state` 这个 **prompt-section** 贡献进入提示词的。
 *
 * 因此：**禁止把它接成第二条上下文路径**。通用推送式上下文的唯一落点是
 * [通用上下文来源缝设计](../../../docs/agents/context_source_seam_design.md)；本类型保留仅因
 * 删除它需要同时改 Profile 贡献声明与架构守卫口径，属于有清理窗口时再做的整理工作。
 */
export interface CompatibilityContextSourceDefinition {
  readonly id: string;
  readonly version: string;
  read(session: ChatSession): unknown;
}

export interface CompatibilityCodecDefinition {
  readonly id: string;
  readonly version: string;
  readonly format: string;
  /**
   * 可选：把来源格式的私有 Prompt 候选列表收口为应用内部传统 Prompt 块。
   *
   * 顺序容器、角色别名与候选库语义只能由解释该来源格式的 Codec 判定；通用用例只消费结果，
   * 不反向识别来源生态字段（见 `COMPAT-DATA` 与 sillytavern_compat.md 第 5 节）。
   * 未实现该能力的 Codec 必须让调用方安全降级为空列表。
   */
  readPresetPrompts?(input: unknown): readonly CustomPromptBlock[];
  /**
   * 可选：把已导入的 Prompt 块映射到通用语义槽位（兼容尚未携带 `markerSlot` 的旧预设）。
   */
  resolvePromptMarkerSlot?(
    block: Pick<CustomPromptBlock, "marker" | "markerSlot" | "identifier" | "id">,
  ): PromptMarkerSlot | undefined;
}

export interface CompatibilityBackgroundScript {
  readonly id: string;
  readonly name: string;
  readonly content: string;
  readonly enabled: boolean;
}

export type CompatibilityStateUpdater<TValue> =
  TValue | ((previous: TValue) => TValue);

export interface CompatibilityBridgeParams {
  activeCharacter: CharacterCard | null;
  activeSession: ChatSession | null;
  characters?: CharacterCard[];
  setSessions(update: CompatibilityStateUpdater<ChatSession[]>): void;
  saveSession(session: ChatSession): Promise<void>;
  setCharacters(update: CompatibilityStateUpdater<CharacterCard[]>): void;
  saveCharacter(character: CharacterCard): Promise<void>;
  globalLorebook?: LorebookEntry[];
  saveGlobalLorebook?: (entries: LorebookEntry[]) => Promise<void>;
  customWorldbooks?: Record<string, CustomWorldbook>;
  updateCustomWorldbooks?: (
    update: CompatibilityStateUpdater<Record<string, CustomWorldbook>>,
  ) => Promise<void> | void;
  settings: UserSettings;
  updateSettings(update: CompatibilityStateUpdater<UserSettings>): void;
  /** 返回 false 表示被前置校验拒绝（消息未落库）。 */
  handleSendMessage(text: string): Promise<boolean>;
}

export interface CompatibilityGenerationState {
  readonly isSending: boolean;
  readonly streamingMessageId: string | null;
}

export interface CompatibilityIframePolicy {
  readonly isolated: boolean;
  readonly sandbox: string;
}

export type CompatibilityGenerationStateUpdate = Partial<CompatibilityGenerationState>;

export interface CompatibilityRendererDefinition {
  readonly id: string;
  readonly version: string;
  initializeGlobals(): void;
  areRuntimeLibrariesReady(securityMode: CompatibilityScriptSecurityMode): boolean;
  hasCardScripts(character: CharacterCard | null): boolean;
  listBackgroundScripts(character: CharacterCard | null): CompatibilityBackgroundScript[];
  getIframePolicy(securityMode: CompatibilityScriptSecurityMode): CompatibilityIframePolicy;
  createScriptIframeSrcDoc(
    content: string,
    scriptId: string,
    loopProtection: boolean,
    securityMode: CompatibilityScriptSecurityMode,
  ): string;
  createMessageIframeSrcDoc(
    content: string,
    messageId: number | undefined,
    loopProtection: boolean,
    securityMode: CompatibilityScriptSecurityMode,
  ): string;
  initializeBridge(params: CompatibilityBridgeParams): void;
  updateBridge(
    params: Partial<
      Pick<
        CompatibilityBridgeParams,
        "activeCharacter" | "activeSession" | "characters" | "globalLorebook" | "customWorldbooks" | "settings"
      >
    >,
  ): void;
  getBridgeParams(): CompatibilityBridgeParams | null;
  getGenerationState(): CompatibilityGenerationState;
  setGenerationState(update: CompatibilityGenerationStateUpdate): void;
  cleanBridge(): void;
  /**
   * 清理卡片脚本留在**父页面**的 DOM 残留，返回清理数量（可选能力）。
   *
   * 角色卡脚本（状态栏 / 前端 HUD）常把节点直接挂到父页面 document.body，
   * iframe 销毁不会带走它们；通用消费者只能经本契约调用，不得直接依赖生态实现。
   */
  purgeDomResidue?(): number;
  /**
   * 启动"父页面 DOM 残留"记录，返回停止并回收的函数（可选能力）。
   *
   * 覆盖没有 id/class 的注入节点（角色卡 HUD 等），由生态实现内部实现，
   * 通用消费者不得直接依赖具体实现。
   */
  startDomResidueGuard?(): () => number;
}

export interface CompatibilityRuntimeDiagnostics {
  readonly codecs: readonly string[];
  readonly promptSections: readonly string[];
  readonly contextSources: readonly string[];
  readonly transforms: readonly string[];
  readonly stateReducers: readonly string[];
  readonly worldInfoResolvers: readonly string[];
  readonly renderers: readonly string[];
}

export interface ICompatibilityRuntimeService extends IKernelService {
  registerCodec(definition: CompatibilityCodecDefinition): EffectDisposer;
  registerPromptSection(definition: CompatibilityPromptSectionDefinition): EffectDisposer;
  registerContextSource(definition: CompatibilityContextSourceDefinition): EffectDisposer;
  registerTransform(definition: CompatibilityTransformDefinition): EffectDisposer;
  registerStateReducer(definition: CompatibilityStateReducerDefinition): EffectDisposer;
  registerWorldInfoResolver(definition: CompatibilityWorldInfoResolverDefinition): EffectDisposer;
  registerRenderer(definition: CompatibilityRendererDefinition): EffectDisposer;
  transformText(request: CompatibilityTransformRequest): string;
  initializeState(character: CharacterCard | null): Record<string, unknown>;
  reduceState(
    text: string,
    currentState: Record<string, unknown>,
    signal?: AbortSignal,
  ): Record<string, unknown>;
  readState(session: ChatSession): Record<string, unknown>;
  writeState(session: ChatSession, state: Record<string, unknown>): ChatSession;
  notifyStateChanged(session: ChatSession, messageId?: number): void;
  buildPromptSections(request: CompatibilityPromptSectionRequest): PromptNode[];
  getWorldInfoResolver(): CompatibilityWorldInfoResolverDefinition | null;
  readContextSources(session: ChatSession): Readonly<Record<string, unknown>>;
  getCodec(format: string): CompatibilityCodecDefinition | null;
  getRenderer(): CompatibilityRendererDefinition | null;
  getDiagnostics(): CompatibilityRuntimeDiagnostics;
  isEnabled(): boolean;
}
