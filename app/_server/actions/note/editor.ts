import path from "path";
import { getTranslations } from "next-intl/server";
import { SanitisedUser } from "@/app/_types";
import { freeFilename, generateUniqueFilename } from "@/app/_utils/filename-utils";
import {
  detectEncryptionMethod,
  isEncrypted,
} from "@/app/_utils/encryption-utils";
import {
  ensureDir,
  serverDeleteFile,
  serverWriteFile,
} from "@/app/_server/actions/file";
import { revalidatePath } from "next/cache";
import { NOTES_DIR } from "@/app/_consts/files";
import { PermissionTypes, Modes } from "@/app/_types/enums";
import { sanitizeMarkdown } from "@/app/_utils/markdown-utils";
import { mergeTags } from "@/app/_utils/tag-utils";
import { getFormData } from "@/app/_utils/global-utils";
import { UNCATEGORIZED } from "@/app/_consts/notes";
import { tidyItemLinks } from "@/app/_server/actions/relations/tidy";
import { canReach } from "@/app/_server/actions/share/queries";
import {
  canWriteHeader,
  extractYamlMetadata as stripYaml,
  strayMeta,
  keptMeta,
} from "@/app/_utils/yaml-metadata-utils";
import { logContentEvent } from "@/app/_server/actions/log";
import { commitNote } from "@/app/_server/actions/history/repo";
import { noteToMarkdown } from "./parsers";
import { noteFor } from "./shown";
import {
  targetDir,
  bouncer,
  shownAs,
  movePlan,
  deniedMessage,
  refusalMessage,
  reservedRefusal,
} from "@/app/_server/actions/share/target";
import { isReservedCategory } from "@/app/_utils/category-path-utils";
import { isRunaway } from "@/app/_utils/sharing-utils";
import { broadcast } from "@/app/_server/actions/ws/broadcast";
import {
  failedWith,
  readOnlyNotice,
} from "@/app/_server/actions/lib/read-only-message";
import { isWritable } from "@/app/_server/actions/lib/read-only";
import { itemLane, runQueued } from "@/app/_server/actions/lib/concurrency";
import { inFolder } from "@/app/_server/actions/lib/folder-lane";
import { fenceFilename } from "@/app/_server/actions/lib/filename-fence";
import { sweepOrphans } from "@/app/_server/actions/attachments/lifecycle";
import { rehomeRefs } from "@/app/_server/actions/attachments/adopt";

const _noteDirFor = (owner: string, category?: string): string =>
  path.join(process.cwd(), NOTES_DIR(owner), category || UNCATEGORIZED);

const _editNote = async (
  actor: SanitisedUser,
  formData: FormData,
  autosaveNotes: boolean,
) => {
  try {
    const { title, content, category, uuid } = getFormData(formData, [
      "title",
      "content",
      "category",
      "uuid",
    ]);

    const actingUsername = actor.username;

    if (!actingUsername) {
      return { error: "Not authenticated" };
    }

    const note = await noteFor(uuid, actingUsername);

    if (note === null) {
      return { error: await deniedMessage() };
    }

    if (!note) {
      throw new Error("Note not found");
    }

    const canEdit = await canReach(
      note.uuid!,
      "note",
      actingUsername,
      PermissionTypes.EDIT,
    );

    if (!canEdit) {
      return { error: "Permission denied" };
    }

    const shownSource = await shownAs(
      Modes.NOTES,
      actingUsername,
      note.owner!,
      note.category || "",
    );

    const shownCategory = category || shownSource;
    const { home, destination, target, isMoving } = await movePlan(
      Modes.NOTES,
      actingUsername,
      note,
      shownCategory,
    );

    if (isMoving && isReservedCategory(destination.category)) {
      return { error: await reservedRefusal(destination.category) };
    }

    if (isRunaway(actingUsername, home.owner, destination.owner)) {
      return { error: await refusalMessage() };
    }

    if (isMoving) {
      const verdict = await bouncer(
        target,
        actingUsername,
        PermissionTypes.CREATE,
      );

      if (!verdict.allowed) {
        return { error: verdict.error };
      }

      const canRemove = await canReach(
        note.uuid!,
        "note",
        actingUsername,
        PermissionTypes.DELETE,
      );

      if (!canRemove) {
        return { error: await refusalMessage() };
      }
    }

    const sanitizedContent = sanitizeMarkdown(content);
    const { metadata: incomingMeta, contentWithoutMetadata } =
      stripYaml(sanitizedContent);
    const extraMetadata = keptMeta(note.extraMetadata, strayMeta(incomingMeta));
    if (!canWriteHeader(extraMetadata)) {
      const t = await getTranslations("errors");
      return { error: t("frontmatterStubborn") };
    }

    const body = contentWithoutMetadata.trim();
    const convertedContent = isEncrypted(body)
      ? body
      : await tidyItemLinks(
          await rehomeRefs(note.uuid!, actingUsername, body),
          note.owner || actingUsername,
        );

    const encryptionMethod =
      detectEncryptionMethod(convertedContent) || undefined;

    const mergedTags = mergeTags(note.tags, note.content || "", convertedContent);

    const updatedDoc = {
      ...note,
      title,
      content: convertedContent,
      category: destination.category,
      owner: destination.owner,
      updatedAt: new Date().toISOString(),
      encrypted: isEncrypted(convertedContent),
      encryptionMethod,
      tags: mergedTags.length > 0 ? mergedTags : undefined,
      extraMetadata,
    };

    const sourceDir = _noteDirFor(home.owner, home.category);
    const categoryDir = _noteDirFor(destination.owner, destination.category);
    await ensureDir(categoryDir);

    const renames = isMoving || title !== note.title;
    const settle = async (): Promise<{ error: string } | null> => {
      const currentId = note.id;
      let newFilename: string;
      let newId = currentId;

      if (title !== note.title) {
        const fileRenameMode = actor.fileRenameMode || "minimal";
        newFilename = await generateUniqueFilename(
          categoryDir,
          title,
          ".md",
          fileRenameMode,
        );
        newId = path.basename(newFilename, ".md");
      } else if (isMoving) {
        newFilename = await freeFilename(categoryDir, currentId);
        newId = path.basename(newFilename, ".md");
      } else {
        newFilename = `${currentId}.md`;
      }

      if (newId !== currentId) {
        updatedDoc.id = newId;
      }

      const straying = await fenceFilename(categoryDir, newFilename);
      if (straying) {
        return { error: straying };
      }

      const filePath = path.join(categoryDir, newFilename);

      const oldFilePath =
        isMoving || newId !== currentId
          ? path.join(sourceDir, `${currentId}.md`)
          : null;

      const leavesSource = oldFilePath !== null && oldFilePath !== filePath;
      if (leavesSource && !(await isWritable(sourceDir))) {
        return { error: await readOnlyNotice() };
      }

      await serverWriteFile(filePath, noteToMarkdown(updatedDoc));

      if (!autosaveNotes && !updatedDoc.encrypted) {
        const historyRelativePath = path.join(
          updatedDoc.category || UNCATEGORIZED,
          `${newId}.md`,
        );

        const historyAction = isMoving ? "move" : "update";

        const historyMetadata = isMoving
          ? {
              oldCategory: home.category || UNCATEGORIZED,
              newCategory: updatedDoc.category || UNCATEGORIZED,
              oldPath: path.join(
                home.category || UNCATEGORIZED,
                `${currentId}.md`,
              ),
            }
          : undefined;

        commitNote(
          destination.owner,
          historyRelativePath,
          historyAction,
          title,
          historyMetadata,
        ).catch(() => {});
      }

      if (oldFilePath && oldFilePath !== filePath) {
        await serverDeleteFile(oldFilePath);
      }

      return null;
    };

    const refused = renames ? await inFolder(categoryDir, settle) : await settle();
    if (refused) return refused;

    try {
      if (!autosaveNotes) {
        revalidatePath("/");
        revalidatePath(`/note/${note.uuid}`);
      }
    } catch (error) {
      console.warn(
        "Cache revalidation failed, but data was saved successfully:",
        error,
      );
    }

    if (!updatedDoc.encrypted && !autosaveNotes) {
      await logContentEvent(
        "note_updated",
        "note",
        note.uuid!,
        updatedDoc.title,
        true,
        { category: updatedDoc.category },
      );
    }

    await broadcast({
      type: "note",
      action: "updated",
      entityId: updatedDoc.uuid,
      username: actingUsername,
    });

    return {
      success: true,
      data: { ...updatedDoc, category: shownCategory },
    };
  } catch (error) {
    console.error("Error updating note:", error);
    const { title, uuid } = getFormData(formData, ["title", "uuid"]);
    await logContentEvent(
      "note_updated",
      "note",
      uuid!,
      title || "unknown",
      false,
    );
    return { error: await failedWith(error, "Failed to update note") };
  }
};

export const editNote = async (
  actor: SanitisedUser,
  formData: FormData,
  autosaveNotes = false,
) =>
  runQueued(itemLane(Modes.NOTES, formData.get("uuid") as string), () =>
    _editNote(actor, formData, autosaveNotes),
  );

const _dropNote = async (
  currentUser: SanitisedUser,
  formData: FormData,
): Promise<{ success?: boolean; error?: string }> => {
  try {
    const { uuid } = getFormData(formData, ["uuid"]);

    if (!currentUser?.username) {
      return { error: "Not authenticated" };
    }

    const note = await noteFor(uuid!, currentUser.username);

    if (note === null) {
      return { error: await deniedMessage() };
    }

    if (!note) {
      return { error: "Document not found" };
    }

    const canDelete = await canReach(
      note.uuid!,
      "note",
      currentUser.username,
      PermissionTypes.DELETE,
    );

    if (!canDelete) {
      return { error: "Permission denied" };
    }

    const ownerUsername = note.owner || currentUser.username;
    const source = await targetDir(
      Modes.NOTES,
      currentUser.username,
      note.category || "",
    );

    const verdict = await bouncer(
      source,
      currentUser.username,
      PermissionTypes.DELETE,
    );

    if (!verdict.allowed) {
      return { error: verdict.error };
    }

    const homeCategory = note.category || UNCATEGORIZED;
    const ownerDir = NOTES_DIR(ownerUsername);
    const filePath = path.join(ownerDir, homeCategory, `${note.id}.md`);

    await serverDeleteFile(filePath);
    await sweepOrphans([note.uuid!]);

    if (!note.encrypted) {
      const deleteRelativePath = path.join(homeCategory, `${note.id}.md`);
      commitNote(
        ownerUsername,
        deleteRelativePath,
        "delete",
        note.title || note.id,
      ).catch(() => {});
    }

    await logContentEvent(
      "note_deleted",
      "note",
      note.uuid!,
      note.title!,
      true,
      { category: note.category },
    );

    await broadcast({
      type: "note",
      action: "deleted",
      entityId: note.uuid,
      username: currentUser.username,
    });

    return { success: true };
  } catch (error) {
    console.error("Error deleting note:", error);

    const { uuid } = getFormData(formData, ["uuid"]);

    let title = "unknown";
    try {
      const note = await noteFor(uuid!, currentUser?.username);
      title = note?.title || "unknown";
    } catch (lookupError) {
      console.warn(
        "Failed to re-read note while logging deletion:",
        lookupError,
      );
    }

    await logContentEvent("note_deleted", "note", uuid!, title, false);
    return { error: await failedWith(error, "Failed to delete note") };
  }
};

export const dropNote = async (actor: SanitisedUser, formData: FormData) =>
  runQueued(itemLane(Modes.NOTES, formData.get("uuid") as string), () =>
    _dropNote(actor, formData),
  );
