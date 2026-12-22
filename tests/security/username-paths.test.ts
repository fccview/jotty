import path from 'path'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mockFs, resetAllMocks, createFormData } from '../setup'

const mockReadJsonFile = vi.fn()
const mockWriteJsonFile = vi.fn()
const mockRename = vi.fn()
const mockDeleteDir = vi.fn()
const mockSessions = vi.fn()

vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}))

vi.mock('@/app/_server/actions/file', () => ({
  readJsonFile: (...args: unknown[]) => mockReadJsonFile(...args),
  writeJsonFile: (...args: unknown[]) => mockWriteJsonFile(...args),
  serverRenamePath: (...args: unknown[]) => mockRename(...args),
  serverDeleteDir: (...args: unknown[]) => mockDeleteDir(...args),
}))

vi.mock('@/app/_server/actions/session/store', () => ({
  getSessionId: vi.fn().mockResolvedValue('session-123'),
  readSessions: (...args: unknown[]) => mockSessions(...args),
  readSessionMeta: vi.fn().mockResolvedValue({}),
  removeAllSessionsForUser: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/app/_server/actions/share/rename', () => ({
  revokeGrants: vi.fn().mockResolvedValue(0),
  renameGrants: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/app/_server/actions/log', () => ({
  logUserEvent: vi.fn().mockResolvedValue(undefined),
  logAudit: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/app/_utils/grep-utils', () => ({
  grepItemUuids: vi.fn().mockResolvedValue([]),
}))

vi.mock('@/app/_server/actions/attachments/lifecycle', () => ({
  sweepOrphans: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/app/_server/actions/attachments/avatars', () => ({
  removeAvatar: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/app/_server/actions/ws/broadcast', () => ({
  broadcast: vi.fn().mockResolvedValue(undefined),
}))

import { updateProfile, createUser, deleteUser } from '@/app/_server/actions/users'
import { ensureUser } from '@/app/_server/actions/users/ensure-user'
import { isSafeUsername } from '@/app/_utils/path-utils'

const movedFolders = () =>
  mockRename.mock.calls.map(([from]) => path.basename(path.dirname(String(from)))).sort()

const TRAVERSALS = ['./admin', '..', '../users', '../../../outside', 'a/b', 'a\\b', '.hidden', 'nul\0l']

const member = { username: 'member', passwordHash: 'hash', isAdmin: false }
const admin = { username: 'admin', passwordHash: 'hash', isAdmin: true, isSuperAdmin: true }

const actAs = (username: string, users: object[]) => {
  mockSessions.mockResolvedValue({ 'session-123': username })
  mockReadJsonFile.mockResolvedValue(users)
}

describe('Security: usernames never leave their own data folder', () => {
  beforeEach(() => {
    resetAllMocks()
    mockWriteJsonFile.mockResolvedValue(undefined)
    mockRename.mockResolvedValue(undefined)
    mockDeleteDir.mockResolvedValue(undefined)
    mockFs.access.mockRejectedValue(Object.assign(new Error('missing'), { code: 'ENOENT' }))
  })

  it.each(TRAVERSALS)('treats %s as unsafe', (username) => {
    expect(isSafeUsername(username)).toBe(false)
  })

  it.each(['member', 'john.doe', "o'neil", 'José', 'a-b_c'])('keeps %s usable', (username) => {
    expect(isSafeUsername(username)).toBe(true)
  })

  it.each(TRAVERSALS)('refuses renaming yourself to %s', async (newUsername) => {
    actAs('member', [member, admin])

    const result = await updateProfile(createFormData({ newUsername }))

    expect(result.success).toBe(false)
    expect(mockRename).not.toHaveBeenCalled()
    expect(mockWriteJsonFile).not.toHaveBeenCalled()
  })

  it('refuses taking a name that only differs in case', async () => {
    actAs('member', [member, admin])

    const result = await updateProfile(createFormData({ newUsername: 'Admin' }))

    expect(result.error).toBe('usernameTaken')
    expect(mockWriteJsonFile).not.toHaveBeenCalled()
  })

  it('still lets you change the case of your own name', async () => {
    actAs('member', [member, admin])

    const result = await updateProfile(createFormData({ newUsername: 'Member' }))

    expect(result.success).toBe(true)
  })

  it('renames the folder in place when the volume ignores case', async () => {
    actAs('member', [member, admin])
    mockFs.access.mockResolvedValue(undefined)
    mockFs.stat.mockResolvedValue({ dev: 1, ino: 42 })

    const result = await updateProfile(createFormData({ newUsername: 'Member' }))

    expect(result.success).toBe(true)
    expect(movedFolders()).toEqual(['checklists', 'encryption', 'notes', 'notifications'])
  })

  it('keeps the old name when a folder already sits at the new one', async () => {
    actAs('member', [member, admin])
    mockFs.access.mockResolvedValue(undefined)
    mockFs.stat.mockImplementation(async (dir: string) => ({ dev: 1, ino: String(dir).includes('member') ? 1 : 2 }))

    const result = await updateProfile(createFormData({ newUsername: 'renamed' }))

    expect(result.success).toBe(false)
    expect(mockRename).not.toHaveBeenCalled()
    expect(mockWriteJsonFile).not.toHaveBeenCalled()
  })

  it('moves both folders for a plain rename', async () => {
    actAs('member', [member, admin])
    mockFs.access.mockImplementation(async (dir: string) => {
      if (!String(dir).includes('member')) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
    })

    const result = await updateProfile(createFormData({ newUsername: 'renamed' }))

    expect(result.success).toBe(true)
    expect(movedFolders()).toEqual(['checklists', 'encryption', 'notes', 'notifications'])
    const [written] = mockWriteJsonFile.mock.calls.at(-1)!
    expect(written.map((user: { username: string }) => user.username)).toContain('renamed')
  })

  it('moves the folders back when the new name cannot be saved', async () => {
    actAs('member', [member, admin])
    const onDisk = new Set(['data/checklists/member', 'data/notes/member'])
    mockFs.access.mockImplementation(async (dir: string) => {
      if (!onDisk.has(String(dir))) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
    })
    mockRename.mockImplementation(async (from: string, to: string) => {
      onDisk.delete(from)
      onDisk.add(to)
    })
    mockWriteJsonFile.mockRejectedValue(new Error('disk full'))

    const result = await updateProfile(createFormData({ newUsername: 'renamed' }))

    expect(result.error).toBe('userHomeStuck')
    expect(Array.from(onDisk).sort()).toEqual(['data/checklists/member', 'data/notes/member'])
  })

  it('clears a legacy user that still has a folder of its own', async () => {
    actAs('admin', [admin, { username: '.legacy', passwordHash: 'hash', isAdmin: false }])

    const result = await deleteUser(createFormData({ username: '.legacy' }))

    expect(result.success).toBe(true)
    expect(mockDeleteDir).toHaveBeenCalledWith('data/checklists/.legacy')
    expect(mockDeleteDir).toHaveBeenCalledWith('data/notes/.legacy')
  })

  it('takes the keys and notifications away with the account', async () => {
    actAs('admin', [admin, member])

    await deleteUser(createFormData({ username: 'member' }))

    const cleared = mockFs.rm.mock.calls.map(([target]) => String(target))
    expect(cleared.some((target) => target.endsWith('data/encryption/member'))).toBe(true)
    expect(cleared).toContain('data/notifications/member.json')
  })

  it('refuses an SSO newcomer whose name only differs by capitals', async () => {
    mockReadJsonFile.mockResolvedValue([member, admin])

    expect((await ensureUser('MEMBER', false)).refusal).toBe('sso_username_taken')
    expect(mockWriteJsonFile).not.toHaveBeenCalled()
  })

  it('keeps the old name when a folder cannot be read', async () => {
    actAs('member', [member, admin])
    mockFs.access.mockImplementation(async (dir: string) => {
      if (String(dir).includes('member')) throw Object.assign(new Error('denied'), { code: 'EACCES' })
      throw Object.assign(new Error('missing'), { code: 'ENOENT' })
    })

    const result = await updateProfile(createFormData({ newUsername: 'renamed' }))

    expect(result.error).toBe('userHomeStuck')
    expect(mockRename).not.toHaveBeenCalled()
    expect(mockWriteJsonFile).not.toHaveBeenCalled()
  })

  it('says so when the checklists could not be put back after the notes refused to move', async () => {
    actAs('member', [member, admin])
    const onDisk = new Set(['data/checklists/member', 'data/notes/member'])
    mockFs.access.mockImplementation(async (dir: string) => {
      if (!onDisk.has(String(dir))) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
    })
    mockRename
      .mockImplementationOnce(async (from: string, to: string) => {
        onDisk.delete(from)
        onDisk.add(to)
      })
      .mockRejectedValueOnce(new Error('notes busy'))
      .mockRejectedValueOnce(new Error('checklists busy'))

    const result = await updateProfile(createFormData({ newUsername: 'renamed' }))

    expect(result.success).toBe(false)
    expect(result.error).toBe('userHomeSplit')
    expect(mockWriteJsonFile).not.toHaveBeenCalled()
  })

  it.each(TRAVERSALS)('refuses creating the user %s', async (username) => {
    actAs('admin', [admin])

    const result = await createUser(
      createFormData({ username, password: 'secret123', confirmPassword: 'secret123' })
    )

    expect(result.success).toBe(false)
    expect(mockWriteJsonFile).not.toHaveBeenCalled()
  })

  it.each(TRAVERSALS)('refuses provisioning the SSO or LDAP user %s', async (username) => {
    mockReadJsonFile.mockResolvedValue([admin])

    await expect(ensureUser(username, false)).rejects.toThrow()
    expect(mockWriteJsonFile).not.toHaveBeenCalled()
  })

  it('drops a poisoned record without deleting anybody else\'s folders', async () => {
    actAs('admin', [admin, { username: '../users', passwordHash: 'hash', isAdmin: false }])

    const result = await deleteUser(createFormData({ username: '../users' }))

    expect(result.success).toBe(true)
    expect(mockDeleteDir).not.toHaveBeenCalled()
    const [written] = mockWriteJsonFile.mock.calls.at(-1)!
    expect(written.map((user: { username: string }) => user.username)).toEqual(['admin'])
  })

  it('moves a legacy name that still has a folder of its own', async () => {
    actAs('.legacy', [admin, { username: '.legacy', passwordHash: 'hash', isAdmin: false }])
    mockFs.access.mockImplementation(async (dir: string) => {
      if (!String(dir).includes('.legacy')) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
    })

    const result = await updateProfile(createFormData({ newUsername: 'legacy' }))

    expect(result.success).toBe(true)
    expect(mockRename).toHaveBeenCalledWith('data/checklists/.legacy', 'data/checklists/legacy')
    expect(mockRename).toHaveBeenCalledWith('data/notes/.legacy', 'data/notes/legacy')
  })

  it('renames a poisoned record without touching the folder it points at', async () => {
    actAs('./admin', [admin, { username: './admin', passwordHash: 'hash', isAdmin: false }])

    const result = await updateProfile(createFormData({ newUsername: 'member' }))

    expect(result.success).toBe(true)
    expect(mockRename).not.toHaveBeenCalled()
  })
})

describe('Security: mode folders refuse unsafe owners', () => {
  it.each(TRAVERSALS)('throws for %s', async (username) => {
    const { getUserModeDir } = await vi.importActual<typeof import('@/app/_server/actions/file')>(
      '@/app/_server/actions/file'
    )
    const { Modes } = await import('@/app/_types/enums')

    await expect(getUserModeDir(Modes.NOTES, username)).rejects.toThrow()
  })
})

describe('Security: usernames stay plain names', () => {
  const ODD_NAMES = ['member:rwd', 'member,admin:rwd', ' member', 'member ']

  beforeEach(() => {
    resetAllMocks()
    mockWriteJsonFile.mockResolvedValue(undefined)
    mockRename.mockResolvedValue(undefined)
    mockFs.access.mockRejectedValue(Object.assign(new Error('missing'), { code: 'ENOENT' }))
  })

  it.each(ODD_NAMES)('refuses renaming yourself to %j', async (newUsername) => {
    actAs('member', [member, admin])

    const result = await updateProfile(createFormData({ newUsername }))

    expect(result.error).toBe('usernameUnshareable')
    expect(mockRename).not.toHaveBeenCalled()
    expect(mockWriteJsonFile).not.toHaveBeenCalled()
  })

  it.each(ODD_NAMES)('refuses creating the user %j', async (username) => {
    actAs('admin', [admin])

    const result = await createUser(
      createFormData({ username, password: 'secret123', confirmPassword: 'secret123' })
    )

    expect(result.success).toBe(false)
    expect(mockWriteJsonFile).not.toHaveBeenCalled()
  })

  it('refuses reserved names', async () => {
    actAs('member', [member, admin])

    const result = await updateProfile(createFormData({ newUsername: 'public' }))

    expect(result.error).toBe('usernameReserved')
    expect(mockWriteJsonFile).not.toHaveBeenCalled()
  })

  it.each([...ODD_NAMES, 'public'])('refuses provisioning a new SSO user called %j', async (username) => {
    mockReadJsonFile.mockResolvedValue([admin])

    const admission = await ensureUser(username, false, { issuer: 'https://idp', subject: 'sub-1' })

    expect(admission.refusal).toBe('sso_username_unshareable')
    expect(mockWriteJsonFile).not.toHaveBeenCalled()
  })

  it('ignores malformed grants', async () => {
    const { parseSharedWith } = await import('@/app/_utils/sharing-utils')

    expect(parseSharedWith('member:rwd:r, admin:r')?.users).toEqual({
      admin: { canRead: true, canEdit: false, canDelete: false },
    })
  })
})
