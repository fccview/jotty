import { describe, expect, it } from "vitest";
import { encryptionMethodOf } from "@/app/_utils/encryption-utils";

const SEALED = JSON.stringify({ alg: "xchacha20", salt: "s", nonce: "n", data: "d" });

describe("encryptionMethodOf", () => {
  it("works the method out from the body when the field went missing", () => {
    expect(encryptionMethodOf({ encrypted: true }, `\n${SEALED}\n`)).toBe("xchacha");
    expect(encryptionMethodOf({ encrypted: true }, "-----BEGIN PGP MESSAGE-----")).toBe("pgp");
  });

  it("leaves plain notes alone", () => {
    expect(encryptionMethodOf({}, SEALED)).toBeUndefined();
    expect(encryptionMethodOf({ encrypted: true }, "hello")).toBeUndefined();
  });
});
