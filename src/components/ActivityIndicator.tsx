// ============================================================
// src/components/ActivityIndicator.tsx
// Voyant lumineux d'activité temps-réel sur la barre transversale.
// Couleurs :
// - Vert : Connexion / Déverrouillage
// - Violet : Ajout en base de données
// - Bleu : Modification de données
// - Rouge : Suppression de données
// - Vert doux : État de veille / Système prêt
// ============================================================

import React, { useEffect, useState } from 'react';
import { 
  subscribeActivity, 
  ActivityState 
} from '../services/activityIndicatorService';
import { 
  isSoundEnabled, 
  setSoundEnabled 
} from '../services/soundService';
import { 
  Volume2, 
  VolumeX, 
  Sparkles, 
  PlusCircle, 
  Edit3, 
  Trash2, 
  Activity 
} from 'lucide-react';

export const ActivityIndicator: React.FC = () => {
  const [activity, setActivity] = useState<ActivityState>({
    action: 'idle',
    label: 'Système prêt',
    timestamp: Date.now(),
  });
  const [soundOn, setSoundOn] = useState<boolean>(isSoundEnabled);

  useEffect(() => {
    const unsubscribe = subscribeActivity((state) => {
      setActivity(state);
    });

    const handleSoundToggle = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (typeof detail === 'boolean') {
        setSoundOn(detail);
      }
    };

    window.addEventListener('echo-sound-toggle', handleSoundToggle);
    return () => {
      unsubscribe();
      window.removeEventListener('echo-sound-toggle', handleSoundToggle);
    };
  }, []);

  const toggleSound = (e: React.MouseEvent) => {
    e.stopPropagation();
    const next = !soundOn;
    setSoundOn(next);
    setSoundEnabled(next);
  };

  // Configuration visuelle par action
  const getVisuals = () => {
    switch (activity.action) {
      case 'login':
        return {
          pillClasses: 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700/60 text-emerald-800 dark:text-emerald-200 shadow-sm shadow-emerald-500/10',
          dotClasses: 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.9)]',
          pingClasses: 'bg-emerald-400',
          icon: <Sparkles className="w-3 h-3 text-emerald-600 dark:text-emerald-400 animate-spin-slow" />,
        };
      case 'create':
        return {
          pillClasses: 'bg-violet-50 dark:bg-violet-950/40 border-violet-300 dark:border-violet-700/60 text-violet-800 dark:text-violet-200 shadow-sm shadow-violet-500/10',
          dotClasses: 'bg-violet-500 shadow-[0_0_8px_rgba(139,92,246,0.9)]',
          pingClasses: 'bg-violet-400',
          icon: <PlusCircle className="w-3 h-3 text-violet-600 dark:text-violet-400 animate-bounce" />,
        };
      case 'update':
        return {
          pillClasses: 'bg-blue-50 dark:bg-blue-950/40 border-blue-300 dark:border-blue-700/60 text-blue-800 dark:text-blue-200 shadow-sm shadow-blue-500/10',
          dotClasses: 'bg-blue-500 shadow-[0_0_8px_rgba(59,130,246,0.9)]',
          pingClasses: 'bg-blue-400',
          icon: <Edit3 className="w-3 h-3 text-blue-600 dark:text-blue-400" />,
        };
      case 'delete':
        return {
          pillClasses: 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-700/60 text-rose-800 dark:text-rose-200 shadow-sm shadow-rose-500/10',
          dotClasses: 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.9)]',
          pingClasses: 'bg-rose-400',
          icon: <Trash2 className="w-3 h-3 text-rose-600 dark:text-rose-400" />,
        };
      default: // idle
        return {
          pillClasses: 'bg-slate-50 dark:bg-slate-850/50 border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400',
          dotClasses: 'bg-emerald-500/80',
          pingClasses: '',
          icon: <Activity className="w-3 h-3 text-slate-400 dark:text-slate-500" />,
        };
    }
  };

  const visuals = getVisuals();
  const isActionActive = activity.action !== 'idle';

  return (
    <div className="flex items-center gap-1.5">
      {/* Voyant LED et statut */}
      <div 
        title={activity.label}
        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-2xs font-semibold transition-all duration-300 select-none ${visuals.pillClasses}`}
      >
        {/* Voyant LED animé */}
        <span className="relative flex h-2 w-2 flex-shrink-0">
          {isActionActive && (
            <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${visuals.pingClasses}`} />
          )}
          <span className={`relative inline-flex rounded-full h-2 w-2 transition-colors duration-300 ${visuals.dotClasses}`} />
        </span>

        {/* Micro-icône contextuelle */}
        {visuals.icon}

        {/* Libellé contextuel */}
        <span className="truncate max-w-[130px] sm:max-w-[180px] font-medium">
          {activity.label}
        </span>
      </div>

      {/* Commutateur discret d'effets sonores */}
      <button
        type="button"
        onClick={toggleSound}
        className={`p-1 rounded-lg text-xs transition-colors cursor-pointer border ${
          soundOn
            ? 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-750 text-slate-600 dark:text-slate-300 border-slate-200/60 dark:border-slate-700/60'
            : 'bg-slate-100/50 hover:bg-slate-200/50 dark:bg-slate-850 dark:hover:bg-slate-800 text-slate-400 dark:text-slate-500 border-transparent'
        }`}
        title={soundOn ? 'Effets sonores actifs (Cliquer pour couper le son)' : 'Effets sonores désactivés (Cliquer pour activer)'}
      >
        {soundOn ? (
          <Volume2 className="w-3.5 h-3.5 text-brand" />
        ) : (
          <VolumeX className="w-3.5 h-3.5 text-slate-400" />
        )}
      </button>
    </div>
  );
};
export default ActivityIndicator;
