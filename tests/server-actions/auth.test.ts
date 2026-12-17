import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  mockCookies,
  mockRedirect,
  mockFs,
  mockLock,
  mockUnlock,
  resetAllMocks,
  createFormData,
} from '../setup'

vi.mock('@/app/_server/actions/session/store', async (importOriginal) => ({
  isPendingMfaLive: (await importOriginal<typeof import('@/app/_server/actions/session/store')>()).isPendingMfaLive,
  createSession: vi.fn().mockResolvedValue(undefined),
  readSessionData: vi.fn().mockResolvedValue({}),
  readSessions: vi.fn().mockResolvedValue({}),
  removeSession: vi.fn().mockResolvedValue(undefined),
  swapSession: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/app/_server/actions/file', () => ({
  ensureCorDirsAndFiles: vi.fn().mockResolvedValue(undefined),
  ensureDir: vi.fn().mockResolvedValue(undefined),
  readJsonFile: vi.fn(),
  writeJsonFile: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/app/_server/actions/log', () => ({
  logAuthEvent: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/app/_server/actions/users', () => ({
  getUsername: vi.fn().mockResolvedValue('testuser'),
}))

vi.mock('@/app/_server/actions/users/ensure-user', () => ({
  ensureUser: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/app/_server/actions/auth/ldap', () => ({
  ldapLogin: vi.fn(),
}))

import { register, login, logout, verifyMfaLogin } from '@/app/_server/actions/auth'
import { readJsonFile, writeJsonFile } from '@/app/_server/actions/file'
import { readSessions, readSessionData, createSession } from '@/app/_server/actions/session/store'
import { MFA_PENDING_TTL_SECONDS } from '@/app/_consts/sessions'
import { createHash } from 'crypto'
import { ensureUser } from '@/app/_server/actions/users/ensure-user'
import { ldapLogin } from '@/app/_server/actions/auth/ldap'

const mockReadJsonFile = readJsonFile as ReturnType<typeof vi.fn>
const mockWriteJsonFile = writeJsonFile as ReturnType<typeof vi.fn>
const mockReadSessions = readSessions as ReturnType<typeof vi.fn>
const mockCreateSession = createSession as ReturnType<typeof vi.fn>
const mockReadSessionData = readSessionData as ReturnType<typeof vi.fn>
const mockEnsureUser = ensureUser as ReturnType<typeof vi.fn>
const mockLdapLogin = ldapLogin as ReturnType<typeof vi.fn>

describe('Auth Actions', () => {
  beforeEach(() => {
    resetAllMocks()
    mockReadJsonFile.mockResolvedValue([])
    mockReadSessions.mockResolvedValue({})
    mockLock.mockResolvedValue(undefined)
    mockUnlock.mockResolvedValue(undefined)
    mockFs.mkdir.mockResolvedValue(undefined)
  })

  describe('register', () => {
    it('should return error when fields are missing', async () => {
      const formData = createFormData({
        username: 'testuser',
        password: '',
        confirmPassword: '',
      })

      const result = await register(formData)

      expect(result).toEqual({ error: 'All fields are required' })
    })

    it('should return error when passwords do not match', async () => {
      const formData = createFormData({
        username: 'testuser',
        password: 'password123',
        confirmPassword: 'different',
      })

      const result = await register(formData)

      expect(result).toEqual({ error: 'Passwords do not match' })
    })

    it('should reject registration when users already exist', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'testuser', passwordHash: 'hash', isAdmin: true },
      ])

      const formData = createFormData({
        username: 'testuser',
        password: 'password123',
        confirmPassword: 'password123',
      })

      const result = await register(formData)

      expect(result).toEqual({ error: 'Registration is closed. Contact an administrator to create an account.' })
    })

    it('should create first user as admin and super admin', async () => {
      mockReadJsonFile.mockResolvedValue([])
      mockFs.mkdir.mockResolvedValue(undefined)

      const formData = createFormData({
        username: 'firstuser',
        password: 'password123',
        confirmPassword: 'password123',
      })

      try {
        await register(formData)
      } catch (e: any) {
        expect(e.message).toContain('REDIRECT:/')
      }

      expect(mockWriteJsonFile).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            username: 'firstuser',
            isAdmin: true,
            isSuperAdmin: true,
          }),
        ]),
        expect.any(String)
      )
    })

    it('should reject registration when users already exist (non-duplicate username)', async () => {
      mockReadJsonFile.mockResolvedValue([
        { username: 'existinguser', passwordHash: 'hash', isAdmin: true },
      ])

      const formData = createFormData({
        username: 'newuser',
        password: 'password123',
        confirmPassword: 'password123',
      })

      const result = await register(formData)

      expect(result).toEqual({ error: 'Registration is closed. Contact an administrator to create an account.' })
    })

    it('should set session cookie on successful registration', async () => {
      mockReadJsonFile.mockResolvedValue([])
      mockFs.mkdir.mockResolvedValue(undefined)

      const formData = createFormData({
        username: 'testuser',
        password: 'password123',
        confirmPassword: 'password123',
      })

      try {
        await register(formData)
      } catch (e: any) {
        expect(e.message).toContain('REDIRECT:/')
      }

      expect(mockCookies.set).toHaveBeenCalledWith(
        'session',
        expect.any(String),
        expect.objectContaining({
          httpOnly: true,
          path: '/',
        })
      )
    })
  })

  describe('login', () => {
    const existingUser = {
      username: 'testuser',
      passwordHash: '5e884898da28047d9169e11b6aeca1f0b7c3e4ea8f55c14e95d7d3d7d3d7d3d7',
      isAdmin: false,
    }

    beforeEach(() => {
      mockFs.readFile.mockResolvedValue(JSON.stringify([existingUser]))
    })

    it('should return error when fields are missing', async () => {
      const formData = createFormData({
        username: '',
        password: '',
      })

      const result = await login(formData)

      expect(result).toEqual({ error: 'Username and password are required' })
    })

    it('should return error for invalid credentials', async () => {
      mockReadJsonFile.mockResolvedValue([existingUser])

      const formData = createFormData({
        username: 'testuser',
        password: 'wrongpassword',
      })

      const result = await login(formData)

      expect(result).toHaveProperty('error')
      expect(mockLock).toHaveBeenCalled()
      expect(mockUnlock).toHaveBeenCalled()
    })

    it('should return error for non-existent user', async () => {
      mockReadJsonFile.mockResolvedValue([existingUser])

      const formData = createFormData({
        username: 'nonexistent',
        password: 'password123',
      })

      const result = await login(formData)

      expect(result).toEqual({ error: 'Invalid username or password' })
    })

    it('should acquire and release lock during login', async () => {
      mockReadJsonFile.mockResolvedValue([existingUser])

      const formData = createFormData({
        username: 'testuser',
        password: 'wrongpassword',
      })

      await login(formData)

      expect(mockLock).toHaveBeenCalled()
      expect(mockUnlock).toHaveBeenCalled()
    })

    it('should rehash a legacy sha256 password on successful login', async () => {
      const legacyUser = {
        username: 'testuser',
        passwordHash: createHash('sha256').update('password123').digest('hex'),
        isAdmin: false,
      }
      mockReadJsonFile.mockResolvedValue([legacyUser])

      const formData = createFormData({
        username: 'testuser',
        password: 'password123',
      })

      try {
        await login(formData)
      } catch (e: any) {
        expect(e.message).toContain('REDIRECT:/')
      }

      expect(mockWriteJsonFile).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            username: 'testuser',
            passwordHash: expect.stringMatching(/^scrypt\$[^$]+\$[^$]+$/),
          }),
        ]),
        expect.any(String)
      )
    })
  })

  describe('login() with AUTH_MODE=ldap', () => {
    const ldapUser = {
      username: 'alice',
      passwordHash: '',
      isAdmin: false,
      failedLoginAttempts: 0,
    }

    beforeEach(() => {
      process.env.AUTH_MODE = 'ldap'
      process.env.DISABLE_BRUTEFORCE_PROTECTION = 'true'
      mockReadJsonFile.mockResolvedValue([ldapUser])
    })

    afterEach(() => {
      delete process.env.AUTH_MODE
      delete process.env.DISABLE_BRUTEFORCE_PROTECTION
    })

    it('delegates to ldapLogin instead of checking the local password hash', async () => {
      mockLdapLogin.mockResolvedValue({ ok: true, username: 'alice', isAdmin: false })

      const formData = createFormData({ username: 'alice', password: 'secret' })
      try { await login(formData) } catch {}

      expect(mockLdapLogin).toHaveBeenCalledWith('alice', 'secret')
    })

    it('returns an error and does NOT call createSession on invalid_credentials', async () => {
      mockLdapLogin.mockResolvedValue({ ok: false, kind: 'invalid_credentials' })

      const formData = createFormData({ username: 'alice', password: 'wrong' })
      const result = await login(formData)

      expect(result).toMatchObject({ error: 'Invalid username or password' })
      expect(mockCreateSession).not.toHaveBeenCalled()
    })

    it('increments the brute-force counter on invalid_credentials when user exists', async () => {
      delete process.env.DISABLE_BRUTEFORCE_PROTECTION
      mockLdapLogin.mockResolvedValue({ ok: false, kind: 'invalid_credentials' })
      mockReadJsonFile.mockResolvedValue([{ ...ldapUser, failedLoginAttempts: 0 }])

      const formData = createFormData({ username: 'alice', password: 'wrong' })
      await login(formData)

      expect(mockWriteJsonFile).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({ failedLoginAttempts: 1 }),
        ]),
        expect.any(String)
      )
    })

    it('returns a generic error and does NOT increment the brute-force counter on connection_error', async () => {
      delete process.env.DISABLE_BRUTEFORCE_PROTECTION
      mockLdapLogin.mockResolvedValue({ ok: false, kind: 'connection_error' })

      const formData = createFormData({ username: 'alice', password: 'secret' })
      const result = await login(formData)

      expect(result).toMatchObject({ error: 'Authentication service unavailable' })
      expect(mockWriteJsonFile).not.toHaveBeenCalled()
    })

    it('redirects to /auth/login?error=unauthorized on unauthorized result', async () => {
      mockLdapLogin.mockResolvedValue({ ok: false, kind: 'unauthorized' })

      const formData = createFormData({ username: 'alice', password: 'secret' })
      try {
        await login(formData)
      } catch (e: any) {
        expect(e.message).toContain('REDIRECT:/auth/login?error=unauthorized')
      }
    })

    it('calls ensureUser with the username and isAdmin flag on success', async () => {
      mockLdapLogin.mockResolvedValue({ ok: true, username: 'alice', isAdmin: true })

      const formData = createFormData({ username: 'alice', password: 'secret' })
      try { await login(formData) } catch {}

      expect(mockEnsureUser).toHaveBeenCalledWith('alice', true)
    })

    it('calls createSession with loginType "ldap" on success', async () => {
      mockLdapLogin.mockResolvedValue({ ok: true, username: 'alice', isAdmin: false })

      const formData = createFormData({ username: 'alice', password: 'secret' })
      try { await login(formData) } catch {}

      expect(mockCreateSession).toHaveBeenCalledWith(
        expect.any(String),
        'alice',
        'ldap',
        expect.any(Boolean)
      )
    })

    it('sets the session cookie on success', async () => {
      mockLdapLogin.mockResolvedValue({ ok: true, username: 'alice', isAdmin: false })

      const formData = createFormData({ username: 'alice', password: 'secret' })
      try { await login(formData) } catch {}

      expect(mockCookies.set).toHaveBeenCalledWith(
        'session',
        expect.any(String),
        expect.objectContaining({ httpOnly: true, path: '/' })
      )
    })

    it('redirects to / on success', async () => {
      mockLdapLogin.mockResolvedValue({ ok: true, username: 'alice', isAdmin: false })

      const formData = createFormData({ username: 'alice', password: 'secret' })
      try {
        await login(formData)
      } catch (e: any) {
        expect(e.message).toContain('REDIRECT:/')
      }
    })

    it('still applies the brute-force lockout check before contacting LDAP', async () => {
      delete process.env.DISABLE_BRUTEFORCE_PROTECTION
      const lockedUser = {
        ...ldapUser,
        failedLoginAttempts: 10,
        nextAllowedLoginAttempt: new Date(Date.now() + 60_000).toISOString(),
      }
      mockReadJsonFile.mockResolvedValue([lockedUser])

      const formData = createFormData({ username: 'alice', password: 'secret' })
      const result = await login(formData)

      expect(result).toMatchObject({ error: 'Too many failed attempts' })
      expect(mockLdapLogin).not.toHaveBeenCalled()
    })
  })

  describe('verifyMfaLogin', () => {
    const pendingCookie = { value: 'pending-id' }
    const submitCode = () => verifyMfaLogin(createFormData({ code: '123456' }))

    beforeEach(() => {
      mockCookies.get.mockReturnValue(pendingCookie)
    })

    it('refuses an id that only exists in the active session map', async () => {
      mockReadSessions.mockResolvedValue({ 'pending-id': 'testuser' })
      mockReadSessionData.mockResolvedValue({
        'pending-id': { id: 'pending-id', username: 'testuser', loginType: 'local', createdAt: new Date().toISOString() },
      })

      expect(await submitCode()).toEqual({ error: 'Invalid session' })
    })

    it('refuses a pending MFA session past its lifetime', async () => {
      const createdAt = new Date(Date.now() - (MFA_PENDING_TTL_SECONDS + 60) * 1000).toISOString()
      mockReadSessionData.mockResolvedValue({
        'pending-id': { id: 'pending-id', username: 'testuser', loginType: 'pending-mfa', createdAt },
      })

      expect(await submitCode()).toEqual({ error: 'Invalid session' })
    })

    describe('code attempts', () => {
      const recoveryCode = 'recovery-code'
      const submitRecovery = (code: string) =>
        verifyMfaLogin(createFormData({ code, useBackupCode: 'true' }))

      const mfaUser = (extra: Record<string, unknown> = {}) => ({
        username: 'testuser',
        passwordHash: 'hash',
        isAdmin: false,
        mfaEnabled: true,
        mfaRecoveryCode: createHash('sha256').update(recoveryCode).digest('hex'),
        ...extra,
      })

      const savedUser = () => mockWriteJsonFile.mock.calls.at(-1)?.[0]?.[0]

      afterEach(() => {
        vi.unstubAllEnvs()
      })

      beforeEach(() => {
        mockReadSessionData.mockResolvedValue({
          'pending-id': { id: 'pending-id', username: 'testuser', loginType: 'pending-mfa', createdAt: new Date().toISOString() },
        })
      })

      it('counts a wrong code as a failed attempt', async () => {
        mockReadJsonFile.mockResolvedValue([mfaUser()])

        expect(await submitRecovery('nope')).toEqual({ error: 'Invalid code' })
        expect(savedUser()).toMatchObject({ failedLoginAttempts: 1 })
      })

      it('backs off once the free attempts run out', async () => {
        mockReadJsonFile.mockResolvedValue([mfaUser({ failedLoginAttempts: 3 })])

        const result = await submitRecovery('nope')

        expect(result).toMatchObject({ error: 'Too many failed attempts', waitSeconds: 10 })
        expect(savedUser()).toMatchObject({
          failedLoginAttempts: 4,
          nextAllowedLoginAttempt: expect.any(String),
        })
      })

      it('refuses even a correct code while backing off', async () => {
        const nextAllowedLoginAttempt = new Date(Date.now() + 60_000).toISOString()
        mockReadJsonFile.mockResolvedValue([mfaUser({ failedLoginAttempts: 4, nextAllowedLoginAttempt })])

        expect(await submitRecovery(recoveryCode)).toMatchObject({ error: 'Too many failed attempts' })
        expect(mockWriteJsonFile).not.toHaveBeenCalled()
      })

      it('clears the strikes after a correct code', async () => {
        mockReadJsonFile.mockResolvedValue([mfaUser({ failedLoginAttempts: 2 })])

        await expect(submitRecovery(recoveryCode)).rejects.toThrow('REDIRECT:/')
        expect(savedUser()).toMatchObject({ failedLoginAttempts: 0 })
      })

      it.each(['true', 'yes', '1'])('does not count attempts when brute force protection is off with %s', async (flag) => {
        vi.stubEnv('DISABLE_BRUTEFORCE_PROTECTION', flag)
        mockReadJsonFile.mockResolvedValue([mfaUser({ failedLoginAttempts: 9 })])

        expect(await submitRecovery('nope')).toEqual({ error: 'Invalid code' })
        expect(mockWriteJsonFile).not.toHaveBeenCalled()
      })
    })
  })

  describe('logout', () => {
    it('should delete session cookie', async () => {
      mockCookies.get.mockReturnValue({ value: 'session-id-123' })

      try {
        await logout()
      } catch (e: any) {
        expect(e.message).toContain('REDIRECT:')
      }

      expect(mockCookies.delete).toHaveBeenCalledWith('session')
    })

    it('should redirect to login page', async () => {
      mockCookies.get.mockReturnValue({ value: 'session-id-123' })

      try {
        await logout()
      } catch (e: any) {
        expect(e.message).toContain('REDIRECT:/auth/login')
      }
    })
  })
})
