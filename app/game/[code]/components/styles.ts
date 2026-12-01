/** The card every section of the game screen is drawn on. */
export const cardSx = {
  maxWidth: 430,
  width: '100%',
  mb: 2,
  p: { xs: 2, sm: 3 },
  boxShadow: 4,
  textAlign: 'center',
  bgcolor: '#ffccbc',
} as const;

export const pageSx = {
  minHeight: '100vh',
  bgcolor: '#fbe9e7',
  p: { xs: 1, sm: 2 },
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
} as const;
