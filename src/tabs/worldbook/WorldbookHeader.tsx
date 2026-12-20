import React from "react";
import { Archive, Book, Upload, Plus } from "lucide-react";
import { useTranslation } from "../../contexts/LanguageContext";
import { Button } from "@/src/components/ui/button";
import { buttonVariants } from "@/src/components/ui/button";
import { cn } from "@/src/lib/utils";

export interface WorldbookHeaderProps {
  activeHostId: string;
  showCustomAlert: (message: string, title?: string) => Promise<void>;
  onImportLorebookJSON: (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => Promise<void>;
  onExportLorebookJSON: () => Promise<void>;
  onCreateCustomWorldbook?: () => Promise<void>;
}

/**
 * 世界设定集顶部持久 Header。
 *
 * 始终展示标题「世界设定集」与全局导入 / 导出按钮。
 * 导出按钮在 list 视图下会拦截并提示用户先进入某个记忆回路。
 */
export default function WorldbookHeader({
  activeHostId,
  showCustomAlert,
  onImportLorebookJSON,
  onExportLorebookJSON,
  onCreateCustomWorldbook,
}: WorldbookHeaderProps) {
  const { t } = useTranslation();
  return (
    <div className="min-h-11 border-b border-border/60 pb-2.5 shrink-0 flex items-center justify-between gap-2 select-none">
      <div className="min-w-0">
        <h1 className="text-sm font-bold flex items-center gap-1.5 text-foreground tracking-tight">
          <Book className="w-4 h-4 text-primary shrink-0" />
          <span className="truncate">{t("worldbook.title")}</span>
        </h1>
        <p className="text-[11px] text-muted-foreground mt-0.5 truncate">
          {t("worldbook.subtitle")}
        </p>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        {activeHostId === "list" && onCreateCustomWorldbook && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onCreateCustomWorldbook}
          >
            <Plus className="w-3.5 h-3.5 text-primary" />
            <span>{t("worldbook.new")}</span>
          </Button>
        )}
        <label className={cn(buttonVariants({ variant: "outline", size: "sm" }), "cursor-pointer")}>
          <Upload className="w-3.5 h-3.5 text-primary" />
          <span>{t("worldbook.import")}</span>
          <input
            type="file"
            onChange={onImportLorebookJSON}
            accept=".json,.txt,.bin,application/json,text/plain"
            className="hidden"
          />
        </label>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={async (e) => {
            if (activeHostId === "list") {
              e.preventDefault();
              await showCustomAlert(
                t("worldbook.export_alert"),
              );
            } else {
              await onExportLorebookJSON();
            }
          }}
        >
          <Archive className="w-3.5 h-3.5 text-primary" />
          <span>{t("worldbook.export")}</span>
        </Button>
      </div>
    </div>
  );
}
