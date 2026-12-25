import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mockFs, mockLock, mockUnlock, resetAllMocks, createFormData } from '../setup'

const mockReadJsonFile = vi.fn()
const mockWriteJsonFile = vi.fn()
const mockGetSessionId = vi.fn()
const mockReadSessions = vi.fn()
const mockReadSessionMeta = vi.fn()
const mockLogUserEvent = vi.fn()
const mockLogAudit = vi.fn()
const mockRevokeGrants = vi.fn()
const mockBroadcast = vi.fn()
const mockSettleMfaSecret = vi.fn()
const mockDropSessions = vi.fn()

vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}))

vi.mock('@/app/_server/actions/ws/broadcast', () => ({
  broadcast: (...args: unknown[]) => mockBroadcast(...args),
}))

vi.mock('@/app/_server/actions/file', () => ({
  readJsonFile: (...args: any[]) => mockReadJsonFile(...args),
  writeJsonFile: (...args: any[]) => mockWriteJsonFile(...args),
}))

vi.mock('@/app/_server/actions/session/store', () => ({
  getSessionId: (...args: any[]) => mockGetSessionId(...args),
  readSessions: (...args: any[]) => mockReadSessions(...args),
  readSessionMeta: (...args: any[]) => mockReadSessionMeta(...args),
  removeAllSessionsForUser: (...args: unknown[]) => mockDropSessions(...args),
}))

vi.mock('@/app/_server/actions/mfa/secret', () => ({
  settleMfaSecret: (...args: unknown[]) => mockSettleMfaSecret(...args),
}))

vi.mock('@/app/_server/actions/share/rename', () => ({
  revokeGrants: (...args: any[]) => mockRevokeGrants(...args),
  renameGrants: vi.fn(),
}))

vi.mock('@/app/_server/actions/log', () => ({
  logUserEvent: (...args: any[]) => mockLogUserEvent(...args),
  logAudit: (...args: any[]) => mockLogAudit(...args),
}))

import {
  createUser,
  getCurrentUser,
  getPublicUser,
  hasUsers,
  updateProfile,
  updateUser,
  deleteUser,
  deleteAccount,
  getUsers,
  getUsersForAdmin,
  updateUserSettings,
} from '@/app/_server/actions/users'
import { ensureUser } from '@/app/_server/actions/users/ensure-user'
import { SsoRefusals } from '@/app/_consts/sso'
import { getCurrentUserRecord } from '@/app/_server/actions/users/records'
import { verifyPassword } from '@/app/_server/actions/auth/password'
import { createHash } from 'crypto'

const hashOf = (password: string): string =>
  createHash('sha256').update(password).digest('hex')

const SCRYPT_HASH = /^scrypt\$16384\$8\$1\$[^$]+\$[^$]+$/

describe('Users Actions', () => {
  beforeEach(() => {
    resetAllMocks()
    mockReadJsonFile.mockResolvedValue([])
    mockWriteJsonFile.mockResolvedValue(undefined)
    mockGetSessionId.mockResolvedValue('session-123')
    mockReadSessions.mockResolvedValue({ 'session-123': 'testuser' })
    mockReadSessionMeta.mockResolvedValue({})
    mockLogUserEvent.mockResolvedValue(undefined)
    mockLogAudit.mockResolvedValue(undefined)
    mockRevokeGrants.mockResolvedValue(0)
    mockFs.rm.mockResolvedValue(undefined)
    mockDropSessions.mockResolvedValue(true)
  })

  describe('createUser', () => {
    beforeEach(() => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'testuser', passwordHash: 'hash', isAdmin: true },
      ])
    })

    it('should return error when fields are missing', async () => {
      const formData = createFormData({
        username: 'newuser',
        password: '',
        confirmPassword: '',
      })

      const result = await createUser(formData)

      expect(result.success).toBe(false)
      expect(result.error).toBe('Username, password, and confirm password are required')
    })

    it('should return error when username is too short', async () => {
      const formData = createFormData({
        username: 'a',
        password: 'password123',
        confirmPassword: 'password123',
      })

      const result = await createUser(formData)

      expect(result.success).toBe(false)
      expect(result.error).toBe('Username must be at least 2 characters long')
    })

    it('should return error when password is too short', async () => {
      const formData = createFormData({
        username: 'newuser',
        password: '12345',
        confirmPassword: '12345',
      })

      const result = await createUser(formData)

      expect(result.success).toBe(false)
      expect(result.error).toBe('Password must be at least 6 characters long')
    })

    it('should return error when passwords do not match', async () => {
      const formData = createFormData({
        username: 'newuser',
        password: 'password123',
        confirmPassword: 'different',
      })

      const result = await createUser(formData)

      expect(result.success).toBe(false)
      expect(result.error).toBe('Passwords do not match')
    })

    it('should return error when username already exists', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'testuser', passwordHash: 'hash', isAdmin: true },
        { username: 'existinguser', passwordHash: 'hash', isAdmin: false },
      ])

      const formData = createFormData({
        username: 'existinguser',
        password: 'password123',
        confirmPassword: 'password123',
      })

      const result = await createUser(formData)

      expect(result.success).toBe(false)
      expect(result.error).toBe('usernameTaken')
    })

    it('should create user successfully', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'testuser', passwordHash: 'hash', isAdmin: true },
      ])

      const formData = createFormData({
        username: 'newuser',
        password: 'password123',
        confirmPassword: 'password123',
        isAdmin: 'false',
      })

      const result = await createUser(formData)

      expect(result.success).toBe(true)
      expect(result.data?.username).toBe('newuser')
      expect(result.data?.isAdmin).toBe(false)
      expect(result.data).not.toHaveProperty('passwordHash')
      expect(mockLogUserEvent).toHaveBeenCalledWith('user_created', 'newuser', true, { isAdmin: false })

      const [written] = mockWriteJsonFile.mock.calls[0]
      const saved = written.find((user: { username: string }) => user.username === 'newuser')
      expect(saved.passwordHash).toMatch(SCRYPT_HASH)
      expect(await verifyPassword('password123', saved.passwordHash)).toBe(true)
    })

    it('should create admin user when specified', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'testuser', passwordHash: 'hash', isAdmin: true },
      ])

      const formData = createFormData({
        username: 'adminuser',
        password: 'password123',
        confirmPassword: 'password123',
        isAdmin: 'true',
      })

      const result = await createUser(formData)

      expect(result.success).toBe(true)
      expect(result.data?.isAdmin).toBe(true)
    })
  })

  describe('getPublicUser', () => {
    it('should return null when user not found', async () => {
      mockReadJsonFile.mockResolvedValue([])

      const result = await getPublicUser('nonexistent')

      expect(result).toBeNull()
    })

    it('should return public display fields when found', async () => {
      mockReadJsonFile.mockResolvedValue([
        {
          username: 'testuser',
          passwordHash: 'hash',
          isAdmin: true,
          isSuperAdmin: false,
          avatarUrl: '/uploads/avatar.png',
        },
      ])

      const result = await getPublicUser('testuser')

      expect(result).toEqual({
        username: 'testuser',
        isAdmin: true,
        isSuperAdmin: false,
        avatarUrl: '/uploads/avatar.png',
      })
    })

    it('keeps admin flags from strangers', async () => {
      mockReadSessions.mockResolvedValue({})
      mockReadJsonFile.mockResolvedValue([{ username: 'boss', isAdmin: true, isSuperAdmin: true, avatarUrl: '/a.png' }])

      expect(await getPublicUser('boss')).toEqual({ username: 'boss', avatarUrl: '/a.png' })
    })

    it('should never expose credentials or mfa secrets', async () => {
      mockReadJsonFile.mockResolvedValue([
        {
          username: 'victim',
          passwordHash: 'victim_hash',
          apiKey: 'victim_api_key',
          mfaSecret: 'victim_mfa_secret',
          mfaRecoveryCode: 'victim_recovery_code',
          lastLogin: '2024-01-01',
          isAdmin: false,
        },
      ])

      const result = await getPublicUser('victim')

      expect(result).not.toBeNull()
      expect(result).not.toHaveProperty('passwordHash')
      expect(result).not.toHaveProperty('apiKey')
      expect(result).not.toHaveProperty('mfaSecret')
      expect(result).not.toHaveProperty('mfaRecoveryCode')
      expect(result).not.toHaveProperty('lastLogin')
      expect(JSON.stringify(result)).not.toContain('victim_hash')
      expect(JSON.stringify(result)).not.toContain('victim_api_key')
      expect(JSON.stringify(result)).not.toContain('victim_mfa_secret')
      expect(JSON.stringify(result)).not.toContain('victim_recovery_code')
    })
  })

  describe('getCurrentUser', () => {
    const sessionRecord = {
      username: 'testuser',
      passwordHash: 'session_hash',
      apiKey: 'session_api_key',
      mfaSecret: 'session_mfa_secret',
      mfaRecoveryCode: 'session_recovery_code',
      lastLogin: '2024-01-01',
      isAdmin: true,
      preferredTheme: 'dark',
    }

    it('should return the session user without credentials or mfa secrets', async () => {
      mockReadJsonFile.mockResolvedValue([sessionRecord])

      const result = await getCurrentUser()

      expect(result?.username).toBe('testuser')
      expect(result?.isAdmin).toBe(true)
      expect(result?.preferredTheme).toBe('dark')
      expect(result).not.toHaveProperty('passwordHash')
      expect(result).not.toHaveProperty('apiKey')
      expect(result).not.toHaveProperty('mfaSecret')
      expect(result).not.toHaveProperty('mfaRecoveryCode')
      expect(result).not.toHaveProperty('lastLogin')
    })

    it('should not hand back the stored record itself', async () => {
      mockReadJsonFile.mockResolvedValue([sessionRecord])

      const result = await getCurrentUser()

      expect(result).not.toBe(sessionRecord)
      expect(sessionRecord.passwordHash).toBe('session_hash')
    })

    it('getCurrentUserRecord should keep secrets available server side', async () => {
      mockReadJsonFile.mockResolvedValue([sessionRecord])

      const record = await getCurrentUserRecord()

      expect(record?.passwordHash).toBe('session_hash')
      expect(record?.apiKey).toBe('session_api_key')
      expect(record?.mfaSecret).toBe('session_mfa_secret')
      expect(record?.mfaRecoveryCode).toBe('session_recovery_code')
    })

    it('getCurrentUserRecord should reject a session idle for more than 30 days', async () => {
      mockReadJsonFile.mockResolvedValue([sessionRecord])
      mockReadSessionMeta.mockResolvedValue({
        'session-123': {
          id: 'session-123',
          username: 'testuser',
          createdAt: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString(),
          lastActivity: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString(),
          loginType: 'local',
        },
      })

      expect(await getCurrentUserRecord()).toBeNull()
    })

    it('getCurrentUserRecord should keep an old session that is still in use', async () => {
      mockReadJsonFile.mockResolvedValue([sessionRecord])
      mockReadSessionMeta.mockResolvedValue({
        'session-123': {
          id: 'session-123',
          username: 'testuser',
          createdAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString(),
          lastActivity: new Date().toISOString(),
          loginType: 'local',
        },
      })

      expect((await getCurrentUserRecord())?.username).toBe('testuser')
    })

    it('getCurrentUserRecord should refuse a pending-mfa session', async () => {
      mockReadJsonFile.mockResolvedValue([sessionRecord])
      mockReadSessionMeta.mockResolvedValue({
        'session-123': {
          id: 'session-123',
          username: 'testuser',
          createdAt: new Date().toISOString(),
          lastActivity: new Date().toISOString(),
          loginType: 'pending-mfa',
        },
      })

      expect(await getCurrentUserRecord()).toBeNull()
    })

    it('getCurrentUserRecord should keep a legacy session whose meta has no dates', async () => {
      mockReadJsonFile.mockResolvedValue([sessionRecord])
      mockReadSessionMeta.mockResolvedValue({
        'session-123': { id: 'session-123', username: 'testuser' },
      })

      expect((await getCurrentUserRecord())?.username).toBe('testuser')
    })
  })

  describe('credential dependent flows', () => {
    const passwordRecord = {
      username: 'testuser',
      passwordHash: hashOf('correct-horse'),
      isAdmin: false,
    }

    it('updateProfile should reject a wrong current password', async () => {
      mockReadJsonFile.mockResolvedValue([passwordRecord])

      const result = await updateProfile(
        createFormData({
          newUsername: 'testuser',
          currentPassword: 'wrong-password',
          newPassword: 'brand-new-password',
        })
      )

      expect(result.success).toBe(false)
      expect(result.error).toBe('Current password is incorrect')
      expect(mockWriteJsonFile).not.toHaveBeenCalled()
    })

    it('updateProfile should accept the correct current password', async () => {
      mockReadJsonFile.mockResolvedValue([passwordRecord])

      const result = await updateProfile(
        createFormData({
          newUsername: 'testuser',
          currentPassword: 'correct-horse',
          newPassword: 'brand-new-password',
        })
      )

      expect(result.success).toBe(true)

      const [written] = mockWriteJsonFile.mock.calls[0]
      expect(written[0].passwordHash).toMatch(SCRYPT_HASH)
      expect(await verifyPassword('brand-new-password', written[0].passwordHash)).toBe(true)
    })

    it('updateProfile moves the MFA secret off the old password hash before replacing it', async () => {
      const mfaRecord = { ...passwordRecord, mfaEnabled: true, mfaSecret: '{"salt":"old"}' }
      mockReadJsonFile.mockResolvedValue([mfaRecord])
      mockSettleMfaSecret.mockResolvedValue('{"v":2}')

      const result = await updateProfile(
        createFormData({
          newUsername: 'testuser',
          currentPassword: 'correct-horse',
          newPassword: 'brand-new-password',
        })
      )

      expect(result.success).toBe(true)
      expect(mockSettleMfaSecret).toHaveBeenCalledWith(
        expect.objectContaining({ passwordHash: hashOf('correct-horse'), mfaSecret: '{"salt":"old"}' })
      )
      const [written] = mockWriteJsonFile.mock.calls[0]
      expect(written[0]).toMatchObject({ mfaSecret: '{"v":2}', mfaEnabled: true })
      expect(await verifyPassword('brand-new-password', written[0].passwordHash)).toBe(true)
    })

    it('updateUser stores an admin reset as scrypt and settles the MFA secret first', async () => {
      const alice = {
        username: 'alice',
        passwordHash: hashOf('old-password'),
        isAdmin: false,
        mfaEnabled: true,
        mfaSecret: '{"salt":"old"}',
      }
      mockReadJsonFile.mockResolvedValue([
        { username: 'testuser', passwordHash: 'hash', isAdmin: true },
        alice,
      ])
      mockSettleMfaSecret.mockResolvedValue('{"v":2}')

      const result = await updateUser(
        createFormData({
          username: 'alice',
          newUsername: 'alice',
          password: 'reset-password',
          isAdmin: 'false',
        })
      )

      expect(result.success).toBe(true)
      expect(mockSettleMfaSecret).toHaveBeenCalledWith(
        expect.objectContaining({ passwordHash: hashOf('old-password'), mfaSecret: '{"salt":"old"}' })
      )
      const [written] = mockWriteJsonFile.mock.calls[0]
      const saved = written.find((user: { username: string }) => user.username === 'alice')
      expect(saved).toMatchObject({ mfaSecret: '{"v":2}', mfaEnabled: true })
      expect(saved.passwordHash).toMatch(SCRYPT_HASH)
      expect(await verifyPassword('reset-password', saved.passwordHash)).toBe(true)
    })

    it('updateProfile signs out the other browsers after a password change', async () => {
      mockReadJsonFile.mockResolvedValue([passwordRecord])

      await updateProfile(
        createFormData({
          newUsername: 'testuser',
          currentPassword: 'correct-horse',
          newPassword: 'brand-new-password',
        })
      )

      expect(mockDropSessions.mock.calls).toEqual([['testuser', 'session-123']])
    })

    it('updateProfile says so when the other browsers stay signed in', async () => {
      mockReadJsonFile.mockImplementation(async () => [{ ...passwordRecord }])
      const change = () =>
        updateProfile(
          createFormData({
            newUsername: 'testuser',
            currentPassword: 'correct-horse',
            newPassword: 'brand-new-password',
          })
        )

      expect(await change()).toEqual({ success: true, data: null })

      mockDropSessions.mockResolvedValue(false)
      expect(await change()).toEqual({ success: true, data: null, warning: 'othersStillSignedIn' })
    })

    it('updateUser tells the admin when the person stays signed in', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'testuser', passwordHash: 'hash', isAdmin: true },
        { username: 'alice', passwordHash: hashOf('old-password'), isAdmin: false },
      ])
      mockDropSessions.mockResolvedValue(false)

      const result = await updateUser(
        createFormData({ username: 'alice', newUsername: 'alice', password: 'reset-password', isAdmin: 'false' })
      )

      expect(result).toMatchObject({ success: true, warning: 'userStillSignedIn' })
      expect(result).not.toHaveProperty('stillSignedIn')
    })

    it('updateUser counts an admin as made by hand once the box was changed', async () => {
      let stored = [
        { username: 'testuser', passwordHash: 'hash', isAdmin: true },
        { username: 'alice', passwordHash: '', isAdmin: true, isSsoAdmin: true },
      ]
      mockReadJsonFile.mockImplementation(async () => structuredClone(stored))
      mockWriteJsonFile.mockImplementation(async (users) => {
        stored = JSON.parse(JSON.stringify(users))
      })
      const save = async (isAdmin: string) => {
        await updateUser(createFormData({ username: 'alice', newUsername: 'alice', isAdmin }))
        return stored[1]
      }

      expect(await save('true')).toMatchObject({ isAdmin: true, isSsoAdmin: true })
      expect(await save('false')).toEqual({ username: 'alice', passwordHash: '', isAdmin: false })
      expect(await save('true')).toEqual({ username: 'alice', passwordHash: '', isAdmin: true })
    })

    it('nobody can note themselves as an SSO admin', async () => {
      mockReadJsonFile.mockResolvedValue([{ ...passwordRecord }])

      await updateUserSettings({ isSsoAdmin: true, isAdmin: true })

      const written = mockWriteJsonFile.mock.calls.flatMap(([users]) => users)
      written.forEach((user) => expect(user).toMatchObject({ isAdmin: false }))
      written.forEach((user) => expect(user).not.toHaveProperty('isSsoAdmin'))
    })

    it('updateProfile signs out every browser after a rename', async () => {
      mockReadJsonFile.mockResolvedValue([passwordRecord])
      mockFs.access.mockRejectedValue(Object.assign(new Error('missing'), { code: 'ENOENT' }))

      const result = await updateProfile(createFormData({ newUsername: 'renamed' }))

      expect(result.success).toBe(true)
      expect(mockDropSessions.mock.calls).toEqual([['testuser']])
    })

    it('updateProfile keeps everyone signed in when only the avatar changes', async () => {
      mockReadJsonFile.mockResolvedValue([passwordRecord])

      await updateProfile(createFormData({ newUsername: 'testuser', avatarUrl: '' }))

      expect(mockDropSessions).not.toHaveBeenCalled()
    })

    it('updateProfile leaves the MFA secret alone when the password stays the same', async () => {
      const mfaRecord = { ...passwordRecord, mfaEnabled: true, mfaSecret: '{"salt":"old"}' }
      mockReadJsonFile.mockResolvedValue([mfaRecord])

      await updateProfile(createFormData({ newUsername: 'testuser', avatarUrl: '' }))

      expect(mockSettleMfaSecret).not.toHaveBeenCalled()
    })

    it('deleteAccount should reject a wrong confirmation password', async () => {
      mockReadJsonFile.mockResolvedValue([passwordRecord])

      const result = await deleteAccount(
        createFormData({ confirmPassword: 'wrong-password' })
      )

      expect(result.success).toBe(false)
      expect(result.error).toBe('Incorrect password')
    })

    it('deleteAccount should accept the correct confirmation password', async () => {
      mockReadJsonFile.mockResolvedValue([
        passwordRecord,
        { username: 'someoneelse', passwordHash: 'other', isAdmin: true },
      ])

      const result = await deleteAccount(
        createFormData({ confirmPassword: 'correct-horse' })
      )

      expect(result.success).toBe(true)
      expect(mockWriteJsonFile).toHaveBeenCalled()
      expect(mockRevokeGrants).toHaveBeenCalledWith('testuser')
    })
  })

  describe('hasUsers', () => {
    it('should return false when no users exist', async () => {
      mockReadJsonFile.mockResolvedValue([])

      const result = await hasUsers()

      expect(result).toBe(false)
    })

    it('should return true when users exist', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'testuser', passwordHash: 'hash', isAdmin: true },
      ])

      const result = await hasUsers()

      expect(result).toBe(true)
    })

    it('should return false on error', async () => {
      mockReadJsonFile.mockRejectedValue(new Error('Read error'))

      const result = await hasUsers()

      expect(result).toBe(false)
    })
  })

  describe('getUsers', () => {
    it('should return empty array when no users', async () => {
      mockReadJsonFile.mockResolvedValue([])

      const result = await getUsers()

      expect(result).toEqual([])
    })

    it('should return nothing without a session', async () => {
      mockGetSessionId.mockResolvedValue('')
      mockReadSessions.mockResolvedValue({})
      mockReadJsonFile.mockResolvedValue([
        { username: 'user1', passwordHash: 'secret', isAdmin: true },
      ])

      expect(await getUsers()).toEqual([])
    })

    it('should return users without password hash', async () => {
      mockGetSessionId.mockResolvedValue('sid')
      mockReadSessions.mockResolvedValue({ sid: 'user1' })
      mockReadJsonFile.mockResolvedValue([
        { username: 'user1', passwordHash: 'secret', isAdmin: true, isSuperAdmin: false, avatarUrl: '/avatar.png' },
        { username: 'user2', passwordHash: 'secret2', isAdmin: false, isSuperAdmin: false },
      ])

      const result = await getUsers()

      expect(result).toHaveLength(2)
      expect(result[0]).toEqual({
        username: 'user1',
        isAdmin: true,
        isSuperAdmin: false,
        avatarUrl: '/avatar.png',
      })
      expect(result[1]).toEqual({
        username: 'user2',
        isAdmin: false,
        isSuperAdmin: false,
        avatarUrl: undefined,
      })
    })
  })

  describe('getUsersForAdmin', () => {
    it('should return empty array when caller is not admin', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'regularuser', passwordHash: 'hash', isAdmin: false },
      ])
      mockReadSessions.mockResolvedValue({ 'session-123': 'regularuser' })

      const result = await getUsersForAdmin()

      expect(result).toEqual([])
    })

    it('should return sanitized users (no passwordHash/apiKey/mfaSecret) when caller is admin', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'adminuser', passwordHash: 'secret', isAdmin: true, isSuperAdmin: true, avatarUrl: '/admin.png' },
        { username: 'regularuser', passwordHash: 'secret2', isAdmin: false, isSuperAdmin: false, apiKey: 'ck_test', mfaSecret: 'totp-secret' },
      ])
      mockReadSessions.mockResolvedValue({ 'session-123': 'adminuser' })

      const result = await getUsersForAdmin()

      expect(result).toHaveLength(2)
      expect(result[0].username).toBe('adminuser')
      expect(result[0].isAdmin).toBe(true)
      expect(result[0]).not.toHaveProperty('passwordHash')
      expect(result[0]).not.toHaveProperty('apiKey')
      expect(result[0]).not.toHaveProperty('mfaSecret')
      expect(result[1].username).toBe('regularuser')
      expect(result[1].isAdmin).toBe(false)
      expect(result[1]).not.toHaveProperty('passwordHash')
      expect(result[1]).not.toHaveProperty('apiKey')
      expect(result[1]).not.toHaveProperty('mfaSecret')
    })

    it('should return empty array when users file is empty', async () => {
      mockReadJsonFile.mockResolvedValue([])
      mockReadSessions.mockResolvedValue({ 'session-123': 'adminuser' })

      const result = await getUsersForAdmin()

      expect(result).toEqual([])
    })
  })

  describe('deleteUser', () => {
    it('should return error when not admin', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'regularuser', passwordHash: 'hash', isAdmin: false },
      ])
      mockReadSessions.mockResolvedValue({ 'session-123': 'regularuser' })

      const formData = createFormData({
        username: 'targetuser',
      })

      const result = await deleteUser(formData)

      expect(result.success).toBe(false)
      expect(result.error).toBe('Unauthorized: Admin access required')
    })

    it('should return error when username not provided', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'adminuser', passwordHash: 'hash', isAdmin: true },
      ])
      mockReadSessions.mockResolvedValue({ 'session-123': 'adminuser' })

      const formData = createFormData({})

      const result = await deleteUser(formData)

      expect(result.success).toBe(false)
      expect(result.error).toBe('Username is required')
    })

    it('should not delete super admin', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'adminuser', passwordHash: 'hash', isAdmin: true },
        { username: 'superadmin', passwordHash: 'hash', isAdmin: true, isSuperAdmin: true },
      ])
      mockReadSessions.mockResolvedValue({ 'session-123': 'adminuser' })

      const formData = createFormData({
        username: 'superadmin',
      })

      const result = await deleteUser(formData)

      expect(result.success).toBe(false)
      expect(result.error).toBe('Cannot delete the super admin (system owner)')
      expect(mockRevokeGrants).not.toHaveBeenCalled()
    })

    it('should revoke every share granted to the deleted user and drop their record', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'adminuser', passwordHash: 'hash', isAdmin: true },
        { username: 'leaver', passwordHash: 'hash', isAdmin: false },
      ])
      mockReadSessions.mockResolvedValue({ 'session-123': 'adminuser' })

      const result = await deleteUser(createFormData({ username: 'leaver' }))

      expect(result.success).toBe(true)
      expect(mockRevokeGrants).toHaveBeenCalledWith('leaver')
      expect(mockLock).toHaveBeenCalled()

      const [written] = mockWriteJsonFile.mock.calls.at(-1)!
      expect(written.map((user: { username: string }) => user.username)).toEqual(['adminuser'])
    })
  })

  describe('ensureUser()', () => {
    beforeEach(() => {
      mockFs.mkdir.mockResolvedValue(undefined)
      mockFs.writeFile.mockResolvedValue(undefined)
      mockLock.mockResolvedValue(undefined)
      mockUnlock.mockResolvedValue(undefined)
    })

    it('creates the first user as both admin and superAdmin', async () => {
      mockReadJsonFile.mockResolvedValue([])
      await ensureUser('alice', false)
      const written = mockWriteJsonFile.mock.calls[0][0]
      expect(written).toHaveLength(1)
      expect(written[0]).toMatchObject({ username: 'alice', isAdmin: true, isSuperAdmin: true })
    })

    it('creates a subsequent user with isAdmin=false when false is passed', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'existing', passwordHash: '', isAdmin: true, isSuperAdmin: true },
      ])
      await ensureUser('bob', false)
      const written = mockWriteJsonFile.mock.calls[0][0]
      const bob = written.find((u: any) => u.username === 'bob')
      expect(bob).toBeDefined()
      expect(bob.isAdmin).toBe(false)
      expect(bob.isSuperAdmin).toBeUndefined()
    })

    it('creates a subsequent user with isAdmin=true when true is passed', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'existing', passwordHash: '', isAdmin: true, isSuperAdmin: true },
      ])
      await ensureUser('bob', true)
      const written = mockWriteJsonFile.mock.calls[0][0]
      const bob = written.find((u: any) => u.username === 'bob')
      expect(bob.isAdmin).toBe(true)
    })

    it('promotes an existing non-admin user to admin when isAdmin=true', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'existing', passwordHash: '', isAdmin: true, isSuperAdmin: true },
        { username: 'alice', passwordHash: '', isAdmin: false },
      ])
      await ensureUser('alice', true)
      const written = mockWriteJsonFile.mock.calls[0][0]
      const alice = written.find((u: any) => u.username === 'alice')
      expect(alice.isAdmin).toBe(true)
    })

    it('does NOT demote an existing admin user when isAdmin=false', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'alice', passwordHash: '', isAdmin: true },
      ])
      await ensureUser('alice', false)
      const written = mockWriteJsonFile.mock.calls[0][0]
      const alice = written.find((u: any) => u.username === 'alice')
      expect(alice.isAdmin).toBe(true)
    })

    it('does not create a duplicate entry if called with an existing username', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'alice', passwordHash: '', isAdmin: false },
      ])
      await ensureUser('alice', false)
      const written = mockWriteJsonFile.mock.calls[0][0]
      expect(written.filter((u: any) => u.username === 'alice')).toHaveLength(1)
    })

    it('refuses to overwrite a users file it cannot read', async () => {
      mockReadJsonFile.mockResolvedValue(null)
      await expect(ensureUser('alice', false)).rejects.toThrow()
      expect(mockWriteJsonFile).not.toHaveBeenCalled()
    })

    it('creates the checklist and notes directories for the user', async () => {
      mockReadJsonFile.mockResolvedValue([])
      await ensureUser('alice', false)
      const mkdirPaths = mockFs.mkdir.mock.calls.map((c: any[]) => c[0] as string)
      expect(mkdirPaths.some((p) => p.includes('checklists') && p.includes('alice'))).toBe(true)
      expect(mkdirPaths.some((p) => p.includes('notes') && p.includes('alice'))).toBe(true)
    })

    const IDP = 'https://idp.test'
    const savedAs = (name: string) =>
      mockWriteJsonFile.mock.calls[0][0].find((user: { username: string }) => user.username === name)
    const owner = { username: 'existing', passwordHash: '', isAdmin: true, isSuperAdmin: true }
    const homesMade = () =>
      mockFs.mkdir.mock.calls
        .map((call: string[]) => call[0])
        .filter((dir: string) => dir.includes('notes') || dir.includes('checklists'))

    it('stores the OIDC binding on a newly created user', async () => {
      mockReadJsonFile.mockResolvedValue([owner])
      await expect(ensureUser('bob', false, { issuer: IDP, subject: 'sub-bob' })).resolves.toEqual({ username: 'bob' })
      expect(savedAs('bob')).toMatchObject({ ssoIssuer: IDP, ssoSubject: 'sub-bob' })
    })

    it('stores the OIDC binding on the first user', async () => {
      mockReadJsonFile.mockResolvedValue([])
      await ensureUser('alice', false, { issuer: IDP, subject: 'sub-alice' })
      expect(savedAs('alice')).toMatchObject({
        isAdmin: true,
        isSuperAdmin: true,
        ssoIssuer: IDP,
        ssoSubject: 'sub-alice',
      })
    })

    it('binds a legacy unbound user on first sign in and may then promote them', async () => {
      mockReadJsonFile.mockResolvedValue([owner, { username: 'alice', passwordHash: '', isAdmin: false }])
      await ensureUser('alice', true, { issuer: IDP, subject: 'sub-alice' })
      expect(savedAs('alice')).toMatchObject({ isAdmin: true, ssoIssuer: IDP, ssoSubject: 'sub-alice' })
    })

    it('refuses a colliding username bound to a different sub and does not promote it', async () => {
      mockReadJsonFile.mockResolvedValue([
        owner,
        { username: 'alice', passwordHash: '', isAdmin: false, ssoIssuer: IDP, ssoSubject: 'sub-real-alice' },
      ])
      await expect(ensureUser('alice', true, { issuer: IDP, subject: 'sub-impostor' })).resolves.toEqual({
        username: 'alice',
        refusal: SsoRefusals.MISMATCH,
      })
      expect(mockWriteJsonFile).not.toHaveBeenCalled()
    })

    it('follows an issuer rotation to the new provider', async () => {
      mockReadJsonFile.mockResolvedValue([
        owner,
        { username: 'alice', passwordHash: '', isAdmin: false, ssoIssuer: 'https://other-idp.test', ssoSubject: 'old-sub' },
      ])
      await expect(ensureUser('alice', false, { issuer: IDP, subject: 'sub-alice' })).resolves.toEqual({ username: 'alice' })
      expect(savedAs('alice')).toMatchObject({ ssoIssuer: IDP, ssoSubject: 'sub-alice' })
    })

    it('signs a bound user in under their jotty name when the claims name somebody else', async () => {
      mockReadJsonFile.mockResolvedValue([
        owner,
        { username: 'alice.renamed', passwordHash: '', isAdmin: false, ssoIssuer: IDP, ssoSubject: 'sub-alice' },
        { username: 'alice', passwordHash: '', isAdmin: false },
      ])
      await expect(ensureUser('alice', true, { issuer: IDP, subject: 'sub-alice' })).resolves.toEqual({
        username: 'alice.renamed',
      })
      expect(savedAs('alice.renamed')).toMatchObject({ isAdmin: true, ssoSubject: 'sub-alice' })
      expect(savedAs('alice')).toMatchObject({ isAdmin: false })
      expect(savedAs('alice').ssoSubject).toBeUndefined()
      expect(homesMade()).toHaveLength(2)
      expect(homesMade().every((dir: string) => dir.endsWith('alice.renamed'))).toBe(true)
    })

    it('refuses an identity bound to two accounts instead of picking one', async () => {
      mockReadJsonFile.mockResolvedValue([
        owner,
        { username: 'alice', passwordHash: '', isAdmin: false, ssoIssuer: IDP, ssoSubject: 'sub-alice' },
        { username: 'alice2', passwordHash: '', isAdmin: false, ssoIssuer: IDP, ssoSubject: 'sub-alice' },
      ])
      await expect(ensureUser('alice', true, { issuer: IDP, subject: 'sub-alice' })).resolves.toEqual({
        username: 'alice',
        refusal: SsoRefusals.CONFLICT,
      })
      expect(mockWriteJsonFile).not.toHaveBeenCalled()
      expect(homesMade()).toEqual([])
    })

    it('lets LDAP provision an account that carries an SSO binding', async () => {
      mockReadJsonFile.mockResolvedValue([
        owner,
        { username: 'alice', passwordHash: '', isAdmin: false, ssoIssuer: IDP, ssoSubject: 'sub-alice' },
      ])
      await expect(ensureUser('alice', true)).resolves.toEqual({ username: 'alice' })
      expect(savedAs('alice')).toMatchObject({ isAdmin: true, ssoIssuer: IDP, ssoSubject: 'sub-alice' })
    })
  })

  describe('updateUserSettings', () => {
    it('should return error when not authenticated', async () => {
      mockGetSessionId.mockResolvedValue(null)
      mockReadSessions.mockResolvedValue({})

      const result = await updateUserSettings({ preferredDateFormat: 'mm/dd/yyyy' })

      expect(result.success).toBe(false)
      expect(result.error).toBe('Not authenticated')
    })

    it('should update settings successfully', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'testuser', passwordHash: 'hash', isAdmin: false, preferredDateFormat: 'dd/mm/yyyy' },
      ])

      const result = await updateUserSettings({ preferredDateFormat: 'mm/dd/yyyy' })

      expect(result.success).toBe(true)
      expect(mockWriteJsonFile).toHaveBeenCalled()
      expect(mockLogAudit).toHaveBeenCalledWith(expect.objectContaining({
        level: 'INFO',
        action: 'user_settings_updated',
        success: true,
      }))
    })

    it('builds the new settings from the record it saves over', async () => {
      let locked = false
      mockLock.mockImplementation(async () => {
        locked = true
        return async () => {}
      })
      mockReadJsonFile.mockImplementation(async () => [
        {
          username: 'testuser',
          passwordHash: 'hash',
          isAdmin: false,
          encryptionSettings: locked
            ? { method: 'pgp', hasKeys: false, autoDecrypt: true }
            : { method: 'pgp', hasKeys: true, autoDecrypt: true, customKeyPath: '/srv/shared-keys' },
        },
      ])

      const result = await updateUserSettings({ encryptionSettings: { method: 'pgp', hasKeys: true, autoDecrypt: false } })

      expect(result.success).toBe(true)
      const [written] = mockWriteJsonFile.mock.calls.at(-1)!
      expect(written[0].encryptionSettings).toEqual({ method: 'pgp', hasKeys: true, autoDecrypt: false, customKeyPath: undefined })
      expect(mockLogAudit).toHaveBeenCalledWith(expect.objectContaining({
        action: 'user_settings_updated',
        metadata: expect.objectContaining({ settingsUpdated: { encryptionSettings: written[0].encryptionSettings } }),
      }))
    })

    it('should save where new checklist items go', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'testuser', passwordHash: 'hash', isAdmin: false, newItemInsertion: 'top' },
      ])

      const result = await updateUserSettings({ newItemInsertion: 'bottom' })

      expect(result.success).toBe(true)
      expect(result.data?.user.newItemInsertion).toBe('bottom')
    })

    it('should clamp the note font size before saving it', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'testuser', passwordHash: 'hash', isAdmin: false },
      ])

      const tooBig = await updateUserSettings({ notesFontSize: 400 })
      expect(tooBig.data?.user.notesFontSize).toBe(24)

      const sneaky = await updateUserSettings({ notesFontSize: '18px; color: red' as unknown as number })
      expect(sneaky.data?.user.notesFontSize).toBe(0)

      const reset = await updateUserSettings({ notesFontSize: 0 })
      expect(reset.data?.user.notesFontSize).toBe(0)
    })

    it('should return the updated user without credentials or mfa secrets', async () => {
      mockReadJsonFile.mockResolvedValue([
        {
          username: 'testuser',
          passwordHash: 'settings_hash',
          apiKey: 'settings_api_key',
          mfaSecret: 'settings_mfa_secret',
          mfaRecoveryCode: 'settings_recovery_code',
          ssoIssuer: 'https://idp.test',
          ssoSubject: 'sub-testuser',
          lastLogin: '2024-01-01',
          isAdmin: false,
          preferredDateFormat: 'dd/mm/yyyy',
        },
      ])

      const result = await updateUserSettings({ preferredDateFormat: 'mm/dd/yyyy' })

      expect(result.success).toBe(true)
      expect(result.data?.user.preferredDateFormat).toBe('mm/dd/yyyy')
      expect(result.data?.user).not.toHaveProperty('passwordHash')
      expect(result.data?.user).not.toHaveProperty('apiKey')
      expect(result.data?.user).not.toHaveProperty('mfaSecret')
      expect(result.data?.user).not.toHaveProperty('mfaRecoveryCode')
      expect(result.data?.user).not.toHaveProperty('ssoIssuer')
      expect(result.data?.user).not.toHaveProperty('ssoSubject')
      expect(result.data?.user).not.toHaveProperty('lastLogin')
    })

    it('should ignore privilege fields sent by the caller', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'testuser', passwordHash: 'hash', isAdmin: false, preferredTheme: 'light' },
      ])

      const result = await updateUserSettings({
        preferredTheme: 'dark',
        isAdmin: true,
        isSuperAdmin: true,
      } as any)

      expect(result.success).toBe(true)

      const written = mockWriteJsonFile.mock.calls.at(-1)?.[0]
      expect(written[0].isAdmin).toBe(false)
      expect(written[0].isSuperAdmin).toBeUndefined()
      expect(written[0].preferredTheme).toBe('dark')
      expect(result.data?.user.isAdmin).toBe(false)
    })

    it('should ignore credential fields sent by the caller', async () => {
      mockReadJsonFile.mockResolvedValue([
        {
          username: 'testuser',
          passwordHash: 'original_hash',
          apiKey: 'original_key',
          mfaEnabled: true,
          mfaSecret: 'original_secret',
          isAdmin: false,
        },
      ])

      const result = await updateUserSettings({
        passwordHash: 'attacker_hash',
        apiKey: 'attacker_key',
        mfaEnabled: false,
        mfaSecret: 'attacker_secret',
        username: 'admin',
      } as any)

      expect(result.success).toBe(true)

      const written = mockWriteJsonFile.mock.calls.at(-1)?.[0]
      expect(written[0].passwordHash).toBe('original_hash')
      expect(written[0].apiKey).toBe('original_key')
      expect(written[0].mfaEnabled).toBe(true)
      expect(written[0].mfaSecret).toBe('original_secret')
      expect(written[0].username).toBe('testuser')
    })

    it('should keep the stored custom key path when encryption settings change', async () => {
      mockReadJsonFile.mockResolvedValue([
        {
          username: 'testuser',
          passwordHash: 'hash',
          isAdmin: false,
          encryptionSettings: {
            method: 'pgp',
            hasKeys: true,
            autoDecrypt: true,
            customKeyPath: '/safe/path',
          },
        },
      ])

      const result = await updateUserSettings({
        encryptionSettings: {
          method: 'xchacha',
          hasKeys: true,
          autoDecrypt: false,
          customKeyPath: '/etc/passwd',
        },
      })

      expect(result.success).toBe(true)

      const written = mockWriteJsonFile.mock.calls.at(-1)?.[0]
      expect(written[0].encryptionSettings.customKeyPath).toBe('/safe/path')
      expect(written[0].encryptionSettings.method).toBe('xchacha')
      expect(written[0].encryptionSettings.autoDecrypt).toBe(false)
    })

    it('should clear an editable setting so it follows the default again', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'testuser', passwordHash: 'hash', isAdmin: false, handedness: 'left-handed', preferredBorderRadius: 1 },
      ])

      const result = await updateUserSettings({ handedness: null, preferredBorderRadius: null })

      expect(result.success).toBe(true)
      const written = mockWriteJsonFile.mock.calls.at(-1)?.[0]
      expect(written[0]).not.toHaveProperty('handedness')
      expect(written[0]).not.toHaveProperty('preferredBorderRadius')
      expect(result.data?.user).not.toHaveProperty('handedness')
      expect(mockLogAudit).toHaveBeenCalledWith(expect.objectContaining({
        action: 'user_settings_updated',
        metadata: expect.objectContaining({ settingsCleared: ['preferredBorderRadius', 'handedness'] }),
      }))
    })

    it('should refuse to clear a field that is not an editable setting', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'testuser', passwordHash: 'hash', isAdmin: true, apiKey: 'key', mfaSecret: 'secret' },
      ])

      await updateUserSettings({ isAdmin: null, passwordHash: null, apiKey: null, mfaSecret: null, username: null })

      const written = mockWriteJsonFile.mock.calls.at(-1)?.[0]
      expect(written[0]).toMatchObject({ username: 'testuser', passwordHash: 'hash', isAdmin: true, apiKey: 'key', mfaSecret: 'secret' })
      expect(mockLogAudit).toHaveBeenCalledWith(expect.objectContaining({
        action: 'user_settings_rejected',
        metadata: expect.objectContaining({
          rejected: ['isAdmin', 'passwordHash', 'apiKey', 'mfaSecret', 'username'],
        }),
      }))
    })

    it('should not let null wipe encryption settings', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'testuser', passwordHash: 'hash', isAdmin: false, encryptionSettings: { method: 'pgp', hasKeys: true, autoDecrypt: true } },
      ])

      await updateUserSettings({ encryptionSettings: null })

      const written = mockWriteJsonFile.mock.calls.at(-1)?.[0]
      expect(written[0].encryptionSettings).toEqual({ method: 'pgp', hasKeys: true, autoDecrypt: true })
    })

    it('should keep validating values next to a cleared field', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'testuser', passwordHash: 'hash', isAdmin: false, browseViewMode: 'list', preferredBorderRadius: 1 },
      ])

      const result = await updateUserSettings({
        browseViewMode: 'carousel' as never,
        preferredBorderRadius: 'huge' as never,
        notesFontSize: 400,
        handedness: null,
      })

      const written = mockWriteJsonFile.mock.calls.at(-1)?.[0]
      expect(written[0].browseViewMode).toBe('list')
      expect(written[0].preferredBorderRadius).toBe(1)
      expect(written[0].notesFontSize).toBe(24)
      expect(result.data?.user.notesFontSize).toBe(24)
    })

    it('should keep reading old records that store explicit default values', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'testuser', passwordHash: 'hash', isAdmin: false, notesFontSize: 0, kanbanColumnWidth: 0, landingPage: 'checklists' },
      ])

      const result = await updateUserSettings({ handedness: 'left-handed' })

      expect(result.data?.user).toMatchObject({ notesFontSize: 0, kanbanColumnWidth: 0, landingPage: 'checklists', handedness: 'left-handed' })
    })

    it('should broadcast a settings change only to the user who made it', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'testuser', passwordHash: 'hash', isAdmin: false },
      ])

      await updateUserSettings({ handedness: 'left-handed' })

      expect(mockBroadcast).toHaveBeenCalledWith(expect.objectContaining({
        type: 'settings',
        recipient: 'testuser',
      }))
    })

    it('should audit rejected fields', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'testuser', passwordHash: 'hash', isAdmin: false },
      ])

      await updateUserSettings({ isAdmin: true } as any)

      expect(mockLogAudit).toHaveBeenCalledWith(expect.objectContaining({
        action: 'user_settings_rejected',
        success: false,
        metadata: expect.objectContaining({ rejected: ['isAdmin'] }),
      }))
    })
  })
})
