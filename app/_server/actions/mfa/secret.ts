import _sodium from "libsodium-wrappers-sumo";
import fs from "fs/promises";
import path from "path";
import { randomBytes, randomUUID } from "crypto";
import { MFA_KEY_FILE } from "@/app/_consts/files";
import type { User } from "@/app/_types";

type Sodium = typeof _sodium;
type MfaOwner = Pick<User, "username" | "passwordHash" | "mfaSecret">;

const KEYED_VERSION = 2;
const KEY_HEX = /^[0-9a-f]{64}$/;

let sodium: Sodium | undefined;
let instanceKey: Promise<Uint8Array> | undefined;

const _getSodium = async (): Promise<Sodium> => {
    if (!sodium) {
        await _sodium.ready;
        sodium = _sodium;
    }
    return sodium;
};

const _readKey = async (): Promise<Uint8Array> => {
    const hex = (await fs.readFile(MFA_KEY_FILE, "utf-8")).trim();
    if (!KEY_HEX.test(hex)) {
        throw new Error(`${MFA_KEY_FILE} is not a valid key, refusing to replace it`);
    }
    return Uint8Array.from(Buffer.from(hex, "hex"));
};

const _forgeKey = async (): Promise<Uint8Array> => {
    try {
        return await _readKey();
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }

    await fs.mkdir(path.dirname(MFA_KEY_FILE), { recursive: true });
    const draft = `${MFA_KEY_FILE}.${randomUUID()}.tmp`;
    await fs.writeFile(draft, randomBytes(32).toString("hex"), { mode: 0o600 });

    try {
        await fs.link(draft, MFA_KEY_FILE);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    } finally {
        await fs.unlink(draft).catch((error) => console.error("[mfa] could not remove key draft:", error));
    }

    return _readKey();
};

const _keyOf = (): Promise<Uint8Array> => {
    instanceKey ??= _forgeKey().catch((error) => {
        instanceKey = undefined;
        throw error;
    });
    return instanceKey;
};

const _legacyKey = (sod: Sodium, passwordHash: string, salt: Uint8Array): Uint8Array =>
    sod.crypto_pwhash(
        sod.crypto_aead_xchacha20poly1305_ietf_KEYBYTES,
        passwordHash,
        salt,
        sod.crypto_pwhash_OPSLIMIT_INTERACTIVE,
        sod.crypto_pwhash_MEMLIMIT_INTERACTIVE,
        sod.crypto_pwhash_ALG_DEFAULT
    );

export const isKeyedMfaSecret = (encryptedSecret: string): boolean => {
    try {
        return JSON.parse(encryptedSecret)?.v === KEYED_VERSION;
    } catch (error) {
        console.error("[mfa] stored secret is not valid JSON:", error);
        return false;
    }
};

export const encryptMfaSecret = async (secret: string): Promise<string> => {
    const sod = await _getSodium();
    const key = await _keyOf();
    const nonce = sod.randombytes_buf(sod.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
    const ciphertext = sod.crypto_aead_xchacha20poly1305_ietf_encrypt(secret, null, null, nonce, key);

    return JSON.stringify({
        v: KEYED_VERSION,
        alg: "xchacha20",
        nonce: sod.to_hex(nonce),
        data: sod.to_hex(ciphertext)
    });
};

export const decryptMfaSecret = async (owner: MfaOwner): Promise<string> => {
    if (!owner.mfaSecret) throw new Error(`No MFA secret for ${owner.username}`);

    const sod = await _getSodium();
    const pkg = JSON.parse(owner.mfaSecret);
    const nonce = sod.from_hex(pkg.nonce);
    const ciphertext = sod.from_hex(pkg.data);
    const key = pkg.v === KEYED_VERSION
        ? await _keyOf()
        : _legacyKey(sod, owner.passwordHash, sod.from_hex(pkg.salt));

    return sod.to_string(
        sod.crypto_aead_xchacha20poly1305_ietf_decrypt(null, ciphertext, null, nonce, key)
    );
};

export const settleMfaSecret = async (owner: MfaOwner): Promise<string | undefined> => {
    if (!owner.mfaSecret || isKeyedMfaSecret(owner.mfaSecret)) return owner.mfaSecret;

    try {
        return await encryptMfaSecret(await decryptMfaSecret(owner));
    } catch (error) {
        console.error(`[mfa] could not move ${owner.username}'s secret off the password hash:`, error);
        return owner.mfaSecret;
    }
};
