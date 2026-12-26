import path from "path";
import { Checklist, ChecklistType, KanbanStatus, SanitisedUser } from "@/app/_types";
import { ItemTypes, Modes, PermissionTypes } from "@/app/_types/enums";
import { ensureDir, serverWriteFile } from "@/app/_server/actions/file";
import { generateUniqueFilename } from "@/app/_utils/filename-utils";
import { listToMarkdown } from "@/app/_utils/checklist-utils";
import { UNCATEGORIZED } from "@/app/_consts/notes";
import { targetDir, bouncer, reservedRefusal } from "@/app/_server/actions/share/target";
import { isReservedCategory } from "@/app/_utils/category-path-utils";
import { generateUuid } from "@/app/_utils/yaml-metadata-utils";
import { logContentEvent } from "@/app/_server/actions/log";
import { broadcast } from "@/app/_server/actions/ws/broadcast";
import { getFormData } from "@/app/_utils/global-utils";
import { failedWith } from "@/app/_server/actions/lib/read-only-message";
import { inFolder } from "@/app/_server/actions/lib/folder-lane";
import { fenceFilename } from "@/app/_server/actions/lib/filename-fence";

/**
 * Server-only checklist creation. The acting principal is passed in already
 * authenticated (cookie session or API key); nothing about identity is ever
 * read from the FormData.
 */
export const makeList = async (
  actor: SanitisedUser,
  formData: FormData,
  statuses?: KanbanStatus[],
): Promise<{ success?: boolean; data?: Checklist; error?: string; categoryCreated?: boolean }> => {
  try {
    const title = formData.get("title") as string;
    const category = (formData.get("category") as string) || UNCATEGORIZED;
    const type = (formData.get("type") as ChecklistType) || "simple";

    if (isReservedCategory(category)) {
      return { error: await reservedRefusal(category) };
    }

    const target = await targetDir(Modes.CHECKLISTS, actor.username, category);
    const verdict = await bouncer(
      target,
      actor.username,
      PermissionTypes.CREATE,
    );

    if (!verdict.allowed) {
      return { error: verdict.error };
    }

    const categoryDir = target.dir;
    const freshFolder = await ensureDir(categoryDir);

    const fileRenameMode = actor.fileRenameMode || "minimal";
    const filed = await inFolder(categoryDir, async () => {
      const filename = await generateUniqueFilename(
        categoryDir,
        title,
        ".md",
        fileRenameMode,
      );
      const straying = await fenceFilename(categoryDir, filename);
      if (straying) {
        return { error: straying };
      }

      const id = path.basename(filename, ".md");
      const filePath = path.join(categoryDir, filename);

      const newList: Checklist = {
        id,
        uuid: generateUuid(),
        title,
        type,
        category: target.category,
        items: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        owner: target.owner,
        ...(statuses?.length ? { statuses } : {}),
      };

      await serverWriteFile(filePath, listToMarkdown(newList));

      return { newList };
    });

    if ("error" in filed) return { error: filed.error };

    const { newList } = filed;

    await logContentEvent(
      "checklist_created",
      "checklist",
      newList.uuid!,
      newList.title,
      true,
      { category: newList.category },
    );

    await broadcast({
      type: "checklist",
      action: "created",
      entityId: newList.uuid,
      username: actor.username,
    });

    return { success: true, data: newList, ...(freshFolder && target.category && { categoryCreated: true }) };
  } catch (error) {
    const { title, uuid } = getFormData(formData, ["title", "uuid"]);
    await logContentEvent(
      "checklist_created",
      "checklist",
      uuid!,
      title || "unknown",
      false,
    );
    console.error("Error creating list:", error);
    return { error: await failedWith(error, "Failed to create list") };
  }
};
