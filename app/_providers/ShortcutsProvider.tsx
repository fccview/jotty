"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  ReactNode,
  useCallback,
  useMemo,
  useRef,
  useTransition,
} from "react";
import { useShortcuts } from "@/app/_hooks/useShortcuts";
import { ESCAPE_CODE } from "@/app/_consts/shortcuts";
import { isImeComposing } from "@/app/_utils/keyboard-utils";
import { ShortcutId } from "@/app/_types/shortcuts";
import { CreateNoteModal } from "@/app/_components/GlobalComponents/Modals/NotesModal/CreateNoteModal";
import { CreateListModal } from "@/app/_components/GlobalComponents/Modals/ChecklistModals/CreateListModal";
import { CreateCategoryModal } from "@/app/_components/GlobalComponents/Modals/CategoryModals/CreateCategoryModal";
import { SettingsModal } from "@/app/_components/GlobalComponents/Modals/SettingsModals/Settings";
import { Category, ChecklistType, SanitisedUser, User } from "@/app/_types";
import { ItemTypes, Modes } from "@/app/_types/enums";
import { itemHref } from "@/app/_utils/global-utils";
import { useRouter } from "next/navigation";
import { useAppMode } from "./AppModeProvider";
import { useNavigationGuard } from "./NavigationGuardProvider";
import { createNote } from "@/app/_server/actions/note";
import { generateDateTimeTitle } from "../_utils/date-utils";
import { useTranslations } from "next-intl";
import { useToast } from "./ToastProvider";

export interface CreatePrefill {
  title?: string;
  type?: ChecklistType;
  templateId?: string;
}

interface ShortcutContextType {
  openCreateNoteModal: (initialCategory?: string, prefill?: CreatePrefill) => void;
  openCreateCategoryModal: (parentCategory?: string) => void;
  openCreateChecklistModal: (initialCategory?: string, prefill?: CreatePrefill) => void;
  isSearchOpen: boolean;
  openSearch: () => void;
  closeSearch: () => void;
  toggleSearch: () => void;
  isSettingsOpen: boolean;
  openSettings: () => void;
  closeSettings: () => void;
}

const ShortcutContext = createContext<ShortcutContextType | undefined>(
  undefined
);

export const ShortcutProvider = ({
  children,
  noteCategories,
  checklistCategories,
  user,
}: {
  children: ReactNode;
  noteCategories: Category[];
  checklistCategories: Category[];
  user: SanitisedUser | null;
}) => {
  const router = useRouter();
  const { mode, setMode } = useAppMode();
  const { checkNavigation } = useNavigationGuard();
  const { showToast } = useToast();
  const t = useTranslations();
  const quickLock = useRef(false);
  const [isOpeningNote, startOpeningNote] = useTransition();

  const [showCreateNoteModal, setShowCreateNoteModal] = useState(false);
  const [showCreateCategoryModal, setShowCreateCategoryModal] = useState(false);
  const [showCreateChecklistModal, setShowCreateChecklistModal] =
    useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);

  const [initialCategory, setInitialCategory] = useState<string>("");
  const [prefill, setPrefill] = useState<CreatePrefill>({});
  const [initialParentCategory, setInitialParentCategory] =
    useState<string>("");

  const quickCreate = useCallback(
    async (category?: string, title?: string) => {
      if (quickLock.current || isOpeningNote) return;
      quickLock.current = true;

      try {
        const formData = new FormData();
        formData.append("title", title || generateDateTimeTitle());
        formData.append(
          "category",
          category || user?.quickCreateNotesCategory || ""
        );
        formData.append("rawContent", "");

        const result = await createNote(formData);

        if (!result.success || !result.data?.uuid) {
          console.warn("Quick create refused:", result.error);
          showToast({
            type: "error",
            title: t("common.error"),
            message: result.error || t("notes.createNoteFailed"),
          });
          return;
        }

        const href = itemHref(ItemTypes.NOTE, result.data.uuid);
        startOpeningNote(() => {
          router.push(`${href}?editor=true`);
          router.refresh();
        });
      } catch (error) {
        console.error("Quick create failed:", error);
        showToast({
          type: "error",
          title: t("common.error"),
          message: t("notes.createNoteFailed"),
        });
      } finally {
        quickLock.current = false;
      }
    },
    [user?.quickCreateNotesCategory, isOpeningNote, router, showToast, t]
  );

  const openCreateNoteModal = useCallback(
    (category?: string, nextPrefill: CreatePrefill = {}) => {
      if (user?.quickCreateNotes === "enable" && !nextPrefill.templateId) {
        checkNavigation(() => quickCreate(category, nextPrefill.title));
        return;
      }

      setInitialCategory(category || "");
      setPrefill(nextPrefill);
      setShowCreateNoteModal(true);
    },
    [user?.quickCreateNotes, checkNavigation, quickCreate]
  );

  const openCreateChecklistModal = useCallback(
    (category?: string, nextPrefill: CreatePrefill = {}) => {
      setInitialCategory(category || "");
      setPrefill(nextPrefill);
      setShowCreateChecklistModal(true);
    },
    []
  );

  const openCreateCategoryModal = useCallback((parentCategory?: string) => {
    setInitialParentCategory(parentCategory || "");
    setShowCreateCategoryModal(true);
  }, []);

  const closeAllModals = useCallback(() => {
    setShowCreateNoteModal(false);
    setShowCreateCategoryModal(false);
    setShowCreateChecklistModal(false);
    setIsSettingsOpen(false);
    setIsSearchOpen(false);
  }, []);

  const shortcuts = useMemo(
    () => [
      {
        id: ShortcutId.CHECKLISTS_MODE,
        handler: () =>
          checkNavigation(() => {
            setMode(Modes.CHECKLISTS);
            router.push(`/?mode=${Modes.CHECKLISTS}`);
          }),
      },
      {
        id: ShortcutId.NOTES_MODE,
        handler: () =>
          checkNavigation(() => {
            setMode(Modes.NOTES);
            router.push(`/?mode=${Modes.NOTES}`);
          }),
      },
      {
        id: ShortcutId.OPEN_SEARCH,
        handler: () => setIsSearchOpen(true),
      },
      {
        id: ShortcutId.OPEN_SETTINGS,
        handler: () => setIsSettingsOpen(true),
      },
      {
        id: ShortcutId.CREATE_ITEM,
        handler: () => {
          if (mode === Modes.NOTES) openCreateNoteModal();
          else openCreateChecklistModal();
        },
      },
      {
        id: ShortcutId.CREATE_CATEGORY,
        handler: () => openCreateCategoryModal(),
      },
      {
        id: ShortcutId.OPEN_ADMIN,
        handler: () => {
          if (user?.isAdmin) checkNavigation(() => router.push("/settings/admin/overview"));
        },
      },
      {
        id: ShortcutId.OPEN_PROFILE,
        handler: () => checkNavigation(() => router.push("/settings/user-info")),
      },
    ],
    [
      checkNavigation,
      setMode,
      mode,
      openCreateNoteModal,
      openCreateChecklistModal,
      openCreateCategoryModal,
      user?.isAdmin,
      router,
    ]
  );

  useShortcuts(shortcuts);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.code !== ESCAPE_CODE || isImeComposing(event)) return;
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      closeAllModals();
    };

    window.addEventListener("keydown", closeOnEscape);

    return () => {
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [closeAllModals]);

  const contextValue = useMemo(
    () => ({
      openCreateNoteModal,
      openCreateCategoryModal,
      openCreateChecklistModal,
      isSearchOpen,
      openSearch: () => setIsSearchOpen(true),
      closeSearch: () => setIsSearchOpen(false),
      toggleSearch: () => setIsSearchOpen((prev) => !prev),
      isSettingsOpen,
      openSettings: () => setIsSettingsOpen(true),
      closeSettings: () => setIsSettingsOpen(false),
    }),
    [
      openCreateNoteModal,
      openCreateCategoryModal,
      openCreateChecklistModal,
      isSearchOpen,
      isSettingsOpen,
    ]
  );

  return (
    <ShortcutContext.Provider value={contextValue}>
      {children}
      {showCreateNoteModal && (
        <CreateNoteModal
          onClose={() => setShowCreateNoteModal(false)}
          onCreated={(newNote) => {
            if (newNote?.uuid) {
              const href = itemHref(ItemTypes.NOTE, newNote.uuid);
              router.push(newNote.encrypted ? href : `${href}?editor=true`);
            }
            setShowCreateNoteModal(false);
            router.refresh();
          }}
          categories={noteCategories}
          initialCategory={initialCategory}
          initialTitle={prefill.title}
          initialTemplate={prefill.templateId}
        />
      )}
      {showCreateChecklistModal && (
        <CreateListModal
          onClose={() => setShowCreateChecklistModal(false)}
          onCreated={(newChecklist) => {
            if (newChecklist?.uuid) {
              router.push(itemHref(ItemTypes.CHECKLIST, newChecklist.uuid));
            }
            setShowCreateChecklistModal(false);
            router.refresh();
          }}
          categories={checklistCategories}
          initialCategory={initialCategory}
          initialTitle={prefill.title}
          initialType={prefill.type}
        />
      )}
      {showCreateCategoryModal && (
        <CreateCategoryModal
          mode={mode}
          categories={
            mode === Modes.NOTES ? noteCategories : checklistCategories
          }
          initialParent={initialParentCategory}
          onClose={() => {
            setShowCreateCategoryModal(false);
            setInitialParentCategory("");
          }}
          onCreated={() => {
            setShowCreateCategoryModal(false);
            setInitialParentCategory("");
          }}
        />
      )}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
      />
    </ShortcutContext.Provider>
  );
};

export const useShortcut = () => {
  const context = useContext(ShortcutContext);
  if (context === undefined) {
    throw new Error("useShortcut must be used within a ShortcutProvider");
  }
  return context;
};
