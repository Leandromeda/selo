import { icons } from './components/icons';
import {
  GOOGLE_CONTACTS_IMPORT_URL,
  exportCsvForGoogleContacts,
  exportVCardToGoogleContacts,
} from './services/export';
import {
  isAndroidNative,
  openNativeExternalUrl,
  setNativeVaultProtected,
} from './services/native';
import { repository } from './services/storage';
import type { Contact, VaultConfig } from './types/contact';
import { generateSalt, hashPin, verifyPin } from './utils/crypto';
import {
  buildInstagramUrl,
  buildWhatsAppUrl,
  formatInstagramDisplay,
  formatRelativeDate,
  formatWhatsAppDisplay,
  formatWhatsAppInput,
  getInitials,
  isValidInstagramUsername,
  isValidWhatsApp,
  normalizeWhatsAppE164,
  sanitizeInstagramUsername,
} from './utils/formatters';

type ViewMode = 'setup' | 'capture' | 'vault';
type FilterMode = 'all' | 'pending';
type ModalState =
  | { type: 'none' }
  | { type: 'pin-unlock'; entered: string; error: string }
  | { type: 'export'; scope: 'pending' | 'all'; csvExported: boolean }
  | { type: 'edit'; contact: Contact; error: string }
  | { type: 'settings'; changingPin: boolean; pinStep: 'new' | 'confirm'; draftPin: string; entered: string; error: string; confirmClear: boolean };

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export class SeloApp {
  private root: HTMLElement;
  private view: ViewMode = 'capture';
  private config: VaultConfig | null = null;
  private contacts: Contact[] = [];
  private searchQuery = '';
  private filter: FilterMode = 'all';
  private modal: ModalState = { type: 'none' };
  private confirmDeleteId: string | null = null;

  // First-time PIN setup state
  private setupStep: 'create' | 'confirm' = 'create';
  private setupDraftPin = '';
  private setupEntered = '';
  private setupError = '';

  // Capture form confirmation timer
  private confirmTimer: number | null = null;
  private showingConfirmation = false;

  // Discreet trigger tracking
  private holdTimer: number | null = null;
  private tapCount = 0;
  private tapResetTimer: number | null = null;

  // Auto-lock timer
  private inactivityTimer: number | null = null;

  // Toast timer
  private toastTimer: number | null = null;
  private toastMessage = '';
  private toastVisible = false;

  constructor(root: HTMLElement) {
    this.root = root;
  }

  async init(): Promise<void> {
    this.config = await repository.getVaultConfig();
    if (!this.config) {
      this.view = 'setup';
    } else {
      this.view = 'capture';
    }

    this.bindGlobalEvents();
    this.render();
  }

  private bindGlobalEvents(): void {
    // Automatically lock restricted area whenever the phone sleeps or user switches apps
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.view === 'vault') {
        this.lockVault(false);
      }
    });

    // Reset inactivity timer on interaction inside vault
    const bumpActivity = () => {
      if (this.view === 'vault') {
        this.resetInactivityTimer();
      }
    };
    window.addEventListener('pointerdown', bumpActivity, { passive: true });
    window.addEventListener('keydown', (event) => {
      bumpActivity();
      this.handleGlobalKeydown(event);
    });

    // Native Android lifecycle & Back button hooks
    window.__seloNativeHooks = {
      lockVault: () => {
        if (this.view === 'vault') {
          this.lockVault(false);
        }
      },
      handleBackPress: () => {
        if (this.modal.type !== 'none') {
          this.closeModal();
          return true;
        }
        if (this.view === 'vault') {
          this.lockVault(false);
          return true;
        }
        return false;
      },
    };
  }

  private handleGlobalKeydown(event: KeyboardEvent): void {
    // Discreet desktop shortcut: Ctrl+Shift+L or Cmd+Shift+L
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'l') {
      event.preventDefault();
      if (this.view === 'capture' && this.config) {
        this.openPinUnlock();
      } else if (this.view === 'vault') {
        this.lockVault(true);
      }
      return;
    }

    if (event.key === 'Escape' && this.modal.type !== 'none') {
      this.closeModal();
      return;
    }

    // Physical keyboard support for PIN entry screens
    const isSetupPin = this.view === 'setup';
    const isUnlockPin = this.modal.type === 'pin-unlock';
    const isChangePin = this.modal.type === 'settings' && this.modal.changingPin;

    if (!isSetupPin && !isUnlockPin && !isChangePin) return;

    if (/^[0-9]$/.test(event.key)) {
      event.preventDefault();
      void this.handlePinDigit(event.key);
    } else if (event.key === 'Backspace') {
      event.preventDefault();
      this.handlePinBackspace();
    }
  }

  private resetInactivityTimer(): void {
    if (this.inactivityTimer !== null) {
      window.clearTimeout(this.inactivityTimer);
      this.inactivityTimer = null;
    }
    const timeout = this.config?.autoLockMs ?? 120_000;
    if (timeout > 0 && this.view === 'vault') {
      this.inactivityTimer = window.setTimeout(() => {
        if (this.view === 'vault') {
          this.lockVault(false);
        }
      }, timeout);
    }
  }

  private showToast(message: string): void {
    this.toastMessage = message;
    this.toastVisible = true;
    const toastEl = document.getElementById('selo-toast');
    if (toastEl) {
      toastEl.textContent = message;
      toastEl.classList.add('visible');
    }
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(() => {
      this.toastVisible = false;
      const el = document.getElementById('selo-toast');
      if (el) el.classList.remove('visible');
    }, 2800);
  }

  private async openVault(): Promise<void> {
    this.contacts = await repository.listContacts();
    this.view = 'vault';
    this.modal = { type: 'none' };
    this.confirmDeleteId = null;
    setNativeVaultProtected(true);
    this.resetInactivityTimer();
    this.render();
  }

  private lockVault(withToast: boolean): void {
    if (this.inactivityTimer !== null) {
      window.clearTimeout(this.inactivityTimer);
      this.inactivityTimer = null;
    }
    setNativeVaultProtected(false);
    this.view = 'capture';
    this.modal = { type: 'none' };
    this.searchQuery = '';
    this.confirmDeleteId = null;
    this.contacts = []; // Keep sensitive contacts out of memory while locked
    this.render();
    if (withToast) {
      this.showToast('Modo festa ativado');
    }
  }

  private openPinUnlock(): void {
    if (!this.config) return;
    this.modal = { type: 'pin-unlock', entered: '', error: '' };
    this.render();
  }

  private closeModal(): void {
    this.modal = { type: 'none' };
    this.render();
  }

  private async handlePinDigit(digit: string): Promise<void> {
    if (this.view === 'setup') {
      if (this.setupEntered.length >= 4) return;
      this.setupEntered += digit;
      this.setupError = '';
      this.render();

      if (this.setupEntered.length === 4) {
        if (this.setupStep === 'create') {
          this.setupDraftPin = this.setupEntered;
          this.setupEntered = '';
          this.setupStep = 'confirm';
          window.setTimeout(() => this.render(), 140);
        } else {
          if (this.setupEntered === this.setupDraftPin) {
            const salt = generateSalt();
            const pinHash = await hashPin(this.setupEntered, salt);
            const config: VaultConfig = {
              pinHash,
              pinSalt: salt,
              defaultCountryCode: '55',
              autoLockMs: 120_000,
              createdAt: new Date().toISOString(),
            };
            await repository.saveVaultConfig(config);
            this.config = config;
            this.view = 'capture';
            this.setupEntered = '';
            this.setupDraftPin = '';
            this.setupStep = 'create';
            this.render();
            this.showToast('PIN configurado. Pronto para usar.');
          } else {
            this.setupError = 'Os PINs não coincidem. Tente novamente.';
            this.setupEntered = '';
            this.setupDraftPin = '';
            this.setupStep = 'create';
            this.render();
          }
        }
      }
      return;
    }

    if (this.modal.type === 'pin-unlock' && this.config) {
      if (this.modal.entered.length >= 4) return;
      this.modal.entered += digit;
      this.modal.error = '';
      this.render();

      if (this.modal.entered.length === 4) {
        const ok = await verifyPin(this.modal.entered, this.config.pinSalt, this.config.pinHash);
        if (ok) {
          await this.openVault();
        } else {
          this.modal.error = 'PIN incorreto';
          this.modal.entered = '';
          this.render();
        }
      }
      return;
    }

    if (this.modal.type === 'settings' && this.modal.changingPin && this.config) {
      if (this.modal.entered.length >= 4) return;
      this.modal.entered += digit;
      this.modal.error = '';
      this.render();

      if (this.modal.entered.length === 4) {
        if (this.modal.pinStep === 'new') {
          this.modal.draftPin = this.modal.entered;
          this.modal.entered = '';
          this.modal.pinStep = 'confirm';
          window.setTimeout(() => this.render(), 140);
        } else if (this.modal.entered === this.modal.draftPin) {
          const salt = generateSalt();
          const pinHash = await hashPin(this.modal.entered, salt);
          const updated: VaultConfig = {
            ...this.config,
            pinSalt: salt,
            pinHash,
          };
          await repository.saveVaultConfig(updated);
          this.config = updated;
          this.modal.changingPin = false;
          this.modal.entered = '';
          this.modal.draftPin = '';
          this.modal.pinStep = 'new';
          this.render();
          this.showToast('PIN atualizado com sucesso');
        } else {
          this.modal.error = 'Os PINs não coincidem';
          this.modal.entered = '';
          this.modal.draftPin = '';
          this.modal.pinStep = 'new';
          this.render();
        }
      }
    }
  }

  private handlePinBackspace(): void {
    if (this.view === 'setup') {
      this.setupEntered = this.setupEntered.slice(0, -1);
      this.render();
      return;
    }
    if (this.modal.type === 'pin-unlock') {
      this.modal.entered = this.modal.entered.slice(0, -1);
      this.render();
      return;
    }
    if (this.modal.type === 'settings' && this.modal.changingPin) {
      this.modal.entered = this.modal.entered.slice(0, -1);
      this.render();
    }
  }

  private renderPinPad(entered: string, error: string): string {
    const dots = [0, 1, 2, 3]
      .map((i) => {
        const cls = error ? 'pin-dot error' : i < entered.length ? 'pin-dot filled' : 'pin-dot';
        return `<span class="${cls}"></span>`;
      })
      .join('');

    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'back'];

    return `
      <div class="pin-dots ${error ? 'shake' : ''}" aria-label="PIN de 4 dígitos">${dots}</div>
      <div class="pin-error-msg" role="alert">${escapeHtml(error)}</div>
      <div class="keypad">
        ${keys
          .map((key) => {
            if (key === '') return `<span class="key-btn empty" aria-hidden="true"></span>`;
            if (key === 'back') {
              return `<button type="button" class="key-btn utility" data-pin-back aria-label="Apagar dígito">
                <span class="icon">${icons.backspace}</span>
              </button>`;
            }
            return `<button type="button" class="key-btn" data-pin-digit="${key}">${key}</button>`;
          })
          .join('')}
      </div>
    `;
  }

  private renderSetupView(): string {
    const title = this.setupStep === 'create' ? 'Defina seu PIN privado' : 'Confirme seu PIN';
    const subtitle =
      this.setupStep === 'create'
        ? 'Seus contatos ficam ocultos em uma área restrita. Escolha 4 dígitos só seus.'
        : 'Digite os mesmos 4 dígitos para confirmar.';

    return `
      <main class="capture-shell">
        <header class="brand-bar">
          <div class="brand-trigger" aria-label="Selo">
            <span class="icon">${icons.seloMark}</span>
            <span class="brand-name">selo</span>
          </div>
        </header>

        <section class="capture-main">
          <div class="capture-card">
            <div class="capture-header" style="margin-bottom: 16px;">
              <h1 class="capture-title">${title}</h1>
              <p class="capture-subtitle">${subtitle}</p>
            </div>

            <div class="gesture-tip">
              <span class="icon">${icons.shield}</span>
              <div>
                Para abrir seus contatos discretamente depois, <strong>segure o logo "selo"</strong> no topo ou dê <strong>3 toques rápidos</strong> nele.
              </div>
            </div>

            ${this.renderPinPad(this.setupEntered, this.setupError)}
          </div>
        </section>

        <footer class="capture-footer">Armazenado apenas neste dispositivo</footer>
      </main>
    `;
  }

  private renderCaptureView(): string {
    return `
      <main class="capture-shell">
        <header class="brand-bar">
          <button
            type="button"
            id="brand-trigger"
            class="brand-trigger"
            aria-label="Selo"
          >
            <span class="icon">${icons.seloMark}</span>
            <span class="brand-name">selo</span>
          </button>
        </header>

        <section class="capture-main">
          <div class="capture-card">
            <div class="capture-header">
              <h1 class="capture-title">Deixe seu contato</h1>
              <p class="capture-subtitle">Preencha abaixo para continuarmos em contato.</p>
            </div>

            <form id="capture-form" class="contact-form" novalidate autocomplete="off">
              <div class="field">
                <label class="field-label" for="input-fullname">Nome completo</label>
                <div class="input-wrap">
                  <span class="icon input-icon">${icons.user}</span>
                  <input
                    id="input-fullname"
                    name="fullName"
                    type="text"
                    class="field-input"
                    placeholder="Seu nome e sobrenome"
                    autocomplete="off"
                    autocapitalize="words"
                    spellcheck="false"
                    required
                  />
                </div>
              </div>

              <div class="field">
                <label class="field-label" for="input-whatsapp">WhatsApp</label>
                <div class="input-wrap">
                  <span class="icon input-icon">${icons.whatsapp}</span>
                  <input
                    id="input-whatsapp"
                    name="whatsapp"
                    type="tel"
                    inputmode="tel"
                    class="field-input tabular"
                    placeholder="(11) 99999-9999"
                    autocomplete="off"
                  />
                </div>
              </div>

              <div class="field">
                <label class="field-label" for="input-instagram">Instagram</label>
                <div class="input-wrap">
                  <span class="icon input-icon">${icons.instagram}</span>
                  <span class="input-prefix" aria-hidden="true">@</span>
                  <input
                    id="input-instagram"
                    name="instagram"
                    type="text"
                    class="field-input"
                    placeholder="seuusuario"
                    autocomplete="off"
                    autocapitalize="none"
                    autocorrect="off"
                    spellcheck="false"
                  />
                </div>
              </div>

              <div id="capture-error" class="form-error" role="alert"></div>

              <button id="submit-contact-btn" type="submit" class="btn btn-primary">
                Salvar contato
              </button>
            </form>

            <div id="save-confirmation" class="save-confirmation ${this.showingConfirmation ? 'visible' : ''}">
              <div class="confirm-ring">
                <span class="icon">${icons.check}</span>
              </div>
              <div class="confirm-title">Contato salvo</div>
              <p class="confirm-sub">Obrigado! Já pode devolver o celular.</p>
              <button type="button" id="reset-capture-btn" class="btn btn-ghost" style="margin-top: 6px;">
                Novo contato
              </button>
            </div>
          </div>
        </section>

        <footer class="capture-footer"></footer>
      </main>
    `;
  }

  private getFilteredContacts(): Contact[] {
    const query = this.searchQuery.trim().toLowerCase();
    const digitsQuery = query.replace(/\D/g, '');
    return this.contacts.filter((contact) => {
      if (this.filter === 'pending' && contact.exportedAt) return false;
      if (!query) return true;
      const nameMatch = contact.fullName.toLowerCase().includes(query);
      const igMatch = contact.instagram.toLowerCase().includes(query.replace(/^@/, ''));
      const waMatch = digitsQuery.length > 0 && contact.whatsapp.replace(/\D/g, '').includes(digitsQuery);
      return nameMatch || igMatch || waMatch;
    });
  }

  private renderContactCard(contact: Contact): string {
    const country = this.config?.defaultCountryCode ?? '55';
    const waUrl = buildWhatsAppUrl(contact.whatsapp, country);
    const waDisplay = formatWhatsAppDisplay(contact.whatsapp, country);
    const igUrl = buildInstagramUrl(contact.instagram);
    const igDisplay = formatInstagramDisplay(contact.instagram);
    const isConfirmingDelete = this.confirmDeleteId === contact.id;

    return `
      <article class="contact-card" data-contact-id="${escapeHtml(contact.id)}">
        <div class="contact-top">
          <div class="avatar" aria-hidden="true">${escapeHtml(getInitials(contact.fullName))}</div>
          <div class="contact-meta">
            <div class="contact-name">${escapeHtml(contact.fullName)}</div>
            <div class="contact-subline">
              <span>${escapeHtml(formatRelativeDate(contact.createdAt))}</span>
              ${
                contact.exportedAt
                  ? `<span class="exported-tag"><span class="icon">${icons.check}</span>Google Contatos</span>`
                  : ''
              }
            </div>
          </div>
          <div class="card-menu">
            ${
              isConfirmingDelete
                ? `
                  <button type="button" class="btn btn-danger" style="padding: 6px 10px; font-size: 12.5px;" data-confirm-delete="${escapeHtml(contact.id)}">Excluir</button>
                  <button type="button" class="btn btn-ghost" style="padding: 6px 8px; font-size: 12.5px;" data-cancel-delete>Cancelar</button>
                `
                : `
                  <button type="button" class="mini-btn google" title="Exportar para Google Contatos" aria-label="Exportar ${escapeHtml(contact.fullName)} para Google Contatos" data-export-one="${escapeHtml(contact.id)}">
                    <span class="icon">${icons.googleContacts}</span>
                  </button>
                  <button type="button" class="mini-btn" title="Editar contato" aria-label="Editar ${escapeHtml(contact.fullName)}" data-edit-contact="${escapeHtml(contact.id)}">
                    <span class="icon">${icons.edit}</span>
                  </button>
                  <button type="button" class="mini-btn danger" title="Excluir contato" aria-label="Excluir ${escapeHtml(contact.fullName)}" data-request-delete="${escapeHtml(contact.id)}">
                    <span class="icon">${icons.trash}</span>
                  </button>
                `
            }
          </div>
        </div>

        <div class="platform-links">
          ${
            waUrl
              ? `
                <a class="platform-link whatsapp" href="${escapeHtml(waUrl)}" target="_blank" rel="noopener noreferrer">
                  <span class="platform-link-left">
                    <span class="icon">${icons.whatsapp}</span>
                    <span class="platform-link-text">
                      <span class="platform-label">Abrir WhatsApp</span>
                      <span class="platform-value">${escapeHtml(waDisplay)}</span>
                    </span>
                  </span>
                  <span class="icon platform-arrow">${icons.arrowUpRight}</span>
                </a>
              `
              : ''
          }
          ${
            igUrl
              ? `
                <a class="platform-link instagram" href="${escapeHtml(igUrl)}" target="_blank" rel="noopener noreferrer">
                  <span class="platform-link-left">
                    <span class="icon">${icons.instagram}</span>
                    <span class="platform-link-text">
                      <span class="platform-label">Abrir Instagram</span>
                      <span class="platform-value">${escapeHtml(igDisplay)}</span>
                    </span>
                  </span>
                  <span class="icon platform-arrow">${icons.arrowUpRight}</span>
                </a>
              `
              : ''
          }
        </div>
      </article>
    `;
  }

  private renderVaultView(): string {
    const filtered = this.getFilteredContacts();
    const totalCount = this.contacts.length;
    const pendingCount = this.contacts.filter((c) => !c.exportedAt).length;

    return `
      <main class="vault-shell">
        <header class="vault-header">
          <div class="vault-title-group">
            <div class="vault-title-row">
              <h1 class="vault-title">Contatos</h1>
            </div>
            <span class="vault-count">
              ${totalCount === 1 ? '1 contato salvo' : `${totalCount} contatos salvos`}
            </span>
          </div>

          <div class="vault-actions">
            <button type="button" id="open-settings-btn" class="icon-btn" title="Configurações" aria-label="Configurações">
              <span class="icon">${icons.settings}</span>
            </button>
            <button type="button" id="lock-vault-btn" class="lock-pill">
              <span class="icon">${icons.lock}</span>
              <span>Modo Festa</span>
            </button>
          </div>
        </header>

        <section class="vault-toolbar">
          <div class="search-row">
            <div class="search-wrap">
              <span class="icon">${icons.search}</span>
              <input
                id="vault-search"
                type="search"
                class="search-input"
                placeholder="Buscar contato..."
                value="${escapeHtml(this.searchQuery)}"
                autocomplete="off"
              />
            </div>

            <button
              type="button"
              id="open-export-btn"
              class="export-bar-btn"
              ${totalCount === 0 ? 'disabled' : ''}
            >
              <span class="icon">${icons.googleContacts}</span>
              <span>Google Contatos</span>
            </button>
          </div>

          <div class="filter-strip">
            <div class="filter-tabs" role="tablist">
              <button type="button" role="tab" class="filter-tab ${this.filter === 'all' ? 'active' : ''}" data-filter="all">
                Todos (${totalCount})
              </button>
              <button type="button" role="tab" class="filter-tab ${this.filter === 'pending' ? 'active' : ''}" data-filter="pending">
                Não exportados (${pendingCount})
              </button>
            </div>
            <span class="vault-hint">Bloqueia ao sair</span>
          </div>
        </section>

        <section class="contact-list" aria-live="polite">
          ${
            filtered.length > 0
              ? filtered.map((c) => this.renderContactCard(c)).join('')
              : `
                <div class="empty-state">
                  <span class="icon">${icons.user}</span>
                  <div class="empty-title">${
                    totalCount === 0
                      ? 'Nenhum contato ainda'
                      : 'Nenhum contato encontrado'
                  }</div>
                  <p class="empty-desc">${
                    totalCount === 0
                      ? 'Ative o Modo Festa para passar seu celular e coletar novos contatos.'
                      : 'Tente buscar por outro nome, número ou @username.'
                  }</p>
                </div>
              `
          }
        </section>
      </main>
    `;
  }

  private renderModal(): string {
    if (this.modal.type === 'none') return '';

    if (this.modal.type === 'pin-unlock') {
      return `
        <div class="backdrop" data-close-backdrop>
          <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="pin-sheet-title">
            <div class="sheet-header">
              <h2 id="pin-sheet-title" class="sheet-title">Área restrita</h2>
              <button type="button" class="icon-btn" style="width: 34px; height: 34px;" data-close-modal aria-label="Fechar">
                <span class="icon">${icons.close}</span>
              </button>
            </div>
            <p class="sheet-subtitle" style="margin-bottom: 6px;">Digite seu PIN de 4 dígitos para ver seus contatos salvos.</p>
            ${this.renderPinPad(this.modal.entered, this.modal.error)}
          </div>
        </div>
      `;
    }

    if (this.modal.type === 'export') {
      const pendingContacts = this.contacts.filter((c) => !c.exportedAt);
      const selectedContacts =
        this.modal.scope === 'pending' && pendingContacts.length > 0
          ? pendingContacts
          : this.contacts;
      const effectiveScope =
        this.modal.scope === 'pending' && pendingContacts.length > 0 ? 'pending' : 'all';

      return `
        <div class="backdrop" data-close-backdrop>
          <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="export-sheet-title">
            <div class="sheet-header">
              <h2 id="export-sheet-title" class="sheet-title">Exportar para Google Contatos</h2>
              <button type="button" class="icon-btn" style="width: 34px; height: 34px;" data-close-modal aria-label="Fechar">
                <span class="icon">${icons.close}</span>
              </button>
            </div>

            <div class="export-scope-row">
              <button
                type="button"
                class="scope-chip ${effectiveScope === 'pending' ? 'active' : ''}"
                data-export-scope="pending"
                ${pendingContacts.length === 0 ? 'disabled style="opacity:0.45;cursor:not-allowed;"' : ''}
              >
                <span class="scope-chip-title">Não exportados</span>
                <span class="scope-chip-count">${pendingContacts.length} ${pendingContacts.length === 1 ? 'contato' : 'contatos'}</span>
              </button>

              <button
                type="button"
                class="scope-chip ${effectiveScope === 'all' ? 'active' : ''}"
                data-export-scope="all"
              >
                <span class="scope-chip-title">Todos os contatos</span>
                <span class="scope-chip-count">${this.contacts.length} ${this.contacts.length === 1 ? 'contato' : 'contatos'}</span>
              </button>
            </div>

            <div class="export-option-list">
              <button type="button" class="export-option" id="btn-export-vcard" ${selectedContacts.length === 0 ? 'disabled' : ''}>
                <div class="export-option-icon">
                  <span class="icon">${icons.upload}</span>
                </div>
                <div class="export-option-body">
                  <div class="export-option-title">Direto no celular (vCard .vcf)</div>
                  <p class="export-option-desc">
                    Envia ou baixa o arquivo .vcf compatível com o app Google Contatos (Android) e Contatos (iOS) com nome, WhatsApp e link do Instagram.
                  </p>
                </div>
              </button>

              <button type="button" class="export-option" id="btn-export-csv" ${selectedContacts.length === 0 ? 'disabled' : ''}>
                <div class="export-option-icon">
                  <span class="icon">${icons.download}</span>
                </div>
                <div class="export-option-body">
                  <div class="export-option-title">Google Contatos Web (CSV oficial)</div>
                  <p class="export-option-desc">
                    Baixa o CSV no padrão oficial do Google Contatos (com marcador "Selo") para importar em contacts.google.com.
                  </p>
                </div>
              </button>
            </div>

            ${
              this.modal.csvExported
                ? `
                  <div class="google-web-banner">
                    <p>Arquivo CSV pronto. Abra o Google Contatos e clique em <strong>Importar</strong> no menu lateral.</p>
                    <a class="google-web-link" href="${GOOGLE_CONTACTS_IMPORT_URL}" target="_blank" rel="noopener noreferrer">
                      <span>Abrir Google Contatos</span>
                      <span class="icon">${icons.externalLink}</span>
                    </a>
                  </div>
                `
                : ''
            }
          </div>
        </div>
      `;
    }

    if (this.modal.type === 'edit') {
      const { contact, error } = this.modal;
      const country = this.config?.defaultCountryCode ?? '55';
      return `
        <div class="backdrop" data-close-backdrop>
          <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="edit-sheet-title">
            <div class="sheet-header">
              <h2 id="edit-sheet-title" class="sheet-title">Editar contato</h2>
              <button type="button" class="icon-btn" style="width: 34px; height: 34px;" data-close-modal aria-label="Fechar">
                <span class="icon">${icons.close}</span>
              </button>
            </div>

            <form id="edit-contact-form" class="contact-form" novalidate>
              <div class="field">
                <label class="field-label" for="edit-fullname">Nome completo</label>
                <div class="input-wrap">
                  <span class="icon input-icon">${icons.user}</span>
                  <input id="edit-fullname" type="text" class="field-input" value="${escapeHtml(contact.fullName)}" required />
                </div>
              </div>

              <div class="field">
                <label class="field-label" for="edit-whatsapp">WhatsApp</label>
                <div class="input-wrap">
                  <span class="icon input-icon">${icons.whatsapp}</span>
                  <input id="edit-whatsapp" type="tel" inputmode="tel" class="field-input tabular" value="${escapeHtml(formatWhatsAppDisplay(contact.whatsapp, country))}" placeholder="(11) 99999-9999" />
                </div>
              </div>

              <div class="field">
                <label class="field-label" for="edit-instagram">Instagram</label>
                <div class="input-wrap">
                  <span class="icon input-icon">${icons.instagram}</span>
                  <span class="input-prefix">@</span>
                  <input id="edit-instagram" type="text" class="field-input" value="${escapeHtml(contact.instagram)}" placeholder="usuario" />
                </div>
              </div>

              <div class="form-error ${error ? 'visible' : ''}">${escapeHtml(error)}</div>

              <button type="submit" class="btn btn-primary">Salvar alterações</button>
            </form>
          </div>
        </div>
      `;
    }

    if (this.modal.type === 'settings' && this.config) {
      if (this.modal.changingPin) {
        return `
          <div class="backdrop" data-close-backdrop>
            <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="change-pin-title">
              <div class="sheet-header">
                <h2 id="change-pin-title" class="sheet-title">${
                  this.modal.pinStep === 'new' ? 'Novo PIN' : 'Confirme o novo PIN'
                }</h2>
                <button type="button" class="icon-btn" style="width: 34px; height: 34px;" id="cancel-pin-change" aria-label="Voltar">
                  <span class="icon">${icons.close}</span>
                </button>
              </div>
              <p class="sheet-subtitle" style="margin-bottom: 6px;">${
                this.modal.pinStep === 'new'
                  ? 'Digite o novo PIN de 4 dígitos.'
                  : 'Repita os 4 dígitos para confirmar.'
              }</p>
              ${this.renderPinPad(this.modal.entered, this.modal.error)}
            </div>
          </div>
        `;
      }

      return `
        <div class="backdrop" data-close-backdrop>
          <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="settings-sheet-title">
            <div class="sheet-header">
              <h2 id="settings-sheet-title" class="sheet-title">Configurações</h2>
              <button type="button" class="icon-btn" style="width: 34px; height: 34px;" data-close-modal aria-label="Fechar">
                <span class="icon">${icons.close}</span>
              </button>
            </div>

            <div class="settings-group">
              <div class="gesture-tip" style="margin-bottom: 0;">
                <span class="icon">${icons.shield}</span>
                <div>
                  Acesso discreto: <strong>segure o logo "selo"</strong> no topo ou dê <strong>3 toques rápidos</strong> (ou <strong>Ctrl+Shift+L</strong> no desktop).
                </div>
              </div>

              <div class="field">
                <label class="field-label" for="setting-country">DDI padrão para links WhatsApp</label>
                <select id="setting-country" class="setting-select">
                  <option value="55" ${this.config.defaultCountryCode === '55' ? 'selected' : ''}>+55 Brasil</option>
                  <option value="1" ${this.config.defaultCountryCode === '1' ? 'selected' : ''}>+1 EUA / Canadá</option>
                  <option value="351" ${this.config.defaultCountryCode === '351' ? 'selected' : ''}>+351 Portugal</option>
                  <option value="44" ${this.config.defaultCountryCode === '44' ? 'selected' : ''}>+44 Reino Unido</option>
                  <option value="34" ${this.config.defaultCountryCode === '34' ? 'selected' : ''}>+34 Espanha</option>
                  <option value="54" ${this.config.defaultCountryCode === '54' ? 'selected' : ''}>+54 Argentina</option>
                </select>
              </div>

              <div class="field">
                <label class="field-label" for="setting-autolock">Bloqueio automático por inatividade</label>
                <select id="setting-autolock" class="setting-select">
                  <option value="60000" ${this.config.autoLockMs === 60_000 ? 'selected' : ''}>1 minuto</option>
                  <option value="120000" ${this.config.autoLockMs === 120_000 ? 'selected' : ''}>2 minutos</option>
                  <option value="300000" ${this.config.autoLockMs === 300_000 ? 'selected' : ''}>5 minutos</option>
                  <option value="0" ${this.config.autoLockMs === 0 ? 'selected' : ''}>Somente ao sair do app</option>
                </select>
              </div>

              <button type="button" id="start-pin-change" class="btn btn-secondary" style="width: 100%;">
                Alterar PIN de 4 dígitos
              </button>

              <div class="divider"></div>

              ${
                this.modal.confirmClear
                  ? `
                    <div style="display:flex; gap:8px;">
                      <button type="button" id="confirm-clear-all" class="btn btn-danger" style="flex:1;">Confirmar exclusão</button>
                      <button type="button" id="cancel-clear-all" class="btn btn-secondary" style="flex:1;">Cancelar</button>
                    </div>
                  `
                  : `
                    <button type="button" id="request-clear-all" class="btn btn-danger" style="width: 100%;" ${this.contacts.length === 0 ? 'disabled' : ''}>
                      Apagar todos os contatos
                    </button>
                  `
              }
            </div>
          </div>
        </div>
      `;
    }

    return '';
  }

  private render(): void {
    const activeSearchFocused = document.activeElement?.id === 'vault-search';
    const searchSelectionEnd =
      activeSearchFocused && document.activeElement instanceof HTMLInputElement
        ? document.activeElement.selectionStart
        : null;

    let bodyHtml = '';
    if (this.view === 'setup') {
      bodyHtml = this.renderSetupView();
    } else if (this.view === 'capture') {
      bodyHtml = this.renderCaptureView();
    } else {
      bodyHtml = this.renderVaultView();
    }

    this.root.innerHTML = `
      ${bodyHtml}
      ${this.renderModal()}
      <div id="selo-toast" class="toast ${this.toastVisible ? 'visible' : ''}" role="status" aria-live="polite">
        ${escapeHtml(this.toastMessage)}
      </div>
    `;

    this.bindRenderedEvents();

    if (activeSearchFocused) {
      const searchEl = document.getElementById('vault-search') as HTMLInputElement | null;
      if (searchEl) {
        searchEl.focus();
        if (searchSelectionEnd !== null) {
          searchEl.setSelectionRange(searchSelectionEnd, searchSelectionEnd);
        }
      }
    }
  }

  private bindRenderedEvents(): void {
    // PIN keypad buttons
    this.root.querySelectorAll<HTMLButtonElement>('[data-pin-digit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const digit = btn.dataset.pinDigit;
        if (digit) void this.handlePinDigit(digit);
      });
    });

    this.root.querySelector('[data-pin-back]')?.addEventListener('click', () => {
      this.handlePinBackspace();
    });

    // Modal close buttons & backdrop
    this.root.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => this.closeModal());
    });
    this.root.querySelector('[data-close-backdrop]')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) this.closeModal();
    });

    if (this.view === 'capture') {
      this.bindCaptureEvents();
    } else if (this.view === 'vault') {
      this.bindVaultEvents();
    }
  }

  private bindCaptureEvents(): void {
    // Discreet brand trigger: Long press (~650ms) OR Triple-tap (3 taps within 700ms)
    const brandBtn = document.getElementById('brand-trigger');
    if (brandBtn) {
      const clearHold = () => {
        if (this.holdTimer !== null) {
          window.clearTimeout(this.holdTimer);
          this.holdTimer = null;
        }
        brandBtn.classList.remove('holding');
      };

      brandBtn.addEventListener('pointerdown', () => {
        brandBtn.classList.add('holding');
        this.holdTimer = window.setTimeout(() => {
          clearHold();
          this.tapCount = 0;
          this.openPinUnlock();
        }, 650);
      });

      brandBtn.addEventListener('pointerup', clearHold);
      brandBtn.addEventListener('pointerleave', clearHold);
      brandBtn.addEventListener('pointercancel', clearHold);

      brandBtn.addEventListener('click', () => {
        this.tapCount += 1;
        if (this.tapResetTimer !== null) {
          window.clearTimeout(this.tapResetTimer);
        }
        if (this.tapCount >= 3) {
          this.tapCount = 0;
          this.openPinUnlock();
        } else {
          this.tapResetTimer = window.setTimeout(() => {
            this.tapCount = 0;
          }, 700);
        }
      });
    }

    const form = document.getElementById('capture-form') as HTMLFormElement | null;
    const nameInput = document.getElementById('input-fullname') as HTMLInputElement | null;
    const waInput = document.getElementById('input-whatsapp') as HTMLInputElement | null;
    const igInput = document.getElementById('input-instagram') as HTMLInputElement | null;
    const errorEl = document.getElementById('capture-error');

    waInput?.addEventListener('input', () => {
      waInput.value = formatWhatsAppInput(waInput.value);
    });

    igInput?.addEventListener('blur', () => {
      if (igInput.value.trim()) {
        igInput.value = sanitizeInstagramUsername(igInput.value);
      }
    });

    form?.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!nameInput || !waInput || !igInput || !errorEl) return;

      const fullName = nameInput.value.trim();
      const rawWa = waInput.value.trim();
      const rawIg = igInput.value.trim();
      const country = this.config?.defaultCountryCode ?? '55';

      const showError = (msg: string) => {
        errorEl.textContent = msg;
        errorEl.classList.add('visible');
      };

      if (fullName.length < 2) {
        showError('Informe o nome completo.');
        nameInput.focus();
        return;
      }

      if (!rawWa && !rawIg) {
        showError('Informe pelo menos o WhatsApp ou o Instagram.');
        waInput.focus();
        return;
      }

      if (rawWa && !isValidWhatsApp(rawWa, country)) {
        showError('Número de WhatsApp inválido. Inclua o DDD.');
        waInput.focus();
        return;
      }

      if (rawIg && !isValidInstagramUsername(rawIg)) {
        showError('Usuário do Instagram inválido.');
        igInput.focus();
        return;
      }

      errorEl.classList.remove('visible');
      await repository.addContact(
        {
          fullName,
          whatsapp: rawWa,
          instagram: rawIg,
        },
        country
      );

      nameInput.value = '';
      waInput.value = '';
      igInput.value = '';
      this.showingConfirmation = true;

      const overlay = document.getElementById('save-confirmation');
      overlay?.classList.add('visible');

      if (this.confirmTimer !== null) window.clearTimeout(this.confirmTimer);
      this.confirmTimer = window.setTimeout(() => {
        this.showingConfirmation = false;
        document.getElementById('save-confirmation')?.classList.remove('visible');
      }, 2100);
    });

    document.getElementById('reset-capture-btn')?.addEventListener('click', () => {
      if (this.confirmTimer !== null) window.clearTimeout(this.confirmTimer);
      this.showingConfirmation = false;
      document.getElementById('save-confirmation')?.classList.remove('visible');
      nameInput?.focus();
    });
  }

  private bindVaultEvents(): void {
    document.getElementById('lock-vault-btn')?.addEventListener('click', () => {
      this.lockVault(true);
    });

    document.getElementById('open-settings-btn')?.addEventListener('click', () => {
      this.modal = {
        type: 'settings',
        changingPin: false,
        pinStep: 'new',
        draftPin: '',
        entered: '',
        error: '',
        confirmClear: false,
      };
      this.render();
    });

    document.getElementById('open-export-btn')?.addEventListener('click', () => {
      const hasPending = this.contacts.some((c) => !c.exportedAt);
      this.modal = {
        type: 'export',
        scope: hasPending ? 'pending' : 'all',
        csvExported: false,
      };
      this.render();
    });

    const searchInput = document.getElementById('vault-search') as HTMLInputElement | null;
    searchInput?.addEventListener('input', () => {
      this.searchQuery = searchInput.value;
      this.render();
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.filter as FilterMode;
        if (next === 'all' || next === 'pending') {
          this.filter = next;
          this.render();
        }
      });
    });

    // Open WhatsApp, Instagram, and Google Contacts links via native Android intents when inside APK
    if (isAndroidNative()) {
      this.root.querySelectorAll<HTMLAnchorElement>('.platform-link, .google-web-link').forEach((link) => {
        link.addEventListener('click', (e) => {
          const href = link.getAttribute('href');
          if (href && openNativeExternalUrl(href)) {
            e.preventDefault();
          }
        });
      });
    }

    // Single-contact Google Contacts export
    this.root.querySelectorAll<HTMLButtonElement>('[data-export-one]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.exportOne;
        const contact = this.contacts.find((c) => c.id === id);
        if (!contact) return;
        try {
          const res = await exportVCardToGoogleContacts(
            [contact],
            this.config?.defaultCountryCode ?? '55'
          );
          await repository.markExported([contact.id]);
          this.contacts = await repository.listContacts();
          this.render();
          const msg =
            res.method === 'native-insert'
              ? `Abrindo ${contact.fullName} no Google Contatos`
              : res.method === 'native-vcard'
                ? `Importando ${contact.fullName} no Google Contatos`
                : res.method === 'share'
                  ? `Contato de ${contact.fullName} enviado`
                  : `vCard baixado (${res.filename}) — abra para salvar no Google Contatos`;
          this.showToast(msg);
        } catch (err) {
          if (!(err instanceof DOMException && err.name === 'AbortError')) {
            this.showToast('Não foi possível exportar o contato');
          }
        }
      });
    });

    // Edit contact
    this.root.querySelectorAll<HTMLButtonElement>('[data-edit-contact]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.editContact;
        const contact = this.contacts.find((c) => c.id === id);
        if (!contact) return;
        this.modal = { type: 'edit', contact: { ...contact }, error: '' };
        this.render();
      });
    });

    // Delete contact (2-step inline confirmation)
    this.root.querySelectorAll<HTMLButtonElement>('[data-request-delete]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.confirmDeleteId = btn.dataset.requestDelete ?? null;
        this.render();
      });
    });

    this.root.querySelectorAll('[data-cancel-delete]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.confirmDeleteId = null;
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-confirm-delete]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.confirmDelete;
        if (!id) return;
        await repository.deleteContact(id);
        this.confirmDeleteId = null;
        this.contacts = await repository.listContacts();
        this.render();
        this.showToast('Contato removido');
      });
    });

    // Export modal events
    if (this.modal.type === 'export') {
      this.root.querySelectorAll<HTMLButtonElement>('[data-export-scope]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (this.modal.type !== 'export') return;
          const scope = btn.dataset.exportScope as 'pending' | 'all';
          this.modal.scope = scope;
          this.modal.csvExported = false;
          this.render();
        });
      });

      const getTargetContacts = (): Contact[] => {
        if (this.modal.type !== 'export') return [];
        const pending = this.contacts.filter((c) => !c.exportedAt);
        if (this.modal.scope === 'pending' && pending.length > 0) return pending;
        return this.contacts;
      };

      document.getElementById('btn-export-vcard')?.addEventListener('click', async () => {
        const targets = getTargetContacts();
        if (targets.length === 0) return;
        try {
          const res = await exportVCardToGoogleContacts(
            targets,
            this.config?.defaultCountryCode ?? '55'
          );
          await repository.markExported(targets.map((c) => c.id));
          this.contacts = await repository.listContacts();
          this.closeModal();
          const msg =
            res.method === 'native-insert'
              ? 'Abrindo contato no Google Contatos'
              : res.method === 'native-vcard'
                ? `Importando ${res.count} contato(s) no Google Contatos`
                : res.method === 'share'
                  ? `${res.count} contato(s) enviados para o dispositivo`
                  : `${res.count} contato(s) exportados (.vcf) — abra para salvar no Google Contatos`;
          this.showToast(msg);
        } catch (err) {
          if (!(err instanceof DOMException && err.name === 'AbortError')) {
            this.showToast('Erro ao exportar vCard');
          }
        }
      });

      document.getElementById('btn-export-csv')?.addEventListener('click', async () => {
        const targets = getTargetContacts();
        if (targets.length === 0) return;
        const res = exportCsvForGoogleContacts(targets, this.config?.defaultCountryCode ?? '55');
        await repository.markExported(targets.map((c) => c.id));
        this.contacts = await repository.listContacts();
        if (this.modal.type === 'export') {
          this.modal.csvExported = true;
        }
        this.render();
        this.showToast(
          res.method === 'native-csv'
            ? `CSV salvo/compartilhado (${res.count} contatos)`
            : `CSV baixado com ${res.count} contato(s)`
        );
      });
    }

    // Edit modal events
    if (this.modal.type === 'edit') {
      const editForm = document.getElementById('edit-contact-form') as HTMLFormElement | null;
      const waInput = document.getElementById('edit-whatsapp') as HTMLInputElement | null;
      const igInput = document.getElementById('edit-instagram') as HTMLInputElement | null;
      const nameInput = document.getElementById('edit-fullname') as HTMLInputElement | null;

      waInput?.addEventListener('input', () => {
        waInput.value = formatWhatsAppInput(waInput.value);
      });

      editForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (this.modal.type !== 'edit' || !nameInput || !waInput || !igInput) return;

        const fullName = nameInput.value.trim();
        const rawWa = waInput.value.trim();
        const rawIg = igInput.value.trim();
        const country = this.config?.defaultCountryCode ?? '55';

        if (fullName.length < 2) {
          this.modal.error = 'Informe o nome completo.';
          this.render();
          return;
        }
        if (!rawWa && !rawIg) {
          this.modal.error = 'Informe WhatsApp ou Instagram.';
          this.render();
          return;
        }
        if (rawWa && !isValidWhatsApp(rawWa, country)) {
          this.modal.error = 'Número de WhatsApp inválido.';
          this.render();
          return;
        }
        if (rawIg && !isValidInstagramUsername(rawIg)) {
          this.modal.error = 'Usuário do Instagram inválido.';
          this.render();
          return;
        }

        const updated: Contact = {
          ...this.modal.contact,
          fullName,
          whatsapp: normalizeWhatsAppE164(rawWa, country),
          instagram: sanitizeInstagramUsername(rawIg),
        };
        await repository.updateContact(updated);
        this.contacts = await repository.listContacts();
        this.closeModal();
        this.showToast('Contato atualizado');
      });
    }

    // Settings modal events
    if (this.modal.type === 'settings' && this.config) {
      document.getElementById('setting-country')?.addEventListener('change', async (e) => {
        if (!this.config) return;
        const val = (e.target as HTMLSelectElement).value;
        this.config = { ...this.config, defaultCountryCode: val };
        await repository.saveVaultConfig(this.config);
        this.render();
        this.showToast(`DDI padrão alterado para +${val}`);
      });

      document.getElementById('setting-autolock')?.addEventListener('change', async (e) => {
        if (!this.config) return;
        const ms = Number((e.target as HTMLSelectElement).value);
        this.config = { ...this.config, autoLockMs: ms };
        await repository.saveVaultConfig(this.config);
        this.resetInactivityTimer();
        this.showToast('Tempo de bloqueio atualizado');
      });

      document.getElementById('start-pin-change')?.addEventListener('click', () => {
        if (this.modal.type !== 'settings') return;
        this.modal.changingPin = true;
        this.modal.pinStep = 'new';
        this.modal.draftPin = '';
        this.modal.entered = '';
        this.modal.error = '';
        this.render();
      });

      document.getElementById('cancel-pin-change')?.addEventListener('click', () => {
        if (this.modal.type !== 'settings') return;
        this.modal.changingPin = false;
        this.modal.entered = '';
        this.modal.error = '';
        this.render();
      });

      document.getElementById('request-clear-all')?.addEventListener('click', () => {
        if (this.modal.type !== 'settings') return;
        this.modal.confirmClear = true;
        this.render();
      });

      document.getElementById('cancel-clear-all')?.addEventListener('click', () => {
        if (this.modal.type !== 'settings') return;
        this.modal.confirmClear = false;
        this.render();
      });

      document.getElementById('confirm-clear-all')?.addEventListener('click', async () => {
        await repository.clearAllContacts();
        this.contacts = [];
        this.closeModal();
        this.showToast('Todos os contatos foram apagados');
      });
    }
  }
}
