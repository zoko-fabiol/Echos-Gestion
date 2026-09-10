import React, { useState, useEffect } from 'react';
import { CheckCircle, AlertCircle, Info, AlertTriangle, X } from 'lucide-react';

export type ToastType = 'success' | 'error' | 'warning' | 'info';

export interface ToastMessage {
  id: string;
  message: string;
  type: ToastType;
}

// Global helper to show toast from anywhere (kept for compatibility with calls across codebase)
export const showToast = (message: string, type: ToastType = 'success') => {
  // Les notifications flottantes de ce type ont été définitivement supprimées à la demande de l'utilisateur.
  // Les retours d'actions passent désormais par les effets sonores adaptés et le voyant LED en temps réel sur la barre supérieure.
  if (typeof window !== 'undefined') {
    const event = new CustomEvent('show-toast', { detail: { message, type } });
    window.dispatchEvent(event);
  }
};

// Bind to window for compatibility with legacy sync engines or global scripts
if (typeof window !== 'undefined') {
  (window as any).showToast = showToast;
}

export const ToastContainer: React.FC = () => {
  // Composant supprimé définitivement de l'affichage.
  return null;
};

export default ToastContainer;
