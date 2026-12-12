import { createContext, useContext, useEffect, useState } from 'react';
import { readStorefrontDirectory } from '../services/storefront-support-api.js';

const Directory = createContext({ status: 'idle' });

export function StorefrontDirectoryProvider({ enabled, children }) {
  const [state, setState] = useState({ status: 'loading' });
  useEffect(() => {
    if (!enabled) return undefined;
    const controller = new AbortController();
    readStorefrontDirectory({ signal: controller.signal })
      .then(data => {
        if (!controller.signal.aborted) setState({ status: 'ready', ...data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: 'error' });
      });
    return () => controller.abort();
  }, [enabled]);
  return <Directory.Provider value={enabled ? state : { status: 'idle' }}>{children}</Directory.Provider>;
}

export function useStorefrontDirectory() {
  return useContext(Directory);
}
