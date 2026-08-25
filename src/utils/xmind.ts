import type { Content, MindNode, NodeStyle, Priority } from "../types";
import type JSZipType from "jszip";

const XMIND_MIME = "application/vnd.xmind.workbook";
const PRIORITY_TO_MARKER: Record<Priority, string> = {
  P0: "priority-1",
  P1: "priority-2",
  P2: "priority-3",
  P3: "priority-4",
};
const MARKER_TO_PRIORITY = Object.fromEntries(
  Object.entries(PRIORITY_TO_MARKER).map(([priority, marker]) => [marker, priority]),
) as Record<string, Priority>;

interface XMindStyle {
  id?: string;
  type?: string;
  properties?: Record<string, string>;
}

interface XMindImage {
  src?: string;
  width?: number;
  height?: number;
  align?: string;
}

interface XMindMarker {
  markerId?: string;
  groupId?: string;
}

interface XMindTopic {
  id?: string;
  title?: unknown;
  branch?: string;
  style?: XMindStyle;
  image?: XMindImage;
  markers?: XMindMarker[] | XMindMarker;
  children?: Record<string, XMindTopic[] | XMindTopic | LegacyTopicGroup>;
  [key: string]: unknown;
}

interface LegacyTopicGroup {
  type?: string;
  topic?: XMindTopic[] | XMindTopic;
}

interface XMindSheet {
  id?: string;
  title?: unknown;
  rootTopic: XMindTopic;
  topicPositioning?: string;
  relationships?: unknown[];
  [key: string]: unknown;
}

export interface XMindImportResult {
  content: Content;
  sheetCount: number;
  importedSheetTitle: string;
}

/**
 * Import modern JSON-based .xmind files and legacy XMind 8 XML workbooks.
 * The first sheet is loaded because mindmap-app currently has one canvas per document.
 */
export async function importXMind(
  bytes: Uint8Array,
): Promise<XMindImportResult> {
  const [{ default: JSZip }, { XMLParser }] = await Promise.all([
    import("jszip"),
    import("fast-xml-parser"),
  ]);
  const zip = await JSZip.loadAsync(bytes);
  const contentJson = zip.file("content.json");
  let sheets: XMindSheet[];

  if (contentJson) {
    const parsed = JSON.parse(await contentJson.async("text"));
    sheets = normalizeModernSheets(parsed);
  } else {
    const contentXml = zip.file("content.xml");
    if (!contentXml) {
      throw new Error("无效的 XMind 文件：缺少 content.json/content.xml");
    }
    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: "",
      textNodeName: "#text",
      parseAttributeValue: false,
      trimValues: true,
    });
    sheets = normalizeLegacySheets(parser.parse(await contentXml.async("text")));
  }

  if (sheets.length === 0 || !sheets[0]?.rootTopic) {
    throw new Error("XMind 文件中没有可导入的画布");
  }

  const seenIds = new Set<string>();
  const root = await topicToMindNode(sheets[0].rootTopic, zip, seenIds);
  return {
    content: {
      version: "1.0.0",
      root,
      canvas_state: { zoom: 1, pan_x: 0, pan_y: 0 },
    },
    sheetCount: sheets.length,
    importedSheetTitle: textValue(sheets[0].title) || root.topic,
  };
}

/** Export a modern XMind workbook with a legacy content.xml fallback. */
export async function exportXMind(content: Content): Promise<Uint8Array> {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  const manifestEntries: Record<string, Record<string, never>> = {
    "content.json": {},
    "content.xml": {},
    "metadata.json": {},
  };
  const rootTopic = await mindNodeToTopic(content.root, zip, manifestEntries);
  const sheetId = `sheet-${safeId(content.root.id)}`;
  const sheetTitle = content.root.topic || "思维导图";
  const workbook: XMindSheet[] = [
    {
      id: sheetId,
      title: sheetTitle,
      rootTopic: {
        ...rootTopic,
        structureClass: "org.xmind.ui.logic.right",
      },
      topicPositioning: "fixed",
      relationships: [],
    },
  ];

  zip.file("content.json", JSON.stringify(workbook));
  zip.file("content.xml", buildLegacyContentXml(sheetId, sheetTitle, content.root));
  zip.file("metadata.json", "{}");
  zip.file("manifest.json", JSON.stringify({ "file-entries": manifestEntries }));

  return zip.generateAsync({
    type: "uint8array",
    mimeType: XMIND_MIME,
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
}

function normalizeModernSheets(value: unknown): XMindSheet[] {
  const sheets = Array.isArray(value) ? value : [value];
  return sheets.filter(
    (sheet): sheet is XMindSheet =>
      Boolean(sheet && typeof sheet === "object" && (sheet as XMindSheet).rootTopic),
  );
}

function normalizeLegacySheets(parsed: unknown): XMindSheet[] {
  const root = (parsed as Record<string, any>)?.["xmap-content"];
  return asArray(root?.sheet)
    .map((sheet: any) => ({
      id: stringValue(sheet?.id) || randomId("sheet"),
      title: textValue(sheet?.title) || "Sheet 1",
      rootTopic: normalizeLegacyTopic(sheet?.topic),
      topicPositioning: "fixed",
      relationships: [],
    }))
    .filter((sheet) => Boolean(sheet.rootTopic));
}

function normalizeLegacyTopic(topic: any): XMindTopic {
  const children: XMindTopic[] = [];
  for (const group of asArray(topic?.children?.topics)) {
    for (const child of asArray(group?.topic)) {
      children.push(normalizeLegacyTopic(child));
    }
  }

  const markers = asArray(topic?.marker_refs?.marker_ref).map((marker: any) => ({
    markerId: stringValue(marker?.["marker-id"] ?? marker?.markerId),
    groupId: "priority",
  }));
  const imageNode = topic?.["xhtml:img"] ?? topic?.image;
  const imageSrc = stringValue(
    imageNode?.["xhtml:src"] ?? imageNode?.src ?? imageNode?.["xlink:href"],
  );

  return {
    id: stringValue(topic?.id) || randomId("topic"),
    title: textValue(topic?.title),
    branch: stringValue(topic?.branch),
    markers,
    image: imageSrc
      ? {
          src: imageSrc,
          width: numberValue(imageNode?.width),
          height: numberValue(imageNode?.height),
        }
      : undefined,
    children: children.length > 0 ? { attached: children } : undefined,
  };
}

async function topicToMindNode(
  topic: XMindTopic,
  zip: JSZipType,
  seenIds: Set<string>,
): Promise<MindNode> {
  const children = attachedTopics(topic);
  const markerIds = asArray(topic.markers)
    .map((marker) => stringValue(marker?.markerId))
    .filter(Boolean);
  const priority = markerIds.map((marker) => MARKER_TO_PRIORITY[marker]).find(Boolean);
  const rawId = stringValue(topic.id) || randomId("topic");
  const id = uniqueId(rawId, seenIds);

  return {
    id,
    topic: textValue(topic.title) || "未命名主题",
    priority,
    image: await importImage(topic.image, zip),
    icons: markerIds.filter((marker) => !MARKER_TO_PRIORITY[marker]),
    reminder_ids: [],
    style: xmindStyleToNodeStyle(topic.style),
    collapsed: topic.branch === "folded",
    children: await Promise.all(
      children.map((child) => topicToMindNode(child, zip, seenIds)),
    ),
  };
}

function attachedTopics(topic: XMindTopic): XMindTopic[] {
  const children = topic.children;
  if (!children) return [];
  const attached = children.attached;
  if (attached) return asArray(attached as XMindTopic | XMindTopic[]);

  // Legacy parser shape: children.topics = { type: "attached", topic: [...] }.
  const groups = asArray(children.topics as LegacyTopicGroup | LegacyTopicGroup[]);
  return groups.flatMap((group) =>
    !group?.type || group.type === "attached" ? asArray(group?.topic) : [],
  );
}

async function importImage(
  image: XMindImage | undefined,
  zip: JSZipType,
): Promise<MindNode["image"]> {
  if (!image?.src) return undefined;
  const src = image.src;
  if (/^(data:|https?:)/i.test(src)) {
    return { path: src, width: image.width ?? 0, height: image.height ?? 0 };
  }
  const resourcePath = decodeURIComponent(src.replace(/^xap:/i, "").replace(/^\/+/, ""));
  const file = zip.file(resourcePath);
  if (!file) return undefined;
  const bytes = await file.async("uint8array");
  return {
    path: `data:${mimeFromPath(resourcePath)};base64,${bytesToBase64(bytes)}`,
    width: image.width ?? 0,
    height: image.height ?? 0,
  };
}

async function mindNodeToTopic(
  node: MindNode,
  zip: JSZipType,
  manifestEntries: Record<string, Record<string, never>>,
): Promise<XMindTopic> {
  const children = await Promise.all(
    (node.children ?? []).map((child) => mindNodeToTopic(child, zip, manifestEntries)),
  );
  const style = nodeStyleToXMindStyle(node.style, node.id);
  const image = await exportImage(node, zip, manifestEntries);
  const priorityMarker = node.priority
    ? [{ markerId: PRIORITY_TO_MARKER[node.priority], groupId: "priority" }]
    : undefined;

  return {
    id: node.id || randomId("topic"),
    title: node.topic || "未命名主题",
    class: "topic",
    branch: node.collapsed ? "folded" : undefined,
    style,
    image,
    markers: priorityMarker,
    children: children.length > 0 ? { attached: children } : undefined,
  };
}

async function exportImage(
  node: MindNode,
  zip: JSZipType,
  manifestEntries: Record<string, Record<string, never>>,
): Promise<XMindImage | undefined> {
  const image = node.image;
  if (!image?.path) return undefined;
  const data = decodeDataUrl(image.path);
  if (!data) {
    return /^(https?:|xap:)/i.test(image.path)
      ? { src: image.path, width: image.width, height: image.height, align: "center" }
      : undefined;
  }
  const extension = extensionFromMime(data.mime);
  const path = `resources/${safeId(node.id)}.${extension}`;
  zip.file(path, data.bytes);
  manifestEntries[path] = {};
  return {
    src: `xap:${path}`,
    width: image.width,
    height: image.height,
    align: "center",
  };
}

function nodeStyleToXMindStyle(style: NodeStyle | undefined, id: string): XMindStyle | undefined {
  if (!style) return undefined;
  const properties: Record<string, string> = {};
  if (style.font_family) properties["fo:font-family"] = style.font_family;
  if (style.font_size) properties["fo:font-size"] = `${style.font_size}pt`;
  if (style.font_weight) properties["fo:font-weight"] = style.font_weight;
  if (style.color) properties["fo:color"] = style.color;
  if (style.background) properties["svg:fill"] = style.background;
  if (style.border_color) properties["border-line-color"] = style.border_color;
  if (style.border_width) properties["border-line-width"] = `${style.border_width}px`;
  if (style.shape) properties["shape-class"] = style.shape;
  if (style.line_style) properties["border-line-style"] = style.line_style;
  return Object.keys(properties).length > 0
    ? { id: `style-${safeId(id)}`, type: "topic", properties }
    : undefined;
}

function xmindStyleToNodeStyle(style: XMindStyle | undefined): NodeStyle {
  const properties = style?.properties ?? {};
  const result: NodeStyle = {};
  if (properties["fo:font-family"]) result.font_family = properties["fo:font-family"];
  if (properties["fo:font-size"]) result.font_size = numberValue(properties["fo:font-size"]);
  if (properties["fo:font-weight"]) result.font_weight = properties["fo:font-weight"];
  if (properties["fo:color"]) result.color = properties["fo:color"];
  result.background =
    properties["svg:fill"] ?? properties["background-color"] ?? properties.fill;
  result.border_color = properties["border-line-color"] ?? properties["svg:stroke"];
  if (properties["border-line-width"]) {
    result.border_width = numberValue(properties["border-line-width"]);
  }
  if (properties["shape-class"]) result.shape = properties["shape-class"];
  if (properties["border-line-style"]) result.line_style = properties["border-line-style"];
  return Object.fromEntries(
    Object.entries(result).filter(([, value]) => value !== undefined && value !== ""),
  ) as NodeStyle;
}

function buildLegacyContentXml(sheetId: string, sheetTitle: string, root: MindNode): string {
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
    '<xmap-content xmlns="urn:xmind:xmap:xmlns:content:2.0" version="2.0">',
    `<sheet id="${escapeXml(sheetId)}">`,
    legacyTopicXml(root, true),
    `<title>${escapeXml(sheetTitle)}</title>`,
    "</sheet></xmap-content>",
  ].join("");
}

function legacyTopicXml(node: MindNode, root = false): string {
  const branch = node.collapsed ? ' branch="folded"' : "";
  const structure = root ? ' structure-class="org.xmind.ui.logic.right"' : "";
  const children = node.children ?? [];
  const childXml = children.length
    ? `<children><topics type="attached">${children
        .map((child) => legacyTopicXml(child))
        .join("")}</topics></children>`
    : "";
  const marker = node.priority
    ? `<marker-refs><marker-ref marker-id="${PRIORITY_TO_MARKER[node.priority]}"/></marker-refs>`
    : "";
  return `<topic id="${escapeXml(node.id)}"${branch}${structure}><title>${escapeXml(
    node.topic || "未命名主题",
  )}</title>${marker}${childXml}</topic>`;
}

function decodeDataUrl(value: string): { mime: string; bytes: Uint8Array } | null {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(value);
  if (!match) return null;
  const mime = match[1] || "application/octet-stream";
  if (match[2]) {
    const binary = atob(match[3]);
    return { mime, bytes: Uint8Array.from(binary, (char) => char.charCodeAt(0)) };
  }
  return { mime, bytes: new TextEncoder().encode(decodeURIComponent(match[3])) };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return btoa(binary);
}

function mimeFromPath(path: string): string {
  const extension = path.split(".").pop()?.toLowerCase();
  return (
    {
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      gif: "image/gif",
      webp: "image/webp",
      svg: "image/svg+xml",
    }[extension ?? ""] ?? "application/octet-stream"
  );
}

function extensionFromMime(mime: string): string {
  return (
    {
      "image/png": "png",
      "image/jpeg": "jpg",
      "image/gif": "gif",
      "image/webp": "webp",
      "image/svg+xml": "svg",
    }[mime.toLowerCase()] ?? "bin"
  );
}

function uniqueId(candidate: string, seen: Set<string>): string {
  let id = candidate;
  let suffix = 2;
  while (seen.has(id)) id = `${candidate}-${suffix++}`;
  seen.add(id);
  return id;
}

function randomId(prefix: string): string {
  const random = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
  return `${prefix}-${random}`;
}

function safeId(value: string): string {
  return (value || randomId("id")).replace(/[^A-Za-z0-9._-]/g, "-");
}

function asArray<T>(value: T | T[] | null | undefined): T[] {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

function stringValue(value: unknown): string {
  return value == null ? "" : String(value);
}

function textValue(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(textValue).join("");
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return textValue(record["#text"] ?? record.content ?? record.text ?? "");
  }
  return "";
}

function numberValue(value: unknown): number {
  const parsed = Number.parseFloat(String(value ?? "0"));
  return Number.isFinite(parsed) ? parsed : 0;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
