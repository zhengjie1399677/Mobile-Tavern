import React from "react";
import { Save } from "lucide-react";
import { Button } from "@/src/components/ui/button";
import { SegmentedTabs } from "@/src/components/ui/segmented-tabs";
import { useUnifiedApp } from "../../UnifiedAppContext";
import { usePresetFormState } from "./usePresetFormState";
import PresetSelectorSection from "./PresetSelectorSection";
import SamplersSection from "./SamplersSection";
import PromptsConfigSection from "./PromptsConfigSection";
import RegexManagementSection from "./RegexManagementSection";
import { CompatibilityPromptOptions } from "./CompatibilityPromptOptions";

/**
 * 预设表单组合根：
 * 从全局 Context 取出 settings/handlers，交给 usePresetFormState 集中管理局部状态，
 * 再向下分发给各 Section 子组件（预设选择、采样参数、提示词配置、兼容参数、正则脚本）。
 */
export type PresetFormSection = "preset" | "samplers" | "prompts" | "compat" | "regex";

const SECTION_LABELS: Readonly<Record<PresetFormSection, string>> = {
  preset: "预设",
  samplers: "采样",
  prompts: "提示词",
  compat: "兼容",
  regex: "正则",
};

interface PresetFormProps {
  sections?: PresetFormSection[];
}

export default function PresetForm({
  sections = ["preset", "samplers", "prompts", "compat", "regex"],
}: PresetFormProps) {
  const useTabs = sections.length > 2;
  const [activeSection, setActiveSection] = React.useState<PresetFormSection>(
    () => sections[0] ?? "preset",
  );
  const currentSection = sections.includes(activeSection)
    ? activeSection
    : (sections[0] ?? "preset");

  const showPreset = sections.includes("preset") && (!useTabs || currentSection === "preset");
  const showSamplers = sections.includes("samplers") && (!useTabs || currentSection === "samplers");
  const showPrompts = sections.includes("prompts") && (!useTabs || currentSection === "prompts");
  const showCompat = sections.includes("compat") && (!useTabs || currentSection === "compat");
  const showRegex = sections.includes("regex") && (!useTabs || currentSection === "regex");

  const {
    settings,
    updateSettings,
    handleImportPresetJSON,
    handleExportPresetJSON,
    handleSaveNewPresetBundle,
    handleSaveCurrentPresetBundle,
    handleLoadPresetBundle,
    handleDeletePresetBundle,
    isActivePresetDirty,
    handleToggleCustomPrompt,
    handleUpdateCustomPrompt,
    handleAddNewCustomPrompt,
    handleDeleteCustomPrompt,
    showCustomConfirm,
    showCustomAlert,
    activeCharacter,
    saveCharacter,
  } = useUnifiedApp((state) => ({
    settings: state.settings,
    updateSettings: state.updateSettings,
    handleImportPresetJSON: state.handleImportPresetJSON,
    handleExportPresetJSON: state.handleExportPresetJSON,
    handleSaveNewPresetBundle: state.handleSaveNewPresetBundle,
    handleSaveCurrentPresetBundle: state.handleSaveCurrentPresetBundle,
    handleLoadPresetBundle: state.handleLoadPresetBundle,
    handleDeletePresetBundle: state.handleDeletePresetBundle,
    isActivePresetDirty: state.isActivePresetDirty,
    handleToggleCustomPrompt: state.handleToggleCustomPrompt,
    handleUpdateCustomPrompt: state.handleUpdateCustomPrompt,
    handleAddNewCustomPrompt: state.handleAddNewCustomPrompt,
    handleDeleteCustomPrompt: state.handleDeleteCustomPrompt,
    showCustomConfirm: state.showCustomConfirm,
    showCustomAlert: state.showCustomAlert,
    activeCharacter: state.activeCharacter,
    saveCharacter: state.saveCharacter,
  }));

  const {
    activeBundleId,
    selectedPromptIds,
    setSelectedPromptIds,
    selectedGlobalRegexIds,
    setSelectedGlobalRegexIds,
    selectedPresetRegexIds,
    setSelectedPresetRegexIds,
    isBatchDeletingPrompts,
    setIsBatchDeletingPrompts,
    isBatchDeletingGlobalRegex,
    setIsBatchDeletingGlobalRegex,
    isBatchDeletingPresetRegex,
    setIsBatchDeletingPresetRegex,
    isSamplersFolded,
    handleToggleSamplersFold,
    isPromptsFolded,
    handleTogglePromptsFold,
    isRegexFolded,
    handleToggleRegexFold,
    coreStatusText,
    activeCustomPrompts,
    activeGlobalRegex,
    activePresetRegex,
    activeCharRegex,
    editingRegex,
    setEditingRegex,
    isRegexModalOpen,
    setIsRegexModalOpen,
    toggleRegexDisabled,
    deleteRegex,
    saveRegex,
    deleteBuiltinPrompt,
    handleBatchDeletePrompts,
    handleBatchDeleteGlobalRegex,
    handleBatchDeletePresetRegex,
  } = usePresetFormState({
    settings,
    updateSettings,
    showCustomConfirm,
    showCustomAlert,
    activeCharacter,
    saveCharacter,
  });

  return (
    <div className="space-y-2.5">
      {isActivePresetDirty && activeBundleId && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-xl border border-border/70 bg-muted/40 px-3 py-2"
        >
          <span className="ui-status-chip ui-status-chip-warn shrink-0">未保存修改</span>
          <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
            当前预设参数或提示词有未保存变更
          </span>
          <Button
            type="button"
            size="xs"
            onClick={() => void handleSaveCurrentPresetBundle()}
            className="shrink-0"
          >
            <Save className="size-3" aria-hidden="true" />
            保存
          </Button>
        </div>
      )}

      {useTabs && (
        <SegmentedTabs
          ariaLabel="预设配置分区"
          value={currentSection}
          onChange={(next) => {
            if (sections.includes(next as PresetFormSection)) {
              setActiveSection(next as PresetFormSection);
            }
          }}
          items={sections.map((section) => ({
            id: section,
            label: SECTION_LABELS[section],
          }))}
        />
      )}

      {/* 1. 预设选择与管理 */}
      {showPreset && (
        <PresetSelectorSection
          settings={settings}
          activeBundleId={activeBundleId}
          isActivePresetDirty={isActivePresetDirty}
          handleImportPresetJSON={handleImportPresetJSON}
          handleExportPresetJSON={handleExportPresetJSON}
          handleSaveNewPresetBundle={handleSaveNewPresetBundle}
          handleSaveCurrentPresetBundle={handleSaveCurrentPresetBundle}
          handleLoadPresetBundle={handleLoadPresetBundle}
          handleDeletePresetBundle={handleDeletePresetBundle}
        />
      )}

      {/* 2. 温度与采样参数 */}
      {showSamplers && (
        <SamplersSection
          settings={settings}
          updateSettings={updateSettings}
          isSamplersFolded={useTabs ? false : isSamplersFolded}
          handleToggleSamplersFold={handleToggleSamplersFold}
        />
      )}

      {/* 3. 提示词配置（核心系统指令 + 模块化自定义库） */}
      {showPrompts && (
        <PromptsConfigSection
          settings={settings}
          updateSettings={updateSettings}
          handleToggleCustomPrompt={handleToggleCustomPrompt}
          handleUpdateCustomPrompt={handleUpdateCustomPrompt}
          handleAddNewCustomPrompt={handleAddNewCustomPrompt}
          handleDeleteCustomPrompt={handleDeleteCustomPrompt}
          handleDeleteBuiltinPrompt={deleteBuiltinPrompt}
          isPromptsFolded={useTabs ? false : isPromptsFolded}
          handleTogglePromptsFold={handleTogglePromptsFold}
          coreStatusText={coreStatusText}
          activeCustomPrompts={activeCustomPrompts}
          selectedPromptIds={selectedPromptIds}
          setSelectedPromptIds={setSelectedPromptIds}
          isBatchDeletingPrompts={isBatchDeletingPrompts}
          setIsBatchDeletingPrompts={setIsBatchDeletingPrompts}
          handleBatchDeletePrompts={handleBatchDeletePrompts}
        />
      )}

      {/* 4. SillyTavern 兼容参数（名字行为、格式模板、请求后处理） */}
      {showCompat && (
        <CompatibilityPromptOptions
          settings={settings}
          updateSettings={updateSettings}
        />
      )}

      {/* 5. 正则过滤脚本管理（全局 / 预设 / 角色只读 + 编辑 Modal） */}
      {showRegex && (
        <RegexManagementSection
          settings={settings}
          activeCharacter={activeCharacter}
          isRegexFolded={useTabs ? false : isRegexFolded}
          handleToggleRegexFold={handleToggleRegexFold}
          activeGlobalRegex={activeGlobalRegex}
          activePresetRegex={activePresetRegex}
          activeCharRegex={activeCharRegex}
          selectedGlobalRegexIds={selectedGlobalRegexIds}
          setSelectedGlobalRegexIds={setSelectedGlobalRegexIds}
          selectedPresetRegexIds={selectedPresetRegexIds}
          setSelectedPresetRegexIds={setSelectedPresetRegexIds}
          isBatchDeletingGlobalRegex={isBatchDeletingGlobalRegex}
          setIsBatchDeletingGlobalRegex={setIsBatchDeletingGlobalRegex}
          isBatchDeletingPresetRegex={isBatchDeletingPresetRegex}
          setIsBatchDeletingPresetRegex={setIsBatchDeletingPresetRegex}
          handleBatchDeleteGlobalRegex={handleBatchDeleteGlobalRegex}
          handleBatchDeletePresetRegex={handleBatchDeletePresetRegex}
          editingRegex={editingRegex}
          setEditingRegex={setEditingRegex}
          isRegexModalOpen={isRegexModalOpen}
          setIsRegexModalOpen={setIsRegexModalOpen}
          toggleRegexDisabled={toggleRegexDisabled}
          deleteRegex={deleteRegex}
          saveRegex={saveRegex}
        />
      )}
    </div>
  );
}
