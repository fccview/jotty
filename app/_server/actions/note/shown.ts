import { shownBy } from "@/app/_server/actions/share/shown";
import { getNoteById } from "./queries";

export const noteFor = shownBy((uuid, username) => getNoteById(uuid, username));
