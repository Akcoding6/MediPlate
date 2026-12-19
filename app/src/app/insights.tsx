import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Thumb } from '../components/Thumb';
import { fmt, fmtTarget } from '../lib/goals';
import { entryAmount, fmtTotal, isEstimate, lastDays, LogEntry, MEALS, totalFor, totalNote, useEntriesSince, useToday } from '../lib/log';
import { activeGoals, targetOf, useSettings } from '../lib/settings';
import { colors, shadow } from '../lib/theme';

const PERIODS = [7, 14, 30] as const;
const CHART_H = 160;

// Insights: how the last days went for each goal, and where the main nutrient comes from.
// Only describes what was logged; no medical advice.
export default function Insights() {
  const [period, setPeriod] = useState<(typeof PERIODS)[number]>(7);
  const currentDay = useToday();
  const days = useMemo(() => lastDays(period, currentDay), [period, currentDay]);
  const { entries } = useEntriesSince(days[0]);
  const { settings } = useSettings();
  const goals = activeGoals(settings);
  const [goalIdx, setGoalIdx] = useState(0);
  const goal = goals[Math.min(goalIdx, goals.length - 1)];
  const target = targetOf(goal, settings);
  const [day, setDay] = useState<string | null>(null);

  const byDay = useMemo(() => {
    const m = new Map<string, LogEntry[]>();
    for (const e of entries) m.set(e.date, [...(m.get(e.date) ?? []), e]);
    return m;
  }, [entries]);
  const logged = days.filter((d) => (byDay.get(d)?.length ?? 0) > 0);

  const perDay = days.map((d) => {
    const list = byDay.get(d) ?? [];
    const t = totalFor(goal, list);
    // on target: max = at or under, min = at or over, avoid = nothing with (or maybe with) gluten.
    // Only when no unknown value could change that; otherwise the day is 'incomplete'.
    let result: 'none' | 'good' | 'off' | 'incomplete';
    if (!list.length) result = 'none';
    else if (goal.direction === 'min') result = t.total >= target ? 'good' : t.unknown > 0 ? 'incomplete' : 'off';
    else {
      const over = goal.direction === 'max' ? t.total > target : t.total > 0;
      result = over ? 'off' : t.unknown > 0 ? 'incomplete' : 'good';
    }
    return { d, ...t, has: list.length > 0, count: list.length, result };
  });
  const max = Math.max(goal.direction === 'avoid' ? 1 : target, ...perDay.map((x) => x.total)) || 1;
  // average over days with at least one known value: a day where every value is unknown is not 0
  const knownDays = perDay.filter((x) => x.has && x.unknown < x.count);
  const avg = knownDays.length ? knownDays.reduce((s, x) => s + x.total, 0) / knownDays.length : null;
  const avgEstimated = knownDays.some((x) => x.estimated > 0);
  const unknownDays = logged.length - knownDays.length;
  const unknown = perDay.reduce((s, x) => s + x.unknown, 0);
  const estimated = perDay.reduce((s, x) => s + x.estimated, 0);

  const good = perDay.filter((x) => x.result === 'good').length;
  const incomplete = perDay.filter((x) => x.result === 'incomplete').length;
  const daysSub = `logged days${incomplete ? ` · ${incomplete} incomplete` : ''}`;

  // biggest sources and meal split over the period
  const sources = new Map<string, { name: string; image: string | null; v: number }>();
  const meals = new Map<string, number>();
  let sum = 0;
  for (const e of entries) {
    const v = entryAmount(goal, e);
    if (!v) continue;
    sum += v;
    const key = e.product.barcode || e.product.name;
    const cur = sources.get(key);
    sources.set(key, { name: e.product.name, image: e.product.imageUrl, v: (cur?.v ?? 0) + v });
    meals.set(e.meal, (meals.get(e.meal) ?? 0) + v);
  }
  const top = [...sources.values()].sort((a, b) => b.v - a.v).slice(0, 5);

  const selected = day ?? [...logged].pop() ?? null;
  const dayItems = selected ? byDay.get(selected) ?? [] : [];
  const dayTotal = totalFor(goal, dayItems);
  const dayNote = totalNote(dayTotal, dayItems.length);

  const dayLabel = (d: string, long = false) =>
    new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', long ? { weekday: 'long', day: 'numeric', month: 'long' } : { weekday: 'narrow' });

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" style={styles.back} onPress={() => router.back()}>
          <Text style={styles.backText}>‹</Text>
        </Pressable>
        <Text style={styles.h2} accessibilityRole="header">Insights</Text>
      </View>

      <ScrollView contentContainerStyle={{ gap: 14, paddingBottom: 32 }}>
        <View style={styles.segment}>
          {PERIODS.map((p) => (
            <Pressable key={p} accessibilityRole="tab" accessibilityState={{ selected: period === p }} onPress={() => { setPeriod(p); setDay(null); }}
              style={[styles.segItem, period === p && styles.segOn]}>
              <Text style={[styles.segText, period === p && styles.segTextOn]}>{p} days</Text>
            </Pressable>
          ))}
        </View>

        {goals.length > 1 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {goals.map((g, i) => (
              <Pressable key={g.id} accessibilityRole="button" accessibilityState={{ selected: g.id === goal.id }} onPress={() => setGoalIdx(i)}
                style={[styles.chip, g.id === goal.id && styles.chipOn]}>
                <Text style={[styles.chipText, g.id === goal.id && styles.chipTextOn]}>{g.nutrient}</Text>
              </Pressable>
            ))}
          </ScrollView>
        ) : null}

        {logged.length === 0 ? (
          <View style={[styles.card, shadow]}>
            <Text style={styles.cardTitle}>Nothing logged in the last {period} days</Text>
            <Text style={styles.meta}>Log what you eat for a few days, and here you will see how it went.</Text>
          </View>
        ) : (
          <>
            <View style={styles.stats}>
              <Stat label={goal.direction === 'avoid' ? 'Days without gluten' : `Average ${goal.nutrient.toLowerCase()}`}
                value={goal.direction === 'avoid' ? `${good} / ${logged.length}` : avg === null ? 'unknown' : `${avgEstimated ? '≈ ' : ''}${fmt(goal, avg)}`}
                sub={goal.direction === 'avoid' ? daysSub : `per logged day · ${goal.direction === 'min' ? 'goal' : 'target'} ${fmtTarget(goal, target)}${
                  unknownDays > 0 ? ` · ${unknownDays} day(s) with only unknown values left out` : ''}`} />
              {goal.direction !== 'avoid' ? (
                <Stat label={goal.direction === 'min' ? 'Goal reached' : 'Within target'} value={`${good} / ${logged.length}`} sub={daysSub} />
              ) : null}
              <Stat label="Days logged" value={`${logged.length} / ${period}`} sub={logged.length < period ? 'more days = better picture' : 'every day, well done'} />
            </View>

            <View style={[styles.card, shadow]}>
              <Text style={styles.cardTitle}>{goal.nutrient} per day</Text>
              <View style={styles.chart} accessibilityLabel={`${goal.nutrient} per day for the last ${period} days`}>
                {goal.direction !== 'avoid' ? (
                  <View style={[styles.targetLine, { bottom: 22 + (target / max) * CHART_H }]}>
                    <Text style={styles.targetText}>{fmtTarget(goal, target)}</Text>
                  </View>
                ) : null}
                {perDay.map((x) => {
                  const over = goal.direction !== 'min' && x.result === 'off';
                  const on = x.d === selected;
                  const value = goal.direction === 'avoid' ? fmt(goal, x.total) : fmtTotal(goal, x, x.count);
                  return (
                    <Pressable key={x.d} accessibilityRole="button"
                      accessibilityLabel={`${dayLabel(x.d, true)}: ${x.has ? `${value}${x.result === 'incomplete' ? `, incomplete, ${x.unknown} unknown` : ''}` : 'nothing logged'}`}
                      style={[styles.barCol, on && styles.barColOn]} onPress={() => x.has && setDay(x.d)}>
                      <View style={{ height: CHART_H, justifyContent: 'flex-end', alignItems: 'center', width: '100%' }}>
                        <View style={[styles.bar, {
                          height: x.has ? Math.max(3, (x.total / max) * CHART_H) : 0,
                          backgroundColor: over ? colors.warn : x.result === 'incomplete' ? colors.line : colors.primary,
                          width: period === 30 ? '70%' : '55%',
                        }]} />
                        {!x.has ? <View style={styles.noData} /> : null}
                      </View>
                      <Text style={[styles.barLabel, on && { color: colors.primaryDark, fontWeight: '700' }]}>
                        {period === 30 ? (Number(x.d.slice(8)) % 5 === 0 ? Number(x.d.slice(8)) : '') : period === 14 ? Number(x.d.slice(8)) : dayLabel(x.d)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text style={styles.meta}>
                Tap a day to see what you ate.
                {unknown ? ` ${unknown} item(s) with unknown value are not counted.` : ''}
                {incomplete ? ' Light bars: days with unknown values, so not counted as on target.' : ''}
                {estimated ? ` Includes ${estimated} estimate${estimated === 1 ? '' : 's'} (≈).` : ''}
              </Text>
            </View>

            {selected ? (
              <View style={[styles.card, shadow]}>
                <View style={styles.rowBetween}>
                  <Text style={styles.cardTitle}>{dayLabel(selected, true)}</Text>
                  {goal.direction !== 'avoid' ? <Text style={styles.strong}>{fmtTotal(goal, dayTotal, dayItems.length)}</Text> : null}
                </View>
                {goal.direction !== 'avoid' && dayNote ? <Text style={[styles.metaSmall, { textAlign: 'right' }]}>{dayNote}</Text> : null}
                {[...dayItems]
                  .map((e) => ({ e, v: entryAmount(goal, e) }))
                  .sort((a, b) => (b.v ?? -1) - (a.v ?? -1))
                  .map(({ e, v }) => (
                    <View key={e.id} style={styles.item}>
                      <Thumb uri={e.product.imageUrl} size={38} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.itemName} numberOfLines={1}>{e.product.name}</Text>
                        <Text style={styles.metaSmall}>{MEALS.find((m) => m.id === e.meal)?.label} · {e.grams} {e.product.unit ?? 'g'}</Text>
                      </View>
                      <Text style={[styles.itemValue, v === null && { color: colors.muted, fontWeight: '500' }]}>
                        {v === null ? 'unknown'
                          : goal.direction === 'avoid' ? (v ? (e.product.containsGluten ? 'gluten' : 'may contain gluten') : '–')
                          : `${isEstimate(goal, e.product) ? '≈ ' : ''}${fmt(goal, v, true)}`}
                      </Text>
                    </View>
                  ))}
              </View>
            ) : null}

            {goal.direction !== 'avoid' && top.length ? (
              <View style={[styles.card, shadow]}>
                <Text style={styles.cardTitle}>Where your {goal.nutrient.toLowerCase()} came from</Text>
                <Text style={styles.meta}>Products that added the most, last {period} days</Text>
                {top.map((s) => (
                  <View key={s.name} style={styles.source}>
                    <Thumb uri={s.image} size={38} />
                    <View style={{ flex: 1, gap: 5 }}>
                      <View style={styles.rowBetween}>
                        <Text style={[styles.itemName, { flex: 1 }]} numberOfLines={1}>{s.name}</Text>
                        <Text style={styles.strong}>{pct(s.v / sum)}</Text>
                      </View>
                      <View style={styles.track}><View style={[styles.fill, { width: `${(s.v / sum) * 100}%` }]} /></View>
                    </View>
                  </View>
                ))}
              </View>
            ) : null}

            {goal.direction !== 'avoid' && sum > 0 ? (
              <View style={[styles.card, shadow]}>
                <Text style={styles.cardTitle}>Per meal</Text>
                <View style={styles.split}>
                  {MEALS.map((m, i) => {
                    const v = meals.get(m.id) ?? 0;
                    return v ? <View key={m.id} style={{ flex: v, backgroundColor: SPLIT[i] }} /> : null;
                  })}
                </View>
                <View style={styles.legend}>
                  {MEALS.map((m, i) => (
                    <View key={m.id} style={styles.legendItem}>
                      <View style={[styles.dot, { backgroundColor: SPLIT[i] }]} />
                      <Text style={styles.metaSmall}>{m.label} {pct((meals.get(m.id) ?? 0) / sum)}</Text>
                    </View>
                  ))}
                </View>
              </View>
            ) : null}

            <Text style={styles.disclaimer}>
              This overview shows what you logged. It is not medical advice: discuss changes with your dietitian or doctor. Targets in [brackets] are placeholders until reviewed.
            </Text>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const SPLIT = ['#14528F', '#1D6FC4', '#5FA2E3', '#A9CFF3'];

const pct = (f: number) => (f > 0 && f < 0.005 ? '<1%' : `${Math.round(f * 100)}%`);

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <View style={[styles.card, shadow, styles.stat]}>
      <Text style={styles.metaSmall}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.metaSmall}>{sub}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg, paddingHorizontal: 20 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 12, paddingBottom: 12 },
  back: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  backText: { fontSize: 28, color: colors.ink, marginTop: -4 },
  h2: { fontSize: 28, fontWeight: '700', color: colors.ink },
  segment: { flexDirection: 'row', backgroundColor: colors.surface, borderRadius: 14, padding: 4 },
  segItem: { flex: 1, height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  segOn: { backgroundColor: colors.primary },
  segText: { fontSize: 14, fontWeight: '600', color: colors.primaryDark },
  segTextOn: { color: '#fff' },
  chip: { height: 38, paddingHorizontal: 14, borderRadius: 19, backgroundColor: colors.surface, justifyContent: 'center' },
  chipOn: { backgroundColor: colors.tint },
  chipText: { fontSize: 14, fontWeight: '600', color: colors.muted },
  chipTextOn: { color: colors.primaryDark },
  card: { backgroundColor: colors.surface, borderRadius: 18, padding: 16, gap: 10 },
  cardTitle: { fontSize: 16, fontWeight: '700', color: colors.ink },
  meta: { fontSize: 13, lineHeight: 19, color: colors.muted },
  metaSmall: { fontSize: 12, color: colors.muted },
  strong: { fontSize: 15, fontWeight: '700', color: colors.ink },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  stat: { flexGrow: 1, flexBasis: '30%', minWidth: 100, gap: 4, padding: 14 },
  statValue: { fontSize: 20, fontWeight: '800', color: colors.ink },
  chart: { flexDirection: 'row', alignItems: 'flex-end', paddingTop: 16 },
  barCol: { flex: 1, alignItems: 'center', gap: 6, borderRadius: 8, paddingBottom: 2 },
  barColOn: { backgroundColor: colors.surfaceSoft },
  bar: { borderTopLeftRadius: 5, borderTopRightRadius: 5, borderBottomLeftRadius: 2, borderBottomRightRadius: 2 },
  noData: { width: 4, height: 4, borderRadius: 2, backgroundColor: colors.line },
  barLabel: { fontSize: 11, color: colors.muted, height: 14 },
  targetLine: { position: 'absolute', left: 0, right: 0, borderTopWidth: 1.5, borderStyle: 'dashed', borderColor: colors.muted },
  targetText: { position: 'absolute', right: 0, top: -18, fontSize: 11, color: colors.muted, backgroundColor: colors.surface, paddingHorizontal: 4 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#EDF3FA' },
  itemName: { fontSize: 14, fontWeight: '600', color: colors.ink },
  itemValue: { fontSize: 13, fontWeight: '700', color: colors.ink },
  source: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.tint, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3, backgroundColor: colors.primary },
  split: { flexDirection: 'row', height: 14, borderRadius: 7, overflow: 'hidden', gap: 2 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  disclaimer: { fontSize: 12, lineHeight: 18, color: colors.muted, paddingHorizontal: 4 },
});
