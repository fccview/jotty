import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import os from 'os'
import path from 'path'

vi.unmock('fs/promises')
vi.unmock('libsodium-wrappers-sumo')

const dir = vi.hoisted(() => ({ root: '' }))

vi.mock('@/app/_consts/files', () => ({
  get MFA_KEY_FILE() {
    return `${dir.root}/users/.mfa.key`
  },
}))

import fs from 'fs/promises'
import sodium from 'libsodium-wrappers-sumo'

const TOTP = 'JBSWY3DPEHPK3PXP'
const OLD_HASH = 'a'.repeat(64)
const NEW_HASH = 'b'.repeat(64)

const legacySecret = async (passwordHash: string) => {
  await sodium.ready
  const salt = sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES)
  const key = sodium.crypto_pwhash(
    sodium.crypto_aead_xchacha20poly1305_ietf_KEYBYTES,
    passwordHash,
    salt,
    sodium.crypto_pwhash_OPSLIMIT_INTERACTIVE,
    sodium.crypto_pwhash_MEMLIMIT_INTERACTIVE,
    sodium.crypto_pwhash_ALG_DEFAULT,
  )
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES)
  const data = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(TOTP, null, null, nonce, key)
  return JSON.stringify({
    alg: 'xchacha20',
    salt: sodium.to_hex(salt),
    nonce: sodium.to_hex(nonce),
    data: sodium.to_hex(data),
  })
}

const freshModule = async () => {
  vi.resetModules()
  return import('@/app/_server/actions/mfa/secret')
}

describe('MFA secret encryption', () => {
  beforeEach(async () => {
    dir.root = await fs.mkdtemp(path.join(os.tmpdir(), 'jotty-mfa-'))
  })

  afterEach(async () => {
    await fs.rm(dir.root, { recursive: true, force: true })
  })

  it('survives a password change because it no longer depends on the password hash', async () => {
    const { encryptMfaSecret, decryptMfaSecret } = await freshModule()
    const mfaSecret = await encryptMfaSecret(TOTP)

    expect(await decryptMfaSecret({ username: 'u', passwordHash: OLD_HASH, mfaSecret })).toBe(TOTP)
    expect(await decryptMfaSecret({ username: 'u', passwordHash: NEW_HASH, mfaSecret })).toBe(TOTP)
  })

  it('creates the instance key once, private to the owner', async () => {
    const { encryptMfaSecret } = await freshModule()
    await Promise.all([encryptMfaSecret(TOTP), encryptMfaSecret(TOTP)])

    const keyFile = `${dir.root}/users/.mfa.key`
    const stat = await fs.stat(keyFile)
    expect(stat.mode & 0o777).toBe(0o600)
    expect(await fs.readFile(keyFile, 'utf-8')).toMatch(/^[0-9a-f]{64}$/)
    expect((await fs.readdir(`${dir.root}/users`)).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })

  it('keeps using the key already on disk after a restart', async () => {
    const mfaSecret = await (await freshModule()).encryptMfaSecret(TOTP)
    const { decryptMfaSecret } = await freshModule()

    expect(await decryptMfaSecret({ username: 'u', passwordHash: OLD_HASH, mfaSecret })).toBe(TOTP)
  })

  it('refuses to replace a damaged key file', async () => {
    await fs.mkdir(`${dir.root}/users`, { recursive: true })
    await fs.writeFile(`${dir.root}/users/.mfa.key`, 'not a key')
    const { encryptMfaSecret } = await freshModule()

    await expect(encryptMfaSecret(TOTP)).rejects.toThrow('not a valid key')
    expect(await fs.readFile(`${dir.root}/users/.mfa.key`, 'utf-8')).toBe('not a key')
  })

  it('still reads secrets written under the password hash', async () => {
    const { decryptMfaSecret, isKeyedMfaSecret } = await freshModule()
    const mfaSecret = await legacySecret(OLD_HASH)

    expect(isKeyedMfaSecret(mfaSecret)).toBe(false)
    expect(await decryptMfaSecret({ username: 'u', passwordHash: OLD_HASH, mfaSecret })).toBe(TOTP)
  })

  it('moves an old secret onto the instance key so the next password change keeps it', async () => {
    const { settleMfaSecret, decryptMfaSecret, isKeyedMfaSecret } = await freshModule()
    const settled = await settleMfaSecret({ username: 'u', passwordHash: OLD_HASH, mfaSecret: await legacySecret(OLD_HASH) })

    expect(isKeyedMfaSecret(settled!)).toBe(true)
    expect(await decryptMfaSecret({ username: 'u', passwordHash: NEW_HASH, mfaSecret: settled })).toBe(TOTP)
  })

  it('leaves a secret that was already lost as it is instead of blocking the password change', async () => {
    const { settleMfaSecret } = await freshModule()
    const lost = await legacySecret(OLD_HASH)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await settleMfaSecret({ username: 'u', passwordHash: NEW_HASH, mfaSecret: lost })).toBe(lost)
    expect(errors).toHaveBeenCalled()
    errors.mockRestore()
  })

  it('has nothing to settle for users without MFA', async () => {
    const { settleMfaSecret } = await freshModule()

    expect(await settleMfaSecret({ username: 'u', passwordHash: OLD_HASH })).toBeUndefined()
  })
})
