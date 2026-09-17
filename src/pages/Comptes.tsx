import React, { useState, useMemo } from 'react';
import { useCollection } from '../hooks/useFirestore';
import { UserAccount, ActionLog } from '../types/database';
import { setDocument, deleteDocument, updateDocument } from '../services/firestoreService';
import { useAuth, hashString } from '../context/AuthContext';
import { 
  ShieldAlert, UserCheck, UserX, Plus, Edit2, 
  Trash2, Save, X, Key, Mail, Shield, Eye, EyeOff, Lock,
  LayoutDashboard, Users, CalendarDays, Coins, 
  LayoutGrid, ShoppingCart, Package, CreditCard, 
  Factory, Settings, Activity, LogIn, LogOut, Download, 
  Clock, PlusCircle, Search, Filter, Bot, ShieldCheck, AlertTriangle,
  Send, Loader2, RefreshCw
} from 'lucide-react';
import { showToast } from '../components/ui/Toast';
import { logAction } from '../services/logService';
import { Modal } from '../components/ui/Modal';
import { 
  createUserInFirebaseAuth, 
  sendResetPassword,
  detectAllDuplicates,
  unifyAccountsForEmail 
} from '../services/userManagementService';

export const Comptes: React.FC = () => {
  const { currentUser, hasAccess } = useAuth();
  
  const users = useCollection<UserAccount>('userAccounts');

  // Sub tab control
  const [activeSubTab, setActiveSubTab] = useState<'accounts' | 'logs'>('accounts');

  // Logs query & filters
  const logsList = useCollection<ActionLog>('actionLogs');
  const logs = useMemo(() => [...logsList].sort((a, b) => b.timestamp - a.timestamp), [logsList]);
  const [logsSearch, setLogsSearch] = useState('');
  const [logsActionFilter, setLogsActionFilter] = useState('all');
  const [logsTabFilter, setLogsTabFilter] = useState('all');
  const [visibleLogsCount, setVisibleLogsCount] = useState(50);

  // Modal State
  const [showModal, setShowModal] = useState(false);

  const [modalMode, setModalMode] = useState<'create' | 'edit'>('create');

  const [selectedUser, setSelectedUser] = useState<UserAccount | null>(null);

  const TAB_LABELS: Record<string, string> = {
    dashboard: 'RH Tableau de bord',
    employes: 'Effectifs',
    pointage: 'Présences / Pointage',
    salaires: 'Calcul des Salaires',
    catalogue: 'Catalogue',
    caisse: 'Caisse / POS',
    stock: 'Inventaire',
    transactions: 'Transactions & Dépenses',
    production: 'Suivi de Production',
    comptes: 'Utilisateurs',
    settings: 'Paramètres'
  };

  const filteredLogs = useMemo(() => {
    return logs.filter((log: ActionLog) => {
      const searchStr = logsSearch.toLowerCase();
      const matchesSearch = 
        log.details.toLowerCase().includes(searchStr) ||
        log.userEmail.toLowerCase().includes(searchStr) ||
        (log.userName || '').toLowerCase().includes(searchStr);

      const matchesAction = logsActionFilter === 'all' ? true : log.action === logsActionFilter;
      const matchesTab = logsTabFilter === 'all' ? true : log.tabId === logsTabFilter;

      return matchesSearch && matchesAction && matchesTab;
    });
  }, [logs, logsSearch, logsActionFilter, logsTabFilter]);

  const getLogActionDetails = (action: string) => {
    switch (action) {
      case 'create':
        return {
          bg: 'bg-emerald-50 dark:bg-emerald-950/20 border-emerald-100 dark:border-emerald-900/35',
          text: 'text-emerald-700 dark:text-emerald-400',
          icon: <PlusCircle className="w-4.5 h-4.5" />,
          label: 'Ajout'
        };
      case 'update':
        return {
          bg: 'bg-blue-50 dark:bg-blue-950/20 border-blue-100 dark:border-blue-900/35',
          text: 'text-blue-700 dark:text-blue-400',
          icon: <Edit2 className="w-4 h-4" />,
          label: 'Modification'
        };
      case 'delete':
        return {
          bg: 'bg-red-50 dark:bg-red-950/20 border-red-100 dark:border-red-900/35',
          text: 'text-red-700 dark:text-red-400',
          icon: <Trash2 className="w-4 h-4" />,
          label: 'Suppression'
        };
      case 'export':
        return {
          bg: 'bg-purple-50 dark:bg-purple-950/20 border-purple-100 dark:border-purple-900/35',
          text: 'text-purple-700 dark:text-purple-400',
          icon: <Download className="w-4 h-4" />,
          label: 'Export'
        };
      case 'login':
        return {
          bg: 'bg-indigo-50 dark:bg-indigo-950/20 border-indigo-100 dark:border-indigo-900/35',
          text: 'text-indigo-700 dark:text-indigo-400',
          icon: <LogIn className="w-4 h-4" />,
          label: 'Connexion'
        };
      case 'logout':
        return {
          bg: 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700',
          text: 'text-slate-600 dark:text-slate-300',
          icon: <LogOut className="w-4 h-4" />,
          label: 'Déconnexion'
        };
      case 'auth_fail':
        return {
          bg: 'bg-rose-50 dark:bg-rose-950/20 border-rose-200 dark:border-rose-900/40',
          text: 'text-rose-700 dark:text-rose-400',
          icon: <AlertTriangle className="w-4 h-4" />,
          label: 'Échec Auth'
        };
      case 'ai_command':
        return {
          bg: 'bg-teal-50 dark:bg-teal-950/20 border-teal-100 dark:border-teal-900/35',
          text: 'text-teal-700 dark:text-teal-400',
          icon: <Bot className="w-4 h-4" />,
          label: 'Commande IA'
        };
      case 'settings':
        return {
          bg: 'bg-amber-50 dark:bg-amber-950/20 border-amber-100 dark:border-amber-900/35',
          text: 'text-amber-700 dark:text-amber-400',
          icon: <Settings className="w-4 h-4" />,
          label: 'Paramètres'
        };
      case 'security':
        return {
          bg: 'bg-cyan-50 dark:bg-cyan-950/20 border-cyan-100 dark:border-cyan-900/35',
          text: 'text-cyan-700 dark:text-cyan-400',
          icon: <ShieldCheck className="w-4 h-4" />,
          label: 'Sécurité'
        };
      default:
        return {
          bg: 'bg-slate-50 dark:bg-slate-900 border-slate-100 dark:border-slate-800',
          text: 'text-slate-600 dark:text-slate-400',
          icon: <Activity className="w-4 h-4" />,
          label: 'Activité'
        };
    }
  };

  const getLogSectionLabel = (tabId: string) => {
    return TAB_LABELS[tabId] || tabId.toUpperCase();
  };

  // Form Fields
  const [formEmail, setFormEmail] = useState('');
  const [formName, setFormName] = useState('');
  const [formRole, setFormRole] = useState<'admin' | 'user' | 'lecteur'>('lecteur');
  const [formStatus, setFormStatus] = useState<'active' | 'inactive'>('active');
  const [formPassword, setFormPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSendingReset, setIsSendingReset] = useState(false);

  // Granular Permissions Fields
  const [chatbotEnabled, setChatbotEnabled] = useState(true);
  const [tabPermissions, setTabPermissions] = useState<Record<string, { visible: boolean; add: boolean; edit: boolean; delete: boolean }>>({});
  const [activePopover, setActivePopover] = useState<string | null>(null);

  const handleRoleChange = (newRole: 'admin' | 'user' | 'lecteur') => {
    setFormRole(newRole);
    const initialPerms: Record<string, any> = {};
    Object.keys(TAB_LABELS).forEach(tab => {
      const isComptesOrSalaires = tab === 'comptes' || tab === 'settings'; // Restrict accounts and settings by default
      const isSensitiveRh = tab === 'salaires';
      
      if (newRole === 'admin') {
        initialPerms[tab] = { visible: true, add: true, edit: true, delete: true };
      } else if (newRole === 'user') {
        initialPerms[tab] = {
          visible: !isComptesOrSalaires && !isSensitiveRh,
          add: !isComptesOrSalaires && !isSensitiveRh,
          edit: !isComptesOrSalaires && !isSensitiveRh,
          delete: false
        };
      } else { // lecteur
        initialPerms[tab] = {
          visible: !isComptesOrSalaires && !isSensitiveRh,
          add: false,
          edit: false,
          delete: false
        };
      }
    });
    setTabPermissions(initialPerms);
  };

  const openAddModal = () => {
    if (currentUser?.role !== 'admin') {
      showToast('Accès restreint aux administrateurs.', 'error');
      return;
    }
    setModalMode('create');
    setSelectedUser(null);
    setFormEmail('');
    setFormName('');
    setFormStatus('active');
    setFormPassword('');
    setShowPassword(false);
    setIsSubmitting(false);
    setChatbotEnabled(true);
    setActivePopover(null);
    handleRoleChange('lecteur');
    setShowModal(true);
  };

  const openEditModal = (u: UserAccount) => {
    if (currentUser?.role !== 'admin') {
      showToast('Accès restreint aux administrateurs.', 'error');
      return;
    }
    setModalMode('edit');
    setSelectedUser(u);
    setFormEmail(u.email);
    setFormName(u.displayName || '');
    setFormRole(u.role);
    setFormStatus(u.status);
    setFormPassword('');
    setShowPassword(false);
    setIsSubmitting(false);
    setChatbotEnabled(u.permissions?.chatbotEnabled !== false);
    setActivePopover(null);

    const initialPerms: Record<string, any> = {};
    Object.keys(TAB_LABELS).forEach(tab => {
      if (u.permissions?.tabs?.[tab]) {
        initialPerms[tab] = { ...u.permissions.tabs[tab] };
      } else {
        const isComptesOrSalaires = tab === 'comptes' || tab === 'settings';
        const isSensitiveRh = tab === 'salaires';
        
        if (u.role === 'admin') {
          initialPerms[tab] = { visible: true, add: true, edit: true, delete: true };
        } else if (u.role === 'user') {
          initialPerms[tab] = {
            visible: !isComptesOrSalaires && !isSensitiveRh,
            add: !isComptesOrSalaires && !isSensitiveRh,
            edit: !isComptesOrSalaires && !isSensitiveRh,
            delete: false
          };
        } else { // lecteur
          initialPerms[tab] = {
            visible: !isComptesOrSalaires && !isSensitiveRh,
            add: false,
            edit: false,
            delete: false
          };
        }
      }
    });
    setTabPermissions(initialPerms);
    setShowModal(true);
  };

  const handleSendResetEmail = async (email: string) => {
    if (!email) {
      showToast('Adresse e-mail requise.', 'warning');
      return;
    }
    setIsSendingReset(true);
    try {
      await sendResetPassword(email);
      showToast(`E-mail de réinitialisation envoyé avec succès à ${email}.`, 'success');
      await logAction('update', 'comptes', `Envoi d'un e-mail de réinitialisation de mot de passe à ${email}`);
    } catch (err: any) {
      showToast(err.message || "Erreur lors de l'envoi de l'e-mail de réinitialisation.", 'error');
    } finally {
      setIsSendingReset(false);
    }
  };

  // Détection des doublons d'e-mail dans userAccounts
  const duplicateAccountsMap = useMemo(() => {
    return detectAllDuplicates(users);
  }, [users]);

  const [isMergingDuplicates, setIsMergingDuplicates] = useState(false);

  const handleMergeAllDuplicates = async () => {
    if (duplicateAccountsMap.size === 0) return;
    setIsMergingDuplicates(true);
    try {
      let mergedCount = 0;
      for (const [email] of duplicateAccountsMap.entries()) {
        await unifyAccountsForEmail(email);
        mergedCount++;
      }
      showToast(`${mergedCount} compte(s) avec doublons ont été unifiés avec succès !`, 'success');
    } catch (err: any) {
      console.error('[handleMergeAllDuplicates] Error:', err);
      showToast(err.message || 'Erreur lors de la fusion des doublons.', 'error');
    } finally {
      setIsMergingDuplicates(false);
    }
  };

  const saveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = formEmail.toLowerCase().trim();
    if (!email) {
      showToast('Adresse e-mail requise.', 'warning');
      return;
    }

    if (modalMode === 'create') {
      const existingUser = users.find(u => (u.email || '').toLowerCase().trim() === email);
      if (existingUser) {
        showToast(`Un compte existe déjà pour ${email}. Veuillez le modifier au lieu d'en créer un doublon.`, 'warning');
        return;
      }
      if (!formPassword) {
        showToast('Veuillez définir un mot de passe pour le nouveau compte.', 'warning');
        return;
      }
      if (formPassword.length < 6) {
        showToast('Le mot de passe doit comporter au moins 6 caractères pour Firebase.', 'warning');
        return;
      }
    }

    setIsSubmitting(true);

    try {
      let uid = selectedUser?.uid;

      if (modalMode === 'create') {
        // Création officielle sur Firebase Authentication
        const authResult = await createUserInFirebaseAuth(email, formPassword, formName);
        uid = authResult.uid;
      } else if (modalMode === 'edit' && selectedUser) {
        // Si l'utilisateur avait un UID provisoire local (créé par l'ancienne version) et qu'un mot de passe est renseigné
        if (selectedUser.uid.startsWith('uid_') && formPassword) {
          if (formPassword.length < 6) {
            showToast('Le mot de passe pour lier à Firebase doit comporter au moins 6 caractères.', 'warning');
            setIsSubmitting(false);
            return;
          }
          try {
            const authResult = await createUserInFirebaseAuth(email, formPassword, formName);
            // Supprimer l'ancien document avec l'UID temporaire
            await deleteDocument('userAccounts', selectedUser.uid);
            uid = authResult.uid;
          } catch (authErr: any) {
            console.warn('[Comptes] Création Firebase Auth pour migration:', authErr);
            showToast(authErr.message || "Erreur lors de la synchronisation avec Firebase.", 'error');
            setIsSubmitting(false);
            return;
          }
        }
      }

      if (!uid) {
        uid = `uid_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      }

      let hashedToken = selectedUser?.hashedToken || undefined;
      if (formPassword) {
        hashedToken = await hashString(email + formPassword);
      }

      const payload: UserAccount = {
        uid,
        email,
        displayName: formName.trim() || email.split('@')[0],
        role: formRole,
        status: formStatus,
        hashedToken,
        createdAt: selectedUser?.createdAt || Date.now(),
        updatedAt: Date.now(),
        permissions: formRole === 'admin' ? undefined : {
          chatbotEnabled,
          tabs: tabPermissions
        }
      };

      // Save in Firestore
      await setDocument('userAccounts', uid, payload);

      await logAction(
        modalMode === 'edit' ? 'update' : 'create',
        'comptes',
        `${modalMode === 'edit' ? 'Mise à jour' : 'Création'} du compte de ${payload.email} (Rôle: ${payload.role}, Statut: ${payload.status})`,
        payload.uid
      );

      showToast(
        modalMode === 'edit' 
          ? 'Utilisateur mis à jour avec succès !' 
          : 'Compte créé avec succès sur Firebase Authentication et enregistré !', 
        'success'
      );
      setShowModal(false);
    } catch (err: any) {
      console.error('[Comptes] Error saving user:', err);
      showToast(err.message || 'Erreur lors de l\'enregistrement de l\'utilisateur.', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleStatus = async (user: UserAccount) => {
    if (currentUser?.role !== 'admin') return;
    if (user.uid === currentUser?.uid) {
      showToast('Vous ne pouvez pas désactiver votre propre compte.', 'warning');
      return;
    }

    const nextStatus = user.status === 'active' ? 'inactive' : 'active';
    await updateDocument('userAccounts', user.uid, { status: nextStatus, updatedAt: Date.now() });

    await logAction(
      'update',
      'comptes',
      `Statut du compte de ${user.email} changé à : ${nextStatus === 'active' ? 'Activé' : 'Désactivé'}`,
      user.uid
    );

    showToast(`Compte de ${user.email} ${nextStatus === 'active' ? 'activé' : 'désactivé'}.`, 'success');
  };

  const deleteLog = async (logId: string) => {
    if (currentUser?.role !== 'admin') {
      showToast('Seul un administrateur peut supprimer un log d\'historique.', 'error');
      return;
    }
    if (confirm("Supprimer cette entrée de l'historique ?")) {
      try {
        await deleteDocument('actionLogs', logId);
        showToast("Log supprimé de l'historique.", 'success');
      } catch (err) {
        showToast("Erreur lors de la suppression du log.", 'error');
      }
    }
  };

  const deleteUser = async (user: UserAccount) => {
    if (currentUser?.role !== 'admin') return;
    if (user.uid === currentUser?.uid) {
      showToast('Vous ne pouvez pas supprimer votre propre compte.', 'warning');
      return;
    }

    if (confirm(`Supprimer définitivement le compte de ${user.email} ?`)) {
      await deleteDocument('userAccounts', user.uid);
      await logAction('delete', 'comptes', `Compte de ${user.email} supprimé définitivement`, user.uid);
      showToast('Compte utilisateur supprimé.', 'success');
    }
  };

  return (
    <div className="flex flex-col gap-6 animate-fade-scale">
      
      <div className="flex justify-between items-center">
        <div>
          <h2 className="text-xl font-bold text-slate-800 dark:text-white">Administration Système & Historique</h2>
          <p className="text-xs text-slate-400">Gérer les profils utilisateurs et visualiser l'historique d'audit</p>
        </div>

        {currentUser?.role === 'admin' && activeSubTab === 'accounts' && (
          <button onClick={openAddModal} className="btn-primary py-2 text-sm flex items-center gap-1.5">
            <Plus className="w-4 h-4" />
            Créer un compte
          </button>
        )}
      </div>

      {/* Sub Tab Switcher */}
      <div className="flex border-b border-slate-200 dark:border-slate-800 pb-px gap-2">
        <button
          onClick={() => setActiveSubTab('accounts')}
          className={`pb-3 px-4 text-xs font-extrabold border-b-2 transition-all cursor-pointer ${
            activeSubTab === 'accounts'
              ? 'border-brand text-brand dark:text-emerald-400 font-extrabold'
              : 'border-transparent text-slate-400 hover:text-slate-650 dark:hover:text-slate-200'
          }`}
        >
          Comptes & Droits
        </button>
        <button
          onClick={() => setActiveSubTab('logs')}
          className={`pb-3 px-4 text-xs font-extrabold border-b-2 transition-all cursor-pointer ${
            activeSubTab === 'logs'
              ? 'border-brand text-brand dark:text-emerald-400 font-extrabold'
              : 'border-transparent text-slate-400 hover:text-slate-650 dark:hover:text-slate-200'
          }`}
        >
          Historique d'Activité (Logs)
        </button>
      </div>

      {activeSubTab === 'accounts' ? (
        <div className="flex flex-col gap-4 animate-fade-scale">
          {/* Alerte & action si des doublons sont détectés */}
          {duplicateAccountsMap.size > 0 && (
            <div className="p-4 bg-amber-500/10 border border-amber-500/30 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-amber-500/20 text-amber-600 dark:text-amber-400 rounded-xl shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-xs font-bold text-amber-900 dark:text-amber-200">
                    Comptes en double détectés ({duplicateAccountsMap.size})
                  </h4>
                  <p className="text-3xs text-amber-700/80 dark:text-amber-400/80 mt-0.5">
                    Certains utilisateurs possèdent plusieurs fiches (ex: connexion classique et Microsoft SSO). Vous pouvez les unifier en un seul compte en conservant tous leurs droits.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleMergeAllDuplicates}
                disabled={isMergingDuplicates}
                className="btn-primary py-2 px-4 text-xs font-bold flex items-center gap-2 whitespace-nowrap bg-amber-600 hover:bg-amber-700 text-white shadow-sm cursor-pointer disabled:opacity-50 shrink-0"
              >
                {isMergingDuplicates ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Unification en cours...
                  </>
                ) : (
                  <>
                    <RefreshCw className="w-3.5 h-3.5" />
                    Unifier les comptes en double
                  </>
                )}
              </button>
            </div>
          )}

          {/* Grid List of accounts */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/80 rounded-2xl shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[650px]">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-900 border-b border-slate-100 dark:border-slate-800">
                  <th className="table-header">Nom Complet / Alias</th>
                  <th className="table-header">Adresse E-mail</th>
                  <th className="table-header text-center">Rôle / Accès</th>
                  <th className="table-header text-center">Sécurité Hors ligne</th>
                  <th className="table-header text-center">Statut</th>
                  <th className="table-header text-center">Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.map(u => {
                  const isSelf = u.uid === currentUser?.uid;
                  
                  return (
                    <tr key={u.uid} className="table-row">
                      <td className="table-cell font-semibold text-slate-800 dark:text-slate-100">
                        {u.displayName || 'Utilisateur'}
                        {isSelf && (
                          <span className="ml-2 px-2 py-0.5 bg-brand/10 text-brand text-4xs uppercase font-extrabold rounded-full">
                            Moi
                          </span>
                        )}
                      </td>
                      <td className="table-cell font-mono text-xs">{u.email}</td>
                      <td className="table-cell text-center">
                        <span className={`px-2.5 py-1 rounded-full text-3xs font-extrabold uppercase ${
                          u.role === 'admin' 
                            ? 'bg-red-500/10 text-red-600' 
                            : u.role === 'user'
                              ? 'bg-brand/10 text-brand'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                        }`}>
                          {u.role === 'admin' ? 'Administrateur' : u.role === 'user' ? 'Utilisateur' : 'Lecteur seul'}
                        </span>
                      </td>
                      <td className="table-cell text-center text-xs">
                        {u.hashedToken ? (
                          <span className="text-emerald-500 font-medium">Validé (Mémorisé)</span>
                        ) : (
                          <span className="text-slate-400 italic">Non configuré</span>
                        )}
                      </td>
                      <td className="table-cell text-center">
                        <button
                          disabled={isSelf}
                          onClick={() => toggleStatus(u)}
                          className={`px-3 py-1 rounded-xl text-3xs font-extrabold uppercase border transition-all cursor-pointer ${
                            u.status === 'active'
                              ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-600 hover:bg-emerald-500/20'
                              : 'bg-red-500/10 border-red-500/20 text-red-600 hover:bg-red-500/20'
                          } disabled:opacity-50 disabled:cursor-not-allowed`}
                        >
                          {u.status === 'active' ? 'Actif' : 'Désactivé'}
                        </button>
                      </td>
                      <td className="table-cell text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            title="Envoyer un e-mail de réinitialisation de mot de passe"
                            disabled={currentUser?.role !== 'admin' || isSendingReset}
                            onClick={() => {
                              if (confirm(`Envoyer un e-mail de réinitialisation de mot de passe à ${u.email} ?`)) {
                                handleSendResetEmail(u.email);
                              }
                            }}
                            className="p-1 text-slate-400 hover:text-amber-500 transition-colors disabled:opacity-30 cursor-pointer"
                          >
                            <Key className="w-4 h-4" />
                          </button>
                          <button
                            disabled={!isSelf && currentUser?.role !== 'admin'}
                            onClick={() => openEditModal(u)}
                            className="p-1 text-slate-400 hover:text-brand transition-colors disabled:opacity-30 cursor-pointer"
                            title="Modifier le compte"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button
                            disabled={isSelf || currentUser?.role !== 'admin'}
                            onClick={() => deleteUser(u)}
                            className="p-1 text-slate-400 hover:text-red-500 transition-colors disabled:opacity-30 cursor-pointer"
                            title="Supprimer le compte"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      ) : (
        /* STYLIZED LOGS TIMELINE PANEL */
        <div className="flex flex-col gap-6 animate-fade-scale">
          {/* Logs Filter Bar */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/80 p-4 rounded-2xl shadow-sm flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3 flex-1 min-w-0">
              <div className="relative flex-1 max-w-xs min-w-[200px]">
                <Search className="w-5 h-5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Rechercher par utilisateur, détails..."
                  value={logsSearch}
                  onChange={e => setLogsSearch(e.target.value)}
                  className="form-input pl-10 py-2 text-sm bg-white border-slate-200 shadow-sm"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Filter className="w-4 h-4 text-slate-400 flex-shrink-0" />
                <select
                  value={logsActionFilter}
                  onChange={e => setLogsActionFilter(e.target.value)}
                  className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-sm font-semibold shadow-sm focus:outline-none text-slate-700 dark:text-slate-200"
                >
                  <option value="all">Toutes les actions</option>
                  <option value="create">Ajouts (Création)</option>
                  <option value="update">Modifications</option>
                  <option value="delete">Suppressions</option>
                  <option value="export">Exports (PDF/Excel)</option>
                  <option value="ai_command">Commandes IA</option>
                  <option value="login">Connexions</option>
                  <option value="logout">Déconnexions</option>
                  <option value="auth_fail">Échecs d'authentification</option>
                  <option value="settings">Paramètres & Sauvegardes</option>
                  <option value="security">Sécurité & PIN</option>
                </select>

                <select
                  value={logsTabFilter}
                  onChange={e => setLogsTabFilter(e.target.value)}
                  className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-sm font-semibold shadow-sm focus:outline-none text-slate-700 dark:text-slate-200"
                >
                  <option value="all">Toutes les sections</option>
                  {Object.entries(TAB_LABELS).map(([key, label]) => (
                    <option key={key} value={key}>{label}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Total count indicator */}
            <div className="text-2xs font-extrabold text-slate-400 uppercase tracking-widest font-mono">
              {filteredLogs.length} Log(s) trouvé(s)
            </div>
          </div>

          {/* Logs Timeline List */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/80 rounded-2xl shadow-sm p-4 md:p-6 flex flex-col gap-4">
            {filteredLogs.length === 0 ? (
              <div className="py-12 text-center text-slate-400 dark:text-slate-600">
                <Clock className="w-12 h-12 mb-3 text-slate-200 dark:text-slate-800 mx-auto animate-pulse" />
                <p className="text-sm italic">Aucun log d'activité enregistré pour le moment.</p>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {filteredLogs.slice(0, visibleLogsCount).map(log => {
                  const details = getLogActionDetails(log.action);
                  
                  return (
                    <div 
                      key={log.id} 
                      className={`flex flex-col sm:flex-row sm:items-center justify-between p-3.5 rounded-xl border transition-all ${details.bg}`}
                    >
                      <div className="flex items-start sm:items-center gap-3.5">
                        {/* Status Rounded Icon */}
                        <div className={`p-2 rounded-xl flex items-center justify-center shrink-0 bg-white dark:bg-slate-950 border border-slate-100 dark:border-slate-850 shadow-sm ${details.text}`}>
                          {details.icon}
                        </div>

                        {/* Details and metadata */}
                        <div className="flex flex-col text-left">
                          <span className="text-xs font-bold text-slate-800 dark:text-slate-100 font-sans leading-relaxed">
                            {log.details}
                          </span>
                          <span className="text-4xs text-slate-400 dark:text-slate-500 font-semibold mt-1 font-mono">
                            Par <span className="font-bold text-slate-600 dark:text-slate-400">{log.userName || log.userEmail}</span> ({log.userEmail}) • {new Date(log.timestamp).toLocaleString('fr-FR')}
                          </span>
                        </div>
                      </div>

                      {/* Section Pill indicator & Delete button */}
                      <div className="flex sm:justify-end items-center gap-2 mt-2.5 sm:mt-0 pl-11 sm:pl-0">
                        <span className="px-2.5 py-1 bg-slate-100/60 dark:bg-slate-800/50 border border-slate-200/40 dark:border-slate-800/40 rounded-full text-4xs font-extrabold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                          {getLogSectionLabel(log.tabId)}
                        </span>
                        {currentUser?.role === 'admin' && (
                          <button
                            onClick={() => deleteLog(log.id)}
                            title="Supprimer cette entrée"
                            className="p-1.5 text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}

                {/* Show more button */}
                {filteredLogs.length > visibleLogsCount && (
                  <button
                    onClick={() => setVisibleLogsCount(prev => prev + 50)}
                    className="btn-secondary py-2 mt-2 w-full text-xs font-bold border border-slate-200 hover:bg-slate-50 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    Charger les 50 logs suivants
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* CRUD USER MODAL */}
      <Modal
        isOpen={showModal}
        onClose={() => setShowModal(false)}
        title={modalMode === 'create' ? 'Créer un Compte' : 'Modifier le Compte'}
        size={formRole !== 'admin' ? 'lg' : 'md'}
      >
            <form onSubmit={saveUser} className="p-6 flex flex-col gap-4 max-h-[80vh] overflow-y-auto">
              
              {modalMode === 'edit' && selectedUser?.uid.startsWith('uid_') && (
                <div className="p-3.5 bg-amber-500/10 border border-amber-500/20 text-amber-700 dark:text-amber-400 rounded-xl text-xs flex gap-2.5 items-start">
                  <AlertTriangle className="w-4.5 h-4.5 flex-shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold">Compte non synchronisé avec Firebase Auth</span>.
                    <p className="mt-0.5 text-3xs text-amber-600 dark:text-amber-300">
                      Ce compte a été créé sans enregistrement Firebase Authentication. Définissez un mot de passe ci-dessous (min. 6 caractères) et enregistrez pour le créer officiellement sur Firebase Auth.
                    </p>
                  </div>
                </div>
              )}

              <div>
                <label className="form-label">Adresse E-mail de connexion <span className="text-red-500">*</span></label>
                <div className="relative rounded-xl shadow-sm">
                  <Mail className="w-5 h-5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    disabled={modalMode === 'edit'}
                    value={formEmail}
                    onChange={e => setFormEmail(e.target.value)}
                    className="form-input pl-10"
                    placeholder="utilisateur@echosdechezmoi.com"
                  />
                </div>
              </div>

              <div>
                <label className="form-label">Nom / Alias de l'Utilisateur</label>
                <input
                  type="text"
                  value={formName}
                  onChange={e => setFormName(e.target.value)}
                  className="form-input"
                  placeholder="ex. Ibrahim"
                />
              </div>

              {modalMode === 'create' && (
                <div>
                  <label className="form-label">
                    Mot de passe du compte <span className="text-red-500">*</span>
                  </label>
                  <div className="relative rounded-xl shadow-sm">
                    <Lock className="w-5 h-5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={formPassword}
                      onChange={e => setFormPassword(e.target.value)}
                      className="form-input pl-10 pr-10 font-mono"
                      placeholder="Minimum 6 caractères"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors cursor-pointer"
                      title={showPassword ? "Masquer le mot de passe" : "Afficher le mot de passe"}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <p className="text-4xs text-slate-400 mt-1">
                    Ce mot de passe permettra à l'utilisateur de se connecter immédiatement en ligne (Firebase Authentication) ainsi qu'en mode hors-ligne.
                  </p>
                </div>
              )}

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="form-label">Rôle / Accès</label>
                  <select
                    value={formRole}
                    onChange={e => handleRoleChange(e.target.value as any)}
                    className="form-input font-semibold"
                  >
                    <option value="lecteur">Lecteur seul (Pas d'édits)</option>
                    <option value="user">Utilisateur (Pas d'admin)</option>
                    <option value="admin">Administrateur (Tout accès)</option>
                  </select>
                </div>
                <div>
                  <label className="form-label">Statut initial</label>
                  <select
                    value={formStatus}
                    onChange={e => setFormStatus(e.target.value as any)}
                    className="form-input font-semibold"
                  >
                    <option value="active">Actif</option>
                    <option value="inactive">Désactivé / Inactif</option>
                  </select>
                </div>
              </div>

              {formRole !== 'admin' && (
                <div className="border-t border-slate-100 dark:border-slate-800/80 pt-4 flex flex-col gap-3">
                  <div className="flex items-center justify-between bg-slate-50 dark:bg-slate-900/60 p-3 rounded-xl border border-slate-200/50 dark:border-slate-800/80">
                    <div>
                      <h4 className="text-xs font-bold text-slate-700 dark:text-slate-200">Assistant IA (Copilote Chatbot)</h4>
                      <p className="text-4xs text-slate-400">Autoriser l'utilisateur à voir et interagir avec l'IA</p>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input 
                        type="checkbox" 
                        checked={chatbotEnabled} 
                        onChange={e => setChatbotEnabled(e.target.checked)}
                        className="sr-only peer" 
                      />
                      <div className="w-10 h-5 bg-slate-200 dark:bg-slate-750 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-brand"></div>
                    </label>
                  </div>

                  <div>
                    <h4 className="text-xs font-bold text-slate-700 dark:text-slate-200 mb-2">Permissions d'accès aux onglets (Sélectionnez les onglets pour ajuster les droits)</h4>
                    <div className="flex flex-col gap-5">
                      {[
                        {
                          title: 'Ressources Humaines',
                          tabs: [
                            { id: 'dashboard', label: 'Tableau de bord', icon: LayoutDashboard },
                            { id: 'employes', label: 'Effectifs', icon: Users },
                            { id: 'pointage', label: 'Présences', icon: CalendarDays },
                            { id: 'salaires', label: 'Salaires', icon: Coins }
                          ]
                        },
                        {
                          title: 'Stock & Ventes',
                          tabs: [
                            { id: 'catalogue', label: 'Catalogue', icon: LayoutGrid },
                            { id: 'caisse', label: 'Caisse / POS', icon: ShoppingCart },
                            { id: 'stock', label: 'Inventaire', icon: Package },
                            { id: 'transactions', label: 'Transactions', icon: CreditCard },
                            { id: 'production', label: 'Production', icon: Factory }
                          ]
                        },
                        {
                          title: 'Administration',
                          tabs: [
                            { id: 'comptes', label: 'Utilisateurs', icon: ShieldAlert },
                            { id: 'settings', label: 'Paramètres', icon: Settings }
                          ]
                        }
                      ].map(sect => (
                        <div key={sect.title} className="flex flex-col gap-2.5">
                          <span className="text-4xs font-extrabold text-slate-400 dark:text-slate-500 uppercase tracking-widest pl-1">
                            {sect.title}
                          </span>
                          
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                            {sect.tabs.map(tab => {
                              const p = tabPermissions[tab.id] || { visible: false, add: false, edit: false, delete: false };
                              const isTabActive = p.visible || p.add || p.edit || p.delete;
                              const TabIconComponent = tab.icon;

                              const updatePerm = (field: 'visible' | 'add' | 'edit' | 'delete', val: boolean) => {
                                setTabPermissions(prev => {
                                  const currentTab = prev[tab.id] || { visible: false, add: false, edit: false, delete: false };
                                  
                                  // If visibility is disabled, automatically disable everything else
                                  if (field === 'visible' && !val) {
                                    return {
                                      ...prev,
                                      [tab.id]: { visible: false, add: false, edit: false, delete: false }
                                    };
                                  }
                                  
                                  // If enabling write/edit/delete, automatically make visible
                                  const nextState = { ...currentTab, [field]: val };
                                  if ((field === 'add' || field === 'edit' || field === 'delete') && val) {
                                    nextState.visible = true;
                                  }
                                  
                                  return {
                                    ...prev,
                                    [tab.id]: nextState
                                  };
                                });
                              };

                              return (
                                <div key={tab.id} className="relative overflow-hidden rounded-2xl">
                                  {/* Tab Button Card */}
                                  <button
                                    type="button"
                                    onClick={() => setActivePopover(activePopover === tab.id ? null : tab.id)}
                                    className={`w-full p-3 rounded-2xl flex items-center gap-3 border text-xs font-semibold transition-all duration-200 cursor-pointer ${
                                      isTabActive
                                        ? 'border-2 border-brand bg-brand/5 dark:bg-brand/10 text-brand dark:text-emerald-400 shadow-sm'
                                        : 'border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900 text-slate-400 hover:border-slate-350 dark:hover:border-slate-700'
                                    }`}
                                  >
                                    <div className={`p-2 rounded-xl flex items-center justify-center ${
                                      isTabActive ? 'bg-brand text-white shadow-sm' : 'bg-slate-100 dark:bg-slate-850 text-slate-400'
                                    }`}>
                                      <TabIconComponent className="w-5.5 h-5.5" />
                                    </div>
                                    <div className="flex flex-col text-left">
                                      <span className={isTabActive ? 'text-slate-800 dark:text-white font-bold' : ''}>
                                        {tab.label}
                                      </span>
                                      <span className="text-5xs text-slate-400 dark:text-slate-500 font-medium">
                                        {isTabActive ? 'Configurer' : 'Aucun droit'}
                                      </span>
                                    </div>
                                  </button>

                                  {/* Absolute Inset Popover Overlay (Fits exactly inside the card) */}
                                  {activePopover === tab.id && (
                                    <div className="absolute inset-0 bg-slate-100/95 dark:bg-slate-900/95 backdrop-blur-md z-10 flex items-center justify-center gap-1.5 px-2 animate-fade-scale">
                                      {/* Action: VOIR */}
                                      <button
                                        type="button"
                                        title="Voir"
                                        onClick={() => updatePerm('visible', !p.visible)}
                                        className={`w-8 h-8 rounded-lg border flex items-center justify-center transition-all cursor-pointer ${
                                          p.visible
                                            ? 'bg-brand border-brand text-white shadow-sm'
                                            : 'bg-slate-50 dark:bg-slate-850 border-slate-200 dark:border-slate-800 text-slate-400 hover:bg-slate-100'
                                        }`}
                                      >
                                        <Eye className="w-4 h-4" />
                                      </button>

                                      {/* Action: AJOUTER */}
                                      <button
                                        type="button"
                                        title="Ajouter"
                                        onClick={() => updatePerm('add', !p.add)}
                                        className={`w-8 h-8 rounded-lg border flex items-center justify-center transition-all cursor-pointer ${
                                          p.add
                                            ? 'bg-brand border-brand text-white shadow-sm'
                                            : 'bg-slate-50 dark:bg-slate-850 border-slate-200 dark:border-slate-800 text-slate-400 hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed'
                                        }`}
                                      >
                                        <Plus className="w-4 h-4" />
                                      </button>

                                      {/* Action: MODIFIER */}
                                      <button
                                        type="button"
                                        title="Modifier"
                                        onClick={() => updatePerm('edit', !p.edit)}
                                        className={`w-8 h-8 rounded-lg border flex items-center justify-center transition-all cursor-pointer ${
                                          p.edit
                                            ? 'bg-brand border-brand text-white shadow-sm'
                                            : 'bg-slate-50 dark:bg-slate-850 border-slate-200 dark:border-slate-800 text-slate-400 hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed'
                                        }`}
                                      >
                                        <Edit2 className="w-4 h-4" />
                                      </button>

                                      {/* Action: SUPPRIMER */}
                                      <button
                                        type="button"
                                        title="Supprimer"
                                        onClick={() => updatePerm('delete', !p.delete)}
                                        className={`w-8 h-8 rounded-lg border flex items-center justify-center transition-all cursor-pointer ${
                                          p.delete
                                            ? 'bg-brand border-brand text-white shadow-sm'
                                            : 'bg-slate-50 dark:bg-slate-850 border-slate-200 dark:border-slate-800 text-slate-400 hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed'
                                        }`}
                                      >
                                        <Trash2 className="w-4 h-4" />
                                      </button>

                                      <div className="w-px h-5 bg-slate-200 dark:bg-slate-800" />

                                      {/* Done Close Button */}
                                      <button
                                        type="button"
                                        onClick={() => setActivePopover(null)}
                                        className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 flex items-center justify-center transition-all cursor-pointer"
                                      >
                                        <X className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {modalMode === 'edit' && (
                <div className="border-t border-slate-100 dark:border-slate-800/80 pt-4 flex flex-col gap-2">
                  <label className="form-label">Nouveau mot de passe (Optionnel)</label>
                  <div className="relative rounded-xl shadow-sm">
                    <Lock className="w-5 h-5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      minLength={6}
                      value={formPassword}
                      onChange={e => setFormPassword(e.target.value)}
                      className="form-input pl-10 pr-10 font-mono"
                      placeholder="Laisser vide pour ne pas modifier"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors cursor-pointer"
                      title={showPassword ? "Masquer le mot de passe" : "Afficher le mot de passe"}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <p className="text-4xs text-slate-400">
                    Laissez vide pour conserver le mot de passe actuel. Si vous le modifiez, le token de sécurité hors-ligne sera mis à jour.
                  </p>

                  <div className="mt-2 pt-2 border-t border-dashed border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <div className="text-4xs text-slate-400">
                      L'utilisateur a oublié son mot de passe en ligne ?
                    </div>
                    <button
                      type="button"
                      disabled={isSendingReset}
                      onClick={() => handleSendResetEmail(formEmail)}
                      className="btn-secondary py-1.5 px-3 text-xs flex items-center gap-1.5 hover:text-brand transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {isSendingReset ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Send className="w-3.5 h-3.5 text-brand" />
                      )}
                      Envoyer le lien de réinitialisation
                    </button>
                  </div>
                </div>
              )}

              <div className="flex gap-3 justify-end border-t border-slate-100 dark:border-slate-800/80 pt-4 mt-2">
                <button 
                  type="button" 
                  disabled={isSubmitting} 
                  onClick={() => setShowModal(false)} 
                  className="btn-secondary"
                >
                  Annuler
                </button>
                <button 
                  type="submit" 
                  disabled={isSubmitting} 
                  className="btn-primary flex items-center gap-2"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      {modalMode === 'create' ? 'Création sur Firebase...' : 'Enregistrement...'}
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4" />
                      {modalMode === 'create' ? 'Créer le compte' : 'Sauvegarder'}
                    </>
                  )}
                </button>
              </div>

            </form>
      </Modal>

    </div>
  );
};
