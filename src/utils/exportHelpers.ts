// ============================================================
// src/utils/exportHelpers.ts
// Helpers partagés : formatage, filtres temporels, header PDF Stock
// ============================================================

export const BRAND_GREEN: [number, number, number] = [31, 122, 62];

// --- Formatage ---

/** Formate un nombre avec espace comme séparateur de milliers (style FCFA) */
export const formatNum = (n: number): string =>
  Math.round(n || 0)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0');

/** Formatage monétaire avec suffixe F */
export const formatMoney = (n: number): string => `${formatNum(n)} F`;

/** Date ISO vers string lisible 'dd/mm/yyyy' */
export const formatDate = (dateStr: string): string => {
  try {
    const d = new Date(dateStr);
    return d.toLocaleDateString('fr-FR');
  } catch {
    return dateStr;
  }
};

/** Date ISO vers heure 'HH:mm' */
export const formatTime = (dateStr: string): string => {
  try {
    const d = new Date(dateStr);
    return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
};

// --- Filtres temporels ---

/** Extrait de manière robuste l'année et le mois (0-11) de tout format de date (French DD/MM/YYYY, ISO, Date obj) */
export const getItemYearAndMonth = (dateStr: any): { year: number; month: number } | null => {
  if (!dateStr) return null;
  
  if (typeof dateStr === 'string') {
    const trimmed = dateStr.trim();
    // Format français DD/MM/YYYY
    if (trimmed.includes('/')) {
      const parts = trimmed.split('/');
      if (parts.length >= 3) {
        const month = parseInt(parts[1], 10) - 1; // 0-indexed month
        const year = parseInt(parts[2].slice(0, 4), 10);
        if (!isNaN(year) && !isNaN(month)) return { year, month };
      }
    }
    // Format ISO YYYY-MM-DD
    if (trimmed.includes('-')) {
      const parts = trimmed.split('-');
      if (parts.length >= 3) {
        const year = parseInt(parts[0], 10);
        const month = parseInt(parts[1], 10) - 1; // 0-indexed month
        if (!isNaN(year) && !isNaN(month)) return { year, month };
      }
    }
  }

  const d = new Date(dateStr);
  if (!isNaN(d.getTime())) {
    return { year: d.getFullYear(), month: d.getMonth() };
  }

  return null;
};

/** Filtre un tableau d'objets avec champ `date` selon l'année sélectionnée et la période */
export const filterByTime = <T extends { date: string }>(
  list: T[],
  filter: string,
  targetYear?: number,
  targetMonth?: number
): T[] => {
  const now = new Date();
  const currentYear = (targetYear !== undefined && targetYear !== -1) ? targetYear : now.getFullYear();

  // Déterminer si un mois spécifique est demandé
  let specificMonth = targetMonth;
  if (specificMonth === undefined && filter.startsWith('month-')) {
    specificMonth = parseInt(filter.replace('month-', ''), 10);
  }

  return list.filter(item => {
    const parsed = getItemYearAndMonth(item.date);
    if (!parsed) return false;

    // Filtre sur l'année sélectionnée (si targetYear !== -1)
    if (targetYear !== -1 && parsed.year !== currentYear) {
      return false;
    }

    if (specificMonth !== undefined && specificMonth !== -1) {
      return parsed.month === specificMonth;
    }

    switch (filter) {
      case 'today': {
        const d = new Date(item.date);
        return !isNaN(d.getTime()) && d.toDateString() === now.toDateString();
      }
      case 'week': {
        const start = new Date(now);
        start.setDate(now.getDate() - now.getDay() + 1);
        start.setHours(0, 0, 0, 0);
        const end = new Date(start);
        end.setDate(start.getDate() + 6);
        end.setHours(23, 59, 59, 999);
        const d = new Date(item.date);
        return !isNaN(d.getTime()) && d >= start && d <= end;
      }
      case 'month':
        return parsed.month === now.getMonth() && (targetYear === -1 || parsed.year === currentYear);
      case 'year':
      default:
        return targetYear === -1 || parsed.year === currentYear;
    }
  });
};

const MONTH_NAMES_FR = [
  'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
  'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'
];

/** Libellé lisible du filtre de période */
export const getFilterLabel = (filter: string): string => {
  if (filter.startsWith('month-')) {
    const m = parseInt(filter.replace('month-', ''), 10);
    return MONTH_NAMES_FR[m] || 'Ce mois';
  }
  return ({
    today: "Aujourd'hui",
    week: 'Cette semaine',
    month: 'Ce mois',
    year: 'Cette année',
    all: 'Tout',
  }[filter] || filter || 'Tout');
};

/** Suffixe pour le nom de fichier exporté */
export const getFilterSuffix = (filter: string): string => {
  if (filter.startsWith('month-')) {
    const m = parseInt(filter.replace('month-', ''), 10);
    return (MONTH_NAMES_FR[m] || 'Mois').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  }
  return ({
    today: "Aujourd-hui",
    week: 'Cette-semaine',
    month: 'Ce-mois',
    year: 'Cette-annee',
    all: 'Tout',
  }[filter] || filter || 'Tout');
};

/** Extrait le premier prénom / nom de l'utilisateur connecté */
export const getCurrentUserFirstName = (): string => {
  try {
    const raw = localStorage.getItem('stock_expert_user_session');
    if (raw) {
      const user = JSON.parse(raw);
      const name = user.displayName || user.email?.split('@')[0] || '';
      const firstName = name.trim().split(/[\s._-]+/)[0];
      if (firstName) return firstName;
    }
  } catch {}
  return 'Utilisateur';
};

/** Suffixe de date pour les noms de fichier (YYYY-MM-DD) */
export const getDateSuffix = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Suffixe standard incluant la date et le premier nom de l'utilisateur: YYYY-MM-DD_Prenom */
export const getExportFileSuffix = (): string => {
  const dateStr = getDateSuffix();
  const userStr = getCurrentUserFirstName();
  return `${dateStr}_${userStr}`;
};

// --- Lecture des données partagées ---

import defaultLogo from '../assets/company_logo.png';

export const getCompanyInfo = (): { name: string; contact: string; footer: string } => {
  try {
    return JSON.parse(localStorage.getItem('stock_expert_company') || '{}');
  } catch {
    return { name: '', contact: '', footer: '' };
  }
};

export const getLogoData = (): string | null => localStorage.getItem('stock_expert_logo') || defaultLogo;

// --- Header PDF commun (module Stock) ---

/**
 * Ajoute l'en-tête standard à un doc jsPDF.
 * Retourne la position Y après l'en-tête (prêt pour autoTable startY).
 */
export const addPDFHeader = (doc: any, title: string, subtitle?: string): number => {
  const pageWidth = doc.internal.pageSize.getWidth();
  let y = 15;

  const logoData = getLogoData();
  if (logoData) {
    try {
      let format = 'PNG';
      if (logoData.startsWith('data:image/jpeg') || logoData.startsWith('data:image/jpg')) {
        format = 'JPEG';
      } else if (logoData.startsWith('data:image/webp')) {
        format = 'WEBP';
      }
      doc.addImage(logoData, format, 15, y, 22, 22);
    } catch {
      // Ignorer si le logo est invalide
    }
  }

  doc.setFontSize(18);
  doc.setTextColor(...BRAND_GREEN);
  doc.text(title, pageWidth / 2, y + 8, { align: 'center' });

  doc.setFontSize(10);
  doc.setTextColor(100);
  doc.text(`Date d'export: ${new Date().toLocaleDateString('fr-FR')}`, pageWidth / 2, y + 14, {
    align: 'center',
  });

  if (subtitle) {
    doc.setFontSize(9);
    doc.setTextColor(0);
    doc.text(subtitle, pageWidth / 2, y + 19, { align: 'center' });
    y += 6;
  }

  const company = getCompanyInfo();
  const contact = company.contact || '';
  doc.setFontSize(9);
  doc.setTextColor(0);
  let contactY = y + 21;
  contact.split('\n').forEach((line: string) => {
    doc.text(line, pageWidth / 2, contactY, { align: 'center' });
    contactY += 4;
  });

  return contactY + 5;
};

/** Ajoute le pied de page (footer) sur la page courante */
export const addPDFFooter = (doc: any): void => {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const company = getCompanyInfo();
  doc.setFontSize(8);
  doc.setTextColor(150);
  doc.text(
    company.footer || 'Merci de votre confiance !',
    pageWidth / 2,
    pageHeight - 8,
    { align: 'center' }
  );
};

// --- Styles communs autoTable ---

export const tableHeadStyles = {
  fillColor: BRAND_GREEN,
  textColor: [255, 255, 255] as [number, number, number],
  fontStyle: 'bold' as const,
  halign: 'center' as const,
  valign: 'middle' as const,
  fontSize: 9,
};
