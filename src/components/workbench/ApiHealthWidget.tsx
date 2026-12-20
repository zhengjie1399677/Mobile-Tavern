import React, { useSyncExternalStore } from "react";
import { Activity, Settings } from "lucide-react";
import { Button } from "@/src/components/ui/button";
import {
  getLlmDiagnosticsSnapshot,
  subscribeLlmDiagnostics,
} from "../../application/diagnostics/llmDiagnosticsStore";
import { useUnifiedApp } from "../../UnifiedAppContext";

interface ApiHealthWidgetProps {
  className?: string;
}

function readEndpointHost(baseUrl: string | undefined): string {
  const raw = baseUrl?.trim();
  if (!raw) return "未配置";
  try {
    return new URL(raw).hostname;
  } catch {
    return "自定义地址";
  }
}

function formatDuration(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.round(ms)}ms`;
}

export const ApiHealthWidget = React.memo(function ApiHealthWidget({
  className = "",
}: ApiHealthWidgetProps) {
  const { settings, setActiveTab } = useUnifiedApp((state) => ({
    settings: state.settings,
    setActiveTab: state.setActiveTab,
  }));
  const diagnostics = useSyncExternalStore(
    subscribeLlmDiagnostics,
    getLlmDiagnosticsSnapshot,
    getLlmDiagnosticsSnapshot,
  );

  const api = settings?.api;
  const memory = settings?.memory;
  const endpointHost = readEndpointHost(api?.baseUrl);
  const modelName = api?.modelName?.trim() || "未选择模型";
  const hasApiKey = Boolean(api?.apiKey?.trim());
  const autoSummaryEnabled = memory?.enableAutoSummary !== false;
  const triggerRounds = memory?.summaryTriggerTurns || memory?.recentTurns || 6;
  const disableReasoning = Boolean(api?.disableReasoning);
  const forceBasicParams = Boolean(api?.forceBasicParams);
  const htmlEnabled = settings?.enableHtmlRendering ?? true;
  const scriptEnabled = Boolean(settings?.enableScriptExecution);
  const { lastRequest, autoSummary } = diagnostics;

  return (
    <section
      data-ui="workbench-api-health"
      className={`rounded-2xl border border-border/70 bg-card p-3.5 shadow-xs space-y-3 ${className}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="ui-section-eyebrow">DIAGNOSTICS</p>
          <h2 className="text-sm font-bold text-foreground">API 与后台任务状态</h2>
        </div>
        <span className={hasApiKey ? "ui-status-chip ui-status-chip-ok" : "ui-status-chip ui-status-chip-warn"}>
          {hasApiKey ? "已配置 Key" : "未填 Key / 体验"}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-1.5 rounded-xl border border-border/60 bg-muted/25 px-3 py-2 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-muted-foreground shrink-0">当前模型</span>
          <span className="truncate font-mono font-semibold text-foreground">{modelName}</span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-muted-foreground shrink-0">服务主机</span>
          <span className="truncate font-mono text-foreground">{endpointHost}</span>
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-border/40 pt-1.5">
          <span className="text-[11px] text-muted-foreground shrink-0">最近请求</span>
          {lastRequest ? (
            <span className="truncate font-mono text-[11px] text-foreground">
              {lastRequest.stream ? "流式" : "非流"} · HTTP {lastRequest.status} · {formatDuration(lastRequest.durationMs)}
            </span>
          ) : (
            <span className="text-[11px] text-muted-foreground">暂无本次会话请求</span>
          )}
        </div>
      </div>

      {lastRequest && lastRequest.retryCount > 0 && (
        <div className="ui-status-chip ui-status-chip-warn w-full justify-start">
          已触发参数自愈重试 ×{lastRequest.retryCount}
          {lastRequest.strippedFields.length > 0
            ? `（已剥离：${lastRequest.strippedFields.join(", ")}）`
            : ""}
        </div>
      )}

      {autoSummary && (autoSummary.status === "cooldown" || autoSummary.status === "skipped") && (
        <div className="ui-status-chip ui-status-chip-warn w-full justify-start">
          自动总结已进入失败冷却（连续 {autoSummary.failures} 次）
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        <span className={autoSummaryEnabled ? "ui-status-chip ui-status-chip-info" : "ui-status-chip"}>
          自动总结：{autoSummaryEnabled ? `开（每 ${triggerRounds} 轮）` : "关"}
        </span>
        <span className={disableReasoning ? "ui-status-chip ui-status-chip-ok" : "ui-status-chip"}>
          主聊天推理：{disableReasoning ? "已关闭" : "允许"}
        </span>
        <span className={forceBasicParams ? "ui-status-chip ui-status-chip-info" : "ui-status-chip"}>
          基础参数模式：{forceBasicParams ? "开" : "关"}
        </span>
        <span className={htmlEnabled ? "ui-status-chip ui-status-chip-ok" : "ui-status-chip"}>
          HTML 渲染：{htmlEnabled ? "开" : "关"}
        </span>
        <span className={scriptEnabled ? "ui-status-chip ui-status-chip-info" : "ui-status-chip"}>
          脚本执行：{scriptEnabled ? "开" : "关"}
        </span>
      </div>

      <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1 min-w-0 truncate">
          <Activity className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
          摘要请求默认关闭推理并启用失败退避
        </span>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => setActiveTab("settings")}
          className="shrink-0 text-primary"
        >
          <Settings className="size-3" aria-hidden="true" />
          配置
        </Button>
      </div>
    </section>
  );
});

export default ApiHealthWidget;
