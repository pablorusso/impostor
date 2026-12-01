'use client';

import { useCallback, useEffect, useRef } from 'react';
import { PlayerState } from '../../../../lib/types';

function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent);
}

function audioContextClass(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  return window.AudioContext || (window as any).webkitAudioContext || null;
}

/**
 * A function that buzzes the phone. iOS has no vibration API, so there it plays a short low
 * tone instead; the audio context for it has to be created from a user gesture, which the
 * first touch or click on the page provides.
 */
function useHaptics(): () => void {
  const audioContextRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    const unlockAudio = () => {
      try {
        const AudioContextClass = audioContextClass();
        if (!AudioContextClass) return;

        if (!audioContextRef.current) {
          audioContextRef.current = new AudioContextClass();
        } else if (audioContextRef.current.state === 'suspended') {
          audioContextRef.current.resume();
        }
      } catch (error) {
        console.warn('[Vibration] Unable to unlock audio context:', error);
      }
    };

    window.addEventListener('touchstart', unlockAudio, { once: true });
    window.addEventListener('click', unlockAudio, { once: true });

    return () => {
      window.removeEventListener('touchstart', unlockAudio);
      window.removeEventListener('click', unlockAudio);
    };
  }, []);

  const playTone = useCallback(() => {
    try {
      const AudioContextClass = audioContextClass();
      if (!AudioContextClass) return;

      if (!audioContextRef.current) {
        audioContextRef.current = new AudioContextClass();
      }
      const ctx = audioContextRef.current;
      if (ctx.state === 'suspended') {
        ctx.resume();
      }

      // A brief low-frequency pulse, the closest thing to a buzz a speaker can do.
      const duration = 0.12;
      const oscillator = ctx.createOscillator();
      const gainNode = ctx.createGain();

      oscillator.type = 'square';
      oscillator.frequency.setValueAtTime(120, ctx.currentTime);

      gainNode.gain.setValueAtTime(0.0001, ctx.currentTime);
      gainNode.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + 0.01);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);

      oscillator.connect(gainNode);
      gainNode.connect(ctx.destination);

      oscillator.start();
      oscillator.stop(ctx.currentTime + duration);
    } catch (error) {
      console.warn('[Vibration] Fallback haptic failed:', error);
    }
  }, []);

  return useCallback(() => {
    if (typeof navigator === 'undefined') return;

    if ('vibrate' in navigator && typeof navigator.vibrate === 'function') {
      try {
        // Some browsers refuse a pattern but accept a single pulse.
        if (!navigator.vibrate([200, 100, 200])) {
          navigator.vibrate(300);
        }
      } catch (error) {
        console.warn('[Vibration] Failed to vibrate:', error);
      }
      return;
    }

    if (isIOSDevice()) playTone();
  }, [playTone]);
}

/**
 * Buzzes the phone at the two moments a player has to look at it: when the turn becomes
 * theirs, and when the word of a new round is shown.
 */
export function useGameFeedback(state: PlayerState | null, wordShown: boolean) {
  const vibrate = useHaptics();
  const wasMyTurnRef = useRef(false);
  const vibratedRoundRef = useRef<string | undefined>(undefined);

  const roundId = state?.round?.id;
  const isMyTurn = state?.isMyTurn;

  useEffect(() => {
    if (roundId && isMyTurn !== undefined) {
      if (isMyTurn && !wasMyTurnRef.current) vibrate();
      wasMyTurnRef.current = isMyTurn;
    }
  }, [isMyTurn, roundId, vibrate]);

  useEffect(() => {
    // Once per round: the word stays on screen through many renders.
    if (wordShown && roundId && vibratedRoundRef.current !== roundId) {
      vibratedRoundRef.current = roundId;
      vibrate();
    }
  }, [wordShown, roundId, vibrate]);
}
