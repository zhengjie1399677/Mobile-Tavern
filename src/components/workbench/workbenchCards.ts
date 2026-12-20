import type React from "react";
import { ResourceOverviewWidget } from "./ResourceOverviewWidget";
import { ApiHealthWidget } from "./ApiHealthWidget";
import { SessionRankWidget } from "./SessionRankWidget";
import { TokenPerformanceWidget } from "./TokenPerformanceWidget";
import { HostStorageMetricsWidget } from "./HostStorageMetricsWidget";
import { ToolCapabilitiesWidget } from "./ToolCapabilitiesWidget";

/**
 * 工作台卡片清单（唯一来源）。
 *
 * 顺序、标题与组件都从这里取：布局编辑器按同一份清单渲染开关与排序按钮，
 * 工作台按用户布局渲染卡片。新增卡片只需在这里追加一条，旧布局会自动把它补到末尾。
 */
export interface WorkbenchCardDefinition {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly component: React.ComponentType;
}

export const WORKBENCH_CARDS: readonly WorkbenchCardDefinition[] = [
  {
    id: "resource-overview",
    title: "资源总览与快捷维护",
    description: "角色、会话、预设、世界书计数与快捷操作",
    component: ResourceOverviewWidget,
  },
  {
    id: "api-health",
    title: "API 与后台任务状态",
    description: "当前模型、主机与总结/推理开关状态",
    component: ApiHealthWidget,
  },
  {
    id: "token-performance",
    title: "Token 与生成性能",
    description: "输出 Token、耗时与 tok/s",
    component: TokenPerformanceWidget,
  },
  {
    id: "session-rank",
    title: "会话活跃排行",
    description: "按轮次 / 字数排 Top 5",
    component: SessionRankWidget,
  },
  {
    id: "storage",
    title: "本地存储与持久化",
    description: "IndexedDB 容量与健康度",
    component: HostStorageMetricsWidget,
  },
  {
    id: "tools",
    title: "扩展能力（MCP / Tool）",
    description: "外部来源、插件与单工具诊断",
    component: ToolCapabilitiesWidget,
  },
];

export const WORKBENCH_CARD_IDS: readonly string[] = WORKBENCH_CARDS.map((card) => card.id);

export function findWorkbenchCard(id: string): WorkbenchCardDefinition | null {
  return WORKBENCH_CARDS.find((card) => card.id === id) ?? null;
}
