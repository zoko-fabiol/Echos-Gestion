import { useEffect, useState } from 'react';
import { 
  collection, 
  doc, 
  onSnapshot, 
  query 
} from 'firebase/firestore';
import { firestore } from '../config/firebase';
import { RhAppDataPayload } from '../types/database';

export function useCollection<T>(collectionName: string, ...queryConstraints: any[]): T[] {
  const [data, setData] = useState<T[]>([]);

  useEffect(() => {
    const colRef = collection(firestore, collectionName);
    const q = queryConstraints.length > 0 ? query(colRef, ...queryConstraints) : colRef;

    const unsubscribe = onSnapshot(q, (snapshot: any) => {
      const items: T[] = snapshot.docs.map((docSnap: any) => docSnap.data() as T);
      setData(items);
    }, (error: any) => {
      console.error(`[useCollection] Error listening to ${collectionName}:`, error);
    });

    return () => unsubscribe();
  }, [collectionName]);

  return data;
}

export function useDocument<T>(collectionName: string, docId: string | number | undefined): T | null {
  const [data, setData] = useState<T | null>(null);

  useEffect(() => {
    if (!docId) {
      setData(null);
      return;
    }

    const docRef = doc(firestore, collectionName, String(docId));
    const unsubscribe = onSnapshot(docRef, (docSnap: any) => {
      if (docSnap.exists()) {
        setData(docSnap.data() as T);
      } else {
        setData(null);
      }
    }, (error: any) => {
      console.error(`[useDocument] Error listening to ${collectionName}/${docId}:`, error);
    });

    return () => unsubscribe();
  }, [collectionName, String(docId)]);

  return data;
}

export function useRhAppData(): RhAppDataPayload | null {
  const [rhData, setRhData] = useState<RhAppDataPayload | null>(null);

  useEffect(() => {
    const docRef = doc(firestore, 'rhAppData', 'rh_app_data');
    const unsubscribe = onSnapshot(docRef, (docSnap: any) => {
      if (docSnap.exists()) {
        const raw = docSnap.data();
        let payload: RhAppDataPayload;
        if (raw?.value && typeof raw.value === 'object' && ('employees' in raw.value || 'attendance' in raw.value)) {
          payload = raw.value as RhAppDataPayload;
        } else {
          payload = raw as RhAppDataPayload;
        }
        setRhData(payload);
      } else {
        setRhData(null);
      }
    }, (err: any) => {
      console.error('[useRhAppData] Error reading rhAppData:', err);
    });

    return () => unsubscribe();
  }, []);

  return rhData;
}

export function useAppSetting(key: string): any {
  const [val, setVal] = useState<any>(null);

  useEffect(() => {
    if (!key) return;
    const docRef = doc(firestore, 'appSettings', key);
    const unsubscribe = onSnapshot(docRef, (docSnap: any) => {
      if (docSnap.exists()) {
        setVal(docSnap.data()?.value);
      } else {
        setVal(null);
      }
    }, (err: any) => {
      console.error(`[useAppSetting] Error reading setting ${key}:`, err);
    });

    return () => unsubscribe();
  }, [key]);

  return val;
}
