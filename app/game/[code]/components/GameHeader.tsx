'use client';

import { useCallback, useState } from 'react';
import { Box, Card, IconButton, Typography } from '@mui/material';
import { Check, ContentCopy } from '@mui/icons-material';
import { cardSx } from './styles';

async function copyToClipboard(text: string): Promise<void> {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }

  // The clipboard API only exists on secure origins; a selected off-screen textarea is the
  // way to copy everywhere else.
  const textArea = document.createElement('textarea');
  textArea.value = text;
  textArea.style.position = 'fixed';
  textArea.style.left = '-9999px';
  textArea.style.top = '0';
  document.body.appendChild(textArea);
  textArea.focus();
  textArea.select();
  try {
    document.execCommand('copy');
  } finally {
    document.body.removeChild(textArea);
  }
}

/** The game code, with a button that copies the link to this game. */
export function GameHeader({ code, copyDisabled }: { code: string; copyDisabled: boolean }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = useCallback(() => {
    // The path alone: a query string has no place in a link meant for other people.
    const url = window.location.origin + window.location.pathname;

    copyToClipboard(url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }).catch(() => {
      alert('No se pudo copiar el link automáticamente. URL: ' + url);
    });
  }, []);

  return (
    <Card sx={cardSx}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1 }}>
        <Typography variant="h4" sx={{ fontWeight: 700, color: '#e64a19' }}>
          {code}
        </Typography>
        <IconButton
          onClick={handleCopy}
          size="small"
          sx={{ color: '#e64a19' }}
          disabled={copyDisabled}
        >
          {copied ? <Check fontSize="small" /> : <ContentCopy fontSize="small" />}
        </IconButton>
      </Box>
      <Typography sx={{ color: '#9e9e9e', mt: 0.5, fontSize: 14, textAlign: 'center' }}>
        Comparte este código con los demás para que se unan.
      </Typography>
    </Card>
  );
}
