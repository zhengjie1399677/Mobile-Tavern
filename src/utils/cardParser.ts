import { CharacterCard, LorebookEntry } from "../types";
import { unzlibSync, inflateSync } from "fflate";
import { compressImage } from "./imageCompressor";

/**
 * 递归清洗角色卡 extensions 字段。
 * 移除原型污染键名（__proto__ / constructor / prototype），限制嵌套深度，
 * 防止第三方角色卡导入的脏数据渗透到数据库与运行时内存。
 */
const MAX_SANITIZE_EXTENSION_DEPTH = 10;

function sanitizeExtensions(ext: any, depth = 0): Record<string, any> {
  if (depth > MAX_SANITIZE_EXTENSION_DEPTH || !ext || typeof ext !== "object" || Array.isArray(ext)) {
    return {};
  }
  const cleaned: Record<string, any> = {};
  for (const key of Object.keys(ext)) {
    // 移除原型污染键名
    if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
    const val = ext[key];
    if (val && typeof val === "object" && !Array.isArray(val)) {
      cleaned[key] = sanitizeExtensions(val, depth + 1);
    } else if (Array.isArray(val)) {
      cleaned[key] = val.map((item) =>
        item && typeof item === "object" ? sanitizeExtensions(item, depth + 1) : item
      );
    } else {
      cleaned[key] = val;
    }
  }

  // 规范化 regex_scripts：防腐处理 SillyTavern 导出为 Object 格式 ({ "0": {...}, "1": {...} }) 的局部正则脚本
  if (cleaned.regex_scripts && typeof cleaned.regex_scripts === "object" && !Array.isArray(cleaned.regex_scripts)) {
    cleaned.regex_scripts = Object.values(cleaned.regex_scripts);
  }

  return cleaned;
}

// PNG 头部偏移量与特征值命名常量
export const PNG_SIGNATURE_HEADER_1 = 0x89504e47;
export const PNG_SIGNATURE_HEADER_2 = 0x0d0a1a0a;
export const PNG_IHDR_END_OFFSET = 33; // PNG 签名 (8) + IHDR 长度 (4) + 类型 (4) + IHDR 数据 (13) + IHDR CRC (4)
export const MAX_CHARACTER_CARD_FILE_BYTES = 20 * 1024 * 1024;

export function isCharacterCardFileSizeAllowed(size: number): boolean {
  return size > 0 && size <= MAX_CHARACTER_CARD_FILE_BYTES;
}

// PNG Chunk 写入用 CRC32 查找表
const crcTable: number[] = (() => {
  const table: number[] = [];
  let c: number;
  for (let n = 0; n < 256; n++) {
    c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = (crc >>> 8) ^ crcTable[(crc ^ buf[i]) & 0xff];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * 解析 SillyTavern PNG 或 JSON 格式的角色卡文件
 */
export async function parseCharacterFile(
  file: File,
): Promise<Partial<CharacterCard>> {
  if (!isCharacterCardFileSizeAllowed(file.size)) {
    throw new Error("文件大小超过 20MB 限制，导入终止。");
  }

  // 优先尝试读取文件文本判定是否为 JSON
  let text = "";
  try {
    text = await file.text();
  } catch (err) {
    console.warn("[cardParser] Failed to read file as text:", err);
  }

  const trimmed = text.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const parsed = JSON.parse(trimmed);
      return extractSillyTavernFields(parsed);
    } catch (e) {
      console.warn("文件看起来像 JSON 但解析失败，退回到图片解析。", e);
    }
  }

  // 如果不满足 JSON 特征，或者 JSON 解析失败，则作为 PNG 卡片尝试解析
  try {
    const buffer = await file.arrayBuffer();
    const parsed = parsePngMetadata(buffer);
    const cardData = extractSillyTavernFields(parsed);

    // 将当前文件转为 base64 保存头像（压缩为 400x400 PNG 防止数据库膨胀）
    const base64Avatar = await compressImage(file, 400, 400, 0.8, "image/png");
    cardData.avatar = base64Avatar;
    return cardData;
  } catch (pngErr: unknown) {
    throw new Error(
      "解析失败：未能将文件解析为有效的 JSON 角色卡或 SillyTavern PNG 图片卡元数据。"
    );
  }
}
function decodePngTextChunk(
  chunkType: string,
  chunkData: Uint8Array,
  nullIdx: number,
  decoder: TextDecoder,
): string {
  if (chunkType === "tEXt") return decoder.decode(chunkData.slice(nullIdx + 1));
  if (chunkType === "zTXt") {
    const compressionMethod = chunkData[nullIdx + 1];
    const textBytes = chunkData.slice(nullIdx + 2);
    if (compressionMethod !== 0) return decoder.decode(textBytes);
    try { return decoder.decode(unzlibSync(textBytes)); } catch {
      try { return decoder.decode(inflateSync(textBytes)); } catch {
        return decoder.decode(textBytes);
      }
    }
  }
  const compressionFlag = chunkData[nullIdx + 1];
  let scan = nullIdx + 3;
  while (scan < chunkData.length && chunkData[scan] !== 0) scan++;
  scan++;
  while (scan < chunkData.length && chunkData[scan] !== 0) scan++;
  scan++;
  const textBytes = chunkData.slice(scan);
  if (compressionFlag !== 1) return decoder.decode(textBytes);
  try { return decoder.decode(unzlibSync(textBytes)); } catch {
    try { return decoder.decode(inflateSync(textBytes)); } catch {
      return decoder.decode(textBytes);
    }
  }
}

function parseCharacterTextPayload(textContent: string): any {
  const trimmed = textContent.trim();
  try {
    let decoded = "";
    try {
      const binString = atob(trimmed);
      const bytes = new Uint8Array(binString.length);
      for (let i = 0; i < binString.length; i++) bytes[i] = binString.charCodeAt(i);
      decoded = new TextDecoder("utf-8").decode(bytes);
    } catch {
      decoded = trimmed;
    }
    return JSON.parse(decoded);
  } catch {
    try { return JSON.parse(trimmed); } catch {
      try {
        return JSON.parse(decodeURIComponent(escape(atob(trimmed))));
      } catch {
        return JSON.parse(textContent);
      }
    }
  }
}

/**
 * 解析 PNG 文件中的 "ccv3" / "chara" tEXt / iTXt / zTXt 元数据 Chunk。
 * 对齐 ST character-card-parser.js:64-74：ccv3 优先于 chara。
 */
function parsePngMetadata(arrayBuffer: ArrayBuffer): any {
  if (arrayBuffer.byteLength < PNG_IHDR_END_OFFSET) {
    throw new Error("Invalid PNG file: File is too small to contain valid metadata chunks.");
  }
  const view = new DataView(arrayBuffer);
  if (view.getUint32(0) !== PNG_SIGNATURE_HEADER_1 || view.getUint32(4) !== PNG_SIGNATURE_HEADER_2) {
    throw new Error("Invalid PNG signature");
  }

  const uint8 = new Uint8Array(arrayBuffer);
  let offset = 8;
  const decoder = new TextDecoder("utf-8");
  let charaText: string | null = null;
  let ccv3Text: string | null = null;

  while (offset < arrayBuffer.byteLength) {
    if (offset + 8 > arrayBuffer.byteLength) break;
    const length = view.getUint32(offset);
    if (offset + 12 + length > arrayBuffer.byteLength) {
      throw new Error("Corrupt PNG file: Chunk data length exceeds file boundary.");
    }
    const chunkType = String.fromCharCode(
      uint8[offset + 4], uint8[offset + 5], uint8[offset + 6], uint8[offset + 7],
    );
    if (chunkType === "IEND") break;

    if (chunkType === "tEXt" || chunkType === "iTXt" || chunkType === "zTXt") {
      const chunkData = uint8.slice(offset + 8, offset + 8 + length);
      let nullIdx = 0;
      while (nullIdx < chunkData.length && chunkData[nullIdx] !== 0) nullIdx++;
      const keyword = decoder.decode(chunkData.slice(0, nullIdx)).toLowerCase();
      if (keyword === "ccv3") {
        ccv3Text = decodePngTextChunk(chunkType, chunkData, nullIdx, decoder);
      } else if (keyword === "chara") {
        charaText = decodePngTextChunk(chunkType, chunkData, nullIdx, decoder);
      }
    }
    offset += 12 + length;
  }

  if (ccv3Text !== null) {
    try { return parseCharacterTextPayload(ccv3Text); } catch (err) {
      if (charaText === null) throw err;
    }
  }
  if (charaText !== null) return parseCharacterTextPayload(charaText);
  throw new Error("Could not find Character metadata inside this PNG. Try JSON card format.");
}

/**
 * 提取并映射 SillyTavern V1 / V2 / V3 字段到统一的角色卡数据结构
 */
function extractSillyTavernFields(raw: any): Partial<CharacterCard> {
  const data = raw.data ? raw.data : raw;

  // Extract from various possible world_info / lorebook containers in SillyTavern
  const rawLorbookEntries =
    data.character_book?.entries ||
    data.world_info?.entries ||
    data.lorebook?.entries ||
    [];

  // Support both array or key-value structures
  const lorebookList = Array.isArray(rawLorbookEntries)
    ? rawLorbookEntries
    : typeof rawLorbookEntries === "object"
      ? Object.values(rawLorbookEntries)
      : [];

  const name = data.name || data.char_name || data.charName || "未命名角色";
  const description =
    data.description ||
    data.char_persona ||
    data.charPersona ||
    data.persona ||
    "";

  return {
    name,
    description,
    personality:
      data.personality || data.char_personality || data.charPersonality || "",
    scenario: data.scenario || data.world_scenario || data.worldScenario || "",
    first_mes:
      data.first_mes ||
      data.char_greeting ||
      data.charGreeting ||
      data.greeting ||
      "",
    mes_example:
      data.mes_example ||
      data.example_dialogue ||
      data.exampleDialogue ||
      data.example_dialogs ||
      "",
    system_prompt: data.system_prompt || data.systemPrompt || "",
    post_history_instructions:
      data.post_history_instructions || data.postHistoryInstructions || "",
    alternate_greetings: Array.isArray(data.alternate_greetings)
      ? data.alternate_greetings.map((g: any) => String(g))
      : [],
    creator: data.creator || data.creator_notes || "",
    creator_notes: data.creator_notes || data.creatorNotes || "",
    tags: Array.isArray(data.tags) ? data.tags.map((t: any) => String(t).trim()) : [],
    character_version: data.character_version || data.version || "1.0.0",
    // P1-10: 对 extensions 做防腐清洗，移除原型污染键名，限制嵌套深度
    extensions: sanitizeExtensions(data.extensions || {}),
    // 保留卡片顶层未知字段；导出时由 Compatibility Runtime 以标准字段覆盖
    // 需要修改的值，避免不同 ST 版本的扩展字段静默丢失。
    sourceMetadata: sanitizeExtensions(data),
    visualSettings: (() => {
      const ext = data.extensions || {};
      const rawStyle = ext.style || ext.character_style || {};
      const parsedVisualSettings: Record<string, any> = {
        customCss: rawStyle.custom_css || rawStyle.customCss || ext.custom_css || ext.customCss || "",
        bubbleColor: rawStyle.bubble_color || rawStyle.bubbleColor || ext.bubble_color || ext.bubbleColor || "",
        bubbleTextColor: rawStyle.bubble_text_color || rawStyle.bubbleTextColor || ext.bubble_text_color || ext.bubbleTextColor || "",
        userBubbleColor: rawStyle.user_bubble_color || rawStyle.userBubbleColor || ext.user_bubble_color || ext.userBubbleColor || "",
        userBubbleTextColor: rawStyle.user_bubble_text_color || rawStyle.userBubbleTextColor || ext.user_bubble_text_color || ext.userBubbleTextColor || "",
        primaryColor: rawStyle.primary_color || rawStyle.primaryColor || ext.primary_color || ext.primaryColor || "",
        secondaryColor: rawStyle.secondary_color || rawStyle.secondaryColor || ext.secondary_color || ext.secondaryColor || "",
        backgroundColor: rawStyle.background_color || rawStyle.backgroundColor || ext.background_color || ext.backgroundColor || "",
        backgroundImageUrl: rawStyle.bg_image || rawStyle.bgImage || rawStyle.background_url || rawStyle.backgroundUrl || ext.bg_image || ext.bgImage || ext.background_url || ext.backgroundUrl || "",
        backgroundOpacity: rawStyle.bg_opacity !== undefined ? Number(rawStyle.bg_opacity) : (ext.bg_opacity !== undefined ? Number(ext.bg_opacity) : undefined),
        backgroundBlur: rawStyle.bg_blur !== undefined ? Number(rawStyle.bg_blur) : (ext.bg_blur !== undefined ? Number(ext.bg_blur) : undefined),
        expressions: rawStyle.expressions || ext.expressions || data.expressions || undefined,
        enableAsteriskFormatting: rawStyle.enable_asterisk_formatting !== undefined ? !!rawStyle.enable_asterisk_formatting : (rawStyle.enableAsteriskFormatting !== undefined ? !!rawStyle.enableAsteriskFormatting : (ext.enable_asterisk_formatting !== undefined ? !!ext.enable_asterisk_formatting : (ext.enableAsteriskFormatting !== undefined ? !!ext.enableAsteriskFormatting : undefined))),
      };

      const clean = Object.fromEntries(
        Object.entries(parsedVisualSettings).filter(([_, v]) => v !== undefined && v !== "")
      );
      return Object.keys(clean).length > 0 ? clean : undefined;
    })(),
    lorebookEntries: lorebookList
      .map(mapSillyTavernLorebookEntry)
      .filter((e: any) => e.content),
  };
}

/**
 * SillyTavern `world_info_logic` 枚举：0=AND ANY、1=NOT ALL、2=NOT ANY、3=AND ALL。
 * 数字、名称与历史写法都收口到这里，禁止各处自行假设编号从 1 开始。
 * 返回 undefined 表示「没有声明有效策略」，由调用方决定默认值。
 */
export type SelectiveLogicValue = "AND_ANY" | "AND_ALL" | "NOT_ANY" | "NOT_ALL";

export function normalizeSelectiveLogic(raw: unknown): SelectiveLogicValue | undefined {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    switch (raw) {
      case 0: return "AND_ANY";
      case 1: return "NOT_ALL";
      case 2: return "NOT_ANY";
      case 3: return "AND_ALL";
      default: return undefined;
    }
  }
  if (typeof raw === "string") {
    const value = raw.trim().toUpperCase().replace(/[\s-]+/g, "_");
    if (value === "AND_ANY" || value === "AND_ALL" || value === "NOT_ANY" || value === "NOT_ALL") {
      return value;
    }
  }
  return undefined;
}

/**
 * 归一策略写回 SillyTavern 枚举。NONE 与未声明统一写 AND ANY(0)，
 * 因为它由 `selective: false` 单独表达，不靠该数字区分。
 */
function toStSelectiveLogicNumber(value: LorebookEntry["selectiveLogic"]): number {
  switch (value) {
    case "NOT_ALL": return 1;
    case "NOT_ANY": return 2;
    case "AND_ALL": return 3;
    case "AND_ANY": return 0;
    default: return 0;
  }
}

/**
 * SillyTavern 条目里布尔字段可能写成 boolean 或 1/0，统一判定。
 */
function readStBoolean(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (value === 1 || value === "1" || value === "true") return true;
  if (value === 0 || value === "0" || value === "false") return false;
  return undefined;
}

/**
 * 关键词列表归一：ST 原生格式是字符串数组，本应用编辑器存的是逗号分隔字符串。
 */
function readKeyList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .filter((key): key is string => typeof key === "string")
      .map((key) => key.trim())
      .filter(Boolean);
  }
  if (typeof raw === "string") {
    return raw.split(",").map((key) => key.trim()).filter(Boolean);
  }
  return [];
}

/**
 * 将酒馆标准 World Info/Lorebook 字段映射为统一的 LorebookEntry 接口格式
 */
export function mapSillyTavernLorebookEntry(entry: any): LorebookEntry {
  const rawKeys = Array.isArray(entry.keys)
    ? entry.keys
    : Array.isArray(entry.key)
      ? entry.key
      : typeof entry.key === "string"
        ? entry.key
        : typeof entry.keys === "string"
          ? entry.keys
          : [];
  // 数组元素若本身是 ST 正则字面量（/.../flags）则整体保留，避免劈裂量词逗号（如 {1,24}）；
  // 普通字符串元素维持既有按逗号拆分行为，兼容把多词写入单元素的旧卡片。
  const ST_REGEX_LITERAL_PATTERN = /^\/[\s\S]+\/[dgimsuvy]*$/;
  const entryKeys = (Array.isArray(rawKeys) ? rawKeys : [rawKeys])
    .flatMap((key: unknown) => {
      if (typeof key !== "string") return [];
      const trimmed = key.trim();
      if (!trimmed) return [];
      return ST_REGEX_LITERAL_PATTERN.test(trimmed) ? [trimmed] : trimmed.split(",");
    })
    .map((key: string) => key.trim())
    .filter(Boolean);

  const stPosition = entry.position !== undefined ? entry.position : entry.placement;
  let position: "top" | "after_char_def" | "before_char_def" | "before_last_mes" | "in_chat" = "after_char_def";
  if (stPosition !== undefined) {
    const numPos = Number(stPosition);
    if (!isNaN(numPos)) {
      switch (numPos) {
        case 0: position = "before_char_def"; break; // ST top / before def
        case 1: position = "after_char_def"; break;  // ST after def
        case 2: position = "after_char_def"; break;  // ST before AN / after scenario
        case 3: position = "after_char_def"; break;  // ST before chat
        case 4: position = "in_chat"; break;         // ST in-chat depth
        default: position = "after_char_def"; break;
      }
    } else if (typeof stPosition === "string") {
      const strPos = stPosition as string;
      if (strPos === "top" || strPos === "after_char_def" || strPos === "before_char_def" || strPos === "before_last_mes" || strPos === "in_chat") {
        position = strPos;
      } else if (strPos === "after_char") {
        position = "after_char_def";
      } else if (strPos === "before_char") {
        position = "before_char_def";
      } else {
        position = "after_char_def";
      }
    }
  }

  let depth = entry.depth !== undefined ? Number(entry.depth) : 4;
  const order = entry.order !== undefined ? Number(entry.order) : 100;
  const probability = entry.probability !== undefined ? Number(entry.probability) : 100;
  const addMemo = !!entry.addMemo;

  const extensions = entry.extensions || {};
  if (extensions.position !== undefined) {
    const numExtPos = Number(extensions.position);
    if (!isNaN(numExtPos)) {
      switch (numExtPos) {
        case 0: position = "before_char_def"; break;
        case 1: position = "after_char_def"; break;
        case 2: position = "after_char_def"; break;
        case 3: position = "after_char_def"; break;
        case 4: position = "in_chat"; break;
        default: position = "after_char_def"; break;
      }
    }
  }
  if (extensions.depth !== undefined) depth = Number(extensions.depth);

  // Advanced Lorebook Extraction
  // 原生命中字段名是 keysecondary；secondary_keys 是角色卡 V2 character_book 的写法。
  const secondaryKeys = readKeyList(
    entry.secondary_keys ?? entry.keysecondary ?? entry.secondaryKeys,
  );
  // ST 用 selective 控制次关键词是否参与：false 时次关键词完全不判定。
  const selectiveEnabled = readStBoolean(entry.selective) !== false;
  let selectiveLogic: LorebookEntry["selectiveLogic"] = "NONE";
  const rawSelLogic = extensions.selectiveLogic !== undefined ? extensions.selectiveLogic : entry.selectiveLogic;
  if (selectiveEnabled) {
    // ST 未声明策略时按 AND ANY 处理（world_info_logic.AND_ANY = 0）。
    selectiveLogic = normalizeSelectiveLogic(rawSelLogic)
      ?? (secondaryKeys.length > 0 ? "AND_ANY" : "NONE");
  }
  const caseSensitive = !!(extensions.case_sensitive ?? entry.case_sensitive ?? entry.caseSensitive);
  const useRegex = !!(entry.use_regex ?? entry.useRegex);
  const rawScanDepth = extensions.scan_depth ?? entry.scan_depth ?? entry.scanDepth;
  const parsedScanDepth = rawScanDepth === undefined || rawScanDepth === null ? NaN : Number(rawScanDepth);
  const scanDepth = Number.isFinite(parsedScanDepth) && parsedScanDepth >= 0 ? parsedScanDepth : undefined;
  // ST 用 disable 表示禁用；本应用内部统一成 enabled/disabled。
  const isDisabled = readStBoolean(entry.disable) === true
    || readStBoolean(entry.disabled) === true
    || entry.enabled === false;

  return {
    id: entry.id || Math.random().toString(36).substring(2, 9),
    keys: entryKeys,
    secondary_keys: secondaryKeys,
    selectiveLogic,
    caseSensitive,
    useRegex,
    scanDepth,
    content: entry.content || entry.value || "",
    constant: !!(entry.constant || entry.constant_active),
    enabled: !isDisabled,
    disabled: isDisabled,
    comment: entry.comment || "",
    position,
    depth,
    order,
    probability,
    addMemo,
    // 保留 ST 原始条目，供 Compatibility Runtime 解释未归一化字段。
    // 这里只保存经过防腐清洗的快照，不让通用 Prompt 层读取其语义。
    sourceMetadata: sanitizeExtensions(entry),
  };
}

function encodePngTextChunk(keyword: string, value: string, encoder: TextEncoder): Uint8Array {
  const keywordBytes = encoder.encode(keyword);
  const valueBytes = encoder.encode(value);
  const chunkData = new Uint8Array(keywordBytes.length + 1 + valueBytes.length);
  chunkData.set(keywordBytes, 0);
  chunkData.set([0], keywordBytes.length);
  chunkData.set(valueBytes, keywordBytes.length + 1);
  const typeBytes = encoder.encode("tEXt");
  const chunk = new Uint8Array(12 + chunkData.length);
  const chunkView = new DataView(chunk.buffer);
  chunkView.setUint32(0, chunkData.length);
  chunk.set(typeBytes, 4);
  chunk.set(chunkData, 8);
  const crcInput = new Uint8Array(4 + chunkData.length);
  crcInput.set(typeBytes, 0);
  crcInput.set(chunkData, 4);
  chunkView.setUint32(8 + chunkData.length, crc32(crcInput));
  return chunk;
}

function stripExistingCharacterChunks(uint8: Uint8Array, view: DataView, decoder: TextDecoder): Uint8Array {
  const kept: Uint8Array[] = [uint8.slice(0, 8)];
  let offset = 8;
  while (offset + 8 <= uint8.byteLength) {
    const length = view.getUint32(offset);
    const total = 12 + length;
    if (offset + total > uint8.byteLength) {
      kept.push(uint8.slice(offset));
      break;
    }
    const chunkType = String.fromCharCode(uint8[offset + 4], uint8[offset + 5], uint8[offset + 6], uint8[offset + 7]);
    let drop = false;
    if (chunkType === "tEXt") {
      const chunkData = uint8.slice(offset + 8, offset + 8 + length);
      let nullIdx = 0;
      while (nullIdx < chunkData.length && chunkData[nullIdx] !== 0) nullIdx++;
      const kw = decoder.decode(chunkData.slice(0, nullIdx)).toLowerCase();
      drop = kw === "chara" || kw === "ccv3";
    }
    if (!drop) kept.push(uint8.slice(offset, offset + total));
    if (chunkType === "IEND") break;
    offset += total;
  }
  const totalLen = kept.reduce((acc, part) => acc + part.length, 0);
  const merged = new Uint8Array(totalLen);
  let cursor = 0;
  for (const part of kept) {
    merged.set(part, cursor);
    cursor += part.length;
  }
  return merged;
}

/**
 * 将角色卡元数据（CCv2 chara + CCv3 ccv3）注入到 PNG 格式字节流中。
 * 对齐 ST character-card-parser.js:15-46：先剔除旧 chara/ccv3 chunk，再同时写入双规范 chunk。
 */
export function injectPngMetadata(
  pngBuffer: ArrayBuffer,
  char: CharacterCard,
): Blob {
  if (pngBuffer.byteLength < PNG_IHDR_END_OFFSET) {
    throw new Error("Invalid PNG source file: buffer smaller than standard IHDR header size.");
  }
  const view = new DataView(pngBuffer);
  if (view.getUint32(0) !== PNG_SIGNATURE_HEADER_1 || view.getUint32(4) !== PNG_SIGNATURE_HEADER_2) {
    throw new Error("Invalid PNG source file");
  }

  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8");
  const cleanPng = stripExistingCharacterChunks(new Uint8Array(pngBuffer), view, decoder);
  const insertOffset = PNG_IHDR_END_OFFSET;

  const sourceMetadata = char.sourceMetadata || {};
  const sourceExtensions = sourceMetadata.extensions;
  const normalizedSourceExtensions =
    sourceExtensions && typeof sourceExtensions === "object" && !Array.isArray(sourceExtensions)
      ? sourceExtensions as Record<string, unknown>
      : {};
  const sourceCharacterBook = sourceMetadata.character_book;
  const normalizedSourceCharacterBook =
    sourceCharacterBook && typeof sourceCharacterBook === "object" && !Array.isArray(sourceCharacterBook)
      ? sourceCharacterBook as Record<string, unknown>
      : {};
  const dataPayload = {
    ...sourceMetadata,
    name: char.name,
    description: char.description,
    personality: char.personality,
    scenario: char.scenario,
    first_mes: char.first_mes,
    mes_example: char.mes_example,
    system_prompt: char.system_prompt || "",
    post_history_instructions: char.post_history_instructions || "",
    alternate_greetings: char.alternate_greetings || [],
    creator: char.creator || "",
    creator_notes: char.creator_notes || "",
    tags: char.tags || [],
    character_version: char.character_version || "1.0.0",
    extensions: {
      ...normalizedSourceExtensions,
      ...(char.extensions || {}),
      style: {
        ...(char.extensions?.style || char.extensions?.character_style || {}),
        ...(char.visualSettings ? {
          custom_css: char.visualSettings.customCss,
          bubble_color: char.visualSettings.bubbleColor,
          bubble_text_color: char.visualSettings.bubbleTextColor,
          user_bubble_color: char.visualSettings.userBubbleColor,
          user_bubble_text_color: char.visualSettings.userBubbleTextColor,
          primary_color: char.visualSettings.primaryColor,
          secondary_color: char.visualSettings.secondaryColor,
          background_color: char.visualSettings.backgroundColor,
          bg_image: char.visualSettings.backgroundImageUrl,
          bg_opacity: char.visualSettings.backgroundOpacity,
          bg_blur: char.visualSettings.backgroundBlur,
          ...(char.visualSettings.expressions !== undefined ? { expressions: char.visualSettings.expressions } : {}),
          ...(char.visualSettings.enableAsteriskFormatting !== undefined
            ? { enable_asterisk_formatting: char.visualSettings.enableAsteriskFormatting }
            : {}),
        } : {}),
      },
    },
    character_book: {
      ...normalizedSourceCharacterBook,
      entries:
        char.lorebookEntries?.map((e) => {
          const entryMeta = e.sourceMetadata || {};
          const entryExt = entryMeta.extensions;
          const normalizedEntryExt =
            entryExt && typeof entryExt === "object" && !Array.isArray(entryExt)
              ? entryExt as Record<string, unknown>
              : {};
          const selectiveLogicVal = toStSelectiveLogicNumber(e.selectiveLogic);
          const secondaryKeys = readKeyList(e.secondary_keys);

          // 保留源条目 2/3/5/6/7 等 ST 位置编号，避免被塌缩回 1（after_char_def）。
          const rawStPos = Number(entryMeta.position ?? normalizedEntryExt.position);
          let stPosNum = 1;
          if (e.position === "before_char_def" || e.position === "top") {
            stPosNum = rawStPos === 5 ? 5 : 0;
          } else if (e.position === "in_chat") {
            stPosNum = 4;
          } else if (rawStPos === 2 || rawStPos === 3 || rawStPos === 5 || rawStPos === 6 || rawStPos === 7) {
            stPosNum = rawStPos;
          }

          return {
            ...entryMeta,
            keys: e.keys,
            key: e.keys,
            secondary_keys: e.secondary_keys || [],
            keysecondary: secondaryKeys,
            selective: e.selectiveLogic !== "NONE",
            selectiveLogic: selectiveLogicVal,
            disable: !e.enabled,
            content: e.content,
            constant: e.constant,
            enabled: e.enabled,
            comment: e.comment || "",
            position: stPosNum,
            order: e.order ?? 100,
            insertion_order: e.order ?? 100,
            use_regex: !!e.useRegex,
            extensions: {
              ...normalizedEntryExt,
              position: stPosNum,
              probability: e.probability !== undefined ? e.probability : 100,
              depth: e.depth !== undefined ? e.depth : 4,
              selectiveLogic: selectiveLogicVal,
              scan_depth: e.scanDepth,
              case_sensitive: !!e.caseSensitive,
              ...(normalizedEntryExt.role !== undefined || entryMeta.role !== undefined
                ? { role: normalizedEntryExt.role ?? entryMeta.role }
                : {}),
              ...(e.sticky !== undefined ? { sticky: e.sticky } : {}),
              ...(e.cooldown !== undefined ? { cooldown: e.cooldown } : {}),
              ...(e.delay !== undefined ? { delay: e.delay } : {}),
              ...(e.excludeRecursion !== undefined ? { exclude_recursion: e.excludeRecursion } : {}),
              ...(e.preventRecursion !== undefined ? { prevent_recursion: e.preventRecursion } : {}),
              ...(e.delayUntilRecursion !== undefined ? { delay_until_recursion: e.delayUntilRecursion } : {}),
            },
          };
        }) || [],
    },
  };

  const v2Chunk = encodePngTextChunk(
    "chara",
    btoa(unescape(encodeURIComponent(JSON.stringify({ spec: "chara_card_v2", spec_version: "2.0", data: dataPayload })))),
    encoder,
  );
  const v3Chunk = encodePngTextChunk(
    "ccv3",
    btoa(unescape(encodeURIComponent(JSON.stringify({ spec: "chara_card_v3", spec_version: "3.0", data: dataPayload })))),
    encoder,
  );

  const output = new Uint8Array(cleanPng.byteLength + v2Chunk.length + v3Chunk.length);
  output.set(cleanPng.slice(0, insertOffset), 0);
  output.set(v2Chunk, insertOffset);
  output.set(v3Chunk, insertOffset + v2Chunk.length);
  output.set(cleanPng.slice(insertOffset), insertOffset + v2Chunk.length + v3Chunk.length);
  return new Blob([output], { type: "image/png" });
}

/**
 * 原生轻量级客户端备份加解密工具，采用 PBKDF2 与 AES-GCM 256 位密钥算法。
 * 无需外部 heavy JSZip/AES 依赖即可稳定、无阻塞实现 .backup 数据保存与恢复。
 */
const byteToHex: string[] = [];
for (let i = 0; i < 256; i++) {
  byteToHex.push(i.toString(16).padStart(2, "0"));
}

const hexToVal: Record<string, number> = {};
for (let i = 0; i < 256; i++) {
  const hex = i.toString(16).padStart(2, "0");
  hexToVal[hex] = i;
  hexToVal[hex.toUpperCase()] = i;
}

export function bufToHex(buf: Uint8Array): string {
  const hexParts = new Array(buf.length);
  for (let i = 0; i < buf.length; i++) {
    hexParts[i] = byteToHex[buf[i]];
  }
  return hexParts.join("");
}

export function hexToBuf(hexStr: string): Uint8Array {
  const len = hexStr.length;
  if (len % 2 !== 0) throw new Error("Invalid hex string");
  const buf = new Uint8Array(len / 2);
  for (let i = 0; i < len; i += 2) {
    const byteHex = hexStr.substring(i, i + 2);
    const val = hexToVal[byteHex];
    if (val === undefined) throw new Error("Invalid hex character");
    buf[i / 2] = val;
  }
  return buf;
}

export async function encryptBackupData(
  dataStr: string,
  pass: string,
): Promise<string> {
  const encoder = new TextEncoder();

  // Generate 16 bytes random salt
  const salt = crypto.getRandomValues(new Uint8Array(16));
  // Generate 12 bytes random iv
  const iv = crypto.getRandomValues(new Uint8Array(12));

  // Import raw password as key material for derivation
  const passBuf = encoder.encode(pass);
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    passBuf,
    { name: "PBKDF2" },
    false,
    ["deriveKey"],
  );

  // Derive AES-GCM 256-bit key from password using PBKDF2
  const cryptoKey = await crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: salt as BufferSource,
      iterations: 100000,
      hash: "SHA-256",
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );

  const dataBuf = encoder.encode(dataStr);
  const encryptedBuffer = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    cryptoKey,
    dataBuf,
  );

  const encryptedBytes = new Uint8Array(encryptedBuffer);

  // Prefix "PBK2:" + hex(salt) + hex(iv) + hex(encryptedBytes)
  const saltHex = bufToHex(salt);
  const ivHex = bufToHex(iv);
  const dataHex = bufToHex(encryptedBytes);

  return "PBK2:" + saltHex + ivHex + dataHex;
}

export async function decryptBackupData(
  hexStr: string,
  pass: string,
): Promise<string> {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  // Check if new PBKDF2 format
  if (hexStr.startsWith("PBK2:")) {
    const rawHex = hexStr.slice(5);
    // salt (16 bytes = 32 hex chars) + iv (12 bytes = 24 hex chars) = 56 hex chars
    if (rawHex.length < 56) throw new Error("Invalid encrypted data format");

    const saltHex = rawHex.slice(0, 32);
    const ivHex = rawHex.slice(32, 56);
    const dataHex = rawHex.slice(56);

    const salt = hexToBuf(saltHex);
    const iv = hexToBuf(ivHex);
    const encryptedBytes = hexToBuf(dataHex);

    const passBuf = encoder.encode(pass);
    const keyMaterial = await crypto.subtle.importKey(
      "raw",
      passBuf,
      { name: "PBKDF2" },
      false,
      ["deriveKey"],
    );

    const cryptoKey = await crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        salt: salt as BufferSource,
        iterations: 100000,
        hash: "SHA-256",
      },
      keyMaterial,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"],
    );

    try {
      const decryptedBuffer = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: iv as BufferSource },
        cryptoKey,
        encryptedBytes as BufferSource,
      );
      return decoder.decode(decryptedBuffer);
    } catch (e) {
      throw new Error(
        "密码错误或数据已损坏 (Password incorrect or data corrupted)",
      );
    }
  }

  // Fallback to old format: SHA-256 directly derived key
  if (hexStr.length < 24) throw new Error("Invalid encrypted data format");

  // Extract IV (first 24 hex characters = 12 bytes)
  const ivHex = hexStr.slice(0, 24);
  const dataHex = hexStr.slice(24);

  const iv = hexToBuf(ivHex);
  const encryptedBytes = hexToBuf(dataHex);

  // Create password digest
  const passBuf = encoder.encode(pass);
  const hashBuffer = await crypto.subtle.digest("SHA-256", passBuf);

  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    hashBuffer,
    { name: "AES-GCM" },
    false,
    ["decrypt"],
  );

  try {
    const decryptedBuffer = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv as BufferSource },
      cryptoKey,
      encryptedBytes as BufferSource,
    );
    return decoder.decode(decryptedBuffer);
  } catch (e) {
    // Fallback to XOR if AES fails (backward compatibility for old backups)
    try {
      const keyArray = new Uint8Array(hashBuffer);
      const oldEncrypted = hexToBuf(hexStr);
      const decrypted = new Uint8Array(oldEncrypted.length);
      for (let i = 0; i < oldEncrypted.length; i++) {
        decrypted[i] = oldEncrypted[i] ^ keyArray[i % keyArray.length];
      }
      const result = decoder.decode(decrypted);
      if (
        result.includes("characters") ||
        result.includes("sessions") ||
        result.includes("{")
      ) {
        return result;
      }
      throw new Error();
    } catch (err) {
      throw new Error(
        "密码错误或数据已损坏 (Password incorrect or data corrupted)",
      );
    }
  }
}
