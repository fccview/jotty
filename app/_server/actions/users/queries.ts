"use server";

import { USERS_FILE } from "@/app/_consts/files";
import { readJsonFile } from "../file";
import { PublicUserInfo, Result, SanitisedUser, User } from "@/app/_types";
import { ItemTypes } from "@/app/_types/enums";
import { findUserRecord, getCurrentUserRecord } from "./records";
import { isAdmin } from "./auth";
import {
  sanitizeUserForClient,
  toPublicUser,
} from "@/app/_utils/user-sanitize-utils";

export const getPublicUser = async (
  username: string
): Promise<PublicUserInfo | null> => {
  const user = toPublicUser(await findUserRecord(username));
  if (!user || (await getCurrentUserRecord())) return user;

  return { username: user.username, avatarUrl: user.avatarUrl };
};

export const getCurrentUser = async (): Promise<SanitisedUser | null> => {
  return sanitizeUserForClient(await getCurrentUserRecord());
};

export const hasUsers = async (): Promise<boolean> => {
  try {
    const users = await readJsonFile(USERS_FILE);
    return users.length > 0;
  } catch (error) {
    return false;
  }
};

export const getUsername = async (): Promise<string> => {
  const user = await getCurrentUser();
  return user?.username || "";
};

export const getUsers = async (): Promise<PublicUserInfo[]> => {
  if (!(await getCurrentUserRecord())) return [];

  const users = (await readJsonFile(USERS_FILE)) || [];

  if (!users || !Array.isArray(users)) {
    return [];
  }

  return users.map(({ username, isAdmin, isSuperAdmin, avatarUrl }: User) => ({
    username,
    isAdmin,
    isSuperAdmin,
    avatarUrl,
  }));
};

export const getUsersForAdmin = async (): Promise<SanitisedUser[]> => {
  if (!(await isAdmin())) return [];

  const users = (await readJsonFile(USERS_FILE)) || [];
  if (!Array.isArray(users)) return [];

  return users
    .map((u: User) => sanitizeUserForClient(u))
    .filter((u): u is SanitisedUser => u !== null);
};
