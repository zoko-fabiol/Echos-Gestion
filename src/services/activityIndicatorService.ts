// ============================================================
// src/services/activityIndicatorService.ts
// Gestionnaire réactif du voyant d'activité de la barre transversale.
// ============================================================

import { 
  playLoginSound, 
  playCreateSound, 
  playUpdateSound, 
  playDeleteSound 
} from './soundService';

export type ActivityAction = 'login' | 'create' | 'update' | 'delete' | 'idle';

export interface ActivityState {
  action: ActivityAction;
  label: string;
  timestamp: number;
}

let currentState: ActivityState = {
  action: 'idle',
  label: 'Système prêt',
  timestamp: Date.now(),
};

const listeners = new Set<(state: ActivityState) => void>();
let resetTimer: ReturnType<typeof setTimeout> | null = null;

export function getActivityState(): ActivityState {
  return currentState;
}

export function subscribeActivity(callback: (state: ActivityState) => void): () => void {
  listeners.add(callback);
  callback(currentState);
  return () => {
    listeners.delete(callback);
  };
}

/**
 * Déclenche l'activité (sonore et visuelle sur la barre supérieure)
 */
export function triggerActivity(action: ActivityAction, details?: string, playAudio = true): void {
  if (action === 'idle') {
    currentState = {
      action: 'idle',
      label: 'Système prêt',
      timestamp: Date.now(),
    };
    listeners.forEach(cb => cb(currentState));
    return;
  }

  // 1. Déclencher le retour sonore adapté
  if (playAudio) {
    try {
      switch (action) {
        case 'login':
          playLoginSound();
          break;
        case 'create':
          playCreateSound();
          break;
        case 'update':
          playUpdateSound();
          break;
        case 'delete':
          playDeleteSound();
          break;
      }
    } catch {
      // Ignorer si audio non autorisé
    }
  }

  // 2. Libellé du voyant
  let label = '';
  switch (action) {
    case 'login':
      label = details || 'Connexion active';
      break;
    case 'create':
      label = details ? `Ajout : ${details}` : 'Élément ajouté';
      break;
    case 'update':
      label = details ? `Modifié : ${details}` : 'Données modifiées';
      break;
    case 'delete':
      label = details ? `Supprimé : ${details}` : 'Élément supprimé';
      break;
    default:
      label = 'Système prêt';
  }

  currentState = {
    action,
    label,
    timestamp: Date.now(),
  };

  listeners.forEach(cb => cb(currentState));

  // 3. Revenir à l'état de veille après 3.5 secondes
  if (resetTimer) clearTimeout(resetTimer);
  resetTimer = setTimeout(() => {
    currentState = {
      action: 'idle',
      label: 'Système prêt',
      timestamp: Date.now(),
    };
    listeners.forEach(cb => cb(currentState));
  }, 3500);
}
