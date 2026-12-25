import { shownBy } from "@/app/_server/actions/share/shown";
import { getListById } from "./queries";

export const listFor = shownBy((uuid, username) => getListById(uuid, username));
