import { doc, getDoc, getDocs, collection, setDoc, updateDoc } from 'firebase/firestore';
import { firestore } from '../config/firebase';
import { getItemYearAndMonth } from '../utils/exportHelpers';
import { 
  getCollectionDocs, 
  getDocument, 
  setDocument, 
  deleteDocument, 
  getRhAppData, 
  saveRhAppData 
} from './firestoreService';
import { 
  Product, Expense, Income, DailyRecord, Quote, Production, RawMaterial, Client, Supplier, ActionLog 
} from '../types/database';

let cachedApiKey: string | null = null;

export const getMistralApiKey = (): string | null => {
  return cachedApiKey || (typeof window !== 'undefined' ? localStorage.getItem('mistral_api_key') : null);
};

export const setMistralApiKey = async (apiKey: string): Promise<void> => {
  const cleanKey = apiKey.trim();
  cachedApiKey = cleanKey;
  if (typeof window !== 'undefined') {
    localStorage.setItem('mistral_api_key', cleanKey);
  }
  try {
    await setDoc(doc(firestore, 'config', 'mistral'), { apiKey: cleanKey, updatedAt: Date.now() }, { merge: true });
  } catch (e) {
    console.warn('[IA Copilot] Could not sync mistral key to config/mistral:', e);
  }
  try {
    await setDoc(doc(firestore, 'appSettings', 'mistral_api_key'), { key: 'mistral_api_key', value: cleanKey, timestamp: Date.now() }, { merge: true });
  } catch (e) {
    console.warn('[IA Copilot] Could not sync mistral key to appSettings:', e);
  }
};

/**
 * Charge la clé API Mistral depuis le stockage local ou Firestore
 */
export const initializeMistral = async (): Promise<boolean> => {
  try {
    // 1. Recherche prioritaire dans Firestore config/mistral
    try {
      const docRef = doc(firestore, 'config', 'mistral');
      const docSnap = await getDoc(docRef);
      if (docSnap.exists() && docSnap.data()?.apiKey) {
        const key = docSnap.data().apiKey.trim();
        cachedApiKey = key;
        if (typeof window !== 'undefined' && key) {
          localStorage.setItem('mistral_api_key', key);
        }
        console.log('[IA Copilot] Initialisé avec succès depuis config/mistral.');
        return true;
      }
    } catch (e) {
      console.warn('[IA Copilot] Firestore config/mistral non accessible :', e);
    }

    // 2. Recherche dans appSettings/mistral_api_key
    try {
      const appSettingsSnap = await getDoc(doc(firestore, 'appSettings', 'mistral_api_key'));
      if (appSettingsSnap.exists()) {
        const val = appSettingsSnap.data()?.value;
        if (val && typeof val === 'string') {
          const key = val.trim();
          cachedApiKey = key;
          if (typeof window !== 'undefined' && key) {
            localStorage.setItem('mistral_api_key', key);
          }
          console.log('[IA Copilot] Initialisé avec succès depuis appSettings/mistral_api_key.');
          return true;
        }
      }
    } catch (e) {
      console.warn('[IA Copilot] Firestore appSettings/mistral_api_key non accessible :', e);
    }

    // 3. Repli sur le cache local (localStorage ou mémoire)
    if (typeof window !== 'undefined') {
      const localKey = localStorage.getItem('mistral_api_key');
      if (localKey && localKey.trim()) {
        cachedApiKey = localKey.trim();
        return true;
      }
    }

    // 4. Clé de secours par défaut du projet
    cachedApiKey = 'cmE1lU6P7CMthoJHNfrXcZb1Z6OnNtRW';
    if (typeof window !== 'undefined') {
      localStorage.setItem('mistral_api_key', cachedApiKey);
    }
    return true;
  } catch (error) {
    console.error("[IA Copilot] Erreur d'initialisation de la clé :", error);
    return false;
  }
};

// --- DÉFINITION DES OUTILS (FUNCTION CALLING) ---
const tools = [
  {
    type: "function" as const,
    function: {
      name: "getInventory",
      description: "Récupère tout l'inventaire des produits directement depuis Firebase (stocks, prix d'achat/vente, type de produit).",
      parameters: { type: "object", properties: {} }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "getEmployees",
      description: "Récupère la liste des employés de l'entreprise directement depuis Firebase (nom, prénom, poste/site, salaire de base, statut).",
      parameters: { type: "object", properties: {} }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "getAttendance",
      description: "Récupère les absences et présences des employés directement depuis Firebase pour un mois et une année donnés.",
      parameters: {
        type: "object",
        properties: {
          year: { type: "number", description: "L'année sur 4 chiffres (ex: 2026)." },
          month: { type: "number", description: "Le mois recherché de 1 à 12 (ex: 3 pour Mars, 12 pour Décembre)." }
        },
        required: ["year", "month"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "getSalesHistory",
      description: "Récupère l'historique des ventes et recettes POS enregistrées (filtrables par année, mois ou nom de client).",
      parameters: {
        type: "object",
        properties: {
          year: { type: "number", description: "Optionnel : L'année recherchée (ex: 2026)." },
          month: { type: "number", description: "Optionnel : Le mois recherché de 1 à 12 (ex: 7 pour Juillet)." },
          clientName: { type: "string", description: "Optionnel : Nom du client recherché." }
        }
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "getFinancialSummary",
      description: "Récupère le bilan financier officiel (Total Rentrées, Ventes POS, Revenus annexes, Total Dépenses, et Solde Net Exercice) pour une année ou un mois donné.",
      parameters: {
        type: "object",
        properties: {
          year: { type: "number", description: "L'année ciblée (ex: 2026)." },
          month: { type: "number", description: "Optionnel : Le mois de 1 à 12." }
        },
        required: ["year"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "getProduction",
      description: "Récupère les rapports de production et matières premières consommées (filtrables par année/mois).",
      parameters: {
        type: "object",
        properties: {
          year: { type: "number", description: "Optionnel : L'année (ex: 2026)." },
          month: { type: "number", description: "Optionnel : Le mois de 1 à 12." }
        }
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "getRawMaterials",
      description: "Récupère l'état et les mouvements de stock des matières premières.",
      parameters: { type: "object", properties: {} }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "getClients",
      description: "Récupère la liste des clients enregistrés.",
      parameters: { type: "object", properties: {} }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "getSuppliers",
      description: "Récupère la liste des fournisseurs enregistrés.",
      parameters: { type: "object", properties: {} }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "getExpenses",
      description: "Récupère l'historique des dépenses enregistrées (filtrables par année et/ou mois).",
      parameters: {
        type: "object",
        properties: {
          year: { type: "number", description: "Optionnel : L'année recherchée (ex: 2026)." },
          month: { type: "number", description: "Optionnel : Le mois recherché de 1 à 12 (ex: 7 pour Juillet)." }
        }
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "updateProductPrice",
      description: "Met à jour le prix de vente d'un produit spécifique directement dans Firebase.",
      parameters: {
        type: "object",
        properties: {
          productId: { type: "number", description: "L'identifiant unique numérique du produit." },
          newSalePrice: { type: "number", description: "Le nouveau prix de vente en euros." }
        },
        required: ["productId", "newSalePrice"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "addExpense",
      description: "Enregistre une nouvelle dépense directement dans la base de données Firebase.",
      parameters: {
        type: "object",
        properties: {
          amount: { type: "number", description: "Le montant de la dépense en euros." },
          category: { type: "string", description: "La catégorie de la dépense (ex: matières premières, transport, salaire, autre)." },
          description: { type: "string", description: "La description explicative de la dépense." }
        },
        required: ["amount", "category", "description"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "navigateToTab",
      description: "Permet de naviguer vers un onglet ou une page spécifique de l'application (ex: caisse, stock, présences, salaires, employés, paramètres).",
      parameters: {
        type: "object",
        properties: {
          tabId: { 
            type: "string", 
            description: "L'identifiant textuel exact de la page à ouvrir. Valeurs possibles : dashboard (tableau de bord RH), employes (effectifs), pointage (présences/pointage), salaires (salaires), catalogue, caisse, stock, transactions, production, comptes (utilisateurs), settings (paramètres)."
          }
        },
        required: ["tabId"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "triggerExport",
      description: "Déclenche l'exportation et le téléchargement d'un rapport de données (stocks, dépenses, ventes, employés, présences) au format PDF ou Excel.",
      parameters: {
        type: "object",
        properties: {
          reportType: { 
            type: "string", 
            enum: ["attendance", "personnel", "inventory", "expenses", "salesHistory", "production", "rawMaterials"],
            description: "Le type de rapport à exporter." 
          },
          format: { type: "string", enum: ["pdf", "excel"], description: "Le format de fichier souhaité (pdf ou excel)." },
          year: { type: "number", description: "L'année pour les rapports filtrés par date (ex: 2026)." },
          month: { type: "number", description: "Le mois recherché de 1 à 12 (ex: 2 pour février, 3 pour mars)." }
        },
        required: ["reportType"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "generateCustomReportPDF",
      description: "Génère et télécharge directement un document PDF professionnel complet et mis en page (demande de crédit/prêt, lettre administrative, demande de congé/acompte, attestation, convention, rapport d'analyse, synthèse) avec titre, sous-titre, sections textuelles et tableaux optionnels.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Le titre principal du rapport (ex: Rapport d'Anomalies Financières)." },
          subtitle: { type: "string", description: "Le sous-titre du rapport (ex: Analyse des dépenses du 10 au 17 juin 2026)." },
          sections: {
            type: "array",
            description: "La liste ordonnée des sections du rapport.",
            items: {
              type: "object",
              properties: {
                sectionTitle: { type: "string", description: "Le titre de la section (ex: 1. Synthèse des Dépenses)." },
                content: { type: "string", description: "Le texte de la section rédigé en paragraphes." },
                table: {
                  type: "object",
                  description: "Optionnel : un tableau de données à afficher sous le texte de cette section.",
                  properties: {
                    head: {
                      type: "array",
                      description: "Les noms des colonnes (ex: ['Problème', 'Exemples', 'Risques', 'Recommandations']).",
                      items: { type: "string" }
                    },
                    body: {
                      type: "array",
                      description: "Les lignes du tableau, chaque ligne étant un tableau de chaînes correspondant aux colonnes.",
                      items: {
                        type: "array",
                        items: { type: "string" }
                      }
                    }
                  },
                  required: ["body"]
                }
              },
              required: ["sectionTitle"]
            }
          }
        },
        required: ["title", "subtitle", "sections"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "mergeBackupData",
      description: "Restaure et synchronise les données du fichier de sauvegarde importé. Élimine les doublons par clé d'unicité naturelle et supprime les éléments obsolètes de la section ciblée qui ne sont pas dans le fichier.",
      parameters: {
        type: "object",
        properties: {
          targetTables: {
            type: "array",
            items: { type: "string" },
            description: "Optionnel : Liste des tables spécifiques demandées par l'utilisateur (ex: ['expenses'] pour les dépenses uniquement, ['inventory'] pour le stock, ['employees'] pour le personnel, ['dailyRecords'] pour les ventes, ['all'] pour tout)."
          }
        }
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "addProduct",
      description: "Ajoute un nouveau produit (fini ou matière première) au catalogue de stock.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "Le nom unique du produit (ex: Ciment de marque X)." },
          category: { type: "string", description: "La catégorie (ex: Électricité, Maçonnerie, Blé, etc.)." },
          type: { type: "string", enum: ["finished", "raw"], description: "Type de produit : 'finished' pour produit fini, 'raw' pour matière première." },
          stock: { type: "number", description: "La quantité initiale en stock (par défaut 0)." },
          salePrice: { type: "number", description: "Le prix de vente unitaire (FCFA)." },
          saleUnit: { type: "string", description: "L'unité de vente (ex: sac, kg, unité, paquet)." },
          purchasePrice: { type: "number", description: "Le prix d'achat unitaire moyen (FCFA)." },
          purchaseUnit: { type: "string", description: "L'unité d'achat unitaire (ex: sac, tonne, kg)." }
        },
        required: ["name", "category", "type", "salePrice", "saleUnit", "purchasePrice", "purchaseUnit"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "addEmployee",
      description: "Crée une nouvelle fiche employé dans le module de gestion RH.",
      parameters: {
        type: "object",
        properties: {
          prenom: { type: "string", description: "Le prénom de l'employé." },
          nom: { type: "string", description: "Le nom de famille de l'employé." },
          site: { type: "string", description: "Le site d'affectation (ex: Chantier A, Bureau)." },
          type: { type: "string", enum: ["permanent", "temporaire"], description: "Statut contractuel : permanent ou temporaire." },
          salaireBase: { type: "number", description: "Le salaire mensuel ou journalier de base (FCFA)." },
          contact: { type: "string", description: "Le numéro de téléphone ou de contact de l'employé." }
        },
        required: ["prenom", "nom", "site", "type", "salaireBase", "contact"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "recordAttendance",
      description: "Enregistre la présence ou l'absence d'un employé pour une date donnée.",
      parameters: {
        type: "object",
        properties: {
          employeeId: { type: "number", description: "L'identifiant numérique unique de l'employé." },
          date: { type: "string", description: "La date au format YYYY-MM-DD (ex: 2026-03-14)." },
          status: { type: "number", enum: [1, 2, 3], description: "Le statut de pointage : 1 pour Présent, 2 pour Absent, 3 pour Justifié." }
        },
        required: ["employeeId", "date", "status"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "addSale",
      description: "Enregistre une nouvelle vente dans l'historique des transactions.",
      parameters: {
        type: "object",
        properties: {
          items: {
            type: "array",
            description: "La liste des articles vendus.",
            items: {
              type: "object",
              properties: {
                productId: { type: "number", description: "L'ID unique du produit." },
                qty: { type: "number", description: "La quantité vendue." }
              },
              required: ["productId", "qty"]
            }
          }
        },
        required: ["items"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "addProduction",
      description: "Enregistre un rapport de production journalier.",
      parameters: {
        type: "object",
        properties: {
          productName: { type: "string", description: "Le nom du produit fabriqué." },
          rawQuantity: { type: "number", description: "La quantité de matière première utilisée (en kg)." },
          finalQuantity: { type: "number", description: "La quantité de produit fini obtenue (en paquets/unités)." },
          totalWeight: { type: "number", description: "Le poids total généré (en kg, optionnel)." },
          description: { type: "string", description: "Commentaires ou détails de production." }
        },
        required: ["productName", "rawQuantity", "finalQuantity"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "addRawMaterial",
      description: "Enregistre un mouvement ou stock de matière première (approvisionnement ou sortie).",
      parameters: {
        type: "object",
        properties: {
          productName: { type: "string", description: "Le nom de la matière première." },
          arrivedQty: { type: "number", description: "Quantité reçue en sacs (0 si aucun)." },
          outQty: { type: "number", description: "Quantité sortie pour production en sacs (0 si aucun)." },
          description: { type: "string", description: "Notes de livraison ou d'utilisation." }
        },
        required: ["productName", "arrivedQty", "outQty"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "addClient",
      description: "Enregistre un nouveau client dans la base de données.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "Le nom complet ou raison sociale du client." },
          phone: { type: "string", description: "Le numéro de téléphone principal du client." },
          contact: { type: "string", description: "Nom du contact ou adresse." }
        },
        required: ["name"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "addSupplier",
      description: "Enregistre un nouveau fournisseur dans la base de données.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "Nom complet du fournisseur." },
          phone: { type: "string", description: "Téléphone du fournisseur." },
          contact: { type: "string", description: "Adresse ou contact du fournisseur." }
        },
        required: ["name"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "addIncome",
      description: "Enregistre une rentrée d'argent ou revenu additionnel.",
      parameters: {
        type: "object",
        properties: {
          amount: { type: "number", description: "Le montant du revenu (FCFA)." },
          source: { type: "string", description: "La source de la rentrée d'argent (ex: loyer, subvention, etc.)." },
          receivedBy: { type: "string", description: "Le nom de la personne ayant encaissé la somme." },
          description: { type: "string", description: "Notes explicatives." }
        },
        required: ["amount", "receivedBy", "source"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "updateProduct",
      description: "Modifie les informations d'un produit du catalogue (inventaire).",
      parameters: {
        type: "object",
        properties: {
          productId: { type: "number", description: "L'identifiant numérique unique du produit à modifier." },
          updates: {
            type: "object",
            description: "Les propriétés à modifier (ex: name, category, stock, salePrice, saleUnit, purchasePrice, purchaseUnit, type).",
            properties: {
              name: { type: "string" },
              category: { type: "string" },
              type: { type: "string", enum: ["finished", "raw"] },
              stock: { type: "number" },
              salePrice: { type: "number" },
              saleUnit: { type: "string" },
              purchasePrice: { type: "number" },
              purchaseUnit: { type: "string" }
            }
          }
        },
        required: ["productId", "updates"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "deleteProduct",
      description: "Supprime définitivement un produit du catalogue (inventaire) par son ID.",
      parameters: {
        type: "object",
        properties: {
          productId: { type: "number", description: "L'ID numérique unique du produit à supprimer." }
        },
        required: ["productId"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "updateEmployee",
      description: "Met à jour la fiche d'un employé existant (salaire, poste, site, ou statut de renvoi/licenciement avec la date de renvoi).",
      parameters: {
        type: "object",
        properties: {
          employeeId: { type: "number", description: "L'identifiant numérique unique de l'employé." },
          updates: {
            type: "object",
            properties: {
              prenom: { type: "string" },
              nom: { type: "string" },
              site: { type: "string" },
              type: { type: "string", enum: ["permanent", "temporaire"] },
              salaireBase: { type: "number" },
              contact: { type: "string" },
              statut: { type: "string", enum: ["actif", "renvoye"] },
              dateRenvoi: { type: "string", description: "Date de renvoi au format YYYY-MM-DD (requis si statut est 'renvoye', null sinon)." },
              dateEmbauche: { type: "string" }
            }
          }
        },
        required: ["employeeId", "updates"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "deleteEmployee",
      description: "Supprime définitivement la fiche d'un employé de la base de données par son ID.",
      parameters: {
        type: "object",
        properties: {
          employeeId: { type: "number", description: "L'ID numérique unique de l'employé à supprimer." }
        },
        required: ["employeeId"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "updateClient",
      description: "Modifie les informations d'un client.",
      parameters: {
        type: "object",
        properties: {
          clientId: { type: "string", description: "L'ID texte du client (ex: client_171...)." },
          updates: {
            type: "object",
            properties: {
              name: { type: "string" },
              phone: { type: "string" },
              contact: { type: "string" }
            }
          }
        },
        required: ["clientId", "updates"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "deleteClient",
      description: "Supprime définitivement un client par son ID.",
      parameters: {
        type: "object",
        properties: {
          clientId: { type: "string", description: "L'ID texte du client." }
        },
        required: ["clientId"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "updateSupplier",
      description: "Modifie les informations d'un fournisseur.",
      parameters: {
        type: "object",
        properties: {
          supplierId: { type: "string", description: "L'ID texte du fournisseur." },
          updates: {
            type: "object",
            properties: {
              name: { type: "string" },
              phone: { type: "string" },
              contact: { type: "string" }
            }
          }
        },
        required: ["supplierId", "updates"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "deleteSupplier",
      description: "Supprime un fournisseur par son ID.",
      parameters: {
        type: "object",
        properties: {
          supplierId: { type: "string", description: "L'ID texte du fournisseur." }
        },
        required: ["supplierId"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "updateExpense",
      description: "Modifie les détails d'une dépense enregistrée.",
      parameters: {
        type: "object",
        properties: {
          expenseId: { type: "number", description: "L'ID numérique unique de la dépense." },
          updates: {
            type: "object",
            properties: {
              amount: { type: "number" },
              category: { type: "string" },
              description: { type: "string" },
              paidAmount: { type: "number" },
              remainingAmount: { type: "number" }
            }
          }
        },
        required: ["expenseId", "updates"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "deleteExpense",
      description: "Supprime définitivement une dépense de l'historique.",
      parameters: {
        type: "object",
        properties: {
          expenseId: { type: "number", description: "L'ID numérique unique de la dépense." }
        },
        required: ["expenseId"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "deleteSale",
      description: "Annule ou supprime définitivement une vente de l'historique par son ID.",
      parameters: {
        type: "object",
        properties: {
          saleId: { type: "number", description: "L'ID de la transaction de vente." }
        },
        required: ["saleId"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "deleteProduction",
      description: "Supprime un enregistrement de production.",
      parameters: {
        type: "object",
        properties: {
          productionId: { type: "number", description: "L'ID unique de l'enregistrement de production." }
        },
        required: ["productionId"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "deleteRawMaterial",
      description: "Supprime un enregistrement de mouvement de matière première.",
      parameters: {
        type: "object",
        properties: {
          rawMaterialId: { type: "number", description: "L'ID de la ligne de matière première." }
        },
        required: ["rawMaterialId"]
      }
    }
  },
  {
    type: "function" as const,
    function: {
      name: "getActivityLogs",
      description: "Récupère l'historique des actions effectuées sur la plateforme pour une date donnée (par défaut aujourd'hui). Permet de savoir qui a fait quoi, quand, et dans quelle section. Appelle cet outil quand l'utilisateur pose une question sur les activités du jour, les actions récentes, ce qui a été modifié ou saisi, ou par qui.",
      parameters: {
        type: "object",
        properties: {
          date: {
            type: "string",
            description: "Optionnel. La date ciblée au format YYYY-MM-DD (ex: 2026-07-12). Par défaut c'est aujourd'hui."
          }
        }
      }
    }
  }
];

const getStatusLabel = (status: number) => {
  switch (status) {
    case 1: return 'Présent';
    case 2: return 'Absent';
    case 3: return 'Justifié';
    default: return 'Inconnu';
  }
};

// --- EXÉCUTEUR D'OUTILS SUR FIREBASE FIRESTORE DIRECTEMENT ---
const executeTool = async (name: string, args: any) => {
  console.log(`[IA Copilot] Outil Firebase : ${name}`, args);
  try {
    switch (name) {
      case "getInventory": {
        const items = await getCollectionDocs<Product>('inventory');
        return { success: true, count: items.length, data: items };
      }
      
      case "getEmployees": {
        const rawData = await getRhAppData();
        const employees = rawData?.employees || [];
        return { success: true, count: employees.length, data: employees };
      }

      case "getSalesHistory": {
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

      case "getFinancialSummary": {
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

      case "getProduction": {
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

      case "getRawMaterials": {
        const materials = await getCollectionDocs<RawMaterial>('rawMaterials');
        return { success: true, count: materials.length, data: materials };
      }

      case "getClients": {
        const clients = await getCollectionDocs<Client>('clients');
        return { success: true, count: clients.length, data: clients };
      }

      case "getSuppliers": {
        const suppliers = await getCollectionDocs<Supplier>('suppliers');
        return { success: true, count: suppliers.length, data: suppliers };
      }

      case "getAttendance": {
        const { year, month } = args;
        
        const rawData = await getRhAppData();
        const employees = rawData?.employees || [];
        const attendance = rawData?.attendance || {};

        const results: { employeeName: string; date: string; status: string }[] = [];
        
        Object.entries(attendance).forEach(([key, statusValue]) => {
          const parts = key.split('_');
          if (parts.length === 2) {
            const empId = Number(parts[0]);
            const datePart = parts[1]; // formats: YYYY-MM-DD or YYYY-M-D depending on input
            const dateParts = datePart.split('-');
            
            if (dateParts.length === 3) {
              const keyYear = Number(dateParts[0]);
              const keyMonth = Number(dateParts[1]); // Month in key is 1-indexed
              const keyDay = Number(dateParts[2]);

              if (keyYear === year && keyMonth === month) {
                const emp = employees.find((e: any) => e.id === empId);
                const employeeName = emp ? `${emp.prenom} ${emp.nom}` : `ID ${empId}`;
                results.push({
                  employeeName,
                  date: `${keyDay}/${month}/${year}`,
                  status: getStatusLabel(Number(statusValue))
                });
              }
            }
          }
        });

        return { 
          success: true, 
          year, 
          month, 
          totalRecords: results.length,
          data: results 
        };
      }

      case "getExpenses": {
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

      case "getActivityLogs": {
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

      case "updateProductPrice": {
        const { productId, newSalePrice } = args;
        const product = await getDocument<Product>('inventory', productId);
        
        if (!product) {
          return { success: false, message: `Produit avec ID ${productId} introuvable.` };
        }
        
        product.salePrice = newSalePrice;
        await setDocument('inventory', product.id, product);
        return { success: true, message: `Le prix du produit "${product.name}" a été mis à jour à ${newSalePrice} FCFA.`, data: product };
      }

      case "addExpense": {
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

      case "addProduct": {
        const id = Date.now();
        const newProduct: Product = { id, ...args, stock: args.stock ?? 0 };
        await setDocument('inventory', newProduct.id, newProduct);
        return { success: true, message: `Produit "${args.name}" ajouté avec succès à l'inventaire.`, data: newProduct };
      }

      case "addEmployee": {
        const rawData = await getRhAppData();
        const rhValue = rawData || { employees: [], attendance: {}, payrollExtras: {}, visibleSundays: [] };
        const newId = rhValue.employees.length > 0 ? Math.max(...rhValue.employees.map((e: any) => e.id)) + 1 : 1;
        const newEmp = {
          id: newId,
          ...args,
          statut: 'actif' as const,
          dateRenvoi: null,
          dateEmbauche: new Date().toISOString().split('T')[0]
        };
        rhValue.employees.push(newEmp);
        await saveRhAppData(rhValue);
        return { success: true, message: `Employé ${args.prenom} ${args.nom} créé avec succès.`, data: newEmp };
      }

      case "recordAttendance": {
        const { employeeId, date, status } = args;
        const rawData = await getRhAppData();
        const rhValue = rawData || { employees: [], attendance: {}, payrollExtras: {}, visibleSundays: [] };
        const key = `${employeeId}_${date}`;
        rhValue.attendance[key] = status;
        await saveRhAppData(rhValue);
        return { success: true, message: `Pointage enregistré pour l'employé ID ${employeeId} le ${date} avec le statut ${getStatusLabel(Number(status))}.` };
      }

      case "addSale": {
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
          
          // Decrement stock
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

      case "addProduction": {
        const record: Production = {
          id: Date.now(),
          date: new Date().toISOString(),
          ...args
        };
        await setDocument('productions', record.id, record);
        return { success: true, message: `Rapport de production pour "${args.productName}" enregistré.`, data: record };
      }

      case "addRawMaterial": {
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

      case "addClient": {
        const id = 'client_' + Date.now();
        const record: Client = { id, ...args };
        await setDocument('clients', record.id, record);
        return { success: true, message: `Client "${args.name}" enregistré avec succès.`, data: record };
      }

      case "addSupplier": {
        const id = 'supplier_' + Date.now();
        const record: Supplier = { id, ...args };
        await setDocument('suppliers', record.id, record);
        return { success: true, message: `Fournisseur "${args.name}" enregistré avec succès.`, data: record };
      }

      case "addIncome": {
        const record: Income = {
          id: Date.now(),
          date: new Date().toISOString().split('T')[0],
          ...args
        };
        await setDocument('income', record.id, record);
        return { success: true, message: `Rentrée d'argent de ${args.amount} FCFA enregistrée avec succès.`, data: record };
      }

      case "updateProduct": {
        const { productId, updates } = args;
        const product = await getDocument<Product>('inventory', productId);
        if (!product) return { success: false, message: `Produit ID ${productId} introuvable.` };
        const updated = { ...product, ...updates };
        await setDocument('inventory', updated.id, updated);
        return { success: true, message: `Produit "${updated.name}" mis à jour avec succès.`, data: updated };
      }

      case "deleteProduct": {
        const { productId } = args;
        const exists = await getDocument<Product>('inventory', productId);
        if (!exists) return { success: false, message: `Produit ID ${productId} introuvable.` };
        await deleteDocument('inventory', productId);
        return { success: true, message: `Produit "${exists.name}" supprimé définitivement.` };
      }

      case "updateEmployee": {
        const { employeeId, updates } = args;
        const rawData = await getRhAppData();
        const rhValue = rawData || { employees: [], attendance: {}, payrollExtras: {}, visibleSundays: [] };
        const empIndex = rhValue.employees.findIndex((e: any) => e.id === Number(employeeId));
        if (empIndex === -1) return { success: false, message: `Employé ID ${employeeId} introuvable.` };
        const updated = { ...rhValue.employees[empIndex], ...updates };
        rhValue.employees[empIndex] = updated;
        await saveRhAppData(rhValue);
        return { success: true, message: `Employé ${updated.prenom} ${updated.nom} mis à jour avec succès.`, data: updated };
      }

      case "deleteEmployee": {
        const { employeeId } = args;
        const rawData = await getRhAppData();
        const rhValue = rawData || { employees: [], attendance: {}, payrollExtras: {}, visibleSundays: [] };
        const emp = rhValue.employees.find((e: any) => e.id === Number(employeeId));
        if (!emp) return { success: false, message: `Employé ID ${employeeId} introuvable.` };
        rhValue.employees = rhValue.employees.filter((e: any) => e.id !== Number(employeeId));
        await saveRhAppData(rhValue);
        return { success: true, message: `Employé ${emp.prenom} ${emp.nom} supprimé définitivement.` };
      }

      case "updateClient": {
        const { clientId, updates } = args;
        const client = await getDocument<Client>('clients', clientId);
        if (!client) return { success: false, message: `Client ID ${clientId} introuvable.` };
        const updated = { ...client, ...updates };
        await setDocument('clients', updated.id, updated);
        return { success: true, message: `Client "${updated.name}" mis à jour.`, data: updated };
      }

      case "deleteClient": {
        const { clientId } = args;
        const client = await getDocument<Client>('clients', clientId);
        if (!client) return { success: false, message: `Client ID ${clientId} introuvable.` };
        await deleteDocument('clients', clientId);
        return { success: true, message: `Client "${client.name}" supprimé définitivement.` };
      }

      case "updateSupplier": {
        const { supplierId, updates } = args;
        const supplier = await getDocument<Supplier>('suppliers', supplierId);
        if (!supplier) return { success: false, message: `Fournisseur ID ${supplierId} introuvable.` };
        const updated = { ...supplier, ...updates };
        await setDocument('suppliers', updated.id, updated);
        return { success: true, message: `Fournisseur "${updated.name}" mis à jour.`, data: updated };
      }

      case "deleteSupplier": {
        const { supplierId } = args;
        const supplier = await getDocument<Supplier>('suppliers', supplierId);
        if (!supplier) return { success: false, message: `Fournisseur ID ${supplierId} introuvable.` };
        await deleteDocument('suppliers', supplierId);
        return { success: true, message: `Fournisseur "${supplier.name}" supprimé définitivement.` };
      }

      case "updateExpense": {
        const { expenseId, updates } = args;
        const expense = await getDocument<Expense>('expenses', expenseId);
        if (!expense) return { success: false, message: `Dépense ID ${expenseId} introuvable.` };
        const updated = { ...expense, ...updates };
        await setDocument('expenses', updated.id, updated);
        return { success: true, message: `Dépense mise à jour.`, data: updated };
      }

      case "deleteExpense": {
        const { expenseId } = args;
        const expense = await getDocument<Expense>('expenses', expenseId);
        if (!expense) return { success: false, message: `Dépense ID ${expenseId} introuvable.` };
        await deleteDocument('expenses', expenseId);
        return { success: true, message: `Dépense supprimée.` };
      }

      case "deleteSale": {
        const { saleId } = args;
        const sale = await getDocument<DailyRecord>('dailyRecords', saleId);
        if (!sale) return { success: false, message: `Vente ID ${saleId} introuvable.` };
        await deleteDocument('dailyRecords', saleId);
        return { success: true, message: `Vente annulée et supprimée de l'historique.` };
      }

      case "deleteProduction": {
        const { productionId } = args;
        const prod = await getDocument<Production>('productions', productionId);
        if (!prod) return { success: false, message: `Rapport de production ID ${productionId} introuvable.` };
        await deleteDocument('productions', productionId);
        return { success: true, message: `Rapport de production de "${prod.productName}" supprimé.` };
      }

      case "deleteRawMaterial": {
        const { rawMaterialId } = args;
        const raw = await getDocument<RawMaterial>('rawMaterials', rawMaterialId);
        if (!raw) return { success: false, message: `Ligne de matière première ID ${rawMaterialId} introuvable.` };
        await deleteDocument('rawMaterials', rawMaterialId);
        return { success: true, message: `Mouvement de matière première "${raw.productName}" supprimé.` };
      }

      case "navigateToTab": {
        const { tabId } = args;
        window.dispatchEvent(new CustomEvent('ai-action', { detail: { action: 'navigateToTab', args: { tabId } } }));
        return { success: true, message: `L'application a changé d'onglet pour afficher la page "${tabId}".` };
      }

      case "triggerExport": {
        const { reportType, format = "pdf", year, month } = args;
        window.dispatchEvent(new CustomEvent('ai-action', { detail: { action: 'triggerExport', args: { reportType, format, year, month } } }));
        return { success: true, message: `L'exportation du rapport "${reportType}" au format ${format} a été lancée.` };
      }

      case "generateCustomReportPDF": {
        const { title, subtitle, sections } = args;
        window.dispatchEvent(new CustomEvent('ai-action', { detail: { action: 'generateCustomReportPDF', args: { title, subtitle, sections } } }));
        return { success: true, message: `Le rapport PDF "${title}" a été généré et proposé en téléchargement.` };
      }

      case "mergeBackupData": {
        const { targetTables = ["all"] } = args;
        window.dispatchEvent(new CustomEvent('ai-action', { detail: { action: 'mergeBackupData', args: { targetTables } } }));
        return { success: true, message: `La synchronisation et restauration des données (${targetTables.join(', ')}) a été lancée avec succès.` };
      }

      default:
        return { success: false, error: "Outil non supporté." };
    }
  } catch (error: any) {
    console.error(`[IA Copilot] Erreur d'exécution Firebase de l'outil ${name}:`, error);
    return { success: false, error: error.message };
  }
};

export interface AskMistralResult {
  content: string;
  actionTriggered?: {
    name: string;
    args: any;
  };
}

/**
 * Effectue un appel à l'API Chat Completions de Mistral avec bascule automatique de modèle
 * si le modèle demandé rencontre une limite de débit (429) ou n'est pas disponible dans le forfait (403).
 */
async function callMistralChatCompletion(
  bodyPayload: { model: string; messages: any[]; tools?: any[]; tool_choice?: string },
  apiKey: string
): Promise<any> {
  const isVision = bodyPayload.messages.some(m => Array.isArray(m.content));
  const modelsToTry = isVision
    ? ['pixtral-12b-2409', 'open-mistral-nemo']
    : ['open-mistral-nemo', 'codestral-latest', 'open-mistral-7b'];

  let lastError: any = null;

  for (const currentModel of modelsToTry) {
    try {
      const response = await fetch('https://api.mistral.ai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          ...bodyPayload,
          model: currentModel
        })
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        const errMsg = errorData?.message || `Erreur serveur Mistral (Status ${response.status})`;

        const isRecoverableError = 
          errMsg.toLowerCase().includes('rate limit') ||
          errMsg.toLowerCase().includes('subscription tier') ||
          errMsg.toLowerCase().includes('not available in your subscription') ||
          errMsg.toLowerCase().includes('model_not_found') ||
          response.status === 429 ||
          response.status === 403;

        if (isRecoverableError) {
          console.warn(`[IA Copilot] Modèle '${currentModel}' temporairement indisponible (${errMsg}). Repli automatique vers le modèle suivant...`);
          lastError = new Error(errMsg);
          await new Promise(r => setTimeout(r, 400));
          continue;
        }

        throw new Error(errMsg);
      }

      return await response.json();
    } catch (err: any) {
      if (
        err?.message?.toLowerCase().includes('rate limit') ||
        err?.message?.toLowerCase().includes('subscription tier') ||
        err?.message?.toLowerCase().includes('not available in your subscription')
      ) {
        lastError = err;
        await new Promise(r => setTimeout(r, 400));
        continue;
      }
      throw err;
    }
  }

  throw lastError || new Error("Aucun modèle Mistral compatible disponible pour cette clé API.");
}

/**
 * Envoie un message à Mistral AI et gère les appels d'outils et la vision (images)
 */
export const askMistral = async (
  userMessage: string, 
  history: { role: 'user' | 'assistant'; content: string }[] = [],
  imageBase64?: string | null
): Promise<AskMistralResult> => {
  if (!cachedApiKey) {
    const initialized = await initializeMistral();
    if (!initialized || !cachedApiKey) {
      throw new Error("L'assistant IA n'est pas initialisé ou la clé API est absente.");
    }
  }

  const currentDateStr = new Date().toLocaleDateString('fr-FR', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  const currentTimeStr = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

  const systemPrompt = {
    role: 'system' as const,
    content: `Tu es un assistant virtuel expert intégré dans "Echo Gestion", une application de gestion d'entreprise.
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
- Question sur les effectifs/employés/salaires → appelle TOUJOURS 'getEmployees'.
- Question sur les présences/pointages → appelle TOUJOURS 'getAttendance'.
- Question sur la production/fabrication → appelle TOUJOURS 'getProduction'.
- Question sur les matières premières → appelle TOUJOURS 'getRawMaterials'.
- Question sur les clients → appelle TOUJOURS 'getClients'.
- Question sur les fournisseurs → appelle TOUJOURS 'getSuppliers'.
- Question sur les journaux/activités/actions récents → appelle TOUJOURS 'getActivityLogs'.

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
  1. Appelle systématiquement les outils de données nécessaires ('getSales', 'getExpenses', 'getInventory', 'getActivityLogs', etc.).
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
- L'heure actuelle est : ${currentTimeStr}.`
  };

  // Structurer le contenu pour la vision si une image est présente
  const userContent = imageBase64 
    ? [
        { type: 'text', text: userMessage || "Analyse cette image." },
        { type: 'image_url', image_url: { url: imageBase64 } }
      ]
    : userMessage;

  const messages = [
    systemPrompt,
    ...history,
    { role: 'user' as const, content: userContent }
  ];

  // Modèle par défaut : open-mistral-nemo (128k contexte, quota généreux 188 req/min, supporte nativement les outils et le français) ou pixtral-12b-2409 si image
  const modelToUse = imageBase64 ? 'pixtral-12b-2409' : 'open-mistral-nemo';

  // Détection proactive d'une demande de génération de document / PDF / attestation / rapport
  const isDocRequest = 
    /\b(pdf|document|attestation|demande|lettre|rapport|contrat|fiche)\b/i.test(userMessage) &&
    /\b(pdf|g[eé]n[eè]re|fais|fait|cr[eé][eé]|t[eé]l[eé]charge|r[eé]dige|imprime|exporte)\b/i.test(userMessage);

  const initialToolChoice = isDocRequest ? 'any' : 'auto';

  try {
    const data = await callMistralChatCompletion({
      model: modelToUse,
      messages: messages,
      tools: tools,
      tool_choice: initialToolChoice
    }, cachedApiKey);

    const message = data?.choices?.[0]?.message;
    let lastActionTriggered: { name: string; args: any } | undefined = undefined;

    // Si Mistral a besoin d'exécuter un ou plusieurs outils
    if (message?.tool_calls && message.tool_calls.length > 0) {
      const toolMessages = [];
      const isDocGenerationCall = message.tool_calls.some((tc: any) => 
        tc.function.name === 'generateCustomReportPDF' || tc.function.name === 'triggerExport'
      );

      for (const toolCall of message.tool_calls) {
        const name = toolCall.function.name;
        const args = JSON.parse(toolCall.function.arguments || '{}');
        const toolResult = await executeTool(name, args);

        if (name === "triggerExport" || name === "navigateToTab" || name === "generateCustomReportPDF" || name === "mergeBackupData") {
          lastActionTriggered = { name, args };
        }

        toolMessages.push({
          role: 'tool' as const,
          name: name,
          content: JSON.stringify(toolResult),
          tool_call_id: toolCall.id
        });
      }

      const assistantMessage = {
        role: 'assistant' as const,
        content: message.content || null,
        tool_calls: message.tool_calls
      };

      // --- Boucle multi-tours : jusqu'à 4 appels d'outils enchaînés ---
      let loopMessages = [
        systemPrompt,
        ...history,
        { role: 'user' as const, content: userContent },
        assistantMessage,
        ...toolMessages
      ];

      let finalContent = "";

      // Si un document PDF vient d'être généré, pas besoin d'appels d'outils supplémentaires : on demande le texte final
      const followUpTools = isDocGenerationCall ? undefined : tools;
      const followUpToolChoice = isDocGenerationCall ? undefined : 'auto';

      for (let iteration = 0; iteration < 4; iteration++) {
        const followUpData = await callMistralChatCompletion({
          model: modelToUse,
          messages: loopMessages,
          tools: followUpTools,
          tool_choice: followUpToolChoice
        }, cachedApiKey);

        const followUpMessage = followUpData?.choices?.[0]?.message;

        // Si le modèle veut encore appeler des outils, on les exécute et on continue
        if (followUpMessage?.tool_calls && followUpMessage.tool_calls.length > 0 && !isDocGenerationCall) {
          const nextToolMessages = [];
          for (const toolCall of followUpMessage.tool_calls) {
            const name = toolCall.function.name;
            const args = JSON.parse(toolCall.function.arguments || '{}');
            const toolResult = await executeTool(name, args);

            if (name === "triggerExport" || name === "navigateToTab" || name === "generateCustomReportPDF" || name === "mergeBackupData") {
              lastActionTriggered = { name, args };
            }

            nextToolMessages.push({
              role: 'tool' as const,
              name: name,
              content: JSON.stringify(toolResult),
              tool_call_id: toolCall.id
            });
          }

          loopMessages = [
            ...loopMessages,
            { role: 'assistant' as const, content: followUpMessage.content || null, tool_calls: followUpMessage.tool_calls },
            ...nextToolMessages
          ];
          continue;
        }

        // Mistral a répondu sans appel d'outil : c'est la réponse finale
        finalContent = followUpMessage?.content || finalContent;
        break;
      }

      // Si le document PDF a été généré, garantir un message clair si le modèle a renvoyé un texte vide
      if (lastActionTriggered?.name === 'generateCustomReportPDF') {
        const docTitle = lastActionTriggered.args?.title || "Document officiel";
        if (!finalContent || finalContent.trim() === '') {
          finalContent = `Votre document PDF **${docTitle}** a été généré avec succès avec l'en-tête officiel de l'entreprise.\n\nVous pouvez le télécharger ou l'imprimer directement ci-dessous.`;
        }
      }

      return { content: finalContent || "L'action a été réalisée avec succès.", actionTriggered: lastActionTriggered };
    }

    let finalContent = message?.content || "";
    if (!finalContent.trim()) {
      finalContent = "Désolé, je n'ai pas pu formuler de réponse.";
    }
    return { content: finalContent };
  } catch (error: any) {
    console.error('[IA Copilot] Erreur d\'appel API :', error);
    throw new Error(error?.message || "Erreur de connexion avec l'IA.");
  }
};

/**
 * Génère de l'audio à partir d'un texte via l'API Mistral Voxtral (voix Marie)
 * et retourne un Object URL pointant vers le Blob audio.
 */
export const getMistralTTSAudio = async (text: string): Promise<string> => {
  if (!cachedApiKey) {
    const initialized = await initializeMistral();
    if (!initialized || !cachedApiKey) {
      throw new Error("L'assistant IA n'est pas initialisé ou la clé API est absente.");
    }
  }

  const response = await fetch('https://api.mistral.ai/v1/audio/speech', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${cachedApiKey}`
    },
    body: JSON.stringify({
      model: 'voxtral-mini-tts-latest',
      input: text,
      voice_id: 'fr_marie_neutral',
      response_format: 'mp3'
    })
  });

  const contentType = response.headers.get('content-type') || '';
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData?.message || `Erreur TTS Mistral (Status ${response.status})`);
  }

  if (contentType.includes('application/json')) {
    const jsonData = await response.json();
    if (jsonData && jsonData.audio_data) {
      return `data:audio/mp3;base64,${jsonData.audio_data}`;
    } else {
      throw new Error(jsonData?.message || "Aucune donnée audio retournée dans le JSON de Mistral TTS.");
    }
  }

  const blob = await response.blob();
  return URL.createObjectURL(blob);
};
