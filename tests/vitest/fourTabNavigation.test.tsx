import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { createKernel } from "../../src/kernel/Kernel";
import { registerMainTabExtensions } from "../../src/composition/registerMainTabExtensions";
import { getVisibleBottomBarTabs } from "../../src/domain/ui/mainTabVisibility";
import { LanguageProvider } from "../../src/contexts/LanguageContext";
import ResourcesTab from "../../src/tabs/ResourcesTab";

vi.mock("../../src/tabs/GlobalWorldbookTab", () => ({
  default: () => <div data-testid="mock-worldbook">Worldbook</div>,
}));
vi.mock("../../src/components/presetForm/PresetForm", () => ({
  default: () => <div data-testid="mock-presets">Presets</div>,
}));
vi.mock("../../src/tabs/WorkbenchTab", () => ({
  default: () => <div data-testid="mock-workbench">Workbench</div>,
}));

describe("四页签底栏与移除社区入口", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", {
      getItem: vi.fn((key: string) => (key === "mobile_tavern_language" ? "zh-CN" : null)),
      setItem: vi.fn(),
      removeItem: vi.fn(),
      clear: vi.fn(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("底栏固定注册 4 个核心入口且不再注册社区", async () => {
    const kernel = createKernel();
    const dispose = await registerMainTabExtensions(kernel);
    const allTabs = kernel.getExtensions("main:tabs");

    expect(allTabs.some((tab) => tab.id === "community")).toBe(false);
    expect(getVisibleBottomBarTabs(allTabs, []).map((tab) => tab.id)).toEqual([
      "characters",
      "chat-history",
      "resources",
      "settings",
    ]);
    // 旧 hiddenMainTabs 含有已下线或已折叠页签 ID 时不得误伤新的 resources 页签。
    expect(
      getVisibleBottomBarTabs(allTabs, ["community", "workbench", "global-worldbook"]).map((tab) => tab.id),
    ).toEqual([
      "characters",
      "chat-history",
      "resources",
      "settings",
    ]);
    // 兼容路由页签仍保持隐藏注册。
    expect(allTabs.some((tab) => tab.id === "global-worldbook" && tab.meta?.showInBottomBar === false)).toBe(true);
    expect(allTabs.some((tab) => tab.id === "workbench" && tab.meta?.showInBottomBar === false)).toBe(true);

    await dispose();
    await kernel.destroy();
  });

  it("ResourcesTab 默认呈现世界书，并提供预设与正则、工作台三个子页签", async () => {
    render(
      <LanguageProvider>
        <ResourcesTab />
      </LanguageProvider>,
    );

    expect(screen.getByRole("tab", { name: "世界书" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "预设与正则" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "工作台" })).toBeInTheDocument();
    expect(await screen.findByTestId("mock-worldbook")).toBeInTheDocument();
  });
});
