import { useState } from 'react';

const BATCH_MODE_KEY = 'echo_batch_mode_active';

export function useBatchMode(initialValue = false) {
  const [isBatchMode, setIsBatchMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(BATCH_MODE_KEY);
      return saved !== null ? JSON.parse(saved) : initialValue;
    } catch (e) {
      return initialValue;
    }
  });

  const toggleBatchMode = (value?: boolean) => {
    setIsBatchMode((prev) => {
      const next = value !== undefined ? value : !prev;
      try {
        localStorage.setItem(BATCH_MODE_KEY, JSON.stringify(next));
      } catch (e) {
        // ignore
      }
      return next;
    });
  };

  return [isBatchMode, toggleBatchMode] as const;
}

export default useBatchMode;
