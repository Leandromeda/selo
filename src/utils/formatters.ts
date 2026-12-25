/**
 * Normalization, formatting, and direct deep-link builders
 * for WhatsApp phone numbers and Instagram handles.
 */

export function normalizeWhatsAppE164(raw: string, defaultCountryCode = '55'): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  const hasExplicitPlus = trimmed.startsWith('+');
  let digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';

  // Handle international prefix "00"
  if (!hasExplicitPlus && digits.startsWith('00') && digits.length > 8) {
    digits = digits.slice(2);
    return `+${digits}`;
  }

  if (hasExplicitPlus) {
    return `+${digits}`;
  }

  // Strip local trunk leading 0 (e.g., 011 99999-9999 -> 11 99999-9999)
  if (digits.startsWith('0') && (digits.length === 11 || digits.length === 12)) {
    digits = digits.slice(1);
  }

  // Already includes default country code (e.g., 5511999999999)
  if (
    defaultCountryCode === '55' &&
    digits.startsWith('55') &&
    (digits.length === 12 || digits.length === 13)
  ) {
    return `+${digits}`;
  }

  // Brazilian local number with DDD (10 or 11 digits)
  if (defaultCountryCode === '55' && (digits.length === 10 || digits.length === 11)) {
    return `+55${digits}`;
  }

  // Fallback: prefix default country code for shorter local numbers
  if (digits.length <= 11 && defaultCountryCode) {
    return `+${defaultCountryCode}${digits}`;
  }

  return `+${digits}`;
}

export function isValidWhatsApp(raw: string, defaultCountryCode = '55'): boolean {
  const e164 = normalizeWhatsAppE164(raw, defaultCountryCode);
  const digits = e164.replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 15;
}

export function buildWhatsAppUrl(raw: string, defaultCountryCode = '55'): string | null {
  if (!isValidWhatsApp(raw, defaultCountryCode)) return null;
  const digits = normalizeWhatsAppE164(raw, defaultCountryCode).replace(/\D/g, '');
  return `https://wa.me/${digits}`;
}

export function formatWhatsAppDisplay(raw: string, defaultCountryCode = '55'): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  const e164 = normalizeWhatsAppE164(trimmed, defaultCountryCode);
  const digits = e164.replace(/\D/g, '');

  // Brazilian formatting: (11) 99999-9999 or (11) 3333-4444
  if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) {
    const local = digits.slice(2);
    const ddd = local.slice(0, 2);
    const body = local.slice(2);
    if (body.length === 9) {
      return `(${ddd}) ${body.slice(0, 5)}-${body.slice(5)}`;
    }
    if (body.length === 8) {
      return `(${ddd}) ${body.slice(0, 4)}-${body.slice(4)}`;
    }
  }

  // Generic international readable grouping
  if (digits.length > 4) {
    return `+${digits.replace(/(\d{1,3})(\d{2,3})(\d{3,4})(\d+)/, '$1 $2 $3-$4')}`;
  }

  return e164;
}

/**
 * Live input formatter for smooth typing on mobile keyboards.
 * Preserves international "+" prefix when typed; applies Brazilian mask otherwise.
 */
export function formatWhatsAppInput(raw: string): string {
  const trimmed = raw.trimStart();
  if (trimmed.startsWith('+')) {
    const cleaned = trimmed.slice(1).replace(/[^\d\s-]/g, '');
    return `+${cleaned.slice(0, 18)}`;
  }

  const digits = raw.replace(/\D/g, '').slice(0, 13);
  if (!digits) return '';

  // If user typed 55 + 10/11 digits, format with +55
  if (digits.startsWith('55') && digits.length > 11) {
    const local = digits.slice(2);
    const ddd = local.slice(0, 2);
    const rest = local.slice(2);
    if (rest.length > 5) {
      return `+55 (${ddd}) ${rest.slice(0, 5)}-${rest.slice(5, 9)}`;
    }
    return `+55 (${ddd}) ${rest}`;
  }

  if (digits.length <= 2) return `(${digits}`;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7, 11)}`;
}

export function sanitizeInstagramUsername(raw: string): string {
  let value = raw.trim();
  if (!value) return '';

  // Strip full or partial Instagram URLs
  value = value
    .replace(/^https?:\/\/(www\.)?(instagram\.com|instagr\.am)\//i, '')
    .replace(/^(www\.)?(instagram\.com|instagr\.am)\//i, '');

  // Strip query string, hash, and trailing path segments
  value = value.split(/[/?#]/)[0] ?? '';

  // Strip leading "@" symbols and whitespace
  value = value.replace(/^@+/, '').trim();

  // Keep only valid Instagram username characters
  value = value.replace(/[^a-zA-Z0-9._]/g, '').slice(0, 30);
  return value.toLowerCase();
}

export function isValidInstagramUsername(raw: string): boolean {
  const clean = sanitizeInstagramUsername(raw);
  if (!clean) return false;
  if (clean.startsWith('.') || clean.endsWith('.') || clean.includes('..')) {
    return false;
  }
  return /^[a-z0-9._]{1,30}$/.test(clean);
}

export function formatInstagramDisplay(raw: string): string {
  const clean = sanitizeInstagramUsername(raw);
  return clean ? `@${clean}` : '';
}

export function buildInstagramUrl(raw: string): string | null {
  if (!isValidInstagramUsername(raw)) return null;
  const clean = sanitizeInstagramUsername(raw);
  return `https://instagram.com/${encodeURIComponent(clean)}`;
}

export function getInitials(fullName: string): string {
  const parts = fullName
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function splitFullName(fullName: string): { givenName: string; familyName: string } {
  const parts = fullName
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return { givenName: '', familyName: '' };
  if (parts.length === 1) return { givenName: parts[0], familyName: '' };
  return {
    givenName: parts[0],
    familyName: parts.slice(1).join(' '),
  };
}

export function formatRelativeDate(isoDate: string, now = new Date()): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '';

  const diffMs = now.getTime() - date.getTime();
  const timeStr = date.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  });

  if (diffMs >= 0 && diffMs < 60_000) {
    return 'Agora';
  }

  const isSameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (isSameDay) {
    return `Hoje, ${timeStr}`;
  }

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();
  if (isYesterday) {
    return `Ontem, ${timeStr}`;
  }

  const datePart = date.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: 'short',
  });
  return `${datePart}, ${timeStr}`;
}
