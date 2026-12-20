import { useState, type ReactNode } from "react";
import {
  Mic,
  Palette,
  Volume2,
  Wifi,
} from "lucide-react";
import { Accordion } from "@/src/components/ui/accordion";
import { SegmentedTabs, type SegmentedTabItem } from "@/src/components/ui/segmented-tabs";
import type { UnifiedAppContextProps } from "../../UnifiedAppContext";
import { useTranslation } from "../../contexts/LanguageContext";
import AsrConfigSection from "./AsrConfigSection";
import ApiConfigSection, { type SaveState } from "./sections/ApiConfigSection";
import ImageGenConfigSection from "./sections/ImageGenConfigSection";
import TtsConfigSection from "./sections/TtsConfigSection";

export interface GeneralConfigSectionProps
  extends Pick<UnifiedAppContextProps,
    | "settings"
    | "updateSettings"
    | "availableModels"
    | "isFetchingModels"
    | "handleFetchModels"
    | "testApiConnection"
    | "connectionStatus"
    | "showCustomPrompt"
    | "showCustomConfirm"
    | "getKernelService"
  > {
  saveState: SaveState;
  freeCount: number;
  samplersSlot?: ReactNode;
}

type ConnectionSubTab = "api" | "samplers" | "image" | "voice";

export default function GeneralConfigSection({
  settings,
  updateSettings,
  availableModels,
  isFetchingModels,
  handleFetchModels,
  testApiConnection,
  connectionStatus,
  showCustomPrompt,
  showCustomConfirm,
  getKernelService,
  saveState,
  freeCount,
  samplersSlot,
}: GeneralConfigSectionProps) {
  const { t } = useTranslation();
  const [subTab, setSubTab] = useState<ConnectionSubTab>("api");

  const isTesting = Boolean(connectionStatus?.testing);
  const isConnected = connectionStatus?.success === true;
  const isFailed = connectionStatus?.success === false;

  const currentModelName = settings.api.modelName || settings.api.type || "未设置模型";
  const activeProfile = (settings.savedApiProfiles || []).find(
    (p) => p.id === settings.currentApiProfileId
  );

  return (
    <div className="settings-connection-page space-y-2.5">
      {/* 顶部活跃连接极简紧凑状态栏（点击微标直达对应子页签） */}
      <section className="rounded-xl border border-border/70 bg-card/85 px-3 py-2 shadow-xs flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
            <Wifi className="h-3 w-3" />
          </span>
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-xs font-bold text-foreground truncate max-w-[110px] sm:max-w-none">
              {activeProfile ? activeProfile.name : "当前端点"}
            </span>
            <span
              className={`ui-status-chip font-mono shrink-0 ${
                isConnected
                  ? "ui-status-chip-ok"
                  : isFailed
                    ? "ui-status-chip-danger"
                    : isTesting
                      ? "ui-status-chip-info animate-pulse"
                      : ""
              }`}
            >
              <span className="settings-status-dot" aria-hidden="true" />
              {isTesting ? "测试中" : isConnected ? "已连接" : isFailed ? "连接异常" : "待测试"}
            </span>
            <span className="text-[11px] font-mono text-muted-foreground/75 truncate hidden sm:inline" title={currentModelName}>
              · {currentModelName}
            </span>
          </div>
        </div>

        {/* 快速多模态状态微标（点击跳转对应子页签） */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setSubTab("image")}
            className={`ui-status-chip transition-opacity hover:opacity-100 ${
              settings.imageGenApi?.enabled ? "ui-status-chip-ok" : "opacity-65"
            }`}
            title={`生图: ${settings.imageGenApi?.enabled ? "已开启" : "已关闭"}`}
          >
            <Palette className="h-3 w-3" />
            <span>生图</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab("voice")}
            className={`ui-status-chip transition-opacity hover:opacity-100 ${
              settings.ttsConfig?.enabled ? "ui-status-chip-warn" : "opacity-65"
            }`}
            title={`TTS: ${settings.ttsConfig?.enabled ? "已开启" : "已关闭"}`}
          >
            <Volume2 className="h-3 w-3" />
            <span>TTS</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab("voice")}
            className={`ui-status-chip transition-opacity hover:opacity-100 ${
              settings.asrConfig?.enabled ? "ui-status-chip-info" : "opacity-65"
            }`}
            title={`ASR: ${settings.asrConfig?.enabled ? "已开启" : "已关闭"}`}
          >
            <Mic className="h-3 w-3" />
            <span>ASR</span>
          </button>
        </div>
      </section>

      {/* 分段导航：一次只展开一类配置，告别 5 张大卡片堆叠 */}
      <SegmentedTabs
        ariaLabel={t("settings_hub.connection_title")}
        value={subTab}
        onChange={(next) => setSubTab(next)}
        items={[
          { id: "api", label: t("settings_conn.tab_api") },
          ...(samplersSlot ? [{ id: "samplers" as const, label: t("settings_conn.tab_samplers") }] : []),
          { id: "image", label: t("settings_conn.tab_image") },
          { id: "voice", label: t("settings_conn.tab_voice") },
        ] satisfies SegmentedTabItem<ConnectionSubTab>[]}
      />

      {subTab === "api" && (
        <Accordion defaultValue={["api-config"]} className="settings-connection-stack">
          <ApiConfigSection
            settings={settings}
            updateSettings={updateSettings}
            availableModels={availableModels}
            isFetchingModels={isFetchingModels}
            handleFetchModels={handleFetchModels}
            testApiConnection={testApiConnection}
            connectionStatus={connectionStatus}
            showCustomPrompt={showCustomPrompt}
            showCustomConfirm={showCustomConfirm}
            saveState={saveState}
            freeCount={freeCount}
          />
        </Accordion>
      )}
      {subTab === "samplers" && samplersSlot}
      {subTab === "image" && (
        <Accordion defaultValue={["image-gen-config"]} className="settings-connection-stack">
          <ImageGenConfigSection settings={settings} updateSettings={updateSettings} />
        </Accordion>
      )}
      {subTab === "voice" && (
        <Accordion defaultValue={["tts-config", "asr-config"]} className="settings-connection-stack">
          <TtsConfigSection settings={settings} updateSettings={updateSettings} getKernelService={getKernelService} />
          <AsrConfigSection settings={settings} updateSettings={updateSettings} />
        </Accordion>
      )}
    </div>
  );
}
