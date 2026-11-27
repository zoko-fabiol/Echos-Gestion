import React, { useState, useEffect } from 'react';
import { AuthProvider, useAuth, TabId } from './context/AuthContext';
import { Layout } from './components/Layout';
import { ToastContainer, showToast } from './components/ui/Toast';
import { PinLockModal } from './components/PinLockModal';
import { PinVerifyModal } from './components/PinVerifyModal';
import { PinSetupModal } from './components/PinSetupModal';
import { AccountSelectorModal } from './components/AccountSelectorModal';
import { useAppSetting } from './hooks/useFirestore';
import { THEME_COLOR_KEY, DEFAULT_THEME_COLOR } from './config/constants';
import { Product } from './types/database';
import { getCollectionDocs, setDocument, deleteDocument, getRhAppData, saveRhAppData } from './services/firestoreService';
import { initializeGemini } from './services/geminiService';
import { useRealtimePushNotifications } from './services/notificationService';
import { useExports } from './hooks/useExports';
import jsPDF from 'jspdf';
import 'jspdf-autotable';
import { addPDFHeader, addPDFFooter, tableHeadStyles } from './utils/exportHelpers';

// --- PAGE COMPONENTS ---
import { Login } from './pages/Login';
import { DashboardRH } from './pages/DashboardRH';
import { Employees } from './pages/Employees';
import { Attendance } from './pages/Attendance';
import { Salaires } from './pages/Salaires';
import { Catalogue } from './pages/Catalogue';
import { Caisse } from './pages/Caisse';
import { Stock } from './pages/Stock';
import { Transactions } from './pages/Transactions';
import { ProductionPage } from './pages/Production';
import { Comptes } from './pages/Comptes';
import { SettingsPage } from './pages/Settings';
import { AICopilotChat } from './components/AICopilotChat';
import { CommandPalette } from './components/CommandPalette';
import PWAInstallPrompt from './components/PWAInstallPrompt';

import { App as CapApp } from '@capacitor/app';

const AppContent: React.FC = () => {
  const { 
    isLoggedIn, emailVerificationRequired, hasAccess, authLoading,
    savedProfiles, showAccountSelector, setShowAccountSelector, logout, currentUser
  } = useAuth();
  const [forceLoginView, setForceLoginView] = useState(false);

  // Notifications push temps réel (Desktop Windows / Web)
  useRealtimePushNotifications({
    isLoggedIn,
    userEmail: currentUser?.email,
    hasAccess
  });
  const [activeTab, setActiveTab] = useState<TabId>('dashboard');
  const [cart, setCart] = useState<(Product & { qty: number })[]>([]);
  const [showCommandPalette, setShowCommandPalette] = useState(false);

  // Global keyboard shortcut for Command Palette (Ctrl+K or Cmd+K)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowCommandPalette(prev => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const cartCount = cart.reduce((sum, item) => sum + (item.qty || 0), 0);
  const cartTotal = cart.reduce((sum, item) => sum + ((item.salePrice || 0) * (item.qty || 0)), 0);

  const { 
    exportAttendancePDF, exportAttendanceXLSX,
    exportPersonnelPDF, exportPersonnelXLSX,
    exportInventoryPDF, exportInventoryXLSX,
    exportExpensesPDF, exportExpensesXLSX,
    exportHistoryPDF, exportHistoryXLSX,
    exportProductionPDF, exportProductionXLSX,
    exportRawMaterialPDF, exportRawMaterialXLSX
  } = useExports();

  // Initialisation silencieuse de Google AI Studio (Gemini) après connexion
  useEffect(() => {
    if (isLoggedIn) {
      initializeGemini();
    }
  }, [isLoggedIn]);

  // Écouteur du bouton retour matériel d'Android (Capacitor & Web)
  useEffect(() => {
    let backListener: any;
    const registerAndroidBack = async () => {
      try {
        backListener = await CapApp.addListener('backButton', () => {
          const customBackEvent = new CustomEvent('android-back-button', { cancelable: true });
          window.dispatchEvent(customBackEvent);

          if (!customBackEvent.defaultPrevented) {
            if (activeTab !== 'dashboard') {
              setActiveTab('dashboard');
            } else {
              CapApp.exitApp();
            }
          }
        });
      } catch (err) {
        // Environnement non-Capacitor
      }
    };

    registerAndroidBack();

    return () => {
      if (backListener && typeof backListener.remove === 'function') {
        backListener.remove();
      }
    };
  }, [activeTab]);

  // Écouteur d'action de l'IA global (Navigation et Impression de fiches)
  useEffect(() => {
    const handleAIAction = async (e: Event) => {
      const { action, args } = (e as CustomEvent).detail || {};
      if (action === 'navigateToTab' && args?.tabId) {
        if (hasAccess(args.tabId, 'view')) {
          setActiveTab(args.tabId);
        }
      } else if (action === 'triggerExport') {
        const { reportType, format = 'pdf', year, month } = args;
        const targetYear = year || new Date().getFullYear();
        const targetMonth = month !== undefined ? (month - 1) : new Date().getMonth();
        
        if (reportType === 'attendance') {
          if (format === 'excel') exportAttendanceXLSX({ year: targetYear, month: targetMonth });
          else exportAttendancePDF({ year: targetYear, month: targetMonth });
        } else if (reportType === 'personnel') {
          if (format === 'excel') exportPersonnelXLSX();
          else exportPersonnelPDF();
        } else if (reportType === 'inventory') {
          if (format === 'excel') exportInventoryXLSX();
          else exportInventoryPDF();
        } else if (reportType === 'expenses') {
          if (format === 'excel') exportExpensesXLSX();
          else exportExpensesPDF();
        } else if (reportType === 'salesHistory') {
          if (format === 'excel') exportHistoryXLSX();
          else exportHistoryPDF();
        } else if (reportType === 'production') {
          if (format === 'excel') exportProductionXLSX();
          else exportProductionPDF();
        } else if (reportType === 'rawMaterials') {
          if (format === 'excel') exportRawMaterialXLSX();
          else exportRawMaterialPDF();
        }
      } else if (action === 'generateCustomReportPDF') {
        try {
          const { title = "DOCUMENT", subtitle = "", sections = [] } = args || {};
          const doc = new jsPDF() as any;
          const safeHeaderTitle = String(title || "DOCUMENT").toUpperCase();
          const startY = addPDFHeader(doc, safeHeaderTitle, subtitle || undefined);
          let currentY = startY;

          const sectionsList = Array.isArray(sections) ? sections : [];
          sectionsList.forEach((sec: any) => {
            if (!sec) return;
            if (currentY > 260) {
              doc.addPage();
              currentY = 20;
            }

            const secTitle = sec.sectionTitle || sec.title || sec.heading || '';
            if (secTitle) {
              doc.setFontSize(11);
              doc.setFont('helvetica', 'bold');
              doc.setTextColor(31, 122, 62);
              doc.text(String(secTitle), 15, currentY);
              currentY += 6;
            }

            if (sec.content) {
              doc.setFontSize(8.5);
              doc.setFont('helvetica', 'normal');
              doc.setTextColor(50, 50, 50);
              
              const splitText = doc.splitTextToSize(String(sec.content), 180);
              splitText.forEach((line: string) => {
                if (currentY > 275) {
                  doc.addPage();
                  currentY = 20;
                }
                doc.text(line, 15, currentY);
                currentY += 4.5;
              });
              currentY += 5;
            }

            if (sec.table && Array.isArray(sec.table.body) && sec.table.body.length > 0) {
              doc.autoTable({
                startY: currentY,
                head: Array.isArray(sec.table.head) ? [sec.table.head] : undefined,
                body: sec.table.body,
                theme: 'grid',
                headStyles: tableHeadStyles,
                styles: { fontSize: 8, cellPadding: 2 },
                margin: { left: 15, right: 15 }
              });
              currentY = (doc as any).lastAutoTable?.finalY ? (doc as any).lastAutoTable.finalY + 8 : currentY + 15;
            }
          });

          addPDFFooter(doc);
          const safeFileName = String(title || 'Document')
            .replace(/[/\\?%*:|"<>]/g, '_')
            .replace(/\s+/g, '_');
          const fileName = `${safeFileName}_${new Date().toISOString().split('T')[0]}.pdf`;
          doc.save(fileName);
          showToast(`Document PDF "${title}" téléchargé avec succès !`, 'success');
        } catch (err: any) {
          console.error('[PDF Generator] Erreur lors de la création du document :', err);
          showToast(`Erreur lors de la génération du PDF : ${err?.message || 'Format invalide'}`, 'error');
        }
      } else if (action === 'mergeBackupData') {
        const backup = (window as any).tempUploadedBackupData;
        const targetTables: string[] = args?.targetTables || ['all'];

        if (!backup) {
          showToast("Aucune donnée de sauvegarde en mémoire à fusionner.", 'error');
          return;
        }

        const shouldSync = (tableName: string) => {
          if (targetTables.includes('all') || targetTables.includes('*')) return true;
          return targetTables.some(t => t.toLowerCase() === tableName.toLowerCase() || t.toLowerCase() === tableName.toLowerCase() + 's');
        };

        try {
          let mergedCount = 0;
          let deletedCount = 0;

          // Helper : Clés d'unicité naturelle (Business Keys) pour empêcher TOUT doublon
          const getKeyForTable = (tableName: string, x: any): string => {
            if (!x) return '';
            if (tableName === 'expenses') {
              const d = String(x.date || '').slice(0, 10);
              const desc = String(x.description || '').trim().toLowerCase();
              const amt = Number(x.amount || 0);
              const cat = String(x.category || '').trim().toLowerCase();
              return `exp_${d}_${desc}_${amt}_${cat}`;
            }
            if (tableName === 'inventory') {
              return `inv_${String(x.name || '').trim().toLowerCase()}`;
            }
            if (tableName === 'dailyRecords') {
              const d = String(x.date || '').slice(0, 10);
              const tot = Number(x.total || 0);
              const client = String(x.clientName || '').trim().toLowerCase();
              return `sale_${d}_${tot}_${client}`;
            }
            if (tableName === 'rawMaterials') {
              return `raw_${String(x.name || '').trim().toLowerCase()}`;
            }
            if (tableName === 'productions') {
              const d = String(x.date || '').slice(0, 10);
              const pName = String(x.productName || '').trim().toLowerCase();
              const rName = String(x.rawMaterialName || '').trim().toLowerCase();
              const qty = Number(x.quantity || 0);
              return `prod_${d}_${pName}_${rName}_${qty}`;
            }
            if (tableName === 'clients' || tableName === 'suppliers') {
              return `${tableName}_${String(x.name || '').trim().toLowerCase()}`;
            }
            if (tableName === 'quotes') {
              const d = String(x.date || '').slice(0, 10);
              const tot = Number(x.total || 0);
              const client = String(x.clientName || '').trim().toLowerCase();
              return `quote_${d}_${tot}_${client}`;
            }
            return `id_${x.id}`;
          };

          const syncTableSmart = async (tableName: string, importedItems: any[]) => {
            if (!shouldSync(tableName) || !importedItems || !Array.isArray(importedItems)) return;
            const localItems: any[] = await getCollectionDocs(tableName);

            // Carte des éléments locaux par clé naturelle
            const localKeyMap = new Map<string, any>();
            localItems.forEach(item => {
              const k = getKeyForTable(tableName, item);
              if (k) localKeyMap.set(k, item);
            });

            // Dédoublonnage du fichier d'importation lui-même
            const importedKeyMap = new Map<string, any>();
            importedItems.forEach(item => {
              const k = getKeyForTable(tableName, item);
              if (k && !importedKeyMap.has(k)) {
                importedKeyMap.set(k, item);
              }
            });

            // 1. SUPPRESSION : Tout élément local n'existant pas dans le fichier importé est supprimé
            for (const localItem of localItems) {
              const k = getKeyForTable(tableName, localItem);
              if (k && !importedKeyMap.has(k)) {
                await deleteDocument(tableName, localItem.id);
                deletedCount++;
              }
            }

            // 2. INSERTION / MISE À JOUR
            for (const [key, importedItem] of Array.from(importedKeyMap.entries())) {
              const existingLocal = localKeyMap.get(key);
              const itemToPut = existingLocal ? { ...importedItem, id: existingLocal.id } : importedItem;
              await setDocument(tableName, itemToPut.id, itemToPut);
              mergedCount++;
            }
          };

          if (backup.inventory) await syncTableSmart('inventory', backup.inventory);
          if (backup.dailyRecords) await syncTableSmart('dailyRecords', backup.dailyRecords);
          if (backup.expenses) await syncTableSmart('expenses', backup.expenses);
          if (backup.clients) await syncTableSmart('clients', backup.clients);
          if (backup.suppliers) await syncTableSmart('suppliers', backup.suppliers);
          if (backup.quotes) await syncTableSmart('quotes', backup.quotes);
          if (backup.income) await syncTableSmart('income', backup.income);
          if (backup.productions) await syncTableSmart('productions', backup.productions);
          if (backup.rawMaterials) await syncTableSmart('rawMaterials', backup.rawMaterials);

          // Restauration des Employés / RH si la section RH est ciblée
          if (shouldSync('employees') || shouldSync('rhAppData') || shouldSync('personnel')) {
            const localRH = await getRhAppData();
            const backupRHList = backup.rhAppData || [];
            const backupRH = backupRHList.find((x: any) => x.key === 'rh_app_data')?.value || 
                             (backup.employees || backup.attendance ? backup : null);

            if (backupRH && backupRH.employees) {
              const empMap = new Map<string, any>();
              (backupRH.employees || []).forEach((emp: any) => {
                const k = `${String(emp.prenom || '').trim().toLowerCase()}_${String(emp.nom || '').trim().toLowerCase()}`;
                if (k && !empMap.has(k)) empMap.set(k, emp);
              });
              const cleanEmployees = Array.from(empMap.values());

              const updatedRHValue = {
                employees: cleanEmployees,
                attendance: backupRH.attendance || localRH?.attendance || {},
                attendanceDetails: backupRH.attendanceDetails || localRH?.attendanceDetails || {},
                dailyNotes: backupRH.dailyNotes || localRH?.dailyNotes || {},
                payrollExtras: backupRH.payrollExtras || localRH?.payrollExtras || {},
                visibleSundays: backupRH.visibleSundays || localRH?.visibleSundays || []
              };

              await saveRhAppData(updatedRHValue);
              mergedCount += cleanEmployees.length;
            }
          }

          showToast(`Restauration terminée : ${mergedCount} éléments conservés/restaurés, ${deletedCount} anciens éléments non présents supprimés.`, 'success');
          (window as any).tempUploadedBackupData = null;
        } catch (err: any) {
          console.error(err);
          showToast(`Erreur lors de la restauration : ${err.message}`, 'error');
        }
      }
    };
    window.addEventListener('ai-action', handleAIAction);
    return () => window.removeEventListener('ai-action', handleAIAction);
  }, [
    hasAccess, 
    exportAttendancePDF, exportAttendanceXLSX,
    exportPersonnelPDF, exportPersonnelXLSX,
    exportInventoryPDF, exportInventoryXLSX,
    exportExpensesPDF, exportExpensesXLSX,
    exportHistoryPDF, exportHistoryXLSX,
    exportProductionPDF, exportProductionXLSX,
    exportRawMaterialPDF, exportRawMaterialXLSX
  ]);

  // Dynamic Brand Color & Glassmorphism Injection
  const colorValue = useAppSetting(THEME_COLOR_KEY);
  const glassEnabledValue = useAppSetting('theme_glass_enabled');
  const glassOpacityValue = useAppSetting('theme_glass_opacity');
  
  useEffect(() => {
    const color = colorValue || DEFAULT_THEME_COLOR;
    document.documentElement.style.setProperty('--brand-color', color);
    
    const isGlass = glassEnabledValue === true;
    const opacity = glassOpacityValue ?? 0.15;
    
    if (isGlass) {
      document.documentElement.style.setProperty('--glass-bg', `rgba(255, 255, 255, ${opacity})`);
      document.documentElement.style.setProperty('--glass-border', `rgba(255, 255, 255, 0.25)`);
    } else {
      document.documentElement.style.removeProperty('--glass-bg');
      document.documentElement.style.removeProperty('--glass-border');
    }
  }, [colorValue, glassEnabledValue, glassOpacityValue]);

  // 3. Adjust activeTab if user role changes and they lose access to current tab
  useEffect(() => {
    if (isLoggedIn && !hasAccess(activeTab, 'view')) {
      // Find first available tab
      const availableTabs: TabId[] = [
        'dashboard', 'employes', 'pointage', 'salaires',
        'catalogue', 'caisse', 'stock', 'transactions',
        'production', 'comptes', 'settings'
      ];
      const nextTab = availableTabs.find(tab => hasAccess(tab, 'view'));
      if (nextTab) setActiveTab(nextTab);
    }
  }, [isLoggedIn, hasAccess, activeTab]);

  // 4. Cart handlers
  const addToCart = (product: Product) => {
    setCart(prev => {
      const exists = prev.find(item => item.id === product.id);
      if (exists) {
        return prev.map(item => 
          item.id === product.id 
            ? { ...item, qty: Math.min(item.qty + 1, product.stock) } 
            : item
        );
      }
      return [...prev, { ...product, qty: 1 }];
    });
  };

  const updateCartQty = (id: number, qty: number) => {
    setCart(prev => {
      if (qty <= 0) {
        return prev.filter(item => item.id !== id);
      }
      return prev.map(item => 
        item.id === id ? { ...item, qty } : item
      );
    });
  };

  const removeCartItem = (id: number) => {
    setCart(prev => prev.filter(item => item.id !== id));
  };

  // --- RENDER CONDITIONALS ---

  if (authLoading) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center p-4">
        <div className="w-12 h-12 border-4 border-brand border-t-transparent rounded-full animate-spin mb-4"></div>
        <p className="text-sm font-semibold text-slate-400">Initialisation de la session...</p>
      </div>
    );
  }

  if (!isLoggedIn) {
    if (savedProfiles.length > 0 && !forceLoginView) {
      return (
        <>
          <AccountSelectorModal onAddNewAccount={() => setForceLoginView(true)} />
          <ToastContainer />
        </>
      );
    }

    if (emailVerificationRequired) {
      return (
        <>
          <Login />
          <PinVerifyModal />
          <ToastContainer />
        </>
      );
    }
    return (
      <>
        <Login />
        {savedProfiles.length > 0 && (
          <button
            type="button"
            onClick={() => setForceLoginView(false)}
            className="fixed top-4 right-4 z-50 text-xs px-3.5 py-2 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-semibold shadow-lg transition-all"
          >
            ← Comptes enregistrés ({savedProfiles.length})
          </button>
        )}
        <ToastContainer />
      </>
    );
  }

  const renderActivePage = () => {
    switch (activeTab) {
      case 'dashboard': return <DashboardRH onNavigateToTransactions={() => setActiveTab('transactions')} />;
      case 'employes': return <Employees />;
      case 'pointage': return <Attendance />;
      case 'salaires': return <Salaires />;
      case 'catalogue': return <Catalogue cart={cart} addToCart={addToCart} onNavigateToCaisse={() => setActiveTab('caisse')} />;
      case 'caisse': return <Caisse cart={cart} setCart={setCart} updateCartQty={updateCartQty} removeCartItem={removeCartItem} />;
      case 'stock': return <Stock />;
      case 'transactions': return <Transactions />;
      case 'production': return <ProductionPage />;
      case 'comptes': return <Comptes />;
      case 'settings': return <SettingsPage />;
      default: return <DashboardRH onNavigateToTransactions={() => setActiveTab('transactions')} />;
    }
  };

  return (
    <Layout 
      activeTab={activeTab} 
      setActiveTab={setActiveTab}
      onOpenSearch={() => setShowCommandPalette(true)}
      cartCount={cartCount}
      cartTotal={cartTotal}
    >
      {renderActivePage()}
      
      {/* Absolute Overlays */}
      {showAccountSelector && (
        <AccountSelectorModal onAddNewAccount={() => { setShowAccountSelector(false); logout(); }} />
      )}
      <CommandPalette
        isOpen={showCommandPalette}
        onClose={() => setShowCommandPalette(false)}
        onNavigate={setActiveTab}
        onAddToCart={addToCart}
      />
      <AICopilotChat />
      <PinLockModal />
      <PinVerifyModal />
      <PinSetupModal />
      <ToastContainer />
      <PWAInstallPrompt />
    </Layout>
  );
};

export const App: React.FC = () => {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
};

export default App;
