export interface Contact {
  id: string;
  fullName: string;
  /** Stored normalized digits (e.g. "+5511999999999") or empty string */
  whatsapp: string;
  /** Stored clean Instagram username without leading "@" or empty string */
  instagram: string;
  /** ISO-8601 creation timestamp */
  createdAt: string;
  /** ISO-8601 timestamp of last Google Contacts export, if any */
  exportedAt?: string;
}

export interface ContactInput {
  fullName: string;
  whatsapp: string;
  instagram: string;
}

export interface VaultConfig {
  pinHash: string;
  pinSalt: string;
  /** Default country dialing code without "+" (e.g., "55" for Brazil) */
  defaultCountryCode: string;
  /** Auto-lock timeout in milliseconds while in the restricted area */
  autoLockMs: number;
  createdAt: string;
}

export type ExportMode = 'vcard' | 'google-csv';
