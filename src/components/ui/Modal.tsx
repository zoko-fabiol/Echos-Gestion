// ============================================================
// src/components/ui/Modal.tsx
// Composant Modal générique basé sur React Portal.
// Le portal rend le contenu directement dans document.body,
// contournant tout contexte overflow/transform du Layout.
// ============================================================

import React, { useEffect, useRef } from 'react';
import ReactDOM from 'react-dom';
import { X, Repeat } from 'lucide-react';
import { useBatchMode } from '../../hooks/useBatchMode';

interface ModalProps {
  /** Si true, la modale est visible */
  isOpen: boolean;
  /** Callback de fermeture */
  onClose: () => void;
  /** Titre affiché dans le header */
  title?: React.ReactNode;
  /** Contenu de la modale */
  children: React.ReactNode;
  /** Largeur max Tailwind : 'sm' | 'md' | 'lg' | 'xl' | '2xl' */
  size?: 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  /** Icône optionnelle dans le header */
  icon?: React.ReactNode;
  /** Si true, ferme la modale au clic sur l'overlay */
  closeOnOverlay?: boolean;
  /** Si true, affiche le commutateur de saisie à la chaîne */
  showBatchToggle?: boolean;
  /** État du mode saisie à la chaîne */
  batchMode?: boolean;
  /** Callback lors du changement du mode saisie à la chaîne */
  onBatchModeChange?: (active: boolean) => void;
}

const sizeClasses: Record<string, string> = {
  sm:  'max-w-sm',
  md:  'max-w-md',
  lg:  'max-w-lg',
  xl:  'max-w-xl',
  '2xl': 'max-w-2xl',
};

export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  children,
  size = 'md',
  icon,
  closeOnOverlay = true,
  showBatchToggle = false,
  batchMode,
  onBatchModeChange,
}) => {
  const [globalBatchMode, toggleGlobalBatchMode] = useBatchMode();
  const effectiveBatchMode = batchMode !== undefined ? batchMode : globalBatchMode;
  const handleToggleBatch = () => {
    const nextVal = !effectiveBatchMode;
    if (onBatchModeChange) {
      onBatchModeChange(nextVal);
    } else {
      toggleGlobalBatchMode(nextVal);
    }
  };

  // Empêche la fermeture intempestive lors de la sélection de texte qui déborde sur l'overlay
  const isMouseDownOnOverlay = useRef(false);

  // Bloquer le défilement du body lorsque la modale est ouverte
  useEffect(() => {
    if (!isOpen) return;
    const original = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = original; };
  }, [isOpen]);

  // Fermer au clavier (Escape) ou au bouton retour Android
  useEffect(() => {
    if (!isOpen) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const handleAndroidBack = (e: Event) => {
      e.preventDefault();
      onClose();
    };
    document.addEventListener('keydown', handler);
    window.addEventListener('android-back-button', handleAndroidBack);
    return () => {
      document.removeEventListener('keydown', handler);
      window.removeEventListener('android-back-button', handleAndroidBack);
    };
  }, [isOpen, onClose]);

  const handleOverlayMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    isMouseDownOnOverlay.current = (e.target === e.currentTarget);
  };

  const handleOverlayClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!closeOnOverlay) return;

    // Si le clic n'a pas débuté directement sur l'overlay (ex: sélection de texte ayant glissé hors de la modale)
    if (!isMouseDownOnOverlay.current) return;
    isMouseDownOnOverlay.current = false;

    // Si du texte a été sélectionné, ne jamais fermer
    const selection = window.getSelection();
    if (selection && selection.toString().trim().length > 0) {
      return;
    }

    if (e.target === e.currentTarget) {
      onClose();
    }
  };

  if (!isOpen) return null;

  return ReactDOM.createPortal(
    // Overlay – rendu directement dans <body>, jamais affecté par overflow parent
    <div
      className="fixed top-0 left-0 w-screen h-screen z-[9999] flex items-center justify-center p-2 sm:p-4 bg-slate-950/60 backdrop-blur-sm"
      onMouseDown={closeOnOverlay ? handleOverlayMouseDown : undefined}
      onClick={closeOnOverlay ? handleOverlayClick : undefined}
    >
      {/* Boîte de dialogue */}
      <div
        className={`relative w-full ${sizeClasses[size]} bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl rounded-2xl flex flex-col max-h-[90vh] animate-fade-scale`}
        onMouseDown={(e) => {
          isMouseDownOnOverlay.current = false;
          e.stopPropagation();
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header (fixe en haut) */}
        {title !== undefined && (
          <div className="flex items-center justify-between px-4 sm:px-6 py-3 sm:py-4 border-b border-slate-100 dark:border-slate-800 flex-shrink-0">
            <div className="flex items-center gap-2">
              {icon && <span className="text-brand">{icon}</span>}
              {typeof title === 'string' ? (
                <h3 className="font-bold text-slate-800 dark:text-white">{title}</h3>
              ) : (
                title
              )}
            </div>
            <div className="flex items-center gap-2">
              {showBatchToggle && (
                <button
                  type="button"
                  onClick={handleToggleBatch}
                  title={
                    effectiveBatchMode
                      ? 'Mode Saisie à la chaîne ACTIF : La modale reste ouverte après validation'
                      : 'Activer le Mode Saisie à la chaîne (saisies multiples à la suite)'
                  }
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold transition-all duration-200 cursor-pointer ${
                    effectiveBatchMode
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/40 shadow-sm'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700 border border-transparent'
                  }`}
                >
                  <Repeat className={`w-3.5 h-3.5 ${effectiveBatchMode ? 'text-emerald-500 animate-spin-slow' : ''}`} />
                  <span className="hidden sm:inline">Saisie à la chaîne</span>
                  <span className={`w-2 h-2 rounded-full ${effectiveBatchMode ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Corps scrollable */}
        <div className="flex-1 overflow-y-auto">
          {children}
        </div>
      </div>
    </div>,
    document.body
  );
};

export default Modal;
