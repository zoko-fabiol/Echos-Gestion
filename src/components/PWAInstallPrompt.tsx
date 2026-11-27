import React, { useEffect, useState } from 'react';
import { Download } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/**
 * Bouton d'installation PWA discret.
 * Apparaît automatiquement quand le navigateur détecte que l'app est installable.
 * Disparaît une fois installée.
 */
export default function PWAInstallPrompt() {
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    // Masquer dans le shell Desktop natif (C++ WebView2 ou Electron) ou mode PWA standalone
    if (
      (window as any).ECHO_NATIVE_CPP?.isNativeCpp ||
      (window as any).electronAPI?.isElectron ||
      window.matchMedia('(display-mode: standalone)').matches
    ) {
      setIsInstalled(true);
      return;
    }

    const handler = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as BeforeInstallPromptEvent);
      setIsVisible(true);
    };

    window.addEventListener('beforeinstallprompt', handler);

    window.addEventListener('appinstalled', () => {
      setIsInstalled(true);
      setIsVisible(false);
      setInstallEvent(null);
      console.info('[PWA] Application installée avec succès.');
    });

    return () => {
      window.removeEventListener('beforeinstallprompt', handler);
    };
  }, []);

  const handleInstall = async () => {
    if (!installEvent) return;
    await installEvent.prompt();
    const { outcome } = await installEvent.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setIsVisible(false);
    }
    setInstallEvent(null);
  };

  if (!isVisible || isInstalled) return null;

  return (
    <button
      onClick={handleInstall}
      title="Installer Echo Gestion sur cet appareil"
      className="
        fixed bottom-4 right-4 z-50
        flex items-center gap-2 px-3 py-2
        bg-green-800 hover:bg-green-700
        text-white text-xs font-medium
        rounded-full shadow-lg
        transition-all duration-300
        hover:scale-105 active:scale-95
      "
    >
      <Download size={14} />
      Installer l'app
    </button>
  );
}
