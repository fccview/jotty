"use server";

import fs from "fs/promises";
import * as openpgp from "openpgp";
import { getTranslations } from "next-intl/server";
import { getCurrentUser } from "@/app/_server/actions/users";
import { mutateUsers, patchUserFields } from "@/app/_server/actions/users/records";
import { sanitizeUserForClient } from "@/app/_utils/user-sanitize-utils";
import {
  ensureDir,
  serverWriteFile,
  serverReadFile,
  serverDeleteFile,
} from "@/app/_server/actions/file";
import { Result, SanitisedUser } from "@/app/_types";
import { PGPKeyMetadata } from "@/app/_types";
import { logAudit } from "@/app/_server/actions/log";
import { VEILED_KEYS } from "@/app/_consts/logs";
import { broadcast } from "@/app/_server/actions/ws/broadcast";
import {
  encryptionDirOf,
  isKeyType,
  keyFile,
  defaultKeyDir,
  claimantAmong,
  keyPathTrespasses,
} from "./key-dir";

const _sharedKeyDir = async () => ({
  success: false as const,
  error: (await getTranslations("errors"))("customKeyPathShared"),
});

const _changeKeys = async (
  username: string,
  hasKeys: boolean,
  errand: (keysDir: string) => Promise<void>,
): Promise<boolean> => {
  let shared = false;
  const saved = await mutateUsers(async (users) => {
    const record = users.find((candidate) => candidate.username === username);
    if (!record) return null;

    const keysDir = await encryptionDirOf(record, users);
    if (!keysDir) {
      shared = true;
      return null;
    }

    await errand(keysDir);
    record.encryptionSettings = {
      ...record.encryptionSettings,
      method: record.encryptionSettings?.method || "pgp",
      hasKeys,
      autoDecrypt: true,
    };
    return record;
  });

  if (shared) return false;
  if (!saved) throw new Error(`Could not update the stored keys of ${username}`);

  await broadcast({ type: "settings", action: "updated", username, recipient: username });
  return true;
};

const _storeKeys = (username: string, publicKey: string, privateKey: string) =>
  _changeKeys(username, true, async (keysDir) => {
    await ensureDir(keysDir);
    await serverWriteFile(keyFile(keysDir, "public"), publicKey);
    await serverWriteFile(keyFile(keysDir, "private"), privateKey);
  });

export const generateKeyPair = async (
  formData: FormData
): Promise<
  Result<{ publicKey: string; privateKey: string; fingerprint: string }>
> => {
  try {
    const user = await getCurrentUser();
    if (!user?.username) {
      return { success: false, error: "Not authenticated" };
    }

    const passphrase = formData.get("passphrase") as string;
    const name = formData.get("name") as string;
    const email = formData.get("email") as string;

    if (!passphrase) {
      return { success: false, error: "Passphrase is required" };
    }

    const { privateKey, publicKey, revocationCertificate } =
      await openpgp.generateKey({
        type: "rsa",
        rsaBits: 4096,
        userIDs: [
          {
            name: name || user.username,
            email:
              email ||
              `${user.username}@${process.env.APP_URL || "jotty.local"}`,
          },
        ],
        passphrase,
        format: "armored",
      });

    const publicKeyObj = await openpgp.readKey({ armoredKey: publicKey });
    const fingerprint = publicKeyObj.getFingerprint();

    const stored = await _storeKeys(user.username, publicKey, privateKey);
    if (!stored) return _sharedKeyDir();

    await logAudit({
      level: "INFO",
      action: "encryption_keys_generated",
      category: "encryption",
      success: true,
      metadata: { method: "pgp", algorithm: "rsa4096" },
    });

    return {
      success: true,
      data: { publicKey, privateKey, fingerprint },
    };
  } catch (error) {
    await logAudit({
      level: "ERROR",
      action: "encryption_keys_generated",
      category: "encryption",
      success: false,
      errorMessage: "Failed to generate PGP key pair",
    });
    console.error("Error generating key pair:", error);
    return { success: false, error: "Failed to generate key pair" };
  }
};

export const importKeys = async (
  formData: FormData
): Promise<Result<{ fingerprint: string }>> => {
  try {
    const user = await getCurrentUser();
    if (!user?.username) {
      return { success: false, error: "Not authenticated" };
    }

    const publicKey = formData.get("publicKey") as string;
    const privateKey = formData.get("privateKey") as string;

    if (!publicKey || !privateKey) {
      return {
        success: false,
        error: "Both public and private keys are required",
      };
    }

    let fingerprint: string;
    try {
      const publicKeyObj = await openpgp.readKey({ armoredKey: publicKey });
      fingerprint = publicKeyObj.getFingerprint();
      await openpgp.readPrivateKey({ armoredKey: privateKey });
    } catch (keyError) {
      console.error("Invalid keys:", keyError);
      await logAudit({
        level: "WARNING",
        action: "encryption_keys_imported",
        category: "encryption",
        success: false,
        errorMessage: "Invalid keys provided",
      });
      return {
        success: false,
        error: "Invalid keys. Ensure they are valid ASCII-armored PGP keys.",
      };
    }

    const stored = await _storeKeys(user.username, publicKey, privateKey);
    if (!stored) return _sharedKeyDir();

    await logAudit({
      level: "INFO",
      action: "encryption_keys_imported",
      category: "encryption",
      success: true,
      metadata: { method: "pgp", fingerprint },
    });

    return { success: true, data: { fingerprint } };
  } catch (error) {
    console.error("Error importing keys:", error);
    await logAudit({
      level: "ERROR",
      action: "encryption_keys_imported",
      category: "encryption",
      success: false,
      errorMessage: "Failed to import keys",
    });
    return { success: false, error: "Failed to import keys" };
  }
};

export const exportKeys = async (
  keyType: "public" | "private"
): Promise<Result<{ key: string }>> => {
  try {
    const user = await getCurrentUser();
    if (!user?.username) {
      return { success: false, error: "Not authenticated" };
    }

    if (!isKeyType(keyType)) {
      return { success: false, error: (await getTranslations("errors"))("unknownKeyType") };
    }

    const keysDir = await encryptionDirOf(user);
    if (!keysDir) return _sharedKeyDir();
    const key = await serverReadFile(keyFile(keysDir, keyType));

    if (!key) {
      return {
        success: false,
        error: `${keyType === "public" ? "Public" : "Private"} key not found`,
      };
    }

    return { success: true, data: { key } };
  } catch (error) {
    console.error(`Error exporting ${keyType} key:`, error);
    return {
      success: false,
      error: `Failed to export ${keyType === "public" ? "public" : "private"
        } key`,
    };
  }
};

export const getStoredKeys = async (): Promise<
  Result<{
    hasKeys: boolean;
    metadata?: PGPKeyMetadata;
  }>
> => {
  try {
    const user = await getCurrentUser();
    if (!user?.username) {
      return { success: false, error: "Not authenticated" };
    }

    const keysDir = await encryptionDirOf(user);
    if (!keysDir) return _sharedKeyDir();
    const publicKeyPath = keyFile(keysDir, "public");

    try {
      const publicKey = await serverReadFile(publicKeyPath);
      if (!publicKey) {
        return { success: true, data: { hasKeys: false } };
      }

      const publicKeyObj = await openpgp.readKey({ armoredKey: publicKey });
      const fingerprint = publicKeyObj.getFingerprint();
      const keyCreationTime = publicKeyObj.getCreationTime();
      const algorithmInfo = publicKeyObj.getAlgorithmInfo();
      const algorithm = algorithmInfo?.bits === 4096 ? "rsa4096" : "imported";

      const metadata: PGPKeyMetadata = {
        keyFingerprint: fingerprint,
        createdAt: keyCreationTime
          ? new Date(keyCreationTime).toISOString()
          : new Date().toISOString(),
        algorithm,
      };

      return { success: true, data: { hasKeys: true, metadata } };
    } catch {
      return { success: true, data: { hasKeys: false } };
    }
  } catch (error) {
    console.error("Error checking stored keys:", error);
    return { success: false, error: "Failed to check stored keys" };
  }
};

export const encryptNoteContent = async (
  formData: FormData
): Promise<Result<{ encryptedContent: string }>> => {
  try {
    const user = await getCurrentUser();
    if (!user?.username) {
      return { success: false, error: "Not authenticated" };
    }

    const content = formData.get("content") as string;
    const useStoredKey = formData.get("useStoredKey") as string;
    let publicKey = formData.get("publicKey") as string;
    const signNote = formData.get("signNote") === "true";
    const useStoredSigningKey = formData.get("useStoredSigningKey") === "true";
    let signingKey = formData.get("signingKey") as string;
    const signingPassphrase = formData.get("signingPassphrase") as string;
    const skipAuditLog = formData.get("skipAuditLog") === "true";

    if (!content) {
      return { success: false, error: "Content is required" };
    }

    if (useStoredKey === "true") {
      const keysDir = await encryptionDirOf(user);
      if (!keysDir) return _sharedKeyDir();
      publicKey = await serverReadFile(keyFile(keysDir, "public"));

      if (!publicKey) {
        return { success: false, error: "No stored public key found" };
      }
    } else if (!publicKey) {
      return { success: false, error: "Public key is required" };
    }

    const publicKeyObj = await openpgp.readKey({ armoredKey: publicKey });
    let signingKeyObj;

    if (signNote) {
      if (!signingPassphrase) {
        return { success: false, error: "Signing passphrase is required" };
      }

      if (useStoredSigningKey) {
        const keysDir = await encryptionDirOf(user);
        if (!keysDir) return _sharedKeyDir();
        signingKey = await serverReadFile(keyFile(keysDir, "private"));

        if (!signingKey) {
          return { success: false, error: "No stored private key found for signing" };
        }
      } else if (!signingKey) {
        return { success: false, error: "Private key is required for signing" };
      }

      try {
        const privateKey = await openpgp.readPrivateKey({ armoredKey: signingKey });
        signingKeyObj = await openpgp.decryptKey({
          privateKey,
          passphrase: signingPassphrase,
        });
      } catch (error) {
        console.error("Error decrypting signing key:", error);
        return { success: false, error: "Invalid signing key or passphrase" };
      }
    }

    const encrypted = await openpgp.encrypt({
      message: await openpgp.createMessage({ text: content }),
      encryptionKeys: publicKeyObj,
      signingKeys: signingKeyObj,
    });

    if (!skipAuditLog) {
      await logAudit({
        level: "INFO",
        action: "note_encrypted",
        category: "encryption",
        success: true,
        metadata: { method: "pgp", signed: signNote },
      });
    }

    return { success: true, data: { encryptedContent: encrypted } };
  } catch (error) {
    await logAudit({
      level: "ERROR",
      action: "note_encrypted",
      category: "encryption",
      success: false,
      errorMessage: "Failed to encrypt note",
    });
    console.error("Error encrypting note:", error);
    return { success: false, error: "Failed to encrypt note content" };
  }
};

export const decryptNoteContent = async (
  formData: FormData
): Promise<Result<{ decryptedContent: string; signature?: { valid: boolean; keyId?: string; error?: string } }>> => {
  try {
    const user = await getCurrentUser();
    if (!user?.username) {
      return { success: false, error: "Not authenticated" };
    }

    const encryptedContent = formData.get("encryptedContent") as string;
    const passphrase = formData.get("passphrase") as string;
    const useStoredKey = formData.get("useStoredKey") as string;
    let privateKey = formData.get("privateKey") as string | undefined;

    if (!encryptedContent) {
      return { success: false, error: "Encrypted content is required" };
    }

    if (!passphrase) {
      return { success: false, error: "Passphrase is required" };
    }

    if (useStoredKey === "true") {
      const keysDir = await encryptionDirOf(user);
      if (!keysDir) return _sharedKeyDir();
      privateKey = await serverReadFile(keyFile(keysDir, "private"));

      if (!privateKey) {
        return { success: false, error: "No stored private key found" };
      }
    } else if (!privateKey) {
      return { success: false, error: "Private key is required" };
    }

    try {
      const privateKeyObj = await openpgp.readPrivateKey({
        armoredKey: privateKey,
      });

      const decryptedKey = await openpgp.decryptKey({
        privateKey: privateKeyObj,
        passphrase,
      });

      const message = await openpgp.readMessage({
        armoredMessage: encryptedContent,
      });

      let verificationKeys;
      try {
        const keysDir = await encryptionDirOf(user);
        const publicKey = keysDir && (await serverReadFile(keyFile(keysDir, "public")));
        if (publicKey) {
          verificationKeys = await openpgp.readKey({ armoredKey: publicKey });
        }
      } catch (error) {
        const { logAudit } = await import("@/app/_server/actions/log");
        await logAudit({
          level: "DEBUG",
          action: "key_load",
          category: "encryption",
          success: false,
          errorMessage: "Failed to load verification keys - continuing without verification",
        });
      }

      const { data: decrypted, signatures } = await openpgp.decrypt({
        message,
        decryptionKeys: decryptedKey,
        verificationKeys,
      });

      let signature;
      if (signatures && signatures.length > 0) {
        try {
          const sig = signatures[0];
          const valid = await sig.verified;
          signature = {
            valid,
            keyId: sig.keyID.toHex(),
          };
        } catch (e) {
          signature = {
            valid: false,
            error: "Signature verification failed",
          };
        }
      }

      return {
        success: true,
        data: {
          decryptedContent: decrypted as string,
          signature,
        },
      };
    } catch (decryptError) {
      await logAudit({
        level: "WARNING",
        action: "note_decrypted",
        category: "encryption",
        success: false,
        errorMessage: "Incorrect decryption password or key",
        metadata: { method: "pgp" },
      });
      return {
        success: false,
        error: "Incorrect decryption password or key",
      };
    }
  } catch (error) {
    console.error("Error decrypting note:", error);
    return { success: false, error: "Incorrect decryption password or key" };
  }
};

const _canHoldKeys = async (username: string, customPath: unknown): Promise<boolean> => {
  if (typeof customPath !== "string" || (await keyPathTrespasses(username, customPath))) return false;

  try {
    await fs.access(customPath);
    return true;
  } catch (error) {
    console.warn("Custom key path can't be opened:", error);
    return false;
  }
};

export const setCustomKeyPath = async (
  customPath: string
): Promise<Result<{ user: SanitisedUser }>> => {
  try {
    const user = await getCurrentUser();
    if (!user?.username) {
      return { success: false, error: "Not authenticated" };
    }

    if (!user.isAdmin) {
      return { success: false, error: (await getTranslations("errors"))("customKeyPathAdminOnly") };
    }

    if (!(await _canHoldKeys(user.username, customPath))) {
      return { success: false, error: (await getTranslations("errors"))("customKeyPathUnusable") };
    }

    let claimed = false;
    const saved = await mutateUsers(async (users) => {
      if (await claimantAmong(users, user.username, customPath)) {
        claimed = true;
        return null;
      }

      const record = users.find((candidate) => candidate.username === user.username);
      if (!record) return null;

      record.encryptionSettings = {
        method: record.encryptionSettings?.method || "pgp",
        hasKeys: record.encryptionSettings?.hasKeys ?? false,
        autoDecrypt: record.encryptionSettings?.autoDecrypt ?? true,
        customKeyPath: customPath,
      };
      return record;
    });

    if (claimed) {
      return { success: false, error: (await getTranslations("errors"))("customKeyPathClaimed") };
    }

    if (!saved) {
      await logAudit({
        level: "ERROR",
        action: "encryption_key_path_changed",
        category: "encryption",
        success: false,
        errorMessage: "Failed to set custom key path",
      });
      return {
        success: false,
        error: "Failed to set custom key path",
      };
    }

    await logAudit({
      level: "INFO",
      action: "encryption_key_path_changed",
      category: "encryption",
      success: true,
      metadata: { customPath, [VEILED_KEYS]: ["customPath"] },
    });

    return { success: true, data: { user: sanitizeUserForClient(saved)! } };
  } catch (error) {
    console.error("Error setting custom key path:", error);
    await logAudit({
      level: "ERROR",
      action: "encryption_key_path_changed",
      category: "encryption",
      success: false,
      errorMessage: "Failed to set custom key path",
    });
    return { success: false, error: "Failed to set custom key path" };
  }
};

export const clearCustomKeyPath = async (): Promise<Result<{ user: SanitisedUser }>> => {
  const t = await getTranslations("errors");
  try {
    const user = await getCurrentUser();
    if (!user?.username) {
      return { success: false, error: t("unauthorized") };
    }

    const defaultKey = await serverReadFile(keyFile(defaultKeyDir(user.username), "public"));
    const saved = await patchUserFields(user.username, (current) => ({
      encryptionSettings: {
        method: current.encryptionSettings?.method || "pgp",
        hasKeys: Boolean(defaultKey),
        autoDecrypt: current.encryptionSettings?.autoDecrypt ?? true,
      },
    }));

    if (!saved) {
      return { success: false, error: t("customKeyPathClearFailed") };
    }

    await logAudit({
      level: "INFO",
      action: "encryption_key_path_changed",
      category: "encryption",
      success: true,
      metadata: { customPath: null },
    });

    return { success: true, data: { user: sanitizeUserForClient(saved)! } };
  } catch (error) {
    console.error("Error clearing custom key path:", error);
    return { success: false, error: t("customKeyPathClearFailed") };
  }
};

export const deleteKeys = async (): Promise<Result<null>> => {
  try {
    const user = await getCurrentUser();
    if (!user?.username) {
      return { success: false, error: "Not authenticated" };
    }

    const deleted = await _changeKeys(user.username, false, async (keysDir) => {
      await serverDeleteFile(keyFile(keysDir, "public"));
      await serverDeleteFile(keyFile(keysDir, "private"));
    });
    if (!deleted) return _sharedKeyDir();

    await logAudit({
      level: "INFO",
      action: "encryption_keys_deleted",
      category: "encryption",
      success: true,
      metadata: { method: "pgp" },
    });

    return { success: true, data: null };
  } catch (error) {
    console.error("Error deleting keys:", error);
    await logAudit({
      level: "ERROR",
      action: "encryption_keys_deleted",
      category: "encryption",
      success: false,
      errorMessage: "Failed to delete keys",
    });
    return { success: false, error: "Failed to delete keys" };
  }
};
