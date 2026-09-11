import { showToast } from '../components/ui/Toast';
import { getCollectionDocs, getRhAppData, saveRhAppData, setDocument } from './firestoreService';
import { RhAppDataPayload, RhEmployee } from '../types/database';

export async function backupToJSON(): Promise<void> {
  try {
    const data: Record<string, any> = {};
    
    // Gather all collections from Firestore
    data.inventory = await getCollectionDocs('inventory');
    data.dailyRecords = await getCollectionDocs('dailyRecords');
    data.expenses = await getCollectionDocs('expenses');
    data.clients = await getCollectionDocs('clients');
    data.suppliers = await getCollectionDocs('suppliers');
    data.quotes = await getCollectionDocs('quotes');
    data.income = await getCollectionDocs('income');
    data.productions = await getCollectionDocs('productions');
    data.rawMaterials = await getCollectionDocs('rawMaterials');
    data.appSettings = await getCollectionDocs('appSettings');
    data.userAccounts = await getCollectionDocs('userAccounts');
    
    const rhData = await getRhAppData();
    if (rhData) {
      data.rhAppData = [{ key: 'rh_app_data', value: rhData }];
      data.employees = rhData.employees;
      data.attendance = rhData.attendance;
      data.attendanceDetails = rhData.attendanceDetails;
      data.dailyNotes = rhData.dailyNotes;
      data.payrollExtras = rhData.payrollExtras;
      data.visibleSundays = rhData.visibleSundays;
    }

    const jsonString = JSON.stringify(data, null, 2);
    const blob = new Blob([jsonString], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    
    const a = document.createElement('a');
    a.href = url;
    a.download = `echo_backup_${new Date().toISOString().split('T')[0]}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  } catch (err) {
    console.error('Backup generation failed', err);
    throw new Error('Impossible de générer le fichier de sauvegarde.');
  }
}

export interface RestoreResult {
  type: 'rh' | 'full';
}

export async function restoreFromJSON(file: File): Promise<RestoreResult> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = async (e) => {
      try {
        const text = e.target?.result as string;
        const data = JSON.parse(text);
        
        // Extract RH payload if present
        let rhPayload: RhAppDataPayload | null = null;
        if (data.rhAppData && Array.isArray(data.rhAppData) && data.rhAppData.length > 0) {
          const first = data.rhAppData[0];
          rhPayload = ((first && typeof first === 'object' && 'value' in first) ? first.value : first) as RhAppDataPayload;
        } else if (data.employees || data.attendance || data.payrollExtras) {
          rhPayload = {
            employees: data.employees || [],
            attendance: data.attendance || {},
            attendanceDetails: data.attendanceDetails || {},
            dailyNotes: data.dailyNotes || {},
            payrollExtras: data.payrollExtras || {},
            visibleSundays: data.visibleSundays || []
          };
        }

        const hasRHData = !!(rhPayload && (rhPayload.employees?.length > 0 || Object.keys(rhPayload.attendance || {}).length > 0));
        const hasPOSData = !!(
          (data.inventory && data.inventory.length > 0) || 
          (data.dailyRecords && data.dailyRecords.length > 0) || 
          (data.expenses && data.expenses.length > 0)
        );

        if (!hasRHData && !hasPOSData) {
          throw new Error('Format de fichier de sauvegarde invalide.');
        }

        // Restore RH data if present
        if (rhPayload) {
          await saveRhAppData(rhPayload);
        }

        // Restore POS / Full collections if present
        if (hasPOSData) {
          const collectionsMap: Record<string, any[]> = {
            inventory: data.inventory || [],
            dailyRecords: data.dailyRecords || [],
            expenses: data.expenses || [],
            clients: data.clients || [],
            suppliers: data.suppliers || [],
            quotes: data.quotes || [],
            income: data.income || [],
            productions: data.productions || [],
            rawMaterials: data.rawMaterials || [],
            userAccounts: data.userAccounts || [],
            appSettings: data.appSettings || []
          };

          for (const [collName, items] of Object.entries(collectionsMap)) {
            for (const item of items) {
              const id = item.id || item.uid || item.key;
              if (id !== undefined) {
                await setDocument(collName, id, item);
              }
            }
          }
        }

        resolve({ type: hasPOSData ? 'full' : 'rh' });
      } catch (err: any) {
        reject(new Error(err.message || 'Restauration échouée.'));
      }
    };
    reader.onerror = () => reject(new Error('Erreur de lecture du fichier.'));
    reader.readAsText(file);
  });
}

export async function importEmployeesFromCSV(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = async (e) => {
      try {
        const text = e.target?.result as string;
        const lines = text.split('\n').map(line => line.trim()).filter(line => line.length > 0);
        if (lines.length < 2) throw new Error('Le fichier CSV est vide.');

        // Parse headers
        const headers = lines[0].toLowerCase().split(/[;,]/).map(h => h.trim());
        
        // Find header indexes
        const nomIdx = headers.findIndex(h => h.includes('nom'));
        const prenomIdx = headers.findIndex(h => h.includes('prenom') || h.includes('prénom'));
        const siteIdx = headers.findIndex(h => h.includes('site') || h.includes('lieu'));
        const typeIdx = headers.findIndex(h => h.includes('type') || h.includes('contrat'));
        const salaireIdx = headers.findIndex(h => h.includes('salaire') || h.includes('base') || h.includes('paye'));
        const contactIdx = headers.findIndex(h => h.includes('contact') || h.includes('tel') || h.includes('téléphone'));

        if (nomIdx === -1) throw new Error('Le header doit au moins contenir une colonne "Nom".');

        const rhData = await getRhAppData();
        const employees: RhEmployee[] = rhData?.employees ? [...rhData.employees] : [];
        let addedCount = 0;

        for (let i = 1; i < lines.length; i++) {
          const cols = lines[i].split(/[;,]/).map(c => c.trim().replace(/^["']|["']$/g, ''));
          const nom = cols[nomIdx] || '';
          if (!nom) continue;

          const prenom = prenomIdx !== -1 ? cols[prenomIdx] || '' : '';
          
          // Check duplicates
          const exists = employees.some(emp => 
            emp.nom.toLowerCase() === nom.toLowerCase() && 
            emp.prenom.toLowerCase() === prenom.toLowerCase()
          );

          if (!exists) {
            const newEmp: RhEmployee = {
              id: Date.now() + i,
              nom,
              prenom,
              site: siteIdx !== -1 ? cols[siteIdx] || 'Principal' : 'Principal',
              type: (typeIdx !== -1 && cols[typeIdx]?.toLowerCase().includes('temp')) ? 'temporaire' : 'permanent',
              salaireBase: salaireIdx !== -1 ? Number(cols[salaireIdx]) || 0 : 0,
              contact: contactIdx !== -1 ? cols[contactIdx] || '' : '',
              statut: 'actif',
              dateRenvoi: null,
              dateEmbauche: new Date().toISOString().split('T')[0]
            };
            employees.push(newEmp);
            addedCount++;
          }
        }

        await saveRhAppData({
          employees,
          attendance: rhData?.attendance || {},
          payrollExtras: rhData?.payrollExtras || {},
          visibleSundays: rhData?.visibleSundays || []
        });

        resolve(addedCount);
      } catch (err: any) {
        reject(err);
      }
    };
    reader.readAsText(file);
  });
}
