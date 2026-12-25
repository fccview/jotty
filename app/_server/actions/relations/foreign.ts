import path from "path";
import { ItemTypes } from "@/app/_types/enums";
import { modeFor } from "@/app/_utils/sharing-utils";
import { readSpot } from "@/app/_server/actions/share/sighting";
import { relationsDb } from "./store";

interface ClashedRow {
  uuid: string;
  path: string;
  type: ItemTypes;
}

export const clashedRows = (uuids: string[]): ClashedRow[] =>
  relationsDb()
    .prepare(
      `SELECT uuid, path, type FROM items
       WHERE uuid IN (SELECT uuid FROM clashes) AND uuid IN (SELECT value FROM json_each(?))`,
    )
    .all(JSON.stringify(uuids)) as unknown as ClashedRow[];

export const foreignRows = async (username: string, uuids: string[]): Promise<Set<string>> => {
  const checked = await Promise.all(
    clashedRows(uuids).map(async (row) => {
      const spot = await readSpot(modeFor(row.type), row.uuid, username);
      return spot && path.resolve(spot.filePath) === row.path ? [] : [row.uuid];
    }),
  );
  return new Set(checked.flat());
};
