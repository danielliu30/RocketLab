import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { STATUSES, type Status } from '../api/types';
import { theme } from '../theme/theme';

interface Props {
  satelliteId: string;
  status: Status | null;
  onChange: (filters: { satelliteId: string; status: Status | null }) => void;
}

export function FilterBar({ satelliteId, status, onChange }: Props) {
  return (
    <View style={styles.bar}>
      <TextInput
        style={styles.input}
        value={satelliteId}
        onChangeText={(text) => onChange({ satelliteId: text, status })}
        placeholder="Filter by satellite ID"
        placeholderTextColor={theme.colors.muted}
        autoCapitalize="characters"
        testID="filter-satellite"
      />
      <View style={styles.segmented}>
        {[null, ...STATUSES].map((s) => {
          const active = status === s;
          const label = s === null ? 'ALL' : s.toUpperCase();
          return (
            <Pressable
              key={label}
              onPress={() => onChange({ satelliteId, status: s })}
              style={[styles.segment, active && styles.segmentActive]}
              testID={`filter-status-${label.toLowerCase()}`}
            >
              <Text style={[styles.segmentText, active && styles.segmentTextActive]}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { gap: 10, marginBottom: 12 },
  input: {
    backgroundColor: theme.colors.inputBg,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radius,
    color: theme.colors.text,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
  },
  segmented: { flexDirection: 'row', gap: 6 },
  segment: {
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radius,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  segmentActive: { borderColor: theme.colors.accent, backgroundColor: theme.colors.accentDim },
  segmentText: { color: theme.colors.muted, fontSize: 11, fontWeight: '700', letterSpacing: 1 },
  segmentTextActive: { color: theme.colors.text },
});
