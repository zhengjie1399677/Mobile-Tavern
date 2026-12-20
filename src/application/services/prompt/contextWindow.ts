import type { UserSettings } from "../../../types";
import { ModelCapabilityRegistry } from "../llmCompatibility";

/** 模型上下文窗口未知时的保守默认值（与世界书、剧情摘要的 32k 默认值对齐）。 */
export const DEFAULT_FALLBACK_CONTEXT_WINDOW = 32000;

/**
 * 解析当前生效的上下文窗口（token）：
 * 优先使用用户配置的正有限 `contextLimit`，其次查已知模型能力表；
 * 未知模型或第三方中转站统一回退到保守默认值，避免被 `DEFAULT_CAPABILITIES`
 * 的 200k 占位值无端放大预算与裁剪阈值。
 */
export function resolveEffectiveContextWindow(
  settings: UserSettings,
  fallback: number = DEFAULT_FALLBACK_CONTEXT_WINDOW,
): number {
  const configuredLimit = settings.api?.contextLimit;
  if (typeof configuredLimit === "number" && Number.isFinite(configuredLimit) && configuredLimit > 0) {
    return configuredLimit;
  }
  const presetLimit = settings.promptConfig?.maxContext;
  if (typeof presetLimit === "number" && Number.isFinite(presetLimit) && presetLimit > 0) {
    return presetLimit;
  }
  const known = ModelCapabilityRegistry.getKnownContextWindow(
    (settings.api?.modelName || "").toLowerCase(),
    settings.api?.baseUrl,
  );
  return known ?? fallback;
}
