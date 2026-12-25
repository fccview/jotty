export const OIDC_LOGIN_URL = "/api/oidc/login";
export const OIDC_CALLBACK_PATH = "/api/oidc/callback";
export const LOGIN_PATH = "/auth/login";
export const SSO_ERROR_PARAM = "error";

export enum OidcCookies {
  VERIFIER = "oidc_verifier",
  STATE = "oidc_state",
  NONCE = "oidc_nonce",
  LINK = "oidc_link",
}

export const LINK_COOKIE_MAX_AGE_SECONDS = 30 * 60;

export enum SsoErrorCodes {
  UNAUTHORIZED = "unauthorized",
  UNREACHABLE = "sso_unreachable",
  MISCONFIGURED = "sso_misconfigured",
  CALLBACK_FAILED = "sso_callback_failed",
  IDENTITY_CONFLICT = "sso_identity_conflict",
  USERNAME_TAKEN = "sso_username_taken",
  USERNAME_ON_HOLD = "sso_username_on_hold",
  PASSWORD_NEEDED = "sso_password_needed",
}

export enum SsoRefusals {
  MISMATCH = "sso_identity_mismatch",
  CONFLICT = "sso_identity_conflict",
  UNSHAREABLE = "sso_username_unshareable",
  TAKEN = "sso_username_taken",
  ON_HOLD = "sso_username_on_hold",
  UNPROVEN = "sso_password_needed",
}

export const SSO_REFUSAL_CODES: Record<SsoRefusals, SsoErrorCodes> = {
  [SsoRefusals.MISMATCH]: SsoErrorCodes.UNAUTHORIZED,
  [SsoRefusals.CONFLICT]: SsoErrorCodes.IDENTITY_CONFLICT,
  [SsoRefusals.UNSHAREABLE]: SsoErrorCodes.MISCONFIGURED,
  [SsoRefusals.TAKEN]: SsoErrorCodes.USERNAME_TAKEN,
  [SsoRefusals.ON_HOLD]: SsoErrorCodes.USERNAME_ON_HOLD,
  [SsoRefusals.UNPROVEN]: SsoErrorCodes.PASSWORD_NEEDED,
};

export const SSO_ERROR_KEYS: Record<SsoErrorCodes, string> = {
  [SsoErrorCodes.UNAUTHORIZED]: "notAuthorized",
  [SsoErrorCodes.UNREACHABLE]: "ssoUnreachable",
  [SsoErrorCodes.MISCONFIGURED]: "ssoMisconfigured",
  [SsoErrorCodes.CALLBACK_FAILED]: "ssoCallbackFailed",
  [SsoErrorCodes.IDENTITY_CONFLICT]: "ssoIdentityConflict",
  [SsoErrorCodes.USERNAME_TAKEN]: "ssoUsernameTaken",
  [SsoErrorCodes.USERNAME_ON_HOLD]: "ssoUsernameOnHold",
  [SsoErrorCodes.PASSWORD_NEEDED]: "ssoPasswordNeeded",
};

const isSsoErrorCode = (code: string): code is SsoErrorCodes =>
  Object.values<string>(SsoErrorCodes).includes(code);

export const ssoErrorKey = (code: string | null): string | null =>
  code && isSsoErrorCode(code) ? SSO_ERROR_KEYS[code] : null;
