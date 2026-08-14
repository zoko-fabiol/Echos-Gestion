import React, { useState, useMemo } from 'react';
import { useCollection, useRhAppData } from '../hooks/useFirestore';
import { DailyRecord, Quote, Expense, Income } from '../types/database';
import { deleteDocument, setDocument } from '../services/firestoreService';
import { useAuth } from '../context/AuthContext';
import { 
  Users, Calendar, Coins, ArrowUpRight, BarChart3, 
  TrendingUp, TrendingDown, ArrowRightLeft, ShoppingBag, Eye, CalendarDays, Search,
  Printer, Trash2, LayoutDashboard
} from 'lucide-react';
import { SITES, MONTHS } from '../config/constants';
import { showToast } from '../components/ui/Toast';
import { getItemYearAndMonth } from '../utils/exportHelpers';
import { Bar, Doughnut, Line } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  ArcElement
} from 'chart.js';
import { useExports } from '../hooks/useExports';
import { InvoicePreviewModal, InvoiceData } from '../components/modals/InvoicePreviewModal';

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  ArcElement,
  Title,
  Tooltip,
  Legend
);

export const DashboardRH: React.FC = () => {
  const { hasAccess } = useAuth();
  const { generateInvoicePDF } = useExports();

  // Firestore Queries - RH
  const rhData = useRhAppData();
  const employees = rhData?.employees || [];
  const attendance = rhData?.attendance || {};
  const payrollExtras = rhData?.payrollExtras || {};

  // Firestore Queries - Bilan & Commercial
  const dailyRecords = useCollection<DailyRecord>('dailyRecords');
  const quotes = useCollection<Quote>('quotes');
  const expenses = useCollection<Expense>('expenses');
  const incomes = useCollection<Income>('income');

  // Local States for Bilan/Sales section
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [selectedMonth, setSelectedMonth] = useState<number>(-1);
  const [activeTab, setActiveTab] = useState<'sales' | 'deliveries'>('sales');
  
  // Print Preview Dialog States
  const [selectedRecord, setSelectedRecord] = useState<DailyRecord | Quote | null>(null);
  const [previewType, setPreviewType] = useState<'sale' | 'delivery'>('sale');

  // --- RH METRICS & CALCULATIONS ---
  const activeEmployees = employees.filter(e => e.statut !== 'renvoye');
  const totalEmployees = activeEmployees.length;
  const activeCount = activeEmployees.length;

  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth();
  const currentDay = new Date().getDate();

  // Calculate Payroll expenses for this month
  const keyMonth = `${currentYear}-${currentMonth}`;
  const joursOuvrables = 22;
  
  const payrollDetails = activeEmployees.map(emp => {
    const extrasKey = `${emp.id}_${keyMonth}`;
    const extras = payrollExtras[extrasKey] || { prime: 0, dette: 0, retenue: 0 };
    
    // Count unpaid absences
    let absentCount = 0;
    const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
    
    for (let d = 1; d <= daysInMonth; d++) {
      const dateObj = new Date(currentYear, currentMonth, d);
      const isSunday = dateObj.getDay() === 0;

      if (emp.statut === 'renvoye' && emp.dateRenvoi) {
        const dismissalDate = new Date(emp.dateRenvoi);
        dismissalDate.setHours(0, 0, 0, 0);
        dateObj.setHours(0, 0, 0, 0);
        if (dateObj > dismissalDate) continue;
      }
      
      if (emp.dateEmbauche) {
        const startDate = new Date(emp.dateEmbauche);
        startDate.setHours(0, 0, 0, 0);
        dateObj.setHours(0, 0, 0, 0);
        if (dateObj < startDate) continue;
      }

      const key = `${emp.id}_${currentYear}-${currentMonth}-${d}`;
      const status = attendance[key];
      
      if (status === 2 && !isSunday) {
        absentCount++;
      }
    }

    const baseSalary = emp.salaireBase;
    const retenueAbsence = Math.round((baseSalary / joursOuvrables) * absentCount);
    const net = Math.max(0, Math.round(baseSalary + extras.prime - extras.dette - extras.retenue - retenueAbsence));
    
    return { baseSalary, net };
  });

  const totalPayrollCost = payrollDetails.reduce((acc, curr) => acc + curr.net, 0);

  // Attendance rate today
  let presentCount = 0;
  activeEmployees.forEach(emp => {
    const key = `${emp.id}_${currentYear}-${currentMonth}-${currentDay}`;
    let status = attendance[key];
    
    if (status === undefined) {
      status = emp.type === 'temporaire' ? 3 : 1; 
    }

    if (status === 1 || status === 3) {
      presentCount++;
    }
  });

  const attendanceRateToday = activeCount > 0 ? Math.round((presentCount / activeCount) * 100) : 0;

  // Distribution configurations
  const siteDistribution = SITES.reduce((acc, site) => {
    acc[site] = activeEmployees.filter(e => e.site === site).length;
    return acc;
  }, {} as Record<string, number>);

  const typeDistribution = {
    permanent: activeEmployees.filter(e => e.type === 'permanent').length,
    temporaire: activeEmployees.filter(e => e.type === 'temporaire').length
  };

  // --- COMMERCE & STATS CALCULATIONS ---
  const stats = useMemo(() => {
    const filterByDate = (dateStr: string) => {
      const parsed = getItemYearAndMonth(dateStr);
      if (!parsed) return false;
      const yearMatch = parsed.year === selectedYear;
      const monthMatch = selectedMonth === -1 ? true : parsed.month === selectedMonth;
      return yearMatch && monthMatch;
    };

    const periodSales = dailyRecords.filter(r => filterByDate(r.date));
    const periodDeliveries = quotes.filter(q => filterByDate(q.date));
    const periodExpenses = expenses.filter(e => filterByDate(e.date));
    const periodIncomes = incomes.filter(i => filterByDate(i.date));

    const totalSales = periodSales.reduce((sum, r) => sum + (r.total || 0), 0);
    const totalInc = periodIncomes.reduce((sum, i) => sum + (i.amount || 0), 0);
    const totalExp = periodExpenses.reduce((sum, e) => sum + (e.amount || 0), 0);

    const totalRentrees = totalSales + totalInc;
    const soldeNet = totalRentrees - totalExp;

    const totalCost = periodSales.reduce((sum, r) => sum + (r.totalCost || 0), 0);
    const totalMargin = totalSales - totalCost;
    const salesCount = periodSales.length;

    const monthlyCA = Array(12).fill(0);
    dailyRecords
      .filter(r => {
        const parsed = getItemYearAndMonth(r.date);
        return parsed ? parsed.year === selectedYear : false;
      })
      .forEach(r => {
        const parsed = getItemYearAndMonth(r.date);
        if (parsed) {
          monthlyCA[parsed.month] += r.total || 0;
        }
      });

    return {
      periodSales,
      periodDeliveries,
      totalCA: totalSales,
      totalRentrees,
      totalExpenses: totalExp,
      soldeNet,
      totalMargin,
      salesCount,
      monthlyCA
    };
  }, [dailyRecords, quotes, expenses, incomes, selectedYear, selectedMonth]);

  const filteredSales = useMemo(() => {
    return stats.periodSales.filter(s => {
      return (
        s.id.toString().includes(searchTerm) ||
        (s.items || []).some(item => item.name.toLowerCase().includes(searchTerm.toLowerCase()))
      );
    });
  }, [stats.periodSales, searchTerm]);

  const filteredDeliveries = useMemo(() => {
    return stats.periodDeliveries.filter(q => {
      return (
        q.clientName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        q.id.toString().includes(searchTerm) ||
        (q.items || []).some(item => item.name.toLowerCase().includes(searchTerm.toLowerCase()))
      );
    });
  }, [stats.periodDeliveries, searchTerm]);

  // --- ACTION HANDLERS ---
  const handleOpenPreview = (record: DailyRecord | Quote, type: 'sale' | 'delivery', e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setSelectedRecord(record);
    setPreviewType(type);
  };

  const printOrderFromSale = (s: DailyRecord, e: React.MouseEvent) => {
    e.stopPropagation();
    generateInvoicePDF(s.items, { name: 'Client' }, 'sale');
  };

  const deleteHistoryRecord = async (id: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!hasAccess('transactions', 'delete')) {
      showToast('Opération non autorisée.', 'error');
      return;
    }
    if (confirm("Supprimer cet historique de vente ? Le stock NE sera PAS rétabli.")) {
      await deleteDocument('dailyRecords', id);
      showToast("Historique de vente supprimé.", 'success');
    }
  };

  const deleteQuoteRecord = async (id: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!hasAccess('transactions', 'delete')) {
      showToast('Opération non autorisée.', 'error');
      return;
    }
    if (confirm("Supprimer ce bon de livraison ?")) {
      await deleteDocument('quotes', id);
      showToast("Bon de livraison supprimé.", 'success');
    }
  };

  const handleSaveInvoice = async (updated: InvoiceData) => {
    if (updated.type === 'sale') {
      const record = dailyRecords.find(r => r.id === updated.id);
      if (record) {
        const payload: DailyRecord = {
          ...record,
          date: updated.date,
        };
        await setDocument('dailyRecords', payload.id, payload);
      }
    } else {
      const quote = quotes.find(q => q.id === updated.id);
      if (quote) {
        const payload: Quote = {
          ...quote,
          clientName: updated.clientName || quote.clientName,
          clientPhone: updated.clientPhone || quote.clientPhone,
          date: updated.date
        };
        await setDocument('quotes', payload.id, payload);
      }
    }
    setSelectedRecord(null);
  };

  // --- CHART CONFIGS ---
  const siteChartData = {
    labels: Object.keys(siteDistribution),
    datasets: [
      {
        label: 'Employés actifs',
        data: Object.values(siteDistribution),
        backgroundColor: '#14522D',
        borderRadius: 8,
      }
    ]
  };

  const typeChartData = {
    labels: ['CDD / CDI', 'Temporaire'],
    datasets: [
      {
        data: [typeDistribution.permanent, typeDistribution.temporaire],
        backgroundColor: ['#14522D', '#eab308'],
        borderWidth: 0,
      }
    ]
  };

  const lineChartData = {
    labels: MONTHS,
    datasets: [
      {
        label: `C.A. ${selectedYear} (FCFA)`,
        data: stats.monthlyCA,
        borderColor: '#14522D',
        backgroundColor: 'rgba(20, 82, 45, 0.1)',
        tension: 0.3,
        fill: true,
      }
    ]
  };

  const lineChartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        display: false
      }
    },
    scales: {
      y: {
        beginAtZero: true,
        ticks: {
          callback: (value: any) => `${(value / 1000).toFixed(0)}k F`
        }
      }
    }
  };

  return (
    <div className="flex flex-col gap-6 animate-fade-scale">
      
      {/* 1. Global Period Filter Bar (Contrôle Temporel Global) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/80 p-4 rounded-2xl shadow-sm flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="p-2 bg-emerald-50 dark:bg-emerald-950/20 text-brand rounded-xl">
            <LayoutDashboard className="w-5 h-5 text-brand" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-800 dark:text-white">Tableau de Bord Exécutif</h3>
            <p className="text-4xs text-slate-400 font-medium">Vue consolidée RH, Ventes & Santé Financière</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3 py-1.5 rounded-xl shadow-sm">
            <CalendarDays className="w-4 h-4 text-brand" />
            <select
              value={selectedMonth}
              onChange={e => setSelectedMonth(Number(e.target.value))}
              className="bg-transparent text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 focus:outline-none cursor-pointer"
            >
              <option value={-1}>Toute l'année</option>
              {MONTHS.map((m: string, idx: number) => <option key={idx} value={idx}>{m}</option>)}
            </select>

            <span className="text-slate-300 dark:text-slate-700">|</span>

            <select
              value={selectedYear}
              onChange={e => setSelectedYear(Number(e.target.value))}
              className="bg-transparent text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 focus:outline-none cursor-pointer"
            >
              {[2025, 2026, 2027].map((y: number) => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>
        </div>
      </div>

      {/* 2. Activité Commerciale & Ressources Humaines (KPIs Synthèse) */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2 px-1">
          <Users className="w-4 h-4 text-brand" />
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">Activité Opérationnelle & RH</h4>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 sm:gap-5">
          {/* KPI: Chiffre d'Affaires POS */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/80 p-5 rounded-2xl flex items-center justify-between shadow-sm">
            <div>
              <span className="text-2xs font-bold uppercase tracking-wider text-slate-400">Chiffre d'Affaires Ventes</span>
              <span className="text-xl font-extrabold text-slate-800 dark:text-white font-mono block mt-1">{stats.totalCA.toLocaleString()} F</span>
              <span className="text-xs text-emerald-600 font-semibold mt-1 inline-flex items-center gap-0.5">
                +{stats.totalMargin.toLocaleString()} F marge
              </span>
            </div>
            <div className="p-3.5 bg-indigo-50 dark:bg-indigo-950/20 text-indigo-600 rounded-2xl">
              <ShoppingBag className="w-5 h-5" />
            </div>
          </div>

          {/* KPI: Effectif Total */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/80 p-5 rounded-2xl flex items-center justify-between shadow-sm">
            <div>
              <span className="text-2xs font-bold uppercase tracking-wider text-slate-400">Effectif Actif</span>
              <span className="text-xl font-extrabold text-slate-800 dark:text-white font-sans block mt-1">{activeCount} employé(s)</span>
              <span className="text-xs text-emerald-500 font-medium mt-1 inline-flex items-center gap-0.5">
                <ArrowUpRight className="w-3.5 h-3.5" />
                100% en poste
              </span>
            </div>
            <div className="p-3.5 bg-emerald-50 dark:bg-emerald-950/20 text-brand rounded-2xl">
              <Users className="w-5 h-5 text-brand" />
            </div>
          </div>

          {/* KPI: Présence Aujourd'hui */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/80 p-5 rounded-2xl flex items-center justify-between shadow-sm">
            <div>
              <span className="text-2xs font-bold uppercase tracking-wider text-slate-400">Présence Aujourd'hui</span>
              <span className="text-xl font-extrabold text-slate-800 dark:text-white font-sans block mt-1">{attendanceRateToday}%</span>
              <span className="text-xs text-slate-400 font-medium mt-1 block">
                {presentCount} / {activeCount} présents
              </span>
            </div>
            <div className="p-3.5 bg-yellow-50 dark:bg-yellow-950/20 text-yellow-600 rounded-2xl">
              <Calendar className="w-5 h-5" />
            </div>
          </div>

          {/* KPI: Masse Salariale */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/80 p-5 rounded-2xl flex items-center justify-between shadow-sm">
            <div>
              <span className="text-2xs font-bold uppercase tracking-wider text-slate-400">Masse Salariale Estimée</span>
              <span className="text-xl font-extrabold text-brand font-mono block mt-1">{totalPayrollCost.toLocaleString()} F</span>
              <span className="text-xs text-slate-400 font-medium mt-1 block">
                Mois en cours RH
              </span>
            </div>
            <div className="p-3.5 bg-amber-50 dark:bg-amber-950/20 text-amber-600 rounded-2xl">
              <Coins className="w-5 h-5" />
            </div>
          </div>
        </div>
      </div>

      {/* 3. Finances & Solde Net (Bilan Financier & Rentabilité) */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2 px-1">
          <Coins className="w-4 h-4 text-brand" />
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">Bilan Financier & Rentabilité</h4>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
          <div className="bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/80 p-5 rounded-2xl flex items-center justify-between shadow-sm">
            <div>
              <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block mb-1">Total Rentrées</span>
              <span className="text-2xl font-extrabold text-emerald-600 font-sans block">+{stats.totalRentrees.toLocaleString()} F</span>
              <span className="text-4xs text-slate-400 font-medium mt-1 block">Ventes POS & Revenus annexes</span>
            </div>
            <div className="p-3.5 bg-emerald-500/10 text-emerald-600 rounded-2xl border border-emerald-500/20">
              <TrendingUp className="w-6 h-6" />
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/80 p-5 rounded-2xl flex items-center justify-between shadow-sm">
            <div>
              <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block mb-1">Total Dépenses</span>
              <span className="text-2xl font-extrabold text-red-500 font-sans block">-{stats.totalExpenses.toLocaleString()} F</span>
              <span className="text-4xs text-slate-400 font-medium mt-1 block">Charges, Achats & Salaires</span>
            </div>
            <div className="p-3.5 bg-red-500/10 text-red-600 rounded-2xl border border-red-500/20">
              <TrendingDown className="w-6 h-6" />
            </div>
          </div>

          <div className={`border p-5 rounded-2xl flex items-center justify-between shadow-sm ${
            stats.soldeNet >= 0 
              ? 'bg-brand/5 border-brand/20 text-brand dark:bg-emerald-950/20 dark:border-emerald-900/30 dark:text-emerald-400' 
              : 'bg-red-50 border-red-200 text-red-700 dark:bg-red-950/20 dark:border-red-900/30'
          }`}>
            <div>
              <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block mb-1">Solde Net Exercice</span>
              <span className="text-2xl font-extrabold font-sans block">
                {stats.soldeNet >= 0 ? '+' : ''}{stats.soldeNet.toLocaleString()} F
              </span>
              <span className="text-4xs font-semibold opacity-75 mt-1 block">
                {stats.soldeNet >= 0 ? 'Bénéfice net consolidé' : 'Déficit sur la période'}
              </span>
            </div>
            <div className={`p-3.5 rounded-2xl border ${
              stats.soldeNet >= 0 
                ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-600' 
                : 'bg-red-500/10 border-red-500/20 text-red-600'
            }`}>
              <ArrowRightLeft className="w-6 h-6" />
            </div>
          </div>
        </div>
      </div>

      {/* 4. Graphiques Analytiques */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Line Chart: Progression Mensuelle */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/80 p-5 rounded-2xl xl:col-span-2 shadow-sm flex flex-col">
          <div className="flex items-center gap-2 mb-4">
            <BarChart3 className="w-5 h-5 text-brand" />
            <h4 className="font-bold text-slate-800 dark:text-white text-sm">Évolution Mensuelle du C.A. ({selectedYear})</h4>
          </div>
          <div className="h-56 relative">
            <Line data={lineChartData} options={lineChartOptions} />
          </div>
        </div>

        {/* Doughnut Chart: Répartition des Contrats */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/80 p-5 rounded-2xl shadow-sm flex flex-col justify-between">
          <div className="flex items-center gap-2 mb-4">
            <BarChart3 className="w-5 h-5 text-brand" />
            <h4 className="font-bold text-slate-800 dark:text-white text-sm">Répartition des Contrats RH</h4>
          </div>
          <div className="flex-1 min-h-[160px] flex items-center justify-center">
            {activeCount > 0 ? (
              <div className="max-w-[160px] w-full">
                <Doughnut 
                  data={typeChartData}
                  options={{
                    responsive: true,
                    maintainAspectRatio: true,
                    plugins: {
                      legend: { position: 'bottom', labels: { boxWidth: 10, padding: 10 } }
                    }
                  }}
                />
              </div>
            ) : (
              <span className="text-sm italic text-slate-400">Aucun employé actif.</span>
            )}
          </div>
        </div>
      </div>

      {/* 5. Historique & Documents Commerciaux */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/80 p-5 rounded-2xl shadow-sm flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="relative max-w-xs w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Rechercher une facture ou bon..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="form-input pl-9 py-2 text-xs bg-slate-50 dark:bg-slate-950 border-slate-200 shadow-sm w-full"
            />
          </div>
        </div>

        {/* Sub-tab selection */}
        <div className="flex bg-slate-100 dark:bg-slate-950 p-1 rounded-xl border dark:border-slate-800 self-stretch md:self-auto">
          <button 
            onClick={() => { setActiveTab('sales'); setSearchTerm(''); }}
            className={`py-1.5 px-4 text-xs font-bold rounded-lg transition-all cursor-pointer ${
              activeTab === 'sales' 
                ? 'bg-white dark:bg-slate-800 text-brand shadow-sm' 
                : 'text-slate-500 hover:bg-slate-200/40 dark:hover:bg-slate-800/40'
            }`}
          >
            Factures POS ({filteredSales.length})
          </button>
          <button 
            onClick={() => { setActiveTab('deliveries'); setSearchTerm(''); }}
            className={`py-1.5 px-4 text-xs font-bold rounded-lg transition-all cursor-pointer ${
              activeTab === 'deliveries' 
                ? 'bg-white dark:bg-slate-800 text-brand shadow-sm' 
                : 'text-slate-500 hover:bg-slate-200/40 dark:hover:bg-slate-800/40'
            }`}
          >
            Bons Livraisons ({filteredDeliveries.length})
          </button>
        </div>
      </div>

      {/* 4. POS / Deliveries lists */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/80 rounded-2xl shadow-sm flex flex-col overflow-hidden">
        
        {activeTab === 'sales' ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[650px]">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-900 border-b border-slate-100 dark:border-slate-800">
                  <th className="table-header">Référence</th>
                  <th className="table-header">Date</th>
                  <th className="table-header text-right">Items vendus</th>
                  <th className="table-header text-right">Chiffre d'Affaires</th>
                  <th className="table-header text-right">Marge Bénéf.</th>
                  <th className="table-header text-center">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredSales.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-sm italic text-slate-400">
                      Aucune transaction trouvée pour cette période.
                    </td>
                  </tr>
                ) : (
                  filteredSales.sort((a,b) => b.id - a.id).map(s => {
                    const margin = s.total - s.totalCost;
                    return (
                      <tr key={s.id} className="table-row">
                        <td className="table-cell font-bold text-slate-700 dark:text-slate-300">
                          FAC-{s.id.toString().slice(-6)}
                        </td>
                        <td className="table-cell font-mono text-xs">
                          {new Date(s.date).toLocaleDateString('fr-FR')}
                        </td>
                        <td className="table-cell text-right font-semibold">
                          {s.items.reduce((sum, i) => sum + i.qty, 0)} u.
                        </td>
                        <td className="table-cell text-right font-mono font-bold text-brand">
                          {s.total.toLocaleString()} F
                        </td>
                        <td className="table-cell text-right font-mono text-emerald-600 font-semibold">
                          +{margin.toLocaleString()} F
                        </td>
                        <td className="table-cell text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            <button 
                              onClick={(e) => handleOpenPreview(s, 'sale', e)}
                              className="p-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-brand transition-colors cursor-pointer"
                              title="Visualiser la facture"
                            >
                              <Eye className="w-4.5 h-4.5" />
                            </button>
                            <button 
                              onClick={(e) => printOrderFromSale(s, e)}
                              className="p-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-blue-600 transition-colors cursor-pointer"
                              title="Imprimer le reçu/facture"
                            >
                              <Printer className="w-4.5 h-4.5" />
                            </button>
                            {hasAccess('transactions', 'delete') && (
                              <button 
                                onClick={(e) => deleteHistoryRecord(s.id, e)}
                                className="p-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-red-600 transition-colors cursor-pointer"
                                title="Supprimer la vente"
                              >
                                <Trash2 className="w-4.5 h-4.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[650px]">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-900 border-b border-slate-100 dark:border-slate-800">
                  <th className="table-header">Référence</th>
                  <th className="table-header">Date</th>
                  <th className="table-header">Destinataire</th>
                  <th className="table-header text-right">Volume Livré</th>
                  <th className="table-header text-right">Valeur Estimée</th>
                  <th className="table-header text-center">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredDeliveries.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-sm italic text-slate-400">
                      Aucun bon de livraison enregistré.
                    </td>
                  </tr>
                ) : (
                  filteredDeliveries.sort((a,b) => b.id - a.id).map(q => {
                    return (
                      <tr key={q.id} className="table-row">
                        <td className="table-cell font-bold text-slate-700 dark:text-slate-300">
                          BON-{q.id.toString().slice(-6)}
                        </td>
                        <td className="table-cell font-mono text-xs">
                          {new Date(q.date).toLocaleDateString('fr-FR')}
                        </td>
                        <td className="table-cell font-semibold">{q.clientName}</td>
                        <td className="table-cell text-right font-semibold">
                          {q.items.reduce((sum, i) => sum + i.qty, 0)} u.
                        </td>
                        <td className="table-cell text-right font-mono font-bold text-brand">
                          {q.total.toLocaleString()} F
                        </td>
                        <td className="table-cell text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            <button 
                              onClick={(e) => handleOpenPreview(q, 'delivery', e)}
                              className="p-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-brand transition-colors cursor-pointer"
                              title="Visualiser le bon de livraison"
                            >
                              <Eye className="w-4.5 h-4.5" />
                            </button>
                            {hasAccess('transactions', 'delete') && (
                              <button 
                                onClick={(e) => deleteQuoteRecord(q.id, e)}
                                className="p-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-red-600 transition-colors cursor-pointer"
                                title="Supprimer le bon"
                              >
                                <Trash2 className="w-4.5 h-4.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}

      </div>

      {/* Print Preview Modal */}
      {selectedRecord && (
        <InvoicePreviewModal
          isOpen={!!selectedRecord}
          onClose={() => setSelectedRecord(null)}
          data={{
            id: selectedRecord.id,
            date: selectedRecord.date,
            clientName: previewType === 'sale' ? 'Client Comptoir' : (selectedRecord as Quote).clientName,
            clientPhone: previewType === 'sale' ? '' : (selectedRecord as Quote).clientPhone,
            items: selectedRecord.items.map(i => ({
              name: i.name,
              qty: i.qty,
              price: i.price,
              initialStock: (i as any).initialStock,
              finalStock: (i as any).finalStock,
              unit: (i as any).unit || (i as any).saleUnit
            })),
            type: previewType,
            total: selectedRecord.total
          }}
          onSave={handleSaveInvoice}
        />
      )}

    </div>
  );
};
