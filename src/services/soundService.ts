// ============================================================
// src/services/soundService.ts
// Service audio autonome basé sur la Web Audio API native.
// Ne requiert aucun fichier externe ni ressource réseau (100% hors-ligne).
// Effets sonores harmoniques, discrets et calibrés pour une UX premium.
// ============================================================

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    if (!audioCtx) {
      const AudioCtxClass = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtxClass) {
        audioCtx = new AudioCtxClass();
      }
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  } catch {
    return null;
  }
}

/**
 * Vérifie si les effets sonores sont activés (défaut : true)
 */
export function isSoundEnabled(): boolean {
  try {
    return localStorage.getItem('echo_sound_enabled') !== 'false';
  } catch {
    return true;
  }
}

/**
 * Active ou désactive les effets sonores
 */
export function setSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem('echo_sound_enabled', enabled ? 'true' : 'false');
    window.dispatchEvent(new CustomEvent('echo-sound-toggle', { detail: enabled }));
  } catch {}
}

/**
 * Joue une tonalité avec enveloppe d'amplitude ADSR douce (anti-clic)
 */
function playTone(
  freq: number,
  startTime: number,
  duration: number,
  volume = 0.15,
  type: OscillatorType = 'sine'
) {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);

    // Enveloppe d'attaque et d'atténuation très douce
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.001, volume), startTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(startTime);
    osc.stop(startTime + duration + 0.05);
  } catch {
    // Ignorer silencieusement si l'audio est indisponible
  }
}

/**
 * Son de connexion / déverrouillage :
 * Accord / Carillon ascendant chaleureux et valorisant (Do -> Mi -> Sol)
 */
export function playLoginSound(): void {
  if (!isSoundEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  playTone(523.25, now, 0.14, 0.12, 'sine');          // C5 (523 Hz)
  playTone(659.25, now + 0.09, 0.16, 0.14, 'sine');    // E5 (659 Hz)
  playTone(783.99, now + 0.20, 0.26, 0.16, 'triangle'); // G5 (784 Hz)
}

/**
 * Son d'ajout dans la base de données :
 * Bip net, positif et cristallin (Sol -> Do supérieur)
 */
export function playCreateSound(): void {
  if (!isSoundEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  playTone(783.99, now, 0.08, 0.13, 'sine');          // G5
  playTone(1046.50, now + 0.06, 0.18, 0.16, 'triangle'); // C6
}

/**
 * Son de modification de données :
 * Double impulsion douce et rassurante
 */
export function playUpdateSound(): void {
  if (!isSoundEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  playTone(587.33, now, 0.08, 0.11, 'sine');          // D5
  playTone(659.25, now + 0.07, 0.14, 0.13, 'sine');    // E5
}

/**
 * Son de suppression de données :
 * Tonalité descendante feutrée et discrète
 */
export function playDeleteSound(): void {
  if (!isSoundEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  playTone(440.00, now, 0.10, 0.12, 'sine');          // A4
  playTone(329.63, now + 0.08, 0.20, 0.11, 'sine');    // E4
}

/**
 * Son d'erreur / saisie incorrecte :
 * Bip court feutré
 */
export function playErrorSound(): void {
  if (!isSoundEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  playTone(280.00, now, 0.08, 0.10, 'triangle');
  playTone(220.00, now + 0.09, 0.12, 0.10, 'triangle');
}

