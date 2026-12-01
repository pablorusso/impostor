"use client";
import { useEffect, useState } from 'react';
import { Box, Button, Card, Typography, TextField, Stack, Link as MuiLink } from '@mui/material';
import { PlayerSession } from '../lib/player-session';
import { useActiveGame } from './hooks/useActiveGame';

export default function HomePage() {
  const { checking, activeGameCode } = useActiveGame();
  const [publicGames, setPublicGames] = useState<Array<{ code: string; host: string }>>([]);
  const [playerName, setPlayerName] = useState('');

  useEffect(() => {
    const lastName = PlayerSession.getLastPlayerName();
    // The saved name lives in localStorage, which does not exist while this component
    // renders on the server, so it can only be applied after mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (lastName) setPlayerName(lastName);
  }, []);

  // Public games polling
  useEffect(() => {
    let cancelled = false;
    const fetchPublic = async () => {
      try {
        const res = await fetch('/api/game/public');
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled) setPublicGames(data.games || []);
      } catch (err) {
        if (!cancelled) setPublicGames([]);
      }
    };
    fetchPublic();
    const id = setInterval(fetchPublic, 5000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  // Show loading while checking for active games
  if (checking) {
    return (
      <Box sx={{ bgcolor: '#fbe9e7', p: { xs: 1, sm: 2 }, pb: 3, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <Stack spacing={2} sx={{ width: '100%', maxWidth: { xs: '100%', sm: 440 }, mx: 'auto' }}>
          <Card sx={{ maxWidth: 520, p: 3, boxShadow: 4, textAlign: 'center', bgcolor: '#ffccbc' }}>
            <Typography variant="h5" sx={{ fontWeight: 600, color: '#e64a19', mb: 2 }}>
              🔍 Buscando partidas...
            </Typography>
            <Typography variant="body1" sx={{ color: '#757575' }}>
              Comprobando si tienes una partida en curso
            </Typography>
          </Card>
        </Stack>
      </Box>
    );
  }

  return (
    <Box sx={{ bgcolor: '#fbe9e7', p: { xs: 1, sm: 2 }, pb: 3, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      <Stack spacing={2} sx={{ width: '100%', maxWidth: { xs: '100%', sm: 440 }, mx: 'auto' }}>
        {/* Continue active game option */}
        {activeGameCode && <ContinueGame gameCode={activeGameCode} />}
        
        <Card sx={{ maxWidth: 520, p: 3, boxShadow: 4, textAlign: 'center', bgcolor: '#ffccbc' }}>
          <Typography variant="h3" sx={{ fontWeight: 700, color: '#e64a19', mb: 1 }}>
            🎭 Impostor
          </Typography>
          <Typography variant="body1" sx={{ mb: 2 }}>
            Juego social presencial: crea una partida, comparte el código y reparte palabras. Uno es el impostor y no recibe la palabra.
          </Typography>
        </Card>
        
        <Card sx={{ maxWidth: 520, p: { xs: 2, sm: 3 }, boxShadow: 4, bgcolor: '#ffccbc' }}>
          <Box sx={{ display: 'flex', justifyContent: 'center', mb: 1, flexDirection: 'column' }}>
            <Typography variant="h6" sx={{ fontWeight: 700, color: '#e64a19', mb: 1 }}>
              👤 Tu nombre
            </Typography>
            <TextField
              name="Nombre"
              fullWidth
              value={playerName}
              onChange={(e) => {
                const val = e.target.value.slice(0, 30);
                setPlayerName(val);
                PlayerSession.savePlayerName(val);
              }}
              inputProps={{ maxLength: 30 }}
              variant="outlined"
              size="medium"
              sx={{ bgcolor: '#fff', borderRadius: 1 }}
            />
          </Box>
        </Card>
        
        <Card sx={{ maxWidth: 520, p: { xs: 2, sm: 3 }, boxShadow: 4, bgcolor: '#ffccbc' }}>
          <Box sx={{ maxWidth: 520, bgcolor: '#ffccbc' }}>
            <Typography variant="h6" sx={{ fontWeight: 700, color: '#e64a19', mb: 1 }}>
              🎲 Partidas
            </Typography>
            <Box sx={{ maxWidth: 520, bgcolor: '#ffccbc', mt: 2, mb: 3 }}>
              <CreateNewGameButton hasActiveGame={!!activeGameCode} />
            </Box>
          </Box>
          <Box sx={{ maxWidth: 520, bgcolor: '#ffccbc', mt: 3 }}>
            <Typography variant="h6" sx={{ fontWeight: 700, color: '#e64a19', mb: 1 }}>
              🌐 Existente
            </Typography>
            <Stack spacing={1.5}>
              <JoinExisting playerName={playerName} />
              {publicGames
                .filter((g) => g.code !== activeGameCode)
                .map((g) => (
                <Box key={g.code} sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', bgcolor: '#f5f5f5', p: 1.2, borderRadius: 2 }}>
                  <Box sx={{ textAlign: 'left' }}>
                    <Typography sx={{ fontWeight: 700, color: '#e64a19' }}>{g.code}</Typography>
                    <Typography sx={{ fontSize: 13, color: '#616161' }}>Host: {g.host}</Typography>
                  </Box>
                  <MuiLink href={`/game/${g.code}`} underline="none">
                    <Button variant="contained" size="small" color="primary">
                      Unirse
                    </Button>
                  </MuiLink>
                </Box>
              ))}
            </Stack>
          </Box>
        </Card>
      </Stack>
    </Box>
  );
}

function ContinueGame({ gameCode }: { gameCode: string }) {
  return (
    <Card sx={{ maxWidth: 520, mb: 2, p: 3, boxShadow: 4, textAlign: 'center', bgcolor: '#e8f5e8', border: '2px solid #4caf50' }}>
      <Typography variant="h5" sx={{ fontWeight: 600, color: '#2e7d32', mb: 1 }}>
        🎯 Partida en curso
      </Typography>
      <Typography variant="body1" sx={{ mb: 2, color: '#2e7d32' }}>
        Tienes una partida activa: <strong>{gameCode}</strong>
      </Typography>
      <Button 
        variant="contained" 
        color="success"
        size="large" 
        sx={{ fontSize: 18, px: 4, py: 1.5, borderRadius: 3, fontWeight: 600 }}
        onClick={() => {
          window.location.href = `/game/${gameCode}`;
        }}
      >
        🚀 Continuar partida
      </Button>
    </Card>
  );
}

function CreateNewGameButton({ hasActiveGame }: { hasActiveGame: boolean }) {
  const handleCreateNew = () => {
    window.location.href = '/new';
  };

  return (
    <Button
      variant={hasActiveGame ? 'outlined' : 'contained'}
      color="primary"
      size="large"
      sx={{ fontSize: hasActiveGame ? 18 : 20, px: 4, py: 1.5, borderRadius: 3, width: '100%', bgcolor: hasActiveGame ? undefined : '#1e88e5' }}
      onClick={handleCreateNew}
    >
      🎮 Nueva partida
    </Button>
  );
}

function JoinExisting({ playerName }: { playerName: string }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [codeInput, setCodeInput] = useState('');
  const CODE_MAX_LENGTH = 5;

  const extractCode = (input: string) => {
    const trimmed = input.trim().toUpperCase();
    const urlMatch = trimmed.match(/\/game\/([A-Z0-9]{4,8})/i);
    if (urlMatch && urlMatch[1]) return urlMatch[1].toUpperCase();
    const trailingMatch = trimmed.match(/([A-Z0-9]{4,8})$/i);
    if (trailingMatch && trailingMatch[1]) return trailingMatch[1].toUpperCase();
    const codeOnly = trimmed.match(/^[A-Z0-9]{4,8}$/i);
    return codeOnly ? codeOnly[0].toUpperCase() : '';
  };

  const handleJoin = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const nameToUse = playerName.trim();
    if (!nameToUse) {
      setError('Ingresa tu nombre arriba antes de unirte');
      setLoading(false);
      return;
    }
    const code = extractCode(codeInput);
    if (!code) {
      setLoading(false);
      return;
    }

    try {
      PlayerSession.savePlayerName(nameToUse);

      // Joining takes the player out of any other game they were in; the server does it.
      const res = await fetch(`/api/game/${code}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: nameToUse })
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'No se pudo unir a la partida');
      }

      window.location.href = `/game/${code}`;
    } catch (err) {
      console.error('Error joining game:', err);
      setError(err instanceof Error ? err.message : 'Error al unirse a la partida. Intenta nuevamente.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Box component="form" onSubmit={handleJoin} sx={{ display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', bgcolor: '#f5f5f5', p: 1.2, borderRadius: 2 }}>
      <Box sx={{ textAlign: 'left' }}>
        <TextField
          name="code"
          required
          variant="outlined"
          placeholder='Código o link'
          value={codeInput}
          onChange={(e) => {
            const parsed = extractCode(e.target.value);
            if (parsed) {
              setCodeInput(parsed.slice(0, CODE_MAX_LENGTH));
              return;
            }
            setCodeInput(e.target.value.toUpperCase().slice(0, CODE_MAX_LENGTH));
          }}
          onBlur={() => {
            const parsed = extractCode(codeInput);
            if (parsed) setCodeInput(parsed.slice(0, CODE_MAX_LENGTH));
          }}
        />
      </Box>
      <MuiLink underline="none">
        <Button variant="contained" size="small" color="primary" type="submit" disabled={loading}>
          Unirse
        </Button>
      </MuiLink>
      {error && (
        <Typography color="error" sx={{ fontSize: 14, mt: 1 }}>
          {error}
        </Typography>
      )}
    </Box>);
}
