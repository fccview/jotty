import { useState, useEffect } from "react";
import { SanitisedUser as UserType } from "@/app/_types";
import { useTranslations } from "next-intl";
import {
  createUser,
  deleteUser,
  updateUser,
} from "@/app/_server/actions/users";
import { adminDisableUserMfa } from "@/app/_server/actions/mfa";
import { useToast } from "@/app/_providers/ToastProvider";
import { ConfirmModal } from "@/app/_components/GlobalComponents/Modals/ConfirmationModals/ConfirmModal";

interface UserManagementModalProps {
  isOpen: boolean;
  onClose: () => void;
  mode: "add" | "edit";
  user?: UserType;
  onSuccess: () => void;
}

export const useUserManagementModal = ({
  isOpen,
  mode,
  user,
  onSuccess,
  onClose,
}: UserManagementModalProps) => {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isAdmin, setIsAdmin] = useState(false);
  const [changePassword, setChangePassword] = useState(false);
  const [disableMfa, setDisableMfa] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const { showToast} = useToast();
  const t = useTranslations();

  useEffect(() => {
    if (isOpen) {
      if (mode === "edit" && user) {
        setUsername(user.username);
        setIsAdmin(user.isAdmin);
      } else {
        setUsername("");
        setIsAdmin(false);
      }
      setPassword("");
      setConfirmPassword("");
      setChangePassword(false);
      setDisableMfa(false);
      setRecoveryCode("");
      setError(null);
      setWarning(null);
    }
  }, [isOpen, mode, user]);

  const validate = () => {
    if (!username.trim()) return t("errors.usernameRequired");
    const isPasswordRequired = mode === "add" || changePassword;
    if (isPasswordRequired && !password) return t("errors.passwordRequired");
    if (isPasswordRequired && password.length < 6)
      return t("errors.passwordMinLength");
    if (isPasswordRequired && password !== confirmPassword)
      return t("errors.passwordsDoNotMatch");
    return null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationError = validate();
    if (validationError) {
      setError(validationError);
      return;
    }

    if (disableMfa && !recoveryCode.trim()) {
      setError(t("mfa.recoveryCodeRequired"));
      return;
    }

    setIsLoading(true);
    setError(null);
    setWarning(null);
    try {
      if (mode === "edit" && disableMfa && user) {
        const mfaResult = await adminDisableUserMfa(user.username, recoveryCode);
        if (!mfaResult.success) {
          throw new Error(mfaResult.error || t("mfa.failedToDisableMfa"));
        }
        setDisableMfa(false);
        setRecoveryCode("");
      }

      let result;
      if (mode === "add") {
        const formData = new FormData();
        formData.append("username", username);
        formData.append("password", password);
        formData.append("confirmPassword", confirmPassword);
        formData.append("isAdmin", String(isAdmin));
        result = await createUser(formData);
      } else {
        const formData = new FormData();
        formData.append("username", user!.username);
        formData.append("newUsername", username);
        if (changePassword && password) {
          formData.append("password", password);
          formData.append("confirmPassword", confirmPassword);
        }
        formData.append("isAdmin", String(isAdmin));
        result = await updateUser(formData);
      }

      if (result.success) {
        showToast({
          type: "success",
          title: t("errors.userSavedSuccessfully", {
            mode: mode === "add" ? "created" : "updated"
          }),
        });
        onSuccess();
        if (result.warning) setWarning(result.warning);
        else onClose();
      } else {
        throw new Error(result.error || t("errors.failedToSaveUser", { mode }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("errors.anErrorOccurred"));
    } finally {
      setIsLoading(false);
    }
  };

  const handleDelete = () => {
    if (!user) return;
    setShowDeleteModal(true);
  };

  const confirmDelete = async () => {
    if (!user) return;

    setShowDeleteModal(false);
    setIsLoading(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append("username", user.username);
      const result = await deleteUser(formData);

      if (result.success) {
        showToast(
          result.warning
            ? { type: "info", title: t("common.warning"), message: result.warning }
            : { type: "success", title: t("errors.userDeletedSuccessfully") },
        );
        onSuccess();
        onClose();
      } else {
        throw new Error(result.error || t("errors.failedToDeleteUser"));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("errors.anErrorOccurred"));
    } finally {
      setIsLoading(false);
    }
  };

  return {
    state: {
      username,
      password,
      confirmPassword,
      isAdmin,
      changePassword,
      disableMfa,
      recoveryCode,
      isLoading,
      error,
      warning,
    },
    setters: {
      setUsername,
      setPassword,
      setConfirmPassword,
      setIsAdmin,
      setChangePassword,
      setDisableMfa,
      setRecoveryCode,
    },
    handlers: { handleSubmit, handleDelete },
    deleteModal: (
      <ConfirmModal
        isOpen={showDeleteModal}
        onClose={() => setShowDeleteModal(false)}
        onConfirm={confirmDelete}
        title={t("common.delete")}
        message={t("errors.deleteUserConfirmation", { username: user?.username || "" })}
        confirmText={t("common.delete")}
        variant="destructive"
      />
    ),
  };
};
