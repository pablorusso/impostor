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

  useEffect(() => {
    if (roundId && roundId !== lastRoundId) {
      // A new round id from the server is the event that restarts all per-round UI state.
      /* eslint-disable react-hooks/set-state-in-effect */
      setLastRoundId(roundId);
      setWordRevealing(true);
      setCountdown(3);
      setWordHidden(false);
      /* eslint-enable react-hooks/set-state-in-effect */
    }
  }, [roundId, lastRoundId]);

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
