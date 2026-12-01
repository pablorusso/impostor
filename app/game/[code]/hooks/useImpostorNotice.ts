'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { PlayerState } from '../../../../lib/types';

// Long enough to outlast the countdown that hides the word when a round starts.
const IMPOSTOR_NOTICE_MS = 6000;

export interface ImpostorNotice {
  text: string;
  tone: 'info' | 'success';
}

/** A short-lived banner telling the table that an impostor was found. */
export function useImpostorNotice() {
  const [notice, setNotice] = useState<ImpostorNotice | null>(null);
  const timeoutRef = useRef<number | null>(null);

  const showNotice = useCallback((text: string, tone: ImpostorNotice['tone']) => {
    setNotice({ text, tone });
    if (timeoutRef.current) {
      window.clearTimeout(timeoutRef.current);
    }
    timeoutRef.current = window.setTimeout(() => {
      setNotice(null);
      timeoutRef.current = null;
    }, IMPOSTOR_NOTICE_MS);
  }, []);

  useEffect(() => {
    return () => {
      if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
    };
  }, []);

  return { notice, showNotice };
}

/**
 * Announces a found impostor when the count in the state goes up within a round. Reading it
 * from the state means the announcement does not depend on receiving the event.
 */
export function useAnnounceFoundImpostor(
  state: PlayerState | null,
  showNotice: (text: string, tone: ImpostorNotice['tone']) => void
) {
  const roundId = state?.round?.id;
  const foundImpostorCount = state?.round?.foundImpostorCount ?? 0;
  // The round and count of the previous render, to notice when the count goes up.
  const lastRef = useRef<{ roundId?: string; count: number }>({ count: 0 });

  useEffect(() => {
    const last = lastRef.current;
    lastRef.current = { roundId, count: foundImpostorCount };
    if (roundId && last.roundId === roundId && foundImpostorCount > last.count) {
      showNotice('Se encontró un impostor. Aún quedan impostores.', 'info');
    }
  }, [roundId, foundImpostorCount, showNotice]);
}
