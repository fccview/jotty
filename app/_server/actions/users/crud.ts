"use server";

import {
  CHECKLISTS_DIR,
  NOTES_DIR,
  USERS_FILE,
} from "@/app/_consts/files";
import { readJsonFile } from "../file";
import { HeldName, Result, SanitisedUser, User } from "@/app/_types";
import { sanitizeUserForClient } from "@/app/_utils/user-sanitize-utils";
import { randomUUID } from "crypto";
import { getTranslations } from "next-intl/server";
import { hashPassword, verifyPassword } from "../auth/password";
import { ItemTypes } from "@/app/_types/enums";
import { DEFAULT_WEEK_START } from "@/app/_consts/calendar";
import { getFormData } from "@/app/_utils/global-utils";
import { logUserEvent } from "@/app/_server/actions/log";
import {
  _deleteUserCore,
  _updateUserCore,
  accountRefusal,
  newNameRefusal,
} from "./core";
import type { UserUpdatePayload } from "./core";
import { hasLeftovers } from "./homes";
import { findHold, heldNames, retryHold } from "./name-holds";
import { getCurrentUser } from "./queries";
import { findUserRecord, mutateUsers } from "./records";
import { ownsAvatar } from "@/app/_consts/attachments";
import { removeAvatar } from "@/app/_server/actions/attachments/avatars";

export type { UserUpdatePayload };

export const createUser = async (
  formData: FormData
): Promise<Result<Omit<User, "passwordHash">>> => {
  const username = formData.get("username") as string;

  try {
    const adminUser = await getCurrentUser();
    if (!adminUser?.isAdmin) {
      return { success: false, error: "Unauthorized: Admin access required" };
    }

    const password = formData.get("password") as string;
    const confirmPassword = formData.get("confirmPassword") as string;
    const isAdmin = formData.get("isAdmin") === "true";

    if (!username || !password || !confirmPassword) {
      return {
        success: false,
        error: "Username, password, and confirm password are required",
      };
    }

    if (username.length < 2) {
      return {
        success: false,
        error: "Username must be at least 2 characters long",
      };
    }

    if (password.length < 6) {
      return {
        success: false,
        error: "Password must be at least 6 characters long",
      };
    }

    if (password !== confirmPassword) {
      return {
        success: false,
        error: "Passwords do not match",
      };
    }

    const hashedPassword = await hashPassword(password);

    const newUser: User = {
      uuid: randomUUID(),
      username,
      passwordHash: hashedPassword,
      isAdmin,
      createdAt: new Date().toISOString(),
      lastLogin: new Date().toISOString(),
      preferredDateFormat: "system",
      preferredTimeFormat: "system",
      firstDayOfWeek: DEFAULT_WEEK_START,
      handedness: "right-handed",
      hideMobileStatusDropdown: "disable",
    };

    await retryHold(username);

    let refusal: string | null = null;
    const created = await mutateUsers(async (users) => {
      const blocked = await newNameRefusal(users, username);
      if (blocked) {
        refusal = await accountRefusal(blocked);
        return null;
      }
      users.push(newUser);
      return true;
    });

    if (!created) {
      return {
        success: false,
        error: refusal ?? "Failed to create user",
      };
    }

    const { passwordHash: _, ...userWithoutPassword } = newUser;

    await logUserEvent("user_created", username, true, { isAdmin });

    return {
      success: true,
      data: userWithoutPassword,
    };
  } catch (error) {
    console.error("Error creating user:", error);
    await logUserEvent("user_created", username || "unknown", false);
    return {
      success: false,
      error: "Failed to create user",
    };
  }
};

export const deleteUser = async (formData: FormData): Promise<Result<null>> => {
  try {
    const adminUser = await getCurrentUser();
    if (!adminUser?.isAdmin) {
      return { success: false, error: "Unauthorized: Admin access required" };
    }

    const usernameToDelete = formData.get("username") as string;
    if (!usernameToDelete) {
      return { success: false, error: "Username is required" };
    }

    const result = await _deleteUserCore(usernameToDelete);

    if (result.success) {
      await logUserEvent("user_deleted", usernameToDelete, true);
    } else {
      await logUserEvent("user_deleted", usernameToDelete, false, { error: result.error });
    }

    return result;
  } catch (error) {
    console.error("Error in deleteUser:", error);
    return { success: false, error: "Failed to delete user" };
  }
};

export const deleteAccount = async (
  formData: FormData
): Promise<Result<null>> => {
  try {
    const currentUser = await getCurrentUser();
    if (!currentUser) {
      return { success: false, error: "Not authenticated" };
    }

    const confirmPassword = formData.get("confirmPassword") as string;
    if (!confirmPassword) {
      return { success: false, error: "Password confirmation is required" };
    }

    const userRecord = await findUserRecord(currentUser.username);

    if (!userRecord) {
      return { success: false, error: "User not found" };
    }

    if (!(await verifyPassword(confirmPassword, userRecord.passwordHash))) {
      return { success: false, error: "Incorrect password" };
    }

    const { warning, ...result } = await _deleteUserCore(currentUser.username);
    if (!warning || !(await hasLeftovers(currentUser.username))) return result;

    const t = await getTranslations("settings");
    return { ...result, warning: t("accountDeletedFilesLeft") };
  } catch (error) {
    console.error("Error in deleteAccount:", error);
    return { success: false, error: "Failed to delete account" };
  }
};

export const updateProfile = async (
  formData: FormData
): Promise<Result<null>> => {
  try {
    const currentUser = await getCurrentUser();
    if (!currentUser) {
      return { success: false, error: "Not authenticated" };
    }

    const { newUsername, currentPassword, newPassword, avatarUrl } =
      getFormData(formData, [
        "newUsername",
        "currentPassword",
        "newPassword",
        "avatarUrl",
      ]);
    const updates: UserUpdatePayload = {};

    if (!newUsername || newUsername.length < 2) {
      return {
        success: false,
        error: "Username must be at least 2 characters long",
      };
    }
    if (newUsername !== currentUser.username) {
      updates.username = newUsername;
    }

    if (avatarUrl !== undefined) {
      updates.avatarUrl = avatarUrl === "" ? undefined : avatarUrl;
    }

    if (newPassword) {
      if (newPassword.length < 6) {
        return {
          success: false,
          error: "New password must be at least 6 characters long",
        };
      }

      const userRecord = await findUserRecord(currentUser.username);

      if (userRecord?.passwordHash) {
        if (!currentPassword) {
          return {
            success: false,
            error: "Current password is required to change password",
          };
        }

        if (!(await verifyPassword(currentPassword, userRecord.passwordHash))) {
          return { success: false, error: "Current password is incorrect" };
        }
      }

      updates.passwordHash = await hashPassword(newPassword);
    }

    if (Object.keys(updates).length === 0) {
      return { success: true, data: null };
    }

    const result = await _updateUserCore(currentUser.username, updates, currentUser.isAdmin);
    if (!result.success) {
      await logUserEvent("profile_updated", currentUser.username, false, { error: result.error });
      return { success: false, error: result.error };
    }

    await logUserEvent("profile_updated", currentUser.username, true, { changes: Object.keys(updates) });

    const userUuid = result.data?.uuid;
    if ("avatarUrl" in updates && userUuid && !ownsAvatar(updates.avatarUrl, userUuid)) {
      await removeAvatar(userUuid);
    }

    if (result.stillSignedIn) {
      return { success: true, data: null, warning: (await getTranslations("profile"))("othersStillSignedIn") };
    }

    return { success: true, data: null };
  } catch (error) {
    console.error("Error updating profile:", error);
    return { success: false, error: "Failed to update profile" };
  }
};

export const updateUser = async (
  formData: FormData
): Promise<Result<Omit<User, "passwordHash">>> => {
  try {
    const adminUser = await getCurrentUser();
    if (!adminUser?.isAdmin) {
      return { success: false, error: "Unauthorized: Admin access required" };
    }

    const { username: targetUsername, newUsername, password, isAdmin: adminStr } = getFormData(
      formData,
      ["username", "newUsername", "password", "isAdmin"]
    );
    const isAdmin = adminStr === "true";
    const updates: UserUpdatePayload = {};

    if (!targetUsername || !newUsername || newUsername.length < 2) {
      return {
        success: false,
        error: "Valid current and new username are required",
      };
    }

    const allUsers = await readJsonFile(USERS_FILE);
    const targetUser = allUsers.find((u: User) => u.username === targetUsername);

    if (!targetUser) {
      return { success: false, error: "User not found" };
    }

    if (targetUser.isSuperAdmin && !adminUser?.isSuperAdmin) {
      await logUserEvent("user_updated", targetUsername, false, {
        error: "Unauthorized: Cannot modify super admin",
        attemptedBy: adminUser?.username
      });
      return {
        success: false,
        error: "Unauthorized: Cannot modify the system owner account"
      };
    }

    if (targetUser.isSuperAdmin && adminUser?.username !== targetUsername) {
      await logUserEvent("user_updated", targetUsername, false, {
        error: "Unauthorized: Only super admin can modify their own account",
        attemptedBy: adminUser?.username
      });
      return {
        success: false,
        error: "Only the system owner can modify their own account"
      };
    }

    if (newUsername !== targetUsername) {
      updates.username = newUsername;
    }

    if (targetUser.isSuperAdmin && !isAdmin) {
      return {
        success: false,
        error: "Cannot remove admin privileges from the system owner"
      };
    }

    updates.isAdmin = isAdmin;

    if (password) {
      if (password.length < 6) {
        return {
          success: false,
          error: "Password must be at least 6 characters long",
        };
      }
      updates.passwordHash = await hashPassword(password);
    }

    const { stillSignedIn, ...result } = await _updateUserCore(targetUsername, updates, true);

    if (result.success) {
      await logUserEvent("user_updated", targetUsername, true, { changes: Object.keys(updates) });
    } else {
      await logUserEvent("user_updated", targetUsername, false, { error: result.error });
    }

    if (stillSignedIn) {
      const t = await getTranslations("admin");
      return { ...result, warning: t("userStillSignedIn", { username: newUsername }) };
    }

    return result;
  } catch (error) {
    console.error("Error updating user:", error);
    return { success: false, error: "Failed to update user" };
  }
};

export const getHeldNames = async (): Promise<HeldName[]> =>
  (await getCurrentUser())?.isAdmin ? heldNames() : [];

export const retryHeldName = async (
  username: string,
): Promise<Result<{ released: boolean }>> => {
  const admin = await getCurrentUser();
  if (!admin?.isAdmin) {
    return { success: false, error: "Unauthorized: Admin access required" };
  }

  if (!(await findHold(username))) return { success: true, data: { released: true } };

  return { success: true, data: { released: await retryHold(username) } };
};
