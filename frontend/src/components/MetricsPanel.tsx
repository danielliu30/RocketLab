import { StyleSheet, Text, View } from 'react-native';

import type { Metrics } from '../api/types';
import { theme } from '../theme/theme';

function Stat({ label, value, testID }: { label: string; value: string; testID?: string }) {
  return (
    <View style={styles.stat} testID={testID}>
      <Text style={styles.value}>{value}</Text>
      <Text style={styles.label}>{label}</Text>
    </View>
  );
}

export function MetricsPanel({ metrics }: { metrics: Metrics | null }) {
  if (!metrics) return null;
  const s = metrics.requests_by_status;
  const o = metrics.outbox;
  return (
    <View style={styles.panel} testID="metrics-panel">
      <Text style={styles.title}>LIVE METRICS</Text>
      <View style={styles.grid}>
        <Stat label="UPTIME" value={`${Math.floor(metrics.uptime_s)}s`} />
        <Stat label="REQUESTS" value={String(metrics.requests_total)} testID="metric-requests" />
        <Stat label="2XX" value={String(s['2xx'] ?? 0)} />
        <Stat label="4XX" value={String(s['4xx'] ?? 0)} />
        <Stat label="5XX" value={String(s['5xx'] ?? 0)} />
        <Stat label="ENTRIES" value={String(metrics.telemetry_total)} />
        <Stat label="OUTBOX PENDING" value={String(o.pending)} testID="metric-outbox-pending" />
        <Stat label="DELIVERED" value={String(o.processed)} />
        <Stat label="DEAD-LETTER" value={String(o.dead_lettered)} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    backgroundColor: theme.colors.panel,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radius,
    padding: 14,
    marginBottom: 14,
    gap: 10,
  },
  title: {
    color: theme.colors.muted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.5,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  stat: {
    backgroundColor: theme.colors.panelAlt,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radius,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minWidth: 80,
    gap: 2,
  },
  value: { color: theme.colors.text, fontSize: 16, fontWeight: '700', fontFamily: theme.mono },
  label: { color: theme.colors.muted, fontSize: 9, letterSpacing: 1 },
});
