import { 
  collection, 
  doc, 
  getDoc, 
  getDocs, 
  setDoc, 
  updateDoc, 
  deleteDoc, 
  query, 
  where,
  orderBy
} from 'firebase/firestore';
import { firestore } from '../config/firebase';
import { RhAppDataPayload } from '../types/database';

function checkWritePermission(operation: string, collectionName: string, docId?: string | number): void {
  try {
    const sessionRaw = localStorage.getItem('stock_expert_user_session');
    if (sessionRaw) {
      const u = JSON.parse(sessionRaw);
      // Toujours autoriser un utilisateur à modifier son propre compte dans 'userAccounts' (ex: code PIN, préférences)
      if (collectionName === 'userAccounts' && docId && String(docId) === String(u?.uid)) {
        return;
      }
      if (u && u.role === 'lecteur') {
        throw new Error(`Accès refusé : Le profil lecteur n'est pas autorisé à effectuer l'opération '${operation}' sur '${collectionName}'.`);
      }
    }
  } catch (err: any) {
    if (err?.message?.includes('Accès refusé')) {
      throw err;
    }
  }
}

export function sanitizeData<T>(obj: T): T {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj !== 'object') return obj;
  if (obj instanceof Date) return obj;
  if (Array.isArray(obj)) {
    return obj.map(item => sanitizeData(item)) as unknown as T;
  }
  const clean: Record<string, any> = {};
  for (const [key, value] of Object.entries(obj)) {
    // Protection stricte contre la pollution de prototype
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      continue;
    }
    if (value !== undefined) {
      clean[key] = sanitizeData(value);
    }
  }
  return clean as T;
}

export async function setDocument<T extends Record<string, any>>(collectionName: string, docId: string | number, data: T): Promise<void> {
  checkWritePermission('setDocument', collectionName, docId);
  const ref = doc(firestore, collectionName, String(docId));
  const cleanData = sanitizeData(data);
  await setDoc(ref, cleanData, { merge: true });
}

export async function addDocument<T extends Record<string, any>>(collectionName: string, docId: string | number, data: T): Promise<void> {
  checkWritePermission('addDocument', collectionName, docId);
  const ref = doc(firestore, collectionName, String(docId));
  const cleanData = sanitizeData(data);
  await setDoc(ref, cleanData);
}

export async function updateDocument<T extends Record<string, any>>(collectionName: string, docId: string | number, data: Partial<T>): Promise<void> {
  checkWritePermission('updateDocument', collectionName, docId);
  const ref = doc(firestore, collectionName, String(docId));
  const cleanData = sanitizeData(data);
  await updateDoc(ref, cleanData as any);
}

export async function deleteDocument(collectionName: string, docId: string | number): Promise<void> {
  checkWritePermission('deleteDocument', collectionName, docId);
  const ref = doc(firestore, collectionName, String(docId));
  await deleteDoc(ref);
}

export async function getCollectionDocs<T>(collectionName: string): Promise<T[]> {
  const snap = await getDocs(collection(firestore, collectionName));
  return snap.docs.map((docSnap: any) => docSnap.data() as T);
}

export async function getDocument<T>(collectionName: string, docId: string | number): Promise<T | null> {
  const snap = await getDoc(doc(firestore, collectionName, String(docId)));
  if (!snap.exists()) return null;
  return snap.data() as T;
}

// RH App Data helpers
export async function getRhAppData(): Promise<RhAppDataPayload | null> {
  const snap = await getDoc(doc(firestore, 'rhAppData', 'rh_app_data'));
  if (!snap.exists()) return null;
  const data = snap.data();
  if (data?.value && typeof data.value === 'object' && ('employees' in data.value || 'attendance' in data.value)) {
    return data.value as RhAppDataPayload;
  }
  return data as RhAppDataPayload;
}

export async function saveRhAppData(payload: RhAppDataPayload): Promise<void> {
  const cleanPayload = sanitizeData(payload);
  await setDoc(doc(firestore, 'rhAppData', 'rh_app_data'), {
    key: 'rh_app_data',
    value: cleanPayload,
    updatedAt: Date.now()
  });
}

// App Settings helpers
export async function getAppSetting(key: string): Promise<any> {
  const snap = await getDoc(doc(firestore, 'appSettings', key));
  if (!snap.exists()) return null;
  return snap.data()?.value;
}

export async function setAppSetting(key: string, value: any): Promise<void> {
  const cleanValue = sanitizeData(value);
  await setDoc(doc(firestore, 'appSettings', key), {
    key,
    value: cleanValue,
    timestamp: Date.now()
  });
}
