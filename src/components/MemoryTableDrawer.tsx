import React from "react";
import { ChatSession, ChatSessionMetadataPatch } from "../types";
import { X, LoaderCircle } from "lucide-react";
import StoryTimelineView from "../tabs/chat/StoryTimelineView";
import { useUnifiedApp } from "../UnifiedAppContext";
import { useTranslation } from "../contexts/LanguageContext";
import { useOptionalKernel } from "../contexts/KernelContext";
import {
  KernelServices,
  type ICompatibilityRuntimeService,
} from "../application/serviceContracts";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/src/components/ui/dialog";
import { SegmentedTabs } from "@/src/components/ui/segmented-tabs";
import { useMobileBackHandler } from "../hooks/useMobileBackHandler";
import { usePromptAuditSnapshot } from "../hooks/usePromptAuditSnapshot";

const MvuVariablesTabContent = React.lazy(() =>
  import("./MvuVariablesTabContent").then((module) => ({ default: module.MvuVariablesTabContent }))
);
const TableMemoryTab = React.lazy(() => import("./memory-drawer/TableMemoryTab"));
const DictTab = React.lazy(() => import("./memory-drawer/DictTab"));
const RecallTab = React.lazy(() => import("./memory-drawer/RecallTab"));
const PromptAuditTab = React.lazy(() =>
  import("./memory-drawer/PromptAuditTab").then((module) => ({ default: module.PromptAuditTab }))
);

interface MemoryTableDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  activeSession: ChatSession;
  updateSessionMetadata: (sessionId: string, patch: ChatSessionMetadataPatch) => Promise<void>;
  charName: string;
  enableTableMemory: boolean;
  enableAutoSummary: boolean;
  enableRecall?: boolean;
  enableMvuVariables?: boolean;
  initialTab?: MemoryDrawerPanel;
}

type MemoryDrawerPanel = 'timeline' | 'table' | 'dict' | 'recall' | 'prompt' | 'mvu';

const MEMORY_PANELS: readonly MemoryDrawerPanel[] = ['timeline', 'table', 'dict', 'recall'];

const PANEL_LABEL_KEYS: Record<MemoryDrawerPanel, string> = {
  timeline: "memory_drawer.tab_timeline",
  table: "memory_drawer.tab_table",
  dict: "memory_drawer.tab_dict",
  recall: "memory_drawer.tab_recall",
  prompt: "memory_drawer.tab_prompt",
  mvu: "memory_drawer.tab_mvu",
};

function resolvePanel(
  initialPanel: MemoryDrawerPanel | undefined,
  availability: Readonly<Record<MemoryDrawerPanel, boolean>>,
): MemoryDrawerPanel {
  if (initialPanel && availability[initialPanel]) return initialPanel;
  return (Object.keys(availability) as MemoryDrawerPanel[])
    .find((panel) => availability[panel]) ?? 'dict';
}

export const MemoryTableDrawer: React.FC<MemoryTableDrawerProps> = ({
  isOpen,
  onClose,
  activeSession,
  updateSessionMetadata,
  charName,
  enableTableMemory,
  enableAutoSummary,
  enableRecall = false,
  enableMvuVariables = false,
  initialTab
}) => {
  const kernel = useOptionalKernel();
  const {
    setSessionViews, showCustomAlert, showCustomConfirm,
    lastRecalledMemories, lastMemoryAudit,
  } = useUnifiedApp((state) => ({
    setSessionViews: state.setSessionViews,
    showCustomAlert: state.showCustomAlert,
    showCustomConfirm: state.showCustomConfirm,
    lastRecalledMemories: state.lastRecalledMemories,
    lastMemoryAudit: state.lastMemoryAudit,
  }));
  // 本轮提示词审计走独立 Store（见 promptAuditStore），不进 UnifiedAppContext。
  const lastPromptAudit = usePromptAuditSnapshot(activeSession.id);
  const { t } = useTranslation();
  const availability: Readonly<Record<MemoryDrawerPanel, boolean>> = {
    timeline: enableAutoSummary,
    table: enableTableMemory,
    dict: true,
    recall: enableRecall,
    prompt: true,
    mvu: enableMvuVariables,
  };
  const [selectedTab, setSelectedTab] = React.useState<MemoryDrawerPanel | undefined>(initialTab);
  React.useEffect(() => {
    if (isOpen) setSelectedTab(initialTab);
  }, [isOpen, initialTab]);
  const activeTab = resolvePanel(selectedTab, availability);
  const panelTitle = t(PANEL_LABEL_KEYS[activeTab]);
  const availableMemoryPanels = MEMORY_PANELS.filter((panel) => availability[panel]);
  const showMemoryTabBar = MEMORY_PANELS.includes(activeTab) && availableMemoryPanels.length > 1;

  useMobileBackHandler(isOpen, () => {
    onClose();
    return true;
  }, 850);

  if (!isOpen) return null;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        showCloseButton={false}
        overlayClassName="z-50 bg-black/55"
        data-memory-drawer-surface
        data-panel={activeTab}
        data-density="comfortable"
        className="!bottom-0 !top-auto z-50 flex h-[84dvh] max-h-[84dvh] w-full max-w-lg !translate-y-0 flex-col gap-0 overflow-hidden rounded-b-none rounded-t-3xl border-x-0 border-b-0 border-t border-border/70 bg-background p-0 shadow-xl env-bottom data-open:animate-in data-open:fade-in-0 data-open:slide-in-from-bottom-6 data-closed:animate-out data-closed:fade-out-0 data-closed:slide-out-to-bottom-6 sm:!bottom-auto sm:!top-1/2 sm:h-[82vh] sm:max-h-[720px] sm:!-translate-y-1/2 sm:rounded-3xl sm:border [&_button]:touch-manipulation [&_button]:outline-none [&_button]:focus-visible:ring-2 [&_button]:focus-visible:ring-primary/25 [&_button]:disabled:cursor-not-allowed [&_button]:disabled:opacity-50"
      >

        {/* Bottom sheet drag handle (mobile) */}
        <div className="flex shrink-0 justify-center pt-2 sm:hidden" aria-hidden="true">
          <span className="h-1 w-10 rounded-full bg-muted-foreground/25" />
        </div>

        {/* Header Section */}
        <div className="flex min-h-11 items-center justify-between border-b border-border/45 bg-background px-3.5 py-1.5 shrink-0">
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-muted-foreground">{t("memory_drawer.title")}</p>
            <DialogTitle className="truncate text-sm font-semibold tracking-[-0.01em] text-foreground">
              {panelTitle}
            </DialogTitle>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭会话资料"
              className="flex size-9 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-muted hover:text-foreground active:scale-95"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        {/* 日常记忆面板单行切换栏（调试面板 prompt / mvu 保持独立聚焦，不混排） */}
        {showMemoryTabBar && (
          <div className="shrink-0 border-b border-border/45 bg-muted/20 px-3 py-1.5">
            <SegmentedTabs
              ariaLabel={t("memory_drawer.title")}
              value={activeTab}
              onChange={(next) => setSelectedTab(next)}
              items={availableMemoryPanels.map((panel) => ({
                id: panel,
                label: t(PANEL_LABEL_KEYS[panel]),
              }))}
            />
          </div>
        )}

        {/* Inner Content Area */}
        <div
          className={`min-h-0 flex-1 ${activeTab === 'timeline'
            ? 'flex flex-col overflow-hidden'
            : 'overflow-y-auto p-4'}`}
          // 底部留白叠加系统安全区：三键/手势条会盖住滚动内容的最后一行。
          // 内联样式而非 Tailwind 任意值——任意值里的 calc 漏掉空格会被整条丢弃。
          style={activeTab === 'timeline' ? undefined : { paddingBottom: 'calc(1rem + var(--safe-area-bottom, 0px))' }}
        >
          <React.Suspense fallback={<MemoryTabFallback />}>

          {/* 故事年表面板 */}
          {activeTab === 'timeline' && (
            <StoryTimelineView />
          )}

          {/* 状态数据面板 */}
          {activeTab === 'table' && (
            <TableMemoryTab
              activeSession={activeSession}
              updateSessionMetadata={updateSessionMetadata}
              charName={charName}
              showCustomAlert={showCustomAlert}
              showCustomConfirm={showCustomConfirm}
            />
          )}

          {/* 记忆词典面板 */}
          {activeTab === 'dict' && (
            <DictTab
              activeSession={activeSession}
              showCustomAlert={showCustomAlert}
              showCustomConfirm={showCustomConfirm}
            />
          )}

          {/* 唤醒记忆面板 */}
          {activeTab === 'recall' && (
            <RecallTab
              activeSession={activeSession}
              updateSessionMetadata={updateSessionMetadata}
              lastRecalledMemories={lastRecalledMemories}
              lastMemoryAudit={lastMemoryAudit}
            />
          )}

          {/* 本轮提示词面板 */}
          {activeTab === 'prompt' && (
            <PromptAuditTab audit={lastPromptAudit} />
          )}

          {/* 角色变量面板 */}
          {activeTab === 'mvu' && (
            <MvuVariablesTabContent
              variables={kernel?.hasService(KernelServices.CompatibilityRuntime)
                ? kernel
                    .getService<ICompatibilityRuntimeService>(KernelServices.CompatibilityRuntime)
                    .readState(activeSession)
                : {}}
              onSave={async (newVars) => {
                const compatibilityRuntime = kernel?.hasService(KernelServices.CompatibilityRuntime)
                  ? kernel.getService<ICompatibilityRuntimeService>(KernelServices.CompatibilityRuntime)
                  : null;
                if (!compatibilityRuntime?.isEnabled()) {
                  throw new Error("SILLY_TAVERN_COMPATIBILITY_RUNTIME_DISABLED");
                }
                const nextSession = compatibilityRuntime.writeState(activeSession, newVars);
                await updateSessionMetadata(nextSession.id, {
                  variables: undefined,
                  runtimePluginState: nextSession.runtimePluginState,
                });
                setSessionViews((prev) => prev.map((s) => (s.id === nextSession.id ? nextSession : s)));
                try {
                  if (kernel?.hasService(KernelServices.CompatibilityRuntime)) {
                    kernel
                      .getService<ICompatibilityRuntimeService>(KernelServices.CompatibilityRuntime)
                      .notifyStateChanged(nextSession);
                  }
                } catch (e) {
                  console.warn("[MemoryTableDrawer] notifyVariablesUpdated failed:", e);
                }
                showCustomAlert(t("memory_drawer.mvu_save_success"));
              }}
            />
          )}
          </React.Suspense>
        </div>
      </DialogContent>
    </Dialog>
  );
};

function MemoryTabFallback() {
  return (
    <div className="flex min-h-32 items-center justify-center gap-2 text-xs text-muted-foreground" role="status">
      <LoaderCircle className="size-4 animate-spin text-primary" aria-hidden="true" />
      正在加载当前面板…
    </div>
  );
}
