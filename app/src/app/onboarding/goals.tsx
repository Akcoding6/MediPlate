import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { OnboardingHeader } from '../../components/OnboardingHeader';
import { GoalId, GOALS } from '../../lib/goals';
import { Region, REGIONS } from '../../lib/region';
import { updateSettings, useSettings } from '../../lib/settings';
import { colors, radius, shadow } from '../../lib/theme';

export default function ChooseGoals() {
  const { settings } = useSettings();
  // a new user starts with nothing ticked, so the first goal they pick really becomes the main goal
  const [picked, setPicked] = useState<GoalId[]>(settings.onboarded ? settings.goals : []);
  const [region, setRegionPick] = useState<Region>(settings.region ?? 'uk');

  function toggle(id: GoalId) {
    setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  }

  // tap the ☆ of a selected health goal to make it the main goal (the first health goal in the list)
  function makeMain(id: GoalId) {
    setPicked((cur) => [id, ...cur.filter((x) => x !== id)]);
  }

  // protein and calories are extras: at least one health goal is needed (it becomes the main goal)
  const health = picked.filter((id) => !GOALS.find((x) => x.id === id)?.extra);

  function next() {
    updateSettings({ goals: picked, region });
    router.push('/onboarding/targets');
  }

  return (
    <SafeAreaView style={styles.root}>
      <View style={{ paddingHorizontal: 20, paddingTop: 8 }}>
        <OnboardingHeader step={1} total={2} />
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.h1} accessibilityRole="header">What are your goals?</Text>
        <Text style={styles.lead}>Choose one or more. The first one you pick becomes your main goal. You can change this later.</Text>
        <Text style={styles.section} accessibilityRole="header">Where do you shop?</Text>
        <View style={styles.regions} accessibilityRole="radiogroup">
          {REGIONS.map((r) => (
            <Pressable
              key={r.id}
              accessibilityRole="radio"
              accessibilityLabel={r.name}
              accessibilityState={{ checked: region === r.id }}
              onPress={() => setRegionPick(r.id)}
              style={[styles.region, region === r.id && styles.regionOn]}
            >
              <Text style={[styles.regionText, region === r.id && { color: '#fff' }]}>{r.name}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={styles.section} accessibilityRole="header">Your goals</Text>
        <View style={styles.grid}>
          {GOALS.filter((g) => !g.extra).map((g) => {
            const on = picked.includes(g.id);
            const order = picked.filter((id) => !GOALS.find((x) => x.id === id)?.extra).indexOf(g.id);
            const canBeMain = on && order > 0;
            return (
              <Pressable
                key={g.id}
                accessibilityRole="checkbox"
                accessibilityLabel={`${g.name}, ${g.why}${on && order === 0 && !g.extra ? ', main goal' : ''}`}
                accessibilityState={{ checked: on }}
                accessibilityActions={canBeMain ? [{ name: 'makeMain', label: 'Make main goal' }] : undefined}
                onAccessibilityAction={(e) => {
                  if (e.nativeEvent.actionName === 'makeMain') makeMain(g.id);
                }}
                onPress={() => toggle(g.id)}
                style={[styles.card, shadow, on && styles.cardOn]}
              >
                <View style={styles.cardTop}>
                  <View style={[styles.badge, on && { backgroundColor: colors.primary }]}>
                    <Text style={[styles.badgeText, on && { color: '#fff' }]}>{g.name.charAt(0)}</Text>
                  </View>
                  {canBeMain ? (
                    <Pressable hitSlop={10} onPress={() => makeMain(g.id)} style={[styles.tick, styles.tickOn]}>
                      <Text style={styles.tickText}>☆</Text>
                    </Pressable>
                  ) : (
                    <View style={[styles.tick, on && styles.tickOn]}>
                      {on ? <Text style={styles.tickText}>★</Text> : null}
                    </View>
                  )}
                </View>
                <Text style={styles.name}>{g.name}</Text>
                <Text style={styles.why}>{g.why}</Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={styles.section} accessibilityRole="header">Also track (optional)</Text>
        <Text style={styles.lead}>Shown on your Today screen next to your goals. Never your main goal.</Text>
        <View style={styles.grid}>
          {GOALS.filter((g) => g.extra).map((g) => {
            const on = picked.includes(g.id);
            const order = picked.filter((id) => !GOALS.find((x) => x.id === id)?.extra).indexOf(g.id);
            return (
              <Pressable
                key={g.id}
                accessibilityRole="checkbox"
                accessibilityLabel={`${g.name}, ${g.why}${on && order === 0 && !g.extra ? ', main goal' : ''}`}
                accessibilityState={{ checked: on }}
                onPress={() => toggle(g.id)}
                style={[styles.card, shadow, on && styles.cardOn]}
              >
                <View style={styles.cardTop}>
                  <View style={[styles.badge, on && { backgroundColor: colors.primary }]}>
                    <Text style={[styles.badgeText, on && { color: '#fff' }]}>{g.name.charAt(0)}</Text>
                  </View>
                  <View style={[styles.tick, on && styles.tickOn]}>
                    {on ? <Text style={styles.tickText}>{order === 0 ? '★' : '✓'}</Text> : null}
                  </View>
                </View>
                <Text style={styles.name}>{g.name}</Text>
                <Text style={styles.why}>{g.why}</Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={styles.note}>★ = main goal. Tap ☆ on another selected goal to make it your main goal. More conditions (gout, pregnancy) follow once the data is available.</Text>
      </ScrollView>
      <View style={styles.footer}>
        <Pressable
          accessibilityRole="button"
          disabled={!health.length}
          style={[styles.button, !health.length && { opacity: 0.5 }]}
          onPress={next}
        >
          <Text style={styles.buttonText}>{health.length ? `Continue · ${picked.length} selected` : picked.length ? 'Also choose a health goal' : 'Choose at least one goal'}</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 20, gap: 14, paddingBottom: 24 },
  h1: { fontSize: 30, fontWeight: '700', color: colors.ink },
  lead: { fontSize: 15, lineHeight: 22, color: colors.muted },
  regions: { flexDirection: 'row', gap: 8 },
  region: { flex: 1, paddingVertical: 12, borderRadius: 14, alignItems: 'center', backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.primary },
  regionOn: { backgroundColor: colors.primary },
  regionText: { fontSize: 15, fontWeight: '600', color: colors.primary },
  section: { fontSize: 18, fontWeight: '700', color: colors.ink, paddingTop: 10 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  card: { width: '48%', flexGrow: 1, minHeight: 120, backgroundColor: colors.surface, borderRadius: 18, padding: 14, gap: 6, borderWidth: 2, borderColor: 'transparent' },
  cardOn: { borderColor: colors.primary },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  badge: { width: 34, height: 34, borderRadius: 10, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: 15, fontWeight: '700', color: colors.primaryDark },
  tick: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  tickOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  tickText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  name: { fontSize: 15, fontWeight: '700', color: colors.ink },
  why: { fontSize: 12, lineHeight: 17, color: colors.muted },
  note: { fontSize: 12, lineHeight: 18, color: colors.muted },
  footer: { padding: 20, paddingTop: 8 },
  button: { height: 56, borderRadius: radius.md, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
});
