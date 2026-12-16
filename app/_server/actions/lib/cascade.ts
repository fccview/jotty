import { Checklist } from "@/app/_types";
import { getSettings } from "@/app/_server/actions/config";
import { cascades } from "@/app/_utils/checklist-utils";

export const listCascades = async (list: Pick<Checklist, "type">) =>
  cascades(list, await getSettings());
