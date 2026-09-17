import { initializeApp, deleteApp } from 'firebase/app';
import { 
  getAuth, 
  createUserWithEmailAndPassword, 
  updateProfile, 
  signOut,
  sendPasswordResetEmail 
} from 'firebase/auth';
import { firebaseConfig, auth } from '../config/firebase';

/**
 * Traduit les codes d'erreur Firebase Auth en messages explicites en français.
 */
export function formatFirebaseAuthError(error: any): string {
  const code = error?.code || '';
  switch (code) {
    case 'auth/email-already-in-use':
      return 'Cette adresse e-mail est déjà associée à un compte Firebase.';
    case 'auth/invalid-email':
      return 'Format d\'adresse e-mail invalide.';
    case 'auth/weak-password':
      return 'Le mot de passe doit contenir au moins 6 caractères.';
    case 'auth/operation-not-allowed':
      return 'La connexion par e-mail/mot de passe n\'est pas activée sur Firebase Console.';
    case 'auth/network-request-failed':
      return 'Impossible de contacter Firebase. Vérifiez votre connexion Internet.';
    case 'auth/user-not-found':
      return 'Aucun compte Firebase trouvé avec cette adresse e-mail.';
    case 'auth/too-many-requests':
      return 'Trop de tentatives infructueuses. Veuillez réessayer plus tard.';
    default:
      return error?.message || 'Une erreur est survenue lors de l\'opération Firebase Auth.';
  }
}

/**
 * Crée un utilisateur dans Firebase Authentication sans déconnecter l'utilisateur actuellement connecté.
 * Utilise une instance FirebaseApp secondaire éphémère.
 */
export async function createUserInFirebaseAuth(
  email: string, 
  password: string, 
  displayName?: string
): Promise<{ uid: string }> {
  if (!navigator.onLine) {
    throw new Error('Une connexion Internet est requise pour créer un compte Firebase Authentication.');
  }

  const trimmedEmail = email.trim().toLowerCase();
  const secondaryAppName = `SecondaryAuthApp_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  let secondaryApp = null;

  try {
    // Initialise une instance Firebase isolée pour éviter de perturber la session active de l'administrateur
    secondaryApp = initializeApp(firebaseConfig, secondaryAppName);
    const secondaryAuth = getAuth(secondaryApp);

    const userCredential = await createUserWithEmailAndPassword(secondaryAuth, trimmedEmail, password);
    const newFirebaseUser = userCredential.user;

    if (displayName && displayName.trim()) {
      await updateProfile(newFirebaseUser, { displayName: displayName.trim() });
    }

    const createdUid = newFirebaseUser.uid;

    // Déconnecter immédiatement l'instance secondaire
    await signOut(secondaryAuth);

    return { uid: createdUid };
  } catch (error: any) {
    console.error('[userManagementService] Error creating Firebase user:', error);
    throw new Error(formatFirebaseAuthError(error));
  } finally {
    if (secondaryApp) {
      try {
        await deleteApp(secondaryApp);
      } catch (cleanupErr) {
        console.warn('[userManagementService] Error deleting secondary app:', cleanupErr);
      }
    }
  }
}

import { UserAccount } from '../types/database';
import { getCollectionDocs, setDocument, deleteDocument } from './firestoreService';
import { logAction } from './logService';

/**
 * Envoie un e-mail de réinitialisation de mot de passe Firebase Auth à l'adresse fournie.
 */
export async function sendResetPassword(email: string): Promise<void> {
  if (!navigator.onLine) {
    throw new Error('Une connexion Internet est requise pour envoyer l\'e-mail de réinitialisation.');
  }

  try {
    await sendPasswordResetEmail(auth, email.trim().toLowerCase());
  } catch (error: any) {
    console.error('[userManagementService] Error sending password reset email:', error);
    throw new Error(formatFirebaseAuthError(error));
  }
}

/**
 * Fusionne deux profils ayant la même adresse e-mail en conservant les privilèges les plus élevés.
 */
export function mergeUserProfiles(primary: UserAccount, secondary: UserAccount): UserAccount {
  // Priorité du rôle : admin > user > lecteur
  const rolesPriority: Record<UserAccount['role'], number> = {
    admin: 3,
    user: 2,
    lecteur: 1
  };

  const highestRole: UserAccount['role'] = 
    (rolesPriority[primary.role] || 1) >= (rolesPriority[secondary.role] || 1)
      ? primary.role
      : secondary.role;

  // Préférer le nom d'affichage le plus soigné (ex: "Clauseph Wandji" plutôt que "clausephwandji")
  const displayName = (primary.displayName && primary.displayName.includes(' '))
    ? primary.displayName
    : (secondary.displayName || primary.displayName || primary.email.split('@')[0]);

  // Statut : actif si l'un des deux est actif
  const status: UserAccount['status'] = 
    primary.status === 'active' || secondary.status === 'active' ? 'active' : 'inactive';

  // Date de création la plus ancienne
  const createdAt = Math.min(primary.createdAt || Date.now(), secondary.createdAt || Date.now());

  // Fusionner les permissions granulaires d'onglets
  const mergedTabs = {
    ...(secondary.permissions?.tabs || {}),
    ...(primary.permissions?.tabs || {})
  };

  const chatbotEnabled = 
    primary.permissions?.chatbotEnabled !== false && secondary.permissions?.chatbotEnabled !== false;

  return {
    ...secondary,
    ...primary,
    displayName,
    role: highestRole,
    status,
    createdAt,
    updatedAt: Date.now(),
    hashedToken: primary.hashedToken || secondary.hashedToken,
    pinHash: primary.pinHash || secondary.pinHash,
    pinEnabled: primary.pinEnabled ?? secondary.pinEnabled,
    permissions: highestRole === 'admin' ? undefined : {
      chatbotEnabled,
      tabs: mergedTabs
    }
  };
}

/**
 * Recherche tous les doublons pour une adresse e-mail et les fusionne en un compte unique.
 * Supprime les anciens documents doublons dans Firestore.
 */
export async function unifyAccountsForEmail(emailRaw: string, activeUid?: string): Promise<UserAccount | null> {
  const email = emailRaw.trim().toLowerCase();
  const allAccounts = await getCollectionDocs<UserAccount>('userAccounts');
  const matchingAccounts = allAccounts.filter(u => (u.email || '').trim().toLowerCase() === email);

  if (matchingAccounts.length === 0) return null;

  // S'il n'y a qu'un seul compte et qu'il correspond déjà à l'activeUid, rien à fusionner
  if (matchingAccounts.length === 1 && (!activeUid || matchingAccounts[0].uid === activeUid)) {
    return matchingAccounts[0];
  }

  // Choisir le compte cible principal (celui qui a activeUid, ou le compte sans préfixe "uid_", ou le premier)
  let targetAccount = matchingAccounts.find(u => activeUid && u.uid === activeUid);
  if (!targetAccount) {
    targetAccount = matchingAccounts.find(u => !u.uid.startsWith('uid_')) || matchingAccounts[0];
  }

  // Fusionner les attributs de tous les autres comptes correspondants
  let unifiedAccount = { ...targetAccount };
  const duplicateAccounts = matchingAccounts.filter(u => u.uid !== targetAccount!.uid);

  for (const dup of duplicateAccounts) {
    unifiedAccount = mergeUserProfiles(unifiedAccount, dup);
  }

  // Si on a un activeUid spécifique (par ex. suite à un login Microsoft/Firebase), s'assurer que l'UID est activeUid
  if (activeUid && unifiedAccount.uid !== activeUid) {
    // Si targetAccount n'avait pas activeUid, l'ancien targetAccount doit aussi être supprimé
    duplicateAccounts.push(targetAccount);
    unifiedAccount.uid = activeUid;
  }

  // Sauvegarder le compte unifié dans Firestore
  await setDocument('userAccounts', unifiedAccount.uid, unifiedAccount);

  // Supprimer tous les anciens doublons
  for (const dup of duplicateAccounts) {
    if (dup.uid !== unifiedAccount.uid) {
      try {
        await deleteDocument('userAccounts', dup.uid);
      } catch (delErr) {
        console.warn(`[unifyAccountsForEmail] Erreur lors de la suppression du doublon ${dup.uid}:`, delErr);
      }
    }
  }

  await logAction(
    'update',
    'comptes',
    `Unification automatique réussie pour ${email} (${duplicateAccounts.length} doublon(s) fusionné(s))`,
    unifiedAccount.uid
  );

  return unifiedAccount;
}

/**
 * Détecte tous les doublons présents dans une liste de comptes.
 */
export function detectAllDuplicates(accounts: UserAccount[]): Map<string, UserAccount[]> {
  const map = new Map<string, UserAccount[]>();
  for (const acc of accounts) {
    const email = (acc.email || '').trim().toLowerCase();
    if (!email) continue;
    const list = map.get(email) || [];
    list.push(acc);
    map.set(email, list);
  }

  const duplicates = new Map<string, UserAccount[]>();
  for (const [email, list] of map.entries()) {
    if (list.length > 1) {
      duplicates.set(email, list);
    }
  }
  return duplicates;
}

