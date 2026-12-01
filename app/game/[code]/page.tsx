"use client";
import { use, useCallback } from 'react';
import { Box, Typography } from '@mui/material';
import type { GameEvent } from '../../../lib/events';
import { ActiveRound } from './components/ActiveRound';
import { GameMissing, JoinForm, OtherGamePrompt, RecoveringCard, StatusScreen } from './components/EntryCards';
import { GameHeader } from './components/GameHeader';
import { Lobby, RulesCard } from './components/Lobby';
import { pageSx } from './components/styles';
import { useGameActions } from './hooks/useGameActions';
import { useGameFeedback } from './hooks/useGameFeedback';
import { useGameSession } from './hooks/useGameSession';
import { useAnnounceFoundImpostor, useImpostorNotice } from './hooks/useImpostorNotice';
import { useRoundReveal } from './hooks/useRoundReveal';

export default function GamePage({ params }: { params: Promise<{ code: string }> }) {
  const code = use(params).code.toUpperCase();
  const { notice, showNotice } = useImpostorNotice();

  const handleGameEvent = useCallback((event: GameEvent) => {
    // Finding the last impostor starts a new round, and a new round looks the same in the
    // state whatever caused it. The event is the only place that says why.
    if (event.type === 'impostor-found' && event.allFound === true) {
      showNotice('Se encontraron todos los impostores. Comienza una nueva ronda.', 'success');
    }
  }, [showNotice]);

  const session = useGameSession(code, handleGameEvent);
  const actions = useGameActions(code, session);
  const { state, playerId, name, join } = session;

  const reveal = useRoundReveal(state?.round?.id);
  useAnnounceFoundImpostor(state, showNotice);

  const isRoundActive = !!state?.round;
  const wordShown = isRoundActive && !reveal.wordRevealing && reveal.countdown === 0 && state?.wordForPlayer !== undefined;
  useGameFeedback(state, wordShown);

  if (session.initializing) {
    return (
      <StatusScreen code={code}>
        <Typography variant="body1" sx={{ color: '#1976d2' }}>
          ⏳ Cargando...
        </Typography>
      </StatusScreen>
    );
  }

  if (session.gameMissing) {
    return (
      <StatusScreen code={code}>
        <GameMissing />
      </StatusScreen>
    );
  }

  // Joined, but the first state has not arrived yet.
  const recovering = !!playerId && !state;

  return (
    <Box sx={pageSx}>
      <GameHeader code={code} copyDisabled={actions.isSubmitting} />

      {!playerId && !session.otherGameCode && (
        <JoinForm
          name={name}
          onNameChange={session.setName}
          onJoin={join}
          joining={session.joining}
          error={session.error}
        />
      )}

      {!playerId && session.otherGameCode && (
        <OtherGamePrompt
          code={code}
          otherGameCode={session.otherGameCode}
          joining={session.joining}
          onJoinHere={() => {
            // Without a saved name, dismissing the prompt shows the form that asks for one.
            session.dismissOtherGame();
            if (name) join(name);
          }}
        />
      )}

      {recovering && <RecoveringCard />}

      {playerId && state && !isRoundActive && <Lobby state={state} playerId={playerId} actions={actions} />}

      {playerId && state && isRoundActive && (
        <ActiveRound state={state} playerId={playerId} actions={actions} reveal={reveal} notice={notice} />
      )}

      {!isRoundActive && !recovering && <RulesCard />}
    </Box>
  );
}
