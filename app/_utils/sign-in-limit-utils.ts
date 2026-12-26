import type { SignInLimit } from "@/app/_types";
import {
  HEADER_NAME,
  MAX_SIGN_IN_ATTEMPTS,
  MAX_SIGN_IN_MINUTES,
  SIGN_IN_LIMIT_DEFAULTS,
} from "@/app/_consts/sign-in-limit";

const _isCount = (value: unknown, max: number): boolean =>
  Number.isInteger(value) && Number(value) >= 1 && Number(value) <= max;

const SIGN_IN_LIMIT_CHECKS: Record<keyof SignInLimit, (value: unknown) => boolean> = {
  enabled: (value) => value === "yes" || value === "no",
  attempts: (value) => _isCount(value, MAX_SIGN_IN_ATTEMPTS),
  windowMinutes: (value) => _isCount(value, MAX_SIGN_IN_MINUTES),
  waitMinutes: (value) => _isCount(value, MAX_SIGN_IN_MINUTES),
  addressHeader: (value) => typeof value === "string" && HEADER_NAME.test(value),
};

const _soundFields = (raw: unknown): Partial<SignInLimit> => {
  if (!raw || typeof raw !== "object") return {};

  const incoming = raw as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(SIGN_IN_LIMIT_CHECKS)
      .filter(([field, isSound]) => isSound(incoming[field]))
      .map(([field]) => [field, incoming[field]]),
  );
};

export const signInLimitFrom = (raw: unknown): SignInLimit => ({
  ...SIGN_IN_LIMIT_DEFAULTS,
  ..._soundFields(raw),
});

export const isSignInLimit = (raw: unknown): raw is SignInLimit =>
  Object.keys(_soundFields(raw)).length === Object.keys(SIGN_IN_LIMIT_CHECKS).length;
