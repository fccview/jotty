import {
  SESSION_MAX_AGE_SECONDS,
  SESSION_TOUCH_INTERVAL_SECONDS,
} from "@/app/_consts/sessions";

export interface SessionStamp {
  loginType?: string;
  createdAt?: string;
  lastActivity?: string;
  rememberMe?: boolean;
}

const _lastSeen = (meta?: SessionStamp): number => {
  const active = Date.parse(meta?.lastActivity ?? "");
  return Number.isFinite(active) ? active : Date.parse(meta?.createdAt ?? "");
};

export const isSessionExpired = (
  meta?: SessionStamp,
  now = Date.now(),
): boolean => {
  const seen = _lastSeen(meta);
  return Number.isFinite(seen) && now - seen > SESSION_MAX_AGE_SECONDS * 1000;
};

export const isSessionRefused = (
  meta?: SessionStamp,
  now = Date.now(),
): boolean => meta?.loginType === "pending-mfa" || isSessionExpired(meta, now);

export const isActivityStale = (
  meta?: SessionStamp,
  now = Date.now(),
): boolean => {
  if (!meta) return false;
  const seen = _lastSeen(meta);
  return !Number.isFinite(seen) || now - seen > SESSION_TOUCH_INTERVAL_SECONDS * 1000;
};

export const keepsCookie = (meta?: SessionStamp): boolean =>
  meta?.rememberMe ?? meta?.loginType === "sso";
