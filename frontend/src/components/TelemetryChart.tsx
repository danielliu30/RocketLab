import { StyleSheet, Text, View } from 'react-native';

import type { Telemetry } from '../api/types';
import { theme } from '../theme/theme';
import { formatAltitude } from '../utils/format';

const CHART_HEIGHT = 72;

interface Props {
  items: Telemetry[];
}

/** Altitude bar for each row in the current view — colored by status so a
 * critical entry reads instantly. Bars follow the page's filters/sort. */
export function TelemetryChart({ items }: Props) {
  if (items.length === 0) return null;
  const max = Math.max(...items.map((i) => i.altitude));
  const min = Math.min(...items.map((i) => i.altitude));
  return (
    <View style={styles.panel} testID="telemetry-chart">
      <View style={styles.head}>
        <Text style={styles.title}>ALTITUDE · CURRENT VIEW</Text>
        <Text style={styles.range}>
          {formatAltitude(min)} – {formatAltitude(max)}
        </Text>
      </View>
      <View style={styles.bars}>
        {items.map((item) => (
          <View key={item.id} style={styles.col}>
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
    height: CHART_HEIGHT + 14, // bar area + one-line satellite label
    marginTop: 10,
    gap: 4,
  },
  col: { flex: 1, alignItems: 'center', justifyContent: 'flex-end' },
  bar: { width: '70%', borderRadius: 2 },
  label: {
    color: theme.colors.muted,
    fontSize: 8,
    fontFamily: theme.mono as never,
    marginTop: 4,
    alignSelf: 'stretch',
    textAlign: 'center',
  },
});
