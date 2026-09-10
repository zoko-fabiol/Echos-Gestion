// ============================================================
// src/components/CommandPalette.tsx
// Command Palette universelle (Ctrl+K) — Navigation, Produits, RH
// ============================================================

import React, { useState, useEffect, useRef, useMemo } from 'react';
import ReactDOM from 'react-dom';
import { 
  Search, X, LayoutDashboard, Users, CalendarDays, Coins, 
  LayoutGrid, ShoppingCart, Package, CreditCard, Factory, 
  ShieldAlert, Settings, ArrowRight, CornerDownLeft, 
  MapPin, Phone, AlertCircle
} from 'lucide-react';
import { useAuth, TabId } from '../context/AuthContext';
import { useCollection, useRhAppData } from '../hooks/useFirestore';
import { Product, RhEmployee } from '../types/database';
import { matchesSearch } from '../utils/searchHelpers';

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigate: (tabId: TabId) => void;
  onAddToCart?: (product: Product) => void;
}

interface PaletteItem {
  id: string;
  category: 'Navigation' | 'Produits & Stock' | 'Personnel (RH)' | 'Actions Rapides';
  title: string;
  subtitle?: string;
  badge?: string;
  badgeColor?: string;
  icon: React.ReactNode;
  action: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  isOpen,
  onClose,
  onNavigate,
  onAddToCart,
}) => {
  const { hasAccess } = useAuth();
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Firestore Data for live search
  const products = useCollection<Product>('inventory');
  const rhData = useRhAppData();
  const employees: RhEmployee[] = rhData?.employees || [];

  // Focus input on open & reset query
  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [isOpen]);

  // Keyboard shortcut listener for Escape
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  // 1. Navigation items
  const navItems: PaletteItem[] = useMemo(() => {
    const all = [
      { id: 'dashboard', title: 'RH Tableau de bord', icon: <LayoutDashboard className="w-4 h-4 text-emerald-500" /> },
      { id: 'employes', title: 'Effectifs & Employés', icon: <Users className="w-4 h-4 text-blue-500" /> },
      { id: 'pointage', title: 'Présences & Pointage', icon: <CalendarDays className="w-4 h-4 text-amber-500" /> },
      { id: 'salaires', title: 'Calcul des Salaires & Paie', icon: <Coins className="w-4 h-4 text-yellow-500" /> },
      { id: 'catalogue', title: 'Catalogue Produits', icon: <LayoutGrid className="w-4 h-4 text-purple-500" /> },
      { id: 'caisse', title: 'Caisse & Point de Vente (POS)', icon: <ShoppingCart className="w-4 h-4 text-emerald-500" /> },
      { id: 'stock', title: 'Inventaire & Gestion des Stocks', icon: <Package className="w-4 h-4 text-indigo-500" /> },
      { id: 'transactions', title: 'Transactions, Dépenses & Ventes', icon: <CreditCard className="w-4 h-4 text-rose-500" /> },
      { id: 'production', title: 'Suivi de Production & Matières', icon: <Factory className="w-4 h-4 text-teal-500" /> },
      { id: 'comptes', title: 'Gestion des Utilisateurs & Rôles', icon: <ShieldAlert className="w-4 h-4 text-slate-500" /> },
      { id: 'settings', title: 'Paramètres & Configuration', icon: <Settings className="w-4 h-4 text-slate-400" /> },
    ];

    return all
      .filter(item => hasAccess(item.id as TabId, 'view'))
      .map(item => ({
        id: `nav-${item.id}`,
        category: 'Navigation',
        title: item.title,
        subtitle: `Ouvrir l'onglet ${item.title}`,
        icon: item.icon,
        action: () => {
          onNavigate(item.id as TabId);
          onClose();
        }
      }));
  }, [hasAccess, onNavigate, onClose]);

  // 2. Filtered Items based on query
  const filteredItems: PaletteItem[] = useMemo(() => {
    const q = query.trim();

    // Matching Navigation
    const matchedNav = navItems.filter(item => 
      !q || matchesSearch(item.title, q) || matchesSearch(item.subtitle, q)
    );

    // Matching Products (max 8)
    const matchedProducts: PaletteItem[] = (!q ? [] : products
      .filter(p => matchesSearch(p.name, q) || matchesSearch(p.category, q))
      .slice(0, 8)
      .map(p => {
        const isRaw = p.type === 'raw';
        const isLow = p.stock <= 5;
        return {
          id: `prod-${p.id}`,
          category: 'Produits & Stock',
          title: p.name,
          subtitle: `${p.category || 'Non classé'} • ${isRaw ? 'Matière première' : 'Produit fini'} • ${p.salePrice ? p.salePrice.toLocaleString() + ' F' : ''}`,
          badge: `Stock: ${p.stock}`,
          badgeColor: isLow ? 'bg-red-500/15 text-red-600 dark:text-red-400 border-red-500/30' : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
          icon: <Package className={`w-4 h-4 ${isLow ? 'text-red-500' : 'text-emerald-500'}`} />,
          action: () => {
            if (!isRaw && onAddToCart) {
              onAddToCart(p);
              onNavigate('caisse');
            } else {
              onNavigate('stock');
            }
            onClose();
          }
        };
      }));

    // Matching Employees (max 8)
    const matchedEmployees: PaletteItem[] = (!q ? [] : employees
      .filter(emp => 
        matchesSearch(`${emp.prenom} ${emp.nom}`, q) || 
        matchesSearch(emp.site, q) || 
        matchesSearch(emp.contact, q)
      )
      .slice(0, 8)
      .map(emp => {
        const isDismissed = emp.statut === 'renvoye';
        return {
          id: `emp-${emp.id}`,
          category: 'Personnel (RH)',
          title: `${emp.prenom} ${emp.nom}`,
          subtitle: `${emp.site} • ${emp.type === 'temporaire' ? 'Temporaire' : 'Permanent / CDI'} • ${emp.contact || 'Sans contact'}`,
          badge: isDismissed ? 'Renvoyé' : 'Actif',
          badgeColor: isDismissed ? 'bg-red-500/15 text-red-600 border-red-500/30' : 'bg-emerald-500/15 text-emerald-600 border-emerald-500/30',
          icon: <Users className="w-4 h-4 text-blue-500" />,
          action: () => {
            onNavigate('employes');
            onClose();
          }
        };
      }));

    return [...matchedNav, ...matchedProducts, ...matchedEmployees];
  }, [query, navItems, products, employees, onNavigate, onAddToCart, onClose]);

  // Keep selected index in bounds
  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  // Keyboard navigation inside the palette
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (filteredItems.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex(prev => (prev + 1) % filteredItems.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex(prev => (prev - 1 + filteredItems.length) % filteredItems.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const current = filteredItems[selectedIndex];
      if (current) current.action();
    }
  };

  if (!isOpen) return null;

  // Group items by category for visual sections
  const groupedCategories = filteredItems.reduce((acc, item, index) => {
    if (!acc[item.category]) acc[item.category] = [];
    acc[item.category].push({ item, index });
    return acc;
  }, {} as Record<string, { item: PaletteItem; index: number }[]>);

  return ReactDOM.createPortal(
    <div 
      className="fixed inset-0 z-[10000] flex items-start justify-center pt-16 sm:pt-24 p-4 bg-slate-950/70 backdrop-blur-md animate-fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div 
        className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[75vh] animate-fade-scale"
        onClick={e => e.stopPropagation()}
      >
        {/* Search Header */}
        <div className="flex items-center px-4 py-3.5 border-b border-slate-100 dark:border-slate-800/80 gap-3">
          <Search className="w-5 h-5 text-brand flex-shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Rechercher une page, un produit, un employé, ou taper une action..."
            className="flex-1 bg-transparent border-0 text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 text-sm sm:text-base focus:outline-none"
          />
          {query && (
            <button
              onClick={() => setQuery('')}
              className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <span className="hidden sm:inline-block text-2xs px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-500 border border-slate-200 dark:border-slate-700 font-mono">
            Échap
          </span>
        </div>

        {/* Results List */}
        <div ref={listRef} className="flex-1 overflow-y-auto p-2 sm:p-3 space-y-4">
          {filteredItems.length === 0 ? (
            <div className="py-12 text-center text-slate-400">
              <AlertCircle className="w-8 h-8 mx-auto mb-2 opacity-50" />
              <p className="text-sm font-medium">Aucun résultat trouvé pour « {query} »</p>
              <p className="text-xs text-slate-500 mt-1">Essayez un autre mot-clé ou naviguez via le menu.</p>
            </div>
          ) : (
            Object.entries(groupedCategories).map(([category, entries]) => (
              <div key={category} className="space-y-1">
                <div className="px-3 py-1 text-4xs font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest">
                  {category}
                </div>
                {entries.map(({ item, index }) => {
                  const isSelected = selectedIndex === index;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={item.action}
                      onMouseEnter={() => setSelectedIndex(index)}
                      className={`w-full text-left px-3 py-2.5 rounded-xl flex items-center justify-between gap-3 transition-all duration-150 cursor-pointer ${
                        isSelected 
                          ? 'bg-brand/10 dark:bg-brand/20 text-slate-900 dark:text-white border border-brand/30 shadow-2xs' 
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50 border border-transparent'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className={`p-2 rounded-lg flex-shrink-0 ${isSelected ? 'bg-brand text-white shadow-xs' : 'bg-slate-100 dark:bg-slate-800'}`}>
                          {item.icon}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold truncate leading-snug">
                            {item.title}
                          </p>
                          {item.subtitle && (
                            <p className="text-xs text-slate-400 dark:text-slate-500 truncate mt-0.5">
                              {item.subtitle}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 flex-shrink-0">
                        {item.badge && (
                          <span className={`text-2xs px-2 py-0.5 rounded-full border font-semibold ${item.badgeColor || 'bg-slate-100 text-slate-600'}`}>
                            {item.badge}
                          </span>
                        )}
                        {isSelected && (
                          <CornerDownLeft className="w-4 h-4 text-brand animate-pulse hidden sm:inline" />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        {/* Footer shortcuts helper */}
        <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950/80 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-2xs text-slate-400">
          <div className="flex items-center gap-3">
            <span><kbd className="font-mono bg-slate-200 dark:bg-slate-800 px-1.5 py-0.5 rounded text-slate-600 dark:text-slate-300">↑</kbd> <kbd className="font-mono bg-slate-200 dark:bg-slate-800 px-1.5 py-0.5 rounded text-slate-600 dark:text-slate-300">↓</kbd> Naviguer</span>
            <span><kbd className="font-mono bg-slate-200 dark:bg-slate-800 px-1.5 py-0.5 rounded text-slate-600 dark:text-slate-300">Entrée</kbd> Valider</span>
          </div>
          <span className="font-medium text-brand">Echo Gestion • Recherche Rapide</span>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default CommandPalette;
