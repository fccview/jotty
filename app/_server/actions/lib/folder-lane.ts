import path from "path";
import { runQueued } from "./concurrency";

const _lane = (dir: string): string => `folder:${path.resolve(dir).toLowerCase()}`;

export const inFolder = <T>(dir: string, errand: () => Promise<T>): Promise<T> =>
  runQueued(_lane(dir), errand);
