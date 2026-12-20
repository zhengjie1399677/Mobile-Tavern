import type { ComponentType } from "react";
import { cn } from "@/src/lib/utils";

export interface SegmentedTabItem<TId extends string> {
  readonly id: TId;
  readonly label: string;
  readonly icon?: ComponentType<{ className?: string }>;
}

interface SegmentedTabsProps<TId extends string> {
  readonly items: readonly SegmentedTabItem<NoInfer<TId>>[];
  readonly value: TId;
  readonly onChange: (next: TId) => void;
  readonly ariaLabel: string;
  readonly className?: string;
}

/** 统一的分段胶囊页签条，收敛圆角、字号、激活态与焦点环。 */
export function SegmentedTabs<TId extends string>({
  items,
  value,
  onChange,
  ariaLabel,
  className,
}: SegmentedTabsProps<TId>) {
  return (
    <div role="tablist" aria-label={ariaLabel} className={cn("ui-segmented-bar", className)}>
      {items.map((item) => {
        const Icon = item.icon;
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            data-active={active ? "true" : "false"}
            onClick={() => onChange(item.id)}
            className="ui-segmented-tab"
          >
            {Icon && <Icon className="size-3.5 shrink-0" aria-hidden="true" />}
            <span>{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}
