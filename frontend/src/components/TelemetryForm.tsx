import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { STATUSES, type Status, type TelemetryCreate } from '../api/types';
import { theme } from '../theme/theme';
import { isValid, validateEntry, type FormErrors, type FormInput } from '../utils/validate';

interface UploadResult {
  created: number;
  replayed: number;
}

type UploadOutcome = UploadResult | { error: string };

interface Props {
  submitting: boolean;
  onSubmit: (payload: TelemetryCreate) => Promise<string | null>;
  onUpload?: (csv: string) => Promise<UploadOutcome>;
}

const EMPTY: FormInput = { satelliteId: '', timestamp: '', altitude: '', velocity: '', status: '' };

function Field({
  label,
  value,
  onChange,
  placeholder,
  error,
  testID,
  numeric,
  maxLength,
}: {
  label: string;
  value: string;
  onChange: (text: string) => void;
  placeholder: string;
  error?: string;
  testID: string;
  numeric?: boolean;
  maxLength?: number;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label} *</Text>
      <TextInput
        style={[styles.input, error ? styles.inputError : null]}
        value={value}
        // Numeric fields strip junk at the source; validateEntry is the
        // backstop for what filtering lets through (e.g. a second '.').
        onChangeText={(text) => onChange(numeric ? text.replace(/[^0-9.]/g, '') : text)}
        placeholder={placeholder}
        placeholderTextColor={theme.colors.muted}
        autoCapitalize="none"
        inputMode={numeric ? 'decimal' : 'text'}
        maxLength={maxLength}
        testID={testID}
      />
      {error ? <Text style={styles.errorText}>{error}</Text> : null}
    </View>
  );
}

// Native <input type="datetime-local"> on web — selected, not typed. The text
// field stays as the fallback/verbatim path.
const DomDateTime =
  Platform.OS === 'web'
    ? (require('react-native-web') as { unstable_createElement?: any }).unstable_createElement
    : null;

export function TelemetryForm({ submitting, onSubmit, onUpload }: Props) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState<FormInput>(EMPTY);
  const [errors, setErrors] = useState<FormErrors>({});
  const [submitError, setSubmitError] = useState('');
  const [uploadNote, setUploadNote] = useState<{ text: string; isError: boolean } | null>(null);
  // The result note is transient — don't let a stale "3 CREATED" linger
  // beside the button after the user has moved on.
  useEffect(() => {
    if (!uploadNote) return;
    const t = setTimeout(() => setUploadNote(null), 10_000);
    return () => clearTimeout(t);
  }, [uploadNote]);
  // Entry-unit selectors — the wire contract stores canonical km / km/s;
  // picked units convert at submit time, nothing else changes.
  const [altUnit, setAltUnit] = useState<'km' | 'mi'>('km');
  const [velUnit, setVelUnit] = useState<'kms' | 'ms' | 'mph'>('kms');

  const pickCsv = () => {
    // Web-only file picker — a hidden <input type=file> driven imperatively.
    const picker = document.createElement('input');
    picker.type = 'file';
    picker.accept = '.csv';
    picker.onchange = async () => {
      const file = picker.files?.[0];
      if (!file || !onUpload) return;
      const result = await onUpload(await file.text());
      if ('error' in result) {
        setUploadNote({ text: `UPLOAD FAILED — ${result.error}`, isError: true });
      } else {
        setUploadNote({
          text: `${result.created} CREATED · ${result.replayed} REPLAYED`,
          isError: false,
        });
      }
    };
    picker.click();
  };

  const set = (key: keyof FormInput) => (text: string) =>
    setInput((prev) => ({ ...prev, [key]: text }));

  const submit = async () => {
    const found = validateEntry(input);
    setErrors(found);
    if (!isValid(found)) return;
    const failed = await onSubmit({
      satelliteId: input.satelliteId.trim(),
      timestamp: new Date(input.timestamp.trim()).toISOString(),
      // Convert the picked entry unit to canonical km / km/s before POST.
      altitude: Number(input.altitude) * (altUnit === 'mi' ? 1.609344 : 1),
      velocity:
        Number(input.velocity) * (velUnit === 'ms' ? 0.001 : velUnit === 'mph' ? 0.44704 : 1),
      status: input.status as Status,
    });
    if (failed) {
      setSubmitError(failed);
      return;
    }
    setInput(EMPTY);
    setSubmitError('');
    setOpen(false);
  };

  if (!open) {
    return (
      <View style={styles.actionRow}>
        <Pressable
          style={styles.addButton}
          onPress={() => {
            setUploadNote(null);
            setOpen(true);
          }}
          testID="open-form"
        >
          <Text style={styles.addButtonText}>+ ADD TELEMETRY ENTRY</Text>
        </Pressable>
        {onUpload ? (
          <Pressable style={styles.uploadButton} onPress={pickCsv} testID="upload-csv">
            <Text style={styles.uploadButtonText}>⇪ UPLOAD CSV</Text>
          </Pressable>
        ) : null}
        {uploadNote ? (
          <Text
            style={[styles.uploadNote, uploadNote.isError && styles.uploadError]}
            testID="upload-note"
          >
            {uploadNote.text}
          </Text>
        ) : null}
      </View>
    );
  }

  return (
    <View style={styles.form} testID="telemetry-form">
      <Text style={styles.title}>NEW TELEMETRY ENTRY</Text>
      <Field
        label="SATELLITE ID"
        value={input.satelliteId}
        onChange={set('satelliteId')}
        placeholder="SAT-004"
        error={errors.satelliteId}
        testID="field-satelliteId"
        maxLength={64}
      />
      <Field
        label="TIMESTAMP"
        value={input.timestamp}
        onChange={set('timestamp')}
        placeholder="2026-12-28T12:00:00Z"
        error={errors.timestamp}
        testID="field-timestamp"
      />
      <View style={styles.pickerRow}>
        {DomDateTime
          ? DomDateTime('input', {
              type: 'datetime-local',
              step: 1,
              style: {
                backgroundColor: theme.colors.panel,
                color: theme.colors.text,
                border: `1px solid ${theme.colors.border}`,
                borderRadius: 4,
                padding: '6px 8px',
                fontFamily: 'monospace',
                fontSize: 12,
              },
              onChange: (e: any) => {
                const v = (e.target as HTMLInputElement).value;
                if (!v) return;
                const iso = new Date(v.length === 16 ? v + ':00Z' : v + 'Z').toISOString();
                if (iso) set('timestamp')(iso);
              },
            })
          : null}
        <Pressable
          style={styles.nowButton}
          onPress={() => set('timestamp')(new Date().toISOString())}
          testID="ts-now"
        >
          <Text style={styles.nowButtonText}>NOW</Text>
        </Pressable>
      </View>
      <Text style={styles.hint}>PICKER + NOW ENTER UTC · STORED AS …Z</Text>
      <View style={styles.row}>
        <View style={styles.half}>
          <Field
            label="ALTITUDE"
            value={input.altitude}
            onChange={set('altitude')}
            placeholder="550.0"
            error={errors.altitude}
            testID="field-altitude"
            numeric
          />
          <View style={styles.unitRow}>
            {(['km', 'mi'] as const).map((u) => (
              <Pressable
                key={u}
                style={[styles.unitChip, altUnit === u && styles.unitChipActive]}
                onPress={() => setAltUnit(u)}
                testID={`alt-unit-${u}`}
              >
                <Text style={[styles.unitChipText, altUnit === u && styles.unitChipTextActive]}>
                  {u === 'km' ? 'KM' : 'MI'}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
        <View style={styles.half}>
          <Field
            label="VELOCITY"
            value={input.velocity}
            onChange={set('velocity')}
            placeholder="7.6"
            error={errors.velocity}
            testID="field-velocity"
            numeric
          />
          <View style={styles.unitRow}>
            {(['kms', 'ms', 'mph'] as const).map((u) => (
              <Pressable
                key={u}
                style={[styles.unitChip, velUnit === u && styles.unitChipActive]}
                onPress={() => setVelUnit(u)}
                testID={`vel-unit-${u}`}
              >
                <Text style={[styles.unitChipText, velUnit === u && styles.unitChipTextActive]}>
                  {u === 'kms' ? 'KM/S' : u === 'ms' ? 'M/S' : 'MPH'}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      </View>
      <Text style={styles.label}>HEALTH STATUS *</Text>
      <View style={styles.segmented}>
        {STATUSES.map((s) => {
          const active = input.status === s;
          return (
            <Pressable
              key={s}
              onPress={() => set('status')(s)}
              style={[styles.segment, active && styles.segmentActive]}
              testID={`form-status-${s}`}
            >
              <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                {s.toUpperCase()}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {errors.status ? <Text style={styles.errorText}>{errors.status}</Text> : null}
      {submitError ? (
        <Text style={styles.errorText} testID="submit-error">
          {submitError}
        </Text>
      ) : null}
      <View style={styles.actions}>
        <Pressable
          style={styles.cancel}
          onPress={() => {
            setOpen(false);
            setErrors({});
            setSubmitError('');
          }}
        >
          <Text style={styles.cancelText}>CANCEL</Text>
        </Pressable>
        <Pressable
          style={[styles.submit, submitting && styles.submitDisabled]}
          onPress={submit}
          disabled={submitting}
          testID="submit-entry"
        >
          <Text style={styles.submitText}>{submitting ? 'SUBMITTING…' : 'SUBMIT'}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  addButton: {
    borderColor: theme.colors.accent,
    borderWidth: 1,
    borderRadius: theme.radius,
    paddingVertical: 10,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  addButtonText: { color: theme.colors.accent, fontSize: 12, fontWeight: '700', letterSpacing: 1 },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12 },
  uploadButton: {
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radius,
    paddingVertical: 10,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  uploadButtonText: {
    color: theme.colors.text,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1,
  },
  uploadNote: { color: theme.colors.muted, fontSize: 11, letterSpacing: 0.5 },
  uploadError: { color: theme.colors.error },
  pickerRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6 },
  hint: { color: theme.colors.muted, fontSize: 10, letterSpacing: 0.5, marginTop: 4 },
  nowButton: {
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radius,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  nowButtonText: { color: theme.colors.accent, fontSize: 11, fontWeight: '700', letterSpacing: 1 },
  unitRow: { flexDirection: 'row', gap: 6, marginTop: 4 },
  unitChip: {
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radius,
    paddingVertical: 3,
    paddingHorizontal: 10,
  },
  unitChipActive: { borderColor: theme.colors.accent },
  unitChipText: { color: theme.colors.muted, fontSize: 10, fontWeight: '700' },
  unitChipTextActive: { color: theme.colors.accent },
  form: {
    backgroundColor: theme.colors.panel,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radius,
    padding: 16,
    marginTop: 12,
  },
  title: {
    color: theme.colors.text,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1,
    marginBottom: 12,
  },
  field: { marginBottom: 10 },
  label: {
    color: theme.colors.muted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1,
    marginBottom: 4,
  },
  input: {
    backgroundColor: theme.colors.inputBg,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radius,
    color: theme.colors.text,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
  },
  inputError: { borderColor: theme.colors.error },
  errorText: { color: theme.colors.error, fontSize: 11, marginTop: 4 },
  row: { flexDirection: 'row', gap: 10 },
  half: { flex: 1 },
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
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 14 },
  cancel: { paddingHorizontal: 14, paddingVertical: 9 },
  cancelText: { color: theme.colors.muted, fontSize: 12, fontWeight: '700', letterSpacing: 1 },
  submit: {
    backgroundColor: theme.colors.accent,
    borderRadius: theme.radius,
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  submitDisabled: { opacity: 0.5 },
  submitText: { color: '#fff', fontSize: 12, fontWeight: '700', letterSpacing: 1 },
});
