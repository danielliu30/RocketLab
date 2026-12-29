import { Pressable, StyleSheet, Text } from 'react-native';

import { theme } from '../theme/theme';
import type { SortDir, SortKey } from '../utils/sort';

interface Props {
  label: string;
  sortKey: SortKey;
  activeKey: SortKey;
  dir: SortDir;
  onSort: (key: SortKey) => void;
}

export function SortHeader({ label, sortKey, activeKey, dir, onSort }: Props) {
  const active = sortKey === activeKey;
  const arrow = active ? (dir === 'desc' ? ' ▼' : ' ▲') : '';
  return (
    <Pressable
      onPress={() => onSort(sortKey)}
      style={styles.cell}
      accessibilityRole="button"
      testID={`sort-${sortKey}`}
    >
      <Text style={[styles.label, active && styles.active]}>
        {label}
        {arrow}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  cell: { flex: 1 },
  label: { color: theme.colors.muted, fontSize: 11, fontWeight: '700', letterSpacing: 1 },
  active: { color: theme.colors.text },
});
