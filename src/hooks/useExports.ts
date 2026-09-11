// ============================================================
// src/hooks/useExports.ts
// Hook React exposant toutes les fonctions d'export (Stock + RH)
// ============================================================

import { useCollection, useRhAppData } from './useFirestore';
import { useAuth } from '../context/AuthContext';
import { showToast } from '../components/ui/Toast';
import { logAction } from '../services/logService';
import { 
  Product, 
  DailyRecord, 
  Expense, 
  Income, 
  Production, 
  RawMaterial, 
  Client 
} from '../types/database';

// --- Imports Stock / Commercial ---
import {
  exportInventoryPDF,
  exportHistoryPDF,
  exportExpensesPDF,
  exportIncomeHistoryPDF,
  exportClientsPDF,
  exportProductionPDF,
  exportRawMaterialPDF,
  exportDailyReportPDF,
  generateInvoicePDF,
} from '../utils/exportPDF';

import {
  exportInventoryXLSX,
  exportHistoryXLSX,
  exportExpensesXLSX,
  exportProductionXLSX,
  exportRawMaterialXLSX,
  exportIncomeXLSX,
} from '../utils/exportXLSX';

// --- Imports RH ---
import {
  exportPersonnelPDF,
  exportAttendancePDF,
  exportAttendanceTodayPDF,
  exportPayrollPDF,
  exportRHHistoryPDF,
  buildRHHistory,
} from '../utils/exportRHPDF';

import {
  exportPersonnelXLSX,
  exportAttendanceXLSX,
} from '../utils/exportRHXLSX';

import { exportPersonnelDOCX } from '../utils/docxGenerator';

// ----------------------------------------------------------------
// useExports – hook principal
// ----------------------------------------------------------------
export function useExports() {
  const { currentUser } = useAuth();

  // Données commerciales
  const inventory = useCollection<Product>('inventory');
  const dailyRecords = useCollection<DailyRecord>('dailyRecords');
  const expenses = useCollection<Expense>('expenses');
  const income = useCollection<Income>('income');
  const productions = useCollection<Production>('productions');
  const rawMaterials = useCollection<RawMaterial>('rawMaterials');
  const clients = useCollection<Client>('clients');

  // Données RH
  const rhData = useRhAppData();
  const employees = rhData?.employees ?? [];
  const attendance = rhData?.attendance ?? {};
  const attendanceDetails = rhData?.attendanceDetails ?? {};
  const dailyNotes = rhData?.dailyNotes ?? {};
  const payrollExtras = rhData?.payrollExtras ?? {};

  /** Vérifie que l'utilisateur est admin pour les exports sensibles */
  const checkAdmin = (): boolean => {
    if (currentUser?.role === 'lecteur') {
      showToast("Accès refusé : les lecteurs ne peuvent pas exporter ce rapport.", 'error');
      return false;
    }
    return true;
  };

  return {
    // ============ PDF STOCK ============
    exportInventoryPDF: (typeFilter = 'all') => {
      logAction('export', 'stock', `Export PDF de l'inventaire (Filtre: ${typeFilter})`);
      return exportInventoryPDF(inventory, typeFilter);
    },

    exportHistoryPDF: (filter = 'all') => {
      if (!checkAdmin()) return;
      logAction('export', 'transactions', `Export PDF de l'historique des ventes (Filtre: ${filter})`);
      exportHistoryPDF(dailyRecords, filter);
    },

    exportExpensesPDF: (timeFilter = 'all', payFilter = 'all') => {
      logAction('export', 'expenses', `Export PDF des dépenses (Période: ${timeFilter}, Mode: ${payFilter})`);
      return exportExpensesPDF(expenses, timeFilter, payFilter);
    },

    exportIncomeHistoryPDF: (filter = 'all') => {
      logAction('export', 'income', `Export PDF des revenus additionnels (Filtre: ${filter})`);
      return exportIncomeHistoryPDF(income, filter);
    },

    exportClientsPDF: () => {
      logAction('export', 'clients', `Export PDF du fichier clients`);
      return exportClientsPDF(clients as any);
    },

    exportProductionPDF: (filter = 'all', targetYear?: number) => {
      logAction('export', 'production', `Export PDF du rapport de production (Filtre: ${filter})`);
      return exportProductionPDF(productions, filter, targetYear);
    },

    exportRawMaterialPDF: (filter = 'all', targetYear?: number) => {
      logAction('export', 'rawMaterials', `Export PDF des matières premières (Filtre: ${filter})`);
      return exportRawMaterialPDF(rawMaterials, filter, targetYear);
    },

    exportDailyReportPDF: (data: any) => {
      if (!checkAdmin()) return;
      logAction('export', 'dashboard', `Export PDF du rapport journalier synthétique`);
      exportDailyReportPDF(data);
    },

    generateInvoicePDF: (cartItems: any[], client?: any, mode?: 'sale' | 'quote') => {
      logAction('export', 'caisse', `Génération d'une facture/bon au format PDF`);
      return generateInvoicePDF(cartItems, client, mode);
    },

    // ============ EXCEL STOCK ============
    exportInventoryXLSX: (typeFilter = 'all') => {
      logAction('export', 'stock', `Export Excel de l'inventaire (Filtre: ${typeFilter})`);
      return exportInventoryXLSX(inventory, typeFilter);
    },

    exportHistoryXLSX: (filter = 'all') => {
      if (!checkAdmin()) return;
      logAction('export', 'transactions', `Export Excel de l'historique des ventes (Filtre: ${filter})`);
      exportHistoryXLSX(dailyRecords, filter);
    },

    exportExpensesXLSX: (filter = 'all') => {
      logAction('export', 'expenses', `Export Excel des dépenses (Filtre: ${filter})`);
      return exportExpensesXLSX(expenses, filter);
    },

    exportProductionXLSX: (filter = 'all', targetYear?: number) => {
      logAction('export', 'production', `Export Excel du rapport de production (Filtre: ${filter})`);
      return exportProductionXLSX(productions, filter, targetYear);
    },

    exportRawMaterialXLSX: (filter = 'all', targetYear?: number) => {
      logAction('export', 'rawMaterials', `Export Excel des matières premières (Filtre: ${filter})`);
      return exportRawMaterialXLSX(rawMaterials, filter, targetYear);
    },

    exportIncomeXLSX: (filter = 'all') => {
      logAction('export', 'income', `Export Excel des revenus additionnels (Filtre: ${filter})`);
      return exportIncomeXLSX(income, filter);
    },

    // ============ PDF / DOCX RH ============
    exportPersonnelPDF: (options?: any) => {
      logAction('export', 'rh', `Export PDF du registre du personnel`);
      return exportPersonnelPDF(employees, options);
    },

    exportPersonnelDOCX: (options?: any) => {
      logAction('export', 'rh', `Export DOCX (Word) du registre du personnel`);
      return exportPersonnelDOCX(employees, options);
    },

    exportAttendancePDF: (filters: { year: number; month: number; site?: string }) => {
      const siteTxt = filters.site && filters.site !== 'Tous' ? ` - Site ${filters.site}` : '';
      logAction('export', 'rh', `Export PDF du pointage mensuel (${filters.month + 1}/${filters.year}${siteTxt})`);
      return exportAttendancePDF(employees, attendance, filters, attendanceDetails, dailyNotes);
    },

    exportAttendanceTodayPDF: (options?: { site?: string; day?: number; month?: number; year?: number }) => {
      const siteTxt = options?.site && options.site !== 'Tous' ? ` - Site ${options.site}` : '';
      logAction('export', 'rh', `Export PDF de la feuille de présence du jour${siteTxt}`);
      return exportAttendanceTodayPDF(employees, attendance, attendanceDetails, dailyNotes, options);
    },

    exportPayrollPDF: (payrollData: any[]) => {
      if (!checkAdmin()) return;
      logAction('export', 'salaires', `Export PDF de l'état récapitulatif des salaires`);
      exportPayrollPDF(payrollData);
    },

    exportRHHistoryPDF: (employee: any, year: number) => {
      logAction('export', 'rh', `Export PDF de la fiche historique annuelle de ${employee.nom} ${employee.prenom} (${year})`, employee.id);
      const historyItems = buildRHHistory(employee, year, attendance, payrollExtras);
      exportRHHistoryPDF(employee, historyItems, year);
    },

    // ============ EXCEL RH ============
    exportPersonnelXLSX: (filters?: any) => {
      logAction('export', 'rh', `Export Excel du registre du personnel`);
      return exportPersonnelXLSX(employees, filters);
    },

    exportAttendanceXLSX: (filters: { year: number; month: number }) => {
      logAction('export', 'rh', `Export Excel du pointage mensuel (${filters.month + 1}/${filters.year})`);
      return exportAttendanceXLSX(employees, attendance, filters, attendanceDetails);
    },

    // Données brutes disponibles pour les composants
    _data: {
      inventory, dailyRecords, expenses, income, productions, rawMaterials, clients,
    },
  };
}
