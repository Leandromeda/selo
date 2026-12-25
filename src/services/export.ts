import type { Contact } from '../types/contact';
import {
  buildInstagramUrl,
  formatInstagramDisplay,
  normalizeWhatsAppE164,
  splitFullName,
} from '../utils/formatters';

function escapeVCardValue(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * Generates an RFC 2426 vCard 3.0 block compatible with Google Contacts (Android/Web)
 * and Apple Contacts (iOS).
 */
export function buildVCard(contact: Contact, defaultCountryCode = '55'): string {
  const { givenName, familyName } = splitFullName(contact.fullName);
  const phone = normalizeWhatsAppE164(contact.whatsapp, defaultCountryCode);
  const igUrl = buildInstagramUrl(contact.instagram);
  const igHandle = formatInstagramDisplay(contact.instagram);

  const lines: string[] = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `N:${escapeVCardValue(familyName)};${escapeVCardValue(givenName)};;;`,
    `FN:${escapeVCardValue(contact.fullName)}`,
  ];

  if (phone) {
    lines.push(`TEL;TYPE=CELL,VOICE:${phone}`);
  }

  if (igUrl) {
    lines.push(`URL;TYPE=Instagram:${igUrl}`);
    lines.push(`X-SOCIALPROFILE;type=instagram:${igUrl}`);
  }

  const noteParts: string[] = [];
  if (igHandle) noteParts.push(`Instagram: ${igHandle}`);
  if (contact.createdAt) {
    const formattedDate = new Date(contact.createdAt).toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
    noteParts.push(`Adicionado via Selo em ${formattedDate}`);
  }
  if (noteParts.length > 0) {
    lines.push(`NOTE:${escapeVCardValue(noteParts.join(' • '))}`);
  }

  lines.push('CATEGORIES:Selo');
  lines.push('END:VCARD');
  return lines.join('\r\n');
}

export function buildBatchVCard(contacts: Contact[], defaultCountryCode = '55'): string {
  return contacts.map((c) => buildVCard(c, defaultCountryCode)).join('\r\n');
}

/**
 * Generates a UTF-8 CSV matching Google Contacts' official import column schema.
 * Group Membership "* myContacts ::: Selo" places contacts in My Contacts + a "Selo" label.
 */
export function buildGoogleContactsCsv(contacts: Contact[], defaultCountryCode = '55'): string {
  const headers = [
    'Name',
    'Given Name',
    'Family Name',
    'Phone 1 - Type',
    'Phone 1 - Value',
    'Website 1 - Type',
    'Website 1 - Value',
    'Notes',
    'Group Membership',
  ];

  const rows = contacts.map((contact) => {
    const { givenName, familyName } = splitFullName(contact.fullName);
    const phone = normalizeWhatsAppE164(contact.whatsapp, defaultCountryCode);
    const igUrl = buildInstagramUrl(contact.instagram) ?? '';
    const igHandle = formatInstagramDisplay(contact.instagram);
    const dateStr = new Date(contact.createdAt).toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
    const note = [igHandle ? `Instagram: ${igHandle}` : '', `Adicionado via Selo em ${dateStr}`]
      .filter(Boolean)
      .join(' | ');

    return [
      contact.fullName,
      givenName,
      familyName,
      phone ? 'Mobile' : '',
      phone,
      igUrl ? 'Instagram' : '',
      igUrl,
      note,
      '* myContacts ::: Selo',
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  // Prepend UTF-8 BOM so accented characters import cleanly into Google Contacts
  return `\uFEFF${headers.join(',')}\r\n${rows.join('\r\n')}`;
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function slugifyName(name: string): string {
  return (
    name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'contato'
  );
}

import {
  exportCsvNative,
  importVCardNative,
  insertContactNativeGoogleContacts,
  isAndroidNative,
} from './native';

export interface ExportResult {
  method: 'native-insert' | 'native-vcard' | 'native-csv' | 'share' | 'download';
  filename: string;
  count: number;
}

/**
 * Exports one or more contacts to Google Contacts.
 * - On Android native APK:
 *   - 1 contact: opens Google Contatos directly via ContactsContract.Intents.Insert
 *   - multiple contacts: writes .vcf via FileProvider and opens Google Contatos batch import
 * - On mobile web: uses Web Share API when supported, with automatic .vcf download fallback.
 */
export async function exportVCardToGoogleContacts(
  contacts: Contact[],
  defaultCountryCode = '55'
): Promise<ExportResult> {
  if (contacts.length === 0) {
    throw new Error('Nenhum contato selecionado para exportação.');
  }

  const dateStamp = new Date().toISOString().slice(0, 10);
  const filename =
    contacts.length === 1
      ? `${slugifyName(contacts[0].fullName)}.vcf`
      : `selo-google-contatos-${dateStamp}.vcf`;

  // Native Android APK direct integration with Google Contatos
  if (isAndroidNative()) {
    if (contacts.length === 1 && insertContactNativeGoogleContacts(contacts[0], defaultCountryCode)) {
      return { method: 'native-insert', filename, count: 1 };
    }
    const content = buildBatchVCard(contacts, defaultCountryCode);
    if (importVCardNative(content, filename)) {
      return { method: 'native-vcard', filename, count: contacts.length };
    }
  }

  const content = buildBatchVCard(contacts, defaultCountryCode);
  const blob = new Blob([content], { type: 'text/vcard;charset=utf-8' });

  // Attempt native Web Share with file on mobile browsers (Android opens directly in Google Contacts)
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof File !== 'undefined') {
    const file = new File([blob], filename, { type: 'text/vcard' });
    if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({
          files: [file],
          title: contacts.length === 1 ? contacts[0].fullName : 'Exportar para Google Contatos',
        });
        return { method: 'share', filename, count: contacts.length };
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          throw err;
        }
        // Fallback to download if share sheet fails
      }
    }
  }

  triggerDownload(blob, filename);
  return { method: 'download', filename, count: contacts.length };
}

export function exportCsvForGoogleContacts(
  contacts: Contact[],
  defaultCountryCode = '55'
): ExportResult {
  if (contacts.length === 0) {
    throw new Error('Nenhum contato selecionado para exportação.');
  }

  const content = buildGoogleContactsCsv(contacts, defaultCountryCode);
  const dateStamp = new Date().toISOString().slice(0, 10);
  const filename = `selo-google-contatos-${dateStamp}.csv`;

  if (isAndroidNative() && exportCsvNative(content, filename)) {
    return { method: 'native-csv', filename, count: contacts.length };
  }

  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
  triggerDownload(blob, filename);

  return { method: 'download', filename, count: contacts.length };
}

export const GOOGLE_CONTACTS_IMPORT_URL = 'https://contacts.google.com/';
