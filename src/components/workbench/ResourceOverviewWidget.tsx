import React from "react";
import {
  BookOpen,
  Download,
  MessageSquare,
  Settings,
  SlidersHorizontal,
  Users,
} from "lucide-react";
import { Button } from "@/src/components/ui/button";
import { useUnifiedApp } from "../../UnifiedAppContext";

interface ResourceOverviewWidgetProps {
  className?: string;
}

export const ResourceOverviewWidget = React.memo(function ResourceOverviewWidget({
  className = "",
}: ResourceOverviewWidgetProps) {
  const {
    characters,
    totalSessionCount,
    globalLorebook,
    customWorldbooks,
    settings,
    setActiveTab,
    handleExportLocalDataBackup,
  } = useUnifiedApp((state) => ({
    characters: state.characters,
    totalSessionCount: state.totalSessionCount,
    globalLorebook: state.globalLorebook,
    customWorldbooks: state.customWorldbooks,
    settings: state.settings,
    setActiveTab: state.setActiveTab,
    handleExportLocalDataBackup: state.handleExportLocalDataBackup,
  }));

  const [exporting, setExporting] = React.useState(false);

  const customWorldbookEntryCount = React.useMemo(
    () =>
      Object.values(customWorldbooks ?? {}).reduce(
        (sum, book) => sum + (Array.isArray(book?.entries) ? book.entries.length : 0),
        0,
      ),
    [customWorldbooks],
  );
  const totalWorldbookEntries = (globalLorebook?.length ?? 0) + customWorldbookEntryCount;
  const presetCount = settings?.savedPresets?.length ?? 0;

  const metrics = [
    {
      id: "characters",
      label: "角色卡",
      value: characters.length,
      icon: Users,
      onClick: () => setActiveTab("characters"),
    },
    {
      id: "sessions",
      label: "会话",
      value: totalSessionCount,
      icon: MessageSquare,
      onClick: () => setActiveTab("chat-history"),
    },
    {
      id: "presets",
      label: "预设",
      value: presetCount,
      icon: SlidersHorizontal,
      onClick: () => setActiveTab("resources"),
    },
    {
      id: "worldbook",
      label: "世界书条目",
      value: totalWorldbookEntries,
      icon: BookOpen,
      onClick: () => setActiveTab("resources"),
    },
  ] as const;

  const handleBackup = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      await handleExportLocalDataBackup();
    } finally {
      setExporting(false);
    }
  };

  return (
    <section
      data-ui="workbench-resource-overview"
      className={`rounded-2xl border border-border/70 bg-card p-3.5 shadow-xs space-y-3 ${className}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="ui-section-eyebrow">OVERVIEW</p>
          <h2 className="text-sm font-bold text-foreground">资源总览与快捷维护</h2>
        </div>
        <span className="ui-status-chip shrink-0">本地汇总</span>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {metrics.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              className="flex flex-col items-start gap-1 rounded-xl border border-border/60 bg-muted/30 px-3 py-2 text-left transition-colors hover:bg-muted/60 active:scale-[0.98]"
            >
              <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                <Icon className="size-3.5 text-primary" aria-hidden="true" />
                {item.label}
              </span>
              <span className="font-mono text-base font-bold leading-none text-foreground">
                {item.value}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={exporting}
          onClick={() => void handleBackup()}
          className="flex-1 min-w-[120px]"
        >
          <Download className="size-3.5" aria-hidden="true" />
          {exporting ? "导出中…" : "导出本地备份"}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setActiveTab("settings")}
          className="flex-1 min-w-[120px]"
        >
          <Settings className="size-3.5" aria-hidden="true" />
          前往系统设置
        </Button>
      </div>
    </section>
  );
});

export default ResourceOverviewWidget;
