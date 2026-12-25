import { useCallback, useSyncExternalStore } from 'react';

const mediaQuery = (query) => (typeof window === 'undefined' ? undefined : window.matchMedia?.(query));

/** Whether a media query holds now, and again whenever the viewport changes. */
export default function useMediaQuery(query) {
  const subscribe = useCallback((onChange) => {
    const mq = mediaQuery(query);
    mq?.addEventListener?.('change', onChange);
    return () => mq?.removeEventListener?.('change', onChange);
  }, [query]);
  return useSyncExternalStore(
    subscribe,
    () => !!mediaQuery(query)?.matches,
    () => false,
  );
}
