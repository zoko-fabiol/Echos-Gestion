// ============================================================
// src/services/securityService.ts
// Service défensif de sécurité applicative :
// - Protection Anti-Brute-Force (Rate limiting sur PIN et authentification)
// - Calcul des délais de temporisation / verrouillage progressif
// ============================================================

interface RateLimitRecord {
  failedAttempts: number;
  lockedUntil: number; // Timestamp en millisecondes
}

const STORAGE_PREFIX = 'echo_sec_rate_limit_';

/**
 * Récupère l'état de limitation de tentatives pour un identifiant donné (ex: PIN ou email)
 */
export function getRateLimitStatus(identifier: string): {
  isLocked: boolean;
  remainingSeconds: number;
  failedAttempts: number;
} {
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${identifier}`);
    if (!raw) {
      return { isLocked: false, remainingSeconds: 0, failedAttempts: 0 };
    }

    const record: RateLimitRecord = JSON.parse(raw);
    const now = Date.now();

    if (record.lockedUntil > now) {
      const remainingSeconds = Math.ceil((record.lockedUntil - now) / 1000);
      return {
        isLocked: true,
        remainingSeconds,
        failedAttempts: record.failedAttempts,
      };
    }

    // Le verrou a expiré
    return {
      isLocked: false,
      remainingSeconds: 0,
      failedAttempts: record.failedAttempts,
    };
  } catch {
    return { isLocked: false, remainingSeconds: 0, failedAttempts: 0 };
  }
}

/**
 * Enregistre une tentative échouée et calcule le verrouillage progressif :
 * - De 1 à 4 tentatives : aucun délai de blocage
 * - De 5 à 9 tentatives : 30 secondes de blocage temporaire
 * - 10 tentatives et plus : 5 minutes (300 secondes) de verrouillage strict
 */
export function recordFailedAttempt(identifier: string): {
  isLocked: boolean;
  remainingSeconds: number;
  failedAttempts: number;
} {
  try {
    const current = getRateLimitStatus(identifier);
    const newAttempts = current.failedAttempts + 1;
    let lockoutDurationMs = 0;

    if (newAttempts >= 10) {
      lockoutDurationMs = 5 * 60 * 1000; // 5 minutes
    } else if (newAttempts >= 5) {
      lockoutDurationMs = 30 * 1000; // 30 secondes
    }

    const lockedUntil = lockoutDurationMs > 0 ? Date.now() + lockoutDurationMs : 0;
    const record: RateLimitRecord = {
      failedAttempts: newAttempts,
      lockedUntil,
    };

    localStorage.setItem(`${STORAGE_PREFIX}${identifier}`, JSON.stringify(record));

    return {
      isLocked: lockoutDurationMs > 0,
      remainingSeconds: Math.ceil(lockoutDurationMs / 1000),
      failedAttempts: newAttempts,
    };
  } catch {
    return { isLocked: false, remainingSeconds: 0, failedAttempts: 1 };
  }
}

/**
 * Réinitialise le compteur de tentatives après une authentification réussie
 */
export function clearFailedAttempts(identifier: string): void {
  try {
    localStorage.removeItem(`${STORAGE_PREFIX}${identifier}`);
  } catch {}
}

/**
 * Comparaison de chaînes en temps constant pour prévenir les attaques par analyse temporelle (Timing Attacks)
 */
export function timingSafeEqual(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length) return false;

  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}
