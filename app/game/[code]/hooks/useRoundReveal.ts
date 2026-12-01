'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * The staged reveal of a round's word: a three-second countdown, then the word. Everything
 * here restarts whenever the server reports a round with a new id.
 */
export function useRoundReveal(roundId: string | undefined) {
  const [lastRoundId, setLastRoundId] = useState<string | null>(null);
  const [wordRevealing, setWordRevealing] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [wordHidden, setWordHidden] = useState(false);

  // A new round id from the server is the event that restarts all per-round UI state. It is
  // done while rendering, not in an effect: React then discards this render and starts over
  // with the countdown, so the new word is never on screen before it.
  if (roundId && roundId !== lastRoundId) {
    setLastRoundId(roundId);
    setWordRevealing(true);
    setCountdown(3);
    setWordHidden(false);
  }

  useEffect(() => {
    if (countdown > 0) {
      const timer = setTimeout(() => {
        setCountdown(countdown - 1);
      }, 1000);
      return () => clearTimeout(timer);
    } else if (wordRevealing && countdown === 0) {
      // Leaves time for the slide-in animation of the word to finish.
      setTimeout(() => {
        setWordRevealing(false);
      }, 500);
    }
  }, [countdown, wordRevealing]);

  const toggleWordHidden = useCallback(() => setWordHidden(hidden => !hidden), []);

  return { wordRevealing, countdown, wordHidden, toggleWordHidden };
}

export type RoundReveal = ReturnType<typeof useRoundReveal>;
