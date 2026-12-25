"use server";

import { ItemType } from "@/app/_types/core";
import { ItemTypes, Modes, PermissionTypes } from "@/app/_types/enums";
import { FolderShares, ItemShares } from "@/app/_types/sharing";
import { getUsername } from "@/app/_server/actions/users";
import {
  canReach,
  folderShares as _folderShares,
  itemShares as _itemShares,
  usersWithAccess as _usersWithAccess,
} from "./queries";

const _reader = async (uuid: string, itemType: ItemType): Promise<string | null> => {
  const username = await getUsername();
  if (!username) return null;

  return (await canReach(uuid, itemType, username, PermissionTypes.READ)) ? username : null;
};

export const usersWithAccess = async (
  uuid: string,
  itemType: ItemType = ItemTypes.CHECKLIST,
): Promise<string[]> => {
  const reader = await _reader(uuid, itemType);

  return reader ? _usersWithAccess(uuid, itemType, reader) : [];
};

export const itemShares = async (
  uuid: string,
  itemType: ItemType,
): Promise<ItemShares> => {
  const reader = await _reader(uuid, itemType);
  if (!reader) {
    return { users: {}, isPublic: false, inherited: false };
  }

  return _itemShares(uuid, itemType, reader);
};

export const folderShares = async (
  mode: Modes,
  categoryPath: string,
): Promise<FolderShares> => _folderShares(mode, categoryPath);
