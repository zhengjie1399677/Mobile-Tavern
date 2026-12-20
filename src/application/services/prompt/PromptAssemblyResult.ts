import type {
  PromptMessage,
  PromptAssemblyTrace,
  PromptDiagnostic,
} from "../../../domain/prompts/promptAssemblyTypes";
import type { PromptRequestShapingReport } from "./PromptRequestShaper";
import type { PromptAuditSnapshot } from "../../../domain/promptAudit";
import type { WorldInfoTimedState } from "../../compatibility/contracts";
import type { PromptMacroVariableMutations } from "./PromptMacroFormatter";

/** Provider 投影前唯一权威的 Prompt 消息包。 */
export interface PromptEnvelope {
  version: 1;
  messages: PromptMessage[];
  diagnostics: PromptDiagnostic[];
  traces: PromptAssemblyTrace[];
  stopSequences?: string[];
  requestShaping: PromptRequestShapingReport;
}

/**
 * PromptService 过渡期返回类型。
 * `messages` 是唯一权威；其余三项仅供旧预览与审计调用方读取，不得再用于组装请求。
 */
export interface PromptAssemblyResult {
  version: 1;
  systemInstruction: string;
  history: Array<{
    role: "model" | "user" | "assistant";
    name?: string;
    content: string;
  }>;
  dynamicInstruction: string;
  userInput?: string;
  messages: PromptEnvelope["messages"];
  diagnostics: PromptEnvelope["diagnostics"];
  traces: PromptEnvelope["traces"];
  stopSequences?: string[];
  requestShaping: PromptRequestShapingReport;
  /**
   * 本轮组装审计：世界书命中原因、预算裁剪与各分区尺寸。
   * 仅供「本轮提示词」面板展示，不参与请求投影，也不写入会话持久化数据。
   */
  audit?: PromptAuditSnapshot;
  /**
   * 兼容世界书本次计算后的 sticky / cooldown 状态快照。
   * 组装期不直接写库；调用方（真实发送/重生成）负责并入会话命名空间。
   */
  timedWorldInfoUpdate?: WorldInfoTimedState;
  /**
   * 变量宏（{{setvar}} / {{addvar}} / {{incvar}} / {{decvar}} 等）本轮产生的变更。
   * 组装期不直接写库；调用方（真实发送/重生成）负责并入会话命名空间（runtimePluginState）。
   */
  macroVariableMutations?: PromptMacroVariableMutations;
}
