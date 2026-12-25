# Selo

Aplicativo **Android** (e PWA offline-first) minimalista e discreto para armazenar contatos de pessoas conhecidas em festas e baladas — coletando exclusivamente **Nome completo**, **WhatsApp** e **Instagram**.

## Download do APK (Android)

Baixe a versão assinada mais recente diretamente em **[GitHub Releases](https://github.com/Leandromeda/selo/releases/latest)** e instale no seu Android (Android 7.0+ / API 24–35).

## Recursos

- **Modo Festa discreto (tela pública)**: exibe apenas os 3 campos (Nome completo, WhatsApp com máscara automática e Instagram com limpeza automática de `@`/links), sem contador, botão de cadeado ou qualquer indício de lista salva ao entregar o celular.
- **Área restrita oculta**: protegida por PIN de 4 dígitos (hash `SHA-256` com salt via Web Crypto API) e acessada segurando ou dando **3 toques rápidos** no emblema `selo` no topo.
- **Segurança nativa Android**:
  - Ativa `FLAG_SECURE` ao abrir a área restrita (bloqueia prints e oculta o conteúdo nos Apps Recentes).
  - Bloqueia automaticamente ao sair do app (`onStop`), apagar a tela ou pressionar Voltar.
- **Links diretos com 1 toque**: transforma telefones em `https://wa.me/...` e usernames em `https://instagram.com/...`, abrindo diretamente nos apps nativos do WhatsApp e Instagram.
- **Exportação direta para o Google Contatos**:
  - **1 contato**: abre diretamente o app Google Contatos pré-preenchido via `ContactsContract.Intents.Insert`.
  - **Em lote (`.vcf`)**: envia vCard 3.0 via `FileProvider` direto para o importador do Google Contatos.
  - **Google Contatos Web (`.csv`)**: gera CSV oficial UTF-8 com marcador `Selo`.
- **100% offline-first**: armazena localmente em IndexedDB (com fallback em `localStorage`) e empacota todos os assets no APK via AndroidX `WebViewAssetLoader`.

## Arquitetura

```text
src/
├── types/        # Modelos TypeScript (Contact, VaultConfig)
├── utils/        # Formatação E.164, links wa.me/instagram.com, hash SHA-256 do PIN
├── services/     # Repositório IndexedDB, exportação Google Contatos, bridge Android
├── components/   # Iconografia SVG minimalista
└── styles/       # Design tokens e CSS responsivo
android/
└── app/src/main/
    ├── java/app/selo/contatos/
    │   ├── MainActivity.java  # WebViewAssetLoader, intents externos, auto-lock onStop
    │   └── SeloBridge.java    # Google Contatos Insert, FileProvider vCard/CSV, FLAG_SECURE
    └── res/                   # Ícones adaptativos + tema escuro obsidiana
```

## Desenvolvimento e Build

```bash
# Instalar dependências
npm install

# Executar em modo desenvolvimento web
npm run dev

# Rodar testes unitários (Vitest)
npm test

# Build web de produção
npm run build

# Compilar e empacotar APK Android
npm run build:apk
```
