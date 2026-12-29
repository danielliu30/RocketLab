import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { theme } from '../theme/theme';

export function Spinner({ label = 'Loading telemetry…' }: { label?: string }) {
  return (
    <View style={styles.wrap} testID="spinner">
      <ActivityIndicator color={theme.colors.accent} />
      <Text style={styles.label}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', gap: 8, paddingVertical: 40 },
  label: { color: theme.colors.muted, fontSize: 12, letterSpacing: 0.5 },
});
