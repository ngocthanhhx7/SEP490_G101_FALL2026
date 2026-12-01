import { useEffect, useRef } from 'react';

export function usePickupSelection(api, onChange) {
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);

  function toggle(enabled) {
    request.current?.abort();
    onChange(enabled ? { addressId: '', status: 'idle' } : null);
  }

  async function changeAddress(addressId) {
    request.current?.abort();
    if (!addressId) {
      onChange({ addressId: '', status: 'idle' });
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    onChange({ addressId, status: 'loading' });
    try {
      const quote = await api.pickupQuote({ addressId }, { signal: controller.signal });
      if (!controller.signal.aborted) onChange({ addressId, status: quote?.allowed ? 'ready' : 'exceeded', quote });
    } catch {
      if (!controller.signal.aborted) onChange({ addressId, status: 'error' });
    }
  }

  return { changeAddress, toggle };
}
