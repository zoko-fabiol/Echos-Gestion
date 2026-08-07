import { collection, doc, getDoc, getDocs, setDoc, writeBatch, limit, query, orderBy, onSnapshot } from 'firebase/firestore';
import { firestore, auth } from '../config/firebase';
import { db } from '../db/database';
import { CompanyInfo, COMPANY_KEY, LOGO_KEY, THEME_COLOR_KEY, THEME_KEY, ODOO_BRIDGE_KEY } from '../config/constants';

type Unsubscribe = () => void;

const COLLECTIONS = [
  'inventory',
  'dailyRecords',
  'expenses',
  'clients',
  'suppliers',
  'quotes',
  'income',
  'productions',
  'rawMaterials',
  'rhAppData',
  'userAccounts',
  'appSettings',
  'actionLogs'
];

let realtimeUnsubMap = new Map<string, Unsubscribe>();
let realtimeUnsubs: Unsubscribe[] = [];
let realtimeTimer: NodeJS.Timeout | null = null;
let isPushingLocalData = false;
let isApplyingRemoteData = false;
let pendingSyncUpRequest = false;
let realtimeActive = false;
let autoSyncInterval: NodeJS.Timeout | null = null;
let onSyncCompletedCallback: (() => void) | undefined = undefined;
let localMutationHooksInstalled = false;
let instantSyncTimer: NodeJS.Timeout | null = null;
let autoSyncWindowListenersInstalled = false;

const INSTANT_SYNC_DEBOUNCE_MS = 350;

export function getObjectHash(obj: any): string {
  if (!obj) return '';
  const { updatedAt, updatedBy, deviceId, ...cleanObj } = obj;
  const str = JSON.stringify(cleanObj);
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return hash.toString(36);
}

// --- DEVICE ID HELPER ---

export function getDeviceId(): string {
  const existing = localStorage.getItem('stock_expert_device_id');
  if (existing) return existing;
  const id = `device_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  localStorage.setItem('stock_expert_device_id', id);
  return id;
}

// --- CLEAR ALL SYNC HASHES (call on logout / account switch) ---

export function clearSyncHashes(): void {
  const keysToDelete: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && key.startsWith('synchash_')) {
      keysToDelete.push(key);
    }
  }
  keysToDelete.forEach(k => localStorage.removeItem(k));
  console.info(`[SyncEngine] Cleared ${keysToDelete.length} sync hash entries from localStorage.`);
}

// --- FORCE IMMEDIATE SYNC UP (bypass 30s timer) ---

export async function syncUpImmediate(): Promise<void> {
  if (!navigator.onLine) {
    throw new Error('Aucune connexion Internet.');
  }
  if (!auth.currentUser) {
    throw new Error('Aucun utilisateur Firebase connecté. Veuillez vous reconnecter.');
  }
  await syncUp();
}

// --- PENDING DELETIONS TRACKER (0 READ OPS) ---

const PENDING_DELETIONS_KEY = 'echo_pending_firestore_deletions';

export function trackDeletedDocs(collName: string, ids: (string | number)[]) {
  try {
    const raw = localStorage.getItem(PENDING_DELETIONS_KEY);
    const pending: { collName: string; id: string }[] = raw ? JSON.parse(raw) : [];
    ids.forEach(id => {
      const strId = String(id);
      if (!pending.some(p => p.collName === collName && p.id === strId)) {
        pending.push({ collName, id: strId });
      }
    });
    localStorage.setItem(PENDING_DELETIONS_KEY, JSON.stringify(pending));

    ids.forEach(id => {
      enqueueSyncMutation(collName, id, 'delete');
    });
  } catch (err) {
    console.error('[SyncEngine] Error tracking deleted docs:', err);
  }
}

function getPendingDeletions(): { collName: string; id: string }[] {
  try {
    const raw = localStorage.getItem(PENDING_DELETIONS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function clearPendingDeletions() {
  localStorage.removeItem(PENDING_DELETIONS_KEY);
}

// --- CONVERT ARRAY TO CHUNKS FOR BATCH ---

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

// --- SYNC UP: PUSH DEXIE TO FIRESTORE ---

export async function syncUp(): Promise<{ ok: boolean; timestamp: number } | null> {
  if (isPushingLocalData) return null;
  if (!navigator.onLine) return null;

  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Synchronisation impossible: aucun utilisateur Firebase connecté.');
  }

  isPushingLocalData = true;

  try {
    await enqueueFullLocalStateOnce();

    const currentUid = currentUser.uid;
    const deviceId = getDeviceId();
    const now = Date.now();

    // Keep backward compatibility for pending-deletions tracker then move handling to queue only.
    if (getPendingDeletions().length > 0) {
      clearPendingDeletions();
    }

    const totalPushedCount = await processSyncQueue(currentUid, deviceId, now);
    setLastPushState(now, totalPushedCount);

    if (totalPushedCount > 0) {
      console.info(`[SyncEngine] Successfully pushed ${totalPushedCount} local records to Firestore.`);
    }
    return { ok: true, timestamp: now };
  } catch (err) {
    console.error('[SyncEngine] syncUp failed:', err);
    throw err;
  } finally {
    isPushingLocalData = false;
  }
}

// --- DEXIE TABLE MAP & NUMERIC ID HELPER ---

const DEXIE_TABLE_MAP: Record<string, any> = {
  inventory: db.inventory,
  dailyRecords: db.dailyRecords,
  expenses: db.expenses,
  clients: db.clients,
  suppliers: db.suppliers,
  quotes: db.quotes,
  income: db.income,
  productions: db.productions,
  rawMaterials: db.rawMaterials
};

const NUMERIC_ID_COLLECTIONS = new Set([
  'inventory', 'dailyRecords', 'expenses', 'quotes', 'income', 'productions', 'rawMaterials'
]);

const FULL_BOOTSTRAP_DONE_KEY = 'echo_syncqueue_bootstrap_v1';
const LAST_PULL_TS_KEY = 'echo_sync_last_pull_ts';
const LAST_PUSH_TS_KEY = 'echo_sync_last_push_ts';
const LAST_PUSH_COUNT_KEY = 'echo_sync_last_push_count';

type QueueOperation = 'upsert' | 'delete';

const TABLE_PRIMARY_KEY_FIELD: Record<string, string> = {
  inventory: 'id',
  dailyRecords: 'id',
  expenses: 'id',
  clients: 'id',
  suppliers: 'id',
  quotes: 'id',
  income: 'id',
  productions: 'id',
  rawMaterials: 'id',
  rhAppData: 'key',
  userAccounts: 'uid',
  appSettings: 'key',
  actionLogs: 'id'
};

const LOCAL_MUTATION_TABLES: Record<string, any> = {
  inventory: db.inventory,
  dailyRecords: db.dailyRecords,
  expenses: db.expenses,
  clients: db.clients,
  suppliers: db.suppliers,
  quotes: db.quotes,
  income: db.income,
  productions: db.productions,
  rawMaterials: db.rawMaterials,
  rhAppData: db.rhAppData,
  userAccounts: db.userAccounts,
  appSettings: db.appSettings,
  actionLogs: db.actionLogs
};

const DELTA_TABLE_MAP: Record<string, any> = {
  ...DEXIE_TABLE_MAP,
  actionLogs: db.actionLogs
};

function normalizeQueueDocId(tableName: string, rawDocId: string | number): string {
  if (tableName === 'appSettings') return 'settings';
  if (tableName === 'rhAppData') return 'current';
  return String(rawDocId);
}

function normalizeQueueOp(tableName: string, op: QueueOperation): QueueOperation {
  if (tableName === 'appSettings' || tableName === 'rhAppData') {
    return 'upsert';
  }
  return op;
}

function enqueueSyncMutation(tableName: string, rawDocId: string | number, op: QueueOperation): void {
  if (isApplyingRemoteData) return;
  const docId = normalizeQueueDocId(tableName, rawDocId);
  const queueKey = `${tableName}:${docId}`;
  const normalizedOp = normalizeQueueOp(tableName, op);

  db.syncQueue
    .put({
      key: queueKey,
      tableName,
      docId,
      op: normalizedOp,
      enqueuedAt: Date.now()
    })
    .catch((err: any) => {
      console.warn(`[SyncEngine] Failed to enqueue local mutation ${queueKey}:`, err);
    });
}

async function enqueueFullLocalStateOnce(): Promise<void> {
  if (localStorage.getItem(FULL_BOOTSTRAP_DONE_KEY) === '1') return;

  const tablesToBootstrap = [
    'inventory',
    'dailyRecords',
    'expenses',
    'clients',
    'suppliers',
    'quotes',
    'income',
    'productions',
    'rawMaterials',
    'userAccounts',
    'actionLogs'
  ];

  for (const tableName of tablesToBootstrap) {
    const table = (DELTA_TABLE_MAP as Record<string, any>)[tableName];
    if (!table) continue;
    const rows = await table.toArray();
    const keyField = TABLE_PRIMARY_KEY_FIELD[tableName] || 'id';
    rows.forEach((row: any) => {
      const rawDocId = row?.[keyField];
      if (rawDocId !== undefined && rawDocId !== null) {
        enqueueSyncMutation(tableName, rawDocId, 'upsert');
      }
    });
  }

  enqueueSyncMutation('appSettings', 'settings', 'upsert');
  enqueueSyncMutation('rhAppData', 'current', 'upsert');
  localStorage.setItem(FULL_BOOTSTRAP_DONE_KEY, '1');
}

async function buildAppSettingsSyncPayload(now: number, deviceId: string): Promise<Record<string, any>> {
  const appSettingsArray = await db.appSettings.toArray();
  const settingsObj: Record<string, any> = {
    updatedAt: now,
    deviceId
  };

  appSettingsArray.forEach(s => {
    if (s.key === LOGO_KEY) settingsObj.logoUrl = s.value;
    if (s.key === THEME_COLOR_KEY) settingsObj.themeColor = s.value;
    if (s.key === THEME_KEY) settingsObj.theme = s.value;
    if (s.key === COMPANY_KEY) {
      const info = s.value as CompanyInfo;
      settingsObj.companyName = info.name || '';
      settingsObj.companyContact = info.contact || '';
      settingsObj.companyFooter = info.footer || '';
    }
  });

  return settingsObj;
}

function getLastPullTimestamp(): number {
  const raw = localStorage.getItem(LAST_PULL_TS_KEY);
  const parsed = raw ? Number(raw) : 0;
  return Number.isFinite(parsed) ? parsed : 0;
}

function setLastPullTimestamp(timestamp: number): void {
  localStorage.setItem(LAST_PULL_TS_KEY, String(timestamp));
}

function getLastPushTimestamp(): number {
  const raw = localStorage.getItem(LAST_PUSH_TS_KEY);
  const parsed = raw ? Number(raw) : 0;
  return Number.isFinite(parsed) ? parsed : 0;
}

function setLastPushState(timestamp: number, pushedCount: number): void {
  localStorage.setItem(LAST_PUSH_TS_KEY, String(timestamp));
  localStorage.setItem(LAST_PUSH_COUNT_KEY, String(pushedCount));
}

function getLastPushCount(): number {
  const raw = localStorage.getItem(LAST_PUSH_COUNT_KEY);
  const parsed = raw ? Number(raw) : 0;
  return Number.isFinite(parsed) ? parsed : 0;
}

export function getSyncTelemetrySnapshot() {
  return {
    lastPullAt: getLastPullTimestamp(),
    lastPushAt: getLastPushTimestamp(),
    lastPushCount: getLastPushCount(),
    queueBootstrapDone: localStorage.getItem(FULL_BOOTSTRAP_DONE_KEY) === '1'
  };
}

async function processSyncQueue(currentUid: string, deviceId: string, now: number): Promise<number> {
  const queueItems = await db.syncQueue.orderBy('enqueuedAt').toArray();
  if (queueItems.length === 0) return 0;

  let totalPushedCount = 0;

  type BatchedWrite = {
    tableName: string;
    docId: string;
    op: QueueOperation;
    data?: any;
    hashValue?: string;
  };

  const batchedWrites: BatchedWrite[] = [];

  for (const item of queueItems) {
    const { key, tableName, docId, op } = item;

    if (tableName === 'appSettings') {
      const payload = await buildAppSettingsSyncPayload(now, deviceId);
      await setDoc(doc(firestore, 'appSettings', 'settings'), payload, { merge: true });
      localStorage.setItem('synchash_appSettings_settings', getObjectHash(payload));
      await db.syncQueue.delete(key);
      totalPushedCount++;
      continue;
    }

    if (tableName === 'rhAppData') {
      const rhAppDataRow = await db.rhAppData.get('rh_app_data');
      if (!rhAppDataRow) {
        const delBatch = writeBatch(firestore);
        delBatch.delete(doc(firestore, 'rhAppData', 'current'));
        await delBatch.commit();
        localStorage.removeItem('synchash_rhAppData_current');
        await db.syncQueue.delete(key);
        totalPushedCount++;
        continue;
      }

      const payload = {
        payload: JSON.stringify(rhAppDataRow.value),
        updatedAt: now,
        updatedBy: currentUid,
        deviceId
      };

      await setDoc(doc(firestore, 'rhAppData', 'current'), payload, { merge: true });
      localStorage.setItem('synchash_rhAppData_current', getObjectHash(rhAppDataRow.value));
      await db.syncQueue.delete(key);
      totalPushedCount++;
      continue;
    }

    if (tableName === 'userAccounts') {
      const localUser = await db.userAccounts.get(docId);

      if (!localUser || op === 'delete') {
        batchedWrites.push({ tableName, docId, op: 'delete' });
        continue;
      }

      const syncUser = { ...localUser };
      delete (syncUser as any).hashedToken;
      delete (syncUser as any).lastEmailVerificationCheck;

      const currentHash = getObjectHash(syncUser);
      const cachedHash = localStorage.getItem(`synchash_userAccounts_${docId}`);
      if (currentHash === cachedHash) {
        await db.syncQueue.delete(key);
        continue;
      }

      batchedWrites.push({
        tableName,
        docId,
        op: 'upsert',
        data: {
          ...syncUser,
          updatedAt: now,
          updatedBy: currentUid,
          deviceId
        },
        hashValue: currentHash
      });
      continue;
    }

    const table = (DELTA_TABLE_MAP as Record<string, any>)[tableName];
    if (!table) {
      await db.syncQueue.delete(key);
      continue;
    }

    const primaryKey = NUMERIC_ID_COLLECTIONS.has(tableName) ? Number(docId) : docId;
    const localRow = await table.get(primaryKey);

    if (!localRow || op === 'delete') {
      batchedWrites.push({ tableName, docId, op: 'delete' });
      continue;
    }

    const currentHash = getObjectHash(localRow);
    const cachedHash = localStorage.getItem(`synchash_${tableName}_${docId}`);
    if (currentHash === cachedHash) {
      await db.syncQueue.delete(key);
      continue;
    }

    batchedWrites.push({
      tableName,
      docId,
      op: 'upsert',
      data: {
        ...localRow,
        updatedAt: now,
        updatedBy: currentUid,
        deviceId
      },
      hashValue: currentHash
    });
  }

  const writeChunks = chunkArray(batchedWrites, 350);
  for (const chunk of writeChunks) {
    const batch = writeBatch(firestore);
    chunk.forEach(w => {
      const docRef = doc(firestore, w.tableName, w.docId);
      if (w.op === 'delete') {
        batch.delete(docRef);
      } else {
        batch.set(docRef, w.data, { merge: true });
      }
    });

    await batch.commit();

    for (const w of chunk) {
      if (w.op === 'delete') {
        localStorage.removeItem(`synchash_${w.tableName}_${w.docId}`);
      } else if (w.tableName === 'userAccounts') {
        localStorage.setItem(`synchash_userAccounts_${w.docId}`, w.hashValue || '');
      } else {
        localStorage.setItem(`synchash_${w.tableName}_${w.docId}`, w.hashValue || '');
      }

      await db.syncQueue.delete(`${w.tableName}:${w.docId}`);
      totalPushedCount++;
    }
  }

  return totalPushedCount;
}

function queueInstantSync(reason: string) {
  if (!realtimeActive) return;
  if (isApplyingRemoteData || isPushingLocalData) return;

  if (instantSyncTimer) {
    clearTimeout(instantSyncTimer);
    instantSyncTimer = null;
  }

  instantSyncTimer = setTimeout(() => {
    instantSyncTimer = null;
    if (!navigator.onLine) return;
    if (!auth.currentUser) return;
    if (isApplyingRemoteData || isPushingLocalData) return;

    syncUp().catch(err => {
      console.warn(`[SyncEngine] Instant sync failed after '${reason}':`, err);
    });
  }, INSTANT_SYNC_DEBOUNCE_MS);
}

function installInstantLocalSyncHooks() {
  if (localMutationHooksInstalled) return;

  Object.entries(LOCAL_MUTATION_TABLES).forEach(([tableName, table]) => {
    table.hook('creating', (primKey: any, obj: any) => {
      const keyField = TABLE_PRIMARY_KEY_FIELD[tableName] || 'id';
      const rowId = obj?.[keyField] ?? primKey;
      if (rowId !== undefined && rowId !== null) {
        enqueueSyncMutation(tableName, rowId, 'upsert');
      }
      queueInstantSync(`${tableName}:creating`);
    });

    table.hook('updating', (_mods: any, primKey: any) => {
      if (primKey !== undefined && primKey !== null) {
        enqueueSyncMutation(tableName, primKey, 'upsert');
      }
      queueInstantSync(`${tableName}:updating`);
    });

    table.hook('deleting', (primKey: any) => {
      if (primKey !== undefined && primKey !== null) {
        enqueueSyncMutation(tableName, primKey, 'delete');
      }
      queueInstantSync(`${tableName}:deleting`);
    });
  });

  localMutationHooksInstalled = true;
  console.info('[SyncEngine] Instant local sync hooks installed.');
}

// --- SYNC DOWN: PULL FIRESTORE TO DEXIE (SMART UPSERT) ---

export async function syncDown(): Promise<void> {
  if (isPushingLocalData) return;
  isApplyingRemoteData = true;

  try {
    console.info('[SyncEngine] Pulling state from Firestore...');
    const now = Date.now();
    const lastPullTs = getLastPullTimestamp();
    const useIncrementalPull = lastPullTs > 0;

    // 1. Pull appSettings
    const settingsSnap = await getDoc(doc(firestore, 'appSettings', 'settings'));
    if (settingsSnap.exists()) {
      const s = settingsSnap.data();
      if (s.logoUrl) await db.appSettings.put({ key: LOGO_KEY, value: s.logoUrl, timestamp: now });
      if (s.themeColor) await db.appSettings.put({ key: THEME_COLOR_KEY, value: s.themeColor, timestamp: now });
      if (s.theme) await db.appSettings.put({ key: THEME_KEY, value: s.theme, timestamp: now });
      if (s.companyName || s.companyContact || s.companyFooter) {
        const info: CompanyInfo = {
          name: s.companyName || '',
          contact: s.companyContact || '',
          footer: s.companyFooter || ''
        };
        await db.appSettings.put({ key: COMPANY_KEY, value: info, timestamp: now });
      }
    }

    // 2. Pull rhAppData
    const rhSnap = await getDoc(doc(firestore, 'rhAppData', 'current'));
    if (rhSnap.exists()) {
      const r = rhSnap.data();
      if (r.payload) {
        try {
          const parsed = JSON.parse(r.payload);
          const currentLocal = await db.rhAppData.get('rh_app_data');
          const remoteHash = getObjectHash(parsed);
          const localHash = currentLocal ? getObjectHash(currentLocal.value) : '';
          const cachedHash = localStorage.getItem('synchash_rhAppData_current');

          // If local has un-synced edits, keep local and queue syncUp
          if (currentLocal && localHash !== cachedHash && remoteHash !== localHash) {
            console.info('[SyncEngine] Local rhAppData has un-synced changes, keeping local and queueing syncUp.');
            pendingSyncUpRequest = true;
          } else {
            await db.rhAppData.put({ key: 'rh_app_data', value: parsed });
            localStorage.setItem('synchash_rhAppData_current', remoteHash);
          }
        } catch (e) {
          console.warn('[SyncEngine] Failed to parse remote rhAppData payload', e);
        }
      }
    }

    // 3. Pull other regular collections using Smart Upsert (NEVER CLEAR DEXIE)
    const collectionsToPull = [
      'inventory',
      'dailyRecords',
      'expenses',
      'clients',
      'suppliers',
      'quotes',
      'income',
      'productions',
      'rawMaterials'
    ];

    for (const collName of collectionsToPull) {
      const table = DEXIE_TABLE_MAP[collName];
      if (!table) continue;

      const snap = useIncrementalPull
        ? await getDocs(query(collection(firestore, collName), orderBy('updatedAt', 'desc'), limit(1000)))
        : await getDocs(collection(firestore, collName));
      const items = snap.docs.map((d: any) => ({ id: d.id, ...d.data() }));

      const localItems = await table.toArray();
      const localMap = new Map<string | number, any>();
      localItems.forEach((item: any) => localMap.set(item.id, item));

      const itemsToPut: any[] = [];
      let unSyncedLocalCount = 0;

      for (const remoteItem of items) {
        const isNumeric = NUMERIC_ID_COLLECTIONS.has(collName);
        const docId = isNumeric ? Number(remoteItem.id) : String(remoteItem.id);
        const cleanRemote = { ...remoteItem, id: docId };

        const localItem = localMap.get(docId);
        const remoteHash = getObjectHash(cleanRemote);
        const cachedHash = localStorage.getItem(`synchash_${collName}_${docId}`);

        if (localItem) {
          const localHash = getObjectHash(localItem);
          // If local item has un-synced changes, keep local record intact
          if (cachedHash && localHash !== cachedHash && localHash !== remoteHash) {
            unSyncedLocalCount++;
            continue;
          }
        }

        // Apply remote update to Dexie and store remote hash
        itemsToPut.push(cleanRemote);
        localStorage.setItem(`synchash_${collName}_${docId}`, remoteHash);
      }

      if (itemsToPut.length > 0) {
        await table.bulkPut(itemsToPut);
      }

      if (unSyncedLocalCount > 0) {
        console.info(`[SyncEngine] Found ${unSyncedLocalCount} un-synced local records in '${collName}', queueing push to Firestore.`);
        pendingSyncUpRequest = true;
      }
    }

    // 4. Pull userAccounts, keeping local tokens intact
    const usersSnap = await getDocs(collection(firestore, 'userAccounts'));
    const remoteUsers = usersSnap.docs.map((d: any) => ({ uid: d.id, ...d.data() } as any));

    const existingUsers = await db.userAccounts.toArray();
    const localTokens: Record<string, string> = {};
    const localChecks: Record<string, number> = {};
    existingUsers.forEach(u => {
      if (u.hashedToken) localTokens[u.uid] = u.hashedToken;
      if (u.lastEmailVerificationCheck) localChecks[u.uid] = u.lastEmailVerificationCheck;
    });

    remoteUsers.forEach((u: any) => {
      if (localTokens[u.uid]) u.hashedToken = localTokens[u.uid];
      if (localChecks[u.uid]) u.lastEmailVerificationCheck = localChecks[u.uid];
      
      const docId = String(u.uid);
      const currentHash = getObjectHash(u);
      localStorage.setItem(`synchash_userAccounts_${docId}`, currentHash);
    });

    if (remoteUsers.length > 0) {
      await db.userAccounts.bulkPut(remoteUsers);
    }

    setLastPullTimestamp(now);
    console.info('[SyncEngine] Smart-merged state from Firestore successfully.');
  } catch (err) {
    console.error('[SyncEngine] syncDown failed:', err);
    throw err;
  } finally {
    isApplyingRemoteData = false;
    if (pendingSyncUpRequest) {
      pendingSyncUpRequest = false;
      setTimeout(() => {
        syncUp().catch(err => console.warn('[SyncEngine] Retried pending syncUp failed:', err));
      }, 200);
    }
  }
}

// --- REAL-TIME SYNC MANAGEMENT ---

async function handleSnapshotChanges(collName: string, snapshot: any) {
  if (snapshot.metadata.hasPendingWrites) return;
  if (isPushingLocalData) return;

  const previousApplyingState = isApplyingRemoteData;
  isApplyingRemoteData = true;

  try {
    const isNumeric = NUMERIC_ID_COLLECTIONS.has(collName);

    if (collName === 'appSettings') {
      const now = Date.now();
      for (const change of snapshot.docChanges()) {
        if (change.doc.id === 'settings' && (change.type === 'added' || change.type === 'modified')) {
          const s = change.doc.data();
          if (s.logoUrl) await db.appSettings.put({ key: LOGO_KEY, value: s.logoUrl, timestamp: now });
          if (s.themeColor) await db.appSettings.put({ key: THEME_COLOR_KEY, value: s.themeColor, timestamp: now });
          if (s.theme) await db.appSettings.put({ key: THEME_KEY, value: s.theme, timestamp: now });
          if (s.companyName || s.companyContact || s.companyFooter) {
            const info: CompanyInfo = {
              name: s.companyName || '',
              contact: s.companyContact || '',
              footer: s.companyFooter || ''
            };
            await db.appSettings.put({ key: COMPANY_KEY, value: info, timestamp: now });
          }
        }
      }
      return;
    }

    if (collName === 'rhAppData') {
      for (const change of snapshot.docChanges()) {
        if (change.doc.id === 'current' && (change.type === 'added' || change.type === 'modified')) {
          const r = change.doc.data();
          if (r.payload) {
            try {
              const parsed = JSON.parse(r.payload);
              const remoteHash = getObjectHash(parsed);
              const currentLocal = await db.rhAppData.get('rh_app_data');
              const localHash = currentLocal ? getObjectHash(currentLocal.value) : '';
              const cachedHash = localStorage.getItem('synchash_rhAppData_current');

              if (currentLocal && localHash !== cachedHash && remoteHash !== localHash) {
                pendingSyncUpRequest = true;
              } else {
                await db.rhAppData.put({ key: 'rh_app_data', value: parsed });
                localStorage.setItem('synchash_rhAppData_current', remoteHash);
              }
            } catch (e) {}
          }
        }
      }
      return;
    }

    if (collName === 'userAccounts') {
      for (const change of snapshot.docChanges()) {
        const u = { uid: change.doc.id, ...change.doc.data() } as any;
        if (change.type === 'added' || change.type === 'modified') {
          const existing = await db.userAccounts.get(u.uid);
          if (existing) {
            if (existing.hashedToken) u.hashedToken = existing.hashedToken;
            if (existing.lastEmailVerificationCheck) u.lastEmailVerificationCheck = existing.lastEmailVerificationCheck;
          }
          await db.userAccounts.put(u);
          localStorage.setItem(`synchash_userAccounts_${u.uid}`, getObjectHash(u));
        } else if (change.type === 'removed') {
          await db.userAccounts.delete(u.uid);
          localStorage.removeItem(`synchash_userAccounts_${u.uid}`);
        }
      }
      return;
    }

    const table = DEXIE_TABLE_MAP[collName];
    if (!table) return;

    for (const change of snapshot.docChanges()) {
      const docId = isNumeric ? Number(change.doc.id) : String(change.doc.id);

      if (change.type === 'added' || change.type === 'modified') {
        const cleanRemote = { ...change.doc.data(), id: docId };
        const remoteHash = getObjectHash(cleanRemote);
        const localItem = await table.get(docId);

        if (localItem) {
          const localHash = getObjectHash(localItem);
          const cachedHash = localStorage.getItem(`synchash_${collName}_${docId}`);
          if (cachedHash && localHash !== cachedHash && localHash !== remoteHash) {
            pendingSyncUpRequest = true;
            continue;
          }
        }

        await table.put(cleanRemote);
        localStorage.setItem(`synchash_${collName}_${docId}`, remoteHash);
      } else if (change.type === 'removed') {
        await table.delete(docId);
        localStorage.removeItem(`synchash_${collName}_${docId}`);
      }
    }

    if (onSyncCompletedCallback) onSyncCompletedCallback();
  } catch (err) {
    console.warn(`[SyncEngine] Real-time delta update error for ${collName}:`, err);
  } finally {
    isApplyingRemoteData = previousApplyingState;
  }
}

function subscribeToCollection(collName: string) {
  if (!realtimeActive) return;
  const existing = realtimeUnsubMap.get(collName);
  if (existing) existing();

  try {
    const unsubscribe = onSnapshot(collection(firestore, collName), (snapshot: any) => {
      handleSnapshotChanges(collName, snapshot);
    }, (err: any) => {
      console.warn(`[SyncEngine] Firestore subscription error for ${collName}:`, err);
      realtimeUnsubMap.delete(collName);
      if (realtimeActive) {
        setTimeout(() => {
          if (realtimeActive) {
            console.info(`[SyncEngine] Reconnecting listener for ${collName}...`);
            subscribeToCollection(collName);
          }
        }, 5000);
      }
    });
    realtimeUnsubMap.set(collName, unsubscribe);
  } catch (err) {
    console.warn(`[SyncEngine] Failed to create listener for ${collName}:`, err);
  }
}

export function startRealtimeSync(onSyncCompleted?: () => void): void {
  onSyncCompletedCallback = onSyncCompleted;
  stopRealtimeSync();
  realtimeActive = true;

  installInstantLocalSyncHooks();
  initAutoSyncEngine();

  // Initial immediate syncDown pull on startup
  syncDown().catch(err => console.warn('[SyncEngine] Initial startup syncDown failed:', err));

  COLLECTIONS.forEach(collName => {
    subscribeToCollection(collName);
  });

  console.info('[SyncEngine] Real-time listeners active with auto-reconnect.');
}

export function stopRealtimeSync(): void {
  realtimeActive = false;
  realtimeUnsubMap.forEach(unsub => unsub());
  realtimeUnsubMap.clear();
  realtimeUnsubs = [];
  if (realtimeTimer) {
    clearTimeout(realtimeTimer);
    realtimeTimer = null;
  }
  // Also stop the 30s auto-flush interval so it doesn't fire without a connected user
  if (autoSyncInterval) {
    clearInterval(autoSyncInterval);
    autoSyncInterval = null;
  }
  if (instantSyncTimer) {
    clearTimeout(instantSyncTimer);
    instantSyncTimer = null;
  }
  console.info('[SyncEngine] Real-time listeners and auto-sync interval stopped.');
}

export function initAutoSyncEngine(): void {
  if (autoSyncInterval) return;

  // Flush local Dexie changes to Firestore every 30 seconds
  autoSyncInterval = setInterval(() => {
    if (navigator.onLine && !isPushingLocalData && !isApplyingRemoteData) {
      syncUp().catch(() => {});
    }
  }, 30000);

  // Auto flush Dexie and reconnect listeners when network recovers
  if (typeof window !== 'undefined' && !autoSyncWindowListenersInstalled) {
    window.addEventListener('online', () => {
      console.info('[SyncEngine] Network connection restored. Flushing Dexie and reconnecting listeners...');
      if (realtimeActive) {
        COLLECTIONS.forEach(collName => subscribeToCollection(collName));
      }
      syncUp().catch(err => console.warn('[SyncEngine] Online syncUp failed:', err));
    });

    // Auto flush Dexie when Electron window regains focus
    window.addEventListener('focus', () => {
      if (navigator.onLine && !isPushingLocalData && !isApplyingRemoteData) {
        syncUp().catch(() => {});
      }
    });

    autoSyncWindowListenersInstalled = true;
  }
}

// NOTE: initAutoSyncEngine() is now called ONLY from startRealtimeSync() (after user login)
// to avoid Firestore writes before auth.currentUser is available.

// --- ODOO LOGS / STATUS HELPERS ---

export async function writeOdooSyncLog(entry: {
  kind: string;
  message: string;
  status: 'success' | 'error' | 'warning' | 'info';
  timestamp: number;
  source?: string;
}): Promise<{ ok: boolean; id: string }> {
  try {
    const docId = `odoo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const payload = {
      ...entry,
      id: docId,
      source: entry.source || 'odoo-bridge',
      createdAt: Date.now(),
      deviceId: getDeviceId()
    };
    await setDoc(doc(firestore, 'odooSyncLog', docId), payload);
    return { ok: true, id: docId };
  } catch (err) {
    console.error('[SyncEngine] Failed to write Odoo sync log:', err);
    throw err;
  }
}

export async function writeOdooBridgeStatus(status: {
  active: boolean;
  lastSync?: number;
  error?: string | null;
}): Promise<{ ok: boolean }> {
  try {
    const payload = {
      ...status,
      updatedAt: Date.now(),
      deviceId: getDeviceId()
    };
    await setDoc(doc(firestore, 'appSettings', ODOO_BRIDGE_KEY), payload, { merge: true });
    return { ok: true };
  } catch (err) {
    console.error('[SyncEngine] Failed to write Odoo bridge status:', err);
    throw err;
  }
}

export async function getLatestOdooSyncLog(): Promise<any | null> {
  // Queries aren't complex, we just fetch logs order by timestamp
  // We can fetch from firestore using query + limit
  try {
    const q = query(collection(firestore, 'odooSyncLog'), orderBy('timestamp', 'desc'), limit(1));
    const snap = await getDocs(q);
    if (snap.empty) return null;
    return snap.docs[0].data();
  } catch (err) {
    console.error('[SyncEngine] Failed to fetch latest Odoo sync log:', err);
    return null;
  }
}
