import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { Telemetry } from '../api/types';
import { theme } from '../theme/theme';
import { formatAltitude, formatTimestamp, formatVelocity } from '../utils/format';
import type { SortDir, SortKey } from '../utils/sort';
import { SortHeader } from './SortHeader';
import { StatusBadge } from './StatusBadge';

interface Props {
  items: Telemetry[];
  sortKey: SortKey;
  sortDir: SortDir;
  onSort: (key: SortKey) => void;
  onDelete: (id: string) => void;
}

function Row({ item, onDelete }: { item: Telemetry; onDelete: (id: string) => void }) {
  return (
    <View style={styles.row} testID={`row-${item.id}`}>
      <Text style={[styles.cell, styles.mono]}>{item.satelliteId}</Text>
      <Text style={[styles.cell, styles.mono]}>{formatTimestamp(item.timestamp)}</Text>
      <Text style={[styles.cell, styles.mono]}>{formatAltitude(item.altitude)}</Text>
      <Text style={[styles.cell, styles.mono]}>{formatVelocity(item.velocity)}</Text>
      <View style={styles.cell}>
        <StatusBadge status={item.status} />
      </View>
      <Pressable
        onPress={() => {
          // Web-only confirm guard — a stray click shouldn't drop a row.
          // confirm is absent on native/jest, where the tap is deliberate anyway.
          if (
            typeof window !== 'undefined' &&
            typeof window.confirm === 'function' &&
            !window.confirm(`Delete telemetry entry for ${item.satelliteId}?`)
          )
            return;
          onDelete(item.id);
        }}
        style={styles.delete}
        accessibilityRole="button"
        accessibilityLabel={`Delete ${item.satelliteId} entry`}
        testID={`delete-${item.id}`}
      >
        <Text style={styles.deleteText}>✕</Text>
      </Pressable>
    </View>
  );
}

export function TelemetryTable({ items, sortKey, sortDir, onSort, onDelete }: Props) {
  return (
    // Five columns can't shrink below ~660px without headers splitting
    // mid-word and the badge colliding with delete — scroll horizontally
    // instead of crushing the cells on phone-width viewports.
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.tableScroll}
    >
      <View style={styles.table}>
        <View style={[styles.row, styles.header]}>
          <SortHeader
            label="SATELLITE ID"
            sortKey="satelliteId"
            activeKey={sortKey}
            dir={sortDir}
            onSort={onSort}
          />
          <SortHeader
            label="TIMESTAMP"
            sortKey="timestamp"
            activeKey={sortKey}
            dir={sortDir}
            onSort={onSort}
          />
          <SortHeader
            label="ALTITUDE"
            sortKey="altitude"
            activeKey={sortKey}
            dir={sortDir}
            onSort={onSort}
          />
          <SortHeader
            label="VELOCITY"
            sortKey="velocity"
            activeKey={sortKey}
            dir={sortDir}
            onSort={onSort}
          />
          <SortHeader
            label="STATUS"
            sortKey="status"
            activeKey={sortKey}
            dir={sortDir}
            onSort={onSort}
          />
          <View style={styles.delete} />
        </View>
        {items.length === 0 ? (
          <Text style={styles.empty}>No telemetry entries match the current filters.</Text>
        ) : (
          items.map((item) => <Row key={item.id} item={item} onDelete={onDelete} />)
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  tableScroll: { flexGrow: 1 },
  table: {
    flex: 1,
    minWidth: 660,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radius,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
    backgroundColor: theme.colors.panel,
  },
  header: {
    borderTopWidth: 0,
    backgroundColor: theme.colors.panelAlt,
    paddingVertical: 8,
  },
  cell: { flex: 1, color: theme.colors.text, fontSize: 13 },
  mono: { fontFamily: theme.mono as never },
  delete: { width: 36, alignItems: 'center' },
  deleteText: { color: theme.colors.muted, fontSize: 14 },
  empty: { color: theme.colors.muted, fontSize: 13, padding: 24, textAlign: 'center' },
});
