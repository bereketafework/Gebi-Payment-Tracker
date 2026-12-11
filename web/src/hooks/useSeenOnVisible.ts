import { useEffect, useRef } from 'react';
import { realtime } from '../realtime/manager';

/**
 * Attach the returned ref to a transaction row: once at least half of it is on screen while the tab
 * is visible, the transaction is acknowledged as SEEN (batched, idempotent server-side).
 */
export function useSeenOnVisible<T extends HTMLElement>(transactionId: string) {
  const ref = useRef<T>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || !realtime.isUnseen(transactionId)) return;
    if (typeof IntersectionObserver === 'undefined') {
      realtime.markSeen(transactionId);
      return;
    }
    let visible = false;
    const observer = new IntersectionObserver(
      (entries) => {
        visible = entries.some((e) => e.isIntersecting && e.intersectionRatio >= 0.5);
        if (visible) realtime.markSeen(transactionId);
      },
      { threshold: [0.5] },
    );
    observer.observe(el);
    const recheck = () => {
      if (visible) realtime.markSeen(transactionId);
    };
    window.addEventListener('gebi:recheck-seen', recheck);
    return () => {
      observer.disconnect();
      window.removeEventListener('gebi:recheck-seen', recheck);
    };
  }, [transactionId]);

  return ref;
}
