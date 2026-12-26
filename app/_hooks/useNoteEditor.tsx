import { useState, useEffect, useRef, useCallback } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useQuickValue } from "@/app/_hooks/settings/useQuickSetting";
import { QuickSettingId } from "@/app/_consts/quick-settings";
import { useEditorActivityStore } from "@/app/_utils/editor-activity-store";
import { useNavigationGuard } from "@/app/_providers/NavigationGuardProvider";
import { deleteNote, updateNote } from "@/app/_server/actions/note";
import { encryptNoteContent } from "@/app/_server/actions/pgp";
import { encryptXChaCha } from "@/app/_server/actions/xchacha";
import { logClientAudit } from "@/app/_server/actions/log/client";
import { itemHref, publicHref } from "@/app/_utils/global-utils";
import { Note } from "@/app/_types";
import { useAppMode } from "@/app/_providers/AppModeProvider";
import { usePermissions } from "@/app/_providers/PermissionsProvider";
import { useToast } from "@/app/_providers/ToastProvider";
import { useMinimalMode } from "@/app/_hooks/useMinimalMode";
import { ItemTypes } from "@/app/_types/enums";
import { UNCATEGORIZED } from "@/app/_consts/notes";
import { appendMove } from "@/app/_utils/category-path-utils";
import { extractYamlMetadata } from "@/app/_utils/yaml-metadata-utils";
import { isEncrypted } from "@/app/_utils/encryption-utils";
import { withAdoptedAttachments } from "@/app/_utils/adopt-legacy";
import { discardDraft, hasDraft, markSaved, onRejoin } from "@/app/_hooks/useLiveSession";
import { SaveState } from "@/app/_utils/autosave-utils";
import { useAutosave } from "@/app/_hooks/useAutosave";
import { ConfirmModal } from "@/app/_components/GlobalComponents/Modals/ConfirmationModals/ConfirmModal";

interface UseNoteEditorProps {
  note: Note;
  onUpdate: (updatedNote: Note) => void;
  onDelete: (deletedId: string) => void;
}

type SentNote = { title: string; category: string; content: string; typed: number; arrived?: string };
type Ahead = { title: boolean; category: boolean; content: boolean };

const isAhead = ({ title, category, content }: Ahead) => title || category || content;

const bodyOf = (content: string) => extractYamlMetadata(content).contentWithoutMetadata;

export const useNoteEditor = ({
  note,
  onUpdate,
  onDelete,
}: UseNoteEditorProps) => {
  const t = useTranslations();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { user } = useAppMode();
  const { permissions } = usePermissions();
  const { showToast } = useToast();
  const isMinimalMode = useMinimalMode();
  const defaultEditorIsMarkdown = user?.notesDefaultEditor === "markdown";
  const [title, setTitle] = useState(note.title);
  const [category, setCategory] = useState(note.category || UNCATEGORIZED);
  const [editorContent, setEditorContent] = useState(
    () => bodyOf(note.content || ""),
  );
  const [isMarkdownMode, setIsMarkdownMode] = useState(
    isMinimalMode || defaultEditorIsMarkdown
  );
  const [isPrinting, setIsPrinting] = useState(false);
  const notesDefaultMode = user?.notesDefaultMode || "view";

  const [isEditing, setIsEditing] = useState(
    () => !note.encrypted && searchParams?.get("editor") === "true"
  );
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [showUnsavedChangesModal, setShowUnsavedChangesModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [isEditingEncrypted, setIsEditingEncrypted] = useState(false);
  const [contentIsDirty, setContentIsDirty] = useState(false);
  const decryptedPassphraseRef = useRef<string | null>(null);
  const decryptedMethodRef = useRef<string | null>(null);

  const cachePassphrase = useCallback((passphrase: string, method: string) => {
    decryptedPassphraseRef.current = passphrase;
    decryptedMethodRef.current = method;
  }, []);

  const clearPassphraseCache = useCallback(() => {
    decryptedPassphraseRef.current = null;
    decryptedMethodRef.current = null;
  }, []);

  const getCachedPassphrase = useCallback(() => decryptedPassphraseRef.current, []);
  const getCachedMethod = useCallback(() => decryptedMethodRef.current, []);

  useEffect(() => {
    clearPassphraseCache();
  }, [note?.uuid, clearPassphraseCache]);

  useEffect(() => {
    const _onVisibility = () => {
      if (document.visibilityState === "hidden") clearPassphraseCache();
    };
    document.addEventListener("visibilitychange", _onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", _onVisibility);
      clearPassphraseCache();
    };
  }, [clearPassphraseCache]);

  const autosaveNotes = useQuickValue(QuickSettingId.AUTOSAVE);
  const {
    registerNavigationGuard,
    unregisterNavigationGuard,
    executePendingNavigation,
    clearPendingNavigation,
    setHasUnsavedChanges: setProviderUnsaved,
  } = useNavigationGuard();
  const executePendingRef = useRef(executePendingNavigation);
  executePendingRef.current = executePendingNavigation;
  const [isSaving, setIsSaving] = useState(false);
  const [editorKey, setEditorKey] = useState(0);

  const derivedMarkdownContent = editorContent;
  const latestRef = useRef({ title, category, content: editorContent });
  latestRef.current = { title, category, content: editorContent };
  const typedRef = useRef(0);
  const flightRef = useRef(new Set<SentNote>());
  const answerRef = useRef<{ note: Note; ahead: Ahead } | null>(null);

  const aheadOf = (sent: SentNote): Ahead => ({
    title: latestRef.current.title !== sent.title,
    category: latestRef.current.category !== sent.category,
    content:
      typedRef.current !== sent.typed &&
      bodyOf(latestRef.current.content) !== sent.content,
  });
  const isEditMode = notesDefaultMode === "edit" || isEditing;
  const canAutosave =
    Boolean(autosaveNotes) &&
    isEditMode &&
    Boolean(permissions?.canEdit) &&
    !note.encrypted &&
    !isEditingEncrypted;

  const autosaveContent = useCallback(
    async (content: string) => {
      const formData = new FormData();
      formData.append("title", note.title);
      formData.append("content", content);
      formData.append("user", note.owner || user?.username || "");
      formData.append("uuid", note.uuid || "");

      const result = await updateNote(formData, true);
      if (!result.success) {
        console.error("[note] autosave failed:", result.error);
        return false;
      }
      if (note.uuid) markSaved(note.uuid, content, result.data?.content);
      return true;
    },
    [note.title, note.owner, note.uuid, user?.username],
  );

  const autosave = useAutosave({ enabled: canAutosave, save: autosaveContent });

  const [rejoins, setRejoins] = useState(0);
  const retriedRef = useRef(0);

  useEffect(() => {
    if (note.uuid) return onRejoin(note.uuid, () => setRejoins((count) => count + 1));
  }, [note.uuid]);

  useEffect(() => {
    if (autosave.state !== SaveState.FAILED || retriedRef.current === rejoins) return;
    retriedRef.current = rejoins;
    if (note.uuid && !hasDraft(note.uuid)) autosave.reset();
    else autosave.push(bodyOf(latestRef.current.content));
  }, [rejoins, autosave.state, autosave.push, autosave.reset, note.uuid]);

  const shownNote = useRef(note);

  useEffect(() => {
    const previous = shownNote.current;
    shownNote.current = note;
    const contentWithoutMetadata = bodyOf(note.content || "");

    const sameNote = previous !== note && previous.uuid === note.uuid;
    if (sameNote) {
      const before = previous.category || UNCATEGORIZED;
      const after = note.category || UNCATEGORIZED;
      const flights = Array.from(flightRef.current);
      const incoming = contentWithoutMetadata.trim();
      const own = flights.find((flight) => flight.content.trim() === incoming);
      const sent = own || flights.at(-1);
      const echoed = own || bodyOf(answerRef.current?.note.content || "").trim() === incoming;
      const answered = answerRef.current?.note === note ? answerRef.current.ahead : null;
      const ahead = answered || (sent && aheadOf(sent));
      if (!ahead?.title) setTitle((typed) => (typed === previous.title ? note.title : typed));
      if (!ahead?.category) setCategory((picked) => (picked === before ? after : picked));
      if (ahead && isAhead(ahead)) {
        if (!answered && !echoed && sent) sent.arrived = contentWithoutMetadata;
        return;
      }
      if (bodyOf(previous.content || "") === contentWithoutMetadata) return;
    } else {
      setTitle(note.title);
      setCategory(note.category || UNCATEGORIZED);
    }

    setContentIsDirty(false);
    setEditorContent(contentWithoutMetadata);
    setIsMarkdownMode(Boolean(note.encrypted) || isMinimalMode || defaultEditorIsMarkdown);

    if (searchParams?.get("editor") !== "true") {
      setIsEditing(false);
      setHasUnsavedChanges(false);
    }
  }, [note, isMinimalMode, defaultEditorIsMarkdown]);

  const isEditorVisible =
    (notesDefaultMode === "edit" ||
      searchParams?.get("editor") === "true" ||
      isEditing) &&
    Boolean(permissions?.canEdit) &&
    (!note.encrypted || isEditingEncrypted) &&
    !isEncrypted(editorContent || "");

  const editorActivity = useEditorActivityStore();

  useEffect(() => {
    if (isEditorVisible) {
      editorActivity.register("note-editor");
    } else {
      editorActivity.unregister("note-editor");
    }
    return () => {
      editorActivity.unregister("note-editor");
    };
  }, [isEditorVisible]);

  const titleChanged = title !== note.title;
  const categoryChanged = category !== (note.category || UNCATEGORIZED);
  const contentUnsaved = canAutosave ? autosave.hasUnsaved : contentIsDirty;

  useEffect(() => {
    if (!isEditMode) {
      setHasUnsavedChanges(false);
      setProviderUnsaved(false);
      return;
    }
    const dirty = contentUnsaved || titleChanged || categoryChanged;
    setHasUnsavedChanges(dirty);
    setProviderUnsaved(dirty);
  }, [contentUnsaved, titleChanged, categoryChanged, isEditMode]);

  const finishEditing = useCallback(
    (saved: Note) => {
      onUpdate(saved);
      setIsEditing(false);
      setIsEditingEncrypted(false);
      setContentIsDirty(false);
      setProviderUnsaved(false);
      router.push(itemHref(ItemTypes.NOTE, note.uuid!), { scroll: false });
    },
    [onUpdate, router, note.uuid],
  );

  const handleSave = useCallback(
    async (passphrase?: string) => {
      const effectivePassphrase =
        passphrase ?? decryptedPassphraseRef.current ?? undefined;
      if (isEditingEncrypted && !effectivePassphrase) {
        console.error("Cannot save encrypted note without passphrase");
        return false;
      }
      passphrase = effectivePassphrase;

      setIsSaving(true);
      if (canAutosave) await autosave.flush();

      const { title, category, content } = latestRef.current;
      const cleanContent = bodyOf(content);
      const sent: SentNote = { title, category, content: cleanContent, typed: typedRef.current };

      let contentToSave = cleanContent;

      if (isEditingEncrypted && !(passphrase && note.encryptionMethod)) {
        console.error("Refusing to save a decrypted note without its encryption method:", note.uuid);
        setIsSaving(false);
        showToast({ type: "error", title: t("common.error"), message: t("encryption.saveNeedsMethod") });
        return false;
      }

      if (isEditingEncrypted && passphrase && note.encryptionMethod) {
        try {
          const encryptFormData = new FormData();
          encryptFormData.append(
            "content",
            await withAdoptedAttachments(note.uuid!, cleanContent),
          );
          encryptFormData.append("skipAuditLog", "true");

          if (note.encryptionMethod === "pgp") {
            encryptFormData.append("useStoredKey", "true");

            try {
              const signingData = JSON.parse(passphrase);
              if (signingData.signNote) {
                encryptFormData.append("signNote", "true");
                encryptFormData.append("useStoredSigningKey", signingData.useStoredSigningKey.toString());
                encryptFormData.append("signingPassphrase", signingData.signingPassphrase);
              }
            } catch {
              await logClientAudit({
                level: "DEBUG",
                action: "note_saved_encrypted",
                category: "note",
                success: true,
                metadata: { message: t("encryption.pgpSaveWithoutSigning") }
              });
            }

            const encryptResult = await encryptNoteContent(encryptFormData);
            if (encryptResult.success && encryptResult.data) {
              contentToSave = encryptResult.data.encryptedContent;
            } else {
              throw new Error(encryptResult.error || "Encryption failed");
            }
          } else if (note.encryptionMethod === "xchacha") {
            encryptFormData.append("passphrase", passphrase);
            const encryptResult = await encryptXChaCha(encryptFormData);
            if (encryptResult.success && encryptResult.data) {
              contentToSave = encryptResult.data.encryptedContent;
            } else {
              throw new Error(encryptResult.error || "Encryption failed");
            }
          }

          await logClientAudit({
            level: "INFO",
            action: "note_saved_encrypted",
            category: "note",
            resourceType: "note",
            resourceId: note.uuid!,
            resourceTitle: title,
            success: true,
            metadata: { encryptionMethod: note.encryptionMethod },
          });
        } catch (error) {
          console.error("Error encrypting note:", error);
          setIsSaving(false);
          return false;
        }
      }

      const formData = new FormData();
      formData.append("title", title);
      formData.append("content", contentToSave);
      appendMove(formData, category, note.category || UNCATEGORIZED);
      formData.append("user", note.owner || user?.username || "");
      formData.append("uuid", note.uuid || "");

      flightRef.current.add(sent);
      const result = await updateNote(formData).finally(() => flightRef.current.delete(sent));
      setIsSaving(false);

      if (!result.success || !result.data) {
        showToast({
          type: "error",
          title: t("common.error"),
          message: result.error || t("common.error"),
        });
        return false;
      }

      if (isEditingEncrypted && note.uuid) {
        discardDraft(note.uuid);
      } else if (note.uuid) {
        markSaved(note.uuid, cleanContent, result.data.content);
      }
      const ahead = aheadOf(sent);
      answerRef.current = { note: result.data, ahead };
      const theirs = sent.arrived?.trim();
      const written = bodyOf(result.data.content || "").trim();
      if (theirs !== undefined && theirs !== written && theirs !== cleanContent.trim()) {
        showToast({ type: "info", title: t("notes.changedElsewhere"), message: t("notes.changedElsewhereHint") });
      }
      if (isAhead(ahead)) {
        onUpdate(result.data);
        return false;
      }
      finishEditing(result.data);
      return true;
    },
    [
      note.uuid,
      note.owner,
      note.category,
      note.encryptionMethod,
      isEditingEncrypted,
      canAutosave,
      autosave.flush,
      finishEditing,
      onUpdate,
      showToast,
      user?.username,
      t,
    ]
  );

  useEffect(() => {
    const guard = () => {
      if (!hasUnsavedChanges) return true;
      if (canAutosave && !titleChanged && !categoryChanged) {
        autosave.flush().then((saved) => {
          if (saved) executePendingRef.current();
          else setShowUnsavedChangesModal(true);
        });
        return false;
      }
      setShowUnsavedChangesModal(true);
      return false;
    };
    registerNavigationGuard(guard);
    return () => unregisterNavigationGuard();
  }, [
    hasUnsavedChanges,
    canAutosave,
    titleChanged,
    categoryChanged,
    autosave.flush,
    registerNavigationGuard,
    unregisterNavigationGuard,
  ]);

  const handleEditorContentChange = (content: string, isMarkdown: boolean, isDirty: boolean) => {
    setEditorContent(content);
    setIsMarkdownMode(isMarkdown);
    if (!isDirty) return;
    typedRef.current += 1;
    latestRef.current.content = content;
    setContentIsDirty(true);
    autosave.push(bodyOf(content));
  };

  const handleRemoteContentChange = (content: string, isMarkdown: boolean) => {
    latestRef.current.content = content;
    setEditorContent(content);
    setIsMarkdownMode(isMarkdown);
  };

  const settle = useCallback(async () => {
    if (canAutosave && !titleChanged && !categoryChanged) return autosave.flush();
    return !hasUnsavedChanges;
  }, [canAutosave, titleChanged, categoryChanged, hasUnsavedChanges, autosave.flush]);

  const handleEdit = () => setIsEditing(true);

  const discardChanges = () => {
    if (note.uuid) discardDraft(note.uuid);
    autosave.reset();
    setEditorKey((key) => key + 1);
    if (searchParams?.get("editor") === "true" && note.uuid) {
      router.replace(itemHref(ItemTypes.NOTE, note.uuid), { scroll: false });
    }
    setIsEditing(false);
    setTitle(note.title);
    setCategory(note.category || UNCATEGORIZED);
    setContentIsDirty(false);
    setProviderUnsaved(false);
    setEditorContent(bodyOf(note.content || ""));
    setIsMarkdownMode(isMinimalMode || defaultEditorIsMarkdown);
  };

  const handleCancel = () => {
    if (!canAutosave) {
      if (!hasUnsavedChanges) {
        discardChanges();
        return;
      }
      clearPendingNavigation();
      setShowUnsavedChangesModal(true);
      return;
    }
    if (contentIsDirty || titleChanged || categoryChanged) {
      handleSave();
      return;
    }
    setIsEditing(false);
  };

  const confirmDelete = async () => {
    const formData = new FormData();
    formData.append("uuid", note.uuid || "");

    const result = await deleteNote(formData);

    if (!result?.success) {
      showToast({
        type: "error",
        title: t("common.error"),
        message: result?.error || t("common.error"),
      });
      return;
    }

    autosave.reset();
    if (note.uuid) discardDraft(note.uuid);
    setProviderUnsaved(false);
    unregisterNavigationGuard();
    setShowDeleteModal(false);
    onDelete(note.uuid || "");
  };

  const handleUnsavedChangesSave = async () => {
    setShowUnsavedChangesModal(false);
    if (await handleSave()) executePendingNavigation();
  };
  const handleUnsavedChangesDiscard = () => {
    setShowUnsavedChangesModal(false);
    discardChanges();
    executePendingNavigation();
  };
  const handleUnsavedChangesKeep = () => {
    clearPendingNavigation();
    setShowUnsavedChangesModal(false);
  };

  const handleEditEncrypted = useCallback(
    (passphrase: string, method: string, decryptedContent: string) => {
      cachePassphrase(passphrase, method);
      setIsEditingEncrypted(true);
      setEditorContent(decryptedContent);
      setIsEditing(true);
    },
    [note.uuid, note.title, cachePassphrase]
  );

  const handlePrint = () => {
    setIsPrinting(true);

    const printUrl = `${publicHref(ItemTypes.NOTE, note.uuid!)}?view_mode=print`;

    const iframe = document.createElement("iframe");
    iframe.style.position = "absolute";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "none";

    const cleanup = () => {
      setTimeout(() => {
        if (document.body.contains(iframe)) {
          document.body.removeChild(iframe);
        }
        setIsPrinting(false);
      }, 100);
    };

    iframe.onload = () => {
      const win = iframe.contentWindow;
      if (!win) {
        console.error("Failed to get iframe content window.");
        cleanup();
        return;
      }

      const triggerPrint = () => {
        win.addEventListener("afterprint", cleanup);
        try {
          win.focus();
          win.print();
        } catch (e) {
          console.error("Failed to call print() on iframe:", e);
          cleanup();
        }
      };

      const checkReady = setInterval(() => {
        if ((win as any).printReady) {
          clearInterval(checkReady);
          clearTimeout(timeout);
          triggerPrint();
        }
      }, 100);

      const timeout = setTimeout(() => {
        clearInterval(checkReady);
        triggerPrint();
      }, 5000);
    };

    iframe.onerror = () => {
      console.error("Failed to load print iframe. Check URL:", printUrl);
      cleanup();
    };

    iframe.src = printUrl;
    document.body.appendChild(iframe);
  };

  return {
    title,
    setTitle,
    category,
    setCategory,
    editorContent,
    setEditorContent,
    isEditing,
    setIsEditing,
    isEditMode,
    isEditorVisible,
    editorKey,
    status: { isSaving, isAutoSaving: autosave.state === SaveState.SAVING },
    autosaveState: canAutosave ? autosave.state : null,
    hasUnsavedChanges,
    settle,
    handleEdit,
    handleCancel,
    handleSave,
    handleDelete: () => setShowDeleteModal(true),
    handleEditorContentChange,
    handleRemoteContentChange,
    derivedMarkdownContent,
    showUnsavedChangesModal,
    setShowUnsavedChangesModal,
    handleUnsavedChangesSave,
    handleUnsavedChangesDiscard,
    handleUnsavedChangesKeep,
    isMarkdownMode,
    setIsMarkdownMode,
    handlePrint,
    isPrinting,
    setIsPrinting,
    isEditingEncrypted,
    handleEditEncrypted,
    cachePassphrase,
    clearPassphraseCache,
    getCachedPassphrase,
    getCachedMethod,
    deleteModal: (
      <ConfirmModal
        isOpen={showDeleteModal}
        onClose={() => setShowDeleteModal(false)}
        onConfirm={confirmDelete}
        title={t("common.delete")}
        message={t("common.confirmDeleteItem", { itemTitle: note.title })}
        confirmText={t("common.delete")}
        variant="destructive"
      />
    ),
  };
};
