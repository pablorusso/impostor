'use client';

import { Box, Button, Chip } from '@mui/material';
import { Player } from '../../../../lib/types';

function RemoveButton({ onClick, disabled }: { onClick: () => void; disabled: boolean }) {
  return (
    <Button
      size="small"
      onClick={onClick}
      disabled={disabled}
      sx={{
        position: 'absolute',
        top: -8,
        right: -8,
        minWidth: 20,
        width: 20,
        height: 20,
        borderRadius: '50%',
        bgcolor: '#f44336',
        color: 'white',
        fontSize: 16,
        fontWeight: 'bold',
        p: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        '&:hover': {
          bgcolor: '#d32f2f'
        },
        zIndex: 1
      }}
    >
      ×
    </Button>
  );
}

interface PlayerGridProps {
  players: Player[];
  playerId: string;
  gridTemplateColumns: string;
  /** Whether the viewer's own chip gets a button to leave. */
  canLeave: boolean;
  /** Whether the other players' chips get a button to kick them. */
  canKick: boolean;
  leaveDisabled: boolean;
  kickDisabled: boolean;
  onLeave: () => void;
  onKick: (playerId: string, playerName: string) => void;
}

/** The players as chips. The viewer's own chip is highlighted. */
export function PlayerGrid({
  players,
  playerId,
  gridTemplateColumns,
  canLeave,
  canKick,
  leaveDisabled,
  kickDisabled,
  onLeave,
  onKick,
}: PlayerGridProps) {
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns, gap: 1, width: '100%', alignItems: 'center' }}>
      {players.map(p => {
        const isMe = p.id === playerId;
        return (
          <Box key={p.id} sx={{ position: 'relative', display: 'flex', justifyContent: 'center', width: '100%' }}>
            <Chip
              label={p.name}
              color={isMe ? 'primary' : 'default'}
              sx={{ fontSize: 14, px: 1.25, width: '100%', justifyContent: 'center' }}
            />
            {isMe && canLeave && <RemoveButton onClick={onLeave} disabled={leaveDisabled} />}
            {!isMe && canKick && <RemoveButton onClick={() => onKick(p.id, p.name)} disabled={kickDisabled} />}
          </Box>
        );
      })}
    </Box>
  );
}
