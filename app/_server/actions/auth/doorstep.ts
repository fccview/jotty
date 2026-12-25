import { headers } from "next/headers";
import type { SignInLimit } from "@/app/_types";
import { isEnvEnabled } from "@/app/_utils/env-utils";
import { callerAddress, householdOf } from "../lib/caller";
import { makeRoom } from "../lib/make-room";
import { storedSettings } from "../config/stored-settings";
import { signInLimitFrom } from "../config/validators";

export interface Door {
  isUnguarded: boolean;
  address: string | null;
  limit: SignInLimit;
}

export interface Doorstep {
  knocks: number;
  isShut: boolean;
  clearsAt: number;
}

export const MAX_DOORSTEPS = 10_000;
const MINUTE_MS = 60 * 1000;

const _street = (): Map<string, Doorstep> => (globalThis.__jottyDoorsteps ??= new Map());

const _isClear = ({ clearsAt }: Doorstep): boolean => clearsAt <= Date.now();

export const findDoor = async (): Promise<Door> => {
  const limit = signInLimitFrom((await storedSettings())?.signInLimit);

  return {
    limit,
    isUnguarded: isEnvEnabled(process.env.DISABLE_BRUTEFORCE_PROTECTION),
    address: callerAddress(await headers(), limit.addressHeader),
  };
};

const _houseAt = ({ isUnguarded, address, limit }: Door): string | null =>
  !isUnguarded && address && limit.enabled === "yes" ? householdOf(address) : null;

export const minutesOutside = (door: Door): number => {
  const house = _houseAt(door);
  const step = house ? _street().get(house) : undefined;
  return step?.isShut && !_isClear(step) ? Math.ceil((step.clearsAt - Date.now()) / MINUTE_MS) : 0;
};

export const knock = (door: Door): boolean => {
  const house = _houseAt(door);
  if (!house || minutesOutside(door)) return false;

  const { attempts, windowMinutes, waitMinutes } = door.limit;
  const street = _street();
  const seen = street.get(house);
  const recent = seen && !_isClear(seen) ? seen : { knocks: 0, clearsAt: Date.now() + windowMinutes * MINUTE_MS };
  const knocks = recent.knocks + 1;
  const isShut = knocks >= attempts;

  street.delete(house);
  makeRoom(street, _isClear, MAX_DOORSTEPS);
  street.set(house, {
    knocks,
    isShut,
    clearsAt: isShut ? Date.now() + waitMinutes * MINUTE_MS : recent.clearsAt,
  });
  return isShut;
};
