import { lazy } from "react";
import {
  type EffectDisposer,
  type IKernel,
} from "@/src/application/serviceContracts";
import { loadChatTab } from "./mainTabLoaders";

// 主 Tab 均为独立业务域。仅在用户首次进入时下载，避免低频设置、世界书和调试沙盒阻塞首屏。
const CharactersTab = lazy(() => import("../tabs/CharactersTab"));
const ChatHistoryTab = lazy(() => import("../tabs/ChatHistoryTab"));
const ChatTab = lazy(loadChatTab);
const ResourcesTab = lazy(() => import("../tabs/ResourcesTab"));
const GlobalWorldbookTab = lazy(() => import("../tabs/GlobalWorldbookTab"));
const WorkbenchTab = lazy(() => import("../tabs/WorkbenchTab"));
const SettingsTab = lazy(() => import("../tabs/SettingsTab"));
const PlaygroundTab = lazy(() => import("../tabs/PlaygroundTab"));

/** 应用层组合根：将 React 页面注册到主界面 Tab 扩展点。底栏固定 4 个入口（角色 / 会话 / 资源 / 设置），社区已下线。 */
export async function registerMainTabExtensions(kernel: IKernel): Promise<EffectDisposer> {
  const disposers: EffectDisposer[] = [];
  const register = (extension: Parameters<IKernel["registerExtension"]>[0]): void => {
    disposers.push(kernel.registerExtension(extension));
  };
  const disposeAll = async (): Promise<void> => {
    const errors: unknown[] = [];
    for (let index = disposers.length - 1; index >= 0; index--) {
      try {
        await disposers[index]();
      } catch (error: unknown) {
        errors.push(error);
      }
    }
    if (errors.length > 0) throw new AggregateError(errors, "MAIN_TAB_EXTENSIONS_DISPOSE_FAILED");
  };

  try {
    register({ id: "characters", targetPoint: "main:tabs", priority: 100, value: CharactersTab, meta: { name: "角色", icon: "VenetianMask", showInBottomBar: true } });
    register({ id: "chat-history", targetPoint: "main:tabs", priority: 90, value: ChatHistoryTab, meta: { name: "会话", icon: "MessageSquare", showInBottomBar: true, highlightOnActiveTabs: ["chat-history", "chat"] } });
    register({ id: "chat", targetPoint: "main:tabs", priority: 80, value: ChatTab, meta: { name: "对话", showInBottomBar: false } });
    register({ id: "resources", targetPoint: "main:tabs", priority: 75, value: ResourcesTab, meta: { name: "资源", icon: "Library", showInBottomBar: true, highlightOnActiveTabs: ["resources", "global-worldbook", "workbench"] } });
    register({ id: "workbench", targetPoint: "main:tabs", priority: 72, value: WorkbenchTab, meta: { name: "工作台", icon: "LayoutGrid", showInBottomBar: false } });
    register({ id: "global-worldbook", targetPoint: "main:tabs", priority: 70, value: GlobalWorldbookTab, meta: { name: "世界书", icon: "Book", showInBottomBar: false } });
    register({ id: "settings", targetPoint: "main:tabs", priority: 60, value: SettingsTab, meta: { name: "设置", icon: "Settings", showInBottomBar: true } });
    register({ id: "playground", targetPoint: "main:tabs", priority: 50, value: PlaygroundTab, meta: { name: "沙盒", showInBottomBar: false } });
  } catch (error: unknown) {
    try {
      await disposeAll();
    } catch (cleanupError: unknown) {
      throw new AggregateError([error, cleanupError], "MAIN_TAB_EXTENSIONS_REGISTER_FAILED");
    }
    throw error;
  }

  let active = true;
  return async () => {
    if (!active) return;
    active = false;
    await disposeAll();
  };
}
