import React, { Suspense, useState } from "react";
import { Book, LayoutGrid, LoaderCircle, MessageSquareText } from "lucide-react";
import { SegmentedTabs, type SegmentedTabItem } from "@/src/components/ui/segmented-tabs";
import { useTranslation } from "../contexts/LanguageContext";

const GlobalWorldbookTab = React.lazy(() => import("./GlobalWorldbookTab"));
const PresetForm = React.lazy(() => import("../components/presetForm/PresetForm"));
const WorkbenchTab = React.lazy(() => import("./WorkbenchTab"));

type ResourcesSubTab = "worldbook" | "presets" | "workbench";

function ResourcesFallback() {
  return (
    <div
      role="status"
      aria-label="正在加载资源模块"
      className="flex min-h-40 w-full items-center justify-center text-muted-foreground"
    >
      <LoaderCircle className="size-5 animate-spin text-primary" aria-hidden="true" />
    </div>
  );
}

/**
 * 统一「资源」一级页签：收拢世界书、预设与正则、工具工作台，
 * 让手机底栏稳定保持 4 个核心入口（角色 / 会话 / 资源 / 设置）。
 */
export default function ResourcesTab(): React.JSX.Element {
  const { t } = useTranslation();
  const [subTab, setSubTab] = useState<ResourcesSubTab>("worldbook");

  const items: SegmentedTabItem<ResourcesSubTab>[] = [
    { id: "worldbook", label: t("resources.tab_worldbook"), icon: Book },
    { id: "presets", label: t("resources.tab_presets"), icon: MessageSquareText },
    { id: "workbench", label: t("resources.tab_workbench"), icon: LayoutGrid },
  ];

  return (
    <div data-ui="resources-tab" className="flex min-h-full w-full flex-col">
      <div className="sticky top-0 z-20 shrink-0 border-b border-border/50 bg-background/95 px-3 py-2">
        <SegmentedTabs
          items={items}
          value={subTab}
          onChange={(next) => setSubTab(next)}
          ariaLabel={t("nav.resources")}
          className="mx-auto w-full max-w-lg"
        />
      </div>

      <div className="min-h-0 flex-1">
        <Suspense fallback={<ResourcesFallback />}>
          {subTab === "worldbook" && <GlobalWorldbookTab />}
          {subTab === "presets" && (
            <div className="mx-auto w-full max-w-lg px-3 py-3">
              <PresetForm sections={["preset", "prompts", "compat", "regex"]} />
            </div>
          )}
          {subTab === "workbench" && <WorkbenchTab />}
        </Suspense>
      </div>
    </div>
  );
}
