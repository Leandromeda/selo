import type { Contact, ContactInput, VaultConfig } from '../types/contact';
import { normalizeWhatsAppE164, sanitizeInstagramUsername } from '../utils/formatters';

const DB_NAME = 'selo_vault_db';
const DB_VERSION = 1;
const CONTACTS_STORE = 'contacts';
const CONFIG_STORE = 'config';
const CONFIG_KEY = 'vault_config';

const LS_CONTACTS_KEY = 'selo_contacts_v1';
const LS_CONFIG_KEY = 'selo_config_v1';

function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function openDatabase(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(CONTACTS_STORE)) {
          const store = db.createObjectStore(CONTACTS_STORE, { keyPath: 'id' });
          store.createIndex('createdAt', 'createdAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(CONFIG_STORE)) {
          db.createObjectStore(CONFIG_STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function readLocalContacts(): Contact[] {
  try {
    const raw = localStorage.getItem(LS_CONTACTS_KEY);
    return raw ? (JSON.parse(raw) as Contact[]) : [];
  } catch {
    return [];
  }
}

function writeLocalContacts(contacts: Contact[]): void {
  try {
    localStorage.setItem(LS_CONTACTS_KEY, JSON.stringify(contacts));
  } catch {
    // Ignore storage quota errors in restricted modes
  }
}

export class ContactRepository {
  private dbPromise: Promise<IDBDatabase | null> | null = null;

  private getDb(): Promise<IDBDatabase | null> {
    if (!this.dbPromise) {
      this.dbPromise = openDatabase();
    }
    return this.dbPromise;
  }

  async listContacts(): Promise<Contact[]> {
    const db = await this.getDb();
    if (!db) {
      return readLocalContacts().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }

    return new Promise((resolve) => {
      const tx = db.transaction(CONTACTS_STORE, 'readonly');
      const store = tx.objectStore(CONTACTS_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = (req.result as Contact[]) ?? [];
        rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        resolve(rows);
      };
      req.onerror = () => resolve(readLocalContacts());
    });
  }

  async addContact(input: ContactInput, defaultCountryCode = '55'): Promise<Contact> {
    const contact: Contact = {
      id: createId(),
      fullName: input.fullName.trim().replace(/\s+/g, ' '),
      whatsapp: normalizeWhatsAppE164(input.whatsapp, defaultCountryCode),
      instagram: sanitizeInstagramUsername(input.instagram),
      createdAt: new Date().toISOString(),
    };

    const db = await this.getDb();
    if (!db) {
      const all = readLocalContacts();
      all.unshift(contact);
      writeLocalContacts(all);
      return contact;
    }

    return new Promise((resolve, reject) => {
      const tx = db.transaction(CONTACTS_STORE, 'readwrite');
      tx.objectStore(CONTACTS_STORE).put(contact);
      tx.oncomplete = () => resolve(contact);
      tx.onerror = () => reject(tx.error);
    });
  }

  async updateContact(contact: Contact): Promise<Contact> {
    const db = await this.getDb();
    if (!db) {
      const all = readLocalContacts().map((c) => (c.id === contact.id ? contact : c));
      writeLocalContacts(all);
      return contact;
    }

    return new Promise((resolve, reject) => {
      const tx = db.transaction(CONTACTS_STORE, 'readwrite');
      tx.objectStore(CONTACTS_STORE).put(contact);
      tx.oncomplete = () => resolve(contact);
      tx.onerror = () => reject(tx.error);
    });
  }

  async deleteContact(id: string): Promise<void> {
    const db = await this.getDb();
    if (!db) {
      writeLocalContacts(readLocalContacts().filter((c) => c.id !== id));
      return;
    }

    return new Promise((resolve, reject) => {
      const tx = db.transaction(CONTACTS_STORE, 'readwrite');
      tx.objectStore(CONTACTS_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async markExported(ids: string[]): Promise<void> {
    const now = new Date().toISOString();
    const idSet = new Set(ids);
    const contacts = await this.listContacts();
    const updated = contacts
      .filter((c) => idSet.has(c.id))
      .map((c) => ({ ...c, exportedAt: now }));

    const db = await this.getDb();
    if (!db) {
      const all = readLocalContacts().map((c) =>
        idSet.has(c.id) ? { ...c, exportedAt: now } : c
      );
      writeLocalContacts(all);
      return;
    }

    return new Promise((resolve, reject) => {
      const tx = db.transaction(CONTACTS_STORE, 'readwrite');
      const store = tx.objectStore(CONTACTS_STORE);
      for (const item of updated) {
        store.put(item);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async clearAllContacts(): Promise<void> {
    const db = await this.getDb();
    if (!db) {
      writeLocalContacts([]);
      return;
    }

    return new Promise((resolve, reject) => {
      const tx = db.transaction(CONTACTS_STORE, 'readwrite');
      tx.objectStore(CONTACTS_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async getVaultConfig(): Promise<VaultConfig | null> {
    const db = await this.getDb();
    if (!db) {
      try {
        const raw = localStorage.getItem(LS_CONFIG_KEY);
        return raw ? (JSON.parse(raw) as VaultConfig) : null;
      } catch {
        return null;
      }
    }

    return new Promise((resolve) => {
      const tx = db.transaction(CONFIG_STORE, 'readonly');
      const req = tx.objectStore(CONFIG_STORE).get(CONFIG_KEY);
      req.onsuccess = () => resolve((req.result as VaultConfig | undefined) ?? null);
      req.onerror = () => resolve(null);
    });
  }

  async saveVaultConfig(config: VaultConfig): Promise<void> {
    const db = await this.getDb();
    if (!db) {
      try {
        localStorage.setItem(LS_CONFIG_KEY, JSON.stringify(config));
      } catch {
        // Ignore storage quota errors
      }
      return;
    }

    return new Promise((resolve, reject) => {
      const tx = db.transaction(CONFIG_STORE, 'readwrite');
      tx.objectStore(CONFIG_STORE).put(config, CONFIG_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
}

export const repository = new ContactRepository();
