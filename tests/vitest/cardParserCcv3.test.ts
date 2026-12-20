import { describe, expect, it, vi } from "vitest";
import { injectPngMetadata, mapSillyTavernLorebookEntry, parseCharacterFile } from "../../src/utils/cardParser";
import type { CharacterCard } from "../../src/types";

vi.mock("../../src/utils/imageCompressor", () => ({
  compressImage: vi.fn().mockResolvedValue("data:image/png;base64,AA=="),
}));

const BASE_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function basePngBuffer(): ArrayBuffer {
  const bytes = Buffer.from(BASE_PNG_BASE64, "base64");
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

function makeTextChunk(keyword: string, text: string): Uint8Array {
  const enc = new TextEncoder();
  const kw = enc.encode(keyword);
  const val = enc.encode(text);
  const data = new Uint8Array(kw.length + 1 + val.length);
  data.set(kw, 0);
  data.set([0], kw.length);
  data.set(val, kw.length + 1);
  const type = enc.encode("tEXt");
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(type, 4);
  out.set(data, 8);
  // parsePngMetadata 不校验 CRC，写入 0 即可构造夹具。
  view.setUint32(8 + data.length, 0);
  return out;
}

function insertChunksAfterIhdr(chunks: Uint8Array[]): Uint8Array {
  const src = new Uint8Array(basePngBuffer());
  const total = src.length + chunks.reduce((acc, c) => acc + c.length, 0);
  const merged = new Uint8Array(total);
  merged.set(src.slice(0, 33), 0);
  let offset = 33;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  merged.set(src.slice(33), offset);
  return merged;
}

function readAllTextChunks(buffer: ArrayBuffer): Map<string, string> {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const dec = new TextDecoder("utf-8");
  const map = new Map<string, string>();
  let offset = 8;
  while (offset + 8 <= bytes.length) {
    const len = view.getUint32(offset);
    const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
    if (type === "IEND") break;
    if (type === "tEXt") {
      const data = bytes.slice(offset + 8, offset + 8 + len);
      let idx = 0;
      while (idx < data.length && data[idx] !== 0) idx++;
      map.set(dec.decode(data.slice(0, idx)), dec.decode(data.slice(idx + 1)));
    }
    offset += 12 + len;
  }
  return map;
}

describe("PNG 角色卡 CCv2/CCv3 兼容性", () => {
  it("读取时 ccv3 优先于 chara", async () => {
    const v2 = Buffer.from(JSON.stringify({ spec: "chara_card_v2", data: { name: "旧版V2" } })).toString("base64");
    const v3 = Buffer.from(JSON.stringify({ spec: "chara_card_v3", spec_version: "3.0", data: { name: "新版V3" } })).toString("base64");
    const pngBytes = insertChunksAfterIhdr([makeTextChunk("chara", v2), makeTextChunk("ccv3", v3)]);
    const file = new File([pngBytes], "card.png", { type: "image/png" });

    const parsed = await parseCharacterFile(file);
    expect(parsed.name).toBe("新版V3");
  });

  it("导出时剔除旧 chunk 并同时写出标准 CCv2 chara 与 CCv3 ccv3", async () => {
    const oldV2 = Buffer.from(JSON.stringify({ data: { name: "OLD" } })).toString("base64");
    const srcWithOld = insertChunksAfterIhdr([makeTextChunk("chara", oldV2)]);
    const card: CharacterCard = {
      id: "char_v3_test",
      name: "V3测试角色",
      description: "Desc",
      personality: "Cool",
      scenario: "Tavern",
      first_mes: "Hi",
      mes_example: "",
      system_prompt: "Sys",
      post_history_instructions: "Post",
      visualSettings: {
        enableAsteriskFormatting: true,
        expressions: [{ id: "happy", name: "happy", triggers: ["笑"], image: "data:image/png;base64,AA==" }],
      },
      lorebookEntries: [{
        id: "wb-outlet",
        keys: ["x"],
        content: "outlet text",
        constant: true,
        enabled: true,
        position: "after_char_def",
        order: 77,
        sticky: 3,
        cooldown: 2,
        excludeRecursion: true,
        sourceMetadata: { position: 7, outlet_name: "status_bar" },
      }],
    };

    const blob = injectPngMetadata(srcWithOld.buffer as ArrayBuffer, card);
    const outBuf = await blob.arrayBuffer();
    const chunks = readAllTextChunks(outBuf);

    expect(chunks.has("chara")).toBe(true);
    expect(chunks.has("ccv3")).toBe(true);

    const v2Json = JSON.parse(Buffer.from(chunks.get("chara")!, "base64").toString("utf8"));
    const v3Json = JSON.parse(Buffer.from(chunks.get("ccv3")!, "base64").toString("utf8"));
    expect(v2Json.spec).toBe("chara_card_v2");
    expect(v2Json.spec_version).toBe("2.0");
    expect(v3Json.spec).toBe("chara_card_v3");
    expect(v3Json.spec_version).toBe("3.0");
    expect(v2Json.data.name).toBe("V3测试角色");
    expect(v2Json.data.extensions.style.enable_asterisk_formatting).toBe(true);
    expect(v2Json.data.character_book.entries[0].position).toBe(7);
    expect(v2Json.data.character_book.entries[0].insertion_order).toBe(77);
    expect(v2Json.data.character_book.entries[0].extensions.sticky).toBe(3);
    expect(v2Json.data.character_book.entries[0].extensions.exclude_recursion).toBe(true);
  });

  it("世界书数组 keys 保留含逗号正则，字符串 keys 仍按逗号拆分，且 extensions.position=4 映射为 in_chat", () => {
    const regexEntry = mapSillyTavernLorebookEntry({
      id: "wi-regex-comma",
      keys: ["普通词", "/^\\s*(?:冲关|突破){1,24}$/u"],
      content: "规则正文",
      position: "after_char",
      extensions: { position: 4, depth: 2 },
    });
    expect(regexEntry.keys).toEqual(["普通词", "/^\\s*(?:冲关|突破){1,24}$/u"]);
    expect(regexEntry.position).toBe("in_chat");
    expect(regexEntry.depth).toBe(2);

    const legacyStringEntry = mapSillyTavernLorebookEntry({
      id: "wi-str-keys",
      keys: "alpha, beta , gamma",
      content: "旧格式正文",
    });
    expect(legacyStringEntry.keys).toEqual(["alpha", "beta", "gamma"]);
  });

  it("extensions 深度清洗保留第 6 层嵌套并截断超过上限的异常深层对象", async () => {
    const nestedAt6 = { l1: { l2: { l3: { l4: { l5: { l6: "keep-me" } } } } } };
    const nestedAt12 = {
      l1: { l2: { l3: { l4: { l5: { l6: { l7: { l8: { l9: { l10: { l11: { l12: "drop-me" } } } } } } } } } } },
    };
    const jsonCard = JSON.stringify({
      spec: "chara_card_v3",
      spec_version: "3.0",
      data: {
        name: "深层扩展测试",
        extensions: {
          validDeep: nestedAt6,
          tooDeep: nestedAt12,
        },
      },
    });
    const file = new File([jsonCard], "deep.json", { type: "application/json" });
    const parsed = await parseCharacterFile(file);
    expect(parsed.extensions?.validDeep?.l1?.l2?.l3?.l4?.l5?.l6).toBe("keep-me");
    const clipped = parsed.extensions?.tooDeep?.l1?.l2?.l3?.l4?.l5?.l6?.l7?.l8?.l9?.l10;
    expect(clipped).toEqual({});
  });
});
