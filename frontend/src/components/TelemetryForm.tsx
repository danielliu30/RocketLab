import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { STATUSES, type Status, type TelemetryCreate } from '../api/types';
import { theme } from '../theme/theme';
import { isValid, validateEntry, type FormErrors, type FormInput } from '../utils/validate';

interface UploadResult {
  created: number;
  replayed: number;
}

interface Props {
  submitting: boolean;
  onSubmit: (payload: TelemetryCreate) => Promise<void>;
  onUpload?: (csv: string) => Promise<UploadResult | null>;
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

export function TelemetryForm({ submitting, onSubmit, onUpload }: Props) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState<FormInput>(EMPTY);
  const [errors, setErrors] = useState<FormErrors>({});
  const [uploadNote, setUploadNote] = useState('');

  const pickCsv = () => {
    // Web-only file picker — a hidden <input type=file> driven imperatively.
    const picker = document.createElement('input');
    picker.type = 'file';
    picker.accept = '.csv';
    picker.onchange = async () => {
      const file = picker.files?.[0];
      if (!file || !onUpload) return;
      const result = await onUpload(await file.text());
      if (result) {
        setUploadNote(`${result.created} CREATED · ${result.replayed} REPLAYED`);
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
    await onSubmit({
      satelliteId: input.satelliteId.trim(),
      timestamp: new Date(input.timestamp.trim()).toISOString(),
      altitude: Number(input.altitude),
      velocity: Number(input.velocity),
      status: input.status as Status,
    });
    setInput(EMPTY);
    setOpen(false);
  };

  if (!open) {
    return (
      <View style={styles.actionRow}>
        <Pressable style={styles.addButton} onPress={() => setOpen(true)} testID="open-form">
          <Text style={styles.addButtonText}>+ ADD TELEMETRY ENTRY</Text>
        </Pressable>
        {onUpload ? (
          <Pressable style={styles.uploadButton} onPress={pickCsv} testID="upload-csv">
            <Text style={styles.uploadButtonText}>⇪ UPLOAD CSV</Text>
          </Pressable>
        ) : null}
        {uploadNote ? (
          <Text style={styles.uploadNote} testID="upload-note">
            {uploadNote}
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
      <View style={styles.row}>
        <View style={styles.half}>
          <Field
            label="ALTITUDE (KM)"
            value={input.altitude}
            onChange={set('altitude')}
            placeholder="550.0"
            error={errors.altitude}
            testID="field-altitude"
            numeric
          />
        </View>
        <View style={styles.half}>
          <Field
            label="VELOCITY (KM/S)"
            value={input.velocity}
            onChange={set('velocity')}
            placeholder="7.6"
            error={errors.velocity}
            testID="field-velocity"
            numeric
          />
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
      <View style={styles.actions}>
        <Pressable
          style={styles.cancel}
          onPress={() => {
            setOpen(false);
            setErrors({});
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
