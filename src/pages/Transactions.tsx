import React, { useState, useMemo } from 'react';
import { useCollection } from '../hooks/useFirestore';
import { Expense, Income, Product, Supplier, Client, DailyRecord, Quote } from '../types/database';
import { setDocument, updateDocument, deleteDocument } from '../services/firestoreService';
import { useAuth } from '../context/AuthContext';
import { 
  CreditCard, Filter, Plus, Edit2, Trash2, 
  Save, TrendingUp, TrendingDown, ArrowRightLeft, 
  Calendar, DollarSign, Eye, Printer, AlertCircle,
  CheckCircle2, Clock
} from 'lucide-react';
import { CATEGORIES_DEPENSES, MONTHS } from '../config/constants';
import { showToast } from '../components/ui/Toast';
import { useExports } from '../hooks/useExports';
import { ExportButton } from '../components/ExportButton';
import { Modal } from '../components/ui/Modal';
import { useBatchMode } from '../hooks/useBatchMode';
import { logAction } from '../services/logService';
import { exportDailyReportPDF } from '../utils/exportPDF';
import { getItemYearAndMonth } from '../utils/exportHelpers';
import { SearchInput } from '../components/ui/SearchInput';
import { matchesSearch } from '../utils/searchHelpers';

// --- TRANSACTIONS COMPTABLES PAGE ---


export const Transactions: React.FC = () => {
  const { hasAccess } = useAuth();
  const [isBatchMode, toggleBatchMode] = useBatchMode();
  
  // Tables
  const expenses = useCollection<Expense>('expenses');
  const incomes = useCollection<Income>('income');
  const products = useCollection<Product>('inventory');
  const suppliers = useCollection<Supplier>('suppliers');
  const clients = useCollection<Client>('clients');
  const dailyRecords = useCollection<DailyRecord>('dailyRecords');
  const quotes = useCollection<Quote>('quotes');

  // Extract unique expense categories dynamically from database (expenses) & default list
  const dbExpenseCategories = useMemo(() => {
    const unique = new Set<string>();
    expenses.forEach(e => {
      if (e.category && e.category.trim()) {
        unique.add(e.category.trim());
      }
    });
    CATEGORIES_DEPENSES.forEach(cat => unique.add(cat));
    return Array.from(unique);
  }, [expenses]);

  // Tabs: 'expense' | 'income' | 'partners'
  const [activeTab, setActiveTab] = useState<'expense' | 'income' | 'partners'>('expense');

  // Search & Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [expenseCatFilter, setExpenseCatFilter] = useState('');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<'all' | 'partial' | 'total'>('all');
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [selectedMonth, setSelectedMonth] = useState<number>(-1); // -1 = All year

  // Modals
  const [showExpenseModal, setShowExpenseModal] = useState(false);
  const [showIncomeModal, setShowIncomeModal] = useState(false);
  const [showPartnerModal, setShowPartnerModal] = useState(false);
  const [selectedExpensePreview, setSelectedExpensePreview] = useState<Expense | null>(null);

  const [expenseMode, setExpenseMode] = useState<'create' | 'edit'>('create');
  const [incomeMode, setIncomeMode] = useState<'create' | 'edit'>('create');
  const [partnerMode, setPartnerMode] = useState<'create' | 'edit'>('create');
  
  const [selectedExpense, setSelectedExpense] = useState<Expense | null>(null);
  const [selectedIncome, setSelectedIncome] = useState<Income | null>(null);
  const [selectedPartner, setSelectedPartner] = useState<{ id: string; name: string; contact?: string; phone?: string; type: 'client' | 'supplier' } | null>(null);

  // Form Fields - Partner
  const [partnerName, setPartnerName] = useState('');
  const [partnerType, setPartnerType] = useState<'client' | 'supplier'>('client');
  const [partnerContact, setPartnerContact] = useState('');
  const [partnerPhone, setPartnerPhone] = useState('');

  // Form Fields - Expense
  const [expDate, setExpDate] = useState(new Date().toISOString().split('T')[0]);
  const [expAmount, setExpAmount] = useState<number | string>('');
  const [expCategory, setExpCategory] = useState('');
  const [expDesc, setExpDesc] = useState('');
  const [expType, setExpType] = useState<'general' | 'purchase'>('general');
  const [expProdName, setExpProdName] = useState('');
  const [expSupplier, setExpSupplier] = useState('');
  const [expTransportCost, setExpTransportCost] = useState<number | string>('');
  const [expLossPercent, setExpLossPercent] = useState<number | string>('');
  const [expPaymentType, setExpPaymentType] = useState<'total' | 'partial'>('total');
  const [expPaidAmount, setExpPaidAmount] = useState<number | string>('');

  // Form Fields - Income
  const [incDate, setIncDate] = useState(new Date().toISOString().split('T')[0]);
  const [incAmount, setIncAmount] = useState<number | string>('');
  const [incReceivedBy, setIncReceivedBy] = useState('');
  const [incSource, setIncSource] = useState('');
  const [incDesc, setIncDesc] = useState('');

  // --- DERIVED METRICS ---

  const getExpenseRemaining = (e: Expense): number => {
    if (e.remainingAmount !== undefined && e.remainingAmount !== null && Number(e.remainingAmount) > 0) {
      return Number(e.remainingAmount);
    }
    if (e.paymentType === 'partial') {
      const paid = Number(e.paidAmount) || 0;
      return Math.max(0, (Number(e.amount) || 0) - paid);
    }
    return 0;
  };

  const metrics = useMemo(() => {
    // Filter strictly by selectedYear and selectedMonth
    const filterByDate = (dateStr: string) => {
      const parsed = getItemYearAndMonth(dateStr);
      if (!parsed) return false;
      const yearMatch = parsed.year === selectedYear;
      const monthMatch = selectedMonth === -1 ? true : parsed.month === selectedMonth;
      return yearMatch && monthMatch;
    };

    const yearExpenses = expenses.filter(e => filterByDate(e.date));
    const yearIncomes = incomes.filter(i => filterByDate(i.date));
    const yearSales = dailyRecords.filter(r => filterByDate(r.date));

    const totalExp = yearExpenses.reduce((sum, e) => sum + (e.amount || 0), 0);
    const totalInc = yearIncomes.reduce((sum, i) => sum + (i.amount || 0), 0);
    const totalSales = yearSales.reduce((sum, r) => sum + (r.total || 0), 0);

    const totalRentrees = totalSales + totalInc;

    // Calcul des dettes (restes à payer sur les dépenses)
    const periodDettes = yearExpenses.reduce((sum, e) => sum + getExpenseRemaining(e), 0);
    const periodUnpaidCount = yearExpenses.filter(e => getExpenseRemaining(e) > 0).length;

    // Cumul de toutes les dettes globales (hors filtre de date)
    const allTimeDettes = expenses.reduce((sum, e) => sum + getExpenseRemaining(e), 0);
    const allTimeUnpaidCount = expenses.filter(e => getExpenseRemaining(e) > 0).length;

    return {
      expensesList: yearExpenses,
      incomesList: yearIncomes,
      salesList: yearSales,
      totalExpenses: totalExp,
      totalIncome: totalRentrees,
      netProfit: totalRentrees - totalExp,
      totalDettes: periodDettes,
      unpaidCount: periodUnpaidCount,
      allTimeDettes,
      allTimeUnpaidCount
    };
  }, [expenses, incomes, dailyRecords, selectedYear, selectedMonth]);

  // --- FILTERED AND SEARCHED LISTS ---

  const filteredExpenses = useMemo(() => {
    return metrics.expensesList.filter(e => {
      const matchSearch = 
        matchesSearch(e.description, searchTerm) ||
        matchesSearch(e.category, searchTerm) ||
        matchesSearch(e.supplier, searchTerm);
      
      const matchCat = expenseCatFilter ? e.category === expenseCatFilter : true;
      
      const debt = getExpenseRemaining(e);
      const matchPayment = 
        paymentStatusFilter === 'all' ? true :
        paymentStatusFilter === 'partial' ? debt > 0 :
        debt === 0;

      return matchSearch && matchCat && matchPayment;
    });
  }, [metrics.expensesList, searchTerm, expenseCatFilter, paymentStatusFilter]);

  const filteredIncomes = useMemo(() => {
    return metrics.incomesList.filter(i => {
      return (
        matchesSearch(i.description, searchTerm) ||
        matchesSearch(i.receivedBy, searchTerm) ||
        matchesSearch(i.source, searchTerm)
      );
    });
  }, [metrics.incomesList, searchTerm]);

  // --- CRUD OPERATIONS EXPENSES ---

  const openAddExpense = () => {
    if (!hasAccess('transactions', 'add')) {
      showToast('Opération non autorisée en lecture seule.', 'error');
      return;
    }
    setExpenseMode('create');
    setSelectedExpense(null);
    setExpDate(new Date().toISOString().split('T')[0]);
    setExpAmount('');
    setExpCategory('');
    setExpDesc('');
    setExpType('general');
    setExpProdName('');
    setExpSupplier('');
    setExpTransportCost('');
    setExpLossPercent('');
    setExpPaymentType('total');
    setExpPaidAmount('');
    setShowExpenseModal(true);
  };

  const openEditExpense = (e: Expense) => {
    if (!hasAccess('transactions', 'edit')) {
      showToast('Opération non autorisée en lecture seule.', 'error');
      return;
    }
    setExpenseMode('edit');
    setSelectedExpense(e);
    setExpDate(new Date(e.date).toISOString().split('T')[0]);
    setExpAmount(e.amount);
    setExpCategory(e.category);
    setExpDesc(e.description);
    setExpType(e.type || 'general');
    setExpProdName(e.productName || '');
    setExpSupplier(e.supplier || '');
    setExpTransportCost(e.transportCost || 0);
    setExpLossPercent(e.lossPercentage || 0);
    setExpPaymentType(e.paymentType || 'total');
    setExpPaidAmount(e.paidAmount || e.amount);
    setShowExpenseModal(true);
  };

  const saveExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!expDate || Number(expAmount) <= 0) {
      showToast('Veuillez renseigner une date et un montant valide.', 'warning');
      return;
    }

    try {
      const totalAmount = Number(expAmount);
      const paid = expPaymentType === 'total' ? totalAmount : Number(expPaidAmount);
      const remaining = totalAmount - paid;

      const payload: Expense = {
        id: expenseMode === 'edit' && selectedExpense ? selectedExpense.id : Date.now(),
        date: new Date(expDate + 'T12:00:00').toISOString(),
        amount: totalAmount,
        category: expCategory,
        description: expDesc.trim(),
        type: expType,
        productName: expType === 'purchase' ? expProdName : undefined,
        supplier: expType === 'purchase' ? expSupplier : undefined,
        transportCost: expType === 'purchase' ? Number(expTransportCost) : undefined,
        lossPercentage: expType === 'purchase' ? Number(expLossPercent) : undefined,
        paymentType: expPaymentType,
        paidAmount: paid,
        remainingAmount: remaining
      };

      // If purchase of raw material, automatically update raw materials logs / stock
      if (expCategory === 'Matières Premières' && expType === 'purchase' && expProdName) {
        const arrivedSacks = Number(expAmount) / 5000;
        const p = products.find(prod => prod.name.toUpperCase() === expProdName.toUpperCase());
        if (p) {
          await updateDocument('inventory', p.id, { stock: p.stock + arrivedSacks });
        }
        
        const rawMatId = Date.now() + 1;
        await setDocument('rawMaterials', rawMatId, {
          id: rawMatId,
          date: payload.date,
          productName: expProdName,
          arrivedQty: arrivedSacks,
          outQty: 0,
          finalStock: p ? p.stock + arrivedSacks : arrivedSacks,
          description: `Achat Matière Première : ${expDesc}`
        });
      }

      await setDocument('expenses', payload.id, payload);

      if (expenseMode === 'edit') {
        await logAction('update', 'expenses', `Dépense modifiée : ${payload.amount.toLocaleString()} F (${payload.category}) - ${payload.description}`, payload.id);
      } else {
        await logAction('create', 'expenses', `Nouvelle dépense créée : ${payload.amount.toLocaleString()} F (${payload.category}) - ${payload.description}`, payload.id);
      }

      if (expenseMode === 'create' && isBatchMode) {
        showToast('Dépense enregistrée (Saisie à la chaîne).', 'success');
        setExpAmount(0);
        setExpPaidAmount(0);
        setExpDesc('');
        setExpSupplier('');
        setExpProdName('');
        setTimeout(() => {
          const el = document.getElementById('expense-amount') as HTMLInputElement;
          if (el) {
            el.focus();
            el.select();
          }
        }, 100);
      } else {
        showToast(expenseMode === 'edit' ? 'Dépense modifiée avec succès.' : 'Dépense enregistrée.', 'success');
        setShowExpenseModal(false);
      }
    } catch (err: any) {
      console.error('Error saving expense:', err);
      showToast(err.message || 'Échec de l\'enregistrement de la dépense.', 'error');
    }
  };

  const deleteExpense = async (id: number) => {
    if (!hasAccess('transactions', 'delete')) {
      showToast('Opération non autorisée.', 'error');
      return;
    }
    if (confirm('Voulez-vous supprimer cette dépense ?')) {
      const exp = expenses.find(e => e.id === id);
      await deleteDocument('expenses', id);
      await logAction('delete', 'expenses', `Dépense de ${exp?.amount?.toLocaleString() || ''} F (${exp?.category || ''}) supprimée`, id);
      showToast('Dépense supprimée.', 'success');
    }
  };

  // --- CRUD OPERATIONS INCOME ---

  const openAddIncome = () => {
    if (!hasAccess('transactions', 'add')) {
      showToast('Opération non autorisée en lecture seule.', 'error');
      return;
    }
    setIncomeMode('create');
    setSelectedIncome(null);
    setIncDate(new Date().toISOString().split('T')[0]);
    setIncAmount('');
    setIncReceivedBy('');
    setIncSource('');
    setIncDesc('');
    setShowIncomeModal(true);
  };

  const openEditIncome = (i: Income) => {
    if (!hasAccess('transactions', 'edit')) {
      showToast('Opération non autorisée en lecture seule.', 'error');
      return;
    }
    setIncomeMode('edit');
    setSelectedIncome(i);
    setIncDate(new Date(i.date).toISOString().split('T')[0]);
    setIncAmount(i.amount);
    setIncReceivedBy(i.receivedBy);
    setIncSource(i.source || '');
    setIncDesc(i.description || '');
    setShowIncomeModal(true);
  };

  const saveIncome = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!incDate || Number(incAmount) <= 0 || !incReceivedBy) {
      showToast('Champs requis invalides.', 'warning');
      return;
    }

    const payload: Income = {
      id: incomeMode === 'edit' && selectedIncome ? selectedIncome.id : Date.now(),
      date: new Date(incDate + 'T12:00:00').toISOString(),
      amount: Number(incAmount),
      receivedBy: incReceivedBy.trim(),
      source: incSource.trim(),
      description: incDesc.trim()
    };

    await setDocument('income', payload.id, payload);

    if (incomeMode === 'edit') {
      await logAction('update', 'income', `Revenu additionnel modifié : ${payload.amount.toLocaleString()} F (${payload.source || payload.receivedBy}) - ${payload.description || ''}`, payload.id);
    } else {
      await logAction('create', 'income', `Nouveau revenu additionnel enregistré : ${payload.amount.toLocaleString()} F (${payload.source || payload.receivedBy}) - ${payload.description || ''}`, payload.id);
    }

    if (incomeMode === 'create' && isBatchMode) {
      showToast('Rentrée d\'argent enregistrée (Saisie à la chaîne).', 'success');
      setIncAmount(0);
      setIncDesc('');
      setTimeout(() => {
        const el = document.getElementById('income-amount') as HTMLInputElement;
        if (el) {
          el.focus();
          el.select();
        }
      }, 100);
    } else {
      showToast('Rentré d\'argent enregistrée.', 'success');
      setShowIncomeModal(false);
    }
  };

  const deleteIncome = async (id: number) => {
    if (!hasAccess('transactions', 'delete')) {
      showToast('Opération non autorisée.', 'error');
      return;
    }
    if (confirm('Voulez-vous supprimer cette rentrée d\'argent ?')) {
      const inc = incomes.find(i => i.id === id);
      await deleteDocument('income', id);
      await logAction('delete', 'income', `Revenu additionnel de ${inc?.amount?.toLocaleString() || ''} F supprimé`, id);
      showToast('Rentrée d\'argent supprimée.', 'success');
    }
  };

  // --- CRUD OPERATIONS PARTNERS (CLIENTS & FOURNISSEURS) ---

  const openAddPartner = () => {
    setPartnerMode('create');
    setSelectedPartner(null);
    setPartnerName('');
    setPartnerType('client');
    setPartnerContact('');
    setPartnerPhone('');
    setShowPartnerModal(true);
  };

  const openEditClientSupplier = (p: { id: string; name: string; contact?: string; phone?: string; type: 'client' | 'supplier' }, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setPartnerMode('edit');
    setSelectedPartner(p);
    setPartnerName(p.name);
    setPartnerType(p.type);
    setPartnerContact(p.contact || '');
    setPartnerPhone(p.phone || '');
    setShowPartnerModal(true);
  };

  const savePartner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partnerName.trim()) {
      showToast('Nom du partenaire requis.', 'warning');
      return;
    }
    const id = partnerMode === 'edit' && selectedPartner ? selectedPartner.id : `partner_${Date.now()}`;
    const payload = {
      id,
      name: partnerName.trim(),
      contact: partnerContact.trim(),
      phone: partnerPhone.trim()
    };

    if (partnerType === 'client') {
      await setDocument('clients', id, payload);
    } else {
      await setDocument('suppliers', id, payload);
    }

    showToast(`Partenaire ${partnerType === 'client' ? 'Client' : 'Fournisseur'} sauvegardé.`, 'success');

    if (partnerMode === 'create' && isBatchMode) {
      setPartnerName('');
      setPartnerContact('');
      setPartnerPhone('');
      setTimeout(() => {
        const el = document.getElementById('partner-name') as HTMLInputElement;
        if (el) el.focus();
      }, 100);
    } else {
      setShowPartnerModal(false);
    }
  };

  const deleteClientSupplier = async (id: string, type: 'client' | 'supplier', e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!hasAccess('transactions', 'delete')) {
      showToast('Opération non autorisée.', 'error');
      return;
    }
    if (confirm(`Voulez-vous supprimer ce ${type === 'client' ? 'client' : 'fournisseur'} ?`)) {
      if (type === 'client') {
        await deleteDocument('clients', id);
      } else {
        await deleteDocument('suppliers', id);
      }
      showToast('Partenaire supprimé.', 'success');
    }
  };

  const { 
    exportExpensesPDF, exportExpensesXLSX,
    exportIncomeHistoryPDF, exportIncomeXLSX
  } = useExports();

  return (
    <div className="flex flex-col gap-6 animate-fade-scale">
      
      {/* 1. Header Toolbar Filters */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/60 dark:border-slate-800/80 p-3 sm:p-4 rounded-2xl shadow-sm flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
          <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-950 p-1 rounded-xl border border-slate-200/80 dark:border-slate-800">
            <Calendar className="w-3.5 h-3.5 text-brand ml-2 flex-shrink-0" />
            <select
              value={selectedMonth}
              onChange={e => setSelectedMonth(Number(e.target.value))}
              className="bg-transparent border-0 py-1.5 px-2 text-xs font-bold text-slate-700 dark:text-slate-200 focus:outline-none cursor-pointer"
            >
              <option value={-1} className="dark:bg-slate-900">Toute l'année</option>
              {MONTHS.map((m, idx) => (
                <option key={idx} value={idx} className="dark:bg-slate-900">{m}</option>
              ))}
            </select>
            <div className="h-4 w-[1px] bg-slate-200 dark:bg-slate-800" />
            <select
              value={selectedYear}
              onChange={e => setSelectedYear(Number(e.target.value))}
              className="bg-transparent border-0 py-1.5 px-2 text-xs font-bold text-slate-700 dark:text-slate-200 focus:outline-none cursor-pointer"
            >
              {[2025, 2026, 2027].map(y => <option key={y} value={y} className="dark:bg-slate-900">{y}</option>)}
            </select>
          </div>

          <SearchInput
            value={searchTerm}
            onChange={setSearchTerm}
            placeholder="Rechercher..."
            className="w-44 sm:w-56"
          />

          {activeTab === 'expense' && (
            <div className="flex items-center gap-2">
              <select
                value={expenseCatFilter}
                onChange={e => setExpenseCatFilter(e.target.value)}
                className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-xs font-bold focus:outline-none text-slate-700 dark:text-slate-200 cursor-pointer shadow-sm max-w-[150px] truncate"
              >
                <option value="" className="dark:bg-slate-900">Toutes catégories</option>
                {dbExpenseCategories.map(cat => <option key={cat} value={cat} className="dark:bg-slate-900">{cat}</option>)}
              </select>

              <div className="relative flex items-center">
                <div className="absolute left-2.5 pointer-events-none">
                  {paymentStatusFilter === 'partial' ? (
                    <AlertCircle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  ) : paymentStatusFilter === 'total' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Filter className="w-3.5 h-3.5 text-slate-400" />
                  )}
                </div>
                <select
                  value={paymentStatusFilter}
                  onChange={e => setPaymentStatusFilter(e.target.value as any)}
                  className={`pl-8 pr-3 py-2 border rounded-xl text-xs font-bold focus:outline-none transition-all cursor-pointer shadow-sm ${
                    paymentStatusFilter === 'partial'
                      ? 'bg-amber-500/15 border-amber-500 text-amber-700 dark:text-amber-300'
                      : paymentStatusFilter === 'total'
                      ? 'bg-emerald-500/15 border-emerald-500 text-emerald-700 dark:text-emerald-300'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <option value="all" className="dark:bg-slate-900">Tous règlements</option>
                  <option value="partial" className="dark:bg-slate-900">Dettes ({metrics.unpaidCount})</option>
                  <option value="total" className="dark:bg-slate-900">Payé totalement</option>
                </select>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 flex-shrink-0">
          <ExportButton
            onPDF={() => {
              if (activeTab === 'expense') {
                exportExpensesPDF(selectedMonth === -1 ? 'all' : 'month');
              } else {
                exportIncomeHistoryPDF(selectedMonth === -1 ? 'all' : 'month');
              }
            }}
            onXLSX={() => {
              if (activeTab === 'expense') {
                exportExpensesXLSX(selectedMonth === -1 ? 'all' : 'month');
              } else {
                exportIncomeXLSX(selectedMonth === -1 ? 'all' : 'month');
              }
            }}
          />
          
          <button
            onClick={activeTab === 'expense' ? openAddExpense : activeTab === 'income' ? openAddIncome : openAddPartner}
            className="btn-primary py-2 px-3.5 text-xs sm:text-sm font-semibold flex items-center gap-1.5 rounded-xl shadow-sm"
          >
            <Plus className="w-4 h-4" />
            <span>Ajouter</span>
          </button>
        </div>

      </div>

      {/* 2. Solde Card Totals */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* Total Rentrées */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/80 p-5 rounded-2xl flex items-center justify-between shadow-sm">
          <div>
            <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block mb-1">Total Rentrées</span>
            <span className="text-xl sm:text-2xl font-extrabold text-emerald-600 font-sans block">+{metrics.totalIncome.toLocaleString()} F</span>
          </div>
          <div className="p-3.5 bg-emerald-500/10 text-emerald-600 rounded-2xl border border-emerald-500/20">
            <TrendingUp className="w-6 h-6" />
          </div>
        </div>

        {/* Total Dépenses */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/80 p-5 rounded-2xl flex items-center justify-between shadow-sm">
          <div>
            <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block mb-1">Total Dépenses</span>
            <span className="text-xl sm:text-2xl font-extrabold text-red-500 font-sans block">-{metrics.totalExpenses.toLocaleString()} F</span>
          </div>
          <div className="p-3.5 bg-red-500/10 text-red-600 rounded-2xl border border-red-500/20">
            <TrendingDown className="w-6 h-6" />
          </div>
        </div>

        {/* Solde Net Exercice */}
        <div className={`border p-5 rounded-2xl flex items-center justify-between shadow-sm ${
          metrics.netProfit >= 0 
            ? 'bg-brand/5 border-brand/20 text-brand dark:bg-emerald-950/20 dark:border-emerald-900/30 dark:text-emerald-400' 
            : 'bg-red-50 border-red-200 text-red-700 dark:bg-red-950/20 dark:border-red-900/30'
        }`}>
          <div>
            <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block mb-1">Solde Net Exercice</span>
            <span className="text-xl sm:text-2xl font-extrabold font-sans block">
              {metrics.netProfit >= 0 ? '+' : ''}{metrics.netProfit.toLocaleString()} F
            </span>
          </div>
          <div className={`p-3.5 rounded-2xl border ${
            metrics.netProfit >= 0 
              ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-600' 
              : 'bg-red-500/10 border-red-500/20 text-red-600'
          }`}>
            <ArrowRightLeft className="w-6 h-6" />
          </div>
        </div>

        {/* Total Dettes / Reste à Payer */}
        <div 
          onClick={() => {
            setActiveTab('expense');
            setPaymentStatusFilter(prev => prev === 'partial' ? 'all' : 'partial');
          }}
          className={`border p-5 rounded-2xl flex items-center justify-between shadow-sm cursor-pointer transition-all hover:scale-[1.01] ${
            paymentStatusFilter === 'partial' && activeTab === 'expense'
              ? 'bg-amber-500/10 border-amber-500 ring-2 ring-amber-500/20 dark:bg-amber-950/30 dark:border-amber-500'
              : 'bg-white dark:bg-slate-900 border-slate-200/50 dark:border-slate-800/80 hover:border-amber-300 dark:hover:border-amber-800'
          }`}
          title="Cliquer pour filtrer les dépenses avec dettes / restes dus"
        >
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block">Total Dettes</span>
              {metrics.unpaidCount > 0 && (
                <span className="px-1.5 py-0.5 bg-amber-500/15 text-amber-700 dark:text-amber-400 text-3xs font-black rounded-full">
                  {metrics.unpaidCount} en cours
                </span>
              )}
            </div>
            <span className="text-xl sm:text-2xl font-extrabold text-amber-600 dark:text-amber-500 font-sans block">
              {metrics.totalDettes > 0 ? `-${metrics.totalDettes.toLocaleString()} F` : '0 F'}
            </span>
            <span className="text-3xs text-slate-400 dark:text-slate-500 block mt-0.5">
              {metrics.unpaidCount > 0 
                ? `${metrics.unpaidCount} facture(s) avec solde dû • Filtrer →` 
                : 'Aucune dette en attente'}
            </span>
          </div>
          <div className="p-3.5 bg-amber-500/10 text-amber-600 dark:text-amber-400 rounded-2xl border border-amber-500/20">
            <AlertCircle className="w-6 h-6" />
          </div>
        </div>
      </div>

      {/* 3. Tab navigation bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/80 rounded-2xl shadow-sm overflow-hidden flex flex-col">
        <div className="flex border-b border-slate-100 dark:border-slate-800 px-6">
          <button
            onClick={() => { setActiveTab('expense'); setSearchTerm(''); }}
            className={`py-4 px-6 text-sm font-bold border-b-2 transition-all ${
              activeTab === 'expense' 
                ? 'border-brand text-brand' 
                : 'border-transparent text-slate-400 hover:text-slate-600'
            }`}
          >
            Fiche des Dépenses
          </button>
          <button
            onClick={() => { setActiveTab('income'); setSearchTerm(''); }}
            className={`py-4 px-6 text-sm font-bold border-b-2 transition-all ${
              activeTab === 'income' 
                ? 'border-brand text-brand' 
                : 'border-transparent text-slate-400 hover:text-slate-600'
            }`}
          >
            Fiche des Rentrées d'argent
          </button>
          <button
            onClick={() => { setActiveTab('partners'); setSearchTerm(''); }}
            className={`py-4 px-6 text-sm font-bold border-b-2 transition-all ${
              activeTab === 'partners' 
                ? 'border-brand text-brand' 
                : 'border-transparent text-slate-400 hover:text-slate-600'
            }`}
          >
            Clients & Fournisseurs (Partenaires)
          </button>
        </div>

        {/* Active Debt Filter Banner */}
        {activeTab === 'expense' && paymentStatusFilter === 'partial' && (
          <div className="px-6 py-2.5 bg-amber-500/10 border-b border-amber-500/20 flex items-center justify-between text-xs text-amber-700 dark:text-amber-300 font-medium">
            <span className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600" />
              <span>Affichage filtré : <strong>Dépenses avec restes à payer ({filteredExpenses.length})</strong> • Cumul dû : <strong>{metrics.totalDettes.toLocaleString()} F</strong></span>
            </span>
            <button 
              onClick={() => setPaymentStatusFilter('all')}
              className="text-amber-800 dark:text-amber-200 underline font-bold hover:text-amber-900 cursor-pointer"
            >
              Afficher toutes les dépenses
            </button>
          </div>
        )}

        {/* 4. Display Table / Cards */}
        {activeTab === 'expense' ? (
          /* EXPENSES TABLE */
          <div className="overflow-x-auto max-h-[600px] overflow-y-auto">
            <table className="w-full min-w-[700px] border-collapse">
              <thead className="sticky top-0 z-10">
                <tr className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shadow-2xs">
                  <th className="table-header">Date</th>
                  <th className="table-header text-center">Catégorie</th>
                  <th className="table-header">Description</th>
                  <th className="table-header text-center">Paiement</th>
                  <th className="table-header text-right">Montant</th>
                  <th className="table-header text-center">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredExpenses.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-sm italic text-slate-400">
                      {paymentStatusFilter === 'partial'
                        ? 'Aucune dette ou reste à payer enregistré sur cette période.'
                        : 'Aucune dépense enregistrée pour cette période.'}
                    </td>
                  </tr>
                ) : (
                  filteredExpenses.sort((a,b) => new Date(b.date).getTime() - new Date(a.date).getTime()).map(exp => (
                    <tr key={exp.id} className="table-row">
                      <td className="table-cell font-mono text-xs">
                        {new Date(exp.date).toLocaleDateString('fr-FR')}
                      </td>
                      <td className="table-cell text-center">
                        <span className="px-2 py-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg text-2xs font-bold text-slate-600 dark:text-slate-400">
                          {exp.category}
                        </span>
                      </td>
                      <td className="table-cell font-medium max-w-[200px] truncate" title={exp.description}>
                        {exp.description}
                      </td>
                      <td className="table-cell text-center">
                        {exp.paymentType === 'partial' ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-amber-500/10 text-amber-600 dark:text-amber-400 text-3xs font-extrabold uppercase rounded-full border border-amber-500/20">
                            <Clock className="w-3 h-3 flex-shrink-0" />
                            <span>Reste: {exp.remainingAmount?.toLocaleString()} F</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-3xs font-extrabold uppercase rounded-full border border-emerald-500/20">
                            <CheckCircle2 className="w-3 h-3 flex-shrink-0" />
                            <span>Payé Total</span>
                          </span>
                        )}
                      </td>
                      <td className="table-cell text-right font-mono font-bold text-slate-700 dark:text-slate-300">
                        {exp.amount.toLocaleString()} F
                      </td>
                      <td className="table-cell text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            onClick={(e) => { e.stopPropagation(); setSelectedExpensePreview(exp); }}
                            className="p-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-brand transition-colors cursor-pointer"
                            title="Aperçu Facture / Justificatif"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            onClick={(e) => { e.stopPropagation(); openEditExpense(exp); }}
                            className="p-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-amber-600 transition-colors cursor-pointer"
                            title="Modifier la dépense"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button
                            onClick={(e) => { e.stopPropagation(); deleteExpense(exp.id); }}
                            className="p-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-red-500 transition-colors cursor-pointer"
                            title="Supprimer la dépense"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : activeTab === 'income' ? (
          /* INCOME TABLE */
          <div className="overflow-x-auto max-h-[600px] overflow-y-auto">
            <table className="w-full min-w-[700px] border-collapse">
              <thead className="sticky top-0 z-10">
                <tr className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shadow-2xs">
                  <th className="table-header">Date</th>
                  <th className="table-header">Reçu par</th>
                  <th className="table-header">Source / Provenance</th>
                  <th className="table-header">Description / Notes</th>
                  <th className="table-header text-right">Montant</th>
                  <th className="table-header text-center">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredIncomes.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-sm italic text-slate-400">
                      Aucune rentrée d'argent enregistrée pour cette période.
                    </td>
                  </tr>
                ) : (
                  filteredIncomes.sort((a,b) => new Date(b.date).getTime() - new Date(a.date).getTime()).map(inc => (
                    <tr key={inc.id} className="table-row">
                      <td className="table-cell font-mono text-xs">
                        {new Date(inc.date).toLocaleDateString('fr-FR')}
                      </td>
                      <td className="table-cell font-semibold">{inc.receivedBy}</td>
                      <td className="table-cell font-medium">{inc.source || '-'}</td>
                      <td className="table-cell text-xs text-slate-500 max-w-[200px] truncate" title={inc.description}>
                        {inc.description || '-'}
                      </td>
                      <td className="table-cell text-right font-mono font-bold text-brand">
                        {inc.amount.toLocaleString()} F
                      </td>
                      <td className="table-cell text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            onClick={(e) => { e.stopPropagation(); openEditIncome(inc); }}
                            className="p-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-brand transition-colors cursor-pointer"
                            title="Modifier l'entrée d'argent"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button
                            onClick={(e) => { e.stopPropagation(); deleteIncome(inc.id); }}
                            className="p-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-red-500 transition-colors cursor-pointer"
                            title="Supprimer l'entrée d'argent"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
          /* PARTNERS (CLIENTS & FOURNISSEURS) TABLE */
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px]">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-900 border-b border-slate-100 dark:border-slate-800">
                  <th className="table-header">Nom du Partenaire</th>
                  <th className="table-header text-center">Type</th>
                  <th className="table-header">Contact / Représentant</th>
                  <th className="table-header">Téléphone</th>
                  <th className="table-header text-center">Actions</th>
                </tr>
              </thead>
              <tbody>
                {(() => {
                  const allPartners = [
                    ...clients.map(c => ({ ...c, type: 'client' as const })),
                    ...suppliers.map(s => ({ ...s, type: 'supplier' as const }))
                  ].filter(p => p.name.toLowerCase().includes(searchTerm.toLowerCase()) || (p.contact || '').toLowerCase().includes(searchTerm.toLowerCase()));

                  if (allPartners.length === 0) {
                    return (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-sm italic text-slate-400">
                          Aucun partenaire (client ou fournisseur) trouvé.
                        </td>
                      </tr>
                    );
                  }

                  return allPartners.map(p => (
                    <tr key={`${p.type}-${p.id}`} className="table-row">
                      <td className="table-cell font-bold text-slate-800 dark:text-slate-100">{p.name}</td>
                      <td className="table-cell text-center">
                        <span className={`px-2.5 py-1 rounded-full text-2xs font-extrabold uppercase ${
                          p.type === 'client' 
                            ? 'bg-blue-500/10 text-blue-600' 
                            : 'bg-amber-500/10 text-amber-600'
                        }`}>
                          {p.type === 'client' ? 'Client' : 'Fournisseur'}
                        </span>
                      </td>
                      <td className="table-cell font-medium text-slate-600 dark:text-slate-300">{p.contact || '-'}</td>
                      <td className="table-cell font-mono text-xs text-slate-700 dark:text-slate-300">{p.phone || '-'}</td>
                      <td className="table-cell text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            onClick={(e) => openEditClientSupplier(p, e)}
                            className="p-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-brand transition-colors cursor-pointer"
                            title="Modifier le partenaire"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button
                            onClick={(e) => deleteClientSupplier(p.id, p.type, e)}
                            className="p-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-red-500 transition-colors cursor-pointer"
                            title="Supprimer le partenaire"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ));
                })()}
              </tbody>
            </table>
          </div>
        )}

      </div>

      {/* CRUD MODAL FOR EXPENSE */}
      <Modal
        isOpen={showExpenseModal}
        onClose={() => setShowExpenseModal(false)}
        title={expenseMode === 'create' ? 'Ajouter une dépense' : 'Modifier la dépense'}
        size="lg"
        showBatchToggle={expenseMode === 'create'}
        batchMode={isBatchMode}
        onBatchModeChange={toggleBatchMode}
      >
            <form id="expenseForm" onSubmit={saveExpense} className="p-6 flex flex-col gap-4">
              <input type="hidden" id="expense-id" value={selectedExpense?.id || ''} />

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label htmlFor="expense-date" className="form-label">Date</label>
                  <input
                    id="expense-date"
                    type="date"
                    required
                    value={expDate}
                    onChange={e => setExpDate(e.target.value)}
                    className="form-input"
                  />
                </div>
                <div>
                  <label htmlFor="expense-category" className="form-label">Catégorie</label>
                  <input
                    id="expense-category"
                    type="text"
                    list="expense-categories"
                    value={expCategory}
                    onChange={e => setExpCategory(e.target.value)}
                    className="form-input"
                    placeholder="Internet, Loyer, Transport..."
                  />
                  <datalist id="expense-categories">
                    {dbExpenseCategories.map(cat => <option key={cat} value={cat} />)}
                  </datalist>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label htmlFor="expense-amount" className="form-label">Montant (FCFA)</label>
                  <input
                    id="expense-amount"
                    type="number"
                    min="1"
                    required
                    value={expAmount}
                    onChange={e => {
                      const val = Number(e.target.value);
                      setExpAmount(val);
                      if (expPaymentType === 'total') {
                        setExpPaidAmount(val);
                      }
                    }}
                    className="form-input font-mono font-bold"
                  />
                </div>
                <div>
                  <label htmlFor="expense-payment-type" className="form-label">Type de paiement</label>
                  <select
                    id="expense-payment-type"
                    value={expPaymentType}
                    onChange={e => {
                      const val = e.target.value as 'total' | 'partial';
                      setExpPaymentType(val);
                      if (val === 'total') {
                        setExpPaidAmount(expAmount);
                      }
                    }}
                    className="form-input"
                  >
                    <option value="total">Paiement total</option>
                    <option value="partial">Paiement partiel</option>
                  </select>
                </div>
              </div>

              {expPaymentType === 'partial' && (
                <div className="grid grid-cols-2 gap-4 animate-fade-scale">
                  <div>
                    <label htmlFor="expense-paid-amount" className="form-label font-bold text-brand">Payer (FCFA)</label>
                    <input
                      id="expense-paid-amount"
                      type="number"
                      min="0"
                      value={expPaidAmount}
                      onChange={e => setExpPaidAmount(Number(e.target.value))}
                      className="form-input font-mono font-semibold"
                    />
                  </div>
                  <div>
                    <label htmlFor="expense-remaining-amount" className="form-label">Reste à payer (FCFA)</label>
                    <input
                      id="expense-remaining-amount"
                      type="number"
                      readOnly
                      value={Math.max(0, Number(expAmount || 0) - Number(expPaidAmount || 0))}
                      className="form-input font-mono font-bold text-sm bg-red-50 dark:bg-red-950/20 text-red-500 cursor-not-allowed"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label htmlFor="expense-type" className="form-label">Type de dépense</label>
                  <select
                    id="expense-type"
                    value={expType}
                    onChange={e => setExpType(e.target.value as any)}
                    className="form-input"
                  >
                    <option value="general">Charge générale</option>
                    <option value="purchase">Facture d'achat</option>
                  </select>
                </div>
                {expType === 'purchase' && (
                  <div>
                    <label htmlFor="expense-supplier" className="form-label">Fournisseur</label>
                    <input
                      id="expense-supplier"
                      type="text"
                      value={expSupplier}
                      onChange={e => setExpSupplier(e.target.value)}
                      className="form-input"
                      placeholder="Ex: Entreprise X"
                    />
                  </div>
                )}
              </div>

              {expType === 'purchase' && (
                <div className="flex flex-col gap-4 bg-slate-50 dark:bg-slate-950 p-4 border border-slate-100 dark:border-slate-800 rounded-2xl animate-fade-scale">
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="expense-product-name" className="form-label text-brand">Nom du produit</label>
                      <input
                        id="expense-product-name"
                        type="text"
                        value={expProdName}
                        onChange={e => setExpProdName(e.target.value)}
                        className="form-input"
                        placeholder="Ex: Riz blanc, Farine..."
                        list="expense-product-names-datalist"
                      />
                      <datalist id="expense-product-names-datalist">
                        {products.filter(p => p.type === 'raw').map(p => (
                          <option key={p.id} value={p.name} />
                        ))}
                      </datalist>
                    </div>
                    <div>
                      <label className="form-label">Frais Transport (FCFA)</label>
                      <input
                        type="number"
                        value={expTransportCost}
                        onChange={e => setExpTransportCost(Number(e.target.value))}
                        className="form-input font-mono"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="expense-description" className="form-label">Description</label>
                <textarea
                  id="expense-description"
                  rows={1}
                  value={expDesc}
                  onChange={e => setExpDesc(e.target.value)}
                  className="form-input min-h-[60px]"
                  placeholder="Notes explicatives..."
                />
              </div>

              <div className="flex gap-3 justify-end border-t border-slate-100 dark:border-slate-800/80 pt-4 mt-2">
                <button type="button" onClick={() => setShowExpenseModal(false)} className="btn-secondary">Annuler</button>
                <button type="submit" className="btn-primary">
                  <Save className="w-4 h-4" />
                  {expenseMode === 'create' ? 'Ajouter Dépense' : 'Sauvegarder'}
                </button>
              </div>

            </form>
      </Modal>

      {/* CRUD MODAL FOR INCOME */}
      <Modal
        isOpen={showIncomeModal}
        onClose={() => setShowIncomeModal(false)}
        title={incomeMode === 'create' ? 'Ajouter une Recette' : 'Modifier la Recette'}
        size="md"
        showBatchToggle={incomeMode === 'create'}
        batchMode={isBatchMode}
        onBatchModeChange={toggleBatchMode}
      >
            <form id="incomeForm" onSubmit={saveIncome} className="p-6 flex flex-col gap-4">
              <input type="hidden" id="income-id" value={selectedIncome?.id || ''} />

              <div>
                <label htmlFor="income-date" className="form-label">Date du jour</label>
                <input
                  id="income-date"
                  type="date"
                  required
                  value={incDate}
                  onChange={e => setIncDate(e.target.value)}
                  className="form-input"
                />
              </div>

              <div>
                <label htmlFor="income-amount" className="form-label">Montant (FCFA)</label>
                <input
                  id="income-amount"
                  type="number"
                  step="100"
                  required
                  value={incAmount}
                  onChange={e => setIncAmount(Number(e.target.value))}
                  className="form-input font-mono font-bold"
                  placeholder="0"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label htmlFor="income-received-by" className="form-label">Reçu par</label>
                  <input
                    id="income-received-by"
                    type="text"
                    required
                    value={incReceivedBy}
                    onChange={e => setIncReceivedBy(e.target.value)}
                    className="form-input"
                    placeholder="Nom de la personne"
                  />
                </div>
                <div>
                  <label htmlFor="income-source" className="form-label">Venant de (Optionnel)</label>
                  <input
                    id="income-source"
                    type="text"
                    value={incSource}
                    onChange={e => setIncSource(e.target.value)}
                    className="form-input"
                    placeholder="Client, prêt, remboursement..."
                  />
                </div>
              </div>

              <div>
                <label htmlFor="income-description" className="form-label">Observations</label>
                <textarea
                  id="income-description"
                  rows={2}
                  value={incDesc}
                  onChange={e => setIncDesc(e.target.value)}
                  className="form-input min-h-[60px]"
                  placeholder="Notes supplémentaires..."
                />
              </div>

              <div className="flex gap-3 justify-end border-t border-slate-100 dark:border-slate-800/80 pt-4 mt-2">
                <button type="button" onClick={() => setShowIncomeModal(false)} className="btn-secondary">Annuler</button>
                <button type="submit" className="btn-primary">
                  <Save className="w-4 h-4" />
                  {incomeMode === 'create' ? 'Ajouter Recette' : 'Sauvegarder'}
                </button>
              </div>

            </form>
      </Modal>

      {/* --- MODAL APERÇU FACTURE / JUSTIFICATIF DÉPENSE --- */}
      {selectedExpensePreview && (
        <Modal
          isOpen={!!selectedExpensePreview}
          onClose={() => setSelectedExpensePreview(null)}
          title={`Justificatif Dépense / Achat N° DOC-EXP-${selectedExpensePreview.id.toString().slice(-6)}`}
          icon={<CreditCard className="w-5 h-5 text-brand" />}
          size="lg"
        >
          <div className="p-6 space-y-5 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-sans">
            <div className="flex justify-between items-start border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <span className="text-3xs font-extrabold text-brand uppercase tracking-wider block">Pièce Justificative</span>
                <h2 className="text-xl font-black text-slate-900 dark:text-white">DOC-EXP-{selectedExpensePreview.id.toString().slice(-6)}</h2>
                <p className="text-xs text-slate-500 mt-1">
                  Enregistré le {new Date(selectedExpensePreview.date).toLocaleDateString('fr-FR')}
                </p>
              </div>
              <span className="px-3 py-1 bg-slate-100 dark:bg-slate-800 rounded-full text-xs font-bold text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                {selectedExpensePreview.category}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-4 text-xs">
              <div className="bg-slate-50 dark:bg-slate-950 p-3.5 rounded-xl border border-slate-200/60 dark:border-slate-800">
                <span className="text-slate-400 font-semibold block mb-1">Catégorie & Type</span>
                <p className="font-bold text-slate-700 dark:text-slate-200">{selectedExpensePreview.category}</p>
                <p className="text-2xs text-slate-400 capitalize mt-0.5">{selectedExpensePreview.type || 'Général'}</p>
              </div>
              <div className="bg-slate-50 dark:bg-slate-950 p-3.5 rounded-xl border border-slate-200/60 dark:border-slate-800">
                <span className="text-slate-400 font-semibold block mb-1">Fournisseur / Tiers</span>
                <p className="font-bold text-slate-700 dark:text-slate-200">{selectedExpensePreview.supplier || 'N/A'}</p>
              </div>
            </div>

            {selectedExpensePreview.productName && (
              <div className="bg-slate-50 dark:bg-slate-950 p-3.5 rounded-xl border border-slate-200/60 dark:border-slate-800 text-xs">
                <span className="text-slate-400 font-semibold block mb-1">Détails Produit / Matière Première</span>
                <div className="flex justify-between font-bold text-slate-700 dark:text-slate-200">
                  <span>{selectedExpensePreview.productName}</span>
                  {selectedExpensePreview.transportCost ? (
                    <span className="text-2xs text-amber-600">Frais transport : +{selectedExpensePreview.transportCost.toLocaleString()} F</span>
                  ) : null}
                </div>
              </div>
            )}

            <div className="bg-slate-50 dark:bg-slate-950 p-4 rounded-xl border border-slate-200/60 dark:border-slate-800">
              <span className="text-slate-400 font-semibold block mb-1 text-xs">Description & Motif</span>
              <p className="text-sm font-medium leading-relaxed">{selectedExpensePreview.description || 'Aucune observation enregistrée.'}</p>
            </div>

            <div className="border-t border-slate-200 dark:border-slate-800 pt-4 flex items-center justify-between">
              <div>
                <span className="text-3xs uppercase tracking-wider text-slate-400 font-bold block">Statut Règlement</span>
                <span className={`text-xs font-black ${
                  selectedExpensePreview.paymentType === 'partial' ? 'text-amber-600' : 'text-emerald-600'
                }`}>
                  {selectedExpensePreview.paymentType === 'partial' ? `Reste à payer : ${selectedExpensePreview.remainingAmount?.toLocaleString()} F` : 'Entièrement Régler'}
                </span>
              </div>
              <div className="text-right">
                <span className="text-3xs uppercase tracking-wider text-slate-400 font-bold block">Montant Total HT</span>
                <span className="text-2xl font-black font-mono text-red-500">{selectedExpensePreview.amount.toLocaleString()} F CFA</span>
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setSelectedExpensePreview(null)}
                className="btn-secondary text-xs"
              >
                Fermer
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="btn-primary text-xs flex items-center gap-2"
              >
                <Printer className="w-4 h-4" />
                Imprimer le Justificatif
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* CRUD MODAL FOR PARTNER */}
      <Modal
        isOpen={showPartnerModal}
        onClose={() => setShowPartnerModal(false)}
        title={partnerMode === 'create' ? 'Nouveau Partenaire' : 'Modifier Partenaire'}
        size="md"
        showBatchToggle={partnerMode === 'create'}
        batchMode={isBatchMode}
        onBatchModeChange={toggleBatchMode}
      >
        <form onSubmit={savePartner} className="p-6 flex flex-col gap-4">
          <div>
            <label className="form-label">Type de Partenaire</label>
            <div className="grid grid-cols-2 gap-3 mt-1">
              <button
                type="button"
                onClick={() => setPartnerType('client')}
                className={`py-2 rounded-xl text-xs font-bold border transition-all ${
                  partnerType === 'client' 
                    ? 'bg-brand text-white border-brand' 
                    : 'bg-slate-50 border-slate-200 text-slate-600'
                }`}
              >
                Client
              </button>
              <button
                type="button"
                onClick={() => setPartnerType('supplier')}
                className={`py-2 rounded-xl text-xs font-bold border transition-all ${
                  partnerType === 'supplier' 
                    ? 'bg-brand text-white border-brand' 
                    : 'bg-slate-50 border-slate-200 text-slate-600'
                }`}
              >
                Fournisseur
              </button>
            </div>
          </div>

          <div>
            <label className="form-label">Nom du Partenaire *</label>
            <input
              type="text"
              required
              value={partnerName}
              onChange={e => setPartnerName(e.target.value)}
              className="form-input"
              placeholder="Ex: Echos Market, GROUPE SODEXO..."
            />
          </div>

          <div>
            <label className="form-label">Contact / Représentant</label>
            <input
              type="text"
              value={partnerContact}
              onChange={e => setPartnerContact(e.target.value)}
              className="form-input"
              placeholder="Nom du contact privilégié"
            />
          </div>

          <div>
            <label className="form-label">Téléphone</label>
            <input
              type="text"
              value={partnerPhone}
              onChange={e => setPartnerPhone(e.target.value)}
              className="form-input"
              placeholder="+225 0700000000"
            />
          </div>

          <div className="flex gap-3 justify-end border-t border-slate-100 dark:border-slate-800/80 pt-4 mt-2">
            <button type="button" onClick={() => setShowPartnerModal(false)} className="btn-secondary">Annuler</button>
            <button type="submit" className="btn-primary">
              <Save className="w-4 h-4" />
              {partnerMode === 'create' ? 'Enregistrer' : 'Sauvegarder'}
            </button>
          </div>
        </form>
      </Modal>

    </div>
  );
};
