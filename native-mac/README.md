# Echo Gestion — Version Native macOS (`WKWebView`)

Équivalent macOS ultra-léger (~2–5 Mo, sans Electron) du shell natif Windows `native-cpp`.

## Fonctionnalités intégrées
- **100 % hors-ligne** : embarque `dist/` dans `Echo Gestion.app/Contents/Resources/www/` et le sert localement via loopback HTTP (`http://127.0.0.1:47832`) pour préserver l'origine sécurisée (`IndexedDB` Firestore, `localStorage`, microphone).
- **Universal Binary** : fonctionne nativement sur **Apple Silicon (M1/M2/M3/M4)** et **Intel (`x86_64`)** (macOS 12 Monterey ou plus récent).
- **Notifications Push macOS** : `UNUserNotificationCenter` + icône dans la barre des menus (`NSStatusItem`).
- **Microsoft SSO natif** : fenêtre OAuth `WKWebView` dédiée.
- **Exports & Micro** : enregistrement automatique des PDF/Excel/JSON dans `~/Downloads` et autorisation automatique du microphone pour le Copilote IA.

## Compilation sur Mac (ou via GitHub Actions)

### Sur un Mac (avec Xcode Command Line Tools : `xcode-select --install`)
```bash
npm install --legacy-peer-deps
npm run mac:dist:dmg
```
L'installateur généré est créé dans :
`release/Echo Gestion <version>.dmg`

### Sur GitHub Actions (sans Mac physique)
Le workflow [.github/workflows/build-macos.yml](../.github/workflows/build-macos.yml) compile automatiquement le `.dmg` et le `.app.zip` dans le cloud sur `macos-latest` (onglet **Actions → Build macOS DMG (Native WKWebView)**).

## Premier lancement (app non notariée Apple)
Si le `.dmg` n'est pas signé avec un certificat Apple Developer payant :
1. Ouvrir le `.dmg` et glisser **Echo Gestion** dans **Applications**.
2. Au premier lancement, faire **Clic droit → Ouvrir** sur *Echo Gestion* dans le dossier Applications (ou autoriser dans *Réglages Système → Confidentialité et sécurité*).
