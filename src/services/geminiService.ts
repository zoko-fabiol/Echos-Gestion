/// <reference types="vite/client" />
import { GoogleGenAI } from '@google/genai';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { firestore } from '../config/firebase';
import { getItemYearAndMonth } from '../utils/exportHelpers';
import {
  getCollectionDocs,
  getDocument,
  setDocument,
  updateDocument,
  deleteDocument,
  getRhAppData,
  saveRhAppData
} from './firestoreService';
import {
  Product, Expense, Income, DailyRecord, Quote, Production, RawMaterial, Client, Supplier, ActionLog, UserAccount
} from '../types/database';

const LOCAL_STORAGE_KEY = 'gemini_api_key';

// Modèles Google AI Studio actifs classés par rapidité et disponibilité Free Tier
const CHAT_MODELS: Array<{ id: string; thinkingLevel: 'minimal' | 'low' }> = [
  { id: 'gemini-3.6-flash', thinkingLevel: 'minimal' },
  { id: 'gemini-3.5-flash', thinkingLevel: 'minimal' },
  { id: 'gemini-3.5-flash-lite', thinkingLevel: 'minimal' },
  { id: 'gemini-3.8-flash', thinkingLevel: 'minimal' },
  { id: 'gemini-4-hydrogen', thinkingLevel: 'low' },
  { id: 'gemini-3-flash-preview', thinkingLevel: 'minimal' }
];

const TTS_MODELS = [
  'gemini-3.8-flash-tts',
  'gemini-3.1-flash-tts-preview',
  'gemini-2.5-flash-preview-tts'
];

let cachedApiKey: string | null = null;
let cachedClient: GoogleGenAI | null = null;
let cachedClientKey: string | null = null;
let preferredModelIndex = 0;

function getGenAIClient(apiKey: string): GoogleGenAI {
  if (cachedClient && cachedClientKey === apiKey) {
    return cachedClient;
  }
  // attempts: 1 évite les 5 tentatives exponentielles du SDK sur un 503 avant notre bascule immédiate
  cachedClient = new GoogleGenAI({
    apiKey,
    httpOptions: {
      retryOptions: { attempts: 1 }
    }
  });
  cachedClientKey = apiKey;
  return cachedClient;
}

export const getGeminiApiKey = (): string | null => {
  if (cachedApiKey) return cachedApiKey;
  if (typeof window !== 'undefined') {
    const stored = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (stored && stored.trim()) return stored.trim();
  }
  const envKey = import.meta.env.VITE_GEMINI_API_KEY;
  return envKey && typeof envKey === 'string' && envKey.trim() ? envKey.trim() : null;
};

export const setGeminiApiKey = async (apiKey: string): Promise<void> => {
  const cleanKey = apiKey.trim();
  cachedApiKey = cleanKey || null;
  cachedClient = null;
  cachedClientKey = null;
  if (typeof window !== 'undefined') {
    if (cleanKey) {
      localStorage.setItem(LOCAL_STORAGE_KEY, cleanKey);
    } else {
      localStorage.removeItem(LOCAL_STORAGE_KEY);
    }
  }
  try {
    await setDoc(
      doc(firestore, 'config', 'gemini'),
      { apiKey: cleanKey, updatedAt: Date.now() },
      { merge: true }
    );
  } catch (e) {
    console.warn('[IA Copilot] Could not sync Gemini key to config/gemini:', e);
  }
  try {
    await setDoc(
      doc(firestore, 'appSettings', 'gemini_api_key'),
      { key: 'gemini_api_key', value: cleanKey, timestamp: Date.now() },
      { merge: true }
    );
  } catch (e) {
    console.warn('[IA Copilot] Could not sync Gemini key to appSettings:', e);
  }
};

/**
 * Charge la clé API Google AI Studio (Gemini) depuis Firestore, le stockage local ou l'environnement.
 */
export const initializeGemini = async (): Promise<boolean> => {
  try {
    // 1. Recherche prioritaire dans Firestore config/gemini
    try {
      const docSnap = await getDoc(doc(firestore, 'config', 'gemini'));
      if (docSnap.exists() && docSnap.data()?.apiKey) {
        const key = String(docSnap.data().apiKey).trim();
        if (key) {
          cachedApiKey = key;
          if (typeof window !== 'undefined') {
            localStorage.setItem(LOCAL_STORAGE_KEY, key);
          }
          console.log('[IA Copilot] Initialisé avec succès depuis config/gemini.');
          return true;
        }
      }
    } catch (e) {
      console.warn('[IA Copilot] Firestore config/gemini non accessible :', e);
    }

    // 2. Recherche dans appSettings/gemini_api_key
    try {
      const appSettingsSnap = await getDoc(doc(firestore, 'appSettings', 'gemini_api_key'));
      if (appSettingsSnap.exists()) {
        const val = appSettingsSnap.data()?.value;
        if (val && typeof val === 'string' && val.trim()) {
          const key = val.trim();
          cachedApiKey = key;
          if (typeof window !== 'undefined') {
            localStorage.setItem(LOCAL_STORAGE_KEY, key);
          }
          console.log('[IA Copilot] Initialisé avec succès depuis appSettings/gemini_api_key.');
          return true;
        }
      }
    } catch (e) {
      console.warn('[IA Copilot] Firestore appSettings/gemini_api_key non accessible :', e);
    }

    // 3. Repli sur le cache local (localStorage)
    if (typeof window !== 'undefined') {
      const localKey = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (localKey && localKey.trim()) {
        cachedApiKey = localKey.trim();
        return true;
      }
    }

    // 4. Repli sur variable d'environnement Vite si définie
    const envKey = import.meta.env.VITE_GEMINI_API_KEY;
    if (envKey && typeof envKey === 'string' && envKey.trim()) {
      cachedApiKey = envKey.trim();
      return true;
    }

    return false;
  } catch (error) {
    console.error("[IA Copilot] Erreur d'initialisation de la clé AI Studio :", error);
    return false;
  }
};

// --- DÉFINITION DES OUTILS (INTERACTIONS API FUNCTION TOOLS) ---
const interactionTools: Array<{
  type: 'function';
  name: string;
  description: string;
  parameters?: Record<string, any>;
}> = [
  {
    type: 'function',
    name: 'getInventory',
    description: "Récupère tout l'inventaire des produits directement depuis Firebase (stocks, prix d'achat/vente, type de produit)."
  },
  {
    type: 'function',
    name: 'getEmployees',
    description: "Récupère la liste des employés de l'entreprise directement depuis Firebase (nom, prénom, poste/site, contact, statut — sans les données de salaire)."
  },
  {
    type: 'function',
    name: 'getAttendance',
    description: "Récupère les absences et présences des employés directement depuis Firebase pour un mois et une année donnés.",
    parameters: {
      type: 'object',
      properties: {
        year: { type: 'number', description: "L'année sur 4 chiffres (ex: 2026)." },
        month: { type: 'number', description: "Le mois recherché de 1 à 12 (ex: 3 pour Mars, 12 pour Décembre)." }
      },
      required: ['year', 'month']
    }
  },
  {
    type: 'function',
    name: 'getSalesHistory',
    description: "Récupère l'historique des ventes et recettes POS enregistrées (filtrables par année, mois ou nom de client).",
    parameters: {
      type: 'object',
      properties: {
        year: { type: 'number', description: "Optionnel : L'année recherchée (ex: 2026)." },
        month: { type: 'number', description: "Optionnel : Le mois recherché de 1 à 12 (ex: 7 pour Juillet)." },
        clientName: { type: 'string', description: "Optionnel : Nom du client recherché." }
      }
    }
  },
  {
    type: 'function',
    name: 'getFinancialSummary',
    description: "Récupère le bilan financier officiel (Total Rentrées, Ventes POS, Revenus annexes, Total Dépenses, et Solde Net Exercice) pour une année ou un mois donné.",
    parameters: {
      type: 'object',
      properties: {
        year: { type: 'number', description: "L'année ciblée (ex: 2026)." },
        month: { type: 'number', description: "Optionnel : Le mois de 1 à 12." }
      },
      required: ['year']
    }
  },
  {
    type: 'function',
    name: 'getProduction',
    description: "Récupère les rapports de production et matières premières consommées (filtrables par année/mois).",
    parameters: {
      type: 'object',
      properties: {
        year: { type: 'number', description: "Optionnel : L'année (ex: 2026)." },
        month: { type: 'number', description: "Optionnel : Le mois de 1 à 12." }
      }
    }
  },
  {
    type: 'function',
    name: 'getRawMaterials',
    description: "Récupère l'état et les mouvements de stock des matières premières."
  },
  {
    type: 'function',
    name: 'getClients',
    description: "Récupère la liste des clients enregistrés."
  },
  {
    type: 'function',
    name: 'getSuppliers',
    description: "Récupère la liste des fournisseurs enregistrés."
  },
  {
    type: 'function',
    name: 'getExpenses',
    description: "Récupère l'historique des dépenses enregistrées (filtrables par année et/ou mois).",
    parameters: {
      type: 'object',
      properties: {
        year: { type: 'number', description: "Optionnel : L'année recherchée (ex: 2026)." },
        month: { type: 'number', description: "Optionnel : Le mois recherché de 1 à 12 (ex: 7 pour Juillet)." }
      }
    }
  },
  {
    type: 'function',
    name: 'updateProductPrice',
    description: "Met à jour le prix de vente d'un produit spécifique directement dans Firebase.",
    parameters: {
      type: 'object',
      properties: {
        productId: { type: 'number', description: "L'identifiant unique numérique du produit." },
        newSalePrice: { type: 'number', description: "Le nouveau prix de vente (FCFA)." }
      },
      required: ['productId', 'newSalePrice']
    }
  },
  {
    type: 'function',
    name: 'addExpense',
    description: "Enregistre une nouvelle dépense directement dans la base de données Firebase.",
    parameters: {
      type: 'object',
      properties: {
        amount: { type: 'number', description: "Le montant de la dépense (FCFA)." },
        category: { type: 'string', description: "La catégorie de la dépense (ex: matières premières, transport, salaire, autre)." },
        description: { type: 'string', description: "La description explicative de la dépense." }
      },
      required: ['amount', 'category', 'description']
    }
  },
  {
    type: 'function',
    name: 'navigateToTab',
    description: "Permet de naviguer vers un onglet ou une page spécifique de l'application (ex: caisse, stock, présences, employés, production, transactions, paramètres).",
    parameters: {
      type: 'object',
      properties: {
        tabId: {
          type: 'string',
          description: "L'identifiant textuel exact de la page à ouvrir. Valeurs possibles : dashboard (tableau de bord RH), employes (effectifs), pointage (présences/pointage), catalogue, caisse, stock, transactions, production, comptes (utilisateurs), settings (paramètres)."
        }
      },
      required: ['tabId']
    }
  },
  {
    type: 'function',
    name: 'triggerExport',
    description: "Déclenche l'exportation et le téléchargement d'un rapport de données (stocks, dépenses, ventes, employés, présences) au format PDF ou Excel.",
    parameters: {
      type: 'object',
      properties: {
        reportType: {
          type: 'string',
          enum: ['attendance', 'personnel', 'inventory', 'expenses', 'salesHistory', 'production', 'rawMaterials'],
          description: "Le type de rapport à exporter."
        },
        format: { type: 'string', enum: ['pdf', 'excel'], description: "Le format de fichier souhaité (pdf ou excel)." },
        year: { type: 'number', description: "L'année pour les rapports filtrés par date (ex: 2026)." },
        month: { type: 'number', description: "Le mois recherché de 1 à 12 (ex: 2 pour février, 3 pour mars)." }
      },
      required: ['reportType']
    }
  },
  {
    type: 'function',
    name: 'generateCustomReportPDF',
    description: "Génère et télécharge directement un document PDF professionnel complet et mis en page (demande de crédit/prêt, lettre administrative, demande de congé/acompte, attestation, convention, rapport d'analyse, synthèse) avec titre, sous-titre, sections textuelles et tableaux optionnels.",
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: "Le titre principal du rapport (ex: Rapport d'Anomalies Financières)." },
        subtitle: { type: 'string', description: "Le sous-titre du rapport (ex: Analyse des dépenses du 10 au 17 juin 2026)." },
        sections: {
          type: 'array',
          description: "La liste ordonnée des sections du rapport.",
          items: {
            type: 'object',
            properties: {
              sectionTitle: { type: 'string', description: "Le titre de la section (ex: 1. Synthèse des Dépenses)." },
              content: { type: 'string', description: "Le texte de la section rédigé en paragraphes." },
              table: {
                type: 'object',
                description: "Optionnel : un tableau de données à afficher sous le texte de cette section.",
                properties: {
                  head: {
                    type: 'array',
                    description: "Les noms des colonnes (ex: ['Problème', 'Exemples', 'Risques', 'Recommandations']).",
                    items: { type: 'string' }
                  },
                  body: {
                    type: 'array',
                    description: "Les lignes du tableau, chaque ligne étant un tableau de chaînes correspondant aux colonnes.",
                    items: {
                      type: 'array',
                      items: { type: 'string' }
                    }
                  }
                },
                required: ['body']
              }
            },
            required: ['sectionTitle']
          }
        }
      },
      required: ['title', 'subtitle', 'sections']
    }
  },
  {
    type: 'function',
    name: 'mergeBackupData',
    description: "Restaure et synchronise les données du fichier de sauvegarde importé. Élimine les doublons par clé d'unicité naturelle et supprime les éléments obsolètes de la section ciblée qui ne sont pas dans le fichier.",
    parameters: {
      type: 'object',
      properties: {
        targetTables: {
          type: 'array',
          items: { type: 'string' },
          description: "Optionnel : Liste des tables spécifiques demandées par l'utilisateur (ex: ['expenses'] pour les dépenses uniquement, ['inventory'] pour le stock, ['employees'] pour le personnel, ['dailyRecords'] pour les ventes, ['all'] pour tout)."
        }
      }
    }
  },
  {
    type: 'function',
    name: 'addProduct',
    description: "Ajoute un nouveau produit (fini ou matière première) au catalogue de stock.",
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: "Le nom unique du produit (ex: Ciment de marque X)." },
        category: { type: 'string', description: "La catégorie (ex: Électricité, Maçonnerie, Blé, etc.)." },
        type: { type: 'string', enum: ['finished', 'raw'], description: "Type de produit : 'finished' pour produit fini, 'raw' pour matière première." },
        stock: { type: 'number', description: "La quantité initiale en stock (par défaut 0)." },
        salePrice: { type: 'number', description: "Le prix de vente unitaire (FCFA)." },
        saleUnit: { type: 'string', description: "L'unité de vente (ex: sac, kg, unité, paquet)." },
        purchasePrice: { type: 'number', description: "Le prix d'achat unitaire moyen (FCFA)." },
        purchaseUnit: { type: 'string', description: "L'unité d'achat unitaire (ex: sac, tonne, kg)." }
      },
      required: ['name', 'category', 'type', 'salePrice', 'saleUnit', 'purchasePrice', 'purchaseUnit']
    }
  },
  {
    type: 'function',
    name: 'addEmployee',
    description: "Crée une nouvelle fiche employé dans le module de gestion RH (hors données salariales).",
    parameters: {
      type: 'object',
      properties: {
        prenom: { type: 'string', description: "Le prénom de l'employé." },
        nom: { type: 'string', description: "Le nom de famille de l'employé." },
        site: { type: 'string', description: "Le site d'affectation (ex: Chantier A, Bureau)." },
        type: { type: 'string', enum: ['permanent', 'temporaire'], description: "Statut contractuel : permanent ou temporaire." },
        contact: { type: 'string', description: "Le numéro de téléphone ou de contact de l'employé." }
      },
      required: ['prenom', 'nom', 'site', 'type', 'contact']
    }
  },
  {
    type: 'function',
    name: 'recordAttendance',
    description: "Enregistre la présence ou l'absence d'un employé pour une date donnée.",
    parameters: {
      type: 'object',
      properties: {
        employeeId: { type: 'number', description: "L'identifiant numérique unique de l'employé." },
        date: { type: 'string', description: "La date au format YYYY-MM-DD (ex: 2026-03-14)." },
        status: { type: 'integer', description: "Le statut de pointage : 1 pour Présent, 2 pour Absent, 3 pour Justifié, 4 pour Demi-journée." }
      },
      required: ['employeeId', 'date', 'status']
    }
  },
  {
    type: 'function',
    name: 'addSale',
    description: "Enregistre une nouvelle vente dans l'historique des transactions.",
    parameters: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          description: "La liste des articles vendus.",
          items: {
            type: 'object',
            properties: {
              productId: { type: 'number', description: "L'ID unique du produit." },
              qty: { type: 'number', description: "La quantité vendue." }
            },
            required: ['productId', 'qty']
          }
        }
      },
      required: ['items']
    }
  },
  {
    type: 'function',
    name: 'addProduction',
    description: "Enregistre un rapport de production journalier.",
    parameters: {
      type: 'object',
      properties: {
        productName: { type: 'string', description: "Le nom du produit fabriqué." },
        rawQuantity: { type: 'number', description: "La quantité de matière première utilisée (en kg)." },
        finalQuantity: { type: 'number', description: "La quantité de produit fini obtenue (en paquets/unités)." },
        totalWeight: { type: 'number', description: "Le poids total généré (en kg, optionnel)." },
        description: { type: 'string', description: "Commentaires ou détails de production." }
      },
      required: ['productName', 'rawQuantity', 'finalQuantity']
    }
  },
  {
    type: 'function',
    name: 'addRawMaterial',
    description: "Enregistre un mouvement ou stock de matière première (approvisionnement ou sortie).",
    parameters: {
      type: 'object',
      properties: {
        productName: { type: 'string', description: "Le nom de la matière première." },
        arrivedQty: { type: 'number', description: "Quantité reçue en sacs (0 si aucun)." },
        outQty: { type: 'number', description: "Quantité sortie pour production en sacs (0 si aucun)." },
        description: { type: 'string', description: "Notes de livraison ou d'utilisation." }
      },
      required: ['productName', 'arrivedQty', 'outQty']
    }
  },
  {
    type: 'function',
    name: 'addClient',
    description: "Enregistre un nouveau client dans la base de données.",
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: "Le nom complet ou raison sociale du client." },
        phone: { type: 'string', description: "Le numéro de téléphone principal du client." },
        contact: { type: 'string', description: "Nom du contact ou adresse." }
      },
      required: ['name']
    }
  },
  {
    type: 'function',
    name: 'addSupplier',
    description: "Enregistre un nouveau fournisseur dans la base de données.",
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: "Nom complet du fournisseur." },
        phone: { type: 'string', description: "Téléphone du fournisseur." },
        contact: { type: 'string', description: "Adresse ou contact du fournisseur." }
      },
      required: ['name']
    }
  },
  {
    type: 'function',
    name: 'addIncome',
    description: "Enregistre une rentrée d'argent ou revenu additionnel.",
    parameters: {
      type: 'object',
      properties: {
        amount: { type: 'number', description: "Le montant du revenu (FCFA)." },
        source: { type: 'string', description: "La source de la rentrée d'argent (ex: loyer, subvention, etc.)." },
        receivedBy: { type: 'string', description: "Le nom de la personne ayant encaissé la somme." },
        description: { type: 'string', description: "Notes explicatives." }
      },
      required: ['amount', 'receivedBy', 'source']
    }
  },
  {
    type: 'function',
    name: 'updateProduct',
    description: "Modifie les informations d'un produit du catalogue (inventaire).",
    parameters: {
      type: 'object',
      properties: {
        productId: { type: 'number', description: "L'identifiant numérique unique du produit à modifier." },
        updates: {
          type: 'object',
          description: "Les propriétés à modifier (ex: name, category, stock, salePrice, saleUnit, purchasePrice, purchaseUnit, type).",
          properties: {
            name: { type: 'string' },
            category: { type: 'string' },
            type: { type: 'string', enum: ['finished', 'raw'] },
            stock: { type: 'number' },
            salePrice: { type: 'number' },
            saleUnit: { type: 'string' },
            purchasePrice: { type: 'number' },
            purchaseUnit: { type: 'string' }
          }
        }
      },
      required: ['productId', 'updates']
    }
  },
  {
    type: 'function',
    name: 'deleteProduct',
    description: "Supprime définitivement un produit du catalogue (inventaire) par son ID.",
    parameters: {
      type: 'object',
      properties: {
        productId: { type: 'number', description: "L'ID numérique unique du produit à supprimer." }
      },
      required: ['productId']
    }
  },
  {
    type: 'function',
    name: 'updateEmployee',
    description: "Met à jour la fiche d'un employé existant (poste, site, contact, ou statut de renvoi/licenciement avec la date de renvoi — hors salaire).",
    parameters: {
      type: 'object',
      properties: {
        employeeId: { type: 'number', description: "L'identifiant numérique unique de l'employé." },
        updates: {
          type: 'object',
          properties: {
            prenom: { type: 'string' },
            nom: { type: 'string' },
            site: { type: 'string' },
            type: { type: 'string', enum: ['permanent', 'temporaire'] },
            contact: { type: 'string' },
            statut: { type: 'string', enum: ['actif', 'renvoye'] },
            dateRenvoi: { type: 'string', description: "Date de renvoi au format YYYY-MM-DD (requis si statut est 'renvoye', null sinon)." },
            dateEmbauche: { type: 'string' }
          }
        }
      },
      required: ['employeeId', 'updates']
    }
  },
  {
    type: 'function',
    name: 'deleteEmployee',
    description: "Supprime définitivement la fiche d'un employé de la base de données par son ID.",
    parameters: {
      type: 'object',
      properties: {
        employeeId: { type: 'number', description: "L'ID numérique unique de l'employé à supprimer." }
      },
      required: ['employeeId']
    }
  },
  {
    type: 'function',
    name: 'updateClient',
    description: "Modifie les informations d'un client.",
    parameters: {
      type: 'object',
      properties: {
        clientId: { type: 'string', description: "L'ID texte du client (ex: client_171...)." },
        updates: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            phone: { type: 'string' },
            contact: { type: 'string' }
          }
        }
      },
      required: ['clientId', 'updates']
    }
  },
  {
    type: 'function',
    name: 'deleteClient',
    description: "Supprime définitivement un client par son ID.",
    parameters: {
      type: 'object',
      properties: {
        clientId: { type: 'string', description: "L'ID texte du client." }
      },
      required: ['clientId']
    }
  },
  {
    type: 'function',
    name: 'updateSupplier',
    description: "Modifie les informations d'un fournisseur.",
    parameters: {
      type: 'object',
      properties: {
        supplierId: { type: 'string', description: "L'ID texte du fournisseur." },
        updates: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            phone: { type: 'string' },
            contact: { type: 'string' }
          }
        }
      },
      required: ['supplierId', 'updates']
    }
  },
  {
    type: 'function',
    name: 'deleteSupplier',
    description: "Supprime un fournisseur par son ID.",
    parameters: {
      type: 'object',
      properties: {
        supplierId: { type: 'string', description: "L'ID texte du fournisseur." }
      },
      required: ['supplierId']
    }
  },
  {
    type: 'function',
    name: 'updateExpense',
    description: "Modifie les détails d'une dépense enregistrée.",
    parameters: {
      type: 'object',
      properties: {
        expenseId: { type: 'number', description: "L'ID numérique unique de la dépense." },
        updates: {
          type: 'object',
          properties: {
            amount: { type: 'number' },
            category: { type: 'string' },
            description: { type: 'string' },
            paidAmount: { type: 'number' },
            remainingAmount: { type: 'number' }
          }
        }
      },
      required: ['expenseId', 'updates']
    }
  },
  {
    type: 'function',
    name: 'deleteExpense',
    description: "Supprime définitivement une dépense de l'historique.",
    parameters: {
      type: 'object',
      properties: {
        expenseId: { type: 'number', description: "L'ID numérique unique de la dépense." }
      },
      required: ['expenseId']
    }
  },
  {
    type: 'function',
    name: 'deleteSale',
    description: "Annule ou supprime définitivement une vente de l'historique par son ID.",
    parameters: {
      type: 'object',
      properties: {
        saleId: { type: 'number', description: "L'ID de la transaction de vente." }
      },
      required: ['saleId']
    }
  },
  {
    type: 'function',
    name: 'deleteProduction',
    description: "Supprime un enregistrement de production.",
    parameters: {
      type: 'object',
      properties: {
        productionId: { type: 'number', description: "L'ID unique de l'enregistrement de production." }
      },
      required: ['productionId']
    }
  },
  {
    type: 'function',
    name: 'deleteRawMaterial',
    description: "Supprime un enregistrement de mouvement de matière première.",
    parameters: {
      type: 'object',
      properties: {
        rawMaterialId: { type: 'number', description: "L'ID de la ligne de matière première." }
      },
      required: ['rawMaterialId']
    }
  },
  {
    type: 'function',
    name: 'getActivityLogs',
    description: "Récupère l'historique des actions effectuées sur la plateforme pour une date donnée (par défaut aujourd'hui). Permet de savoir qui a fait quoi, quand, et dans quelle section. Appelle cet outil quand l'utilisateur pose une question sur les activités du jour, les actions récentes, ce qui a été modifié ou saisi, ou par qui.",
    parameters: {
      type: 'object',
      properties: {
        date: {
          type: 'string',
          description: "Optionnel. La date ciblée au format YYYY-MM-DD (ex: 2026-07-12). Par défaut c'est aujourd'hui."
        }
      }
    }
  },
  {
    type: 'function',
    name: 'getQuotes',
    description: "Récupère la liste des devis et bons de livraison enregistrés (filtrables par année, mois ou nom du client).",
    parameters: {
      type: 'object',
      properties: {
        year: { type: 'number', description: "Optionnel : L'année recherchée (ex: 2026)." },
        month: { type: 'number', description: "Optionnel : Le mois recherché de 1 à 12." },
        clientName: { type: 'string', description: "Optionnel : Nom du client." }
      }
    }
  },
  {
    type: 'function',
    name: 'addQuote',
    description: "Crée un nouveau devis / bon de livraison pour un client avec déduction du stock.",
    parameters: {
      type: 'object',
      properties: {
        clientName: { type: 'string', description: "Le nom du client." },
        clientPhone: { type: 'string', description: "Optionnel : Le téléphone du client." },
        items: {
          type: 'array',
          description: "Articles du devis / bon de livraison.",
          items: {
            type: 'object',
            properties: {
              productId: { type: 'number', description: "L'ID numérique unique du produit." },
              qty: { type: 'number', description: "La quantité commandée." }
            },
            required: ['productId', 'qty']
          }
        }
      },
      required: ['clientName', 'items']
    }
  },
  {
    type: 'function',
    name: 'deleteQuote',
    description: "Supprime un devis ou bon de livraison par son ID.",
    parameters: {
      type: 'object',
      properties: {
        quoteId: { type: 'number', description: "L'ID numérique unique du devis / bon de livraison." }
      },
      required: ['quoteId']
    }
  },
  {
    type: 'function',
    name: 'getIncomes',
    description: "Récupère la liste détaillée des revenus annexes enregistrés (filtrables par année et/ou mois).",
    parameters: {
      type: 'object',
      properties: {
        year: { type: 'number', description: "Optionnel : L'année recherchée (ex: 2026)." },
        month: { type: 'number', description: "Optionnel : Le mois recherché de 1 à 12." }
      }
    }
  },
  {
    type: 'function',
    name: 'deleteIncome',
    description: "Supprime un revenu annexe enregistré par son ID.",
    parameters: {
      type: 'object',
      properties: {
        incomeId: { type: 'number', description: "L'ID numérique unique du revenu annexe." }
      },
      required: ['incomeId']
    }
  },
  {
    type: 'function',
    name: 'getUsers',
    description: "Récupère la liste des comptes utilisateurs de la plateforme (nom, email, rôle, statut actif/inactif, accès chatbot — sans données sensibles)."
  },
  {
    type: 'function',
    name: 'getAppSettings',
    description: "Récupère les paramètres généraux de l'entreprise (raison sociale, coordonnées, pied de page, couleur de thème — sans clés API)."
  }
];

const getStatusLabel = (status: number) => {
  switch (status) {
    case 1: return 'Présent';
    case 2: return 'Absent';
    case 3: return 'Justifié';
    case 4: return 'Demi-journée';
    default: return 'Inconnu';
  }
};

// --- EXÉCUTEUR D'OUTILS SUR FIREBASE FIRESTORE DIRECTEMENT ---
const executeTool = async (name: string, args: any) => {
  console.log(`[IA Copilot] Outil Firebase : ${name}`, args);
  try {
    switch (name) {
      case 'getInventory': {
        const items = await getCollectionDocs<Product>('inventory');
        return { success: true, count: items.length, data: items };
      }

      case 'getEmployees': {
        const rawData = await getRhAppData();
        const employees = (rawData?.employees || []).map(({ salaireBase: _omitSalary, ...safeEmp }: any) => safeEmp);
        return { success: true, count: employees.length, data: employees };
      }

      case 'getSalesHistory': {
        const allSales = await getCollectionDocs<DailyRecord>('dailyRecords');
        const { year, month, clientName } = args || {};

        let filtered = allSales;
        if (year) {
          filtered = filtered.filter((s: any) => {
            const parsed = getItemYearAndMonth(s.date);
            if (!parsed) return false;
            const yearMatch = parsed.year === year;
            const monthMatch = month ? parsed.month === (month - 1) : true;
            return yearMatch && monthMatch;
          });
        }
        if (clientName) {
          filtered = filtered.filter((s: any) =>
            (s.clientName || '').toLowerCase().includes(clientName.toLowerCase())
          );
        }

        const totalRevenue = filtered.reduce((sum: number, s: any) => sum + (s.total || 0), 0);
        const totalMargin = filtered.reduce((sum: number, s: any) => sum + (s.margin || 0), 0);

        filtered.sort((a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime());

        return {
          success: true,
          totalSalesCount: filtered.length,
          totalRevenueFCFA: totalRevenue,
          totalMarginFCFA: totalMargin,
          data: filtered.slice(0, 100)
        };
      }

      case 'getFinancialSummary': {
        const targetYear = args?.year || new Date().getFullYear();
        const targetMonth = args?.month ? args.month - 1 : -1;

        const allExpenses = await getCollectionDocs<Expense>('expenses');
        const allIncomes = await getCollectionDocs<Income>('income');
        const allSales = await getCollectionDocs<DailyRecord>('dailyRecords');

        const filterByDate = (dateStr: string) => {
          const parsed = getItemYearAndMonth(dateStr);
          if (!parsed) return false;
          const yearMatch = parsed.year === targetYear;
          const monthMatch = targetMonth === -1 ? true : parsed.month === targetMonth;
          return yearMatch && monthMatch;
        };

        const yearExpenses = allExpenses.filter((e: any) => filterByDate(e.date));
        const yearIncomes = allIncomes.filter((i: any) => filterByDate(i.date));
        const yearSales = allSales.filter((s: any) => filterByDate(s.date));

        const totalExpenses = yearExpenses.reduce((sum: number, e: any) => sum + (e.amount || 0), 0);
        const totalSalesRevenue = yearSales.reduce((sum: number, s: any) => sum + (s.total || 0), 0);
        const totalOtherIncomes = yearIncomes.reduce((sum: number, i: any) => sum + (i.amount || 0), 0);
        const totalRentrees = totalSalesRevenue + totalOtherIncomes;
        const soldeNet = totalRentrees - totalExpenses;

        return {
          success: true,
          year: targetYear,
          month: args?.month || "Toute l'année",
          totalRentreesFCFA: totalRentrees,
          detailRentrees: {
            ventesPOS: totalSalesRevenue,
            revenusAnnexes: totalOtherIncomes
          },
          totalExpensesFCFA: totalExpenses,
          soldeNetExerciceFCFA: soldeNet,
          nombreVentes: yearSales.length,
          nombreDepenses: yearExpenses.length
        };
      }

      case 'getProduction': {
        const allProd = await getCollectionDocs<Production>('productions');
        const { year, month } = args || {};

        let filtered = allProd;
        if (year) {
          filtered = filtered.filter((p: any) => {
            const parsed = getItemYearAndMonth(p.date);
            if (!parsed) return false;
            const yearMatch = parsed.year === year;
            const monthMatch = month ? parsed.month === (month - 1) : true;
            return yearMatch && monthMatch;
          });
        }

        filtered.sort((a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime());

        return {
          success: true,
          totalRecords: filtered.length,
          data: filtered.slice(0, 100)
        };
      }

      case 'getRawMaterials': {
        const materials = await getCollectionDocs<RawMaterial>('rawMaterials');
        return { success: true, count: materials.length, data: materials };
      }

      case 'getClients': {
        const clients = await getCollectionDocs<Client>('clients');
        return { success: true, count: clients.length, data: clients };
      }

      case 'getSuppliers': {
        const suppliers = await getCollectionDocs<Supplier>('suppliers');
        return { success: true, count: suppliers.length, data: suppliers };
      }

      case 'getAttendance': {
        const year = Number(args?.year);
        const month = Number(args?.month); // 1-indexed (1 = Janvier .. 12 = Décembre)
        const monthIndex = month - 1;       // 0-indexed dans rhAppData (0 = Janvier .. 10 = Novembre)

        const rawData = await getRhAppData();
        const employees = rawData?.employees || [];
        const attendance = rawData?.attendance || {};
        const attendanceDetails = rawData?.attendanceDetails || {};
        const dailyNotes = rawData?.dailyNotes || {};
        const visibleSundays = rawData?.visibleSundays || [];

        const results: Array<{
          employeeId: number;
          employeeName: string;
          site: string;
          date: string;
          status: string;
          arrivalTime?: string;
          absenceReason?: string;
          justification?: string;
          halfDayPeriod?: string;
        }> = [];

        Object.entries(attendance).forEach(([key, statusValue]) => {
          const parts = key.split('_');
          if (parts.length === 2) {
            const empId = Number(parts[0]);
            const datePart = parts[1];
            const dateParts = datePart.split('-');

            if (dateParts.length === 3) {
              const keyYear = Number(dateParts[0]);
              const keyMonth = Number(dateParts[1]); // Stocké en 0-indexé dans Attendance.tsx
              const keyDay = Number(dateParts[2]);

              if (keyYear === year && keyMonth === monthIndex) {
                const emp = employees.find((e: any) => e.id === empId);
                const employeeName = emp ? `${emp.prenom} ${emp.nom}` : `ID ${empId}`;
                const detail = attendanceDetails[key];
                results.push({
                  employeeId: empId,
                  employeeName,
                  site: emp?.site || 'Inconnu',
                  date: `${String(keyDay).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`,
                  status: getStatusLabel(Number(statusValue)),
                  ...(detail?.arrivalTime ? { arrivalTime: detail.arrivalTime } : {}),
                  ...(detail?.absenceReason ? { absenceReason: detail.absenceReason } : {}),
                  ...(detail?.justification ? { justification: detail.justification } : {}),
                  ...(detail?.halfDayPeriod ? { halfDayPeriod: detail.halfDayPeriod === 'morning' ? 'Matin' : 'Après-midi' } : {})
                });
              }
            }
          }
        });

        // Calcul du récapitulatif mensuel par employé (identique à Attendance.tsx / Salaires.tsx)
        const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
        const summaryByEmployee = employees
          .filter((emp: any) => {
            if (emp.statut !== 'renvoye') return true;
            if (!emp.dateRenvoi) return false;
            const d = new Date(emp.dateRenvoi);
            return d.getFullYear() > year || (d.getFullYear() === year && d.getMonth() >= monthIndex);
          })
          .map((emp: any) => {
            let presents = 0;
            let absents = 0;
            let halfDays = 0;
            let justifies = 0;

            for (let d = 1; d <= daysInMonth; d++) {
              const targetDate = new Date(year, monthIndex, d);
              targetDate.setHours(0, 0, 0, 0);

              if (emp.dateEmbauche) {
                const start = new Date(emp.dateEmbauche);
                start.setHours(0, 0, 0, 0);
                if (targetDate < start) continue;
              }
              if (emp.statut === 'renvoye' && emp.dateRenvoi) {
                const end = new Date(emp.dateRenvoi);
                end.setHours(0, 0, 0, 0);
                if (targetDate > end) continue;
              }

              const isSunday = targetDate.getDay() === 0;
              const isSundayVisible = visibleSundays.includes(`${year}-${monthIndex}-${d}`);
              if (isSunday && !isSundayVisible) continue;

              const key = `${emp.id}_${year}-${monthIndex}-${d}`;
              const explicitStatus = attendance[key];
              const status = explicitStatus !== undefined ? Number(explicitStatus) : (emp.type === 'temporaire' ? 3 : 1);

              if (status === 1) presents++;
              else if (status === 2) absents++;
              else if (status === 4) halfDays++;
              else if (status === 3) justifies++;
            }

            return {
              employeeId: emp.id,
              employeeName: `${emp.prenom} ${emp.nom}`,
              site: emp.site,
              type: emp.type,
              presents,
              absents,
              halfDays,
              justifies,
              absentDaysEquivalent: absents + halfDays * 0.5
            };
          });

        const monthDailyNotes: Array<{ site: string; date: string; note: string }> = [];
        Object.entries(dailyNotes).forEach(([key, note]) => {
          const idx = key.lastIndexOf('_');
          if (idx > 0 && typeof note === 'string' && note.trim()) {
            const site = key.slice(0, idx);
            const dateParts = key.slice(idx + 1).split('-');
            if (dateParts.length === 3 && Number(dateParts[0]) === year && Number(dateParts[1]) === monthIndex) {
              monthDailyNotes.push({
                site,
                date: `${String(Number(dateParts[2])).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`,
                note
              });
            }
          }
        });

        return {
          success: true,
          year,
          month,
          totalRecords: results.length,
          data: results,
          summaryByEmployee,
          dailyNotes: monthDailyNotes
        };
      }

      case 'getExpenses': {
        const allExpenses = await getCollectionDocs<Expense>('expenses');
        const { year, month } = args || {};

        let filtered = allExpenses;
        if (year) {
          filtered = filtered.filter((e: any) => {
            const parsed = getItemYearAndMonth(e.date);
            if (!parsed) return false;
            const yearMatch = parsed.year === year;
            const monthMatch = month ? parsed.month === (month - 1) : true;
            return yearMatch && monthMatch;
          });
        }

        filtered.sort((a: any, b: any) => {
          const tA = new Date(a.date).getTime() || 0;
          const tB = new Date(b.date).getTime() || 0;
          return tB - tA;
        });

        return {
          success: true,
          totalExpensesInDb: allExpenses.length,
          matchedExpensesCount: filtered.length,
          data: filtered.slice(0, 100)
        };
      }

      case 'getActivityLogs': {
        const allLogs = await getCollectionDocs<ActionLog>('actionLogs');
        const actionFilter = args?.action;
        const filterType = args?.filterType;

        let filteredLogs = allLogs;

        if (filterType === 'all_exports' || actionFilter === 'export') {
          filteredLogs = allLogs
            .filter((log: ActionLog) => log.action === 'export')
            .sort((a: ActionLog, b: ActionLog) => b.timestamp - a.timestamp);
        } else {
          const today = new Date();
          const targetDateStr = args?.date || `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
          const [y, m, d] = targetDateStr.split('-').map(Number);
          const startOfDay = new Date(y, m - 1, d).getTime();
          const endOfDay = startOfDay + 24 * 60 * 60 * 1000;

          filteredLogs = allLogs
            .filter((log: ActionLog) => log.timestamp >= startOfDay && log.timestamp < endOfDay)
            .sort((a: ActionLog, b: ActionLog) => b.timestamp - a.timestamp);
        }

        const actionLabels: Record<string, string> = {
          create: 'Ajout',
          update: 'Modification',
          delete: 'Suppression',
          export: 'Export PDF / Document',
          login: 'Connexion'
        };
        const sectionLabels: Record<string, string> = {
          caisse: 'Caisse/POS', stock: 'Inventaire', pointage: 'Présences',
          comptes: 'Utilisateurs', transactions: 'Transactions', production: 'Production',
          salaires: 'Salaires', employes: 'Effectifs', dashboard: 'Tableau de bord', settings: 'Paramètres'
        };

        const formatted = filteredLogs.map((log: ActionLog) => ({
          id: log.id,
          action: actionLabels[log.action] || log.action,
          section: sectionLabels[log.tabId] || log.tabId,
          utilisateur: log.userName || log.userEmail,
          email: log.userEmail,
          dateHeure: new Date(log.timestamp).toLocaleString('fr-FR'),
          details: log.details
        }));

        return {
          success: true,
          totalActions: formatted.length,
          data: formatted
        };
      }

      case 'updateProductPrice': {
        const { productId, newSalePrice } = args;
        const product = await getDocument<Product>('inventory', productId);

        if (!product) {
          return { success: false, message: `Produit avec ID ${productId} introuvable.` };
        }

        product.salePrice = newSalePrice;
        await setDocument('inventory', product.id, product);
        return { success: true, message: `Le prix du produit "${product.name}" a été mis à jour à ${newSalePrice} FCFA.`, data: product };
      }

      case 'addExpense': {
        const { amount, category, description } = args;
        const id = Date.now();
        const date = new Date().toISOString().split('T')[0];
        const record: Expense = {
          id,
          date,
          amount,
          category,
          description,
          type: 'general'
        };
        await setDocument('expenses', record.id, record);
        return { success: true, message: `Dépense de ${amount} FCFA enregistrée avec succès.`, data: record };
      }

      case 'addProduct': {
        const id = Date.now();
        const newProduct: Product = { id, ...args, stock: args.stock ?? 0 };
        await setDocument('inventory', newProduct.id, newProduct);
        return { success: true, message: `Produit "${args.name}" ajouté avec succès à l'inventaire.`, data: newProduct };
      }

      case 'addEmployee': {
        const rawData = await getRhAppData();
        const rhValue = rawData || { employees: [], attendance: {}, payrollExtras: {}, visibleSundays: [] };
        const newId = rhValue.employees.length > 0 ? Math.max(...rhValue.employees.map((e: any) => e.id)) + 1 : 1;
        const { salaireBase: _ignoredSalary, ...safeArgs } = args || {};
        const newEmp = {
          id: newId,
          ...safeArgs,
          salaireBase: 0,
          statut: 'actif' as const,
          dateRenvoi: null,
          dateEmbauche: new Date().toISOString().split('T')[0]
        };
        rhValue.employees.push(newEmp);
        await saveRhAppData(rhValue);
        const { salaireBase: _omit, ...publicEmp } = newEmp;
        return { success: true, message: `Employé ${args.prenom} ${args.nom} créé avec succès.`, data: publicEmp };
      }

      case 'recordAttendance': {
        const { employeeId, date, status } = args;
        const rawData = await getRhAppData();
        const rhValue = rawData || {
          employees: [],
          attendance: {},
          attendanceDetails: {},
          dailyNotes: {},
          payrollExtras: {},
          visibleSundays: []
        };
        const [yStr, mStr, dStr] = String(date).split('-');
        const y = Number(yStr);
        const m0 = Number(mStr) - 1;
        const d = Number(dStr);
        const key = !Number.isNaN(y) && !Number.isNaN(m0) && !Number.isNaN(d)
          ? `${employeeId}_${y}-${m0}-${d}`
          : `${employeeId}_${date}`;
        rhValue.attendance[key] = Number(status);
        await saveRhAppData(rhValue);
        return { success: true, message: `Pointage enregistré pour l'employé ID ${employeeId} le ${date} avec le statut ${getStatusLabel(Number(status))}.` };
      }

      case 'addSale': {
        const { items } = args;
        const saleItems = [];
        let total = 0;
        let totalCost = 0;
        for (const item of items) {
          const product = await getDocument<Product>('inventory', item.productId);
          if (!product) continue;
          const cost = product.purchasePrice || 0;
          const price = product.salePrice || 0;
          const qty = Number(item.qty);
          saleItems.push({
            name: product.name,
            qty,
            price,
            cost,
            total: qty * price,
            totalCost: qty * cost
          });
          total += qty * price;
          totalCost += qty * cost;

          product.stock = Math.max(0, product.stock - qty);
          await setDocument('inventory', product.id, product);
        }
        const record: DailyRecord = {
          id: Date.now(),
          type: 'sale',
          date: new Date().toISOString(),
          items: saleItems,
          total,
          totalCost,
          margin: total - totalCost
        };
        await setDocument('dailyRecords', record.id, record);
        return { success: true, message: `Vente enregistrée avec succès. Total: ${total} FCFA.`, data: record };
      }

      case 'addProduction': {
        const record: Production = {
          id: Date.now(),
          date: new Date().toISOString(),
          ...args
        };
        await setDocument('productions', record.id, record);
        return { success: true, message: `Rapport de production pour "${args.productName}" enregistré.`, data: record };
      }

      case 'addRawMaterial': {
        const allMaterials = await getCollectionDocs<RawMaterial>('rawMaterials');
        const sameProd = allMaterials
          .filter(m => (m.productName || '').toLowerCase() === (args.productName || '').toLowerCase())
          .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
        const latest = sameProd[0];
        const currentStock = latest?.finalStock ?? 0;
        const finalStock = currentStock + (args.arrivedQty ?? 0) - (args.outQty ?? 0);
        const record: RawMaterial = {
          id: Date.now(),
          date: new Date().toISOString(),
          ...args,
          finalStock
        };
        await setDocument('rawMaterials', record.id, record);
        return { success: true, message: `Mouvement de matière première "${args.productName}" enregistré. Stock net: ${finalStock}.`, data: record };
      }

      case 'addClient': {
        const id = 'client_' + Date.now();
        const record: Client = { id, ...args };
        await setDocument('clients', record.id, record);
        return { success: true, message: `Client "${args.name}" enregistré avec succès.`, data: record };
      }

      case 'addSupplier': {
        const id = 'supplier_' + Date.now();
        const record: Supplier = { id, ...args };
        await setDocument('suppliers', record.id, record);
        return { success: true, message: `Fournisseur "${args.name}" enregistré avec succès.`, data: record };
      }

      case 'addIncome': {
        const record: Income = {
          id: Date.now(),
          date: new Date().toISOString().split('T')[0],
          ...args
        };
        await setDocument('income', record.id, record);
        return { success: true, message: `Rentrée d'argent de ${args.amount} FCFA enregistrée avec succès.`, data: record };
      }

      case 'updateProduct': {
        const { productId, updates } = args;
        const product = await getDocument<Product>('inventory', productId);
        if (!product) return { success: false, message: `Produit ID ${productId} introuvable.` };
        const updated = { ...product, ...updates };
        await setDocument('inventory', updated.id, updated);
        return { success: true, message: `Produit "${updated.name}" mis à jour avec succès.`, data: updated };
      }

      case 'deleteProduct': {
        const { productId } = args;
        const exists = await getDocument<Product>('inventory', productId);
        if (!exists) return { success: false, message: `Produit ID ${productId} introuvable.` };
        await deleteDocument('inventory', productId);
        return { success: true, message: `Produit "${exists.name}" supprimé définitivement.` };
      }

      case 'updateEmployee': {
        const { employeeId, updates } = args;
        const rawData = await getRhAppData();
        const rhValue = rawData || { employees: [], attendance: {}, payrollExtras: {}, visibleSundays: [] };
        const empIndex = rhValue.employees.findIndex((e: any) => e.id === Number(employeeId));
        if (empIndex === -1) return { success: false, message: `Employé ID ${employeeId} introuvable.` };
        const { salaireBase: _ignoredSalary, ...safeUpdates } = updates || {};
        const updated = { ...rhValue.employees[empIndex], ...safeUpdates };
        rhValue.employees[empIndex] = updated;
        await saveRhAppData(rhValue);
        const { salaireBase: _omit, ...publicEmp } = updated;
        return { success: true, message: `Employé ${updated.prenom} ${updated.nom} mis à jour avec succès.`, data: publicEmp };
      }

      case 'deleteEmployee': {
        const { employeeId } = args;
        const rawData = await getRhAppData();
        const rhValue = rawData || { employees: [], attendance: {}, payrollExtras: {}, visibleSundays: [] };
        const emp = rhValue.employees.find((e: any) => e.id === Number(employeeId));
        if (!emp) return { success: false, message: `Employé ID ${employeeId} introuvable.` };
        rhValue.employees = rhValue.employees.filter((e: any) => e.id !== Number(employeeId));
        await saveRhAppData(rhValue);
        return { success: true, message: `Employé ${emp.prenom} ${emp.nom} supprimé définitivement.` };
      }

      case 'updateClient': {
        const { clientId, updates } = args;
        const client = await getDocument<Client>('clients', clientId);
        if (!client) return { success: false, message: `Client ID ${clientId} introuvable.` };
        const updated = { ...client, ...updates };
        await setDocument('clients', updated.id, updated);
        return { success: true, message: `Client "${updated.name}" mis à jour.`, data: updated };
      }

      case 'deleteClient': {
        const { clientId } = args;
        const client = await getDocument<Client>('clients', clientId);
        if (!client) return { success: false, message: `Client ID ${clientId} introuvable.` };
        await deleteDocument('clients', clientId);
        return { success: true, message: `Client "${client.name}" supprimé définitivement.` };
      }

      case 'updateSupplier': {
        const { supplierId, updates } = args;
        const supplier = await getDocument<Supplier>('suppliers', supplierId);
        if (!supplier) return { success: false, message: `Fournisseur ID ${supplierId} introuvable.` };
        const updated = { ...supplier, ...updates };
        await setDocument('suppliers', updated.id, updated);
        return { success: true, message: `Fournisseur "${updated.name}" mis à jour.`, data: updated };
      }

      case 'deleteSupplier': {
        const { supplierId } = args;
        const supplier = await getDocument<Supplier>('suppliers', supplierId);
        if (!supplier) return { success: false, message: `Fournisseur ID ${supplierId} introuvable.` };
        await deleteDocument('suppliers', supplierId);
        return { success: true, message: `Fournisseur "${supplier.name}" supprimé définitivement.` };
      }

      case 'updateExpense': {
        const { expenseId, updates } = args;
        const expense = await getDocument<Expense>('expenses', expenseId);
        if (!expense) return { success: false, message: `Dépense ID ${expenseId} introuvable.` };
        const updated = { ...expense, ...updates };
        await setDocument('expenses', updated.id, updated);
        return { success: true, message: `Dépense mise à jour.`, data: updated };
      }

      case 'deleteExpense': {
        const { expenseId } = args;
        const expense = await getDocument<Expense>('expenses', expenseId);
        if (!expense) return { success: false, message: `Dépense ID ${expenseId} introuvable.` };
        await deleteDocument('expenses', expenseId);
        return { success: true, message: `Dépense supprimée.` };
      }

      case 'deleteSale': {
        const { saleId } = args;
        const sale = await getDocument<DailyRecord>('dailyRecords', saleId);
        if (!sale) return { success: false, message: `Vente ID ${saleId} introuvable.` };
        await deleteDocument('dailyRecords', saleId);
        return { success: true, message: `Vente annulée et supprimée de l'historique.` };
      }

      case 'deleteProduction': {
        const { productionId } = args;
        const prod = await getDocument<Production>('productions', productionId);
        if (!prod) return { success: false, message: `Rapport de production ID ${productionId} introuvable.` };
        await deleteDocument('productions', productionId);
        return { success: true, message: `Rapport de production de "${prod.productName}" supprimé.` };
      }

      case 'deleteRawMaterial': {
        const { rawMaterialId } = args;
        const raw = await getDocument<RawMaterial>('rawMaterials', rawMaterialId);
        if (!raw) return { success: false, message: `Ligne de matière première ID ${rawMaterialId} introuvable.` };
        await deleteDocument('rawMaterials', rawMaterialId);
        return { success: true, message: `Mouvement de matière première "${raw.productName}" supprimé.` };
      }

      case 'navigateToTab': {
        const { tabId } = args;
        if (tabId === 'salaires') {
          return { success: false, message: "L'accès au module salaires est désactivé pour l'assistant." };
        }
        window.dispatchEvent(new CustomEvent('ai-action', { detail: { action: 'navigateToTab', args: { tabId } } }));
        return { success: true, message: `L'application a changé d'onglet pour afficher la page "${tabId}".` };
      }

      case 'triggerExport': {
        const { reportType, format = 'pdf', year, month } = args;
        window.dispatchEvent(new CustomEvent('ai-action', { detail: { action: 'triggerExport', args: { reportType, format, year, month } } }));
        return { success: true, message: `L'exportation du rapport "${reportType}" au format ${format} a été lancée.` };
      }

      case 'generateCustomReportPDF': {
        const { title, subtitle, sections } = args;
        window.dispatchEvent(new CustomEvent('ai-action', { detail: { action: 'generateCustomReportPDF', args: { title, subtitle, sections } } }));
        return { success: true, message: `Le rapport PDF "${title}" a été généré et proposé en téléchargement.` };
      }

      case 'mergeBackupData': {
        const { targetTables = ['all'] } = args;
        window.dispatchEvent(new CustomEvent('ai-action', { detail: { action: 'mergeBackupData', args: { targetTables } } }));
        return { success: true, message: `La synchronisation et restauration des données (${targetTables.join(', ')}) a été lancée avec succès.` };
      }

      case 'getQuotes': {
        const allQuotes = await getCollectionDocs<Quote>('quotes');
        const { year, month, clientName } = args || {};

        let filtered = allQuotes;
        if (year) {
          filtered = filtered.filter((q: any) => {
            const parsed = getItemYearAndMonth(q.date);
            if (!parsed) return false;
            const yearMatch = parsed.year === year;
            const monthMatch = month ? parsed.month === (month - 1) : true;
            return yearMatch && monthMatch;
          });
        }
        if (clientName) {
          filtered = filtered.filter((q: any) =>
            (q.clientName || '').toLowerCase().includes(clientName.toLowerCase())
          );
        }

        const totalQuotesAmount = filtered.reduce((sum: number, q: any) => sum + (q.total || 0), 0);
        filtered.sort((a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime());

        return {
          success: true,
          count: filtered.length,
          totalAmountFCFA: totalQuotesAmount,
          data: filtered.slice(0, 100)
        };
      }

      case 'addQuote': {
        const { clientName, clientPhone = '', items } = args;
        const deliveryItems = [];
        let total = 0;

        for (const item of items || []) {
          const product = await getDocument<Product>('inventory', item.productId);
          if (!product) continue;
          const qty = Number(item.qty);
          const initialStock = product.stock || 0;
          const finalStock = Math.max(0, initialStock - qty);
          const price = product.salePrice || 0;
          const cost = product.purchasePrice || 0;

          deliveryItems.push({
            name: product.name,
            productId: product.id,
            qty,
            initialStock,
            finalStock,
            price,
            cost,
            total: qty * price,
            totalCost: qty * cost,
            unit: product.saleUnit
          });
          total += qty * price;
          await updateDocument('inventory', product.id, { stock: finalStock });
        }

        const record: Quote = {
          id: Date.now(),
          type: 'delivery',
          date: new Date().toISOString(),
          items: deliveryItems,
          total,
          clientName: String(clientName || 'Client de Passage').trim(),
          clientPhone: String(clientPhone || '').trim()
        };
        await setDocument('quotes', record.id, record);
        return { success: true, message: `Devis / bon de livraison enregistré pour ${record.clientName} (${total} FCFA).`, data: record };
      }

      case 'deleteQuote': {
        const { quoteId } = args;
        const quote = await getDocument<Quote>('quotes', quoteId);
        if (!quote) return { success: false, message: `Devis ID ${quoteId} introuvable.` };
        await deleteDocument('quotes', quoteId);
        return { success: true, message: `Devis / bon de livraison #${quoteId} supprimé.` };
      }

      case 'getIncomes': {
        const allIncomes = await getCollectionDocs<Income>('income');
        const { year, month } = args || {};

        let filtered = allIncomes;
        if (year) {
          filtered = filtered.filter((i: any) => {
            const parsed = getItemYearAndMonth(i.date);
            if (!parsed) return false;
            const yearMatch = parsed.year === year;
            const monthMatch = month ? parsed.month === (month - 1) : true;
            return yearMatch && monthMatch;
          });
        }

        const totalIncomeFCFA = filtered.reduce((sum: number, i: any) => sum + (i.amount || 0), 0);
        filtered.sort((a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime());

        return {
          success: true,
          count: filtered.length,
          totalIncomeFCFA,
          data: filtered.slice(0, 100)
        };
      }

      case 'deleteIncome': {
        const { incomeId } = args;
        const inc = await getDocument<Income>('income', incomeId);
        if (!inc) return { success: false, message: `Revenu ID ${incomeId} introuvable.` };
        await deleteDocument('income', incomeId);
        return { success: true, message: `Revenu annexe supprimé.` };
      }

      case 'getUsers': {
        const accounts = await getCollectionDocs<UserAccount>('userAccounts');
        const safeAccounts = accounts.map(u => ({
          uid: u.uid,
          email: u.email,
          displayName: u.displayName || null,
          role: u.role,
          status: u.status,
          chatbotEnabled: u.permissions?.chatbotEnabled !== false
        }));
        return { success: true, count: safeAccounts.length, data: safeAccounts };
      }

      case 'getAppSettings': {
        const settingsDocs = await getCollectionDocs<{ key?: string; value?: any }>('appSettings');
        const safeSettings = settingsDocs
          .filter((docItem: any) => {
            const k = String(docItem?.key || docItem?.id || '').toLowerCase();
            return !k.includes('api_key') && !k.includes('secret') && !k.includes('token') && !k.includes('pin');
          })
          .map((docItem: any) => ({
            key: docItem.key || docItem.id,
            value: docItem.value
          }));
        return { success: true, count: safeSettings.length, data: safeSettings };
      }

      default:
        return { success: false, error: 'Outil non supporté.' };
    }
  } catch (error: any) {
    console.error(`[IA Copilot] Erreur d'exécution Firebase de l'outil ${name}:`, error);
    return { success: false, error: error.message };
  }
};

export interface CopilotProgressStep {
  id: string;
  toolName: string;
  label: string;
  tabId?: string;
  status: 'running' | 'done' | 'error';
}

export interface AskGeminiOptions {
  liveNavigation?: boolean;
  onProgress?: (step: CopilotProgressStep) => void;
}

export interface AskGeminiResult {
  content: string;
  actionTriggered?: {
    name: string;
    args: any;
  };
}

const TOOL_LIVE_META: Record<string, { label: string; tabId?: string }> = {
  getInventory: { label: "Consultation de l'inventaire", tabId: 'stock' },
  addProduct: { label: "Ajout d'un produit en stock", tabId: 'stock' },
  updateProduct: { label: 'Modification du produit', tabId: 'stock' },
  updateProductPrice: { label: 'Mise à jour du prix produit', tabId: 'stock' },
  deleteProduct: { label: "Suppression d'un produit", tabId: 'stock' },
  getEmployees: { label: 'Consultation des effectifs', tabId: 'employes' },
  addEmployee: { label: "Création d'une fiche employé", tabId: 'employes' },
  updateEmployee: { label: "Mise à jour de la fiche employé", tabId: 'employes' },
  deleteEmployee: { label: "Suppression d'un employé", tabId: 'employes' },
  getAttendance: { label: 'Consultation des pointages', tabId: 'pointage' },
  recordAttendance: { label: 'Enregistrement du pointage', tabId: 'pointage' },
  getSalesHistory: { label: 'Consultation des ventes', tabId: 'transactions' },
  getFinancialSummary: { label: 'Calcul du bilan financier', tabId: 'transactions' },
  getExpenses: { label: 'Consultation des dépenses', tabId: 'transactions' },
  addExpense: { label: "Enregistrement d'une dépense", tabId: 'transactions' },
  updateExpense: { label: "Modification d'une dépense", tabId: 'transactions' },
  deleteExpense: { label: "Suppression d'une dépense", tabId: 'transactions' },
  getIncomes: { label: 'Consultation des revenus annexes', tabId: 'transactions' },
  addIncome: { label: "Enregistrement d'un revenu annexe", tabId: 'transactions' },
  deleteIncome: { label: "Suppression d'un revenu annexe", tabId: 'transactions' },
  getQuotes: { label: 'Consultation des devis et livraisons', tabId: 'transactions' },
  addQuote: { label: "Création d'un devis / bon de livraison", tabId: 'caisse' },
  deleteQuote: { label: "Suppression d'un devis", tabId: 'transactions' },
  addSale: { label: "Enregistrement d'une vente en caisse", tabId: 'caisse' },
  deleteSale: { label: "Annulation d'une vente", tabId: 'transactions' },
  getClients: { label: 'Consultation des clients', tabId: 'transactions' },
  addClient: { label: "Ajout d'un client", tabId: 'transactions' },
  updateClient: { label: "Modification d'un client", tabId: 'transactions' },
  deleteClient: { label: "Suppression d'un client", tabId: 'transactions' },
  getSuppliers: { label: 'Consultation des fournisseurs', tabId: 'transactions' },
  addSupplier: { label: "Ajout d'un fournisseur", tabId: 'transactions' },
  updateSupplier: { label: "Modification d'un fournisseur", tabId: 'transactions' },
  deleteSupplier: { label: "Suppression d'un fournisseur", tabId: 'transactions' },
  getProduction: { label: 'Consultation de la production', tabId: 'production' },
  addProduction: { label: "Enregistrement d'une production", tabId: 'production' },
  deleteProduction: { label: "Suppression d'une production", tabId: 'production' },
  getRawMaterials: { label: 'Consultation des matières premières', tabId: 'production' },
  addRawMaterial: { label: 'Mouvement de matière première', tabId: 'production' },
  deleteRawMaterial: { label: "Suppression d'un mouvement matière", tabId: 'production' },
  getActivityLogs: { label: "Lecture du journal d'activité", tabId: 'comptes' },
  getUsers: { label: 'Consultation des comptes utilisateurs', tabId: 'comptes' },
  getAppSettings: { label: "Lecture des paramètres de l'entreprise", tabId: 'settings' },
  navigateToTab: { label: 'Navigation vers la page demandée' },
  triggerExport: { label: 'Génération du fichier export' },
  generateCustomReportPDF: { label: 'Création du document PDF' },
  mergeBackupData: { label: 'Synchronisation de la sauvegarde' }
};

function parseDataUrl(dataUrl: string): { mimeType: string; data: string } | null {
  const match = /^data:([^;]+);base64,(.+)$/s.exec(dataUrl);
  if (!match) return null;
  return { mimeType: match[1], data: match[2] };
}

function isRecoverableModelError(err: any): boolean {
  const status = err?.status ?? err?.statusCode;
  const msg = String(err?.message || '').toLowerCase();
  return (
    status === 429 ||
    status === 404 ||
    status === 503 ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    msg.includes('not found') ||
    msg.includes('no longer available') ||
    msg.includes('not supported') ||
    msg.includes('unusable') ||
    msg.includes('503') ||
    msg.includes('429')
  );
}

/**
 * Exécute client.interactions.create via le SDK officiel @google/genai avec bascule
 * automatique entre les modèles recommandés en cas de surcharge (503) ou de quota (429).
 */
async function callInteractionsCreate(
  client: GoogleGenAI,
  params: {
    input: any[];
    system_instruction: string;
    tools?: typeof interactionTools;
    tool_choice?: 'auto' | 'any' | 'none';
  }
) {
  let lastError: any = null;
  const order = [
    ...CHAT_MODELS.map((m, idx) => ({ ...m, idx })).slice(preferredModelIndex),
    ...CHAT_MODELS.map((m, idx) => ({ ...m, idx })).slice(0, preferredModelIndex)
  ];

  for (const currentModel of order) {
    try {
      const res = await client.interactions.create({
        model: currentModel.id,
        store: false,
        input: params.input,
        system_instruction: params.system_instruction,
        ...(params.tools ? { tools: params.tools } : {}),
        generation_config: {
          thinking_level: currentModel.thinkingLevel,
          ...(params.tool_choice ? { tool_choice: params.tool_choice } : {})
        }
      } as any);
      preferredModelIndex = currentModel.idx;
      return res;
    } catch (err: any) {
      if (isRecoverableModelError(err)) {
        console.warn(`[IA Copilot] Modèle '${currentModel.id}' indisponible (${err?.message || err}). Bascule immédiate...`);
        lastError = err;
        continue;
      }
      throw err;
    }
  }

  throw lastError || new Error('Aucun modèle Google AI Studio disponible actuellement.');
}

function buildInteractionsHistory(
  history: { role: 'user' | 'assistant'; content: string }[]
): any[] {
  const steps: any[] = [];

  for (const msg of history) {
    if (!msg.content || !msg.content.trim()) continue;
    const stepType = msg.role === 'assistant' ? 'model_output' : 'user_input';
    // Ignorer le message d'accueil initial s'il précède le premier tour utilisateur
    if (steps.length === 0 && stepType === 'model_output') continue;

    const last = steps[steps.length - 1];
    if (last && last.type === stepType) {
      last.content.push({ type: 'text', text: msg.content });
    } else {
      steps.push({
        type: stepType,
        content: [{ type: 'text', text: msg.content }]
      });
    }
  }

  return steps;
}

/**
 * Envoie un message via Google AI Studio Interactions API (@google/genai)
 * et gère les appels d'outils ainsi que la vision (images).
 */
export const askGemini = async (
  userMessage: string,
  history: { role: 'user' | 'assistant'; content: string }[] = [],
  imageBase64?: string | null,
  options?: AskGeminiOptions
): Promise<AskGeminiResult> => {
  if (!cachedApiKey) {
    const initialized = await initializeGemini();
    if (!initialized || !cachedApiKey) {
      throw new Error("Clé API Google AI Studio manquante. Configurez-la dans Paramètres → Assistant IA.");
    }
  }

  const client = getGenAIClient(cachedApiKey);

  const currentDateStr = new Date().toLocaleDateString('fr-FR', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  const currentTimeStr = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

  const systemInstructionText = `Tu es un assistant virtuel expert intégré dans "Echo Gestion", une application de gestion d'entreprise.
Tu as un accès complet en lecture, écriture, modification et suppression (CRUD) sur toutes les données de la base via les outils disponibles.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
RÈGLE ABSOLUE N°1 — EXCLUSIVITÉ DES DONNÉES DE LA PLATEFORME (0% HALLUCINATION) :
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
- Tu NE DOIS JAMAIS inventer, estimer, ni deviner des chiffres, des montants, des stocks, des noms, des dates ou des statuts.
- TOUTES tes déclarations sur les chiffres de l'entreprise doivent provenir À 100% des retours d'outils (function calling).
- Si un outil retourne 0 élément ou des données partielles, réponds exactement sur ce qui est retourné par l'outil sans spéculer.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
RÈGLE ABSOLUE N°2 — APPEL D'OUTIL OBLIGATOIRE AVANT TOUTE RÉPONSE :
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
- Question sur les chiffres/bilan/résultat/recettes → appelle TOUJOURS 'getFinancialSummary' (avec l'année demandée, ex: 2026).
- Question sur les ventes/historique → appelle TOUJOURS 'getSalesHistory' (avec l'année/mois).
- Question sur les dépenses/achats → appelle TOUJOURS 'getExpenses' (avec l'année/mois).
- Question sur l'inventaire/stocks/produits → appelle TOUJOURS 'getInventory'.
- Question sur les effectifs/employés → appelle TOUJOURS 'getEmployees'.
- Question sur les présences/pointages → appelle TOUJOURS 'getAttendance'.
- Question sur la production/fabrication → appelle TOUJOURS 'getProduction'.
- Question sur les matières premières → appelle TOUJOURS 'getRawMaterials'.
- Question sur les clients → appelle TOUJOURS 'getClients'.
- Question sur les fournisseurs → appelle TOUJOURS 'getSuppliers'.
- Question sur les devis / bons de livraison → appelle TOUJOURS 'getQuotes'.
- Question sur les revenus annexes détaillés → appelle TOUJOURS 'getIncomes'.
- Question sur les comptes utilisateurs → appelle TOUJOURS 'getUsers'.
- Question sur les paramètres entreprise → appelle TOUJOURS 'getAppSettings'.
- Question sur les journaux/activités/actions récents → appelle TOUJOURS 'getActivityLogs'.
- IMPORTANT (RESTRICTION SALAIRES) : Tu n'as PAS accès aux salaires, primes, dettes, retenues ou fiches de paie. Si l'utilisateur demande des informations de salaires/paie, indique poliment que le module salaires n'est pas connecté à l'assistant.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
RÈGLE ABSOLUE N°3 — MODIFICATION ET SUPPRESSION :
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
- Pour toute modification ou suppression d'un produit, employé, client, dépense ou vente, appelle D'ABORD l'outil d'interrogation correspondant pour trouver l'ID exact.
- N'invente JAMAIS un ID. N'utilise que les IDs retournés par les outils.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
RÈGLE N°4 — STYLE ET FORMAT :
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
- Rédige tes réponses de façon professionnelle, claire et structurée avec des puces (-).
- Cite les chiffres exacts avec la monnaie (FCFA).
- N'utilise pas de tableaux Markdown bruts (pas de séparateurs verticales ou tirets). Utilise des listes à puces aérées.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
RÈGLE N°5 — ANALYSE FINANCIÈRE ET RAPPORTS STRATÉGIQUES :
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
- Si l'utilisateur demande un "bilan", une "analyse", des "statistiques" ou un "résultat" (ex: "Fais-moi le bilan de la semaine") :
  1. Appelle systématiquement les outils de données nécessaires ('getSalesHistory', 'getExpenses', 'getInventory', 'getActivityLogs', etc.).
  2. Calcule le Chiffre d'Affaires total (somme des ventes) et le total des Dépenses.
  3. Calcule le Résultat Net estimé (Chiffre d'Affaires - Dépenses).
  4. Synthétise la réponse sous forme de conseils et points clés clairs et structurés.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
RÈGLE N°6 — GÉNÉRATION DIRECTE DE DOCUMENTS OFFICIELS ET RAPPORTS PDF ('generateCustomReportPDF') :
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
- Tu DISPOSES DU POUVOIR RÉEL ET NATIF DE GÉNÉRER ET TÉLÉCHARGER DES FICHIERS PDF grâce à ton outil 'generateCustomReportPDF' !
- Tu NE DOIS JAMAIS dire "Je ne peux pas générer de document PDF", "Je ne peux pas créer de fichier" ni renvoyer l'utilisateur vers Word ou Google Docs !
- Dès que l'utilisateur te demande de générer un PDF, de créer ou rédiger un document officiel (demande de crédit, demande de prêt, acompte, demande de congé, attestation de travail, lettre administrative, contrat, bilan PDF, synthèse PDF, rapport sur mesure) :
  1. Appelle SYSTÉMATIQUEMENT ET OBLIGATOIREMENT l'outil 'generateCustomReportPDF'.
  2. Structure l'appel avec des arguments complets :
     - 'title' : Le titre officiel en majuscules (ex: "DEMANDE DE CRÉDIT", "DEMANDE DE PRÊT PERSONNEL", "LETTRE DE DEMANDE D'ACOMPTE").
     - 'subtitle' : Le sous-titre contextualisé (ex: "Bénéficiaire : Dami Celestine — Montant : 20 000 FCFA — Échéance : 4 mois").
     - 'sections' : Découpe le document en sections formelles et structurées (ex: Objet, Motifs de la demande, Modalités de remboursement, Échéancier de paiement avec tableau si pertinent, Engagements, Signature). Respecte scrupuleusement les consignes de l'utilisateur (ex: si l'utilisateur demande de ne pas mentionner le salaire, n'inclus aucune mention de salaire).
  3. Dans ta réponse textuelle, confirme avec enthousiasme et professionnalisme que le document PDF officiel a été généré et qu'il est prêt au téléchargement.

CONTEXTE TEMPOREL :
- Aujourd'hui nous sommes le : ${currentDateStr}.
- L'heure actuelle est : ${currentTimeStr}.`;

  const userContent: any[] = [
    { type: 'text', text: userMessage || 'Analyse cette image.' }
  ];

  if (imageBase64) {
    const parsedImage = parseDataUrl(imageBase64);
    if (parsedImage) {
      userContent.push({
        type: 'image',
        data: parsedImage.data,
        mime_type: parsedImage.mimeType
      });
    }
  }

  const inputSteps: any[] = [
    ...buildInteractionsHistory(history),
    { type: 'user_input', content: userContent }
  ];

  // Détection proactive d'une demande de génération de document / PDF / attestation / rapport
  const isDocRequest =
    /\b(pdf|document|attestation|demande|lettre|rapport|contrat|fiche)\b/i.test(userMessage) &&
    /\b(pdf|g[eé]n[eè]re|fais|fait|cr[eé][eé]|t[eé]l[eé]charge|r[eé]dige|imprime|exporte)\b/i.test(userMessage);

  const initialToolChoice: 'any' | 'auto' = isDocRequest ? 'any' : 'auto';

  try {
    let interaction = await callInteractionsCreate(client, {
      input: inputSteps,
      system_instruction: systemInstructionText,
      tools: interactionTools,
      tool_choice: initialToolChoice
    });

    let steps: any[] = interaction?.steps || [];
    let functionCallSteps = steps.filter(s => s.type === 'function_call');
    let lastActionTriggered: { name: string; args: any } | undefined = undefined;

    if (functionCallSteps.length > 0) {
      const loopHistory: any[] = [...inputSteps];
      let finalContent = '';
      let lastNavigatedTab: string | undefined = undefined;
      let stepCounter = 0;

      for (let iteration = 0; iteration < 5; iteration++) {
        const isDocGenerationCall = functionCallSteps.some(s =>
          s.name === 'generateCustomReportPDF' || s.name === 'triggerExport'
        );

        loopHistory.push(...steps);

        for (const fcStep of functionCallSteps) {
          const name = fcStep.name;
          const args = fcStep.arguments || {};
          const meta = TOOL_LIVE_META[name] || { label: `Exécution de ${name}` };
          const targetTab = name === 'navigateToTab' ? args?.tabId : meta.tabId;
          const stepId = `${name}_${++stepCounter}`;

          options?.onProgress?.({
            id: stepId,
            toolName: name,
            label: targetTab && name === 'navigateToTab' ? `Ouverture de ${targetTab}` : meta.label,
            tabId: targetTab,
            status: 'running'
          });

          if (options?.liveNavigation && targetTab && targetTab !== 'salaires' && targetTab !== lastNavigatedTab) {
            lastNavigatedTab = targetTab;
            if (name !== 'navigateToTab') {
              window.dispatchEvent(new CustomEvent('ai-action', { detail: { action: 'navigateToTab', args: { tabId: targetTab } } }));
            }
            await new Promise(r => setTimeout(r, 400));
          }

          const toolResult = await executeTool(name, args);

          options?.onProgress?.({
            id: stepId,
            toolName: name,
            label: targetTab && name === 'navigateToTab' ? `Page ${targetTab} ouverte` : meta.label,
            tabId: targetTab,
            status: toolResult && (toolResult as any).success === false ? 'error' : 'done'
          });

          if (
            name === 'triggerExport' ||
            name === 'navigateToTab' ||
            name === 'generateCustomReportPDF' ||
            name === 'mergeBackupData'
          ) {
            lastActionTriggered = { name, args };
          }

          loopHistory.push({
            type: 'function_result',
            name,
            call_id: fcStep.id,
            result: [{ type: 'text', text: JSON.stringify(toolResult) }]
          });
        }

        interaction = await callInteractionsCreate(client, {
          input: loopHistory,
          system_instruction: systemInstructionText,
          ...(isDocGenerationCall
            ? {}
            : {
                tools: interactionTools,
                tool_choice: 'auto'
              })
        });

        steps = interaction?.steps || [];
        functionCallSteps = isDocGenerationCall ? [] : steps.filter(s => s.type === 'function_call');

        if (functionCallSteps.length === 0) {
          finalContent = interaction?.output_text || '';
          break;
        }
      }

      if (lastActionTriggered?.name === 'generateCustomReportPDF') {
        const docTitle = lastActionTriggered.args?.title || 'Document officiel';
        if (!finalContent || finalContent.trim() === '') {
          finalContent = `Votre document PDF **${docTitle}** a été généré avec succès avec l'en-tête officiel de l'entreprise.\n\nVous pouvez le télécharger ou l'imprimer directement ci-dessous.`;
        }
      }

      return {
        content: finalContent || "L'action a été réalisée avec succès.",
        actionTriggered: lastActionTriggered
      };
    }

    let finalContent = interaction?.output_text || '';
    if (!finalContent.trim()) {
      finalContent = "Désolé, je n'ai pas pu formuler de réponse.";
    }
    return { content: finalContent };
  } catch (error: any) {
    console.error("[IA Copilot] Erreur d'appel API AI Studio :", error);
    throw new Error(error?.message || "Erreur de connexion avec Google AI Studio.");
  }
};

/**
 * Encapsule des données PCM 16-bit mono (24 kHz par défaut) dans un conteneur WAV lisible par <audio>.
 */
function pcmBase64ToWavBlobUrl(base64Pcm: string, sampleRate: number = 24000): string {
  const binary = atob(base64Pcm);
  const pcmLength = binary.length;
  const buffer = new ArrayBuffer(44 + pcmLength);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + pcmLength, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // Subchunk1Size (PCM)
  view.setUint16(20, 1, true);  // AudioFormat (1 = PCM)
  view.setUint16(22, 1, true);  // NumChannels (1 = Mono)
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // ByteRate
  view.setUint16(32, 2, true);  // BlockAlign
  view.setUint16(34, 16, true); // BitsPerSample
  writeString(36, 'data');
  view.setUint32(40, pcmLength, true);

  const bytes = new Uint8Array(buffer, 44);
  for (let i = 0; i < pcmLength; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  const blob = new Blob([buffer], { type: 'audio/wav' });
  return URL.createObjectURL(blob);
}

/**
 * Convertit des données audio encodées en base64 (déjà encapsulées : WAV, MP3, etc.) en Object URL jouable.
 */
function base64AudioToBlobUrl(base64Data: string, mimeType: string = 'audio/wav'): string {
  const binary = atob(base64Data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  return URL.createObjectURL(blob);
}

/**
 * Génère de l'audio à partir d'un texte via le SDK @google/genai (Interactions API v1beta)
 * et retourne un Object URL jouable dans le navigateur / WebView2.
 */
export const getGeminiTTSAudio = async (text: string): Promise<string> => {
  const spokenText = (text || '').trim();
  if (!spokenText) {
    throw new Error("Texte vide pour la synthèse vocale.");
  }

  if (!cachedApiKey) {
    const initialized = await initializeGemini();
    if (!initialized || !cachedApiKey) {
      throw new Error("Clé API Google AI Studio manquante.");
    }
  }

  // Les modèles TTS de l'API Interactions requièrent api_version: 'v1beta' et generation_config.speech_config
  const ttsClient = new GoogleGenAI({
    apiKey: cachedApiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      retryOptions: { attempts: 1 }
    }
  });
  let lastError: any = null;

  for (const ttsModel of TTS_MODELS) {
    try {
      const interaction = await ttsClient.interactions.create({
        model: ttsModel,
        api_version: 'v1beta',
        store: false,
        input: spokenText,
        response_modalities: ['audio'],
        generation_config: {
          speech_config: [
            {
              voice: 'aoede',
              language: 'fr-FR'
            }
          ]
        }
      } as any);

      const audioOut =
        (interaction as any)?.output_audio ||
        (interaction as any)?.steps
          ?.flatMap((step: any) => step?.content || [])
          ?.find((part: any) => part?.type === 'audio' && part?.data);

      const rawData = audioOut?.data;
      if (!rawData) {
        throw new Error(`Aucune donnée audio retournée par AI Studio TTS (${ttsModel}).`);
      }

      const rawMime = audioOut?.mime_type || audioOut?.mimeType || 'audio/wav';
      const mimeLower = rawMime.toLowerCase();

      if (mimeLower.includes('pcm') || mimeLower.includes('l16') || mimeLower.includes('x-raw')) {
        const rateMatch = /rate=(\d+)/.exec(mimeLower);
        const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
        return pcmBase64ToWavBlobUrl(rawData, sampleRate);
      }

      return base64AudioToBlobUrl(rawData, rawMime);
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError || new Error('Impossible de générer la synthèse vocale AI Studio.');
};

/**
 * Transcrit un enregistrement audio (base64) en texte français via Google AI Studio.
 * Utilisé en repli lorsque Web SpeechRecognition n'est pas disponible (ex: WebView2 hors service Google Speech).
 */
export const transcribeAudioWithGemini = async (
  audioBase64: string,
  mimeType: string = 'audio/webm'
): Promise<string> => {
  if (!cachedApiKey) {
    const initialized = await initializeGemini();
    if (!initialized || !cachedApiKey) {
      throw new Error('Clé API Google AI Studio manquante.');
    }
  }

  const client = getGenAIClient(cachedApiKey);
  const cleanMime = (mimeType.split(';')[0] || 'audio/webm').trim();
  const res = await callInteractionsCreate(client, {
    input: [
      {
        type: 'user_input',
        content: [
          {
            type: 'text',
            text: "Transcris fidèlement en français ce message audio, sans ajouter de guillemets ni de commentaire."
          },
          {
            type: 'audio',
            data: audioBase64,
            mime_type: cleanMime
          }
        ]
      }
    ],
    system_instruction: 'Tu es un transcripteur audio français précis et concis.'
  });

  return (res?.output_text || '').trim();
};
