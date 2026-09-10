// ============================================================
// src/components/ui/SearchInput.tsx
// Champ de recherche universel ergonomique avec bouton clear et raccourci
// ============================================================

import React, { useRef } from 'react';
import { Search, X } from 'lucide-react';

interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  autoFocus?: boolean;
  size?: 'sm' | 'md';
}

export const SearchInput: React.FC<SearchInputProps> = ({
  value,
  onChange,
  placeholder = 'Rechercher...',
  className = '',
  inputClassName = '',
  autoFocus = false,
  size = 'md',
}) => {
  const inputRef = useRef<HTMLInputElement>(null);

  const handleClear = () => {
    onChange('');
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape' && value) {
      e.stopPropagation();
      handleClear();
    }
  };

  const isSmall = size === 'sm';

  return (
    <div className={`relative flex items-center ${className}`}>
      <Search className={`${isSmall ? 'w-3.5 h-3.5 left-2.5' : 'w-4 h-4 left-3'} text-slate-400 dark:text-slate-500 absolute pointer-events-none transition-colors`} />
      
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        autoFocus={autoFocus}
        className={`w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/80 text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand shadow-2xs ${
          isSmall
            ? 'pl-8 pr-7 py-1.5 text-xs'
            : 'pl-9 pr-8 py-2 text-xs sm:text-sm'
        } ${inputClassName}`}
      />

      {value && (
        <button
          type="button"
          onClick={handleClear}
          title="Effacer la recherche (Échap)"
          className={`absolute ${isSmall ? 'right-2' : 'right-2.5'} p-0.5 rounded-full text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors`}
        >
          <X className={isSmall ? 'w-3 h-3' : 'w-3.5 h-3.5'} />
        </button>
      )}
    </div>
  );
};

export default SearchInput;
