import React, { useState, useEffect } from "react";
import { LayoutGrid } from "lucide-react";
import { Button } from "@/src/components/ui/button";
import {
  WORKBENCH_CARDS,
  WORKBENCH_CARD_IDS,
} from "../components/workbench/workbenchCards";
import { WorkbenchLayoutDialog } from "../components/workbench/WorkbenchLayoutDialog";
import { WorkbenchActivityProvider } from "../components/workbench/WorkbenchActivityProvider";
import {
  resolveHiddenWorkbenchCards,
  resolveWorkbenchCardOrder,
} from "../domain/ui/workbenchLayout";
import { useUnifiedApp } from "../UnifiedAppContext";

export default function WorkbenchTab(): React.JSX.Element {
  const { settings, updateSettings } = useUnifiedApp((state) => ({
    settings: state.settings,
    updateSettings: state.updateSettings,
  }));
  const ambientGlowIntensity = settings?.ambientGlowIntensity ?? 0.6;
  const [timeString, setTimeString] = useState("");
  const [isLayoutEditorOpen, setIsLayoutEditorOpen] = useState(false);

  // 卡片顺序与显示由用户布局决定：未知 id 忽略、新卡片自动补到末尾。
  const cardOrder = resolveWorkbenchCardOrder(WORKBENCH_CARD_IDS, settings?.workbenchCardLayout);
  const hiddenCardIds = resolveHiddenWorkbenchCards(WORKBENCH_CARD_IDS, settings?.workbenchCardLayout);
  const hiddenSet = new Set(hiddenCardIds);
  const visibleCards = cardOrder
    .filter((id) => !hiddenSet.has(id))
    .map((id) => WORKBENCH_CARDS.find((card) => card.id === id))
    .filter((card): card is (typeof WORKBENCH_CARDS)[number] => Boolean(card));

  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      setTimeString(
        now.toLocaleTimeString("zh-CN", {
          hour12: false,
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        })
      );
    };
    updateTime();
    const interval = window.setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  return (
    <div
      data-ui="workbench-tab"
      className="relative mx-auto min-h-full w-full max-w-lg space-y-3 px-3 pt-3 pb-14 text-foreground"
    >
      {/* 🌟 真实毛玻璃底层：环境光晕与点阵画布 (Fixed Ambient Mesh Glow Orbs) */}
      {ambientGlowIntensity > 0 && (
        <div
          className="pointer-events-none fixed inset-0 overflow-hidden ambient-glow-layer transition-opacity duration-300"
          style={{ opacity: ambientGlowIntensity }}
          aria-hidden="true"
        >
          {/* 细腻微点阵网格 */}
          <div
            className="absolute inset-0 opacity-[0.035] dark:opacity-[0.06]"
            style={{
              backgroundImage: "radial-gradient(currentColor 1px, transparent 1px)",
              backgroundSize: "16px 16px",
            }}
          />
        </div>
      )}

      {/* 顶部系统标题与实时时钟 */}
      <div className="relative z-10 flex min-h-11 items-center justify-between gap-2 border-b border-border/60 pb-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="text-sm font-bold tracking-tight text-foreground">
              宿主工作台
            </h1>
            <span className="ui-section-eyebrow">
              WORKBENCH
            </span>
          </div>
          <div className="mt-0.5 flex items-center gap-1.5">
            <span className="ui-status-chip-ok">
              Host Engine Ready
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setIsLayoutEditorOpen(true)}
            aria-label="编辑工作台布局"
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            布局
          </Button>

          {/* 实时数字时钟 */}
          <div className="rounded-lg border border-border/70 bg-card px-2.5 py-1 text-right">
            <span className="font-mono text-xs font-bold tracking-wider text-foreground">
              {timeString || "--:--:--"}
            </span>
            <p className="text-[11px] leading-tight text-muted-foreground font-mono">LOCAL</p>
          </div>
        </div>
      </div>

      {/* 纯可视化卡片流：所有卡片共享同一次活动聚合（Provider 内只扫描一次存储） */}
      <WorkbenchActivityProvider>
        <div className="relative z-10 space-y-3">
          {visibleCards.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border/70 bg-card/60 p-6 text-center">
              <p className="text-xs text-muted-foreground">所有卡片都被隐藏了</p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setIsLayoutEditorOpen(true)}
                className="mt-2"
              >
                打开卡片布局
              </Button>
            </div>
          ) : (
            visibleCards.map((card) => {
              const CardComponent = card.component;
              return <CardComponent key={card.id} />;
            })
          )}
        </div>
      </WorkbenchActivityProvider>

      <WorkbenchLayoutDialog
        open={isLayoutEditorOpen}
        onClose={() => setIsLayoutEditorOpen(false)}
        order={cardOrder}
        hidden={hiddenCardIds}
        onChange={(next) => {
          updateSettings((previous) => ({
            ...previous,
            workbenchCardLayout: next,
          }));
        }}
      />
    </div>
  );
}
