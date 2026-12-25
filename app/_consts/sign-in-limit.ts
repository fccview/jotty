import type { SignInLimit } from "@/app/_types";

export const SIGN_IN_LIMIT_DEFAULTS: SignInLimit = {
  enabled: "yes",
  attempts: 100,
  windowMinutes: 15,
  waitMinutes: 15,
  addressHeader: "",
};

export const MAX_SIGN_IN_ATTEMPTS = 100_000;
export const MAX_SIGN_IN_MINUTES = 24 * 60;
export const HEADER_NAME = /^[a-z0-9-]{0,64}$/;
export const CONNECTION_HEADER = "x-jotty-connection";
export const FORWARDED_HEADER = "x-forwarded-for";
export const REAL_IP_HEADER = "x-real-ip";
