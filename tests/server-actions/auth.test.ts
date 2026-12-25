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
  hasUsers: vi.fn().mockResolvedValue(false),
}))

vi.mock('@/app/_server/actions/users/ensure-user', () => ({
  ensureUser: vi.fn().mockResolvedValue({ username: 'alice' }),
}))

vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}))

vi.mock('@/app/_server/actions/auth/ldap', () => ({
  ldapLogin: vi.fn(),
}))

vi.unmock('speakeasy')

const mockSettleMfaSecret = vi.hoisted(() => vi.fn())
const mockDecryptMfaSecret = vi.hoisted(() => vi.fn())

vi.mock('@/app/_server/actions/mfa/secret', () => ({
  decryptMfaSecret: mockDecryptMfaSecret,
  settleMfaSecret: (...args: unknown[]) => mockSettleMfaSecret(...args),
  isKeyedMfaSecret: (secret: string) => JSON.parse(secret)?.v === 2,
}))

import { register, login, logout, verifyMfaLogin } from '@/app/_server/actions/auth'
import { readJsonFile, writeJsonFile } from '@/app/_server/actions/file'
import { readSessions, readSessionData, createSession } from '@/app/_server/actions/session/store'
import { MFA_PENDING_TTL_SECONDS } from '@/app/_consts/sessions'
import { createHash } from 'crypto'
import speakeasy from 'speakeasy'
import { ensureUser } from '@/app/_server/actions/users/ensure-user'
import { ldapLogin } from '@/app/_server/actions/auth/ldap'
import { hashPassword, verifyPassword } from '@/app/_server/actions/auth/password'
import { hasUsers } from '@/app/_server/actions/users'

const SCRYPT_HASH = /^scrypt\$16384\$8\$1\$[^$]+\$[^$]+$/
const LEGACY_MFA_SECRET = '{"salt":"old"}'
const KEYED_MFA_SECRET = '{"v":2}'
const legacyHashOf = (password: string): string =>
  createHash('sha256').update(password).digest('hex')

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
    mockSettleMfaSecret.mockImplementation(async (owner: { mfaSecret?: string }) => owner.mfaSecret)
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

    it('refuses a closed registration before hashing or taking the users lock', async () => {
      vi.mocked(hasUsers).mockResolvedValueOnce(true)

      const formData = createFormData({
        username: 'newuser',
        password: 'password123',
        confirmPassword: 'password123',
      })

      const result = await register(formData)

      expect(result).toEqual({ error: 'Registration is closed. Contact an administrator to create an account.' })
      expect(mockLock).not.toHaveBeenCalled()
      expect(mockWriteJsonFile).not.toHaveBeenCalled()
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

      expect(result).toEqual({
        error: 'Invalid username or password',
        attemptsRemaining: 3,
        failedAttempts: 1,
      })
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
      mockReadJsonFile.mockResolvedValue([
        { username: 'testuser', passwordHash: legacyHashOf('password123'), isAdmin: false },
      ])

      await expect(
        login(createFormData({ username: 'testuser', password: 'password123' }))
      ).rejects.toThrow('REDIRECT:/')

      const [written] = mockWriteJsonFile.mock.calls[0]
      expect(written[0].passwordHash).toMatch(SCRYPT_HASH)
      expect(await verifyPassword('password123', written[0].passwordHash)).toBe(true)
    })

    it('should leave a current scrypt hash alone on login', async () => {
      const passwordHash = await hashPassword('password123')
      mockReadJsonFile.mockResolvedValue([{ username: 'testuser', passwordHash, isAdmin: false }])

      await expect(
        login(createFormData({ username: 'testuser', password: 'password123' }))
      ).rejects.toThrow('REDIRECT:/')

      const [written] = mockWriteJsonFile.mock.calls[0]
      expect(written[0].passwordHash).toBe(passwordHash)
      expect(mockSettleMfaSecret).not.toHaveBeenCalled()
    })

    it('should refuse a wrong password against a scrypt hash', async () => {
      const passwordHash = await hashPassword('password123')
      mockReadJsonFile.mockResolvedValue([{ username: 'testuser', passwordHash, isAdmin: false }])

      const result = await login(createFormData({ username: 'testuser', password: 'wrong' }))

      expect(result).toHaveProperty('error', 'Invalid username or password')
    })

    it('should move an old MFA secret onto the instance key before rehashing', async () => {
      const passwordHash = legacyHashOf('password123')
      mockReadJsonFile.mockResolvedValue([
        { username: 'testuser', passwordHash, isAdmin: false, mfaEnabled: true, mfaSecret: LEGACY_MFA_SECRET },
      ])
      const settledFrom: unknown[] = []
      mockSettleMfaSecret.mockImplementation(async (owner: object) => {
        settledFrom.push({ ...owner })
        return KEYED_MFA_SECRET
      })

      await expect(
        login(createFormData({ username: 'testuser', password: 'password123' }))
      ).rejects.toThrow('REDIRECT:/auth/verify-mfa')

      expect(settledFrom).toEqual([
        expect.objectContaining({ passwordHash, mfaSecret: LEGACY_MFA_SECRET }),
      ])
      const [written] = mockWriteJsonFile.mock.calls[0]
      expect(written[0]).toMatchObject({ mfaSecret: KEYED_MFA_SECRET, mfaEnabled: true })
      expect(written[0].passwordHash).toMatch(SCRYPT_HASH)
    })

    it('should keep the legacy hash when the old MFA secret cannot be moved', async () => {
      const passwordHash = legacyHashOf('password123')
      mockReadJsonFile.mockResolvedValue([
        { username: 'testuser', passwordHash, isAdmin: false, mfaEnabled: true, mfaSecret: LEGACY_MFA_SECRET },
      ])

      await expect(
        login(createFormData({ username: 'testuser', password: 'password123' }))
      ).rejects.toThrow('REDIRECT:/auth/verify-mfa')

      expect(mockWriteJsonFile).not.toHaveBeenCalled()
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

    it('still signs in an existing account whose name new accounts can no longer take', async () => {
      mockReadJsonFile.mockResolvedValue([{ ...ldapUser, username: 'public' }])
      mockLdapLogin.mockResolvedValue({ ok: true, username: 'public', isAdmin: false })

      try { await login(createFormData({ username: 'public', password: 'secret' })) } catch {}

      expect(mockCreateSession).toHaveBeenCalledWith(expect.any(String), 'public', 'ldap', expect.any(Boolean))
    })

    it('refuses to create a new account with a reserved name', async () => {
      mockLdapLogin.mockResolvedValue({ ok: true, username: 'public', isAdmin: false })

      const result = await login(createFormData({ username: 'public', password: 'secret' }))

      expect(result).toMatchObject({ error: 'usernameReserved' })
      expect(mockCreateSession).not.toHaveBeenCalled()
      expect(mockEnsureUser).not.toHaveBeenCalled()
    })

    it('issues no session when the account cannot be created', async () => {
      mockReadJsonFile.mockResolvedValue([{ ...ldapUser, username: 'public' }])
      mockLdapLogin.mockResolvedValue({ ok: true, username: 'public', isAdmin: false })
      mockEnsureUser.mockResolvedValueOnce({ username: 'public', refusal: 'sso_username_unshareable' })

      const result = await login(createFormData({ username: 'public', password: 'secret' }))

      expect(mockEnsureUser).toHaveBeenCalledWith('public', false)
      expect(result).toMatchObject({ error: 'usernameReserved' })
      expect(mockCreateSession).not.toHaveBeenCalled()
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

    describe('attempts that overlap', () => {
      const attempt = (password: string) =>
        login(createFormData({ username: 'alice', password })).catch((error: Error) => error.message)

      beforeEach(() => {
        delete process.env.DISABLE_BRUTEFORCE_PROTECTION
        let stored = JSON.stringify([ldapUser])
        mockReadJsonFile.mockImplementation(async () => JSON.parse(stored))
        mockWriteJsonFile.mockImplementation(async (users: unknown) => {
          stored = JSON.stringify(users)
        })
        mockLdapLogin.mockImplementation(async (username: string, password: string) =>
          password === 'secret'
            ? { ok: true, username, isAdmin: false }
            : { ok: false, kind: password === 'outsider' ? 'unauthorized' : 'invalid_credentials' },
        )
      })

      afterEach(() => {
        mockWriteJsonFile.mockReset().mockResolvedValue(undefined)
      })

      it('apply the lockout reached while the directory was answering', async () => {
        const results = await Promise.all(
          ['a', 'b', 'c', 'd', 'secret', 'outsider', 'e'].map(attempt),
        )

        expect(mockLdapLogin).toHaveBeenCalledTimes(7)
        expect(results.slice(4)).toEqual(
          Array(3).fill(expect.objectContaining({ error: 'Too many failed attempts', attemptsRemaining: 0 })),
        )
        expect(mockCreateSession).not.toHaveBeenCalled()
        expect(await readJsonFile('users.json')).toMatchObject([{ failedLoginAttempts: 4 }])
      })

      it('all get in when the passwords are right', async () => {
        const results = await Promise.all(['secret', 'secret', 'secret'].map(attempt))

        expect(results).toEqual(Array(3).fill('REDIRECT:/'))
        expect(mockCreateSession).toHaveBeenCalledTimes(3)
      })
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
      const secret = speakeasy.generateSecret().base32
      const rightCode = () => speakeasy.totp({ secret, encoding: 'base32' })
      const recoveryCode = 'recovery-code'
      const submit = (code: string) => verifyMfaLogin(createFormData({ code }))

      const mfaUser = (extra: Record<string, unknown> = {}) => ({
        username: 'testuser',
        passwordHash: 'hash',
        isAdmin: false,
        mfaEnabled: true,
        mfaSecret: KEYED_MFA_SECRET,
        mfaRecoveryCode: createHash('sha256').update(recoveryCode).digest('hex'),
        ...extra,
      })

      const savedUser = () => mockWriteJsonFile.mock.calls.at(-1)?.[0]?.[0]

      afterEach(() => {
        vi.unstubAllEnvs()
      })

      beforeEach(() => {
        mockDecryptMfaSecret.mockResolvedValue(secret)
        mockReadSessionData.mockResolvedValue({
          'pending-id': { id: 'pending-id', username: 'testuser', loginType: 'pending-mfa', createdAt: new Date().toISOString() },
        })
      })

      it('only takes a code from the authenticator app', async () => {
        mockReadJsonFile.mockResolvedValue([mfaUser()])

        expect(await verifyMfaLogin(createFormData({ code: recoveryCode, useBackupCode: 'true' }))).toEqual({ error: 'Invalid code' })
        expect(createSession).not.toHaveBeenCalled()
      })

      it('counts a wrong code as a failed attempt', async () => {
        mockReadJsonFile.mockResolvedValue([mfaUser()])

        expect(await submit('nope')).toEqual({ error: 'Invalid code' })
        expect(savedUser()).toMatchObject({ failedLoginAttempts: 1 })
      })

      it('backs off once the free attempts run out', async () => {
        mockReadJsonFile.mockResolvedValue([mfaUser({ failedLoginAttempts: 3 })])

        const result = await submit('nope')

        expect(result).toMatchObject({ error: 'Too many failed attempts', waitSeconds: 10 })
        expect(savedUser()).toMatchObject({
          failedLoginAttempts: 4,
          nextAllowedLoginAttempt: expect.any(String),
        })
      })

      it('refuses even a correct code while backing off', async () => {
        const nextAllowedLoginAttempt = new Date(Date.now() + 60_000).toISOString()
        mockReadJsonFile.mockResolvedValue([mfaUser({ failedLoginAttempts: 4, nextAllowedLoginAttempt })])

        expect(await submit(rightCode())).toMatchObject({ error: 'Too many failed attempts' })
        expect(mockWriteJsonFile).not.toHaveBeenCalled()
      })

      it('clears the strikes after a correct code', async () => {
        mockReadJsonFile.mockResolvedValue([mfaUser({ failedLoginAttempts: 2 })])

        await expect(submit(rightCode())).rejects.toThrow('REDIRECT:/')
        expect(savedUser()).toMatchObject({ failedLoginAttempts: 0 })
      })

      it.each(['true', 'yes', '1'])('does not count attempts when brute force protection is off with %s', async (flag) => {
        vi.stubEnv('DISABLE_BRUTEFORCE_PROTECTION', flag)
        mockReadJsonFile.mockResolvedValue([mfaUser({ failedLoginAttempts: 9 })])

        expect(await submit('nope')).toEqual({ error: 'Invalid code' })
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
