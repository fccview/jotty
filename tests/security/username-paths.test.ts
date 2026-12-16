import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mockFs, resetAllMocks, createFormData } from '../setup'

const mockReadJsonFile = vi.fn()
const mockWriteJsonFile = vi.fn()
const mockRename = vi.fn()
const mockDeleteDir = vi.fn()
const mockSessions = vi.fn()

vi.mock('@/app/_server/actions/file', () => ({
  readJsonFile: (...args: unknown[]) => mockReadJsonFile(...args),
  writeJsonFile: (...args: unknown[]) => mockWriteJsonFile(...args),
  serverRenamePath: (...args: unknown[]) => mockRename(...args),
  serverDeleteDir: (...args: unknown[]) => mockDeleteDir(...args),
}))

vi.mock('@/app/_server/actions/session/store', () => ({
  getSessionId: vi.fn().mockResolvedValue('session-123'),
  readSessions: (...args: unknown[]) => mockSessions(...args),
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

    expect(result.error).toBe('Username already exists')
    expect(mockWriteJsonFile).not.toHaveBeenCalled()
  })

  it('still lets you change the case of your own name', async () => {
    actAs('member', [member, admin])

    const result = await updateProfile(createFormData({ newUsername: 'Member' }))

    expect(result.success).toBe(true)
  })

  it('keeps the old name when a folder already sits at the new one', async () => {
    actAs('member', [member, admin])
    mockFs.access.mockResolvedValue(undefined)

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
    expect(mockRename).toHaveBeenCalledTimes(2)
    const [written] = mockWriteJsonFile.mock.calls.at(-1)!
    expect(written.map((user: { username: string }) => user.username)).toContain('renamed')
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
