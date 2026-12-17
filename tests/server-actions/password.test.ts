import { describe, it, expect } from 'vitest'
import { createHash, randomBytes, scryptSync } from 'crypto'
import {
  hashPassword,
  needsRehash,
  verifyPassword,
} from '@/app/_server/actions/auth/password'

const legacyHashOf = (password: string): string =>
  createHash('sha256').update(password).digest('hex')

const cheapHashOf = (password: string): string => {
  const salt = randomBytes(16)
  const key = scryptSync(password, salt, 64, { N: 1024, r: 8, p: 1 })
  return ['scrypt', 1024, 8, 1, salt.toString('base64'), key.toString('base64')].join('$')
}

describe('password hashing', () => {
  it('stores scrypt hashes with their cost, a 16 byte salt and a 64 byte key', async () => {
    const stored = await hashPassword('correct horse battery staple')

    expect(stored).toMatch(/^scrypt\$16384\$8\$1\$[^$]+\$[^$]+$/)

    const [, , , , saltB64, hashB64] = stored.split('$')
    expect(Buffer.from(saltB64, 'base64')).toHaveLength(16)
    expect(Buffer.from(hashB64, 'base64')).toHaveLength(64)
    expect(needsRehash(stored)).toBe(false)
  })

  it('salts every hash differently', async () => {
    expect(await hashPassword('same-password')).not.toBe(await hashPassword('same-password'))
  })

  it('verifies scrypt hashes and rejects wrong passwords', async () => {
    const stored = await hashPassword('correct-horse')

    expect(await verifyPassword('correct-horse', stored)).toBe(true)
    expect(await verifyPassword('wrong-password', stored)).toBe(false)
  })

  it('still verifies legacy unsalted sha256 hashes and flags them for rehash', async () => {
    const stored = legacyHashOf('correct-horse')

    expect(needsRehash(stored)).toBe(true)
    expect(await verifyPassword('correct-horse', stored)).toBe(true)
    expect(await verifyPassword('wrong-password', stored)).toBe(false)
  })

  it('verifies hashes stored with an older cost and flags them for rehash', async () => {
    const stored = cheapHashOf('correct-horse')

    expect(await verifyPassword('correct-horse', stored)).toBe(true)
    expect(await verifyPassword('wrong-password', stored)).toBe(false)
    expect(needsRehash(stored)).toBe(true)
  })

  it('rejects empty and malformed stored hashes', async () => {
    const valid = await hashPassword('correct-horse')

    expect(await verifyPassword('correct-horse', '')).toBe(false)
    expect(await verifyPassword('correct-horse', undefined)).toBe(false)
    expect(await verifyPassword('correct-horse', 'hash')).toBe(false)
    expect(await verifyPassword('correct-horse', `${legacyHashOf('correct-horse')}zz`)).toBe(false)
    expect(await verifyPassword('correct-horse', 'scrypt$bad$bad')).toBe(false)
    expect(await verifyPassword('correct-horse', 'scrypt$16384$8$1$bad$bad')).toBe(false)
    expect(await verifyPassword('correct-horse', valid.replace('$16384$', '$abc$'))).toBe(false)
    expect(await verifyPassword('correct-horse', `${valid}$extra`)).toBe(false)
  })
})
