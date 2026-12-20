import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useUnifiedApp } from "../../UnifiedAppContext";
import {
  createEmptyWorkbenchActivitySnapshot,
  loadWorkbenchActivitySnapshot,
  type WorkbenchActivitySnapshot,
} from "../../application/useCases/workbenchActivityUseCases";
import { useLocalDayClock } from "../../hooks/useLocalDayClock";
import { Logger } from "../../utils/logger";

const logger = Logger.create("WorkbenchActivityProvider");

/** 会话状态变化（流式渲染期间每 ~60ms 一次）合并到一次刷新，避免每拍重算全量指标。 */
const ACTIVITY_REFRESH_DEBOUNCE_MS = 600;

export interface WorkbenchActivityContextValue {
  activity: WorkbenchActivitySnapshot;
  todayKey: string;
}

const WorkbenchActivityContext = createContext<WorkbenchActivityContextValue | null>(null);

/** 无 Provider（组件被单独渲染）时的降级值：只返回空快照，不发起任何 IO。 */
const FALLBACK_CONTEXT: WorkbenchActivityContextValue = (() => {
  const activity = createEmptyWorkbenchActivitySnapshot(Date.now());
  return {
    activity,
    todayKey: activity.dayKey,
  };
})();

export const WorkbenchActivityProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { sessions, totalSessionCount, activeTab } = useUnifiedApp((state) => ({
    sessions: state.sessions,
    totalSessionCount: state.totalSessionCount,
    activeTab: state.activeTab,
  }));
  const { dayKey, touch } = useLocalDayClock();

  const [activity, setActivity] = useState<WorkbenchActivitySnapshot>(() =>
    createEmptyWorkbenchActivitySnapshot(Date.now()),
  );

  const activityRef = useRef(activity);
  const isMountedRef = useRef(true);
  /** 串行化加载：避免跨午夜翻转等并发触发同时发起两次扫描。 */
  const loadChainRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const directorySessionCount = typeof totalSessionCount === "number" && Number.isFinite(totalSessionCount)
    ? totalSessionCount
    : (Array.isArray(sessions) ? sessions.length : 0);

  const runLoad = useCallback((now: number) => {
    const task = loadChainRef.current.then(async () => {
      if (!isMountedRef.current) return;
      try {
        const next = await loadWorkbenchActivitySnapshot({
          now,
          totalSessionCount: directorySessionCount,
          previous: activityRef.current,
        });
        if (!isMountedRef.current || next === activityRef.current) return;
        activityRef.current = next;
        setActivity(next);
      } catch (error: unknown) {
        // 读取失败（存储不可用/事务中止）时保留上一次快照，工作台退化为旧数据而不是空白崩溃。
        logger.warn("工作台活动聚合读取失败，沿用上一次快照", { error });
      }
    });
    loadChainRef.current = task.catch(() => undefined);
    return task;
  }, [directorySessionCount]);

  useEffect(() => {
    // 主 Tab 是 Keep-Alive：隐藏页签不重算，重新激活时再由本 effect 补一次刷新。
    if (activeTab !== "workbench" && activeTab !== "resources") return;
    const timer = window.setTimeout(() => {
      // 统一时间基准：窗口 / 今日边界 / dayKey 都由这一次取时推导。
      runLoad(touch());
    }, ACTIVITY_REFRESH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [activeTab, dayKey, sessions, directorySessionCount, runLoad, touch]);

  const value = useMemo<WorkbenchActivityContextValue>(
    () => ({ activity, todayKey: dayKey }),
    [activity, dayKey],
  );

  return (
    <WorkbenchActivityContext.Provider value={value}>{children}</WorkbenchActivityContext.Provider>
  );
};

/** 工作台卡片读取聚合数据的唯一入口；无 Provider 时返回稳定降级值。 */
export function useWorkbenchActivity(): WorkbenchActivityContextValue {
  return useContext(WorkbenchActivityContext) ?? FALLBACK_CONTEXT;
}
