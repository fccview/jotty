import { createHash } from "crypto";
import { DAY_MS } from "@/app/_consts/logs";
import { makeRoom } from "../lib/make-room";

export interface Ghost {
  username: string;
  failedLoginAttempts?: number;
  nextAllowedLoginAttempt?: string;
}

export interface Haunting {
  strikes: number;
  lockedUntil?: string;
  fadesAt: number;
}

export const MAX_GHOSTS = 10_000;
export const GHOST_KEEP_MS = 7 * DAY_MS;

const _seance = (): Map<string, Haunting> => (globalThis.__jottyGhosts ??= new Map());

const _nameTag = (username: string): string =>
  createHash("sha256").update(username.toLowerCase()).digest("base64");

export const ghostOf = (username: string): Ghost => {
  const seen = _seance().get(_nameTag(username));
  if (!seen || seen.fadesAt <= Date.now()) return { username, failedLoginAttempts: 0 };

  return {
    username,
    failedLoginAttempts: seen.strikes,
    nextAllowedLoginAttempt: seen.lockedUntil,
  };
};

export const haunt = ({ username, failedLoginAttempts = 0, nextAllowedLoginAttempt }: Ghost): void => {
  const ghosts = _seance();
  const tag = _nameTag(username);
  const awake = nextAllowedLoginAttempt ? new Date(nextAllowedLoginAttempt).getTime() : Date.now();

  ghosts.delete(tag);
  makeRoom(ghosts, ({ fadesAt }) => fadesAt <= Date.now(), MAX_GHOSTS);
  ghosts.set(tag, {
    strikes: failedLoginAttempts,
    lockedUntil: nextAllowedLoginAttempt,
    fadesAt: awake + GHOST_KEEP_MS,
  });
};
