/**
 * Legacy syncEngine service.
 * Dexie syncEngine has been removed in favor of 100% native Firebase Firestore offline persistence.
 */
export async function syncUp(): Promise<void> {}
export async function syncUpImmediate(): Promise<void> {}
export async function syncDown(): Promise<void> {}
export function initAutoSyncEngine(): void {}
export function stopAutoSyncEngine(): void {}
export function startRealtimeSync(): void {}
export async function getLatestOdooSyncLog(): Promise<any> { return null; }
export function getSyncTelemetrySnapshot(): any { return {}; }
