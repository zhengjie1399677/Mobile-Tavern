import React, { useEffect, useState, useCallback, useRef, useMemo } from "react";
import {
  Wrench,
  Check,
  Power,
  ShieldCheck,
  Sparkles,
  Globe,
  ChevronDown,
  ChevronRight,
  RefreshCw,
  AlertCircle,
  Plus,
  Trash2,
  Gauge,
  Play,
  Key,
} from "lucide-react";
import { toolPluginManagementUseCases } from "../../application/useCases/toolPluginManagementUseCases";
import { syncExternalSourceToolMounts } from "../../application/useCases/externalSourceToolMounting";
import { externalSourceUseCases } from "../../application/externalSources/externalSourceUseCases";
import {
  candidateToExternalSource,
  type ParsedMcpSourceCandidate,
} from "../../application/externalSources/thirdPartyMcpParser";
import { ThirdPartyMcpImportModal } from "./ThirdPartyMcpImportModal";
import { ToolPlaygroundModal } from "./ToolPlaygroundModal";
import type { InstalledToolPlugin, ToolPluginInspection } from "../../domain/toolPlugins";
import type {
  ExternalCapabilitySnapshot,
  ExternalSourceRuntimeDiagnostics,
  ExternalToolDescriptor,
} from "../../domain/externalSources/contracts";
import type { StoredExternalSource } from "../../infrastructure/externalSources/externalSourceStorage";
import {
  KernelServices,
  type IExternalSourceRuntimeService,
  type IToolPluginRuntimeService,
} from "../../application/serviceContracts";
import { useUnifiedApp } from "../../UnifiedAppContext";
import { useOptionalKernel } from "../../contexts/KernelContext";
import { setExternalCapabilitiesEnabled } from "../../application/externalSources/externalCapabilityGate";
import { Switch } from "@/src/components/ui/switch";
import { Button } from "@/src/components/ui/button";
import { SegmentedTabs } from "@/src/components/ui/segmented-tabs";

interface ToolCapabilitiesWidgetProps {
  className?: string;
}

export const ToolCapabilitiesWidget: React.FC<ToolCapabilitiesWidgetProps> = ({
  className = "",
}) => {
  // 组件可能在无 KernelProvider 的隔离测试里渲染，这里用可选内核，缺失时跳过挂载同步。
  const kernel = useOptionalKernel();
  const { showCustomAlert, showCustomConfirm, showCustomPrompt, getKernelService, settings, updateSettings } =
    useUnifiedApp((state) => ({
      showCustomAlert: state.showCustomAlert,
      showCustomConfirm: state.showCustomConfirm,
      showCustomPrompt: state.showCustomPrompt,
      getKernelService: state.getKernelService,
      settings: state.settings,
      updateSettings: state.updateSettings,
    }));
  const externalCapabilitiesEnabled = settings?.enableExternalCapabilities === true;

  // 默认标签为 mcp（以第三方兼容为主）
  const [activeTab, setActiveTab] = useState<"mcp" | "plugin">("mcp");

  // 原生插件状态
  const [plugins, setPlugins] = useState<InstalledToolPlugin[]>([]);
  const [pluginsLoading, setPluginsLoading] = useState(false);
  const [officialPlugins, setOfficialPlugins] = useState<ToolPluginInspection[]>([]);

  const installedIds = useMemo(() => new Set(plugins.map((p) => p.id)), [plugins]);
  const displayPlugins: InstalledToolPlugin[] = useMemo(() => {
    return [
      ...plugins,
      ...officialPlugins
        .filter((o) => !installedIds.has(o.manifest.id))
        .map((o) => ({
          id: o.manifest.id,
          manifest: o.manifest,
          enabled: false,
          grantedPermissions: [],
          installedAt: 0,
          updatedAt: 0,
          history: [],
          sourceVerification: o.sourceVerification,
        })),
    ];
  }, [plugins, officialPlugins, installedIds]);

  // MCP 外部能力源状态
  const [mcpSources, setMcpSources] = useState<StoredExternalSource[]>([]);
  const [mcpLoading, setMcpLoading] = useState(false);
  const [diagnostics, setDiagnostics] = useState<ExternalSourceRuntimeDiagnostics | null>(null);
  const [expandedSourceId, setExpandedSourceId] = useState<string | null>(null);
  const [probingId, setProbingId] = useState<string | null>(null);
  const [snapshots, setSnapshots] = useState<Record<string, ExternalCapabilitySnapshot>>({});

  // 延迟测速状态
  const [latencies, setLatencies] = useState<Record<string, number>>({});
  const [isPingingAll, setIsPingingAll] = useState(false);

  // 单工具轻量测试沙盒 (Playground)
  const [testingTool, setTestingTool] = useState<{
    sourceId: string;
    sourceName: string;
    tool: ExternalToolDescriptor;
  } | null>(null);
  const [testInputText, setTestInputText] = useState("{}");
  const [testOutput, setTestOutput] = useState<{
    result: unknown;
    durationMs: number;
    error?: string;
  } | null>(null);
  const [isExecutingTest, setIsExecutingTest] = useState(false);

  // 导入/添加弹窗
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);

  const reloadToolPluginRuntime = useCallback(async () => {
    try {
      await getKernelService<IToolPluginRuntimeService>(KernelServices.ToolConnectors).reload();
    } catch {
      // 测试/降级启动阶段服务可能尚未装载；持久化变更仍视为成功。
    }
  }, [getKernelService]);

  const getRuntime = useCallback((): IExternalSourceRuntimeService | null => {
    try {
      return getKernelService
        ? getKernelService<IExternalSourceRuntimeService>(KernelServices.ExternalSources)
        : null;
    } catch {
      return null;
    }
  }, [getKernelService]);

  const loadPlugins = useCallback(async () => {
    try {
      setPluginsLoading(true);
      const officialPromise =
        typeof toolPluginManagementUseCases.listOfficial === "function"
          ? toolPluginManagementUseCases.listOfficial().catch(() => [] as ToolPluginInspection[])
          : Promise.resolve([] as ToolPluginInspection[]);
      const [list, official] = await Promise.all([
        toolPluginManagementUseCases.list(),
        officialPromise,
      ]);
      setPlugins(list || []);
      setOfficialPlugins(official || []);
    } catch {
      // ignore
    } finally {
      setPluginsLoading(false);
    }
  }, []);

  const loadMcpSources = useCallback(async () => {
    try {
      setMcpLoading(true);
      const sources = await externalSourceUseCases.list();
      setMcpSources(sources);

      const runtime = getRuntime();
      if (runtime) {
        const diags = runtime.getDiagnostics();
        setDiagnostics(diags);

        // 已连接来源的能力快照直接从运行时内存缓存取，不发网络请求
        const snapshotMap: Record<string, ExternalCapabilitySnapshot> = {};
        for (const source of sources) {
          const cached = runtime.getSnapshot(source.id);
          if (cached) snapshotMap[source.id] = cached;
        }
        setSnapshots((prev) => ({ ...prev, ...snapshotMap }));
      }
    } catch {
      // ignore
    } finally {
      setMcpLoading(false);
    }
  }, [getRuntime]);

  // 首次挂载只加载一次：getKernelService 的引用一旦变化就会重算 loadPlugins / loadMcpSources，
  // 无守卫时会把这两处加载变成「effect → setState → 重新渲染 → effect」的无限环。
  const initialLoadDoneRef = useRef(false);
  useEffect(() => {
    if (initialLoadDoneRef.current) return;
    initialLoadDoneRef.current = true;
    void loadPlugins();
    void loadMcpSources();
  }, [loadPlugins, loadMcpSources]);

  // 配置插件密钥凭据
  const handleConfigureCredential = async (plugin: InstalledToolPlugin) => {
    try {
      const cred = plugin.manifest.credentials?.[0];
      if (!cred) return;
      const isPersisted = installedIds.has(plugin.id);
      if (!isPersisted) {
        const official = officialPlugins.find((o) => o.manifest.id === plugin.id);
        if (official) {
          await toolPluginManagementUseCases.install(official);
        }
      }
      const value = await showCustomPrompt(
        `请输入“${cred.label}”。凭据只会加密保存在本地并由宿主注入请求。`,
        "",
        `配置 ${plugin.manifest.name} 密钥`,
        "password",
      );
      if (value === null) return;
      if (value.trim() === "") {
        await toolPluginManagementUseCases.deleteCredential(plugin.id, cred.id);
        showCustomAlert("已清除该插件的密钥凭据。", "密钥已清除");
      } else {
        await toolPluginManagementUseCases.setCredential(plugin.id, cred.id, value.trim());
        showCustomAlert("密钥已加密保存！", "配置成功");
      }
      const updated = await toolPluginManagementUseCases.list();
      setPlugins(updated);
      await reloadToolPluginRuntime();
    } catch (e) {
      showCustomAlert(e instanceof Error ? e.message : String(e), "配置密钥失败");
    }
  };

  // 原生插件启停（无二次安装步骤，开箱即用，按需自动持久化与凭据校验）
  const handleTogglePlugin = async (plugin: InstalledToolPlugin) => {
    try {
      const nextEnabled = !plugin.enabled;
      const isPersisted = installedIds.has(plugin.id);
      if (!isPersisted) {
        const official = officialPlugins.find((o) => o.manifest.id === plugin.id);
        if (official) {
          await toolPluginManagementUseCases.install(official);
        }
      }
      if (nextEnabled) {
        const required = plugin.manifest.permissions.map((p) => p.id);
        if (required.length > 0) {
          await toolPluginManagementUseCases.setPermissions(plugin.id, required);
        }

        const requiredCredentials = plugin.manifest.credentials?.filter((c) => c.required) ?? [];
        if (requiredCredentials.length > 0) {
          const statuses = await toolPluginManagementUseCases.listCredentialStatus(plugin.id);
          const configured = new Set(statuses.filter((s) => s.configured).map((s) => s.id));
          for (const cred of requiredCredentials) {
            if (!configured.has(cred.id)) {
              const value = await showCustomPrompt(
                `该插件需要“${cred.label}”方可工作。\n凭据只会加密保存在本地，不会暴露给外部代码。`,
                "",
                `配置 ${plugin.manifest.name} 凭据`,
                "password",
              );
              if (!value || !value.trim()) {
                // 用户取消或未输入，中止开启
                return;
              }
              await toolPluginManagementUseCases.setCredential(plugin.id, cred.id, value.trim());
            }
          }
        }
      }
      await toolPluginManagementUseCases.setEnabled(plugin.id, nextEnabled);
      const updated = await toolPluginManagementUseCases.list();
      setPlugins(updated);
      // 插件存储变更不会自动通知运行时；不 reload 的话，新启用的工具/命令在重启前不可见。
      await reloadToolPluginRuntime();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const friendlyMsg =
        msg === "TOOL_PLUGIN_REQUIRED_CREDENTIAL_MISSING"
          ? "该插件需要配置 API Key / 凭据后方可启用，请先点击钥匙图标配置密钥。"
          : msg;
      showCustomAlert(friendlyMsg, "切换插件状态失败");
    }
  };

  // MCP 外部能力启停
  const handleToggleMcpSource = async (source: StoredExternalSource) => {
    try {
      const nextEnabled = !source.enabled;
      await externalSourceUseCases.setEnabled(source.id, nextEnabled);
      const runtime = getRuntime();
      if (runtime) {
        await runtime.reload();
      }
      // 启用即自动挂载 / 停用即卸载：自定义 Profile 的显式工具清单跟随变更；
      // 内置 Profile 本身隐式包含所有启用来源，无需改动。
      try {
        if (kernel) {
          const result = syncExternalSourceToolMounts({ kernel, sourceId: source.id, enabled: nextEnabled });
          if (result.reason === "updated") {
            showCustomAlert(
              nextEnabled
                ? "已启用。当前会话与新建会话都可直接调用：输入区点击「调用能力」或输入 /tool。"
                : "已停用并从当前 Profile 卸载。",
              "外部能力",
            );
          }
        }
      } catch (syncError) {
        console.warn("[ToolCapabilitiesWidget] 同步 Profile 工具挂载失败:", syncError);
      }
      await loadMcpSources();
    } catch (e) {
      showCustomAlert(e instanceof Error ? e.message : String(e), "切换外部能力状态失败");
    }
  };

  // 单独触发 MCP 探针与测速
  const handleProbeMcpSource = async (source: StoredExternalSource) => {
    const runtime = getRuntime();
    if (!runtime) return;
    try {
      setProbingId(source.id);
      const t0 = performance.now();
      const snapshot = await runtime.probe(source.id);
      const t1 = performance.now();
      setLatencies((prev) => ({ ...prev, [source.id]: Math.round(t1 - t0) }));
      setSnapshots((prev) => ({ ...prev, [source.id]: snapshot }));
      setDiagnostics(runtime.getDiagnostics());
    } catch (e) {
      showCustomAlert(e instanceof Error ? e.message : String(e), `探测 ${source.displayName} 失败`);
    } finally {
      setProbingId(null);
    }
  };

  // 全局巡检与并行测速
  const handlePingAll = async () => {
    const runtime = getRuntime();
    if (!runtime) return;
    setIsPingingAll(true);
    try {
      const enabledSources = mcpSources.filter((s) => s.enabled);
      const latencyUpdates: Record<string, number> = {};
      await Promise.allSettled(
        enabledSources.map(async (source) => {
          const t0 = performance.now();
          await runtime.probe(source.id);
          const t1 = performance.now();
          latencyUpdates[source.id] = Math.round(t1 - t0);
        })
      );
      setLatencies((prev) => ({ ...prev, ...latencyUpdates }));
      setDiagnostics(runtime.getDiagnostics());
    } finally {
      setIsPingingAll(false);
    }
  };

  // 打开单工具测试沙盒
  const handleOpenToolTest = (source: StoredExternalSource, tool: ExternalToolDescriptor) => {
    setTestingTool({
      sourceId: source.id,
      sourceName: source.displayName,
      tool,
    });
    try {
      const properties = (tool.inputSchema as { properties?: Record<string, unknown> })?.properties;
      if (properties && typeof properties === "object") {
        const sample: Record<string, string> = {};
        for (const key of Object.keys(properties)) {
          sample[key] = "";
        }
        setTestInputText(JSON.stringify(sample, null, 2));
      } else {
        setTestInputText("{}");
      }
    } catch {
      setTestInputText("{}");
    }
    setTestOutput(null);
  };

  // 执行单工具测试
  const handleExecuteToolTest = async () => {
    if (!testingTool) return;
    const runtime = getRuntime();
    if (!runtime) {
      showCustomAlert("外部能力运行时未就绪，无法测试调用", "提示");
      return;
    }
    let parsedInput: unknown = {};
    try {
      parsedInput = JSON.parse(testInputText);
    } catch (e) {
      showCustomAlert(`入参 JSON 格式错误: ${e instanceof Error ? e.message : String(e)}`, "提示");
      return;
    }

    setIsExecutingTest(true);
    setTestOutput(null);
    try {
      const res = await runtime.testCallTool(
        testingTool.sourceId,
        testingTool.tool.localName,
        parsedInput
      );
      setTestOutput(res);
    } catch (e) {
      setTestOutput({
        result: null,
        durationMs: 0,
        error: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setIsExecutingTest(false);
    }
  };

  // 删除 MCP 来源
  const handleDeleteMcpSource = async (source: StoredExternalSource) => {
    const confirmed = await showCustomConfirm(
      `确定要删除外部能力源「${source.displayName}」吗？已配置的凭据也将一并移除。`,
      "删除外部能力源"
    );
    if (!confirmed) return;

    try {
      await externalSourceUseCases.remove(source.id);
      const runtime = getRuntime();
      if (runtime) await runtime.reload();
      if (expandedSourceId === source.id) setExpandedSourceId(null);
      await loadMcpSources();
    } catch (e) {
      showCustomAlert(e instanceof Error ? e.message : String(e), "删除外部能力源失败");
    }
  };

  // 保存解析出的第三方服务
  const handleSaveCandidates = async (candidates: readonly ParsedMcpSourceCandidate[]) => {
    try {
      const runtime = getRuntime();
      for (const candidate of candidates) {
        const source = candidateToExternalSource(candidate);
        await externalSourceUseCases.save(source);
        if (candidate.rawSecret) {
          await externalSourceUseCases.setCredential(candidate, candidate.rawSecret);
        }
      }
      if (runtime) await runtime.reload();
      await loadMcpSources();
      setIsImportModalOpen(false);
      showCustomAlert(`成功导入并启用 ${candidates.length} 个第三方 MCP 服务`, "导入完成");
    } catch (e) {
      showCustomAlert(e instanceof Error ? e.message : String(e), "导入保存失败");
    }
  };

  // 统计信息
  const activeMcpCount = mcpSources.filter((s) => s.enabled).length;
  const activePluginsCount = plugins.filter((p) => p.enabled).length;

  return (
    <div
      data-ui="tool-capabilities-widget"
      className={`relative overflow-hidden rounded-2xl border border-border/75 bg-card p-3.5 shadow-sm transition-all ${className}`}
    >
      {/* 头部标题与简洁分类切签 */}
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Globe className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs font-bold tracking-tight text-foreground">扩展能力</h3>
            <p className="truncate text-[11px] text-muted-foreground">第三方 MCP 与宿主 Tool</p>
          </div>
        </div>

        <SegmentedTabs
          ariaLabel="扩展能力分类"
          value={activeTab}
          onChange={(next) => setActiveTab(next)}
          items={[
            { id: "mcp", label: `MCP (${mcpSources.length})`, icon: Globe },
            { id: "plugin", label: `插件 (${displayPlugins.length})`, icon: Wrench },
          ]}
          className="shrink-0"
        />
      </div>

      {/* 1. MCP 外部能力视界（默认展示） */}
      {activeTab === "mcp" && (
        <div className="space-y-2">
          {/* 总开关：默认关闭。关闭时不连接任何来源、聊天界面也不出现 MCP 入口。 */}
          <div className="flex items-start justify-between gap-3 rounded-xl border border-primary/20 bg-primary/5 p-2.5">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-foreground">启用外部能力（MCP）</p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                默认关闭。开启后聊天快捷栏才出现 MCP 入口，且只能在聊天里手动调用（模型不会自动调用）。
              </p>
            </div>
            <Switch
              size="sm"
              aria-label="启用外部能力"
              checked={externalCapabilitiesEnabled}
              onCheckedChange={(value: boolean) => {
                updateSettings((prev) => ({ ...prev, enableExternalCapabilities: value }));
                setExternalCapabilitiesEnabled(value);
                const runtime = getRuntime();
                if (runtime) void runtime.reload();
              }}
            />
          </div>

          {!externalCapabilitiesEnabled ? (
            <div className="flex min-h-14 items-center justify-center rounded-xl border border-dashed border-border/70 p-3 text-center text-[11px] text-muted-foreground">
              外部能力已关闭。打开上方开关后才能接入 / 启用 MCP 来源。
            </div>
          ) : mcpSources.length === 0 ? (
            <div className="flex min-h-16 flex-col items-center justify-center rounded-xl border border-dashed border-border/70 p-3 text-center text-xs text-muted-foreground">
              <Sparkles className="mb-1 h-4 w-4 text-primary/70" />
              <span>{mcpLoading ? "正在读取 MCP 状态..." : "暂无已接入的第三方 MCP 服务"}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setIsImportModalOpen(true)}
                className="mt-2 border-primary/30 bg-primary/10 text-primary hover:bg-primary/15"
              >
                <Plus className="h-3.5 w-3.5" />
                接入第三方 MCP
              </Button>
            </div>
          ) : (
            <div className="space-y-1.5">
              {mcpSources.map((source) => {
                const isExpanded = expandedSourceId === source.id;
                const isProbing = probingId === source.id;
                const isConnected =
                  diagnostics?.connectedSources?.includes(source.id) ?? false;
                const failureMsg = diagnostics?.failures?.[source.id];
                const snapshot = snapshots[source.id];
                const toolCount = snapshot?.tools?.length ?? 0;
                const latency = latencies[source.id];

                return (
                  <div
                    key={source.id}
                    className="overflow-hidden rounded-xl border border-border/65 bg-muted/25 transition-colors hover:bg-muted/40"
                  >
                    {/* 极简主行：单行紧凑展示 */}
                    <div className="flex items-center justify-between gap-2 p-2">
                      {/* 左侧可点击展开折叠 */}
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedSourceId(isExpanded ? null : source.id)
                        }
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        {/* 状态指示圆点 */}
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${
                            !source.enabled
                              ? "bg-muted-foreground/40"
                              : isConnected
                              ? "bg-primary"
                              : failureMsg
                              ? "bg-destructive"
                              : "bg-muted-foreground"
                          }`}
                        />

                        {/* 标题与紧凑徽标 */}
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-xs font-semibold text-foreground">
                              {source.displayName}
                            </span>
                            {isConnected && toolCount > 0 && (
                              <span className="ui-status-chip-info">
                                {toolCount} 工具
                              </span>
                            )}
                            {latency !== undefined && (
                              <span
                                className={
                                  latency < 300
                                    ? "ui-status-chip-ok"
                                    : latency < 1000
                                    ? "ui-status-chip-warn"
                                    : "ui-status-chip-danger"
                                }
                              >
                                {latency}ms
                              </span>
                            )}
                            {failureMsg && (
                              <span className="ui-status-chip-danger">
                                异常
                              </span>
                            )}
                          </div>
                          <p className="truncate text-[11px] text-muted-foreground">
                            {source.endpoint}
                          </p>
                        </div>

                        {/* 展开指示箭头 */}
                        <div className="text-muted-foreground/70 transition-transform">
                          {isExpanded ? (
                            <ChevronDown className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5" />
                          )}
                        </div>
                      </button>

                      {/* 右侧启停切换 */}
                      <Button
                        type="button"
                        variant={source.enabled ? "secondary" : "outline"}
                        size="xs"
                        onClick={() => handleToggleMcpSource(source)}
                        className={source.enabled ? "ui-status-chip-ok h-6 shrink-0 px-2" : "shrink-0"}
                      >
                        {source.enabled ? (
                          <>
                            <Check className="h-3 w-3" />
                            已启用
                          </>
                        ) : (
                          <>
                            <Power className="h-3 w-3" />
                            停用
                          </>
                        )}
                      </Button>
                    </div>

                    {/* 二次展开详情（点击展开后查看工具与诊断） */}
                    {isExpanded && (
                      <div className="space-y-2 border-t border-border/50 bg-background/50 p-2.5 text-xs">
                        {/* 异常警示信息 */}
                        {failureMsg && (
                          <div className="flex items-start gap-1.5 rounded-lg border border-destructive/25 bg-destructive/10 p-2 text-[11px] text-destructive">
                            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <div className="flex-1 break-all">
                              <p className="font-semibold">连接异常：</p>
                              <p>{failureMsg}</p>
                            </div>
                          </div>
                        )}

                        {/* 工具清单概览与单工具沙盒测试按钮 */}
                        {snapshot?.tools && snapshot.tools.length > 0 ? (
                          <div>
                            <p className="mb-1 text-[11px] font-medium text-muted-foreground">
                              已发现工具 ({snapshot.tools.length})：
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {snapshot.tools.map((t) => (
                                <div
                                  key={t.qualifiedName}
                                  className="flex items-center gap-1 rounded-md border border-border/70 bg-card pl-2 pr-1 py-0.5 text-[11px] font-mono text-foreground"
                                >
                                  <span title={t.description || t.qualifiedName}>
                                    {t.localName}
                                  </span>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="xs"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleOpenToolTest(source, t);
                                    }}
                                    className="h-5 px-1.5 text-primary hover:bg-primary/10"
                                    title="测试此工具"
                                  >
                                    <Play className="h-2.5 w-2.5" />
                                    <span>测试</span>
                                  </Button>
                                </div>
                              ))}
                            </div>
                          </div>
                        ) : isConnected ? (
                          <p className="text-[11px] text-muted-foreground">
                            已连通，尚未发现暴露的工具
                          </p>
                        ) : null}

                        {/* 操作栏 */}
                        <div className="flex items-center justify-between pt-1 text-[11px]">
                          <span className="font-mono text-muted-foreground">
                            协议世代: {source.era}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              disabled={isProbing}
                              onClick={() => handleProbeMcpSource(source)}
                            >
                              <RefreshCw
                                className={`h-3 w-3 ${isProbing ? "animate-spin" : ""}`}
                              />
                              {isProbing ? "探测中..." : "重新探测"}
                            </Button>
                            <Button
                              type="button"
                              variant="destructive"
                              size="xs"
                              onClick={() => handleDeleteMcpSource(source)}
                            >
                              <Trash2 className="h-3 w-3" />
                              删除
                            </Button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}

              {/* 底部快捷导入入口与巡检测速 */}
              <div className="flex items-center justify-between pt-1">
                <span className="font-mono text-[11px] text-muted-foreground">
                  {activeMcpCount} / {mcpSources.length} 来源已启用
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={isPingingAll || activeMcpCount === 0}
                    onClick={handlePingAll}
                  >
                    <Gauge className={`h-3 w-3 ${isPingingAll ? "animate-spin text-primary" : ""}`} />
                    <span>{isPingingAll ? "测速中..." : "一键巡检"}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => setIsImportModalOpen(true)}
                    className="border-primary/30 bg-primary/10 text-primary hover:bg-primary/15"
                  >
                    <Plus className="h-3 w-3" />
                    接入第三方 MCP
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 2. 原生 Tool 插件视界 */}
      {activeTab === "plugin" && (() => {
        const activePluginsCount = displayPlugins.filter((p) => p.enabled).length;

        return (
          <div className="space-y-3">
            {displayPlugins.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border/60 bg-muted/20 p-5 text-center text-xs">
                <Sparkles className="mb-1.5 h-5 w-5 text-muted-foreground/60" />
                <span className="font-semibold text-foreground">
                  {pluginsLoading ? "正在读取插件状态..." : "暂无可用的 Tool 插件"}
                </span>
                <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                  系统已预置 DeepSeek 联网检索、Brave 搜索、设备时间与本地实用小工具。
                </p>
              </div>
            ) : (
              <div className="space-y-1.5">
                {displayPlugins.map((plugin) => (
                  <div
                    key={plugin.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-border/65 bg-muted/25 p-2 transition-colors hover:bg-muted/40"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-xs font-semibold text-foreground">
                          {plugin.manifest.name}
                        </span>
                        <span className="ui-status-chip">
                          v{plugin.manifest.version}
                        </span>
                        {plugin.sourceVerification?.trustLevel === "official" && (
                          <span className="ui-status-chip-info">
                            <ShieldCheck className="h-2.5 w-2.5" />
                            官方
                          </span>
                        )}
                      </div>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {plugin.manifest.description || "无描述"}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {plugin.manifest.credentials && plugin.manifest.credentials.length > 0 && (
                        <Button
                          type="button"
                          variant="outline"
                          size="icon-xs"
                          onClick={() => void handleConfigureCredential(plugin)}
                          title="配置密钥"
                          aria-label={`配置 ${plugin.manifest.name} 密钥`}
                        >
                          <Key className="h-3 w-3 text-primary" />
                        </Button>
                      )}

                      <Button
                        type="button"
                        variant={plugin.enabled ? "secondary" : "outline"}
                        size="xs"
                        onClick={() => handleTogglePlugin(plugin)}
                        className={plugin.enabled ? "ui-status-chip-ok h-6 px-2" : ""}
                      >
                        {plugin.enabled ? (
                          <>
                            <Check className="h-3 w-3" />
                            已启用
                          </>
                        ) : (
                          <>
                            <Power className="h-3 w-3" />
                            停用
                          </>
                        )}
                      </Button>
                    </div>
                  </div>
                ))}
                <div className="pt-1 text-right">
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {activePluginsCount} / {displayPlugins.length} 插件已启用
                  </span>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* 3. 接入第三方 MCP 弹窗 */}
      {isImportModalOpen && (
        <ThirdPartyMcpImportModal
          onClose={() => setIsImportModalOpen(false)}
          onSaveCandidates={handleSaveCandidates}
          showAlert={showCustomAlert}
        />
      )}

      {/* 4. 单工具轻量测试沙盒抽屉/弹窗 (Tool Playground) */}
      {testingTool && (
        <ToolPlaygroundModal
          testingTool={testingTool}
          testInputText={testInputText}
          onTestInputTextChange={setTestInputText}
          isExecutingTest={isExecutingTest}
          onExecuteTest={handleExecuteToolTest}
          onClose={() => setTestingTool(null)}
          testOutput={testOutput}
        />
      )}
    </div>
  );
};

export default ToolCapabilitiesWidget;
