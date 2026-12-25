import { describe, expect, it } from 'vitest';
import { generateSalt, hashPin, verifyPin } from './crypto';

describe('PIN cryptography', () => {
  it('hashes and verifies a 4-digit PIN with salt', async () => {
    const salt = generateSalt();
    const hash = await hashPin('2486', salt);

    expect(hash).toMatch(/^(sha256|fb):[a-f0-9]+$/);
    expect(await verifyPin('2486', salt, hash)).toBe(true);
    expect(await verifyPin('0000', salt, hash)).toBe(false);
  });

  it('produces different hashes for different salts', async () => {
    const saltA = generateSalt();
    const saltB = generateSalt();
    const hashA = await hashPin('1234', saltA);
    const hashB = await hashPin('1234', saltB);

    expect(saltA).not.toBe(saltB);
    expect(hashA).not.toBe(hashB);
  });
});
