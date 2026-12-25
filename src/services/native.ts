import type { Contact } from '../types/contact';
import {
  buildInstagramUrl,
  formatInstagramDisplay,
  normalizeWhatsAppE164,
} from '../utils/formatters';

interface SeloAndroidInterface {
  openExternalUrl(url: string): boolean;
  insertGoogleContact(
    fullName: string,
    phone: string,
    instagramHandle: string,
    instagramUrl: string,
    note: string
  ): boolean;
  importVCard(vcfContent: string, filename: string): boolean;
  exportCsv(csvContent: string, filename: string): boolean;
  setVaultProtected(enabled: boolean): void;
}

declare global {
  interface Window {
    SeloAndroid?: SeloAndroidInterface;
    __seloNativeHooks?: {
      lockVault: () => void;
      handleBackPress: () => boolean;
    };
  }
}

export function isAndroidNative(): boolean {
  return typeof window !== 'undefined' && typeof window.SeloAndroid !== 'undefined';
}

export function openNativeExternalUrl(url: string): boolean {
  if (!isAndroidNative()) return false;
  try {
    return Boolean(window.SeloAndroid?.openExternalUrl(url));
  } catch {
    return false;
  }
}

export function insertContactNativeGoogleContacts(
  contact: Contact,
  defaultCountryCode = '55'
): boolean {
  if (!isAndroidNative()) return false;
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
    .join(' • ');

  try {
    return Boolean(
      window.SeloAndroid?.insertGoogleContact(
        contact.fullName,
        phone,
        igHandle,
        igUrl,
        note
      )
    );
  } catch {
    return false;
  }
}

export function importVCardNative(vcfContent: string, filename: string): boolean {
  if (!isAndroidNative()) return false;
  try {
    return Boolean(window.SeloAndroid?.importVCard(vcfContent, filename));
  } catch {
    return false;
  }
}

export function exportCsvNative(csvContent: string, filename: string): boolean {
  if (!isAndroidNative()) return false;
  try {
    return Boolean(window.SeloAndroid?.exportCsv(csvContent, filename));
  } catch {
    return false;
  }
}

export function setNativeVaultProtected(enabled: boolean): void {
  if (!isAndroidNative()) return;
  try {
    window.SeloAndroid?.setVaultProtected(enabled);
  } catch {
    // Ignore if unavailable
  }
}
