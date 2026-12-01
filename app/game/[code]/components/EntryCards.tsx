'use client';

import { ReactNode } from 'react';
import { Box, Button, Card, Stack, TextField, Typography } from '@mui/material';
import { cardSx } from './styles';

// What a visitor sees before they are in the game.

/** A full-screen message shown instead of the game: loading, or the game is gone. */
export function StatusScreen({ code, children }: { code: string; children: ReactNode }) {
  return (
    <Box sx={{ minHeight: '100vh', bgcolor: '#fbe9e7', p: 2, pt: 8, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-start' }}>
      <Card sx={{ p: 4, textAlign: 'center', bgcolor: '#ffccbc' }}>
        <Typography variant="h5" sx={{ color: '#e64a19', mb: 2 }}>
          🎪 Partida {code}
        </Typography>
        {children}
      </Card>
    </Box>
  );
}

export function GameMissing() {
  return (
    <>
      <Typography variant="body1" sx={{ mb: 2 }}>
        Esta partida no existe o ya terminó.
      </Typography>
      <Button variant="contained" color="primary" size="large" sx={{ borderRadius: 3 }} onClick={() => { window.location.href = '/'; }}>
        🏠 Ir al inicio
      </Button>
    </>
  );
}

interface JoinFormProps {
  name: string;
  onNameChange: (name: string) => void;
  onJoin: (name: string) => void;
  joining: boolean;
  error: string | null;
}

/** Asks for a name. Shown to someone who opens the link without one saved, or whose join failed. */
export function JoinForm({ name, onNameChange, onJoin, joining, error }: JoinFormProps) {
  const trimmedName = name.trim();

  return (
    <Card sx={cardSx}>
      <Box sx={{ mt: 2 }}>
        <Typography variant="h6" sx={{ color: '#1976d2', mb: 1 }}>
          👋 Unirte
        </Typography>
        <Stack direction="row" spacing={2} justifyContent="center" alignItems="center" sx={{ mb: 2 }}>
          <TextField
            value={name}
            onChange={e => onNameChange(e.target.value)}
            placeholder="Tu nombre"
            label="Tu nombre"
            inputProps={{ maxLength: 30 }}
            size="medium"
            sx={{ flex: 1 }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && trimmedName && !joining) {
                onJoin(trimmedName);
              }
            }}
          />
          <Button variant="contained" color="primary" size="large" sx={{ fontSize: 18, px: 3, py: 1.2, borderRadius: 3 }} disabled={!trimmedName || joining} onClick={() => onJoin(trimmedName)}>
            {joining ? '⏳ Uniendo...' : '✅ Unirse'}
          </Button>
        </Stack>
        {error && <Typography color="error" sx={{ fontSize: 16 }}>{error}</Typography>}
      </Box>
    </Card>
  );
}

interface OtherGamePromptProps {
  code: string;
  otherGameCode: string;
  joining: boolean;
  onJoinHere: () => void;
}

/** Shown to a player who opens this game while in another: joining here means leaving that one. */
export function OtherGamePrompt({ code, otherGameCode, joining, onJoinHere }: OtherGamePromptProps) {
  return (
    <Card sx={cardSx}>
      <Typography variant="h6" sx={{ color: '#1976d2', mb: 1 }}>
        Ya estás en la partida {otherGameCode}
      </Typography>
      <Typography sx={{ mb: 2 }}>
        Si te unes a esta, sales de la otra.
      </Typography>
      <Stack spacing={1.5}>
        <Button variant="contained" color="success" size="large" sx={{ borderRadius: 3 }} onClick={() => { window.location.href = `/game/${otherGameCode}`; }}>
          🚀 Volver a {otherGameCode}
        </Button>
        <Button variant="outlined" color="primary" size="large" sx={{ borderRadius: 3 }} disabled={joining} onClick={onJoinHere}>
          Unirme a {code}
        </Button>
      </Stack>
    </Card>
  );
}

export function RecoveringCard() {
  return (
    <Card sx={cardSx}>
      <Typography variant="h6" sx={{ color: '#1976d2' }}>
        🔄 Recuperando tu partida...
      </Typography>
    </Card>
  );
}
