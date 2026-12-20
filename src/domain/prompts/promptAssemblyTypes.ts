/**
 * Prompt 组装期共用的中立类型。
 *
 * 这里只描述"发给模型的请求消息"与"组装诊断"两类形状，不承载任何来源生态语义。
 * （自由编排时期的 `PromptComposition*` 类型随编排路径一起删除，通用部分收敛到本文件。）
 */

export type PromptMessageRole = "system" | "user" | "assistant";

/**
 * 提示词编排中的通用语义槽位。
 *
 * 由来源格式 Codec 把各自生态的 marker 标识映射为本中立枚举；
 * 通用 Prompt 管线只识别本枚举，不反向识别特定来源的 identifier（见 `COMPAT-DATA`）。
 */
export type PromptMarkerSlot =
  | "world_info_before"
  | "world_info_after"
  | "user_persona"
  | "char_description"
  | "char_personality"
  | "scenario"
  | "dialogue_examples"
  | "chat_history";

export interface PromptMessage {
  id?: string;
  role: PromptMessageRole;
  name?: string;
  content: string;
}

export type PromptDiagnosticLevel = "info" | "warning" | "error";

/** 导入/导出与组装过程的可读诊断条目。 */
export interface PromptDiagnostic {
  level: PromptDiagnosticLevel;
  code: string;
  message: string;
}

/** 兼容操作的诊断汇总：两类都只用于展示与排障。 */
export interface CompatibilityReport {
  warnings: PromptDiagnostic[];
  errors: PromptDiagnostic[];
}

/** 组装轨迹条目；传统路径当前只产出空数组，形状保留给审计消费方。 */
export interface PromptAssemblyTrace {
  id: string;
  label?: string;
  detail?: string;
}
