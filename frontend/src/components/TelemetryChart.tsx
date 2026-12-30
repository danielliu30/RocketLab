import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { Status, Telemetry } from '../api/types';
import { theme } from '../theme/theme';
import { formatAltitude } from '../utils/format';

const CHART_HEIGHT = 72;
const STATUS_ORDER: Status[] = ['healthy', 'degraded', 'critical'];

interface Props {
  items: Telemetry[];
}

interface StatusBar {
  status: Status;
  avg: number;
  min: number;
  max: number;
}

/** One cluster per satellite, one bar per status present: height ∝ that
 * subset's average altitude (km), color = status. Follows the page's
 * filters/sort so the view and the chart stay in sync. */
export function TelemetryChart({ items }: Props) {
  const [hovered, setHovered] = useState<string | null>(null);
  if (items.length === 0) return null;

  // First-occurrence order keeps clusters aligned with the table's sort.
  const bySat = new Map<string, Telemetry[]>();
  for (const item of items) {
    const rows = bySat.get(item.satelliteId) ?? [];
    rows.push(item);
    bySat.set(item.satelliteId, rows);
  }
  const clusters = [...bySat.entries()].map(([satelliteId, rows]) => ({
    satelliteId,
    bars: STATUS_ORDER.map((status): StatusBar | null => {
      const alts = rows.filter((r) => r.status === status).map((r) => r.altitude);
      if (alts.length === 0) return null;
      return {
        status,
        avg: alts.reduce((a, b) => a + b, 0) / alts.length,
        min: Math.min(...alts),
        max: Math.max(...alts),
      };
    }).filter((b): b is StatusBar => b !== null),
  }));
  const scale = Math.max(...clusters.flatMap((c) => c.bars.map((b) => b.avg)));
  const present = STATUS_ORDER.filter((s) => items.some((i) => i.status === s));

  return (
    <View style={styles.panel} testID="telemetry-chart">
      <View style={styles.head}>
        <Text style={styles.title}>AVG ALTITUDE (KM) · SATELLITE / STATUS</Text>
      </View>
      <View style={styles.bars}>
        {clusters.map((c) => (
          <View key={c.satelliteId} style={styles.cluster}>
            <View style={styles.clusterBars}>
              {c.bars.map((b) => {
                const key = `${c.satelliteId}-${b.status}`;
                return (
                  <Pressable
                    key={b.status}
                    // Lift the column while its tip is open so the tip
                    // paints over neighbouring bars' labels.
                    style={[styles.col, hovered === key && styles.colHovered]}
                    onHoverIn={() => setHovered(key)}
                    onHoverOut={() => setHovered(null)}
                    onPress={() => setHovered((h) => (h === key ? null : key))}
                  >
                    {hovered === key ? (
                      <View style={styles.tip} pointerEvents="none" testID={`chart-tip-${key}`}>
                        <View style={styles.tipRow}>
                          <Text style={styles.tipLabel}>MIN</Text>
                          <Text style={styles.tipText} numberOfLines={1}>
                            {formatAltitude(b.min)}
                          </Text>
                        </View>
                        <View style={styles.tipRow}>
                          <Text style={styles.tipLabel}>MAX</Text>
                          <Text style={styles.tipText} numberOfLines={1}>
                            {formatAltitude(b.max)}
                          </Text>
                        </View>
                      </View>
                    ) : null}
                    <Text style={styles.value} numberOfLines={1}>
                      {b.avg.toFixed(0)}
                    </Text>
                    <View
                      style={[
                        styles.bar,
                        {
                          height: Math.max(2, (b.avg / scale) * CHART_HEIGHT),
                          backgroundColor: theme.status[b.status],
                        },
                      ]}
                      testID={`chart-bar-${key}`}
                    />
                  </Pressable>
                );
              })}
            </View>
            <Text style={styles.label} numberOfLines={1}>
              {c.satelliteId}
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
  bars: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    height: CHART_HEIGHT + 26, // bar area + value + satellite label
    marginTop: 10,
    gap: 16,
  },
  cluster: { flex: 1, alignItems: 'stretch' },
  clusterBars: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'center',
    gap: 1,
  },
  col: { width: 26, alignItems: 'center', justifyContent: 'flex-end' },
  colHovered: { zIndex: 2 },
  tip: {
    position: 'absolute',
    top: -2,
    // Wider than the 26px column so the label + value fit on one line;
    // negative left keeps it centered over the bar.
    width: 104,
    left: -39,
    backgroundColor: theme.colors.panelAlt,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radius,
    paddingHorizontal: 5,
    paddingVertical: 2,
    zIndex: 1,
  },
  tipRow: { flexDirection: 'row', alignItems: 'baseline', gap: 5 },
  tipLabel: {
    color: theme.colors.muted,
    fontSize: 8,
    fontWeight: '700',
    letterSpacing: 1,
    width: 24,
  },
  tipText: { color: theme.colors.text, fontSize: 9, fontFamily: theme.mono as never },
  value: {
    color: theme.colors.text,
    fontSize: 9,
    fontFamily: theme.mono as never,
    marginBottom: 2,
  },
  bar: { width: '80%', borderRadius: 2 },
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
