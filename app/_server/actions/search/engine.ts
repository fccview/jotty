import path from "path";
import {
  grepExtractFrontmatter,
  grepSearchContent,
  grepSearchFiles,
  type GrepSearchResult,
} from "@/app/_utils/grep-utils";
import { CHECKLISTS_DIR, NOTES_DIR } from "@/app/_consts/files";
import { UNCATEGORIZED } from "@/app/_consts/notes";
import { RelationsStatus } from "@/app/_consts/relations";
import { SEARCH_HITS_PER_TYPE, SearchModes } from "@/app/_consts/search";
import { ItemTypes } from "@/app/_types/enums";
import { ensureRelations } from "@/app/_server/actions/relations/night-shift";
import { pathUuid } from "@/app/_server/actions/lib/read-only";
import { rankedSearch, rankedShared, type RankedHit } from "@/app/_server/actions/relations/search";
import { looseFiles, sharedPlacement, sharedScope, type SharedPlacement, type SharedScope } from "./shared";

export interface SearchHit {
  uuid?: string;
  slug: string;
  type: ItemTypes;
  title: string;
  category: string;
  excerpt?: string;
  owner?: string;
}

export interface SearchOutcome {
  hits: SearchHit[];
  indexing: boolean;
}

interface SearchOptions {
  type?: ItemTypes;
  mode: SearchModes;
}

const SHARED_CHECKS = 16;

const DIRS: Record<ItemTypes, (username: string) => string> = {
  [ItemTypes.NOTE]: NOTES_DIR,
  [ItemTypes.CHECKLIST]: CHECKLISTS_DIR,
};

const _cleanMatch = (line: string) =>
  line
    .replace(/^---$/, "")
    .replace(/^- \[[x ]\]\s*/i, "")
    .replace(/\s*\|.*$/, "")
    .replace(/^#+\s*/, "")
    .trim();

const _grep = async (dir: string, query: string, type: ItemTypes): Promise<GrepSearchResult[]> => {
  try {
    return await grepSearchContent(dir, query);
  } catch (error) {
    console.error(`Search grep failed for ${type} in ${dir}:`, error);
    return [];
  }
};

const _describe = async (
  hit: GrepSearchResult,
  type: ItemTypes,
  placement?: SharedPlacement,
): Promise<SearchHit> => {
  const meta = await grepExtractFrontmatter(hit.filePath);
  const title = (meta?.title as string) || hit.id;
  const cleaned = _cleanMatch(hit.matchLine);
  return {
    uuid: (meta?.uuid as string | undefined) ?? placement?.uuid ?? pathUuid(hit.filePath),
    slug: hit.id,
    type,
    title,
    category: placement?.category ?? (hit.category || UNCATEGORIZED),
    excerpt: cleaned && cleaned.toLowerCase() !== title.toLowerCase() ? cleaned : undefined,
    ...(placement && { owner: placement.owner }),
  };
};

const _sharedGrep = async (
  scope: SharedScope,
  query: string,
  type: ItemTypes,
  skip: Set<string>,
  room: number,
) => {
  if (room <= 0 || !scope.mounts.length) return [];

  const [inFolders, loose] = await Promise.all([
    Promise.all(scope.roots.map((root) => _grep(root, query, type))),
    looseFiles(scope).then((files) => grepSearchFiles(files, query)),
  ]);
  const unique = new Map(
    [...inFolders.flat(), ...loose].map((hit) => [path.resolve(hit.filePath), hit] as const),
  );
  const found = Array.from(unique).filter(([key]) => !skip.has(key)).map(([, hit]) => hit);

  const placed: { hit: GrepSearchResult; placement: SharedPlacement }[] = [];
  for (let start = 0; start < found.length && placed.length < room; start += SHARED_CHECKS) {
    const batch = await Promise.all(
      found.slice(start, start + SHARED_CHECKS).map(async (hit) => {
        const placement = await sharedPlacement(scope, hit.filePath);
        return placement && { hit, placement };
      }),
    );
    batch.forEach((entry) => entry && placed.push(entry));
  }
  return placed.slice(0, room);
};

const _grepHits = async (
  username: string,
  query: string,
  type: ItemTypes,
  scope: SharedScope,
  skip: Set<string>,
  limit: number,
): Promise<SearchHit[]> => {
  const own = (await _grep(DIRS[type](username), query, type))
    .filter((hit) => !skip.has(path.resolve(hit.filePath)))
    .slice(0, limit);
  const shared = await _sharedGrep(scope, query, type, skip, limit - own.length);

  return Promise.all([
    ...own.map((hit) => _describe(hit, type)),
    ...shared.map(({ hit, placement }) => _describe(hit, type, placement)),
  ]);
};

interface RankedEntry {
  hit: SearchHit;
  rank: number;
}

interface PlacedRow {
  entry: RankedEntry;
  filePath: string;
}

const _own = ({ path: filePath, rank, uuid, slug, type, title, category, excerpt }: RankedHit): PlacedRow => ({
  entry: { hit: { uuid, slug, type, title, category, excerpt }, rank },
  filePath,
});

const _placeShared = async (scope: SharedScope, row: RankedHit): Promise<PlacedRow | null> => {
  const placement = await sharedPlacement(scope, row.path);
  if (!placement) return null;
  const { entry, filePath } = _own(row);
  return {
    entry: { ...entry, hit: { ...entry.hit, category: placement.category, owner: placement.owner } },
    filePath,
  };
};

const _rankedReadable = async (username: string, query: string, type: ItemTypes, scope: SharedScope) => {
  const placed: PlacedRow[] = [];
  for (let offset = 0; placed.length < SEARCH_HITS_PER_TYPE; offset += SEARCH_HITS_PER_TYPE) {
    const rows = rankedShared(username, query, type, SEARCH_HITS_PER_TYPE, scope, offset);
    const batch = await Promise.all(rows.map((row) => _placeShared(scope, row)));
    batch.forEach((row) => row && placed.push(row));
    if (rows.length < SEARCH_HITS_PER_TYPE) break;
  }
  return placed;
};

const _rankedHits = async (username: string, query: string, type: ItemTypes, scope: SharedScope) => {
  const own = rankedSearch(username, query, type, SEARCH_HITS_PER_TYPE).map(_own);
  const shared = await _rankedReadable(username, query, type, scope);
  const kept = [...own, ...shared]
    .sort((a, b) => a.entry.rank - b.entry.rank)
    .slice(0, SEARCH_HITS_PER_TYPE);

  return {
    ranked: kept.map((row) => row.entry),
    seen: new Set(kept.map((row) => path.resolve(row.filePath))),
  };
};

interface TypeHits {
  ranked: RankedEntry[];
  fill: SearchHit[];
}

const _searchType = async (
  username: string,
  query: string,
  type: ItemTypes,
  mode: SearchModes,
  ready: boolean,
): Promise<TypeHits> => {
  const grepOnly = mode === SearchModes.SUBSTRING || (mode === SearchModes.SMART && !ready);
  if (!grepOnly && !ready) return { ranked: [], fill: [] };

  const scope = await sharedScope(type, username);
  if (grepOnly) {
    return { ranked: [], fill: await _grepHits(username, query, type, scope, new Set(), SEARCH_HITS_PER_TYPE) };
  }

  const { ranked, seen } = await _rankedHits(username, query, type, scope);
  if (mode === SearchModes.RANKED || ranked.length >= SEARCH_HITS_PER_TYPE) return { ranked, fill: [] };

  const room = SEARCH_HITS_PER_TYPE - ranked.length;
  return { ranked, fill: await _grepHits(username, query, type, scope, seen, room) };
};

export const searchItems = async (
  username: string,
  query: string,
  { type, mode }: SearchOptions,
): Promise<SearchOutcome> => {
  const ready = mode === SearchModes.SUBSTRING || ensureRelations() === RelationsStatus.READY;
  const types = type ? [type] : [ItemTypes.NOTE, ItemTypes.CHECKLIST];
  const perType = await Promise.all(
    types.map((each) => _searchType(username, query, each, mode, ready)),
  );

  const ranked = perType
    .flatMap((hits) => hits.ranked)
    .sort((a, b) => a.rank - b.rank)
    .map((entry) => entry.hit);
  const fill = perType.flatMap((hits) => hits.fill);
  return { hits: [...ranked, ...fill], indexing: !ready && mode === SearchModes.RANKED };
};
