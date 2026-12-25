import path from "path";
import { DATA_DIR } from "@/app/_consts/files";
import { Modes } from "@/app/_types/enums";

export const modeDir = (mode: Modes): string => path.join(process.cwd(), DATA_DIR, mode);

export const homeOf = (mode: Modes, username: string): string => path.join(modeDir(mode), username);
