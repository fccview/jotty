import type { AttachmentFolder, AttachmentPage, FileItem, Result } from "@/app/_types";
import { ATTACHMENT_PAGE_SIZE } from "@/app/_consts/attachments";
import { getUsername } from "@/app/_server/actions/users";
import { visibleItems, type VisibleItem } from "@/app/_server/actions/relations/queries";
import { relationsDb } from "@/app/_server/actions/relations/store";
import { ensureRelations } from "@/app/_server/actions/relations/night-shift";
import { clashedRows } from "@/app/_server/actions/relations/foreign";
import { AttachedItem, filesFor, locateItem, mayView, namesFor } from "./access";
import { describeFile } from "./store";

interface FolderRow {
  item: string;
  count: number;
  size: number;
  mtime: number;
}

interface FileRow {
  item: string;
  name: string;
  size: number;
  mtime: number;
}

const NOT_SIGNED_IN = { success: false, error: "Not authenticated" } as const;
const BAD_REQUEST = { success: false, error: "Invalid attachments request" } as const;
const SEARCH_MAX = 200;

const _offset = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;

const _likeOf = (query: string): string =>
  `%${query.toLowerCase().replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

const _page = <T>(rows: Iterator<T>, offset: number, keep: (row: T) => boolean): AttachmentPage<T> => {
  const entries: T[] = [];
  let skipped = 0;

  try {
    for (let next = rows.next(); !next.done; next = rows.next()) {
      const row = next.value;
      if (!keep(row)) continue;
      if (skipped < offset) {
        skipped++;
        continue;
      }
      if (entries.length === ATTACHMENT_PAGE_SIZE) return { entries, hasMore: true };
      entries.push(row);
    }
  } finally {
    rows.return?.();
  }

  return { entries, hasMore: false };
};

const _mapPage = <T, R>(page: AttachmentPage<T>, map: (row: T) => R): AttachmentPage<R> => ({
  entries: page.entries.map(map),
  hasMore: page.hasMore,
});

const _namesByItem = async (
  username: string,
  visible: Map<string, VisibleItem>,
): Promise<Map<string, Set<string>>> => {
  const limited = new Map<string, Set<string>>();
  for (const { uuid } of clashedRows(Array.from(visible.keys()))) {
    const item = await locateItem(uuid);
    const names = item ? await namesFor(item, username) : null;
    if (names !== undefined) limited.set(uuid, names || new Set());
  }
  return limited;
};

const _visible = async (username: string): Promise<Map<string, VisibleItem>> => {
  ensureRelations();
  const visible = await visibleItems(username);
  visible.forEach((item, uuid) => item.encrypted && visible.delete(uuid));
  return visible;
};

const _countNamed = (item: string, names: Set<string>): FolderRow | null => {
  const files = (
    relationsDb().prepare("SELECT item, name, size, mtime FROM attachments WHERE item = ?").all(item) as unknown as FileRow[]
  ).filter((file) => names.has(file.name));
  if (!files.length) return null;
  return {
    item,
    count: files.length,
    size: files.reduce((total, file) => total + file.size, 0),
    mtime: Math.max(...files.map((file) => file.mtime)),
  };
};

export const attachmentFolders = async (
  offset: unknown,
): Promise<Result<AttachmentPage<AttachmentFolder>>> => {
  const username = await getUsername();
  if (!username) return NOT_SIGNED_IN;

  const visible = await _visible(username);
  const rows = relationsDb()
    .prepare(
      "SELECT item, COUNT(*) AS count, SUM(size) AS size, MAX(mtime) AS mtime FROM attachments GROUP BY item ORDER BY mtime DESC",
    )
    .iterate() as Iterator<FolderRow>;

  const names = await _namesByItem(username, visible);
  const recounted = new Map<string, FolderRow>();
  const page = _page(rows, _offset(offset), (row) => {
    const uuid = row.item.toLowerCase();
    const allowed = names.get(uuid);
    if (!allowed || !visible.has(uuid)) return visible.has(uuid);
    const shown = _countNamed(row.item, allowed);
    if (shown) recounted.set(row.item, shown);
    return Boolean(shown);
  });

  return {
    success: true,
    data: _mapPage(page, (found) => {
      const row = recounted.get(found.item) || found;
      const item = visible.get(row.item.toLowerCase())!;
      return {
        itemUuid: row.item,
        title: item.title,
        itemType: item.type,
        count: row.count,
        size: row.size,
        updatedAt: new Date(row.mtime).toISOString(),
      };
    }),
  };
};

export const searchAttachments = async (
  query: unknown,
  offset: unknown,
): Promise<Result<AttachmentPage<FileItem>>> => {
  const username = await getUsername();
  if (!username) return NOT_SIGNED_IN;
  if (typeof query !== "string" || !query.trim() || query.length > SEARCH_MAX) return BAD_REQUEST;

  const visible = await _visible(username);
  const rows = relationsDb()
    .prepare(
      "SELECT item, name, size, mtime FROM attachments WHERE name_key LIKE ? ESCAPE '\\' ORDER BY mtime DESC",
    )
    .iterate(_likeOf(query.trim())) as Iterator<FileRow>;

  const names = await _namesByItem(username, visible);
  const page = _page(rows, _offset(offset), (row) => {
    const uuid = row.item.toLowerCase();
    return visible.has(uuid) && (names.get(uuid)?.has(row.name) ?? true);
  });

  return {
    success: true,
    data: _mapPage(page, (row) => ({
      ...describeFile(row.item, row.name, {
        size: row.size,
        birthtime: new Date(row.mtime),
        mtime: new Date(row.mtime),
      }),
      itemTitle: visible.get(row.item.toLowerCase())?.title,
    })),
  };
};

export const folderFiles = async (
  itemUuid: unknown,
  offset: unknown,
): Promise<Result<AttachmentPage<FileItem>>> => {
  const username = await getUsername();
  if (!username) return NOT_SIGNED_IN;
  if (typeof itemUuid !== "string") return BAD_REQUEST;

  const item: AttachedItem | null = await locateItem(itemUuid);
  if (!item || !(await mayView(item, username))) {
    return { success: false, error: "Attachment folder not found" };
  }

  const files = await filesFor(item, username);
  const page = _page(files[Symbol.iterator](), _offset(offset), () => true);
  return { success: true, data: page };
};
