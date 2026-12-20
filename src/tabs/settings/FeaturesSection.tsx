import { useState } from "react";
import { ChevronDown, Globe } from "lucide-react";
import { Button } from "@/src/components/ui/button";
import {
  Card,
  CardHeader,
  CardContent,
  CardDescription,
} from "@/src/components/ui/card";
import { Input } from "@/src/components/ui/input";
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "@/src/components/ui/accordion";
import { Textarea } from "@/src/components/ui/textarea";
import { DEFAULT_SETTINGS } from "../../hooks/useSettings";
import type { UnifiedAppContextProps } from "../../UnifiedAppContext";
import { useTranslation } from "../../contexts/LanguageContext";
import SettingsSelect from "./SettingsSelect";
import SettingsToggleRow from "./SettingsToggleRow";

export type FeaturesSectionProps = Pick<UnifiedAppContextProps, "settings" | "updateSettings">;

const DEFAULT_EXPRESSION_TRIGGERS = {
  joy: "笑了|微笑|开心|😊|smile|joy|happy",
  happy: "笑了|微笑|开心|😊|smile|joy|happy",
  smile: "笑了|微笑|开心|😊|smile|joy|happy",
  sadness: "哭|流泪|伤心|😢|cry|sad",
  sad: "哭|流泪|伤心|😢|cry|sad",
  cry: "哭|流泪|伤心|😢|cry|sad",
  anger: "生气|愤怒|😡|angry|rage",
  angry: "生气|愤怒|😡|angry|rage",
  rage: "生气|愤怒|😡|angry|rage",
  blush: "脸红|害羞|😳|blush|shy",
  shy: "脸红|害羞|😳|blush|shy",
} as const;

const EXPRESSION_ITEMS = [
  { k: "joy", n: "狂喜 (Joy)" },
  { k: "happy", n: "开心 (Happy)" },
  { k: "smile", n: "微笑 (Smile)" },
  { k: "sadness", n: "悲伤 (Sadness)" },
  { k: "sad", n: "伤心 (Sad)" },
  { k: "cry", n: "流泪 (Cry)" },
  { k: "anger", n: "发怒 (Anger)" },
  { k: "angry", n: "生气 (Angry)" },
  { k: "rage", n: "暴怒 (Rage)" },
  { k: "blush", n: "羞涩 (Blush)" },
  { k: "shy", n: "害羞 (Shy)" },
] as const;

export default function FeaturesSection({
  settings,
  updateSettings,
}: FeaturesSectionProps) {
  const { language, changeLanguage, t } = useTranslation();
  const [showExpressionDictionary, setShowExpressionDictionary] = useState(false);

  return (
    <div className="space-y-3">
      {/* 1. 多语言设置 */}
      <Card className="settings-feature-card glass-panel shadow-sm">
        <CardContent className="p-3 space-y-2.5">
          <div className="flex items-center gap-2 pb-1.5 border-b border-border/50 select-none">
            <Globe className="w-4 h-4 text-primary" />
            <span className="text-xs sm:text-[13px] font-semibold text-foreground tracking-wide">
              {t("lang.section_title")}
            </span>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="space-y-0.5 max-w-lg">
              <label className="text-xs font-semibold text-foreground">
                {t("lang.select_label")}
              </label>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                {t("lang.select_desc")}
              </p>
            </div>
            <SettingsSelect
              value={language}
              onValueChange={changeLanguage}
              ariaLabel={t("lang.select_label")}
              className="shrink-0 sm:w-48"
              options={[
                { value: "zh-CN", label: "简体中文 (Simplified Chinese)" },
                { value: "zh-TW", label: "繁體中文 (Traditional Chinese)" },
                { value: "en", label: "English" },
                { value: "ja", label: "日本語 (Japanese)" },
                { value: "ru", label: "Русский (Russian)" },
                { value: "es", label: "Español (Spanish)" },
              ]}
            />
          </div>
        </CardContent>
      </Card>

      {/* 2. 功能开关（统一复用 SettingsToggleRow，消除魔法字号与不一致开关） */}
      <Card className="settings-feature-card glass-panel shadow-sm">
        <CardContent className="space-y-4 p-3.5">
          <div className="space-y-2">
            <p className="ui-section-eyebrow px-0.5">{t("features.cat_rendering")}</p>
            <div className="space-y-2">
              <SettingsToggleRow
                label={t("features.html_rendering")}
                description={t("features.html_rendering_desc")}
                checked={settings.enableHtmlRendering || false}
                onCheckedChange={(val) =>
                  updateSettings({ ...settings, enableHtmlRendering: val })
                }
              />

              <SettingsToggleRow
                label={t("features.js_execution")}
                description={t("features.js_execution_desc")}
                checked={settings.enableScriptExecution || false}
                onCheckedChange={(val) =>
                  updateSettings({ ...settings, enableScriptExecution: val })
                }
              />

              {settings.enableScriptExecution && (
                <div className="space-y-2 pl-3 border-l-2 border-primary/30 animate-in slide-in-from-top-1 duration-200">
                  <SettingsToggleRow
                    label={t("features.trusted_script_mode")}
                    description={t("features.trusted_script_mode_desc")}
                    checked={settings.scriptSecurityMode === "trusted"}
                    tone="warning"
                    onCheckedChange={(val) =>
                      updateSettings({
                        ...settings,
                        scriptSecurityMode: val ? "trusted" : "isolated",
                      })
                    }
                  />
                  <SettingsToggleRow
                    label={t("features.loop_protection")}
                    description={t("features.loop_protection_desc")}
                    checked={settings.enableLoopProtection !== false}
                    onCheckedChange={(val) =>
                      updateSettings({ ...settings, enableLoopProtection: val })
                    }
                  />
                </div>
              )}

              <SettingsToggleRow
                label={t("features.ambient_glow")}
                description={t("features.ambient_glow_desc")}
                badge={t("features.ambient_glow_experimental")}
                tone="warning"
                checked={settings.enableEmotionAmbientGlow || false}
                onCheckedChange={(val) =>
                  updateSettings({ ...settings, enableEmotionAmbientGlow: val })
                }
              />

              <SettingsToggleRow
                label="悬浮角色助手"
                description="在非聊天页显示当前角色的悬浮立绘，实时同步情绪与聊天气泡。单击跳转聊天，长按打开快捷菜单，可拖拽到屏幕边缘。"
                badge="实验性"
                tone="warning"
                checked={settings.enableFloatingCharacter || false}
                onCheckedChange={(val) =>
                  updateSettings({ ...settings, enableFloatingCharacter: val })
                }
              />

              <SettingsToggleRow
                label={t("features.reasoning_display")}
                description={t("features.reasoning_display_desc")}
                checked={settings.enableReasoningContentDisplay !== false}
                onCheckedChange={(val) =>
                  updateSettings({ ...settings, enableReasoningContentDisplay: val })
                }
              />

              <SettingsToggleRow
                label={t("features.message_queue")}
                description={t("features.message_queue_desc")}
                badge={t("features.message_queue_plugin")}
                tone="warning"
                checked={settings.enableMultiMessageQueue || false}
                onCheckedChange={(val) =>
                  updateSettings({ ...settings, enableMultiMessageQueue: val })
                }
              />

              <SettingsToggleRow
                label={t("features.asterisk_formatting")}
                description={t("features.asterisk_formatting_desc")}
                checked={settings.enableAsteriskFormatting || false}
                onCheckedChange={(val) =>
                  updateSettings({ ...settings, enableAsteriskFormatting: val })
                }
              />

              <SettingsToggleRow
                label={t("features.bison_mode")}
                description={t("features.bison_mode_desc")}
                badge={`${t("features.ambient_glow_experimental")} · ${t("features.bison_mode_token_warning")}`}
                tone="danger"
                hint={t("features.bison_mode_warning")}
                hintTone="danger"
                checked={settings.enableBisonMode || false}
                onCheckedChange={(val) =>
                  updateSettings({ ...settings, enableBisonMode: val })
                }
              />

              {settings.enableBisonMode && (
                <div className="bg-muted/20 p-2.5 rounded-xl border border-border/40 space-y-1.5 animate-in fade-in duration-200">
                  <Accordion className="w-full">
                    <AccordionItem value="bison-prompt-accordion" className="border-none">
                      <AccordionTrigger className="py-1 hover:no-underline hover:opacity-80 transition justify-between flex w-full">
                        <span className="text-[11px] font-semibold text-muted-foreground">
                          {t("features.bison_mode_prompt_title")}
                        </span>
                      </AccordionTrigger>
                      <AccordionContent className="pt-1.5 pb-0 space-y-1.5">
                        <Textarea
                          value={settings.bisonModePrompt || ""}
                          onChange={(e) =>
                            updateSettings({ ...settings, bisonModePrompt: e.target.value })
                          }
                          className="text-xs bg-input/50 min-h-[100px] leading-relaxed font-sans"
                          placeholder="..."
                        />
                        <div className="flex justify-end">
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            className="text-primary"
                            onClick={() =>
                              updateSettings({
                                ...settings,
                                bisonModePrompt: DEFAULT_SETTINGS.bisonModePrompt || "",
                              })
                            }
                          >
                            {t("features.reset_default")}
                          </Button>
                        </div>
                      </AccordionContent>
                    </AccordionItem>
                  </Accordion>
                </div>
              )}
            </div>
          </div>

          <div className="space-y-2 pt-1 border-t border-border/40">
            <p className="ui-section-eyebrow px-0.5">提示词注入与生成协议</p>
            <div className="space-y-2">
              <SettingsToggleRow
                label={t("features.reply_suggestions")}
                description={t("features.reply_suggestions_desc")}
                badge={t("features.ambient_glow_experimental")}
                tone="warning"
                checked={settings.enableReplySuggestions || false}
                onCheckedChange={(val) =>
                  updateSettings({ ...settings, enableReplySuggestions: val })
                }
              />

              {settings.enableReplySuggestions && (
                <div className="space-y-2 bg-muted/20 p-2.5 rounded-xl border border-border/40 animate-in fade-in duration-200">
                  <div className="flex justify-between items-center pb-2 border-b border-border/30 gap-2 flex-wrap">
                    <span className="text-[11px] text-muted-foreground font-semibold">
                      {t("features.click_mode")}
                    </span>
                    <SettingsSelect
                      value={settings.replySuggestionsClickMode || "fill"}
                      onValueChange={(nextValue) =>
                        updateSettings({
                          ...settings,
                          replySuggestionsClickMode: nextValue as "send" | "fill",
                        })
                      }
                      ariaLabel={t("features.click_mode")}
                      className="w-28"
                      options={[
                        { value: "fill", label: t("features.click_mode_fill") },
                        { value: "send", label: t("features.click_mode_send") },
                      ]}
                    />
                  </div>

                  <Accordion className="w-full pt-0.5">
                    <AccordionItem value="suggestions-prompt-accordion" className="border-none">
                      <AccordionTrigger className="py-1 hover:no-underline hover:opacity-80 transition justify-between flex w-full">
                        <span className="text-[11px] font-semibold text-muted-foreground">
                          {t("features.suggestions_prompt_title")}
                        </span>
                      </AccordionTrigger>
                      <AccordionContent className="pt-1.5 pb-0 space-y-1.5">
                        <Textarea
                          value={settings.replySuggestionsPrompt || ""}
                          onChange={(e) =>
                            updateSettings({ ...settings, replySuggestionsPrompt: e.target.value })
                          }
                          className="text-xs bg-input/50 min-h-[110px] leading-relaxed font-sans"
                          placeholder="..."
                        />
                        <div className="flex justify-end">
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            className="text-primary"
                            onClick={() =>
                              updateSettings({
                                ...settings,
                                replySuggestionsPrompt: DEFAULT_SETTINGS.replySuggestionsPrompt || "",
                              })
                            }
                          >
                            {t("features.reset_default")}
                          </Button>
                        </div>
                      </AccordionContent>
                    </AccordionItem>
                  </Accordion>
                </div>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* 3. 全局表情情绪匹配正则词典 */}
      <Card className="settings-feature-card glass-panel shadow-sm">
        <CardHeader className="p-0">
          <button
            type="button"
            aria-expanded={showExpressionDictionary}
            onClick={() => setShowExpressionDictionary((current) => !current)}
            className="flex min-h-12 w-full items-center gap-3 px-4 text-left"
          >
            <span className="flex-1 text-xs sm:text-[13px] font-semibold text-foreground">
              {t("features.expression_dict_title")}
            </span>
            <ChevronDown
              className={`size-4 text-muted-foreground transition-transform ${showExpressionDictionary ? "rotate-180" : ""}`}
            />
          </button>
          {showExpressionDictionary && (
            <CardDescription className="border-t border-border/40 px-4 pb-2 pt-2 text-[11px] leading-relaxed">
              {t("features.expression_dict_desc")}
            </CardDescription>
          )}
        </CardHeader>
        {showExpressionDictionary && (
          <CardContent className="space-y-2 px-4 pb-3.5 pt-2 text-xs">
            <div className="flex justify-end">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="text-primary"
                onClick={() =>
                  updateSettings({
                    ...settings,
                    expressionTriggers: { ...DEFAULT_EXPRESSION_TRIGGERS },
                  })
                }
              >
                {t("features.reset_dict")}
              </Button>
            </div>
            {EXPRESSION_ITEMS.map((item) => (
              <div key={item.k} className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                <span className="font-semibold text-muted-foreground w-24 shrink-0 text-[11px]">
                  {item.n}
                </span>
                <Input
                  value={settings.expressionTriggers?.[item.k] ?? ""}
                  onChange={(e) =>
                    updateSettings({
                      ...settings,
                      expressionTriggers: {
                        ...(settings.expressionTriggers || {}),
                        [item.k]: e.target.value,
                      },
                    })
                  }
                  className="h-8 text-xs font-mono bg-input/50 flex-1 min-w-[120px]"
                  placeholder="..."
                />
              </div>
            ))}
          </CardContent>
        )}
      </Card>
    </div>
  );
}
