"use server";

import speakeasy from "speakeasy";
import QRCode from "qrcode";
import { getTranslations } from "next-intl/server";
import { getCurrentUser, getUsername } from "../users";
import { findUserRecord, mutateUsers, patchUserFields } from "../users/records";
import { logAudit } from "../log";
import { getSettings } from "../config";
import { createHash, randomBytes } from "crypto";
import { decryptMfaSecret, encryptMfaSecret } from "./secret";
import { Result } from "@/app/_types";

const _generateRecoveryCode = (): string => {
    return randomBytes(16).toString('hex').toUpperCase();
};

const _hashRecoveryCode = (code: string): string => {
    return createHash("sha256").update(code).digest("hex");
};

export const generateMfaSecret = async (): Promise<Result<{ secret: string; qrCode: string }>> => {
    try {
        const username = await getUsername();
        if (!username) {
            return { success: false, error: "Not authenticated" };
        }

        const settings = await getSettings();
        const appName = settings?.appName || "jotty·page";
        const isRwMarkable = settings?.isRwMarkable || false;

        const secret = speakeasy.generateSecret({
            length: 32,
        });

        const encodedIssuer = encodeURIComponent(appName);
        const encodedName = encodeURIComponent(username);
        const otpauthUrl = `otpauth://totp/${encodedIssuer}:${encodedName}?secret=${secret.base32}&issuer=${encodedIssuer}`;

        const qrCodeDataUrl = await QRCode.toDataURL(otpauthUrl, {
            errorCorrectionLevel: "H",
            width: 300,
            margin: 2,
            color: {
                dark: isRwMarkable ? "#2563EB" : "#8B5CF6",
                light: "#F9F9F9",
            },
        });

        await logAudit({
            level: "INFO",
            action: "mfa_secret_generated",
            category: "security",
            success: true,
        });

        return {
            success: true,
            data: {
                secret: secret.base32,
                qrCode: qrCodeDataUrl,
            },
        };
    } catch (error) {
        console.error("Generate MFA secret error:", error);
        await logAudit({
            level: "ERROR",
            action: "mfa_secret_generated",
            category: "security",
            success: false,
            errorMessage: "Failed to generate MFA secret",
        });
        return { success: false, error: "Failed to generate MFA secret" };
    }
};

export const verifyAndEnableMfa = async (token: string, secret: string): Promise<Result<{ recoveryCode: string }>> => {
    try {
        const username = await getUsername();
        if (!username) {
            return { success: false, error: "Not authenticated" };
        }

        const verified = speakeasy.totp.verify({
            secret,
            encoding: "base32",
            token,
            window: 2,
        });

        if (!verified) {
            await logAudit({
                level: "WARNING",
                action: "mfa_enable_failed",
                category: "security",
                success: false,
                errorMessage: "Invalid verification code",
            });
            return { success: false, error: "Invalid verification code" };
        }

        const recoveryCode = _generateRecoveryCode();
        const hashedRecoveryCode = _hashRecoveryCode(recoveryCode);

        const encryptedSecret = await encryptMfaSecret(secret);

        let alreadyOn = false;

        const saved = await mutateUsers((users) => {
            const user = users.find((candidate) => candidate.username === username);
            if (!user) return null;

            if (user.mfaEnabled) {
                alreadyOn = true;
                return null;
            }

            user.mfaEnabled = true;
            user.mfaSecret = encryptedSecret;
            user.mfaRecoveryCode = hashedRecoveryCode;
            user.mfaEnrolledAt = new Date().toISOString();

            return true;
        });

        if (alreadyOn) {
            await logAudit({
                level: "WARNING",
                action: "mfa_enable_failed",
                category: "security",
                success: false,
                errorMessage: "MFA already enabled",
            });
            return { success: false, error: (await getTranslations("errors"))("mfaAlreadyEnabled") };
        }

        if (!saved) {
            return { success: false, error: "Failed to enable MFA" };
        }

        await logAudit({
            level: "INFO",
            action: "mfa_enabled",
            category: "security",
            success: true,
        });

        return {
            success: true,
            data: { recoveryCode },
        };
    } catch (error) {
        console.error("Enable MFA error:", error);
        await logAudit({
            level: "ERROR",
            action: "mfa_enabled",
            category: "security",
            success: false,
            errorMessage: "Failed to enable MFA",
        });
        return { success: false, error: "Failed to enable MFA" };
    }
};

export const verifyMfaCode = async (code: string): Promise<Result<null>> => {
    try {
        const username = await getUsername();
        if (!username) {
            return { success: false, error: "Not authenticated" };
        }

        const user = await findUserRecord(username);

        if (!user || !user.mfaEnabled || !user.mfaSecret) {
            return { success: false, error: "MFA not enabled" };
        }

        const secret = await decryptMfaSecret(user);

        const verified = speakeasy.totp.verify({
            secret,
            encoding: "base32",
            token: code,
            window: 2,
        });

        if (!verified) {
            await logAudit({
                level: "WARNING",
                action: "mfa_verification_failed",
                category: "security",
                success: false,
                errorMessage: "Invalid MFA code",
            });
            return { success: false, error: "Invalid code" };
        }

        await logAudit({
            level: "INFO",
            action: "mfa_verification_success",
            category: "security",
            success: true,
        });

        return { success: true, data: null };
    } catch (error) {
        console.error("Verify MFA code error:", error);
        await logAudit({
            level: "ERROR",
            action: "mfa_verification_failed",
            category: "security",
            success: false,
            errorMessage: "MFA verification error",
        });
        return { success: false, error: "Verification failed" };
    }
};

export const verifyRecoveryCode = async (code: string): Promise<Result<null>> => {
    try {
        const username = await getUsername();
        if (!username) {
            return { success: false, error: "Not authenticated" };
        }

        const user = await findUserRecord(username);

        if (!user || !user.mfaEnabled || !user.mfaRecoveryCode) {
            return { success: false, error: "MFA not enabled" };
        }

        const hashedCode = _hashRecoveryCode(code);

        if (hashedCode !== user.mfaRecoveryCode) {
            await logAudit({
                level: "WARNING",
                action: "mfa_backup_code_failed",
                category: "security",
                success: false,
                errorMessage: "Invalid recovery code",
            });
            return { success: false, error: "Invalid recovery code" };
        }

        await logAudit({
            level: "INFO",
            action: "mfa_backup_code_used",
            category: "security",
            success: true,
        });

        return { success: true, data: null };
    } catch (error) {
        console.error("Verify recovery code error:", error);
        await logAudit({
            level: "ERROR",
            action: "mfa_backup_code_failed",
            category: "security",
            success: false,
            errorMessage: "Recovery code verification error",
        });
        return { success: false, error: "Verification failed" };
    }
};

export const disableMfa = async (code: string): Promise<Result<null>> => {
    try {
        const username = await getUsername();
        if (!username) {
            return { success: false, error: "Not authenticated" };
        }

        const verification = await verifyMfaCode(code);
        if (!verification.success) {
            return verification;
        }

        const saved = await patchUserFields(username, {
            mfaEnabled: false,
            mfaSecret: undefined,
            mfaRecoveryCode: undefined,
            mfaEnrolledAt: undefined,
        });

        if (!saved) {
            return { success: false, error: "Failed to disable MFA" };
        }

        await logAudit({
            level: "INFO",
            action: "mfa_disabled",
            category: "security",
            success: true,
        });

        return { success: true, data: null };
    } catch (error) {
        console.error("Disable MFA error:", error);
        await logAudit({
            level: "ERROR",
            action: "mfa_disabled",
            category: "security",
            success: false,
            errorMessage: "Failed to disable MFA",
        });
        return { success: false, error: "Failed to disable MFA" };
    }
};


export const regenerateRecoveryCode = async (code: string): Promise<Result<{ recoveryCode: string }>> => {
    try {
        const username = await getUsername();
        if (!username) {
            return { success: false, error: "Not authenticated" };
        }

        const verification = await verifyMfaCode(code);
        if (!verification.success) {
            return { success: false, error: verification.error || "Verification failed" };
        }

        const recoveryCode = _generateRecoveryCode();
        const hashedRecoveryCode = _hashRecoveryCode(recoveryCode);

        const saved = await patchUserFields(username, {
            mfaRecoveryCode: hashedRecoveryCode,
        });

        if (!saved) {
            return { success: false, error: "Failed to regenerate recovery code" };
        }

        await logAudit({
            level: "INFO",
            action: "mfa_backup_codes_regenerated",
            category: "security",
            success: true,
        });

        return {
            success: true,
            data: { recoveryCode },
        };
    } catch (error) {
        console.error("Regenerate recovery code error:", error);
        await logAudit({
            level: "ERROR",
            action: "mfa_backup_codes_regenerated",
            category: "security",
            success: false,
            errorMessage: "Failed to regenerate recovery code",
        });
        return { success: false, error: "Failed to regenerate recovery code" };
    }
};

export const adminDisableUserMfa = async (username: string, recoveryCode: string): Promise<Result<null>> => {
    try {
        const currentUser = await getCurrentUser();
        if (!currentUser?.isAdmin) {
            return { success: false, error: "Unauthorized" };
        }

        const targetUser = await findUserRecord(username);
        if (!targetUser) {
            return { success: false, error: "User not found" };
        }

        if (!targetUser.mfaEnabled || !targetUser.mfaRecoveryCode) {
            return { success: false, error: "MFA not enabled for this user" };
        }

        const hashedCode = _hashRecoveryCode(recoveryCode);

        if (hashedCode !== targetUser.mfaRecoveryCode) {
            await logAudit({
                level: "WARNING",
                action: "mfa_disabled",
                category: "security",
                success: false,
                errorMessage: "Invalid recovery code provided by admin",
                metadata: { targetUser: username },
            });
            return { success: false, error: "Invalid recovery code" };
        }

        const disabled = await mutateUsers((users) => {
            const userIndex = users.findIndex((u) => u.username === username);

            if (userIndex === -1) return null;

            users[userIndex].mfaEnabled = false;
            users[userIndex].mfaSecret = undefined;
            users[userIndex].mfaRecoveryCode = undefined;
            users[userIndex].mfaEnrolledAt = undefined;

            return true;
        });

        if (!disabled) {
            return { success: false, error: "User not found" };
        }

        await logAudit({
            level: "INFO",
            action: "mfa_disabled",
            category: "security",
            success: true,
            metadata: { targetUser: username, disabledBy: currentUser.username },
        });

        return { success: true, data: null };
    } catch (error) {
        console.error("Admin disable MFA error:", error);
        await logAudit({
            level: "ERROR",
            action: "mfa_disabled",
            category: "security",
            success: false,
            errorMessage: "Failed to disable MFA",
        });
        return { success: false, error: "Failed to disable MFA" };
    }
};

export const getMfaStatus = async (): Promise<Result<{ enabled: boolean; enrolledAt?: string }>> => {
    try {
        const username = await getUsername();
        if (!username) {
            return { success: false, error: "Not authenticated" };
        }

        const user = await findUserRecord(username);

        if (!user) {
            return { success: false, error: "User not found" };
        }

        return {
            success: true,
            data: {
                enabled: user.mfaEnabled || false,
                enrolledAt: user.mfaEnrolledAt,
            },
        };
    } catch (error) {
        console.error("Get MFA status error:", error);
        return { success: false, error: "Failed to get MFA status" };
    }
};
