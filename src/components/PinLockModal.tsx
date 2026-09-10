import React, { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { Lock, Delete, Users, ShieldAlert } from 'lucide-react';
import { showToast } from './ui/Toast';
import { useLockBodyScroll } from '../hooks/useLockBodyScroll';
import { AppLogo } from './AppLogo';
import { triggerActivity } from '../services/activityIndicatorService';
import { getRateLimitStatus } from '../services/securityService';

export const PinLockModal: React.FC = () => {
  const { isAppLocked, unlockApp, logout, savedProfiles, setShowAccountSelector, showAccountSelector, currentUser } = useAuth();
  useLockBodyScroll(isAppLocked);

  const [digits, setDigits] = useState<string[]>(['', '', '', '']);
  const [shake, setShake] = useState(false);
  const [loading, setLoading] = useState(false);
  const [lockoutRemaining, setLockoutRemaining] = useState<number>(0);

  // Vérification de la limitation de taux (anti-brute-force) au chargement
  useEffect(() => {
    if (!isAppLocked) return;
    const lockId = currentUser?.uid || 'app_pin_lock';
    const status = getRateLimitStatus(lockId);
    if (status.isLocked) {
      setLockoutRemaining(status.remainingSeconds);
    }
  }, [currentUser?.uid, isAppLocked]);

  // Décompte chaque seconde si un verrou temporaire est actif
  useEffect(() => {
    if (lockoutRemaining <= 0) return;
    const timer = setInterval(() => {
      setLockoutRemaining(prev => {
        if (prev <= 1) {
          clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [lockoutRemaining]);


  // Focus tracking/input handler from physical keyboard
  useEffect(() => {
    if (!isAppLocked || showAccountSelector || lockoutRemaining > 0) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (lockoutRemaining > 0) return;

      let num = '';
      if (e.key >= '0' && e.key <= '9') {
        num = e.key;
      } else if (e.code && e.code.startsWith('Numpad') && e.code.length === 7) {
        const n = e.code.replace('Numpad', '');
        if (n >= '0' && n <= '9') num = n;
      }

      if (num) {
        setDigits(prev => {
          const next = [...prev];
          const emptyIdx = next.findIndex(d => d === '');
          if (emptyIdx !== -1) {
            next[emptyIdx] = num;
          }
          return next;
        });
      } else if (e.key === 'Backspace') {
        setDigits(prev => {
          const next = [...prev];
          const lastFilledIdx = next.map(d => d !== '').lastIndexOf(true);
          if (lastFilledIdx !== -1) {
            next[lastFilledIdx] = '';
          }
          return next;
        });
      } else if (e.key === 'Escape' || e.key === 'Delete' || e.key.toLowerCase() === 'c') {
        setDigits(['', '', '', '']);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isAppLocked, showAccountSelector, lockoutRemaining]);

  // Check PIN completion
  useEffect(() => {
    if (!loading && lockoutRemaining === 0 && digits.every(d => d !== '')) {
      const verify = async () => {
        setLoading(true);
        const pin = digits.join('');
        const lockId = currentUser?.uid || 'app_pin_lock';

        const rateStatus = getRateLimitStatus(lockId);
        if (rateStatus.isLocked) {
          setLockoutRemaining(rateStatus.remainingSeconds);
          setLoading(false);
          return;
        }

        const success = await unlockApp(pin);
        if (success) {
          triggerActivity('login', 'Session déverrouillée');
          setDigits(['', '', '', '']);
          setLockoutRemaining(0);
        } else {
          setShake(true);
          const afterStatus = getRateLimitStatus(lockId);
          if (afterStatus.isLocked) {
            setLockoutRemaining(afterStatus.remainingSeconds);
          }
          setTimeout(() => {
            setShake(false);
            setDigits(['', '', '', '']);
          }, 600);
        }
        setLoading(false);
      };
      verify();
    }
  }, [digits, unlockApp, loading, lockoutRemaining, currentUser?.uid]);

  if (!isAppLocked || showAccountSelector) return null;

  const handleKeyPress = (num: number) => {
    if (lockoutRemaining > 0 || loading) return;
    setDigits(prev => {
      const next = [...prev];
      const emptyIdx = next.findIndex(d => d === '');
      if (emptyIdx !== -1) {
        next[emptyIdx] = String(num);
      }
      return next;
    });
  };

  const handleDelete = () => {
    setDigits(prev => {
      const next = [...prev];
      const lastFilledIdx = next.map(d => d !== '').lastIndexOf(true);
      if (lastFilledIdx !== -1) {
        next[lastFilledIdx] = '';
      }
      return next;
    });
  };

  return (
    <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-lg z-[9999] flex flex-col items-center justify-center p-4 animate-fade-in">
      <div className={`w-full max-w-sm flex flex-col items-center text-center ${shake ? 'animate-shake' : ''}`}>
        
        {/* User Identity Avatar & Information */}
        <div className="mb-4 flex flex-col items-center">
          <div className="w-16 h-16 rounded-full bg-emerald-500/15 border-2 border-emerald-500/30 flex items-center justify-center text-emerald-400 font-extrabold text-2xl mb-2 shadow-lg">
            {currentUser?.displayName ? currentUser.displayName.charAt(0).toUpperCase() : <Lock className="w-7 h-7" />}
          </div>
          <h1 className="text-xl font-bold text-slate-100">
            {currentUser?.displayName ? `Session de ${currentUser.displayName}` : 'Session verrouillée'}
          </h1>
          {currentUser?.email && (
            <p className="text-xs text-slate-400 font-mono mt-0.5">{currentUser.email}</p>
          )}
        </div>

        <p className="text-slate-400 text-xs mb-4">Saisissez le code PIN pour continuer</p>

        <button
          type="button"
          onClick={() => {
            setShowAccountSelector(true);
          }}
          className="mb-6 inline-flex items-center space-x-2 text-xs font-bold text-emerald-400 hover:text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20 px-4 py-2 rounded-full border border-emerald-500/30 transition-all duration-150 shadow-sm cursor-pointer hover:scale-105 active:scale-95"
        >
          <Users className="w-4 h-4" />
          <span>
            {savedProfiles.length > 1
              ? `Ce n'est pas vous ? Changer de compte (${savedProfiles.length})`
              : `Ce n'est pas vous ? Changer d'utilisateur`}
          </span>
        </button>

        {/* Anti-Brute-Force Lockout Warning Banner */}
        {lockoutRemaining > 0 && (
          <div className="mb-6 flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs font-semibold animate-pulse">
            <ShieldAlert className="w-4 h-4 text-rose-400 flex-shrink-0" />
            <span>Trop de tentatives erronées. Patientez <strong>{lockoutRemaining}s</strong></span>
          </div>
        )}

        {/* PIN Indicators */}
        <div className="flex gap-4 mb-10">
          {digits.map((digit, idx) => (
            <div
              key={idx}
              className={`w-4 h-4 rounded-full border-2 transition-all duration-150 ${
                digit !== '' 
                  ? 'bg-brand border-brand scale-125' 
                  : 'bg-transparent border-slate-600'
              }`}
            />
          ))}
        </div>

        {/* Visual Keypad */}
        <div className="grid grid-cols-3 gap-4 w-full max-w-[280px] mb-8">
          {[1, 2, 3, 4, 5, 6, 7, 8, 9].map(num => (
            <button
              key={num}
              onClick={() => handleKeyPress(num)}
              disabled={loading || lockoutRemaining > 0}
              className="w-16 h-16 rounded-full glass border border-slate-700/50 hover:bg-slate-800 text-slate-100 text-2xl font-semibold flex items-center justify-center transition-colors active:scale-95 duration-100 disabled:opacity-40 disabled:pointer-events-none"
            >
              {num}
            </button>
          ))}
          
          <button
            onClick={logout}
            disabled={loading}
            className="w-16 h-16 rounded-full text-red-400 hover:text-red-300 text-xs font-semibold flex items-center justify-center transition-colors active:scale-95"
          >
            Déconnexion
          </button>
          
          <button
            onClick={() => handleKeyPress(0)}
            disabled={loading || lockoutRemaining > 0}
            className="w-16 h-16 rounded-full glass border border-slate-700/50 hover:bg-slate-800 text-slate-100 text-2xl font-semibold flex items-center justify-center transition-colors active:scale-95 duration-100 disabled:opacity-40 disabled:pointer-events-none"
          >
            0
          </button>
          
          <button
            onClick={handleDelete}
            disabled={loading || lockoutRemaining > 0}
            className="w-16 h-16 rounded-full text-slate-400 hover:text-slate-300 flex items-center justify-center transition-colors active:scale-95 disabled:opacity-40 disabled:pointer-events-none"
          >
            <Delete className="w-6 h-6" />
          </button>
        </div>
      </div>
    </div>
  );
};
