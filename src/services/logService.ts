import { setDocument } from './firestoreService';
import { auth } from '../config/firebase';
import { triggerActivity } from './activityIndicatorService';

export type LogActionType = 
  | 'create' 
  | 'update' 
  | 'delete' 
  | 'login' 
  | 'logout'
  | 'export' 
  | 'auth_fail' 
  | 'ai_command'
  | 'settings'
  | 'security';

/**
 * Enregistre une action utilisateur dans la table des logs et la synchronise.
 */
export async function logAction(
  action: LogActionType,
  tabId: string,
  details: string,
  targetId?: string | number
) {
  // Déclencheur son et voyant visuel en temps réel sur la barre supérieure
  if (action === 'create' || action === 'update' || action === 'delete' || action === 'login') {
    // Nettoyer les détails pour l'affichage concis du voyant
    const concise = details.replace(/\(ID:.*?\)/g, '').replace(/ID:\s*\w+/g, '').trim();
    triggerActivity(action, concise);
  }

  try {
    const user = auth.currentUser;
    // Si l'utilisateur est hors-ligne / session restaurée localement
    const cachedUserJson = localStorage.getItem('stock_expert_user_session');
    let email = 'systeme@echosdechezmoi.com';
    let name = 'Système';

    if (user) {
      email = user.email || email;
      name = user.displayName || name;
    } else if (cachedUserJson) {
      try {
        const cachedUser = JSON.parse(cachedUserJson);
        email = cachedUser.email || email;
        name = cachedUser.displayName || name;
      } catch (_) {}
    }

    const logEntry = {
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: Date.now(),
      userEmail: email,
      userName: name,
      action,
      tabId,
      details,
      targetId: targetId !== undefined ? String(targetId) : undefined
    };

    await setDocument('actionLogs', logEntry.id, logEntry);
  } catch (err) {
    console.error('Erreur lors de l\'enregistrement du log d\'activité:', err);
  }
}
