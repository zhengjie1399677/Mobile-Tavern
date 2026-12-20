import { describe, expect, it } from "vitest";
import { buildSillyTavernWorldInfoNodes } from "../../src/application/runtimePlugins/sillyTavernCompatibilityRuntimePlugin";
import type { LorebookEntry } from "../../src/types";

function entry(id: string, overrides: Partial<LorebookEntry> = {}): LorebookEntry {
  return {
    id,
    keys: [],
    content: id,
    constant: false,
    enabled: true,
    ...overrides,
  };
}

const format = (item: LorebookEntry) => item.content;

describe("SillyTavern 世界书 Prompt 分块", () => {
  it("常规位置仍归入角色卡前后两个上下文块", () => {
    const nodes = buildSillyTavernWorldInfoNodes(
      [
        entry("前置", { position: "before_char_def" }),
        entry("最顶", { position: "top" }),
        entry("后置", { position: "after_char_def" }),
      ],
      format,
    );

    expect(nodes.map((node) => node.id)).toEqual([
      "sillytavern_world_info_before_char_def",
      "sillytavern_world_info_after_char_def",
    ]);
    expect(nodes[0].priority).toBe("High");
    expect(nodes[0].content).toBe("前置\n\n最顶");
  });

  it("atDepth 条目按深度与角色单独成节点，不再混进上下文档", () => {
    const nodes = buildSillyTavernWorldInfoNodes(
      [
        entry("注入", {
          position: "in_chat",
          depth: 3,
          sourceMetadata: { role: 1 },
        }),
      ],
      format,
    );

    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toMatchObject({
      id: "sillytavern_world_info_depth_3:user:100",
      content: "注入",
      metadata: {
        compatibility: "sillytavern",
        position: "in_chat",
        depth: 3,
        role: "user",
        order: -100,
      },
    });
  });

  it("把 ST 数字角色映射为 prompt role，缺省回落 system", () => {
    const roles = [0, 1, 2, undefined].map((role) => {
      const nodes = buildSillyTavernWorldInfoNodes(
        [entry(`条目${String(role)}`, {
          position: "in_chat",
          sourceMetadata: role === undefined ? {} : { role },
        })],
        format,
      );
      return nodes[0].metadata?.role;
    });

    expect(roles).toEqual(["system", "user", "assistant", "system"]);
  });

  it("同一深度与角色按 order 分组并使用负值 order 对齐 ST 高 order 优先", () => {
    const nodes = buildSillyTavernWorldInfoNodes(
      [
        entry("低", { position: "in_chat", depth: 2, order: 10 }),
        entry("高1", { position: "in_chat", depth: 2, order: 200 }),
        entry("高2", { position: "in_chat", depth: 2, order: 200 }),
      ],
      format,
    );

    expect(nodes).toHaveLength(2);
    const byOrder = [...nodes].sort(
      (a, b) => Number(a.metadata?.order ?? 0) - Number(b.metadata?.order ?? 0),
    );
    expect(byOrder.map((n) => n.id)).toEqual([
      "sillytavern_world_info_depth_2:system:200",
      "sillytavern_world_info_depth_2:system:10",
    ]);
    expect(byOrder.map((n) => n.metadata?.order)).toEqual([-200, -10]);
    expect(byOrder[0].content).toBe("高1\n\n高2");
    expect(byOrder[1].content).toBe("低");
  });
});
