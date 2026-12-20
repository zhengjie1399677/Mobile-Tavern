import { useMemo } from "react";
import type { ActivityDayMetric, ActivityGenerationStats } from "../../domain/analytics/activityAggregation";
import { useWorkbenchActivity } from "./WorkbenchActivityProvider";

/** 近 7 天趋势数据点（保留旧导出名）。 */
export type DayMetric = ActivityDayMetric;

export interface ActivityMetricsResult {
  /** 本地日 → 消息数（近窗口全量历史，不依赖界面已水合的消息窗口）。 */
  dailyHeatmap: Map<string, number>;
  todayCount: number;
  todaySessionCount: number;
  last7Days: DayMetric[];
  /** 今日各本地小时 → 消息数，长度 24。 */
  hourlyDistribution: number[];
  maxDailyCount: number;
  /** 当前本地日键：跨午夜由统一时间基准自动翻转。 */
  todayKey: string;
  /** 会话目录里的总会话数（不是「已加载页」条数）。 */
  totalSessionCount: number;
  /** 助手回复的用量与生成耗时汇总。 */
  generation: ActivityGenerationStats;
}

/**
 * 工作台活动指标的只读视图。
 * 数据来自 `WorkbenchActivityProvider` 里的唯一聚合快照。
 */
export function useActivityMetrics(): ActivityMetricsResult {
  const { activity, todayKey } = useWorkbenchActivity();

  return useMemo<ActivityMetricsResult>(() => ({
    dailyHeatmap: activity.dailyHeatmap,
    todayCount: activity.todayCount,
    todaySessionCount: activity.todaySessionCount,
    last7Days: activity.last7Days,
    hourlyDistribution: activity.hourlyDistribution,
    maxDailyCount: activity.maxDailyCount,
    todayKey,
    totalSessionCount: activity.totalSessionCount,
    generation: activity.generation,
  }), [activity, todayKey]);
}
