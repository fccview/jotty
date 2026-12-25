import { describe, it, expect, beforeEach, vi } from "vitest";
import { mockFs, resetAllMocks, createFormData } from "../setup";

const mockGetCurrentUser = vi.fn();
const mockCanReach = vi.fn();
const mockGetNoteById = vi.fn();
const mockEnsureRepo = vi.fn();
const mockGetSettings = vi.fn();
const mockExtractYamlMetadata = vi.fn();
const mockGitInstance = {
    raw: vi.fn(),
    show: vi.fn(),
    log: vi.fn(),
};

vi.mock("next-intl/server", () => ({
    getTranslations: async () => (key: string, values?: Record<string, string>) =>
        values?.users ? `${key}:${values.users}` : key,
}));

vi.mock("@/app/_server/actions/users", () => ({
    getCurrentUser: (...args: any[]) => mockGetCurrentUser(...args),
}));

vi.mock("@/app/_server/actions/share/queries", () => ({
    reachableFile: async (uuid: string, ...rest: any[]) =>
        (await mockCanReach(uuid, ...rest))
            ? `${process.cwd()}/data/notes/testuser/Category/${uuid}.md`
            : null,
}));

vi.mock("@/app/_server/actions/share/sighting", () => ({ isTwin: async () => false }));

vi.mock("@/app/_server/actions/note/queries", () => ({
    getNoteById: (...args: any[]) => mockGetNoteById(...args),
}));

vi.mock("@/app/_server/actions/history/repo", async (importOriginal) => {
    const original = (await importOriginal()) as any;
    return {
        ...original,
        ensureRepo: (...args: any[]) => mockEnsureRepo(...args),
    };
});

vi.mock("simple-git", () => ({
    simpleGit: vi.fn(() => mockGitInstance),
}));

vi.mock("@/app/_server/actions/config", () => ({
    getSettings: (...args: any[]) => mockGetSettings(...args),
}));

vi.mock("@/app/_utils/yaml-metadata-utils", () => ({
    extractYamlMetadata: (...args: any[]) => mockExtractYamlMetadata(...args),
}));

import { deleteAllRepos, getHistory, getVersion } from "@/app/_server/actions/history";

describe("History Actions", () => {
    beforeEach(() => {
        resetAllMocks();
        mockGetCurrentUser.mockResolvedValue({ username: "testuser" });
        mockCanReach.mockResolvedValue(true);
        mockEnsureRepo.mockResolvedValue(undefined);
        mockGetSettings.mockResolvedValue({ editor: { historyEnabled: true } });
        mockExtractYamlMetadata.mockReturnValue({
            metadata: {},
            contentWithoutMetadata: "",
        });
        mockGitInstance.raw.mockResolvedValue("");
        mockGitInstance.show.mockResolvedValue("");
        mockGitInstance.log.mockResolvedValue({ latest: { date: "2024-01-01T00:00:00Z" } });
    });

    describe("getHistory", () => {
        it("should lookup note by UUID to find current category", async () => {
            mockGetNoteById.mockResolvedValue({
                id: "note-id",
                uuid: "test-uuid",
                category: "NewCategory",
                title: "Test Note",
            });

            mockGitInstance.raw.mockResolvedValue(
                "abc123|2024-01-01T00:00:00Z|[update] Test Note\n"
            );

            const result = await getHistory(
                "test-uuid",
                "testuser"
            );

            expect(mockGetNoteById).toHaveBeenCalledWith("test-uuid", "testuser");

            expect(mockGitInstance.raw).toHaveBeenCalledWith(
                expect.arrayContaining([
                    "log",
                    "--follow",
                    expect.anything(),
                    expect.anything(),
                    expect.anything(),
                    expect.anything(),
                    "--",
                    "NewCategory/note-id.md",
                ])
            );

            expect(result.success).toBe(true);
        });

        it("should return error if note not found by UUID", async () => {
            mockGetNoteById.mockResolvedValue(null);

            const result = await getHistory(
                "nonexistent-uuid",
                "testuser"
            );

            expect(result.success).toBe(false);
            expect(result.error).toBe("Note not found");
        });

        it("should parse git history entries correctly", async () => {
            mockGetNoteById.mockResolvedValue({
                id: "note-id",
                uuid: "test-uuid",
                category: "Category",
                title: "Test Note",
            });

            mockGitInstance.raw.mockResolvedValue(
                "abc123|2024-01-01T00:00:00Z|[create] Test Note\n" +
                "def456|2024-01-02T00:00:00Z|[update] Test Note\n" +
                "ghi789|2024-01-03T00:00:00Z|[move] Test Note: OldCat -> NewCat\n"
            );

            const result = await getHistory(
                "test-uuid",
                "testuser"
            );

            expect(result.success).toBe(true);
            expect(result.data?.entries).toHaveLength(3);
            expect(result.data?.entries[0].action).toBe("create");
            expect(result.data?.entries[1].action).toBe("update");
            expect(result.data?.entries[2].action).toBe("move");
        });

        it("should handle pagination correctly", async () => {
            mockGetNoteById.mockResolvedValue({
                id: "note-id",
                uuid: "test-uuid",
                category: "Category",
                title: "Test Note",
            });

            const entries = Array.from({ length: 21 }, (_, i) =>
                `hash${i}|2024-01-01T00:00:00Z|[update] Test Note`
            ).join("\n");

            mockGitInstance.raw.mockResolvedValue(entries);

            const result = await getHistory(
                "test-uuid",
                "testuser",
                1,
                20
            );

            expect(result.success).toBe(true);
            expect(result.data?.entries).toHaveLength(20);
            expect(result.data?.hasMore).toBe(true);
        });

        it("should return error when history is not enabled", async () => {
            mockGetSettings.mockResolvedValue({ editor: { historyEnabled: false } });

            const result = await getHistory(
                "test-uuid",
                "testuser"
            );

            expect(result.success).toBe(false);
            expect(result.error).toBe("History is not enabled");
        });

        it("should check permissions before returning history", async () => {
            mockCanReach.mockResolvedValue(false);
            mockGetNoteById.mockResolvedValue({
                id: "note-id",
                uuid: "test-uuid",
                category: "Category",
            });

            const result = await getHistory(
                "test-uuid",
                "testuser"
            );

            expect(result.success).toBe(false);
            expect(result.error).toBe("Permission denied");
        });
    });

    describe("getVersion", () => {
        it("should validate commit hash format", async () => {
            const result = await getVersion(
                "test-uuid",
                "testuser",
                "invalid-hash"
            );

            expect(result.success).toBe(false);
            expect(result.error).toBe("Invalid commit hash");
        });

        it("should retrieve version content from git", async () => {
            mockExtractYamlMetadata.mockReturnValue({
                metadata: { uuid: "test-uuid", title: "Test Note" },
                contentWithoutMetadata: "Version content",
            });

            mockGitInstance.raw.mockResolvedValue("Category/note-id.md");
            mockGitInstance.show.mockResolvedValue(
                "---\nuuid: test-uuid\ntitle: Test Note\n---\n\nVersion content"
            );

            const result = await getVersion(
                "test-uuid",
                "testuser",
                "abc1234"
            );

            expect(result.success).toBe(true);
            expect(result.data?.content).toContain("Version content");
        });

        it("should find file by UUID in commit regardless of category", async () => {
            mockExtractYamlMetadata.mockReturnValue({
                metadata: { uuid: "test-uuid", title: "Test" },
                contentWithoutMetadata: "Content",
            });

            mockGitInstance.raw.mockResolvedValue("OldCategory/note-id.md");
            mockGitInstance.show.mockResolvedValue(
                "---\nuuid: test-uuid\ntitle: Test\n---\n\nContent"
            );

            const result = await getVersion(
                "test-uuid",
                "testuser",
                "abc1234"
            );

            expect(result.success).toBe(true);
        });

        it("should prefer a strict uuid match over a uuid-less file at the current path", async () => {
            mockGetNoteById.mockResolvedValue({
                id: "note-id",
                uuid: "test-uuid",
                category: "Category",
                owner: "testuser",
            });

            mockGitInstance.raw.mockResolvedValue(
                "Category/note-id.md\0Archive/moved-note.md\0"
            );

            mockGitInstance.show.mockImplementation(async (args: string[]) =>
                args[0].endsWith("Archive/moved-note.md")
                    ? "---\nuuid: test-uuid\n---\n\nThe right note"
                    : "---\ntitle: Someone else\n---\n\nThe wrong note"
            );

            mockExtractYamlMetadata.mockImplementation((content: string) =>
                content.includes("uuid: test-uuid")
                    ? {
                        metadata: { uuid: "test-uuid" },
                        contentWithoutMetadata: "The right note",
                    }
                    : {
                        metadata: { title: "Someone else" },
                        contentWithoutMetadata: "The wrong note",
                    }
            );

            const result = await getVersion(
                "test-uuid",
                "testuser",
                "abc1234"
            );

            expect(result.success).toBe(true);
            expect(result.data?.content).toBe("The right note");
        });

        it("should find notes in folders with non-ASCII names", async () => {
            mockGitInstance.raw.mockResolvedValue(
                "test/test_note.md\0тест/test_note1.md\0"
            );

            mockGitInstance.show.mockImplementation(async (args: string[]) =>
                args[0] === "abc1234:тест/test_note1.md"
                    ? "---\nuuid: test-uuid\n---\n\nCyrillic folder note"
                    : "---\nuuid: other-uuid\n---\n\nOther note"
            );

            mockExtractYamlMetadata.mockImplementation((content: string) =>
                content.includes("uuid: test-uuid")
                    ? {
                        metadata: { uuid: "test-uuid" },
                        contentWithoutMetadata: "Cyrillic folder note",
                    }
                    : {
                        metadata: { uuid: "other-uuid" },
                        contentWithoutMetadata: "Other note",
                    }
            );

            const result = await getVersion(
                "test-uuid",
                "testuser",
                "abc1234"
            );

            expect(mockGitInstance.raw).toHaveBeenCalledWith([
                "ls-tree",
                "-r",
                "--name-only",
                "-z",
                "abc1234",
            ]);
            expect(result.success).toBe(true);
            expect(result.data?.content).toBe("Cyrillic folder note");
        });

        it("should fall back to a uuid-less file at the current path", async () => {
            mockGetNoteById.mockResolvedValue({
                id: "note-id",
                uuid: "test-uuid",
                category: "Category",
                owner: "testuser",
            });

            mockGitInstance.raw.mockResolvedValue("Category/note-id.md");
            mockGitInstance.show.mockResolvedValue(
                "---\ntitle: Pre migration\n---\n\nPre migration body"
            );
            mockExtractYamlMetadata.mockReturnValue({
                metadata: { title: "Pre migration" },
                contentWithoutMetadata: "Pre migration body",
            });

            const result = await getVersion(
                "test-uuid",
                "testuser",
                "abc1234"
            );

            expect(result.success).toBe(true);
            expect(result.data?.content).toBe("Pre migration body");
        });

        it("should not serve a foreign uuid-stamped file from the current path", async () => {
            mockGetNoteById.mockResolvedValue({
                id: "note-id",
                uuid: "test-uuid",
                category: "Category",
                owner: "testuser",
            });

            mockGitInstance.raw.mockResolvedValue("Category/note-id.md");
            mockGitInstance.show.mockResolvedValue(
                "---\nuuid: other-uuid\n---\n\nSomeone else's note"
            );
            mockExtractYamlMetadata.mockReturnValue({
                metadata: { uuid: "other-uuid" },
                contentWithoutMetadata: "Someone else's note",
            });

            const result = await getVersion(
                "test-uuid",
                "testuser",
                "abc1234"
            );

            expect(result.success).toBe(false);
            expect(result.error).toBe("Note version not found in commit");
        });

        it("should keep denying readers without permission", async () => {
            mockCanReach.mockResolvedValue(false);

            const result = await getVersion(
                "test-uuid",
                "testuser",
                "abc1234"
            );

            expect(result.success).toBe(false);
            expect(result.error).toBe("Permission denied");
        });
    });

    describe("encrypted notes", () => {
        const sealed = () => {
            mockFs.readFile.mockResolvedValue("---\nencrypted: true\n---\n-----BEGIN PGP MESSAGE-----");
            mockExtractYamlMetadata.mockReturnValue({
                metadata: { encrypted: true },
                contentWithoutMetadata: "-----BEGIN PGP MESSAGE-----",
            });
        };

        it("only shows the owner an encrypted note's history", async () => {
            mockGetCurrentUser.mockResolvedValue({ username: "bob" });
            sealed();

            const version = await getVersion("test-uuid", "testuser", "abc1234");
            const history = await getHistory("test-uuid", "testuser");

            expect(version.error).toBe("Permission denied");
            expect(history.success).toBe(false);
            expect(mockGitInstance.show).not.toHaveBeenCalled();
            expect(mockGitInstance.raw).not.toHaveBeenCalled();
        });

        it("still shows the owner their own history", async () => {
            sealed();
            mockGetNoteById.mockResolvedValue({ id: "n", uuid: "test-uuid", category: "Category", title: "T" });
            mockGitInstance.raw.mockResolvedValue("abc1234|2024-01-01T00:00:00Z|[update] T\n");

            expect((await getHistory("test-uuid", "testuser")).success).toBe(true);
        });
    });

    describe("deleteAllRepos", () => {
        const usersOnDisk = (usernames: string[]) =>
            mockFs.readFile.mockResolvedValue(
                JSON.stringify(usernames.map((username) => ({ username }))),
            );

        beforeEach(() => {
            mockGetCurrentUser.mockResolvedValue({ username: "owner", isSuperAdmin: true });
            mockFs.rm.mockResolvedValue(undefined);
        });

        it("deletes the history of every user", async () => {
            usersOnDisk(["owner", "member"]);

            const result = await deleteAllRepos();

            expect(result.success).toBe(true);
            const removed = mockFs.rm.mock.calls.map(([target]) => String(target));
            expect(removed).toContain(`${process.cwd()}/data/notes/member/.git`);
        });

        it("reaches a legacy name that still sits inside the notes folder", async () => {
            usersOnDisk([".legacy"]);

            const result = await deleteAllRepos();

            expect(result.success).toBe(true);
            const removed = mockFs.rm.mock.calls.map(([target]) => String(target));
            expect(removed).toContain(`${process.cwd()}/data/notes/.legacy/.git`);
        });

        it("keeps going past a user whose history will not delete, then says so", async () => {
            usersOnDisk(["owner", "member"]);
            mockFs.rm.mockImplementation(async (target: string) => {
                if (String(target).includes("/owner/.git")) throw new Error("EACCES");
            });

            const result = await deleteAllRepos();

            expect(result.error).toBe("historyStuck:owner");
            const removed = mockFs.rm.mock.calls.map(([target]) => String(target));
            expect(removed).toContain(`${process.cwd()}/data/notes/member/.git`);
        });

        it("deletes nothing when a name has no folder of its own", async () => {
            usersOnDisk(["owner", "../users"]);

            const result = await deleteAllRepos();

            expect(result.success).toBe(false);
            expect(result.error).toBe("historyStranded:../users");
            expect(mockFs.rm).not.toHaveBeenCalled();
        });
    });
});
