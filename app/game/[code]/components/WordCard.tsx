'use client';

import { Box, IconButton, Typography } from '@mui/material';
import { Visibility, VisibilityOff } from '@mui/icons-material';
import { RoundReveal } from '../hooks/useRoundReveal';

interface WordCardProps {
  /** The word, or the notice that the viewer is the impostor. */
  text: string;
  /** Label of the word's category, when the viewer may see it. */
  categoryName?: string;
  reveal: RoundReveal;
}

/**
 * The box with this player's word. A new round first shows a countdown, so nobody reads the
 * word off a phone that is still being passed around or lying face up.
 */
export function WordCard({ text, categoryName, reveal }: WordCardProps) {
  const { wordRevealing, countdown, wordHidden, toggleWordHidden } = reveal;
  const shownText = wordHidden ? '••••••••' : text;

  return (
    <Box sx={{
      position: 'relative',
      p: 2,
      border: '2px dashed',
      borderColor: '#1976d2',
      borderRadius: 2,
      bgcolor: '#e3f2fd',
      fontSize: 22,
      fontWeight: 'bold',
      letterSpacing: 1,
      textTransform: 'uppercase',
      minHeight: 60,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden'
    }}>
      {categoryName && !wordRevealing && (
        <Box sx={{
          position: 'absolute',
          bottom: 4,
          right: 4,
          fontSize: 14,
          fontWeight: 500,
          color: '#e65100',
          bgcolor: '#fff3e0',
          px: 1,
          py: 0.25,
          borderRadius: 1,
          border: '1px solid #ffb74d',
          textTransform: 'none',
          letterSpacing: 0
        }}>
          {categoryName}
        </Box>
      )}

      {!wordRevealing && (
        <IconButton
          onClick={toggleWordHidden}
          size="small"
          sx={{
            position: 'absolute',
            top: 4,
            right: 4,
            color: '#1976d2',
            bgcolor: 'rgba(255, 255, 255, 0.5)',
            '&:hover': { bgcolor: 'rgba(255, 255, 255, 0.8)' }
          }}
        >
          {wordHidden ? <VisibilityOff fontSize="small" /> : <Visibility fontSize="small" />}
        </IconButton>
      )}

      {wordRevealing ? (
        <Box sx={{
          position: 'relative',
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center'
        }}>
          {countdown > 0 ? (
            <Typography sx={{
              fontSize: 28,
              fontWeight: 'bold',
              color: '#1976d2',
              animation: 'pulse 1s infinite',
              '@keyframes pulse': {
                '0%, 100%': {
                  transform: 'scale(1)',
                  opacity: 1
                },
                '50%': {
                  transform: 'scale(1.1)',
                  opacity: 0.8
                }
              }
            }}>
              {countdown}
            </Typography>
          ) : (
            <Box sx={{
              position: 'relative',
              width: '100%',
              textAlign: 'center',
              animation: 'slideDown 0.5s ease-out',
              '@keyframes slideDown': {
                '0%': {
                  transform: 'translateY(-100%)',
                  opacity: 0
                },
                '100%': {
                  transform: 'translateY(0)',
                  opacity: 1
                }
              }
            }}>
              {shownText}
            </Box>
          )}
        </Box>
      ) : (
        <Box sx={{ width: '100%', textAlign: 'center' }}>
          {shownText}
        </Box>
      )}
    </Box>
  );
}
