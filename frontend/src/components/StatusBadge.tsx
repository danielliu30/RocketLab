import { StyleSheet, Text, View } from 'react-native';

import type { Status } from '../api/types';
import { theme } from '../theme/theme';

const LABELS: Record<Status, string> = {
  healthy: 'HEALTHY',
  degraded: 'DEGRADED',
  critical: 'CRITICAL',
};

export function StatusBadge({ status }: { status: Status }) {
  const color = theme.status[status];
  return (
    <View style={[styles.badge, { borderColor: color }]} testID={`badge-${status}`}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text style={[styles.label, { color }]}>{LABELS[status]}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    borderWidth: 1,
    borderRadius: theme.radius,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
  label: { fontSize: 10, fontWeight: '700', letterSpacing: 1 },
});
