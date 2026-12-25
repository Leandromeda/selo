import { describe, expect, it } from 'vitest';
import {
  buildInstagramUrl,
  buildWhatsAppUrl,
  formatInstagramDisplay,
  formatWhatsAppDisplay,
  formatWhatsAppInput,
  getInitials,
  isValidInstagramUsername,
  isValidWhatsApp,
  normalizeWhatsAppE164,
  sanitizeInstagramUsername,
  splitFullName,
} from './formatters';

describe('WhatsApp formatting and direct links', () => {
  it('normalizes Brazilian local numbers to E.164 and builds wa.me links', () => {
    expect(normalizeWhatsAppE164('(11) 98765-4321')).toBe('+5511987654321');
    expect(normalizeWhatsAppE164('011 98765-4321')).toBe('+5511987654321');
    expect(normalizeWhatsAppE164('5511987654321')).toBe('+5511987654321');
    expect(buildWhatsAppUrl('(21) 99988-7766')).toBe('https://wa.me/5521999887766');
  });

  it('preserves explicit international numbers', () => {
    expect(normalizeWhatsAppE164('+1 415 555 0199')).toBe('+14155550199');
    expect(buildWhatsAppUrl('+351 912 345 678')).toBe('https://wa.me/351912345678');
  });

  it('formats Brazilian numbers cleanly for display and input', () => {
    expect(formatWhatsAppDisplay('+5511987654321')).toBe('(11) 98765-4321');
    expect(formatWhatsAppDisplay('+551133334444')).toBe('(11) 3333-4444');
    expect(formatWhatsAppInput('11987654321')).toBe('(11) 98765-4321');
  });

  it('rejects too-short phone numbers', () => {
    expect(isValidWhatsApp('12345')).toBe(false);
    expect(buildWhatsAppUrl('123')).toBeNull();
  });
});

describe('Instagram sanitization and direct links', () => {
  it('extracts clean username from handles and full Instagram URLs', () => {
    expect(sanitizeInstagramUsername('@Maria.Silva')).toBe('maria.silva');
    expect(sanitizeInstagramUsername('https://www.instagram.com/joao_sp/?igsh=abc123')).toBe('joao_sp');
    expect(sanitizeInstagramUsername('instagram.com/ana.luz/')).toBe('ana.luz');
    expect(formatInstagramDisplay('ana.luz')).toBe('@ana.luz');
    expect(buildInstagramUrl('@ana.luz')).toBe('https://instagram.com/ana.luz');
  });

  it('validates Instagram handle syntax', () => {
    expect(isValidInstagramUsername('valid_user.99')).toBe(true);
    expect(isValidInstagramUsername('.leadingdot')).toBe(false);
    expect(isValidInstagramUsername('double..dot')).toBe(false);
    expect(buildInstagramUrl('')).toBeNull();
  });
});

describe('Name helpers', () => {
  it('computes initials and splits full names', () => {
    expect(getInitials('Camila Duarte Souza')).toBe('CS');
    expect(getInitials('Lucas')).toBe('LU');
    expect(splitFullName('Camila Duarte Souza')).toEqual({
      givenName: 'Camila',
      familyName: 'Duarte Souza',
    });
  });
});
