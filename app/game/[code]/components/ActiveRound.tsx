'use client';

import { Box, Button, Card, Stack, Typography } from '@mui/material';
import { PlayerState } from '../../../../lib/types';
import { CATEGORY_DISPLAY_INFO } from '../../../../lib/words';
import { GameActions } from '../hooks/useGameActions';
import { ImpostorNotice } from '../hooks/useImpostorNotice';
import { RoundReveal } from '../hooks/useRoundReveal';
import { PlayerGrid } from './PlayerGrid';
import { WordCard } from './WordCard';
import { cardSx } from './styles';

const roundCardSx = { ...cardSx, textAlign: 'left' } as const;

function TurnIndicator({ state }: { state: PlayerState }) {
  return (
    <Box sx={{
      p: 2,
      bgcolor: '#e8f5e8',
      borderRadius: 2,
      border: '2px solid #4caf50',
      animation: 'slideInFromTop 0.8s ease-out both',
      '@keyframes slideInFromTop': {
        '0%': {
          opacity: 0,
          transform: 'translateY(-30px)',
          maxHeight: '0px',
          padding: '0 16px',
          marginBottom: '0px'
        },
        '100%': {
          opacity: 1,
          transform: 'translateY(0)',
          maxHeight: '200px',
          padding: '16px',
          marginBottom: '0px'
        }
      }
    }}>
      <Typography variant="h6" sx={{ color: '#2e7d32', textAlign: 'center' }}>
        {state.isMyTurn
          ? (<span>🫵 <strong>¡Es tu turno!</strong></span>)
          : (<span>👉 Turno de: <strong>{state.currentTurnPlayer?.name}</strong></span>)}
      </Typography>
    </Box>
  );
}

function NoticeBanner({ notice }: { notice: ImpostorNotice }) {
  const success = notice.tone === 'success';
  return (
    <Box
      sx={{
        mt: 2,
        mb: 1,
        p: 1.5,
        borderRadius: 2,
        border: '1px solid',
        borderColor: success ? '#4caf50' : '#90caf9',
        bgcolor: success ? '#e8f5e8' : '#e3f2fd',
        animation: 'fadeIn 0.5s ease-out',
        '@keyframes fadeIn': {
          '0%': { opacity: 0, transform: 'translateY(-10px)' },
          '100%': { opacity: 1, transform: 'translateY(0)' }
        }
      }}
    >
      <Typography sx={{ color: success ? '#2e7d32' : '#1565c0', fontSize: 14, textAlign: 'center', fontWeight: 'bold' }}>
        {notice.text}
      </Typography>
    </Box>
  );
}

interface ActiveRoundProps {
  state: PlayerState;
  playerId: string;
  actions: GameActions;
  reveal: RoundReveal;
  notice: ImpostorNotice | null;
}

/** A round in play: whose turn it is, this player's word, and the host's controls. */
export function ActiveRound({ state, playerId, actions, reveal, notice }: ActiveRoundProps) {
  const { isSubmitting, isKicking, submittingAction } = actions;
  const foundImpostorCount = state.round?.foundImpostorCount ?? 0;
  const category = state.categoryForPlayer;
  const categoryName = category
    ? CATEGORY_DISPLAY_INFO[category as keyof typeof CATEGORY_DISPLAY_INFO]?.name
    : undefined;
  const wordText = state.wordForPlayer === null ? '🎭 Eres el IMPOSTOR' : state.wordForPlayer ?? '...';
  // With a fixed number of impostors everyone knows how many are left; the button only
  // matters when the game draws the number from a range.
  const showImpostorButton = state.game.impostorCountMin !== state.game.impostorCountMax;

  return (
    <>
      <Card sx={roundCardSx}>
        <Typography variant="h6" sx={{ fontWeight: 700, color: '#e64a19', mb: 2 }}>
          🎮 Ronda Actual
        </Typography>

        {state.currentTurnPlayer && (
          <Box sx={{ mb: 2 }}>
            <TurnIndicator state={state} />

            {state.isHost && (
              <Button
                variant="contained"
                color="success"
                size="large"
                sx={{ fontSize: 18, px: 3, py: 1.5, borderRadius: 3, width: '100%', mt: 0.5 }}
                onClick={actions.nextTurn}
                disabled={isSubmitting}
              >
                {submittingAction === 'next-turn' && isSubmitting ? '⏳...' : 'Siguiente jugador'}
              </Button>
            )}
          </Box>
        )}

        <Box>
          <WordCard text={wordText} categoryName={categoryName} reveal={reveal} />

          {/* For every player, not only the host: the host is the one who pressed the
              button, the rest of the table is who needs to be told. */}
          {notice && <NoticeBanner notice={notice} />}
          {foundImpostorCount > 0 && (
            <Typography sx={{ mt: 1, fontSize: 14, textAlign: 'center', color: '#1565c0' }}>
              Impostores encontrados en esta ronda: {foundImpostorCount}
            </Typography>
          )}

          {state.isHost && !reveal.wordRevealing && (
            <Stack direction="row" spacing={1} sx={{ mt: 0.5, width: '100%' }}>
              {showImpostorButton && (
                <Button
                  variant="contained"
                  color="warning"
                  size="large"
                  sx={{ fontSize: 16, px: 2, py: 1.5, borderRadius: 3, flex: 1, lineHeight: 1.2 }}
                  onClick={actions.reportImpostorFound}
                  disabled={isSubmitting}
                >
                  {submittingAction === 'impostor-found' && isSubmitting ? '⏳...' : '¡Impostor!'}
                </Button>
              )}
              <Button
                variant="contained"
                color="primary"
                size="large"
                sx={{ fontSize: 16, px: 2, py: 1.5, borderRadius: 3, flex: 1, lineHeight: 1.2 }}
                onClick={actions.nextRound}
                disabled={isSubmitting}
              >
                {isSubmitting ? '⏳...' : 'Siguiente palabra'}
              </Button>
            </Stack>
          )}
        </Box>
      </Card>

      <Card sx={roundCardSx}>
        <Typography variant="h6" sx={{ fontWeight: 700, color: '#e64a19', mb: 2 }}>
          🧑‍🤝‍🧑 Jugadores
        </Typography>
        <PlayerGrid
          players={state.game.players}
          playerId={playerId}
          gridTemplateColumns="repeat(2, 1fr)"
          canLeave
          canKick={state.game.allowAllKick || state.isHost}
          leaveDisabled={isSubmitting}
          kickDisabled={isSubmitting || isKicking}
          onLeave={actions.leaveGame}
          onKick={actions.kickPlayer}
        />

        {state.isHost && (
          <Button
            variant="contained"
            color="error"
            size="large"
            sx={{ fontSize: 18, px: 3, py: 1.5, borderRadius: 3, width: '100%', mt: 2 }}
            onClick={actions.closeGame}
            disabled={isSubmitting}
          >
            {submittingAction === 'close' ? '⏳ Finalizando...' : '🏁 Finalizar Partida'}
          </Button>
        )}
      </Card>
    </>
  );
}
