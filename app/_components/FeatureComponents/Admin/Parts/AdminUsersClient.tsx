"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { AdminUsers } from "@/app/_components/FeatureComponents/Admin/Parts/AdminUsers";
import { UserManagementModal } from "@/app/_components/GlobalComponents/Modals/UserModals/UserManagementModal";
import { SanitisedUser, AdminCounts, HeldName } from "@/app/_types";
import {
  deleteUser,
  getHeldNames,
  getUsersForAdmin,
  retryHeldName,
} from "@/app/_server/actions/users";
import { NamesOnHold } from "@/app/_components/FeatureComponents/Admin/Parts/NamesOnHold";
import { useToast } from "@/app/_providers/ToastProvider";
import { ConfirmModal } from "@/app/_components/GlobalComponents/Modals/ConfirmationModals/ConfirmModal";

interface AdminUsersClientProps {
  initialUsers: SanitisedUser[];
  counts: Record<string, AdminCounts>;
  username: string;
  initialHolds: HeldName[];
}

export function AdminUsersClient({
  initialUsers,
  counts,
  username,
  initialHolds,
}: AdminUsersClientProps) {
  const t = useTranslations();
  const { showToast } = useToast();
  const [users, setUsers] = useState<SanitisedUser[]>(initialUsers);
  const [holds, setHolds] = useState<HeldName[]>(initialHolds);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [showUserModal, setShowUserModal] = useState(false);
  const [userModalMode, setUserModalMode] = useState<"add" | "edit">("add");
  const [selectedUser, setSelectedUser] = useState<SanitisedUser | undefined>(undefined);
  const [deletingUser, setDeletingUser] = useState<string | null>(null);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [userToDelete, setUserToDelete] = useState<SanitisedUser | null>(null);

  const loadData = async () => {
    try {
      setUsers(await getUsersForAdmin());
      setHolds(await getHeldNames());
    } catch (error) {
      console.error("Error loading data:", error);
    }
  };

  const handleRetry = async (name: string) => {
    setRetrying(name);
    try {
      const result = await retryHeldName(name);
      if (!result.success) {
        showToast({ type: "error", title: t("common.error"), message: result.error });
      } else if (result.data?.released) {
        showToast({ type: "success", title: t("admin.nameReleased", { username: name }) });
      } else {
        showToast({ type: "info", title: t("admin.nameStillOnHold", { username: name }) });
      }
      await loadData();
    } catch (error) {
      console.error("Error retrying held name:", error);
      showToast({ type: "error", title: t("common.error") });
    } finally {
      setRetrying(null);
    }
  };

  const handleAddUser = () => {
    setUserModalMode("add");
    setSelectedUser(undefined);
    setShowUserModal(true);
  };

  const handleEditUser = (user: SanitisedUser) => {
    setUserModalMode("edit");
    setSelectedUser(user);
    setShowUserModal(true);
  };

  const handleDeleteUser = (user: SanitisedUser) => {
    setUserToDelete(user);
    setShowDeleteModal(true);
  };

  const confirmDeleteUser = async () => {
    if (!userToDelete) return;

    setShowDeleteModal(false);
    setDeletingUser(userToDelete.username);
    try {
      const formData = new FormData();
      formData.append("username", userToDelete.username);

      const result = await deleteUser(formData);

      if (result.success) {
        if (result.warning) {
          showToast({ type: "info", title: t("common.warning"), message: result.warning });
        }
        await loadData();
      } else {
        showToast({
          type: "error",
          title: t('common.error'),
          message: result.error || t('errors.failedToDeleteUser'),
        });
      }
    } catch (error) {
      console.error("Error deleting user:", error);
      showToast({
        type: "error",
        title: t('common.error'),
        message: t('errors.failedToDeleteUser'),
      });
    } finally {
      setDeletingUser(null);
      setUserToDelete(null);
    }
  };

  return (
    <>
      <AdminUsers
        users={users}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onAddUser={handleAddUser}
        onEditUser={handleEditUser}
        onDeleteUser={handleDeleteUser}
        counts={counts}
        username={username}
        deletingUser={deletingUser}
      />
      <NamesOnHold holds={holds} onRetry={handleRetry} retrying={retrying} />
      <UserManagementModal
        isOpen={showUserModal}
        onClose={() => setShowUserModal(false)}
        mode={userModalMode}
        user={selectedUser}
        onSuccess={loadData}
      />

      <ConfirmModal
        isOpen={showDeleteModal}
        onClose={() => {
          setShowDeleteModal(false);
          setUserToDelete(null);
        }}
        onConfirm={confirmDeleteUser}
        title={t("common.delete")}
        message={t('admin.deleteUserConfirmation', { username: userToDelete?.username || "" })}
        confirmText={t("common.delete")}
        variant="destructive"
      />
    </>
  );
}
