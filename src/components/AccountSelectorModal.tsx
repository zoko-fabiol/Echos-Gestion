import React, { useState } from 'react';
import { useAuth, SavedUserProfile } from '../context/AuthContext';
import { User, Shield, KeyRound, Trash2, UserPlus, Lock, CheckCircle2, AlertCircle, ArrowLeft, X } from 'lucide-react';
import { AppLogo } from './AppLogo';
import { getRateLimitStatus } from '../services/securityService';

interface AccountSelectorModalProps {
  onAddNewAccount: () => void;
}

export const AccountSelectorModal: React.FC<AccountSelectorModalProps> = ({ onAddNewAccount }) => {
  const { savedProfiles, switchAccount, removeSavedProfile, setShowAccountSelector, isLoggedIn, currentUser } = useAuth();
  
  // Ensure that if savedProfiles is empty but currentUser exists (or session exists), we display that account
  const displayedProfiles = React.useMemo<SavedUserProfile[]>(() => {
    if (savedProfiles && savedProfiles.length > 0) return savedProfiles;
    if (currentUser && currentUser.uid) {
      return [{
        uid: currentUser.uid,
        email: currentUser.email,
        displayName: currentUser.displayName || currentUser.email.split('@')[0],
        photoURL: currentUser.photoURL,
        role: currentUser.role,
        pinHash: currentUser.pinHash,
        pinEnabled: currentUser.pinEnabled,
        lastLoginAt: Date.now()
      }];
    }
    try {
      const sessionRaw = localStorage.getItem('stock_expert_user_session');
      if (sessionRaw) {
        const u = JSON.parse(sessionRaw);
        if (u && u.uid && u.email) {
          return [{
            uid: u.uid,
            email: u.email,
            displayName: u.displayName || u.email.split('@')[0],
            photoURL: u.photoURL,
            role: u.role || 'user',
            pinHash: u.pinHash,
            pinEnabled: u.pinEnabled,
            lastLoginAt: Date.now()
          }];
        }
      }
    } catch {}
    return [];
  }, [savedProfiles, currentUser]);

  const [selectedProfile, setSelectedProfile] = useState<SavedUserProfile | null>(null);
  const [pin, setPin] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);

  const handleSelectProfile = async (profile: SavedUserProfile) => {
    setError('');
    setPin('');
    const status = getRateLimitStatus(profile.uid);
    if (status.isLocked) {
      setError(`Trop de tentatives erronées. Patientez ${status.remainingSeconds}s.`);
    }

    if (profile.pinEnabled && profile.pinHash) {
      setSelectedProfile(profile);
    } else {
      // Direct switch if no PIN is set
      setLoading(true);
      const res = await switchAccount(profile.uid);
      setLoading(false);
      if (!res.success) {
        if (res.error?.toLowerCase().includes('pin')) {
          setSelectedProfile(profile);
        } else {
          setError(res.error || 'Erreur lors du changement de compte.');
        }
      }
    }
  };

  const handlePinSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!selectedProfile || pin.length < 4) return;

    const status = getRateLimitStatus(selectedProfile.uid);
    if (status.isLocked) {
      setError(`Trop de tentatives erronées. Patientez ${status.remainingSeconds}s.`);
      return;
    }

    setError('');
    setLoading(true);
    const res = await switchAccount(selectedProfile.uid, pin);
    setLoading(false);

    if (!res.success) {
      setError(res.error || 'Code PIN incorrect.');
      setPin('');
    }
  };

  const handleKeyPress = (num: string) => {
    if (selectedProfile) {
      const status = getRateLimitStatus(selectedProfile.uid);
      if (status.isLocked) {
        setError(`Trop de tentatives erronées. Patientez ${status.remainingSeconds}s.`);
        return;
      }
    }

    if (pin.length < 4) {
      const nextPin = pin + num;
      setPin(nextPin);
      if (nextPin.length === 4 && selectedProfile) {
        setTimeout(() => {
          switchAccount(selectedProfile.uid, nextPin).then(res => {
            if (!res.success) {
              setError(res.error || 'Code PIN incorrect.');
              setPin('');
            }
          });
        }, 100);
      }
    }
  };

  const handleBackspace = () => {
    setPin(prev => prev.slice(0, -1));
  };

  // Keyboard listener for physical keyboard typing
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      let num = '';
      if (e.key >= '0' && e.key <= '9') {
        num = e.key;
      } else if (e.code && e.code.startsWith('Numpad') && e.code.length === 7) {
        const n = e.code.replace('Numpad', '');
        if (n >= '0' && n <= '9') num = n;
      }

      if (num && selectedProfile) {
        handleKeyPress(num);
      } else if (e.key === 'Backspace' && selectedProfile) {
        handleBackspace();
      } else if (e.key === 'Escape') {
        if (selectedProfile) {
          setSelectedProfile(null);
          setError('');
          setPin('');
        } else if (isLoggedIn) {
          setShowAccountSelector(false);
        }
      } else if ((e.key === 'Delete' || e.key.toLowerCase() === 'c') && selectedProfile) {
        setPin('');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedProfile, pin, isLoggedIn, setShowAccountSelector]);

  return (
    <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-slate-950/85 backdrop-blur-md p-4 animate-fade-in">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col text-slate-100">
        
        {/* Header */}
        <div className="p-6 border-b border-slate-800 flex items-center justify-between bg-gradient-to-r from-emerald-950/40 via-slate-900 to-slate-900">
          <div className="flex items-center space-x-3">
            <AppLogo size={36} />
            <div>
              <h2 className="font-bold text-lg text-white">Echo Gestion</h2>
              <p className="text-xs text-slate-400">Sélection du compte utilisateur</p>
            </div>
          </div>
          <div className="flex items-center space-x-2">
            <span className="text-xs px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-medium">
              {displayedProfiles.length} / 5 comptes
            </span>
            {isLoggedIn && (
              <button
                type="button"
                onClick={() => setShowAccountSelector(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                title="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Content Body */}
        <div className="p-6 space-y-6">
          {selectedProfile ? (
            /* PIN Verification Screen */
            <div className="space-y-6 text-center animate-fade-in">
              <button
                onClick={() => { setSelectedProfile(null); setError(''); setPin(''); }}
                className="inline-flex items-center space-x-1.5 text-xs text-slate-400 hover:text-white transition-colors self-start"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Retour aux comptes</span>
              </button>

              <div className="flex flex-col items-center">
                <div className="w-16 h-16 rounded-full bg-emerald-600/20 border-2 border-emerald-500/40 flex items-center justify-center text-emerald-400 font-bold text-2xl mb-3 shadow-lg">
                  {selectedProfile.displayName.charAt(0).toUpperCase()}
                </div>
                <h3 className="font-bold text-lg text-white">{selectedProfile.displayName}</h3>
                <p className="text-xs text-slate-400">{selectedProfile.email}</p>
              </div>

              <div className="bg-slate-950/60 p-4 rounded-xl border border-slate-800/80">
                <p className="text-xs text-slate-300 font-medium mb-3 flex items-center justify-center space-x-1.5">
                  <Lock className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Saisissez votre code PIN à 4 chiffres</span>
                </p>

                {/* PIN Dots */}
                <div className="flex justify-center space-x-3 mb-4">
                  {[0, 1, 2, 3].map(i => (
                    <div
                      key={i}
                      className={`w-4 h-4 rounded-full border-2 transition-all duration-200 ${
                        i < pin.length
                          ? 'bg-emerald-500 border-emerald-400 scale-110 shadow-md shadow-emerald-500/30'
                          : 'border-slate-700 bg-slate-900'
                      }`}
                    />
                  ))}
                </div>

                {error && (
                  <div className="mb-3 text-xs text-rose-400 flex items-center justify-center space-x-1 animate-shake">
                    <AlertCircle className="w-3.5 h-3.5" />
                    <span>{error}</span>
                  </div>
                )}

                {/* Keypad */}
                <div className="grid grid-cols-3 gap-2 max-w-xs mx-auto">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(num => (
                    <button
                      key={num}
                      type="button"
                      onClick={() => handleKeyPress(num)}
                      disabled={loading}
                      className="h-12 rounded-lg bg-slate-800/70 hover:bg-slate-700 text-slate-100 font-semibold text-lg transition-colors border border-slate-700/50 active:scale-95"
                    >
                      {num}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setPin('')}
                    className="h-12 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-400 text-xs font-medium transition-colors border border-slate-800"
                  >
                    Effacer
                  </button>
                  <button
                    type="button"
                    onClick={() => handleKeyPress('0')}
                    disabled={loading}
                    className="h-12 rounded-lg bg-slate-800/70 hover:bg-slate-700 text-slate-100 font-semibold text-lg transition-colors border border-slate-700/50 active:scale-95"
                  >
                    0
                  </button>
                  <button
                    type="button"
                    onClick={handleBackspace}
                    className="h-12 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-400 text-xs font-medium transition-colors border border-slate-800"
                  >
                    ←
                  </button>
                </div>
              </div>
            </div>
          ) : (
            /* Profile Grid / Selector List */
            <div className="space-y-4">
              <p className="text-xs text-slate-400">
                Choisissez un compte connecté sur cet appareil ou ajoutez-en un nouveau :
              </p>

              <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                {displayedProfiles.map(profile => (
                  <div
                    key={profile.uid}
                    onClick={() => handleSelectProfile(profile)}
                    className="group relative flex items-center justify-between p-3.5 rounded-xl bg-slate-800/50 hover:bg-slate-800 border border-slate-700/60 hover:border-emerald-500/50 cursor-pointer transition-all duration-200 shadow-sm"
                  >
                    <div className="flex items-center space-x-3">
                      <div className="w-11 h-11 rounded-full bg-emerald-950/80 border border-emerald-500/30 flex items-center justify-center text-emerald-400 font-bold text-base group-hover:scale-105 transition-transform">
                        {profile.displayName.charAt(0).toUpperCase()}
                      </div>
                      <div>
                        <div className="flex items-center space-x-2">
                          <h4 className="font-semibold text-sm text-slate-100 group-hover:text-emerald-400 transition-colors">
                            {profile.displayName}
                          </h4>
                          <span className={`text-[10px] px-2 py-0.5 rounded font-medium ${
                            profile.role === 'admin' 
                              ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                              : profile.role === 'lecteur'
                              ? 'bg-blue-500/10 text-blue-400 border border-blue-500/20'
                              : 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                          }`}>
                            {profile.role.toUpperCase()}
                          </span>
                        </div>
                        <p className="text-xs text-slate-400 mt-0.5">{profile.email}</p>
                      </div>
                    </div>

                    <div className="flex items-center space-x-3">
                      {profile.pinEnabled ? (
                        <span className="flex items-center space-x-1 text-[11px] text-emerald-400 bg-emerald-500/10 px-2 py-1 rounded border border-emerald-500/20">
                          <KeyRound className="w-3 h-3" />
                          <span>PIN requis</span>
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-500">Accès direct</span>
                      )}

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          removeSavedProfile(profile.uid);
                        }}
                        title="Retirer ce compte du PC"
                        className="p-1.5 text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Add New Account Button */}
              <button
                type="button"
                onClick={onAddNewAccount}
                className="w-full py-3 px-4 rounded-xl border border-dashed border-emerald-500/40 hover:border-emerald-500 bg-emerald-500/5 hover:bg-emerald-500/10 text-emerald-400 text-sm font-semibold flex items-center justify-center space-x-2 transition-all duration-200"
              >
                <UserPlus className="w-4 h-4" />
                <span>Ajouter un autre compte (Email / Microsoft)</span>
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 bg-slate-950/80 border-t border-slate-800/80 text-center text-[11px] text-slate-500">
          Echo Gestion v2.0 • Système Sécurisé Multi-Profils
        </div>
      </div>
    </div>
  );
};
