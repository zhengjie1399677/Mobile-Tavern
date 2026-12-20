import { useState } from "react";
import { SegmentedTabs } from "@/src/components/ui/segmented-tabs";
import { UsageDisplay } from "../../utils/useUsageTracking";
import { useTranslation } from "../../contexts/LanguageContext";
import type { UnifiedAppContextProps } from "../../UnifiedAppContext";
import MemoryConfigCard from "./sections/MemoryConfigCard";
import BackupRestoreCard from "./sections/BackupRestoreCard";
import HostSyncCard from "./sections/HostSyncCard";
import ChatImportCard from "./sections/ChatImportCard";

type MemoryStorageSubTab = "strategy" | "backup" | "import";

export type MemoryStorageSectionProps = Pick<UnifiedAppContextProps,
    | "settings"
    | "updateSettings"
    | "backupPass"
    | "setBackupPass"
    | "backupStatus"
    | "encryptBackup"
    | "setEncryptBackup"
    | "showBackupUI"
    | "setShowBackupUI"
    | "handleExportLocalDataBackup"
    | "handleImportLocalDataBackup"
    | "handleImportSillyChatHistory"
    | "handlePullFromHost"
    | "handlePushToHost"
  > & {
    /** 未配置宿主时的引导入口：切到「宿主与互联」分区。 */
    onNavigateToHost?: () => void;
  };

export default function MemoryStorageSection({
  settings,
  updateSettings,
  backupPass,
  setBackupPass,
  backupStatus,
  encryptBackup,
  setEncryptBackup,
  showBackupUI,
  setShowBackupUI,
  handleExportLocalDataBackup,
  handleImportLocalDataBackup,
  handleImportSillyChatHistory,
  handlePullFromHost,
  handlePushToHost,
  onNavigateToHost,
}: MemoryStorageSectionProps) {
  const { t } = useTranslation();
  const [subTab, setSubTab] = useState<MemoryStorageSubTab>("strategy");

  return (
    <div className="space-y-2.5">
      <SegmentedTabs
        ariaLabel={t("settings_hub.memory_title")}
        value={subTab}
        onChange={(next) => setSubTab(next)}
        items={[
          { id: "strategy", label: t("settings_memory.tab_strategy") },
          { id: "backup", label: t("settings_memory.tab_backup") },
          { id: "import", label: t("settings_memory.tab_import") },
        ]}
      />

      {subTab === "strategy" && (
        <MemoryConfigCard settings={settings} updateSettings={updateSettings} />
      )}
      {subTab === "backup" && (
        <>
          <BackupRestoreCard
            backupPass={backupPass}
            setBackupPass={setBackupPass}
            backupStatus={backupStatus}
            encryptBackup={encryptBackup}
            setEncryptBackup={setEncryptBackup}
            showBackupUI={showBackupUI}
            setShowBackupUI={setShowBackupUI}
            handleExportLocalDataBackup={handleExportLocalDataBackup}
            handleImportLocalDataBackup={handleImportLocalDataBackup}
          />
          <HostSyncCard
            settings={settings}
            updateSettings={updateSettings}
            backupStatus={backupStatus}
            handlePushToHost={handlePushToHost}
            handlePullFromHost={handlePullFromHost}
            onNavigateToHost={onNavigateToHost}
          />
        </>
      )}
      {subTab === "import" && (
        <>
          <ChatImportCard handleImportSillyChatHistory={handleImportSillyChatHistory} />
          <UsageDisplay />
        </>
      )}
    </div>
  );
}
