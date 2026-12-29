import { StyleSheet, Text, View } from 'react-native';

import type { Status, Telemetry } from '../api/types';
import { theme } from '../theme/theme';
import { formatAltitude } from '../utils/format';

const CHART_HEIGHT = 72;
const STATUS_ORDER: Status[] = ['healthy', 'degraded', 'critical'];

interface Props {
  items: Telemetry[];
}

/** One bar per table row: height ∝ altitude (km), color = entry status.
 * Follows the page's filters/sort so the view and the chart stay in sync. */
export function TelemetryChart({ items }: Props) {
  if (items.length === 0) return null;
  const max = Math.max(...items.map((i) => i.altitude));
  const min = Math.min(...items.map((i) => i.altitude));
  const present = STATUS_ORDER.filter((s) => items.some((i) => i.status === s));
  return (
    <View style={styles.panel} testID="telemetry-chart">
      <View style={styles.head}>
        <Text style={styles.title}>ALTITUDE (KM) PER ENTRY</Text>
        <Text style={styles.range}>
          {formatAltitude(min)} – {formatAltitude(max)}
        </Text>
      </View>
      <View style={styles.bars}>
        {items.map((item) => (
          <View key={item.id} style={styles.col}>
            <Text style={styles.value} numberOfLines={1}>
              {item.altitude.toFixed(0)}
            </Text>
            <View
              style={[
                styles.bar,
                {
                  height: Math.max(2, (item.altitude / max) * CHART_HEIGHT),
                  backgroundColor: theme.status[item.status],
                },
              ]}
              testID={`chart-bar-${item.id}`}
            />
            <Text style={styles.label} numberOfLines={1}>
              {item.satelliteId}
            </Text>
          </View>
        ))}
      </View>
      <View style={styles.legend}>
        {present.map((s) => (
          <View key={s} style={styles.legendItem}>
            <View style={[styles.dot, { backgroundColor: theme.status[s] }]} />
            <Text style={styles.legendText}>{s.toUpperCase()}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radius,
    backgroundColor: theme.colors.panel,
    marginTop: 12,
    padding: 12,
  },
  head: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
  },
  title: { color: theme.colors.muted, fontSize: 11, fontWeight: '700', letterSpacing: 1 },
  range: { color: theme.colors.muted, fontSize: 11, fontFamily: theme.mono as never },
  bars: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    height: CHART_HEIGHT + 26, // bar area + value + satellite label
    marginTop: 10,
    gap: 4,
  },
  col: { flex: 1, alignItems: 'center', justifyContent: 'flex-end' },
  value: {
    color: theme.colors.text,
    fontSize: 9,
    fontFamily: theme.mono as never,
    marginBottom: 2,
  },
  bar: { width: '70%', borderRadius: 2 },
  label: {
    color: theme.colors.muted,
    fontSize: 8,
    fontFamily: theme.mono as never,
    marginTop: 4,
    alignSelf: 'stretch',
    textAlign: 'center',
  },
  legend: { flexDirection: 'row', gap: 14, marginTop: 8, justifyContent: 'flex-end' },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  legendText: { color: theme.colors.muted, fontSize: 9, fontWeight: '700', letterSpacing: 1 },
});
