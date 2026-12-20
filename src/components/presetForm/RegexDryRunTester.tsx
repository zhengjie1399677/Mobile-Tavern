import React from "react";
import { FlaskConical, ChevronDown, ChevronUp } from "lucide-react";
import type { RegexScript } from "../../types";
import { runRegexScript } from "../../compatibility/sillytavern/regexEngine";

interface RegexDryRunTesterProps {
  readonly scripts: readonly RegexScript[];
  readonly charName?: string;
  readonly userName?: string;
}

interface TraceItem {
  id: string;
  name: string;
  changed: boolean;
}

/**
 * 轻量离线正则对比测试器：逐条跑完当前启用脚本，列出命中条目与最终输出。
 * 纯前端计算，不读写存储，不修改消息历史。
 */
export function RegexDryRunTester({
  scripts,
  charName,
  userName,
}: RegexDryRunTesterProps): React.JSX.Element {
  const [open, setOpen] = React.useState(false);
  const [sampleText, setSampleText] = React.useState("");
  const [mode, setMode] = React.useState<"render" | "prompt">("render");

  const result = React.useMemo(() => {
    if (!open || !sampleText) return null;
    let current = sampleText;
    const traces: TraceItem[] = [];
    for (const script of scripts) {
      if (script.disabled) continue;
      if (mode === "render" && script.promptOnly && !script.markdownOnly) continue;
      if (mode === "prompt" && script.markdownOnly && !script.promptOnly) continue;
      const before = current;
      try {
        current = runRegexScript(script, current, {
          charName,
          userName,
        });
      } catch {
        // 单条异常正则不影响其他规则演练
      }
      if (current !== before) {
        traces.push({
          id: script.id,
          name: script.scriptName || script.id,
          changed: true,
        });
      }
    }
    return {
      output: current,
      traces,
      cleared: sampleText.trim().length > 0 && current.trim().length === 0,
    };
  }, [open, sampleText, scripts, mode, charName, userName]);

  return (
    <div className="rounded-xl border border-border/60 bg-background/50 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-xs font-semibold text-foreground/90 hover:bg-muted/40 transition"
      >
        <span className="flex items-center gap-1.5">
          <FlaskConical className="w-3.5 h-3.5 text-primary" />
          <span>正则演练（对比测试）</span>
        </span>
        {open ? <ChevronUp className="w-4 h-4 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
      </button>

      {open && (
        <div className="p-3 pt-2 border-t border-border/40 space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground">
              测试当前列表内 {scripts.filter((s) => !s.disabled).length} 条启用规则
            </span>
            <div className="flex items-center gap-1 rounded-lg bg-muted/50 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setMode("render")}
                className={`px-2 py-0.5 rounded-md font-medium transition ${
                  mode === "render"
                    ? "bg-background text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                前端显示
              </button>
              <button
                type="button"
                onClick={() => setMode("prompt")}
                className={`px-2 py-0.5 rounded-md font-medium transition ${
                  mode === "prompt"
                    ? "bg-background text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                发给模型
              </button>
            </div>
          </div>

          <textarea
            value={sampleText}
            onChange={(e) => setSampleText(e.target.value)}
            placeholder="粘贴一段 AI 回复原文，立即查看哪几条正则命中、替换前后差异..."
            rows={3}
            className="w-full rounded-lg border border-border/70 bg-background px-2.5 py-2 text-xs text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus:ring-1 focus:ring-primary resize-y"
          />

          {result && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-muted-foreground">
                  命中 {result.traces.length} 条：
                </span>
                {result.traces.length === 0 ? (
                  <span className="text-muted-foreground">无变化</span>
                ) : (
                  result.traces.map((item) => (
                    <span key={item.id} className="ui-status-chip ui-status-chip-info text-[11px]">
                      {item.name}
                    </span>
                  ))
                )}
                {result.cleared && (
                  <span className="ui-status-chip ui-status-chip-warning text-[11px]">
                    注意：替换后正文为空
                  </span>
                )}
              </div>

              <div className="rounded-lg border border-border/60 bg-muted/30 p-2.5 text-[11px] font-mono whitespace-pre-wrap break-words max-h-48 overflow-y-auto text-foreground/90">
                {result.output || "（空）"}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
