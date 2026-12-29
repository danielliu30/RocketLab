import { useEffect, useState } from 'react';
import { Pressable, SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';

import { ErrorBanner } from '../components/ErrorBanner';
import { FilterBar } from '../components/FilterBar';
import { MetricsPanel } from '../components/MetricsPanel';
import { Spinner } from '../components/Spinner';
import { TelemetryChart } from '../components/TelemetryChart';
import { TelemetryForm } from '../components/TelemetryForm';
import { TelemetryTable } from '../components/TelemetryTable';
import { useMetrics } from '../state/useMetrics';
import { useTelemetry } from '../state/useTelemetry';
import { theme } from '../theme/theme';

export function DashboardScreen() {
  const tl = useTelemetry();
  const metrics = useMetrics();
  const { state } = tl;
  const [dismissed, setDismissed] = useState(false);
  // A *new* error must surface even after the user dismissed the last one.
  useEffect(() => {
    setDismissed(false);
  }, [state.error]);
  const maxPage = Math.max(1, Math.ceil(state.total / state.pageSize));
  const error = dismissed ? null : state.error;

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.container}>
          <View style={styles.header}>
            <Text style={styles.logo}>ROCKETLAB</Text>
            <Text style={styles.subtitle}>SATELLITE TELEMETRY</Text>
          </View>

          {error ? <ErrorBanner message={error} onDismiss={() => setDismissed(true)} /> : null}

          <MetricsPanel metrics={metrics} />

          <FilterBar
            satelliteId={state.filters.satelliteId}
            status={state.filters.status}
            onChange={(f) => {
              setDismissed(false);
              tl.setFilters(f);
            }}
          />

          {/* Refetches keep the last rows — the spinner is only for the
              very first load, when there's nothing to show yet. */}
          {state.loading && state.items.length === 0 ? (
            <Spinner />
          ) : (
            <>
              <TelemetryChart items={state.items} />
              <TelemetryTable
                items={state.items}
                sortKey={state.sortKey}
                sortDir={state.sortDir}
                onSort={tl.setSort}
                onDelete={tl.removeEntry}
              />
            </>
          )}

          <View style={styles.pager}>
            <Pressable
              style={[styles.pagerBtn, state.page <= 1 && styles.pagerDisabled]}
              onPress={() => tl.setPage(state.page - 1)}
              disabled={state.page <= 1}
              testID="page-prev"
            >
              <Text style={styles.pagerText}>← PREV</Text>
            </Pressable>
            <Text style={styles.pagerInfo}>
              PAGE {state.page} OF {maxPage} · {state.total} RECORDS
            </Text>
            <Pressable
              style={[styles.pagerBtn, state.page >= maxPage && styles.pagerDisabled]}
              onPress={() => tl.setPage(state.page + 1)}
              disabled={state.page >= maxPage}
              testID="page-next"
            >
              <Text style={styles.pagerText}>NEXT →</Text>
            </Pressable>
          </View>

          <TelemetryForm
            submitting={state.submitting}
            onSubmit={tl.addEntry}
            onUpload={tl.uploadCsv}
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.bg },
  scroll: { flexGrow: 1 },
  container: {
    width: '100%',
    maxWidth: 960,
    alignSelf: 'center',
    padding: 20,
  },
  header: { marginBottom: 20 },
  logo: { color: theme.colors.accent, fontSize: 22, fontWeight: '800', letterSpacing: 4 },
  subtitle: {
    color: theme.colors.muted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 3,
    marginTop: 2,
  },
  pager: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
  },
  pagerBtn: {
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radius,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  pagerDisabled: { opacity: 0.35 },
  pagerText: { color: theme.colors.text, fontSize: 11, fontWeight: '700', letterSpacing: 1 },
  pagerInfo: { color: theme.colors.muted, fontSize: 11, letterSpacing: 1 },
});
