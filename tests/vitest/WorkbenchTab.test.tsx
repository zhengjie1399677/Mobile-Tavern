import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import WorkbenchTab from "../../src/tabs/WorkbenchTab";
import { ResourceOverviewWidget } from "../../src/components/workbench/ResourceOverviewWidget";
import { ApiHealthWidget } from "../../src/components/workbench/ApiHealthWidget";
import { HostStorageMetricsWidget } from "../../src/components/workbench/HostStorageMetricsWidget";

// Mock useUnifiedApp（布局编辑器需要断言 updateSettings 收到的布局补丁）
vi.mock("../../src/UnifiedAppContext", () => {
  const updateSettings = vi.fn();
  const setActiveTab = vi.fn();
  const handleExportLocalDataBackup = vi.fn().mockResolvedValue(undefined);
  return {
    __mockUpdateSettings: updateSettings,
    __mockSetActiveTab: setActiveTab,
    useUnifiedApp: (selector: (state: Record<string, unknown>) => unknown) =>
      selector({
        sessions: [
          {
            id: "session-1",
            name: "Test Session",
            messages: [
              { id: "m1", sender: "user", content: "Hello", timestamp: Date.now() },
              { id: "m2", sender: "assistant", content: "Hi there!", timestamp: Date.now() },
            ],
          },
        ],
        totalSessionCount: 3,
        characters: [{ id: "char-1", name: "Test Char" }],
        globalLorebook: [{ id: "l1" }, { id: "l2" }],
        customWorldbooks: {
          wb1: { id: "wb1", name: "Book 1", entries: [{ id: "e1" }] },
        },
        settings: {
          ambientGlowIntensity: 0,
          savedPresets: [{ id: "p1" }, { id: "p2" }],
          enableHtmlRendering: true,
          enableScriptExecution: false,
          api: {
            baseUrl: "https://api.example.com/v1",
            apiKey: "sk-secret-value",
            modelName: "gemini-helium",
            disableReasoning: false,
            forceBasicParams: true,
          },
          memory: {
            enableAutoSummary: true,
            summaryTriggerTurns: 6,
            recentTurns: 6,
          },
        },
        updateSettings,
        setActiveTab,
        handleExportLocalDataBackup,
        showCustomAlert: vi.fn(),
        showCustomConfirm: vi.fn(),
        showCustomPrompt: vi.fn(),
        getKernelService: vi.fn(),
      }),
  };
});

// Mock toolPluginManagementUseCases
vi.mock("../../src/application/useCases/toolPluginManagementUseCases", () => ({
  toolPluginManagementUseCases: {
    list: vi.fn().mockResolvedValue([
      {
        id: "test.plugin",
        enabled: true,
        manifest: {
          name: "Test Search Plugin",
          version: "1.0.0",
          description: "A test external search plugin",
        },
        sourceVerification: { trustLevel: "official" },
      },
    ]),
    setEnabled: vi.fn().mockResolvedValue(undefined),
  },
}));

// Mock 外部能力源用例：工作台小组件挂载即读取来源列表，测试不应依赖真实 IndexedDB
vi.mock("../../src/application/externalSources/externalSourceUseCases", () => ({
  externalSourceUseCases: {
    list: vi.fn().mockResolvedValue([]),
    setEnabled: vi.fn().mockResolvedValue(undefined),
    save: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(undefined),
    setCredential: vi.fn().mockResolvedValue(undefined),
  },
}));

describe("WorkbenchTab (宿主工作台)", () => {
  it("应该正确挂载工作台与精简后的核心实用卡片", async () => {
    render(<WorkbenchTab />);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByText("宿主工作台")).toBeInTheDocument();
    expect(screen.getByText("Host Engine Ready")).toBeInTheDocument();
    expect(screen.getByText("LOCAL")).toBeInTheDocument();
    expect(screen.getByText("资源总览与快捷维护")).toBeInTheDocument();
    expect(screen.getByText("API 与后台任务状态")).toBeInTheDocument();
  });

  it("布局编辑器可以隐藏卡片并调整卡片顺序", async () => {
    const mockedModule = await import("../../src/UnifiedAppContext") as unknown as {
      __mockUpdateSettings: ReturnType<typeof vi.fn>;
    };

    render(<WorkbenchTab />);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    fireEvent.click(screen.getByLabelText("编辑工作台布局"));
    expect(screen.getByText("工作台布局")).toBeInTheDocument();

    fireEvent.click(screen.getAllByLabelText("显示 资源总览与快捷维护")[0]);
    const hidePatch = mockedModule.__mockUpdateSettings.mock.calls.at(-1)?.[0] as
      | ((previous: Record<string, unknown>) => Record<string, unknown>)
      | undefined;
    expect(hidePatch).toBeTypeOf("function");
    const hiddenSettings = hidePatch!({ existing: true });
    expect(hiddenSettings.workbenchCardLayout).toMatchObject({ hidden: ["resource-overview"] });

    mockedModule.__mockUpdateSettings.mockClear();
    const dragHandle = screen.getByLabelText("拖动 API 与后台任务状态");
    fireEvent.pointerDown(dragHandle, { clientY: 200 });
    fireEvent.pointerMove(window, { clientY: 136 });
    fireEvent.pointerUp(window, { clientY: 136 });
    const movePatch = mockedModule.__mockUpdateSettings.mock.calls.at(-1)?.[0] as
      | ((previous: Record<string, unknown>) => Record<string, unknown>)
      | undefined;
    const movedSettings = movePatch!({});
    const movedOrder = (movedSettings.workbenchCardLayout as { order: string[] }).order;
    expect(movedOrder[0]).toBe("api-health");
    expect(movedOrder[1]).toBe("resource-overview");
  });

  it("资源总览卡片展示真实统计并支持跳转", () => {
    render(<ResourceOverviewWidget />);
    expect(screen.getByText("资源总览与快捷维护")).toBeInTheDocument();
    expect(screen.getByText("角色卡")).toBeInTheDocument();
    expect(screen.getByText("会话")).toBeInTheDocument();
    expect(screen.getByText("预设")).toBeInTheDocument();
    expect(screen.getByText("世界书条目")).toBeInTheDocument();
    expect(screen.getByText("导出本地备份")).toBeInTheDocument();
  });

  it("API 状态卡片脱敏展示主机且不暴露 API Key", () => {
    render(<ApiHealthWidget />);
    expect(screen.getByText("API 与后台任务状态")).toBeInTheDocument();
    expect(screen.getByText("gemini-helium")).toBeInTheDocument();
    expect(screen.getByText("api.example.com")).toBeInTheDocument();
    expect(screen.queryByText(/sk-secret-value/)).not.toBeInTheDocument();
    expect(screen.getByText(/自动总结：开/)).toBeInTheDocument();
  });

  it("本地存储指标组件能正常展示会话与实体统计", () => {
    render(<HostStorageMetricsWidget />);
    expect(screen.getByText("本地存储与持久化")).toBeInTheDocument();
    expect(screen.getByText("IndexedDB 数据健康度")).toBeInTheDocument();
    expect(screen.getByText("健康")).toBeInTheDocument();
  });
});
