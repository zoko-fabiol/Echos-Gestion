import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { 
  signInWithEmailAndPassword, 
  signOut, 
  signInWithPopup, 
  signInWithCredential,
  onAuthStateChanged,
  OAuthProvider,
  type User as FirebaseUser 
} from 'firebase/auth';
import { doc, getDoc, setDoc, collection, addDoc, getDocs } from 'firebase/firestore';
import { auth, firestore, getMicrosoftProvider, ALLOWED_EMAIL_DOMAINS, MICROSOFT_TENANT_ID } from '../config/firebase';
import { UserAccount } from '../types/database';
import { getDocument, setDocument, getCollectionDocs } from '../services/firestoreService';
import { logAction } from '../services/logService';
import { triggerActivity } from '../services/activityIndicatorService';
import { 
  getRateLimitStatus, 
  recordFailedAttempt, 
  clearFailedAttempts, 
  timingSafeEqual 
} from '../services/securityService';

// --- SHA-256 SECURE HELPER AVEC SEL APPLICATIF ---
const APP_PEPPER = 'echo_gestion_sec_salt_v2_2026';

export async function hashString(str: string, userSalt = ''): Promise<string> {
  const salted = `${APP_PEPPER}:${userSalt}:${str}`;
  const encoder = new TextEncoder();
  const data = encoder.encode(salted);
  if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
    try {
      const hashBuffer = await crypto.subtle.digest('SHA-256', data);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    } catch (err) {
      console.warn('[Crypto] crypto.subtle.digest indisponible dans ce contexte, fallback actif', err);
    }
  }

  // Fallback FNV-1a 64-bit multi-round si WebCrypto non disponible
  let h1 = 0x811c9dc5;
  let h2 = 0xcbf29ce4;
  for (let i = 0; i < salted.length; i++) {
    const code = salted.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193);
    h2 = Math.imul(h2 ^ code, 0x5bd1e995);
  }
  return `sec_${(h1 >>> 0).toString(16)}${(h2 >>> 0).toString(16)}`;
}

/**
 * Hachage d'origine conservé pour compatibilité ascendante transparente des PINs existants
 */
export async function legacyHashString(str: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(str);
  if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
    try {
      const hashBuffer = await crypto.subtle.digest('SHA-256', data);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    } catch (err) {
      console.warn('[Crypto] legacy crypto.subtle fallback actif', err);
    }
  }
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash) + str.charCodeAt(i);
    hash |= 0;
  }
  return `fallback_${Math.abs(hash).toString(16)}`;
}

// ... (keep rest)


// --- PERMISSIONS TYPES ---

export interface Permission {
  view: boolean;
  add: boolean;
  edit: boolean;
  delete: boolean;
}

export type TabId = 
  | 'dashboard'
  | 'employes'
  | 'pointage'
  | 'salaires'
  | 'catalogue'
  | 'caisse'
  | 'stock'
  | 'transactions'
  | 'production'
  | 'comptes'
  | 'settings';

export interface SecuritySettings {
  pinEnabled: boolean;
  pinHash: string;
  inactivityDelay: number; // in minutes
}

export interface SavedUserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string | null;
  role: 'admin' | 'user' | 'lecteur';
  pinHash?: string;
  pinEnabled?: boolean;
  lastLoginAt: number;
}

interface AuthContextType {
  currentUser: UserAccount | null;
  isLoggedIn: boolean;
  authLoading: boolean;
  emailVerificationRequired: boolean;
  isAppLocked: boolean;
  isOnline: boolean;
  securitySettings: SecuritySettings;
  loginLoading: boolean;
  savedProfiles: SavedUserProfile[];
  showAccountSelector: boolean;
  setShowAccountSelector: (show: boolean) => void;
  switchAccount: (uid: string, pin?: string) => Promise<{ success: boolean; error?: string }>;
  removeSavedProfile: (uid: string) => void;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  loginWithMicrosoft: () => Promise<void>;
  verifyEmailPin: (pin: string) => Promise<boolean>;
  resendEmailPin: () => Promise<void>;
  unlockApp: (pin: string) => Promise<boolean>;
  saveSecuritySettings: (settings: Partial<SecuritySettings>) => void;
  saveSecurityPin: (pin: string) => Promise<void>;
  logout: () => Promise<void>;
  hasAccess: (tabId: TabId, action?: 'view' | 'add' | 'edit' | 'delete') => boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(null);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [emailVerificationRequired, setEmailVerificationRequired] = useState(false);
  const [isAppLocked, setIsAppLocked] = useState(false);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [loginLoading, setLoginLoading] = useState(false);

  // Multi-User Saved Profiles State
  const [savedProfiles, setSavedProfiles] = useState<SavedUserProfile[]>(() => {
    try {
      const raw = localStorage.getItem('echo_saved_user_profiles');
      const list = raw ? JSON.parse(raw) : [];
      if (Array.isArray(list) && list.length > 0) {
        return list;
      }
      // If echo_saved_user_profiles is empty, check if an existing session is present
      const sessionRaw = localStorage.getItem('stock_expert_user_session');
      if (sessionRaw) {
        const sessionUser = JSON.parse(sessionRaw);
        if (sessionUser && sessionUser.uid && sessionUser.email) {
          const secRaw = localStorage.getItem('echo_security_settings');
          let sec: any = {};
          try { if (secRaw) sec = JSON.parse(secRaw); } catch {}
          const profile: SavedUserProfile = {
            uid: sessionUser.uid,
            email: sessionUser.email,
            displayName: sessionUser.displayName || sessionUser.email.split('@')[0],
            photoURL: sessionUser.photoURL,
            role: sessionUser.role || 'user',
            pinHash: sessionUser.pinHash || sec.pinHash,
            pinEnabled: sessionUser.pinEnabled !== undefined ? sessionUser.pinEnabled : !!sec.pinEnabled,
            lastLoginAt: Date.now()
          };
          localStorage.setItem('echo_saved_user_profiles', JSON.stringify([profile]));
          return [profile];
        }
      }
      return [];
    } catch {
      return [];
    }
  });

  const [showAccountSelector, setShowAccountSelector] = useState<boolean>(false);

  const [securitySettings, setSecuritySettings] = useState<SecuritySettings>({
    pinEnabled: false,
    pinHash: '',
    inactivityDelay: 5
  });

  const inactivityTimerRef = useRef<NodeJS.Timeout | null>(null);
  const lastActivityRef = useRef<number>(Date.now());

  // Watch network status
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Load Security Settings
  useEffect(() => {
    const saved = localStorage.getItem('echo_security_settings');
    if (saved) {
      try {
        setSecuritySettings(prev => ({ ...prev, ...JSON.parse(saved) }));
      } catch (e) {
        console.warn('Could not parse security settings', e);
      }
    }
  }, []);

  // Update or register user profile in saved profiles list (Max 5)
  const updateSavedProfiles = (user: UserAccount) => {
    if (!user || !user.uid) return;
    setSavedProfiles(prev => {
      const filtered = prev.filter(p => p.uid !== user.uid);
      const activePinHash = user.pinHash || (user.uid === currentUser?.uid ? securitySettings.pinHash : undefined);
      const isPinEnabled = user.pinEnabled !== undefined ? user.pinEnabled : (user.uid === currentUser?.uid ? securitySettings.pinEnabled : false);
      const updatedItem: SavedUserProfile = {
        uid: user.uid,
        email: user.email,
        displayName: user.displayName || user.email.split('@')[0],
        photoURL: user.photoURL,
        role: user.role,
        pinHash: activePinHash,
        pinEnabled: isPinEnabled,
        lastLoginAt: Date.now()
      };
      // Keep up to 5 profiles, sorted by most recent login
      const newList = [updatedItem, ...filtered].slice(0, 5);
      localStorage.setItem('echo_saved_user_profiles', JSON.stringify(newList));
      return newList;
    });
  };

  // Keep savedProfiles in sync with currentUser
  useEffect(() => {
    if (currentUser && currentUser.uid) {
      updateSavedProfiles(currentUser);
    }
  }, [currentUser?.uid, currentUser?.email, currentUser?.displayName, currentUser?.role, currentUser?.pinHash, currentUser?.pinEnabled]);

  const removeSavedProfile = (targetUid: string) => {
    setSavedProfiles(prev => {
      const updated = prev.filter(p => p.uid !== targetUid);
      localStorage.setItem('echo_saved_user_profiles', JSON.stringify(updated));
      return updated;
    });
    if (currentUser?.uid === targetUid) {
      logout();
    }
  };

  const switchAccount = async (targetUid: string, pin?: string): Promise<{ success: boolean; error?: string }> => {
    const profile = savedProfiles.find(p => p.uid === targetUid);
    if (!profile) return { success: false, error: 'Profil introuvable sur cet appareil.' };

    // Retrieve latest account details from Firestore or local cache
    let fullUser = await getDocument<UserAccount>('userAccounts', targetUid);

    if (!fullUser) {
      fullUser = {
        uid: profile.uid,
        email: profile.email,
        displayName: profile.displayName,
        photoURL: profile.photoURL,
        role: profile.role,
        status: 'active',
        pinHash: profile.pinHash,
        pinEnabled: profile.pinEnabled,
        createdAt: Date.now()
      };
    }

    // Check PIN requirement: check most up-to-date pinHash between fullUser and profile
    const activePinHash = fullUser.pinHash || profile.pinHash;
    const isPinActive = fullUser.pinEnabled !== undefined ? fullUser.pinEnabled : profile.pinEnabled;

    if (isPinActive && activePinHash) {
      if (!pin) return { success: false, error: 'Un code PIN est requis pour ce compte.' };

      // Protection Anti-Brute-Force
      const rateLimit = getRateLimitStatus(targetUid);
      if (rateLimit.isLocked) {
        return { 
          success: false, 
          error: `Trop de tentatives erronées. Veuillez patienter encore ${rateLimit.remainingSeconds}s.` 
        };
      }

      const computedHash = await hashString(pin);
      const legacyHash = await legacyHashString(pin);
      const isMatch = timingSafeEqual(computedHash, activePinHash) || timingSafeEqual(legacyHash, activePinHash);

      if (!isMatch) {
        const failStatus = recordFailedAttempt(targetUid);
        if (failStatus.isLocked) {
          return {
            success: false,
            error: `Trop de tentatives erronées. Compte temporairement verrouillé pendant ${failStatus.remainingSeconds}s.`
          };
        }
        return { success: false, error: 'Code PIN incorrect.' };
      }

      // Succès : réinitialisation des échecs
      clearFailedAttempts(targetUid);

      // Mise à niveau transparente du hash si legacy
      if (timingSafeEqual(legacyHash, activePinHash) && !timingSafeEqual(computedHash, activePinHash)) {
        fullUser.pinHash = computedHash;
        await setDocument('userAccounts', fullUser.uid, { pinHash: computedHash });
      }
    }

    setCurrentUser(fullUser);
    setIsLoggedIn(true);
    setIsAppLocked(false);
    setShowAccountSelector(false);
    triggerActivity('login', `Connecté : ${fullUser.displayName || fullUser.email.split('@')[0]}`);

    if (activePinHash) {
      setSecuritySettings(prev => ({ ...prev, pinHash: activePinHash, pinEnabled: !!isPinActive }));
      localStorage.setItem('echo_security_settings', JSON.stringify({
        pinHash: activePinHash,
        pinEnabled: !!isPinActive,
        inactivityDelay: securitySettings.inactivityDelay || 5
      }));
    } else {
      setSecuritySettings(prev => ({ ...prev, pinHash: '', pinEnabled: false }));
      localStorage.setItem('echo_security_settings', JSON.stringify({
        pinHash: '',
        pinEnabled: false,
        inactivityDelay: securitySettings.inactivityDelay || 5
      }));
    }

    updateSavedProfiles(fullUser);
    localStorage.setItem('stock_expert_user_session', JSON.stringify(fullUser));

    touchActivity();
    resetInactivityTimer();
    return { success: true };
  };

  // Sync state to local storage when changed
  const saveSecuritySettings = (newSettings: Partial<SecuritySettings>) => {
    setSecuritySettings(prev => {
      const merged = { ...prev, ...newSettings };
      localStorage.setItem('echo_security_settings', JSON.stringify(merged));
      return merged;
    });
  };

  const saveSecurityPin = async (pin: string) => {
    let user = currentUser;
    if (!user) {
      const sessionRaw = localStorage.getItem('stock_expert_user_session');
      if (sessionRaw) {
        try {
          user = JSON.parse(sessionRaw);
        } catch {}
      }
    }

    if (!user || !user.uid) {
      throw new Error('Impossible de configurer le PIN sans utilisateur connecté.');
    }

    const pinHash = await hashString(pin);
    const updatedUser: UserAccount = {
      ...user,
      pinHash,
      pinEnabled: true,
      updatedAt: Date.now()
    };

    // 1. Sauvegarde locale prioritaire et immédiate (le verrou d'appareil est garanti sans dépendance réseau)
    setCurrentUser(updatedUser);
    setSecuritySettings(prev => ({ ...prev, pinHash, pinEnabled: true }));
    updateSavedProfiles(updatedUser);
    saveSecuritySettings({ pinHash, pinEnabled: true });
    localStorage.setItem('stock_expert_user_session', JSON.stringify(updatedUser));

    // 2. Synchronisation distante Firestore résiliente
    try {
      await setDocument('userAccounts', updatedUser.uid, updatedUser);
    } catch (fsErr) {
      console.warn('[Auth] Synchronisation Firestore différée pour le code PIN :', fsErr);
    }
  };

  // Inactivity Locker
  const touchActivity = () => {
    lastActivityRef.current = Date.now();
    localStorage.setItem('echo_last_activity_time', String(lastActivityRef.current));
  };

  const resetInactivityTimer = () => {
    if (inactivityTimerRef.current) clearTimeout(inactivityTimerRef.current);
    if (!isLoggedIn || isAppLocked || !securitySettings.pinEnabled || !securitySettings.pinHash || securitySettings.inactivityDelay <= 0) return;

    const delayMs = securitySettings.inactivityDelay * 60 * 1000;
    inactivityTimerRef.current = setTimeout(() => {
      const elapsed = Date.now() - lastActivityRef.current;
      if (elapsed >= delayMs) {
        setIsAppLocked(true);
      } else {
        resetInactivityTimer();
      }
    }, Math.max(1000, delayMs - (Date.now() - lastActivityRef.current)));
  };

  // Listen for user activity
  useEffect(() => {
    const events = ['mousemove', 'mousedown', 'keypress', 'touchstart', 'scroll', 'click'];
    const onActivity = () => {
      if (!isAppLocked) {
        touchActivity();
        resetInactivityTimer();
      }
    };
    events.forEach(e => document.addEventListener(e, onActivity, { passive: true }));
    return () => {
      events.forEach(e => document.removeEventListener(e, onActivity));
      if (inactivityTimerRef.current) clearTimeout(inactivityTimerRef.current);
    };
  }, [isLoggedIn, isAppLocked, securitySettings]);

  // Sync user status on auth change
  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, async (firebaseUser: any) => {
      try {
        // Multi-Account startup policy:
        // Check how many profiles are saved locally on this machine.
        let localProfiles: SavedUserProfile[] = [];
        try {
          const raw = localStorage.getItem('echo_saved_user_profiles');
          if (raw) localProfiles = JSON.parse(raw);
        } catch {}

        // If there are multiple accounts saved on this device (more than 1),
        // we DO NOT auto-restore the last user with their PIN.
        // Instead, we prompt for account selection so the user can choose who is logging in!
        if (localProfiles.length > 1) {
          setIsLoggedIn(false);
          setCurrentUser(null);
          setIsAppLocked(false);
          setAuthLoading(false);
          return;
        }

        if (firebaseUser) {
          const docRef = doc(firestore, 'userAccounts', firebaseUser.uid);
          let docSnap = await getDoc(docRef);
          
          // Auto-provision user account profile in Firestore if doc doesn't exist yet for new colleague
          if (!docSnap.exists()) {
            const defaultUser: UserAccount = {
              uid: firebaseUser.uid,
              email: firebaseUser.email || '',
              displayName: firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Collègue',
              role: 'user',
              status: 'active',
              createdAt: Date.now()
            };
            await setDoc(docRef, defaultUser);
            await setDocument('userAccounts', defaultUser.uid, defaultUser);
            docSnap = await getDoc(docRef);
          }

          if (docSnap.exists()) {
            const userProfile = docSnap.data() as UserAccount;
            // check active
            if (userProfile.status === 'active') {
              const cached = await getDocument<UserAccount>('userAccounts', firebaseUser.uid);
              if (cached) {
                userProfile.hashedToken = cached.hashedToken;
                userProfile.lastEmailVerificationCheck = cached.lastEmailVerificationCheck;
              }
              setCurrentUser(userProfile);
              setIsLoggedIn(true);
              updateSavedProfiles(userProfile);

              // Read settings from storage or user profile
              const savedSettings = localStorage.getItem('echo_security_settings');
              let activePinHash = userProfile.pinHash || '';
              let isPinActive = userProfile.pinEnabled !== undefined ? userProfile.pinEnabled : !!activePinHash;
              if (savedSettings) {
                try {
                  const parsed = JSON.parse(savedSettings);
                  if (parsed.pinHash) activePinHash = parsed.pinHash;
                  if (parsed.pinEnabled !== undefined) isPinActive = parsed.pinEnabled;
                } catch (e) {}
              }
              setSecuritySettings(prev => ({ ...prev, pinHash: activePinHash, pinEnabled: isPinActive }));
              if (activePinHash && isPinActive) {
                setIsAppLocked(true); // Ask for PIN on reconnect/load
              }
            } else {
              await signOut(auth);
              setCurrentUser(null);
              setIsLoggedIn(false);
            }
          }
        } else {
          // If not logged online, check local session cache
          const savedSession = localStorage.getItem('stock_expert_user_session');
          if (savedSession) {
            try {
              const userProfile = JSON.parse(savedSession) as UserAccount;
              setCurrentUser(userProfile);
              setIsLoggedIn(true);
              updateSavedProfiles(userProfile);

              // Read settings to lock session on local cache reload
              const savedSettings = localStorage.getItem('echo_security_settings');
              if (savedSettings) {
                try {
                  const parsed = JSON.parse(savedSettings);
                  if (parsed.pinHash) {
                    setIsAppLocked(true);
                  }
                } catch (e) {}
              }
            } catch (e) {
              localStorage.removeItem('stock_expert_user_session');
            }
          }
        }
      } catch (err) {
        console.error('[Auth] Error checking state:', err);
      } finally {
        setAuthLoading(false);
      }
    });

    return () => {
      unsubAuth();
    };
  }, []);

  // --- TRIGGER 6-DIGIT EMAIL PIN ---

  const triggerPinVerification = async (email: string, uid: string) => {
    const code = Math.floor(100000 + Math.random() * 900000).toString();
    // Stockage local sécurisé : hashé avec sel et expiration (jamais en clair)
    const codeHash = await hashString(code, email.toLowerCase());
    localStorage.setItem('echo_email_pin_hash', JSON.stringify({
      hash: codeHash,
      expiresAt: Date.now() + 15 * 60 * 1000
    }));
    localStorage.removeItem('echo_email_pin_code');
    
    // Save in Firestore for verification
    await setDoc(doc(firestore, 'verificationCodes', email.toLowerCase()), {
      code,
      email: email.toLowerCase(),
      uid,
      timestamp: Date.now()
    });

    // Add to email queue
    await addDoc(collection(firestore, 'mail'), {
      to: email.toLowerCase(),
      message: {
        subject: "Votre code de vérification Echo Gestion",
        html: `
          <div style="font-family: Arial, sans-serif; padding: 20px; color: #333; max-width: 600px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 12px; background: #ffffff;">
            <div style="text-align: center; margin-bottom: 20px;">
              <div style="background: #14522D; color: #ffffff; padding: 12px; border-radius: 8px; font-weight: bold; font-size: 20px; display: inline-block;">Echo Gestion</div>
            </div>
            <h2 style="color: #14522D; text-align: center;">Vérification de sécurité</h2>
            <p>Bonjour,</p>
            <p>Pour finaliser votre connexion à votre espace Echo Gestion, veuillez saisir le code de vérification de sécurité ci-dessous :</p>
            <div style="text-align: center; margin: 30px 0;">
              <div style="font-size: 32px; font-weight: bold; font-family: monospace; color: #14522D; background: #f3f4f6; padding: 15px 30px; border-radius: 12px; display: inline-block; letter-spacing: 6px; border: 1px dashed #c2c9bd;">
                ${code}
              </div>
            </div>
            <p style="color: #ef4444; font-size: 13px; font-weight: 500;">Ce code est strictement confidentiel et expirera dans 15 minutes.</p>
            <hr style="border: 0; border-top: 1px solid #e5e7eb; margin: 20px 0;">
            <p style="font-size: 11px; color: #9ca3af; text-align: center;">Ceci est un e-mail automatique de sécurité. Merci de ne pas y répondre.</p>
          </div>
        `
      }
    });
  };

  // --- ACTIONS ---

  const loginWithEmail = async (emailRaw: string, passwordRaw: string) => {
    setLoginLoading(true);
    const email = emailRaw.toLowerCase().trim();
    const password = passwordRaw;

    try {
      // Force offline mode if offline
      const forceOffline = !isOnline;
      let useOfflineFallback = forceOffline;

      if (!forceOffline) {
        try {
          // --- ONLINE AUTH ---
          const userCred = await signInWithEmailAndPassword(auth, email, password);
          const user = userCred.user;

          // Fetch profile
          const docSnap = await getDoc(doc(firestore, 'userAccounts', user.uid));
          let userProfile: UserAccount;

          if (docSnap.exists()) {
            userProfile = docSnap.data() as UserAccount;
          } else {
            // Auto-create initial profile if not found
            const usersSnap = await getDocs(collection(firestore, 'userAccounts'));
            const isFirstUser = usersSnap.empty;
            const domain = email.split('@')[1] || '';
            const isTrustedDomain = ALLOWED_EMAIL_DOMAINS.some(d => domain.toLowerCase() === d.toLowerCase()) || email.includes('echosdechezmoi');

            // Comptes echosdechezmoi.com non enregistrés → lecteur par défaut
            // Premier utilisateur → admin, sinon 'user' pour les domaines inconnus
            const defaultRole: UserAccount['role'] = isFirstUser ? 'admin' : (isTrustedDomain ? 'lecteur' : 'user');

            userProfile = {
              uid: user.uid,
              email: user.email || email,
              displayName: user.displayName || email.split('@')[0],
              role: defaultRole,
              status: 'active',
              createdAt: Date.now(),
              updatedAt: Date.now()
            };
            await setDoc(doc(firestore, 'userAccounts', user.uid), userProfile);
          }

          if (userProfile.status !== 'active') {
            await signOut(auth);
            throw new Error('Ce compte a été désactivé par l\'administrateur.');
          }

          // Check if domain is trusted (echosdechezmoi.com)
          const domain = email.split('@')[1] || '';
          const isTrustedDomain = ALLOWED_EMAIL_DOMAINS.some(d => domain.toLowerCase() === d.toLowerCase()) || email.includes('echosdechezmoi');

          // Check email verification requirements (excluding trusted domains or if verification disabled)
          const isVerifiedCustom = (userProfile as any).emailVerified === true;
          if (!user.emailVerified && !isVerifiedCustom && !isTrustedDomain) {
            setCurrentUser(userProfile);
            setEmailVerificationRequired(true);
            await triggerPinVerification(email, user.uid);
            await logAction('login', 'auth', `Connexion initiée pour ${email} (Vérification PIN envoyée)`, user.uid);
            setLoginLoading(false);
            return;
          }

          // Successful Online Login
          const localHashedToken = await hashString(email + password);
          userProfile.hashedToken = localHashedToken;
          userProfile.lastEmailVerificationCheck = Date.now();
          (userProfile as any).emailVerified = true;

          await setDocument('userAccounts', userProfile.uid, userProfile);
          setCurrentUser(userProfile);
          setIsLoggedIn(true);
          setShowAccountSelector(false);
          updateSavedProfiles(userProfile);
          localStorage.setItem('stock_expert_user_session', JSON.stringify(userProfile));

          if (userProfile.pinHash) {
            setSecuritySettings(prev => ({ 
              ...prev, 
              pinHash: userProfile.pinHash!, 
              pinEnabled: userProfile.pinEnabled !== undefined ? userProfile.pinEnabled : true 
            }));
            localStorage.setItem('echo_security_settings', JSON.stringify({
              pinHash: userProfile.pinHash,
              pinEnabled: userProfile.pinEnabled !== undefined ? userProfile.pinEnabled : true,
              inactivityDelay: 5
            }));
          }

          await logAction('login', 'auth', `Connexion en ligne réussie (${email}) - Rôle: ${userProfile.role}`, userProfile.uid);
        } catch (authErr: any) {
          // If network error (offline WebView state or server unreachable), fallback to offline mode
          const isNetworkError = 
            authErr.code === 'auth/network-request-failed' ||
            authErr.message?.toLowerCase().includes('network') ||
            authErr.message?.toLowerCase().includes('failed to fetch') ||
            authErr.message?.toLowerCase().includes('load failed') ||
            authErr.message?.toLowerCase().includes('typerror: fetch');

          if (isNetworkError) {
            console.warn('[Auth] Online login failed due to network request error, falling back to offline mode...', authErr);
            useOfflineFallback = true;
          } else {
            await logAction('auth_fail', 'auth', `Échec de connexion en ligne pour ${email} : ${authErr.message || authErr.code}`);
            throw authErr;
          }
        }
      }

      if (useOfflineFallback) {
        // --- OFFLINE / FALLBACK AUTH ---
        const cachedUsers = await getCollectionDocs<UserAccount>('userAccounts');
        let profile = cachedUsers.find(u => u.email.toLowerCase() === email);

        if (!profile) {
          // Dev local fallback: if first time offline and absolutely no user, create a local admin
          const isLocalDev = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1' || window.location.protocol === 'file:';
          if (isLocalDev && cachedUsers.length === 0) {
            const devToken = await hashString(email + password);
            profile = {
              uid: 'local-admin-uid-' + Date.now(),
              email,
              displayName: email.split('@')[0] || 'Admin Local',
              role: 'admin',
              status: 'active',
              hashedToken: devToken,
              createdAt: Date.now(),
              updatedAt: Date.now()
            };
            await setDocument('userAccounts', profile.uid, profile);
          } else {
            await logAction('auth_fail', 'auth', `Échec de connexion hors-ligne pour ${email} : Compte non trouvé localement`);
            throw new Error('Compte non trouvé localement. Veuillez vous connecter en ligne au moins une fois.');
          }
        }

        if (profile.status !== 'active') {
          await logAction('auth_fail', 'auth', `Échec de connexion pour ${email} : Compte inactif`);
          throw new Error('Ce compte est inactif.');
        }

        if (!profile.hashedToken) {
          await logAction('auth_fail', 'auth', `Échec de connexion hors-ligne pour ${email} : Compte non validé localement`);
          throw new Error('Ce compte n\'a pas encore été validé sur cet appareil. Connectez-vous en ligne.');
        }

        // Password hash check
        const computedToken = await hashString(email + password);
        if (profile.hashedToken !== computedToken) {
          await logAction('auth_fail', 'auth', `Échec de connexion pour ${email} : Mot de passe incorrect`);
          throw new Error('Mot de passe incorrect.');
        }

        // Successful Offline Login
        setCurrentUser(profile);
        setIsLoggedIn(true);
        setShowAccountSelector(false);
        updateSavedProfiles(profile);
        localStorage.setItem('stock_expert_user_session', JSON.stringify(profile));
        await logAction('login', 'auth', `Connexion hors-ligne réussie (${email}) - Rôle: ${profile.role}`, profile.uid);
      }

      touchActivity();
      resetInactivityTimer();
    } catch (err: any) {
      console.error('[Login] Error:', err);
      throw err;
    } finally {
      setLoginLoading(false);
    }
  };

  const loginWithMicrosoft = async () => {
    setLoginLoading(true);
    try {
      if (!isOnline) {
        throw new Error('La connexion avec Microsoft requiert une connexion internet.');
      }

      let userCred;
      const provider = getMicrosoftProvider();

      // Electron SSO OAuth Handler
      if ((window as any).electronAPI?.loginWithMicrosoft) {
        try {
          const response = await (window as any).electronAPI.loginWithMicrosoft();
          
          if (!response || response.error || !response.idToken) {
            // Fallback to Popup in case IPC auth window was closed or skipped
            userCred = await signInWithPopup(auth, provider);
          } else {
            const credential = OAuthProvider.credential({
              idToken: response.idToken,
              accessToken: response.accessToken || undefined
            });
            userCred = await signInWithCredential(auth, credential);
          }
        } catch (ipcErr) {
          console.warn('[Electron MSAL fallback to popup]', ipcErr);
          userCred = await signInWithPopup(auth, provider);
        }
      } else {
        // Classical web browser auth flow
        userCred = await signInWithPopup(auth, provider);
      }

      const user = userCred.user;
      if (!user) throw new Error('Impossible de récupérer l\'utilisateur Microsoft.');

      // Extract e-mail
      let rawEmail = user.email || (user.providerData && user.providerData[0] && user.providerData[0].email);
      if (!rawEmail && userCred.additionalUserInfo?.profile) {
        const profile = userCred.additionalUserInfo.profile as any;
        rawEmail = profile.userPrincipalName || profile.mail || profile.preferred_username;
      }
      rawEmail = rawEmail || '';
      const email = rawEmail.toLowerCase().trim();
      const domain = email.split('@')[1] || '';

      // Restrictions check
      const isAllowed = ALLOWED_EMAIL_DOMAINS.some(d => domain === d.toLowerCase().trim()) || email.includes('echosdechezmoi');
      if (!isAllowed) {
        await signOut(auth);
        throw new Error(`Accès refusé : Seuls les comptes Microsoft d'entreprise (@${ALLOWED_EMAIL_DOMAINS.join(', ')}) sont autorisés.`);
      }

      // Fetch or create user profile in Firestore
      const docRef = doc(firestore, 'userAccounts', user.uid);
      const docSnap = await getDoc(docRef);
      let userProfile: UserAccount;

      if (docSnap.exists()) {
        userProfile = docSnap.data() as UserAccount;
      } else {
        // Auto-create profile with 'lecteur' default for echosdechezmoi accounts
        // (unless the system has no admin yet → first user becomes admin)
        const usersSnap = await getDocs(collection(firestore, 'userAccounts'));
        const isFirstUser = usersSnap.empty;

        // Check if the email is already stored locally with a specific role
        const allAccounts = await getCollectionDocs<UserAccount>('userAccounts');
        const localUser = allAccounts.find(u => (u.email || '').toLowerCase() === email);

        let assignedRole: UserAccount['role'] = 'lecteur'; // default for echosdechezmoi
        if (isFirstUser) {
          assignedRole = 'admin';
        } else if (localUser && localUser.role === 'admin') {
          assignedRole = 'admin';
        }

        userProfile = {
          uid: user.uid,
          email,
          displayName: user.displayName || email.split('@')[0],
          role: assignedRole,
          status: 'active',
          createdAt: Date.now(),
          updatedAt: Date.now()
        };
        await setDoc(docRef, userProfile);
      }

      // Check if account is active
      if (userProfile.status !== 'active') {
        await signOut(auth);
        throw new Error('Ce compte a été désactivé par l\'administrateur.');
      }

      // Offline Token
      const localHashedToken = await hashString(email + '_microsoft_oauth_bypass_password');
      userProfile.hashedToken = localHashedToken;
      userProfile.lastEmailVerificationCheck = Date.now();

      await setDocument('userAccounts', userProfile.uid, userProfile);
      setCurrentUser(userProfile);
      setIsLoggedIn(true);
      setShowAccountSelector(false);
      updateSavedProfiles(userProfile);
      localStorage.setItem('stock_expert_user_session', JSON.stringify(userProfile));

      if (userProfile.pinHash) {
        setSecuritySettings(prev => ({ 
          ...prev, 
          pinHash: userProfile.pinHash!, 
          pinEnabled: userProfile.pinEnabled !== undefined ? userProfile.pinEnabled : true 
        }));
        localStorage.setItem('echo_security_settings', JSON.stringify({
          pinHash: userProfile.pinHash,
          pinEnabled: userProfile.pinEnabled !== undefined ? userProfile.pinEnabled : true,
          inactivityDelay: 5
        }));
      }

      touchActivity();
      resetInactivityTimer();
    } catch (err: any) {
      console.error('[LoginMicrosoft] Error:', err);
      throw err;
    } finally {
      setLoginLoading(false);
    }
  };

  const verifyEmailPin = async (pin: string): Promise<boolean> => {
    if (!currentUser) return false;
    
    const email = currentUser.email.toLowerCase();
    const uid = currentUser.uid;

    try {
      let isSuccess = false;

      // 1. Contrôle direct Firestore (source de vérité sécurisée)
      const snap = await getDoc(doc(firestore, 'verificationCodes', email));
      if (snap.exists()) {
        const data = snap.data();
        const timeDiff = Date.now() - (data.timestamp || 0);
        const maxAge = 15 * 60 * 1000; // 15 mins
        if (data.code && timingSafeEqual(String(data.code), pin) && timeDiff < maxAge) {
          isSuccess = true;
        }
      }

      // 2. Contrôle local sécurisé hors-ligne (hash salé temporaire avec expiration)
      if (!isSuccess) {
        const localRaw = localStorage.getItem('echo_email_pin_hash');
        if (localRaw) {
          try {
            const saved = JSON.parse(localRaw);
            if (saved?.hash && Date.now() < saved.expiresAt) {
              const computed = await hashString(pin, email);
              if (timingSafeEqual(computed, saved.hash)) {
                isSuccess = true;
              }
            }
          } catch {}
        }
      }

      if (isSuccess) {
        // Nettoyage immédiat des tokens temporaires après succès
        localStorage.removeItem('echo_email_pin_hash');
        localStorage.removeItem('echo_email_pin_code');

        // Save verification check online
        await setDoc(doc(firestore, 'userAccounts', uid), {
          emailVerified: true,
          updatedAt: Date.now()
        }, { merge: true });

        // Update local status
        const updated = { ...currentUser };
        (updated as any).emailVerified = true;
        updated.lastEmailVerificationCheck = Date.now();
        
        await setDocument('userAccounts', updated.uid, updated);
        setCurrentUser(updated);
        setEmailVerificationRequired(false);
        setIsLoggedIn(true);
        localStorage.setItem('stock_expert_user_session', JSON.stringify(updated));
        
        touchActivity();
        resetInactivityTimer();
        return true;
      }
      return false;
    } catch (e) {
      console.error('[PinVerification] Failed:', e);
      return false;
    }
  };

  const resendEmailPin = async () => {
    if (!currentUser) return;
    await triggerPinVerification(currentUser.email, currentUser.uid);
  };

  const unlockApp = async (pin: string): Promise<boolean> => {
    const lockId = currentUser?.uid || 'app_pin_lock';
    const rateLimit = getRateLimitStatus(lockId);
    if (rateLimit.isLocked) {
      return false;
    }

    const hash = await hashString(pin);
    const legacy = await legacyHashString(pin);
    const targetHash = securitySettings.pinHash;

    const isMatch = timingSafeEqual(hash, targetHash) || timingSafeEqual(legacy, targetHash);
    if (isMatch) {
      clearFailedAttempts(lockId);
      setIsAppLocked(false);
      touchActivity();
      resetInactivityTimer();

      // Mise à niveau transparente vers le hash salé si l'ancien format était stocké
      if (timingSafeEqual(legacy, targetHash) && !timingSafeEqual(hash, targetHash)) {
        saveSecuritySettings({ pinHash: hash });
      }
      return true;
    }

    recordFailedAttempt(lockId);
    return false;
  };

  const logout = async () => {
    if (currentUser) {
      await logAction('logout', 'auth', `Déconnexion de l'utilisateur ${currentUser.email}`, currentUser.uid);
    }
    setIsLoggedIn(false);
    setCurrentUser(null);
    setEmailVerificationRequired(false);
    setIsAppLocked(false);
    
    localStorage.removeItem('stock_expert_user_session');
    
    try {
      await signOut(auth);
    } catch (e) {
      console.warn('Signout failed', e);
    }
  };

  // --- ACCESS/ROLES CHECKS ---

  const hasAccess = (tabId: TabId, action: 'view' | 'add' | 'edit' | 'delete' = 'view'): boolean => {
    if (!currentUser) return false;
    if (currentUser.role === 'admin') return true;

    // 1. Check custom granular permissions if defined
    if (currentUser.permissions?.tabs?.[tabId]) {
      const p = currentUser.permissions.tabs[tabId];
      if (action === 'view') return p.visible;
      if (action === 'add') return p.add;
      if (action === 'edit') return p.edit;
      if (action === 'delete') return p.delete;
    }

    // 2. Fallback to role-based defaults
    const isComptesOrSalaires = tabId === 'comptes' || tabId === 'salaires';
    
    if (currentUser.role === 'lecteur') {
      if (isComptesOrSalaires) return false;
      return action === 'view'; // view only for other tabs
    }

    if (currentUser.role === 'user') {
      if (isComptesOrSalaires) return false;
      // Users can view, add, and edit other tabs, but they cannot delete!
      return action !== 'delete';
    }

    return false;
  };

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        isLoggedIn,
        authLoading,
        emailVerificationRequired,
        isAppLocked,
        isOnline,
        securitySettings,
        loginLoading,
        savedProfiles,
        showAccountSelector,
        setShowAccountSelector,
        switchAccount,
        removeSavedProfile,
        loginWithEmail,
        loginWithMicrosoft,
        verifyEmailPin,
        resendEmailPin,
        unlockApp,
        saveSecuritySettings,
        saveSecurityPin,
        logout,
        hasAccess
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};
