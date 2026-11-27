import React, { useState, useEffect } from 'react';
import { useAppSetting } from '../hooks/useFirestore';
import { setAppSetting, deleteDocument } from '../services/firestoreService';
import { useAuth } from '../context/AuthContext';
import { 
  Settings, Palette, Shield, Building2, Upload, 
  Trash2, Save, Key, Lock, Eye, EyeOff, RefreshCw,
  Database, Download, Sparkles, Bell
} from 'lucide-react';
import { 
  LOGO_KEY, THEME_COLOR_KEY, COMPANY_KEY, DEFAULT_THEME_COLOR, 
  DEFAULT_COMPANY_INFO, CompanyInfo 
} from '../config/constants';
import { showToast } from '../components/ui/Toast';
import { backupToJSON, restoreFromJSON, importEmployeesFromCSV } from '../services/backupService';
import { getGeminiApiKey, initializeGemini, setGeminiApiKey } from '../services/geminiService';
import {
  isPushNotificationsEnabled,
  setPushNotificationsEnabled,
  isTrayOnCloseEnabled,
  setTrayOnCloseEnabled,
  sendNativePush
} from '../services/notificationService';

export const SettingsPage: React.FC = () => {
  const { currentUser, securitySettings, saveSecuritySettings, saveSecurityPin } = useAuth();
  
  // Settings loaded from Firestore
  const logoRecord = useAppSetting(LOGO_KEY);
  const colorRecord = useAppSetting(THEME_COLOR_KEY);
  const companyRecord = useAppSetting(COMPANY_KEY);
  const glassEnabledRecord = useAppSetting('theme_glass_enabled');
  const glassOpacityRecord = useAppSetting('theme_glass_opacity');
  const geminiKeyRecord = useAppSetting('gemini_api_key');

  const [syncingManual, setSyncingManual] = useState(false);

  // Form states - AI Studio (Gemini)
  const [geminiKey, setGeminiKey] = useState('');
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [savingGeminiKey, setSavingGeminiKey] = useState(false);

  // Desktop Push Notifications
  const [pushEnabled, setPushEnabled] = useState<boolean>(() => isPushNotificationsEnabled());
  const [trayOnClose, setTrayOnClose] = useState<boolean>(() => isTrayOnCloseEnabled());

  // Form states - Branding
  const [brandColor, setBrandColor] = useState(DEFAULT_THEME_COLOR);
  const [logoBase64, setLogoBase64] = useState<string | null>(null);
  const [glassEnabled, setGlassEnabled] = useState(false);
  const [glassOpacity, setGlassOpacity] = useState(0.15);

  // Form states - Company Info
  const [compName, setCompName] = useState(DEFAULT_COMPANY_INFO.name);
  const [compContact, setCompContact] = useState(DEFAULT_COMPANY_INFO.contact);
  const [compFooter, setCompFooter] = useState(DEFAULT_COMPANY_INFO.footer);

  // Form states - Lock Screen Security
  const [pinEnabled, setPinEnabled] = useState(false);
  const [inactivityDelay, setInactivityDelay] = useState(5);
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [showPinInputs, setShowPinInputs] = useState(false);

  // Load values
  useEffect(() => {
    if (colorRecord) {
      setBrandColor(colorRecord);
    }
    if (logoRecord) {
      setLogoBase64(logoRecord);
    }
    if (companyRecord) {
      const info = companyRecord as CompanyInfo;
      setCompName(info.name || '');
      setCompContact(info.contact || '');
      setCompFooter(info.footer || '');
    }
    if (glassEnabledRecord !== undefined && glassEnabledRecord !== null) {
      setGlassEnabled(glassEnabledRecord === true);
    }
    if (glassOpacityRecord !== undefined && glassOpacityRecord !== null) {
      setGlassOpacity(glassOpacityRecord ?? 0.15);
    }
  }, [colorRecord, logoRecord, companyRecord, glassEnabledRecord, glassOpacityRecord]);

  useEffect(() => {
    if (typeof geminiKeyRecord === 'string' && geminiKeyRecord.trim()) {
      setGeminiKey(geminiKeyRecord.trim());
    } else {
      initializeGemini().then(() => {
        const existing = getGeminiApiKey();
        if (existing) setGeminiKey(existing);
      });
    }
  }, [geminiKeyRecord]);

  // Load Security Settings
  useEffect(() => {
    setPinEnabled(securitySettings.pinEnabled);
    setInactivityDelay(securitySettings.inactivityDelay);
  }, [securitySettings]);

  const handleForceSync = async () => {
    setSyncingManual(true);
    try {
      showToast('Cache hors-ligne et synchronisation Firebase actifs.', 'success');
    } finally {
      setSyncingManual(false);
    }
  };

  // --- BRANDING ACTIONS ---

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 800 * 1024) {
      showToast('Le logo ne doit pas dépasser 800 Ko.', 'warning');
      return;
    }

    const reader = new FileReader();
    reader.onload = async (event) => {
      const base64 = event.target?.result as string;
      setLogoBase64(base64);
      await setAppSetting(LOGO_KEY, base64);
      showToast('Logo de marque mis à jour avec succès.', 'success');
    };
    reader.readAsDataURL(file);
  };

  const removeLogo = async () => {
    setLogoBase64(null);
    await deleteDocument('appSettings', LOGO_KEY);
    showToast('Logo supprimé.', 'success');
  };

  const saveBrandingColor = async (color: string) => {
    setBrandColor(color);
    await setAppSetting(THEME_COLOR_KEY, color);
    
    // Dynamically apply style property
    document.documentElement.style.setProperty('--brand-color', color);
    showToast('Couleur de marque appliquée !', 'success');
  };

  const saveGlassmorphismSettings = async (enabled: boolean, opacity: number) => {
    setGlassEnabled(enabled);
    setGlassOpacity(opacity);
    await setAppSetting('theme_glass_enabled', enabled);
    await setAppSetting('theme_glass_opacity', opacity);
    showToast('Thème glassmorphic mis à jour.', 'success');
  };

  const saveGlassmorphismSettingsSilent = async (enabled: boolean, opacity: number) => {
    setGlassEnabled(enabled);
    setGlassOpacity(opacity);
    await setAppSetting('theme_glass_enabled', enabled);
    await setAppSetting('theme_glass_opacity', opacity);
  };

  // --- COMPANY ACTIONS ---

  const saveCompanyDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    const info: CompanyInfo = {
      name: compName.trim(),
      contact: compContact.trim(),
      footer: compFooter.trim()
    };

    await setAppSetting(COMPANY_KEY, info);
    showToast('Informations d\'entreprise sauvegardées.', 'success');
  };

  // --- ADMIN BACKUP / IMPORT ACTIONS ---

  const handleExportJSON = async () => {
    try {
      await backupToJSON();
      showToast('Export de la base réussi.', 'success');
    } catch (e: any) {
      showToast(e.message || 'Export échoué.', 'error');
    }
  };

  const handleJSONRestore = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const text = event.target?.result as string;
        const data = JSON.parse(text);

        const isRH = !!(data.employees || data.attendance || data.payrollExtras);
        const isFull = !!(data.inventory && data.dailyRecords && data.expenses);

        if (!isRH && !isFull) {
          showToast('Format de fichier de sauvegarde invalide.', 'error');
          return;
        }

        const confirmMsg = isRH
          ? 'Êtes-vous sûr de vouloir restaurer les données RH (Employés, Présences, Salaires) ? Les données RH actuelles seront remplacées.'
          : 'Êtes-vous sûr de vouloir restaurer cette base de données ? Les données POS actuelles seront remplacées.';

        if (confirm(confirmMsg)) {
          const res = await restoreFromJSON(file);
          if (res.type === 'rh') {
            showToast('Restauration des données RH réussie !', 'success');
          } else {
            showToast('Restauration de la base réussie ! Le salaire local a été préservé.', 'success');
          }
          // Reload location to reset queries safely
          setTimeout(() => window.location.reload(), 1500);
        }
      } catch (err: any) {
        showToast(err.message || 'Échec de la restauration.', 'error');
      }
    };
    reader.onerror = () => {
      showToast('Erreur de lecture du fichier.', 'error');
    };
    reader.readAsText(file);
  };


  const handleCSVImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const added = await importEmployeesFromCSV(file);
      showToast(`${added} nouvel/nouveaux employé(s) importé(s) avec succès !`, 'success');
    } catch (err: any) {
      showToast(err.message || 'Échec de l\'import CSV.', 'error');
    }
  };

  // --- SECURITY ACTIONS ---

  const handleSecuritySave = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (newPin) {
      if (newPin.length !== 4 || !/^\d{4}$/.test(newPin)) {
        showToast('Le code PIN de verrouillage doit contenir 4 chiffres.', 'warning');
        return;
      }
      if (newPin !== confirmPin) {
        showToast('Les codes PIN ne correspondent pas.', 'error');
        return;
      }
      await saveSecurityPin(newPin);
      setNewPin('');
      setConfirmPin('');
      setShowPinInputs(false);
      showToast('Nouveau code PIN de déverrouillage enregistré.', 'success');
    }

    saveSecuritySettings({
      pinEnabled,
      inactivityDelay: Number(inactivityDelay)
    });
    showToast('Paramètres de sécurité mis à jour.', 'success');
  };

  const handleSaveGeminiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingGeminiKey(true);
    try {
      await setGeminiApiKey(geminiKey);
      showToast(
        geminiKey.trim()
          ? 'Clé API Google AI Studio enregistrée et synchronisée.'
          : 'Clé API Google AI Studio effacée.',
        'success'
      );
    } catch (err: any) {
      showToast(err?.message || "Impossible d'enregistrer la clé API.", 'error');
    } finally {
      setSavingGeminiKey(false);
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 animate-fade-scale">
      
      {/* 1. BRANDING & GRAPHICAL SETTINGS */}
      <div className="flex flex-col gap-6 xl:col-span-2">

        {/* Company Info Box */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/80 p-6 rounded-2xl shadow-sm flex flex-col gap-5">
          <div className="flex items-center gap-2.5 pb-3 border-b border-slate-100 dark:border-slate-800">
            <Building2 className="w-5.5 h-5.5 text-brand" />
            <div>
              <h3 className="font-bold text-slate-800 dark:text-white">Informations d'Entreprise</h3>
              <p className="text-xs text-slate-400">En-tête et mentions légales des factures et fiches PDF</p>
            </div>
          </div>

          <form onSubmit={saveCompanyDetails} className="flex flex-col gap-4">
            <div>
              <label className="form-label">Raison Sociale / Nom</label>
              <input
                type="text"
                required
                value={compName}
                onChange={e => setCompName(e.target.value)}
                className="form-input"
              />
            </div>

            <div>
              <label className="form-label">Coordonnées / Adresse & Téléphone</label>
              <textarea
                rows={3}
                required
                value={compContact}
                onChange={e => setCompContact(e.target.value)}
                className="form-input font-mono text-xs"
              />
            </div>

            <div>
              <label className="form-label">Pied de Page Légaux (Copyright/Mentions)</label>
              <input
                type="text"
                required
                value={compFooter}
                onChange={e => setCompFooter(e.target.value)}
                className="form-input"
              />
            </div>

            <button type="submit" className="btn-primary self-end">
              <Save className="w-4 h-4" />
              Sauvegarder Details
            </button>
          </form>
        </div>

        {/* Google AI Studio (Gemini) API Box */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/80 p-6 rounded-2xl shadow-sm flex flex-col gap-5">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <Sparkles className="w-5.5 h-5.5 text-brand" />
              <div>
                <h3 className="font-bold text-slate-800 dark:text-white">Assistant IA (Google AI Studio)</h3>
                <p className="text-xs text-slate-400">Clé API Gemini synchronisée sur Firestore pour le Copilote IA</p>
              </div>
            </div>
            <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${
              geminiKey.trim()
                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                : 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
            }`}>
              {geminiKey.trim() ? 'Configurée' : 'Manquante'}
            </span>
          </div>

          <form onSubmit={handleSaveGeminiKey} className="flex flex-col gap-4">
            <div>
              <label className="form-label">Clé API Google AI Studio (Gemini)</label>
              <div className="relative flex items-center">
                <input
                  type={showGeminiKey ? 'text' : 'password'}
                  value={geminiKey}
                  onChange={e => setGeminiKey(e.target.value)}
                  placeholder="AQ.... ou AIzaSy..."
                  className="form-input pr-10 font-mono text-xs"
                  autoComplete="off"
                />
                <button
                  type="button"
                  onClick={() => setShowGeminiKey(prev => !prev)}
                  className="absolute right-2.5 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors cursor-pointer"
                  title={showGeminiKey ? 'Masquer la clé' : 'Afficher la clé'}
                >
                  {showGeminiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <p className="text-4xs text-slate-400 mt-1.5">
                Créez ou récupérez votre clé depuis Google AI Studio (<span className="font-mono">aistudio.google.com/apikey</span>). Elle est partagée de manière sécurisée via Firestore.
              </p>
            </div>

            <button type="submit" disabled={savingGeminiKey} className="btn-primary self-end">
              <Save className="w-4 h-4" />
              {savingGeminiKey ? 'Enregistrement...' : 'Enregistrer la clé AI Studio'}
            </button>
          </form>
        </div>

      </div>

      {/* 2. SECURITY LOCK & ODOO BRIDGE LOGS */}
      <div className="flex flex-col gap-6">

        {/* Sync Metrics */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/80 p-6 rounded-2xl shadow-sm flex flex-col gap-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <Database className="w-5.5 h-5.5 text-brand" />
              <div>
                <h3 className="font-bold text-slate-800 dark:text-white">Statut de synchro</h3>
                <p className="text-xs text-slate-400">Indicateurs instantanés de Firebase</p>
              </div>
            </div>
            <div className="px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
              Actif (En direct)
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800/80">
              <div className="text-2xs uppercase tracking-wider text-slate-400 mb-1">Base Cloud</div>
              <div className="font-bold text-slate-800 dark:text-white">Firestore</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800/80">
              <div className="text-2xs uppercase tracking-wider text-slate-400 mb-1">Mode Hors-ligne</div>
              <div className="font-bold text-slate-800 dark:text-white">Cache persistent actif</div>
            </div>
          </div>
        </div>
        
        {/* Security Lock configurations */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/80 p-6 rounded-2xl shadow-sm flex flex-col gap-4">
          <div className="flex items-center gap-2.5 pb-3 border-b border-slate-100 dark:border-slate-800">
            <Shield className="w-5.5 h-5.5 text-brand" />
            <div>
              <h3 className="font-bold text-slate-800 dark:text-white">Sécurité & Verrou Inactivité</h3>
              <p className="text-xs text-slate-400">Verrouillage automatique par code PIN</p>
            </div>
          </div>

          <form onSubmit={handleSecuritySave} className="flex flex-col gap-4">
            
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-700 dark:text-slate-300">Activer le verrou PIN</span>
              <button
                type="button"
                onClick={() => setPinEnabled(!pinEnabled)}
                className={`w-12 h-6 rounded-full p-1 transition-all ${
                  pinEnabled ? 'bg-brand' : 'bg-slate-300'
                }`}
              >
                <div className={`w-4 h-4 rounded-full bg-white transition-transform ${
                  pinEnabled ? 'translate-x-6' : 'translate-x-0'
                }`} />
              </button>
            </div>

            {pinEnabled && (
              <div className="flex flex-col gap-4 animate-fade-scale">
                <div>
                  <label className="form-label">Délai d'inactivité (minutes)</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={inactivityDelay}
                    onChange={e => setInactivityDelay(Number(e.target.value))}
                    className="form-input"
                  />
                  <p className="text-4xs text-slate-400 mt-1">L'application se verrouillera si aucune activité n'est détectée pendant ce délai.</p>
                </div>

                <div className="border-t border-slate-100 dark:border-slate-800/80 pt-3">
                  <button
                    type="button"
                    onClick={() => setShowPinInputs(!showPinInputs)}
                    className="text-xs font-bold text-brand hover:underline flex items-center gap-1"
                  >
                    <Key className="w-3.5 h-3.5" />
                    {securitySettings.pinHash ? 'Modifier le code PIN' : 'Créer un code PIN'}
                  </button>
                </div>

                {showPinInputs && (
                  <div className="flex flex-col gap-3 animate-fade-scale">
                    <div>
                      <label className="form-label">Nouveau PIN à 4 chiffres</label>
                      <input
                        type="password"
                        maxLength={4}
                        placeholder="••••"
                        value={newPin}
                        onChange={e => setNewPin(e.target.value)}
                        className="form-input text-center tracking-widest font-bold"
                      />
                    </div>
                    <div>
                      <label className="form-label">Confirmer PIN</label>
                      <input
                        type="password"
                        maxLength={4}
                        placeholder="••••"
                        value={confirmPin}
                        onChange={e => setConfirmPin(e.target.value)}
                        className="form-input text-center tracking-widest font-bold"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            <button type="submit" className="btn-primary self-stretch mt-2">
              <Save className="w-4.5 h-4.5" />
              Mettre à jour la Sécurité
            </button>

          </form>
        </div>

        {/* Desktop Push Notifications & Tray */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/80 p-6 rounded-2xl shadow-sm flex flex-col gap-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <Bell className="w-5.5 h-5.5 text-brand" />
              <div>
                <h3 className="font-bold text-slate-800 dark:text-white">Notifications Push Windows</h3>
                <p className="text-xs text-slate-400">Alertes temps réel (stock bas, équipe, sauvegardes, IA)</p>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between">
            <div>
              <span className="text-sm font-semibold text-slate-700 dark:text-slate-300 block">Activer les notifications push</span>
              <span className="text-4xs text-slate-400">Affiche les alertes même en arrière-plan</span>
            </div>
            <button
              type="button"
              onClick={() => {
                const next = !pushEnabled;
                setPushEnabled(next);
                setPushNotificationsEnabled(next);
                showToast(next ? 'Notifications push activées.' : 'Notifications push désactivées.', 'info');
              }}
              className={`w-12 h-6 rounded-full p-1 transition-all cursor-pointer ${
                pushEnabled ? 'bg-brand' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <div className={`w-4 h-4 rounded-full bg-white transition-transform ${
                pushEnabled ? 'translate-x-6' : 'translate-x-0'
              }`} />
            </button>
          </div>

          <div className="flex items-center justify-between">
            <div>
              <span className="text-sm font-semibold text-slate-700 dark:text-slate-300 block">Rester actif à la fermeture (Tray)</span>
              <span className="text-4xs text-slate-400">Réduit dans la barre des tâches pour recevoir les push</span>
            </div>
            <button
              type="button"
              onClick={() => {
                const next = !trayOnClose;
                setTrayOnClose(next);
                setTrayOnCloseEnabled(next);
                showToast(
                  next ? 'L\'application restera active dans la zone de notification.' : 'Fermeture complète rétablie.',
                  'info'
                );
              }}
              className={`w-12 h-6 rounded-full p-1 transition-all cursor-pointer ${
                trayOnClose ? 'bg-brand' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <div className={`w-4 h-4 rounded-full bg-white transition-transform ${
                trayOnClose ? 'translate-x-6' : 'translate-x-0'
              }`} />
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              sendNativePush(
                'Echo Gestion',
                'Les notifications push Windows fonctionnent parfaitement !',
                { force: true }
              );
            }}
            className="btn-secondary self-stretch text-xs"
          >
            <Bell className="w-4 h-4" />
            Tester une notification push
          </button>
        </div>

        {/* Odoo Sync Log activity */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/80 p-6 rounded-2xl shadow-sm flex flex-col gap-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <Lock className="w-5.5 h-5.5 text-brand" />
              <div>
                <h3 className="font-bold text-slate-800 dark:text-white">Statut Firebase & Persistance</h3>
                <p className="text-xs text-slate-400">Mode hors-ligne et synchronisation en direct</p>
              </div>
            </div>
          </div>

          <div className="p-3 bg-emerald-50 dark:bg-emerald-950/20 rounded-xl border border-emerald-100 dark:border-emerald-900/40 text-xs text-emerald-800 dark:text-emerald-300">
            Base de données synchronisée en temps réel via Firebase Firestore avec cache hors-ligne local actif.
          </div>
        </div>

      </div>

    </div>
  );
};
