/** RocketLab mission-control tokens: near-black surfaces, hairline borders,
 * uppercase micro-labels, semantic status colors. */

export const theme = {
  colors: {
    bg: '#0B0D12',
    panel: '#12151D',
    panelAlt: '#171B26',
    border: '#1F2430',
    text: '#E6EAF2',
    muted: '#8A93A6',
    accent: '#F2545B',
    accentDim: '#3A2427',
    error: '#F31260',
    errorBg: '#2A1020',
    inputBg: '#0E1118',
  },
  status: {
    healthy: '#3ECF8E',
    degraded: '#F5A524',
    critical: '#F31260',
  } as const,
  spacing: (n: number) => n * 4,
  radius: 6,
  mono: 'ui-monospace, SFMono-Regular, Menlo, monospace' as const,
};
