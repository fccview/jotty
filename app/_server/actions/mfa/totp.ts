import speakeasy from "speakeasy";

const TOTP_WINDOW = 2;

export const totpFits = (secret: string, token: string): boolean =>
  speakeasy.totp.verify({ secret, encoding: "base32", token, window: TOTP_WINDOW });
