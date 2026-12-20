import React from "react";
import { Plus, Save, Trash2, Download, Upload, FileText, ShieldCheck, ChevronDown, ChevronUp } from "lucide-react";
import { useTranslation } from "../../contexts/LanguageContext";
import { Card } from "@/src/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/src/components/ui/select";
import type { UserSettings } from "../../types";
import { resolveActivePresetBundle } from "../../application/useCases/presetBundleLifecycle";

interface PresetSelectorSectionProps {
  settings: UserSettings;
  activeBundleId: string;
  isActivePresetDirty: boolean;
  handleImportPresetJSON: (e: React.ChangeEvent<HTMLInputElement>) => void;
  handleExportPresetJSON: () => void;
  handleSaveNewPresetBundle: () => Promise<void>;
  handleSaveCurrentPresetBundle: () => Promise<void>;
  handleLoadPresetBundle: (bundleId: string) => Promise<void>;
  handleDeletePresetBundle: (bundleId: string) => Promise<void>;
}

/** 1. 预设选择与管理 */
export default function PresetSelectorSection({
  settings,
  activeBundleId,
  isActivePresetDirty,
  handleImportPresetJSON,
  handleExportPresetJSON,
  handleSaveNewPresetBundle,
  handleSaveCurrentPresetBundle,
  handleLoadPresetBundle,
  handleDeletePresetBundle,
}: PresetSelectorSectionProps) {
  const { t } = useTranslation();
  const [diagOpen, setDiagOpen] = React.useState(false);
  const activeBundle = resolveActivePresetBundle(settings.savedPresets, settings.preset);
  const currentBundleName = activeBundle?.sampler.name || settings.preset.name || "Default";
  const diagnostics = React.useMemo(() => {
    const blocks = settings.promptConfig?.customPrompts ?? [];
    const enabledBlocks = blocks.filter((b) => b.enabled !== false);
    const markerSlots = enabledBlocks.filter((b) => b.markerSlot);
    const inChatBlocks = enabledBlocks.filter((b) => b.injection_position === 1);
    const variableMacroBlocks = enabledBlocks.filter(
      (b) => typeof b.content === "string" && /\{\{(?:set|get|add|inc|dec)var::/i.test(b.content),
    );
    const domCoupledRegex = (settings.presetRegexScripts ?? []).filter(
      (s) =>
        !s.disabled
        && typeof s.replaceString === "string"
        && /#send_textarea\b|#send_but\b|\btriggerSlash\s*\(/i.test(s.replaceString),
    );
    const shaping = settings.promptConfig?.requestShaping;
    const shapingNotes: string[] = [];
    if (settings.promptConfig?.maxContext) {
      shapingNotes.push(`预设上下文上限 ${settings.promptConfig.maxContext}`);
    }
    if (shaping?.useSystemPrompt === false) {
      shapingNotes.push("已启用 system 降级为 user");
    }
    if (shaping?.continuePrefill === true) {
      shapingNotes.push("已声明 continue_prefill");
    }
    if (settings.promptConfig?.assistantImpersonation) {
      shapingNotes.push("含替写模板 (assistant_impersonation)");
    }
    return {
      totalBlocks: blocks.length,
      enabledBlocks: enabledBlocks.length,
      markerSlotCount: markerSlots.length,
      inChatCount: inChatBlocks.length,
      variableMacroCount: variableMacroBlocks.length,
      domCoupledRegex,
      shapingNotes,
      hasWarnings: domCoupledRegex.length > 0,
    };
  }, [settings.promptConfig, settings.presetRegexScripts]);

  return (
    <Card className="rounded-2xl border border-border/70 bg-card/75 backdrop-blur-xl shadow-sm p-3.5 space-y-2.5">
      <div className="flex flex-col gap-2.5">
        <div className="flex gap-2 items-center">
          <div className="flex-1 min-w-0">
            <Select
              value={activeBundleId || ""}
              onValueChange={(val) => {
                if (val) void handleLoadPresetBundle(val);
              }}
            >
              <SelectTrigger
                aria-label={t("preset_selector.active_preset", { name: "" })}
                className="w-full bg-background/90 border-border/70 text-xs font-semibold rounded-xl px-3 h-9.5 shadow-2xs focus:ring-1 focus:ring-primary truncate"
              >
                <SelectValue placeholder={t("preset_selector.active_preset", { name: currentBundleName })}>
                  <span className="flex items-center gap-2 truncate">
                    <FileText className="w-4 h-4 text-primary shrink-0" />
                    <span className="truncate">{currentBundleName}</span>
                    {isActivePresetDirty && (
                      <span className="shrink-0 ui-status-chip ui-status-chip-warning text-[11px]">
                        {t("preset_selector.unsaved_badge")}
                      </span>
                    )}
                  </span>
                </SelectValue>
              </SelectTrigger>
              <SelectContent className="max-h-60 rounded-xl border border-border/80 bg-card/95 backdrop-blur-xl shadow-2xl">
                {(settings.savedPresets || []).map((p) => (
                  <SelectItem key={p.id} value={p.id} className="text-xs py-2 font-medium cursor-pointer">
                    <span className="flex items-start gap-2 w-full min-w-0">
                      <FileText className="w-3.5 h-3.5 text-primary shrink-0 mt-0.5" />
                      <span className="line-clamp-2 break-all font-semibold text-foreground flex-1 min-w-0 leading-snug">
                        {p.sampler.name}
                      </span>
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              aria-label={t("preset_selector.save_current")}
              onClick={() => void handleSaveCurrentPresetBundle()}
              disabled={!activeBundleId || !isActivePresetDirty}
              title={t("preset_selector.save_current")}
              className={`h-9.5 w-9.5 rounded-xl border transition-all active:scale-90 flex items-center justify-center shadow-2xs ${
                isActivePresetDirty
                  ? "bg-primary/15 border-primary/40 text-primary hover:bg-primary/25"
                  : "bg-muted/30 border-border/40 text-muted-foreground/40 pointer-events-none"
              }`}
            >
              <Save className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label={t("preset_selector.save_copy")}
              onClick={handleSaveNewPresetBundle}
              title={t("preset_selector.save_copy")}
              className="h-9.5 w-9.5 bg-primary/10 hover:bg-primary/20 border border-primary/25 hover:border-primary/45 text-primary rounded-xl transition-all active:scale-90 flex items-center justify-center shadow-2xs"
            >
              <Plus className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label={t("preset_selector.delete_custom")}
              onClick={() =>
                void handleDeletePresetBundle(activeBundleId)
              }
              disabled={
                (settings.savedPresets || []).length <= 1 ||
                !activeBundleId
              }
              title={t("preset_selector.delete_custom")}
              className="h-9.5 w-9.5 bg-muted/30 hover:bg-destructive/15 border border-border/40 hover:border-destructive/30 text-muted-foreground hover:text-destructive disabled:opacity-30 disabled:pointer-events-none rounded-xl transition-all active:scale-90 flex items-center justify-center shadow-2xs"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {currentBundleName.length > 14 && (
          <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-background/50 border border-border/50 text-[11px] text-muted-foreground break-all leading-relaxed">
            <span className="shrink-0 text-primary font-bold">{t("preset_selector.full_name")}</span>
            <span className="line-clamp-2 text-foreground/90 font-medium">{currentBundleName}</span>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 pt-1 border-t border-border/40">
          <label className="h-9 bg-background/50 hover:bg-primary/10 text-foreground/85 hover:text-primary border border-border/60 hover:border-primary/30 rounded-xl transition flex justify-center items-center gap-1.5 cursor-pointer active:scale-95 text-xs font-semibold shadow-2xs">
            <Download className="w-3.5 h-3.5 text-primary" />
            <span>{t("preset_selector.import")}</span>
            <input
              type="file"
              onChange={handleImportPresetJSON}
              accept=".json,.txt,.bin,application/json,text/plain"
              className="hidden"
            />
          </label>
          <button
            type="button"
            onClick={handleExportPresetJSON}
            className="h-9 bg-background/50 hover:bg-primary/10 text-foreground/85 hover:text-primary border border-border/60 hover:border-primary/30 rounded-xl transition flex justify-center items-center gap-1.5 active:scale-95 text-xs font-semibold shadow-2xs"
          >
            <Upload className="w-3.5 h-3.5 text-primary" />
            <span>{t("preset_selector.export")}</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => setDiagOpen((prev) => !prev)}
          aria-expanded={diagOpen}
          className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-muted/30 hover:bg-muted/50 border border-border/50 text-[11px] text-muted-foreground transition"
        >
          <span className="flex items-center gap-1.5 font-medium text-foreground/85">
            <ShieldCheck className="w-3.5 h-3.5 text-primary shrink-0" />
            <span>兼容自检</span>
            {diagnostics.hasWarnings && (
              <span className="ui-status-chip ui-status-chip-warning text-[11px]">
                {diagnostics.domCoupledRegex.length} 项提醒
              </span>
            )}
          </span>
          <span className="flex items-center gap-1 shrink-0">
            <span>{diagnostics.enabledBlocks}/{diagnostics.totalBlocks} 块启用</span>
            {diagOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </span>
        </button>

        {diagOpen && (
          <div className="rounded-xl bg-background/60 border border-border/50 p-2.5 space-y-1.5 text-[11px] text-muted-foreground leading-relaxed">
            <div className="flex flex-wrap gap-1.5">
              <span className="ui-status-chip text-[11px]">
                {diagnostics.markerSlotCount > 0
                  ? `交错编排 · ${diagnostics.markerSlotCount} 槽位`
                  : "传统 4 层编排"}
              </span>
              {diagnostics.inChatCount > 0 && (
                <span className="ui-status-chip text-[11px]">
                  深度注入 · {diagnostics.inChatCount} 条
                </span>
              )}
              {diagnostics.variableMacroCount > 0 && (
                <span className="ui-status-chip ui-status-chip-info text-[11px]">
                  变量宏 · {diagnostics.variableMacroCount} 条（跨轮持久化）
                </span>
              )}
            </div>
            {diagnostics.shapingNotes.length > 0 && (
              <div className="text-foreground/80">
                请求整形：{diagnostics.shapingNotes.join(" · ")}
              </div>
            )}
            {diagnostics.domCoupledRegex.length > 0 ? (
              <div className="text-foreground/85">
                检测到 {diagnostics.domCoupledRegex.length} 条正则耦合 ST 页面 DOM（
                {diagnostics.domCoupledRegex.map((s) => s.scriptName || s.id).slice(0, 3).join("、")}
                {diagnostics.domCoupledRegex.length > 3 ? "…" : ""}
                ）。隔离沙箱下已支持受控草稿填入（不自动发送）。
              </div>
            ) : (
              <div>未发现明显耦合 ST 页面 DOM 的启用正则。</div>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
