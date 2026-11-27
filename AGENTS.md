# Echo Gestion — Guide de Setup pour Agents IA

## 🏢 Présentation du Projet

**Echo Gestion v2.0** est une application web de gestion d'entreprise complète (RH, Stock, Caisse, Production, Comptabilité) construite avec **React + Vite + TypeScript**, packagée en **application desktop Electron** (Windows). Elle fonctionne en mode **hybride online/offline** grâce à la **persistance hors-ligne native de Firebase Firestore** (`persistentLocalCache`).

---

## 🛠️ Stack Technique

| Couche | Technologie |
|---|---|
| UI Framework | React 18 + TypeScript |
| Build Tool | Vite 5 |
| Desktop Shell | Electron 43 |
| CSS | Tailwind CSS 3 |
| Base de données | Firebase Firestore (avec Cache Hors-Ligne Native Persistent) |
| Authentification | Firebase Auth (Email/Password + Microsoft SSO) |
| Stockage fichiers | Firebase Storage |
| IA Copilote | Google AI Studio / `@google/genai` Interactions API (`gemini-4-hydrogen`, `gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-3.5-flash`) |
| Export PDF | jsPDF + jspdf-autotable |
| Export Excel | xlsx + xlsx-js-style |

---

## 🗂️ Architecture du Code

```
src/
├── App.tsx                    # Point d'entrée UI, router par onglets, bus d'événements IA
├── index.css                  # Styles globaux Tailwind + variables CSS (--brand-color)
├── main.tsx                   # Montage React DOM
├── config/
│   ├── firebase.ts            # Init Firebase App, Auth, Firestore (Cache persistent), Storage
│   └── constants.ts           # SITES, MOIS, CATEGORIES, clés localStorage/AppSettings
├── types/
│   └── database.ts            # Types & Interfaces TS des modèles de données
├── context/
│   └── AuthContext.tsx        # Gestion auth (login email/Microsoft, sessions, PIN, rôles)
├── services/
│   ├── firestoreService.ts    # Service d'accès CRUD direct Firestore & helpers
│   ├── backupService.ts       # Export/Import JSON + Import CSV employés
│   ├── geminiService.ts       # Client Google AI Studio / Gemini (tools, function calling, vision, TTS)
│   └── pdfGenerator.ts        # Utilitaires de génération PDF (en-tête marque, pied de page)
├── hooks/
│   ├── useFirestore.ts        # Hooks réactifs Firestore (useCollection, useDocument, useRhAppData)
│   └── useExports.ts          # Hook centralisé pour tous les exports PDF/Excel
├── utils/
│   └── exportHelpers.ts       # Fonctions communes des exports (header PDF, footer)
├── pages/
│   ├── Login.tsx              # Écran de connexion (Email + Microsoft SSO)
│   ├── DashboardRH.tsx        # Tableau de bord analytique (KPIs, graphiques)
│   ├── Employees.tsx          # CRUD employés (RH)
│   ├── Attendance.tsx         # Pointage journalier par site
│   ├── Salaires.tsx           # Gestion des salaires et primes
│   ├── Catalogue.tsx          # Catalogue produits + panier
│   ├── Caisse.tsx             # POS (point de vente) avec panier
│   ├── Stock.tsx              # Gestion des stocks et inventaire
│   ├── Transactions.tsx       # Historique des ventes et dépenses
│   ├── Production.tsx         # Suivi de production et matières premières
│   ├── Comptes.tsx            # Comptabilité générale
│   └── Settings.tsx           # Paramètres (thème, entreprise, utilisateurs, sécurité)
└── components/
    ├── Layout.tsx              # Navigation sidebar/bottom tabs, header responsive
    ├── AICopilotChat.tsx       # Chatbot IA flottant (texte, voix, vision, JSON backup)
    ├── ExportButton.tsx        # Composant bouton d'export réutilisable
    ├── PinLockModal.tsx        # Écran de verrouillage PIN
    ├── PinVerifyModal.tsx      # Vérification PIN email à 6 chiffres
    ├── PinSetupModal.tsx       # Configuration PIN
    ├── modals/                 # Modales métier (ajout produit, ajout employé, etc.)
    │   └── AttendanceDetailModal.tsx # Popup détails pointage (heure arrivée, justificatif, motif, demi-journée)
    └── ui/                     # Composants UI génériques (Toast, Badge, etc.)
```

---

## ⚙️ Configuration Obligatoire

### 1. Firebase (`src/config/firebase.ts`)
Le projet est configuré sur le projet Firebase `echo-gestion-d2fd2`. Les clés sont déjà hardcodées dans le fichier.  
**Ne pas changer** la configuration Firebase sans reconfigurer les règles Firestore.

### 2. Clé API Google AI Studio (`src/services/geminiService.ts`)
La clé API Google AI Studio (Gemini) est stockée dans Firestore sous le document :
```
appSettings / gemini_api_key  →  { value: "votre_clé_ai_studio" }
```
Elle est chargée dynamiquement au démarrage via `initializeGemini()` et peut être configurée depuis **Paramètres → Assistant IA (Google AI Studio)**. **Ne pas la coder en dur dans le source.**

### 3. Microsoft SSO (`src/config/firebase.ts`)
```ts
export const MICROSOFT_TENANT_ID = "d64f809a-e0da-4724-abb6-6f2aac3bdef9";
export const ALLOWED_EMAIL_DOMAINS = ["echosdechezmoi.com"];
```

---

## 📦 Installation et Démarrage

```bash
# Cloner et installer (Utiliser absolument --legacy-peer-deps suite aux conflits React Native / Expo)
npm install --legacy-peer-deps

# Démarrer en mode développement web (navigateur)
npm run dev

# Démarrer en mode développement desktop (Electron)
npm run electron:dev

# Build production web
npm run build

# Build installateur Windows (.exe)
npm run electron:build
```

---

## 🗄️ Base de Données

### Collections Firestore & Cache Hors-Ligne Native
| Table | Description |
|---|---|
| `inventory` | Produits du catalogue |
| `dailyRecords` | Ventes journalières |
| `expenses` | Dépenses |
| `clients` | Clients |
| `suppliers` | Fournisseurs |
| `quotes` | Devis |
| `income` | Revenus additionnels |
| `productions` | Enregistrements de production |
| `rawMaterials` | Matières premières |
| `rhAppData` | Données RH (employés, pointage, salaires) — 1 seule ligne clé `rh_app_data` contenant :<br>• `employees`: Employés actifs/renvoyés<br>• `attendance`: Codes statut (`1`: Présent, `2`: Absent, `4`: Demi-journée, `3`: Justifié)<br>• `attendanceDetails`: Heure d'arrivée, justificatif, motif, tranche demi-journée<br>• `dailyNotes`: Notes journalières de site (`${site}_${year}-${month}-${day}`)<br>• `payrollExtras`: Primes, dettes, retenues par mois<br>• `visibleSundays`: Dimanches travaillés activés |
| `appSettings` | Paramètres applicatifs (thème, logo, clé API, etc.) |
| `userAccounts` | Comptes utilisateurs (cache local) |

### Synchronisation Firestore
Le moteur `syncEngine.ts` synchronise automatiquement en arrière-plan toutes les tables vers Firestore. Les empreintes de hash (stockées dans `localStorage` sous `synchash_<table>_<id>`) évitent les écritures inutiles.

---

## 👥 Module Pointage & Présences

### Codes Statut & Cycle
- `1` : **Présent** (Vert)
- `2` : **Absent** (Rouge)
- `4` : **Demi-journée** (Indigo doux)
- `3` : **Justifié** (Ambre / Jaune)
- **Ordre de cycle au clic** : `Présent (1)` ➔ `Absent (2)` ➔ `Demi-journée (4)` ➔ `Justifié (3)` ➔ `Présent (1)`.

### Interactions Avancées (Maintien / Long-Press)
- **Appui long (~450ms) ou clic droit** : Ouvre le modal `AttendanceDetailModal` sur n'importe quelle cellule pour renseigner :
  - Pour **Présent** : Heure d'arrivée (avec bouton rapide *Heure actuelle*) et note/remarque.
  - Pour **Absent** : Motif de l'absence.
  - Pour **Demi-journée** : Période (*Matin* ou *Après-midi*), heure d'arrivée/départ et note.
- **Règle stricte pour Justifié** : Le passage au statut Justifié ouvre **immédiatement et obligatoirement** le popup. La validation est strictement bloquée tant qu'un justificatif textuel n'a pas été saisi.

### Section « Note journalière » (Optionnelle)
- Une section accordéon discrète en haut de page permet de saisir des observations générales pour le site sélectionné (météo, coupures électriques, retards transports, événements particuliers).
- Les jours annotés affichent un indicateur ambre dans la grille mensuelle avec ouverture directe au clic sur l'en-tête du jour.

### Impact sur les Salaires & KPIs
- Une **demi-journée** est comptabilisée pour **0,5 jour d'absence** dans les calculs de retenue sur salaire (`Salaires.tsx`) et pour 0,5 dans le taux de présence journalier (`DashboardRH.tsx`).

---

## 🔐 Système d'Authentification

### Rôles
| Rôle | Accès |
|---|---|
| `admin` | Accès complet à tout |
| `manager` | Accès complet sauf certaines sections sensibles |
| `viewer` | Lecture seule |
| `user` | Lecture + Ajout + Édition (pas de suppression) |

### Persistance de Session
- **En ligne** : `onAuthStateChanged` Firebase restaure la session automatiquement après rechargement.
- **Hors ligne** : La session est mise en cache dans `localStorage` (`stock_expert_user_session`).
- **Sécurité PIN** : Un PIN optionnel peut être activé depuis les paramètres. Stocké haché dans `localStorage` (`echo_security_settings`).
- **`authLoading`** : État de chargement initial (évite le flash de la page de login lors du rechargement de page).

---

## 🤖 IA Copilote (Google AI Studio / Interactions API)

### Modèles & SDK utilisés
- **SDK** : `@google/genai` via l'**Interactions API** (`client.interactions.create`)
- **Texte & Vision (multimodal)** : `gemini-3.6-flash` (`thinking_level: 'minimal'` pour des réponses rapides, avec repli immédiat vers `gemini-3.5-flash`, `gemini-3.5-flash-lite`, `gemini-3.8-flash`, `gemini-4-hydrogen`, `gemini-3-flash-preview`)
- **Synthèse vocale (TTS)** : `gemini-3.8-flash-tts`, `gemini-2.5-flash-preview-tts` (avec repli automatique vers la synthèse vocale locale)

### Outils (Function Calling)
| Outil | Description |
|---|---|
| `addExpense` | Crée une dépense directement dans Firestore depuis une description ou une photo |
| `navigateToTab` | Navigue vers un onglet de l'application |
| `triggerExport` | Génère et télécharge un rapport PDF ou Excel prédéfini |
| `generateCustomReportPDF` | Génère un rapport PDF sur mesure (titre, sections, tableaux) |
| `mergeBackupData` | Fusionne un fichier de sauvegarde JSON importé — insère uniquement les éléments manquants sans doublon |

### Import de Sauvegarde JSON via le Chat
1. Cliquer sur **Trombone** 📎 dans le chatbot
2. Sélectionner le fichier `echo_backup_YYYY-MM-DD.json`
3. Un badge 📄 s'affiche avec le nom du fichier
4. Écrire : *"Insère les données manquantes de cette sauvegarde"*
5. L'IA appelle `mergeBackupData` → fusion incrémentale sécurisée dans IndexedDB

---

## 📤 Exports

Tous les exports passent par le hook `useExports.ts`. Les rapports disponibles sont :
- **Présences du jour (PDF)** — synthèse des présences avec 5 cartes KPI (Effectif total, Présents, Demi-journées, Absents, Justifiés), colonnes avec heures d'arrivée et remarques/justificatifs individuels, et encadré d'observation reprenant la **Note journalière** du site avec calcul dynamique de hauteur et retour à la ligne automatique.
- **Pointage mensuel (PDF & Excel)** — grille complète avec symbole `1/2` ou `½`, 4 colonnes récapitulatives séparées (`Pres.`, `Abs.`, `1/2 J.`, `Just.`), et annexes récapitulant les justificatifs/heures d'employés ainsi que les observations journalières du site enregistrées dans le mois.
- **Personnel** (PDF + Excel + DOCX)
- **Stock / Inventaire** (PDF + Excel)
- **Dépenses** (PDF + Excel)
- **Historique des ventes** (PDF + Excel)
- **Production** (PDF + Excel)
- **Matières premières** (PDF + Excel)

---

## 🎨 Système de Design

- **Couleur de marque** : Variable CSS `--brand-color` (défaut `#14522D` — vert foncé)
  - Configurable depuis **Paramètres → Apparence**
  - Stockée dans `appSettings` sous la clé `stock_expert_theme_color`
- **Logo de marque** : Le logo est géré par le composant partagé `AppLogo.tsx` (basé sur le hook `useAppLogo.ts`). Pour éviter tout conflit d'affichage (ex: logo PNG carré avec fond blanc), le composant force le style CSS inline circulaire (`borderRadius: 50%` + `overflow: hidden` + `objectFit: contain`).
- **Mode Glassmorphism** : Activable depuis les paramètres. Variables `--glass-bg` et `--glass-border` injectées dynamiquement.
- **Police** : Inter (Google Fonts)
- **Dark Mode** : Classe Tailwind `dark:` appliquée globalement

---

## 🧪 Règles de Développement pour les Agents

1. **Ne jamais casser la compilation TypeScript** — toujours vérifier avec `npm run build` avant de terminer.
2. **Base de données 100% Firebase Firestore** — Toutes les opérations CRUD passent par `src/services/firestoreService.ts` et les hooks `useFirestore.ts` avec cache hors-ligne natif persistent (`persistentLocalCache`).
3. **Ajouter un nouvel onglet** → déclarer dans `TabId` (AuthContext), `Layout.tsx` (navigation) et le `switch` de `renderActivePage()` dans `App.tsx`.
4. **Clé API Google AI Studio** → toujours chargée depuis Firestore, jamais en dur dans le code.
5. **Exports PDF/Excel** → toujours passer par `useExports.ts` et `exportHelpers.ts` pour respecter la charte graphique.
6. **Synchronisation** → toujours appeler `getObjectHash()` et stocker le hash dans `localStorage` après une insertion manuelle en masse pour éviter des ré-écritures Firestore inutiles.
7. **Affichage du Logo** → Utiliser systématiquement le composant `<AppLogo />` au lieu d'intégrer une balise `<img />` ou des icônes de substitution manuellement afin de garantir le rendu circulaire sur tous les supports.
8. **Dépendances Electron** → En cas de crash au lancement d'Electron pour module manquant (ex: 'ms' requis par jsonwebtoken/@azure/msal-node), s'assurer que la dépendance soit inscrite de manière explicite dans les `dependencies` du `package.json` et installée via `npm install --legacy-peer-deps`.
9. **Données RH (`rhAppData`)** — Lors de toute modification ou restauration du payload `RhAppDataPayload`, toujours préserver `attendanceDetails` (heures et justificatifs individuels) et `dailyNotes` (notes journalières de site) en plus des tableaux `employees`, `attendance`, `payrollExtras` et `visibleSundays`.
10. **Gestion Git & Push** — Ne **JAMAIS** exécuter de commande `git push` sans l'autorisation ou la demande explicite de l'utilisateur. Tous les commits doivent rester locaux tant que l'utilisateur n'a pas expressément ordonné de pousser vers le dépôt distant.

