import { describe, it, expect } from 'vitest'
import { createHash } from 'crypto'
import {
  hashPassword,
  isLegacyHash,
  verifyPassword,
} from '@/app/_server/actions/auth/password'

const legacyHashOf = (password: string): string =>
  createHash('sha256').update(password).digest('hex')

describe('password hashing', () => {
  it('stores scrypt hashes with a 16 byte salt and 64 byte key', () => {
    const stored = hashPassword('correct horse battery staple')

    expect(stored).toMatch(/^scrypt\$[^$]+\$[^$]+$/)

    const [, saltB64, hashB64] = stored.split('$')
    expect(Buffer.from(saltB64, 'base64')).toHaveLength(16)
    expect(Buffer.from(hashB64, 'base64')).toHaveLength(64)
    expect(isLegacyHash(stored)).toBe(false)
  })

  it('salts every hash differently', () => {
    expect(hashPassword('same-password')).not.toBe(hashPassword('same-password'))
  })

  it('verifies scrypt hashes and rejects wrong passwords', () => {
    const stored = hashPassword('correct-horse')

    expect(verifyPassword('correct-horse', stored)).toBe(true)
    expect(verifyPassword('wrong-password', stored)).toBe(false)
  })

  it('still verifies legacy unsalted sha256 hashes', () => {
    const stored = legacyHashOf('correct-horse')

    expect(isLegacyHash(stored)).toBe(true)
    expect(verifyPassword('correct-horse', stored)).toBe(true)
    expect(verifyPassword('wrong-password', stored)).toBe(false)
  })

  it('rejects empty and malformed stored hashes', () => {
    expect(verifyPassword('correct-horse', '')).toBe(false)
    expect(verifyPassword('correct-horse', 'hash')).toBe(false)
    expect(verifyPassword('correct-horse', 'scrypt$bad$bad')).toBe(false)
    expect(verifyPassword('correct-horse', 'scrypt$onlyonepart')).toBe(false)
  })
})
