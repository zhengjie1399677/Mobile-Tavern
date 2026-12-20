# SillyTavern 1.19.0 兼容性审计与修复记录（2026-12-19）

> 对照本地参考仓库 `E:\SillyTavern`（版本 `1.19.0`）逐域梳理 Mobile Tavern 当前兼容性缺口，并按批次推进修复与回归验证。
> 涉及生态原则与刻意收窄边界，仍以 [sillytavern_compat.md](../agents/sillytavern_compat.md) 与 [TODO.md](../../TODO.md) 为权威来源。

## 一、修复与进度总览

### P0：运行期行为错乱或静默失效

- [x] **P0-1：`post_history_instructions` 与预设 `postHistoryPrompt`/`usePostHistory` 未注入**
  - 已修复：在 `PresetPromptCompatibility.ts` 新增 `buildPostHistoryInjectionNodes`，预设 `usePostHistory === true` 时按 `in_chat`（`depth: 0`、`role: "system"`、`order: -100`）注入 `postHistoryPrompt`；未被预设 `forbid_overrides` 禁止时由角色卡 `post_history_instructions` 覆盖，不硬编码任何默认提示词。
- [x] **P0-2：世界书 `sticky` / `cooldown` 跨轮状态未持久化**
  - 已修复：保持组装期不直接写库（遵守 `STATE-AUTHORITY`），由 `promptWorldInfo.ts` 收集 `onUpdateTimedState` 随 `PromptAssemblyResult.timedWorldInfoUpdate` 透出，并在 `chatTurnExecution.ts` 并入 `workingSession.runtimePluginState["mobile-tavern.sillytavern-compat"].timedWorldInfo` 随本轮事务落库。
- [x] **P0-3：世界书递归语义与 ST 1.19.0 相反**
  - 对照：`E:\SillyTavern\public\scripts\world-info.js:4755, 4860-4873, 5080`。
  - 已修复：`delay_until_recursion` 支持布尔 `true` 等价于等级 `1`，非递归阶段（`pass === 1`）抑制带延迟的非 sticky 条目，递归阶段按延迟等级递增放行；`contributesToRecursion` 仅判断 `preventRecursion`，不再被 `exclude_recursion` 误阻断。
- [x] **P0-4：PNG 角色卡忽略 `ccv3` chunk 且导出信封不规范**
  - 对照：`E:\SillyTavern\src\character-card-parser.js:28-39, 64-74`。
  - 已修复：`cardParser.ts` 读取时 `ccv3` 优先于 `chara`；导出时先剥离源 PNG 的旧 `chara`/`ccv3` chunk，再同时写出标准 CCv2 `chara`（`spec: "chara_card_v2"`, `spec_version: "2.0"`）与 CCv3 `ccv3`（`spec: "chara_card_v3"`, `spec_version: "3.0"`）。
- [x] **P0-5：正则执行顺序与默认 `substituteRegex` 与 ST 1.19.0 相反**
  - 对照：`E:\SillyTavern\public\scripts\extensions\regex\engine.js:11-16, 98-99, 398-408`。
  - 已修复：`mvuParser.ts` 改为 `global(0) → character(1) → preset(2)`；`regexEngine.ts` 在 `substituteRegex` 缺省或未知时默认 `NONE`（不替换宏）。
- [x] **P0-6：`in_chat` 注入 `order` 符号冲突且 `depth` 基线混入 `presetRoleMessages`**
  - 已修复：预设 `in_chat`、世界书 `@Depth` 与 `depth_prompt`/`author_note` 统一采用 `-order` 升序插入（高 ST `order` 优先），世界书按 `(depth, role, order)` 分组不再丢失同 depth 不同 order；`applyInChatPromptNodes` 增加 `minInsertIndex`（传 `1 + presetRoleMessages.length`），防止插进 `presetRoleMessages` 中间。

### P1：明显功能缺口与字段丢真

- [x] **P1-1：正则作用范围与宏能力不全**
  - 已修复：补齐世界书（`RegexPlacement.WORLD_INFO = 5`，宏展开后、空串跳过，对齐 ST `world-info.js:5204-5207`）与思维链渲染（`ReasoningBlock.tsx`，`placement: 6`）正则；`DatabaseService` / `ScriptService` `mode: "store"` 补齐 `isAiMessage`、`charName`、`depth`；`minDepth = -1` 对齐 ST `engine.js:363`；`regexEngine` 支持可选 `replaceMacros` 回调。
  - 残余备注：`DatabaseService` 与 `ScriptService` 当前不直接持有 `UserSettings`，`store` 阶段暂只执行角色卡正则，未合并全局/预设正则。
- [x] **P1-2：世界书匹配、插入位置（含 `outlet`）与 `wi_format` 缺陷**
  - 已修复：关键词匹配前支持宏替换（`substituteMacros`）；非 `useRegex` 条目也识别 `/pattern/flags`；`scanDepth === 0` 仍扫描递归缓冲与全局字段；补齐 `matchWholeWords`、`includeNames`、`@@activate` / `@@dont_activate`、6 项全局扫描开关、`triggers`、`characterFilter`、`group` / `groupOverride` / `groupWeight` / `useGroupScoring`（确定性裁决避免抖动）；保留 `an_top`/`an_bottom`/`em_top`/`em_bottom`/`outlet(7)` 节点并经通用 `position: "outlet"` + `{{outlet::name}}` 展开（不反向污染 `PromptService`）；`wi_format` 改用回调 `() => content` 避免 `$&`/`$$` 误展开。
  - 残余备注：世界书预算仍按字符折算（`lorebookBudget.ts`），纯中文与 ST token 计量存在偏差，待后续评估。
- [x] **P1-3：角色卡导入导出字段不对称**
  - 已修复：导出回写 `visualSettings.enableAsteriskFormatting` 与 `expressions`；导出 `character_book.entries[]` 保留 `2/3/5/6/7` 位置编号，并同步 `order`、`insertion_order` 与 `extensions` 内的 `role`/`sticky`/`cooldown`/`delay`/`exclude_recursion`/`prevent_recursion`/`delay_until_recursion`。
  - 残余备注：`group_only_greetings` 与 `extensions.world` 在 `sourceMetadata` 中保真往返，尚未做独立 UI 或外部世界书自动加载。
- [x] **P1-4：预设 `forbid_overrides` 与 `marker` 语义**
  - 已修复：消费 `forbid_overrides` 控制角色卡 `system_prompt` 与 `post_history_instructions` 是否可覆写预设；过滤空的 `marker: true` 区块避免多余空行。
  - 残余备注：完整按 `prompt_order` 重排四大固定层（Engine/Context/Generation/OutputExample）属架构级变更，需单独设计，暂不破坏既有四层契约。
- [x] **P1-5：宏系统扩展（对齐 ST 1.19.0 `public/scripts/macros/definitions/`）**
  - 已修复：新增 `PromptMacroBuiltins.ts` 并接入 `PromptMacroFormatter.ts`，实现控制/排版（`space`/`newline`/`noop`/`//`/`trim`/`reverse`/`if`/`else`/`outlet`）、随机/跑团（`random`/`pick`/`roll`）、时间日期（`time`/`date`/`weekday`/`isotime`/`isodate`/`datetimeformat`/`idleDuration`/`timeDiff`）、聊天与环境（`lastMessage`/`lastMessageId`/`lastUserMessage`/`lastCharMessage`/`lastSwipeId`/`currentSwipeId`/`input`/`allChatRange`/`model`/`charVersion`/`charFirstMessage`/`charCreatorNotes`/`charDepthPrompt`/`maxPrompt`/`maxContext`/`maxResponse`/`group`/`charIfNotGroup`/`isMobile`/`original`），以及单次组装内左到右单次求值的变量宏扩展（`addvar`/`incvar`/`decvar`/`hasvar`/`varexists`/`deletevar`/`flushvar`/`setvarkey`/`setvarindex`/`getvarkey`/`getvarindex`）。
  - 残余备注：聊天变量跨轮持久化与全局 `globalvar` 存储归属仍属待产品决策项，维持 `sillytavern_compat.md` 第 5 节单次组装边界。

## 二、刻意收窄与非 Bug 边界（不在本次改动范围）

- 隔离 iframe 仅暴露 `getVariables` / `replaceVariables` / `updateVariablesWith`（`sillytavern_compat.md` 第 6 节安全边界）。
- `custom_prompt_post_processing` 中 `strict` 的占位提示词不硬编码（`COMPAT-DATA`）。
- 预设级 `tavern_helper.scripts` / SPreset 条件脚本 / `continue_prefill` / `assistant_impersonation` / `use_sysprompt` / `n > 1` / `openai_max_context`（`TODO.md` 已登记暂不解释）。
- 第三方扩展生态（`JS-Slash-Runner`、`ST-BaiBai-Book`、`st-memory-enhancement`、`noass`、`st-chatu8` 等）。

## 三、验证记录

- `npx vitest run tests/vitest/sillyTavernRegexCompatibility.test.ts tests/vitest/sillyTavernRegexEngine.test.ts tests/vitest/promptRegexDepth.test.ts tests/vitest/formattedTextRegexGating.test.tsx`：4 files / 21 tests 通过。
- `npx vitest run`（11 个既有兼容相关文件）：11/11 文件（81 tests）通过。
- `npx vitest run tests/vitest/sillyTavernCompatBatch.test.ts tests/vitest/promptMacroVariables.test.ts tests/vitest/cardParserCcv3.test.ts`：3 files / 26 tests 通过。
- `npm run lint`（`tsc --noEmit`）：0 errors。
- `npx eslint`（26 个本次改动/新增 TS/TSX 文件）：0 errors（154 warnings，主要为既有风格的函数类型参数 `no-unused-vars` 与 `cardParser.ts` 既有 `any`）。
- `testArchitectureBoundaries()`：`✔ 内核架构边界守卫通过`。
- `testPngCardParser()`：`✔ PNG Metadata injection and roundtrip parsing verified!`。
- `testPromptServiceIntegration()`：`✔ Prompt Service integration with Prompt Runtime v2.0 verified!`。
- 文件行数检查：`PromptService.ts` 715 行、`cardParser.ts` 900 行、`worldInfoResolver.ts` 546 行、`sillyTavernCompatibilityRuntimePlugin.ts` 717 行、`PromptMacroBuiltins.ts` 397 行、`PromptHistoryFormatter.ts` 145 行、`PromptNonRoleplayAssembly.ts` 162 行、`MessageBubble.tsx` 843 行（均 ≤ 1000 行）。

## 四、后续残余收尾与全量验证（2026-12-19 补记）

- **上下文窗口兜底统一**：新增 `contextWindow.ts`（`resolveEffectiveContextWindow`），将 `worldInfoBudget.ts`、`PromptMemorySection.ts`、`PromptCompiler.ts`、`PromptService.ts` 统一对齐为「配置正有限 `contextLimit` → 已知模型能力表 → 保守 `32000`」，避免未知模型/第三方中转站被 `DEFAULT_CAPABILITIES` 的 200k 放大；`PromptCompiler` 同时复用 `estimatePromptTokens`。
  - 未改项说明：`lorebookBudget.ts` 的 `resolveWorldInfoBudgetChars` 契约仍受 `lorebookBudgetAndYamlGlobal.test.ts` 锁定（`resolveWorldInfoBudgetChars(32_768) === 32_768`），转为按 token 计量属于契约变更，需单独设计。
- **记忆审计与编译结果对齐**：`PromptCompiler` 新增 `compileWithReport`（`compile` 保持兼容委托），`PromptAuditSnapshot.prompt` 新增可选 `droppedSectionIds`，`PromptAuditSections.ts` 新增 `buildPromptAuditSectionsFromNodes`；`MemoryAudit.ts` 支持可选 `compiledSectionIds`/`droppedSectionIds`（缺省兼容旧口径），并在 `chatTurnExecution.ts` 按直连模式/真实编译分区透传。
- **`PromptService.ts` 瘦身**：抽离 `PromptHistoryFormatter.ts` 与 `PromptNonRoleplayAssembly.ts`，从 980 行降至 715 行，同时消除角色扮演/非角色扮演历史消息格式化重复逻辑。
- **回归修复**：全量 Vitest 暴露 `tests/vitest/sillyTavernWorldInfoPromptNodes.test.ts` 仍断言旧版 P0-6 前行为（无 `:${order}` 后缀、不同 order 合并成单节点）。对照 `E:\SillyTavern\public\scripts\world-info.js:88, 2160`（`b.order - a.order`）确认实现正确，已更新该测试断言。
- **全量验证结果**：
  - `npm run lint`（`tsc --noEmit`）：0 errors（修复了 `PromptNonRoleplayAssembly.ts` 的 `PresetInChatNode[]` 类型）。
  - `npm run lint:all`（`eslint . --quiet`）：0 errors。
  - `npm run check:i18n`：全部通过（1240 引用 / 1518 key × 8 语言）。
  - `npm run build`（`build:examples` + `vite build` + `build:server`）：通过。
  - 定向测试（6 文件 / 36 用例）及 `sillyTavernWorldInfoPromptNodes.test.ts`（1 文件 / 4 用例）：全部通过。
  - `npm test`：83/85 系统套件通过（含 `testArchitectureBoundaries`）；Vitest 在更新 `sillyTavernWorldInfoPromptNodes.test.ts` 前为 231/233 文件（1662/1665 用例）通过，该 2 项旧断言已修复复测通过；唯一未通过项为 `#1 testSsrfGuard`（无网环境下 `getaddrinfo ENOTFOUND github.com`）。
