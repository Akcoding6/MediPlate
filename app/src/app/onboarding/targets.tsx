import { router } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { OnboardingHeader } from '../../components/OnboardingHeader';
import { fmtTarget, Goal, GoalId } from '../../lib/goals';
import { activeGoals, targetOf, updateSettings, useSettings } from '../../lib/settings';
import { colors, radius, shadow } from '../../lib/theme';

const DIR_TEXT = { max: 'maximum per day', min: 'at least per day', avoid: 'avoid completely' } as const;

// "1,800" or "2,000.5": a comma before exactly three digits separates thousands (UK).
// Any other comma is a decimal comma: "1,5" = 1.5.
function parseTarget(text: string) {
  const t = text.replace(/\s/g, '');
  return parseFloat(/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t) ? t.replace(/,/g, '') : t.replace(',', '.'));
}

// Far from the starting value (under a tenth or over ten times): probably a typo, so ask.
const implausible = (g: Goal, n: number) => n < g.defaultTarget * 0.1 || n > g.defaultTarget * 10;

export default function Targets() {
  const { settings } = useSettings();
  const goals = activeGoals(settings);
  const [values, setValues] = useState<Partial<Record<GoalId, string>>>(
    Object.fromEntries(goals.map((g) => [g.id, String(targetOf(g, settings))])),
  );
  // the unusual values the user said are right (as typed)
  const [confirmed, setConfirmed] = useState<Partial<Record<GoalId, string>>>({});

  const toCheck = (g: Goal) => {
    if (g.direction === 'avoid') return null;
    const text = values[g.id] ?? '';
    const n = parseTarget(text);
    return Number.isFinite(n) && n > 0 && implausible(g, n) && confirmed[g.id] !== text ? n : null;
  };
  const checkCount = goals.filter((g) => toCheck(g) !== null).length;
  const needsCheck = checkCount > 0;

  function finish() {
    if (needsCheck) return;
    const targets: Partial<Record<GoalId, number>> = { ...settings.targets };
    for (const g of goals) {
      const n = parseTarget(values[g.id] ?? '');
      if (g.direction === 'avoid' || !Number.isFinite(n) || n <= 0) continue;
      // the starting value is not stored: it stays "default" (also for the dietitian) and follows later reviews
      if (n === g.defaultTarget) delete targets[g.id];
      else targets[g.id] = n;
    }
    updateSettings({ targets, onboarded: true });
    router.dismissAll();
    router.replace('/today');
  }

  return (
    <SafeAreaView style={styles.root}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={{ paddingHorizontal: 20, paddingTop: 8 }}>
          <OnboardingHeader step={2} total={2} />
        </View>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text style={styles.h1} accessibilityRole="header">Your daily targets</Text>
          <Text style={styles.lead}>
            These are general starting values [placeholder, to be reviewed]. Did your dietitian or doctor give you a different number? Change it here.
          </Text>
          {goals.map((g, i) => {
            const odd = toCheck(g);
            return (
              <View key={g.id} style={[styles.card, shadow]}>
                <View style={styles.cardRow}>
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text style={styles.name}>{g.nutrient}{i === 0 ? '  ★' : ''}</Text>
                    <Text style={styles.meta}>{g.name} · {DIR_TEXT[g.direction]}</Text>
                  </View>
                  {g.direction === 'avoid' ? (
                    <Text style={styles.fixed}>{fmtTarget(g, 0)}</Text>
                  ) : (
                    <View style={styles.inputWrap}>
                      <TextInput
                        value={values[g.id]}
                        onChangeText={(t) => setValues((v) => ({ ...v, [g.id]: t }))}
                        keyboardType="decimal-pad"
                        accessibilityLabel={`${g.nutrient} target`}
                        style={[styles.input, odd !== null && { borderColor: colors.warn }]}
                      />
                      <Text style={styles.unit}>{g.unit}</Text>
                    </View>
                  )}
                </View>
                {odd !== null ? (
                  <View style={styles.check} accessibilityLiveRegion="polite">
                    <Text style={styles.checkText}>
                      Is this right? {odd} {g.unit} is very different from the starting value {fmtTarget(g, g.defaultTarget)}. Please check the number.
                    </Text>
                    <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setConfirmed((c) => ({ ...c, [g.id]: values[g.id] ?? '' }))}>
                      <Text style={styles.checkAction}>Yes, use {odd} {g.unit}</Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>
            );
          })}
          <Text style={styles.note}>
            MediPlate shows your intake against these targets. It does not give medical advice. Later your dietitian can set them for you.
          </Text>
        </ScrollView>
        <View style={styles.footer}>
          <Pressable accessibilityRole="button" disabled={needsCheck} style={[styles.button, needsCheck && { opacity: 0.5 }]} onPress={finish}>
            <Text style={styles.buttonText}>{needsCheck ? `Check the value${checkCount > 1 ? 's' : ''} above` : 'Start logging'}</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 20, gap: 12, paddingBottom: 24 },
  h1: { fontSize: 30, fontWeight: '700', color: colors.ink },
  lead: { fontSize: 15, lineHeight: 22, color: colors.muted, marginBottom: 4 },
  card: { gap: 12, backgroundColor: colors.surface, borderRadius: 18, padding: 16 },
  cardRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  check: { gap: 8, paddingTop: 12, borderTopWidth: 1, borderTopColor: '#EDF3FA' },
  checkText: { fontSize: 13, lineHeight: 19, color: colors.warnText },
  checkAction: { fontSize: 14, fontWeight: '700', color: colors.primary },
  name: { fontSize: 16, fontWeight: '700', color: colors.ink },
  meta: { fontSize: 12, color: colors.muted },
  fixed: { fontSize: 18, fontWeight: '700', color: colors.primary },
  inputWrap: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  input: { width: 84, height: 48, borderRadius: 12, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.surfaceSoft, textAlign: 'center', fontSize: 18, fontWeight: '700', color: colors.primary },
  unit: { fontSize: 14, color: colors.muted, width: 36 },
  note: { fontSize: 12, lineHeight: 18, color: colors.muted },
  footer: { padding: 20, paddingTop: 8 },
  button: { height: 56, borderRadius: radius.md, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
});
