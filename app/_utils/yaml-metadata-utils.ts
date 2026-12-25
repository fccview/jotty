import yaml from "js-yaml";
import { v4 as uuidv4 } from "uuid";
import { ChecklistsTypes, isKanbanType } from "../_types/enums";
import { titleOf } from "./title-utils";

export const toIso = (d: Date | string | number | undefined | null): string => {
  if (d == null) return new Date(0).toISOString();
  const date = d instanceof Date ? d : new Date(d as string | number);
  return Number.isFinite(date.getTime())
    ? date.toISOString()
    : new Date(0).toISOString();
};

export const createdAtOf = (
  metadata: Record<string, unknown> | null | undefined,
  birthtime: Date,
): string => {
  const stamped = metadata?.[OwnedMetaKeys.CREATED_AT];
  return stamped instanceof Date || typeof stamped === "string"
    ? toIso(stamped)
    : toIso(birthtime);
};

export interface DocumentMetadata {
  uuid?: string;
  title?: string;
  checklistType?: "task" | "simple" | "kanban";
  [key: string]: any;
}

const YAML_FRONTMATTER_REGEX = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n)?/;

export enum OwnedMetaKeys {
  UUID = "uuid",
  TITLE = "title",
  TAGS = "tags",
  ENCRYPTED = "encrypted",
  ENCRYPTION_METHOD = "encryptionMethod",
  CHECKLIST_TYPE = "checklistType",
  STATUSES = "statuses",
  SHARED_WITH = "sharedWith",
  OWNER = "owner",
  CATEGORY = "category",
  CREATED_AT = "createdAt",
  UPDATED_AT = "updatedAt",
}

export enum BoardMetaKeys {
  SPEC_NOTE = "specNote",
}

export const JOTTY_META_KEYS: string[] = Object.values(OwnedMetaKeys);

export const LIST_META_KEYS: string[] = [
  ...JOTTY_META_KEYS,
  ...Object.values(BoardMetaKeys),
];

export const strayMeta = (
  metadata: DocumentMetadata | undefined,
  owned: string[] = JOTTY_META_KEYS,
): Record<string, unknown> | undefined => {
  if (!metadata) return undefined;

  const strays = Object.entries(metadata).filter(
    ([key]) => !owned.includes(key),
  );

  return strays.length > 0 ? Object.fromEntries(strays) : undefined;
};

export const keptMeta = (
  stored: Record<string, unknown> | undefined,
  incoming: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined => {
  if (!stored && !incoming) return undefined;

  return { ...(stored || {}), ...(incoming || {}) };
};

const isMapping = (parsed: unknown): parsed is DocumentMetadata =>
  typeof parsed === "object" && parsed !== null && !Array.isArray(parsed);

const isFrontmatter = (
  yamlContent: string,
  parsed: unknown,
): parsed is DocumentMetadata => {
  if (!isMapping(parsed)) return false;

  const opensTight = yamlContent.split(/\r?\n/, 1)[0].trim() !== "";

  return opensTight || Object.keys(parsed).some((key) => JOTTY_META_KEYS.includes(key));
};

export const extractYamlMetadata = (
  content: string,
): {
  metadata: DocumentMetadata;
  contentWithoutMetadata: string;
} => {
  const match = content.match(YAML_FRONTMATTER_REGEX);

  if (!match) {
    return {
      metadata: {},
      contentWithoutMetadata: content,
    };
  }

  try {
    const yamlContent = match[1];
    const metadata = yaml.load(yamlContent);

    if (!isFrontmatter(yamlContent, metadata)) {
      return {
        metadata: {},
        contentWithoutMetadata: content,
      };
    }

    const contentWithoutMetadata = content
      .replace(YAML_FRONTMATTER_REGEX, "")
      .trim();

    return {
      metadata,
      contentWithoutMetadata,
    };
  } catch (error) {
    console.warn("Failed to parse YAML frontmatter:", error);
    return {
      metadata: {},
      contentWithoutMetadata: content,
    };
  }
};

const MAX_HEADER_NODES = 50_000;
const MAX_HEADER_CHARS = 10_000_000;

export class StubbornHeader extends Error {
  constructor(reason: string) {
    super(`This frontmatter can't be written back: ${reason}`);
    this.name = "StubbornHeader";
  }
}

const BINARY_LINE_BYTES = 57;

const _linesOf = (node: unknown): number => {
  if (node instanceof Uint8Array) return Math.ceil(node.length / BINARY_LINE_BYTES) + 1;
  if (typeof node !== "string") return 1;

  let lines = 1;
  for (let at = node.indexOf("\n"); at !== -1; at = node.indexOf("\n", at + 1)) lines += 1;
  return lines;
};

const _weightOf = (node: unknown): number =>
  typeof node === "string" || node instanceof Uint8Array ? node.length : 0;

const _childrenOf = (node: unknown): unknown[] => {
  if (typeof node !== "object" || node === null) return [];
  if (node instanceof Date || node instanceof Uint8Array) return [];
  return Array.isArray(node) ? node : Object.entries(node).flat();
};

const _fitsBudget = (metadata: DocumentMetadata): boolean => {
  const pending: { node: unknown; depth: number }[] = [{ node: metadata, depth: 0 }];
  let nodes = 1;
  let chars = 0;

  for (let next = pending.pop(); next; next = pending.pop()) {
    const { node, depth } = next;
    chars += _weightOf(node) + _linesOf(node) * depth * 2;
    const children = _childrenOf(node);
    nodes += Array.isArray(node) ? children.length : children.length / 2;
    if (nodes > MAX_HEADER_NODES || chars > MAX_HEADER_CHARS) return false;
    children.forEach((child) => pending.push({ node: child, depth: depth + 1 }));
  }

  return true;
};

const _dumped = (metadata: DocumentMetadata): string => {
  if (!_fitsBudget(metadata)) throw new StubbornHeader("it repeats itself or is too big");

  const yamlContent = yaml.dump(metadata, {
    indent: 2,
    lineWidth: -1,
    noRefs: true,
  });
  const header = `---\n${yamlContent}---\n`;

  const block = header.match(YAML_FRONTMATTER_REGEX);
  if (block?.[0] !== header || !isMapping(yaml.load(block[1]))) {
    throw new StubbornHeader("it wouldn't read back the same");
  }

  return header;
};

export const generateYamlFrontmatter = (metadata: DocumentMetadata): string => {
  if (Object.keys(metadata).length === 0) {
    return "";
  }

  try {
    return _dumped(metadata);
  } catch (error) {
    console.error("Refusing to write frontmatter:", error);
    throw error instanceof StubbornHeader ? error : new StubbornHeader(String(error));
  }
};

export const canWriteHeader = (metadata: DocumentMetadata | undefined): boolean => {
  try {
    generateYamlFrontmatter(metadata || {});
    return true;
  } catch {
    return false;
  }
};

const _opensWithHeader = (text: string): boolean =>
  extractYamlMetadata(text).contentWithoutMetadata !== text;

export const underHeader = (frontmatter: string, body: string): string =>
  frontmatter || !_opensWithHeader(body)
    ? frontmatter + body
    : generateYamlFrontmatter({ [OwnedMetaKeys.TAGS]: [] }) + body;

export const updateYamlMetadata = (
  content: string,
  metadata: Partial<DocumentMetadata>,
  preserveExisting: boolean = true,
): string => {
  const { metadata: existingMetadata, contentWithoutMetadata } =
    extractYamlMetadata(content);

  const finalMetadata = preserveExisting
    ? { ...existingMetadata, ...metadata }
    : metadata;

  const frontmatter = generateYamlFrontmatter(finalMetadata);

  return underHeader(frontmatter, contentWithoutMetadata);
};

export const extractTitle = (content: string, filename?: string): string => {
  const { metadata, contentWithoutMetadata } = extractYamlMetadata(content);
  return titleOf(metadata, contentWithoutMetadata, filename);
};

export const extractChecklistType = (content: string): "kanban" | "simple" => {
  const { metadata, contentWithoutMetadata } = extractYamlMetadata(content);

  if (metadata.checklistType) {
    if (isKanbanType(metadata.checklistType)) {
      return ChecklistsTypes.KANBAN;
    }

    return ChecklistsTypes.SIMPLE;
  }

  if (contentWithoutMetadata.includes("<!-- type:task -->")) {
    return ChecklistsTypes.KANBAN;
  }

  return ChecklistsTypes.SIMPLE;
};

export const generateUuid = (): string => {
  return uuidv4();
};

export const migrateToYamlMetadata = (
  content: string,
  generateNewUuid: boolean = true,
  isChecklist: boolean = false,
): string => {
  const { metadata, contentWithoutMetadata } = extractYamlMetadata(content);

  let title = metadata.title;
  if (!title) {
    const lines = contentWithoutMetadata.split("\n");
    const titleLine = lines.find((line) => line.startsWith("# "));
    if (titleLine) {
      title = titleLine.replace(/^#\s*/, "").trim();
    }
  }

  let checklistType = metadata.checklistType;
  if (isChecklist && !checklistType) {
    if (contentWithoutMetadata.includes("<!-- type:task -->")) {
      checklistType = "task";
    } else {
      checklistType = "simple";
    }
  }

  let uuid = metadata.uuid;
  if (!uuid && generateNewUuid) {
    uuid = generateUuid();
  }

  const newMetadata: DocumentMetadata = {
    ...metadata,
  };

  if (uuid) newMetadata.uuid = uuid;
  if (title) newMetadata.title = title;
  if (isChecklist && checklistType) newMetadata.checklistType = checklistType;

  const frontmatter = generateYamlFrontmatter(newMetadata);

  let cleanedContent = contentWithoutMetadata;

  if (title && !metadata.title) {
    const lines = cleanedContent.split("\n");
    const titleLineIndex = lines.findIndex((line) => line.startsWith("# "));
    if (titleLineIndex !== -1) {
      lines.splice(titleLineIndex, 1);
      cleanedContent = lines.join("\n").trim();
    }
  }

  if (checklistType && !metadata.checklistType) {
    cleanedContent = cleanedContent
      .replace(/<!-- type:task -->\n?/g, "")
      .trim();
  }

  return frontmatter + cleanedContent;
};

const FRONTMATTER_BLOCK = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;

export const splitFrontmatter = (raw: string): { prefix: string; body: string } => {
  const prefix = raw.match(FRONTMATTER_BLOCK)?.[0] ?? "";
  return { prefix, body: raw.slice(prefix.length) };
};

export const extractUuid = (content: string): string | undefined => {
  const { metadata } = extractYamlMetadata(content);
  return metadata.uuid;
};

export const hasYamlMetadata = (content: string): boolean => {
  return YAML_FRONTMATTER_REGEX.test(content);
};
