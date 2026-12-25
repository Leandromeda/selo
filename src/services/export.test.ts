import { describe, expect, it } from 'vitest';
import type { Contact } from '../types/contact';
import { buildBatchVCard, buildGoogleContactsCsv, buildVCard } from './export';

const sampleContacts: Contact[] = [
  {
    id: '1',
    fullName: 'Marina Costa',
    whatsapp: '+5511987654321',
    instagram: 'marina.costa',
    createdAt: '2026-12-25T23:30:00.000Z',
  },
  {
    id: '2',
    fullName: 'Pedro Henrique, Jr.',
    whatsapp: '+5521999112233',
    instagram: 'pedroh',
    createdAt: '2026-12-25T23:45:00.000Z',
  },
];

describe('Google Contacts export', () => {
  it('generates RFC 2426 compliant vCard 3.0 with phone and Instagram profile link', () => {
    const vcard = buildVCard(sampleContacts[0]);
    expect(vcard).toContain('BEGIN:VCARD\r\nVERSION:3.0');
    expect(vcard).toContain('N:Costa;Marina;;;');
    expect(vcard).toContain('FN:Marina Costa');
    expect(vcard).toContain('TEL;TYPE=CELL,VOICE:+5511987654321');
    expect(vcard).toContain('URL;TYPE=Instagram:https://instagram.com/marina.costa');
    expect(vcard).toContain('X-SOCIALPROFILE;type=instagram:https://instagram.com/marina.costa');
    expect(vcard).toContain('CATEGORIES:Selo');
    expect(vcard).toContain('END:VCARD');
  });

  it('escapes commas and joins multiple contacts cleanly in batch vCard', () => {
    const batch = buildBatchVCard(sampleContacts);
    expect(batch.match(/BEGIN:VCARD/g)?.length).toBe(2);
    expect(batch).toContain('FN:Pedro Henrique\\, Jr.');
  });

  it('generates Google Contacts official CSV schema with UTF-8 BOM and Selo label', () => {
    const csv = buildGoogleContactsCsv(sampleContacts);
    expect(csv.startsWith('\uFEFFName,Given Name,Family Name,Phone 1 - Type,Phone 1 - Value')).toBe(true);
    expect(csv).toContain('Marina Costa,Marina,Costa,Mobile,+5511987654321,Instagram,https://instagram.com/marina.costa');
    expect(csv).toContain('"Pedro Henrique, Jr."');
    expect(csv).toContain('* myContacts ::: Selo');
  });
});
