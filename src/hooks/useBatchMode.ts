import { useState, useEffect } from 'react';

const BATCH_MODE_KEY = 'echo_batch_mode_active';

// Module-level global state shared by all hook instances
let globalBatchMode: boolean = (() => {
  try {
    const saved = localStorage.getItem(BATCH_MODE_KEY);
    return saved !== null ? JSON.parse(saved) : false;
  } catch {
    return false;
  }
})();

const listeners = new Set<(val: boolean) => void>();

function notifyListeners(newVal: boolean) {
  globalBatchMode = newVal;
  try {
    localStorage.setItem(BATCH_MODE_KEY, JSON.stringify(newVal));
  } catch {}
  listeners.forEach(listener => listener(newVal));
  window.dispatchEvent(new CustomEvent('echo-batch-mode-change', { detail: newVal }));
}

export function useBatchMode(initialValue = false) {
  const [isBatchMode, setIsBatchMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(BATCH_MODE_KEY);
      if (saved !== null) {
        globalBatchMode = JSON.parse(saved);
        return globalBatchMode;
      }
    } catch {}
    return globalBatchMode || initialValue;
  });

  useEffect(() => {
    // Sync current state with global in case it changed before mount
    try {
      const saved = localStorage.getItem(BATCH_MODE_KEY);
      if (saved !== null) {
        const val = JSON.parse(saved);
        if (val !== isBatchMode) {
          globalBatchMode = val;
          setIsBatchMode(val);
        }
      }
    } catch {}

    const listener = (val: boolean) => {
      setIsBatchMode(val);
    };

    listeners.add(listener);

    const handleStorage = (e: StorageEvent) => {
      if (e.key === BATCH_MODE_KEY && e.newValue !== null) {
        try {
          const val = JSON.parse(e.newValue);
          notifyListeners(val);
        } catch {}
      }
    };

    const handleCustom = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (typeof detail === 'boolean') {
        setIsBatchMode(detail);
      }
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener('echo-batch-mode-change', handleCustom);

    return () => {
      listeners.delete(listener);
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('echo-batch-mode-change', handleCustom);
    };
  }, []);

  const toggleBatchMode = (value?: boolean) => {
    const next = value !== undefined ? value : !globalBatchMode;
    notifyListeners(next);
  };

  return [isBatchMode, toggleBatchMode] as const;
}

export default useBatchMode;
