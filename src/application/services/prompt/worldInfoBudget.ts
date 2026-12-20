import type { UserSettings } from "../../../types";
import { resolveWorldInfoBudgetChars } from "../../../domain/lorebookBudget";
import { resolveEffectiveContextWindow } from "./contextWindow";

/**
 * 世界书注入预算（字符）：按当前模型上下文窗口推导，语义对齐 SillyTavern 的
 * `world_info_budget`（默认占上下文 25%）。未知模型或未配置 `contextLimit` 时
 * 统一回退到保守 32k 窗口，避免被 `DEFAULT_CAPABILITIES` 的 200k 占位值放大。
 */
export function resolveWorldInfoBudgetForSettings(settings: UserSettings): number {
  return resolveWorldInfoBudgetChars(resolveEffectiveContextWindow(settings));
}
