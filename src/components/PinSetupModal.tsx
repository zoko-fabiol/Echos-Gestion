import React, { useState, useRef, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { ShieldAlert, Key, Check, AlertCircle, Loader2 } from 'lucide-react';
import { showToast } from './ui/Toast';
import { playLoginSound, playErrorSound } from '../services/soundService';
import { triggerActivity } from '../services/activityIndicatorService';

export const PinSetupModal: React.FC = () => {
  const { isLoggedIn, securitySettings, saveSecurityPin, currentUser } = useAuth();
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirmInputRef = useRef<HTMLInputElement>(null);
  const pinInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isLoggedIn && !securitySettings.pinHash) {
      pinInputRef.current?.focus();
    }
  }, [isLoggedIn, securitySettings.pinHash]);

  // Si non connecté ou si un PIN est déjà configuré, ne pas afficher la modale
  if (!isLoggedIn || securitySettings.pinHash) {
    return null;
  }

  const handlePinChange = (val: string) => {
    setError(null);
    const cleaned = val.replace(/\D/g, '').slice(0, 4);
    setPin(cleaned);
    if (cleaned.length === 4 && confirmPin.length === 0) {
      confirmInputRef.current?.focus();
    }
  };

  const handleConfirmPinChange = (val: string) => {
    setError(null);
    const cleaned = val.replace(/\D/g, '').slice(0, 4);
    setConfirmPin(cleaned);
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (loading) return;

    if (pin.length !== 4 || !/^\d{4}$/.test(pin)) {
      const msg = 'Le code PIN doit comporter exactement 4 chiffres.';
      setError(msg);
      playErrorSound();
      showToast(msg, 'error');
      pinInputRef.current?.focus();
      return;
    }

    if (pin !== confirmPin) {
      const msg = 'Les deux codes PIN saisis ne correspondent pas.';
      setError(msg);
      playErrorSound();
      showToast(msg, 'error');
      confirmInputRef.current?.focus();
      return;
    }

    setError(null);
    setLoading(true);

    try {
      await saveSecurityPin(pin);
      playLoginSound();
      triggerActivity('login', 'Code PIN configuré');
      showToast('Code PIN configuré avec succès !', 'success');
    } catch (err: any) {
      const errMsg = err?.message || 'Erreur lors de la configuration du code PIN.';
      console.error('[PinSetupModal] Erreur saveSecurityPin :', err);
      setError(errMsg);
      playErrorSound();
      showToast(errMsg, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-md z-[9998] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800/80 shadow-2xl rounded-2xl p-6 md:p-8 animate-fade-scale">
        <div className="flex items-center gap-3 mb-6">
          <div className="p-2.5 bg-brand/10 text-brand rounded-xl border border-brand/20">
            <Key className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">Configuration du PIN</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {currentUser?.email ? `Compte : ${currentUser.email}` : 'Première connexion requise'}
            </p>
          </div>
        </div>

        <div className="bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-100 dark:border-slate-800/50 flex gap-3 mb-5 text-sm text-slate-650 dark:text-slate-350">
          <ShieldAlert className="w-5 h-5 text-brand flex-shrink-0 mt-0.5" />
          <div>
            Pour sécuriser vos données sur cet appareil, veuillez définir un code PIN à 4 chiffres. Il vous sera demandé lors de chaque reconnexion.
          </div>
        </div>

        {error && (
          <div className="mb-5 p-3.5 bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 rounded-xl flex items-center gap-2.5 text-xs font-medium animate-shake">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div>
            <label className="form-label">Code PIN (4 chiffres)</label>
            <input
              ref={pinInputRef}
              type="password"
              pattern="[0-9]*"
              inputMode="numeric"
              maxLength={4}
              required
              autoFocus
              placeholder="••••"
              value={pin}
              onChange={e => handlePinChange(e.target.value)}
              className="form-input text-center tracking-widest font-bold text-lg"
            />
          </div>

          <div>
            <label className="form-label">Confirmer le code PIN</label>
            <input
              ref={confirmInputRef}
              type="password"
              pattern="[0-9]*"
              inputMode="numeric"
              maxLength={4}
              required
              placeholder="••••"
              value={confirmPin}
              onChange={e => handleConfirmPinChange(e.target.value)}
              className="form-input text-center tracking-widest font-bold text-lg"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full mt-4 py-3 bg-brand hover:bg-brand/90 active:scale-[0.99] text-white font-bold rounded-xl text-sm transition-all flex items-center justify-center gap-2 disabled:opacity-50 shadow-md shadow-brand/20 cursor-pointer"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Enregistrement en cours...</span>
              </>
            ) : (
              <>
                <Check className="w-4 h-4" />
                <span>Enregistrer le code PIN</span>
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  );
};
