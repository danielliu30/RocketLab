import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { STATUSES, type Status } from '../api/types';
import { theme } from '../theme/theme';

const DEBOUNCE_MS = 300;

interface Props {
  satelliteId: string;
  status: Status | null;
  onChange: (filters: { satelliteId: string; status: Status | null }) => void;
}

export function FilterBar({ satelliteId, status, onChange }: Props) {
  // The text field drafts locally so typing stays responsive; each keystroke
  // otherwise fires a list request (one per character).
  const [text, setText] = useState(satelliteId);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statusRef = useRef(status);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);
  useEffect(() => setText(satelliteId), [satelliteId]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const changeText = (value: string) => {
    setText(value);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(
      () => onChange({ satelliteId: value, status: statusRef.current }),
      DEBOUNCE_MS,
    );
  };

  const changeStatus = (s: Status | null) => {
    // A pending debounce would resend stale text/status — flush now instead.
    if (timer.current) clearTimeout(timer.current);
    onChange({ satelliteId: text, status: s });
  };

  return (
    <View style={styles.bar}>
      <TextInput
        style={styles.input}
        value={text}
        onChangeText={changeText}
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
              onPress={() => changeStatus(s)}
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
