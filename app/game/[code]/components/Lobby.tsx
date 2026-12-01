'use client';

import { Button, Card, Divider, List, ListItem, ListItemText, Stack, Typography } from '@mui/material';
import { PlayerState } from '../../../../lib/types';
import { GameActions } from '../hooks/useGameActions';
import { PlayerGrid } from './PlayerGrid';
import { cardSx } from './styles';

interface LobbyProps {
  state: PlayerState;
  playerId: string;
  actions: GameActions;
}

/** The waiting room: who is in, and for the host, the buttons to start or close the game. */
export function Lobby({ state, playerId, actions }: LobbyProps) {
  const { isSubmitting, isKicking, submittingAction } = actions;
  // A round needs at least two players who know the word besides the impostors.
  const minPlayersToStart = state.game.impostorCountMax + 2;
  const notEnoughPlayers = state.game.players.length < minPlayersToStart;

  return (
    <Card sx={cardSx}>
      <Stack spacing={2}>
        <PlayerGrid
          players={state.game.players}
          playerId={playerId}
          gridTemplateColumns="repeat(auto-fit, minmax(120px, 1fr))"
          // The host closes the game instead of leaving it from the lobby.
          canLeave={!state.isHost}
          canKick={state.game.allowAllKick || state.isHost}
          leaveDisabled={isSubmitting}
          kickDisabled={isSubmitting || isKicking}
          onLeave={actions.leaveGame}
          onKick={actions.kickPlayer}
        />

        <Divider />

        {state.isHost ? (
          <Stack spacing={1.5}>
            <Button
              variant="contained"
              color="primary"
              size="large"
              sx={{ fontSize: 20, px: 4, py: 1.5, borderRadius: 3 }}
              onClick={actions.startRound}
              disabled={notEnoughPlayers || isSubmitting || isKicking}
            >
              {submittingAction === 'start' ? '⏳ Iniciando...' : '🎯 Iniciar Partida'}
            </Button>

            <Button
              variant="contained"
              color="error"
              size="large"
              sx={{ fontSize: 18, px: 3, py: 1.5, borderRadius: 3, width: '100%' }}
              onClick={actions.closeGame}
              disabled={isSubmitting}
            >
              {submittingAction === 'close' ? '⏳ Finalizando...' : '🏁 Finalizar Partida'}
            </Button>

            {notEnoughPlayers && (
              <Typography variant="caption" sx={{ color: '#e64a19', mt: 1 }}>
                Se necesitan al menos {minPlayersToStart} jugadores para iniciar la partida.
              </Typography>
            )}
          </Stack>
        ) : (
          <Typography sx={{ color: '#616161' }}>Esperando que el host inicie la ronda...</Typography>
        )}
      </Stack>
    </Card>
  );
}

export function RulesCard() {
  return (
    <Card sx={{ maxWidth: 430, width: '100%', p: { xs: 2, sm: 3 }, boxShadow: 2, textAlign: 'left', bgcolor: '#fff', mb: 2 }}>
      <Typography variant="h6" sx={{ color: '#e64a19', mb: 1 }}>
        Reglas rápidas
      </Typography>
      <List>
        <ListItem>
          <ListItemText primary="El host inicia rondas. Cada ronda: palabra para todos menos el impostor." />
        </ListItem>
        <ListItem>
          <ListItemText primary="Cada palabra rota el orden: quien empezaba pasa al final." />
        </ListItem>
        <ListItem>
          <ListItemText primary="Solo el host puede pasar al siguiente turno." />
        </ListItem>
        <ListItem>
          <ListItemText primary="Conversen y traten de descubrir al impostor." />
        </ListItem>
      </List>
    </Card>
  );
}
