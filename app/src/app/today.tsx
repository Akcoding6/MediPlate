import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';
import { confirmDestructive } from '../lib/confirm';
import { fmt, fmtTarget, meter } from '../lib/goals';
import {
  entryAmount, fmtTotal, isEstimate, LogEntry, MEALS, Removed, removeEntry, removeGroup, restoreEntries, totalFor, totalNote, totalText, useLog, useToday,
} from '../lib/log';
import { portionText } from '../lib/portions';
import { activeGoals, targetOf, useSettings } from '../lib/settings';
import { useAccount } from '../lib/sync';
import { colors, radius, shadow } from '../lib/theme';
import { brandLabel } from '../lib/openfoodfacts';

const R = 52;
const CIRC = 2 * Math.PI * R;
const PALETTE = { ok: colors.primary, near: '#C98A0B', over: colors.warn };
const UNDO_MS = 5000;
// more time with VoiceOver/TalkBack: swiping from the list to the Undo button takes a while
const UNDO_MS_SCREEN_READER = 15000;

const estimateText = (n: number) => `Includes ${n} estimate${n === 1 ? '' : 's'} (≈)`;

export default function Today() {
  const day = useToday();
  const { entries } = useLog(day);
  const { settings } = useSettings();
  const account = useAccount();
  const goals = activeGoals(settings);
  const main = goals[0];
  const others = goals.slice(1);

  const mainTotal = totalFor(main, entries);
  const mainTarget = targetOf(main, settings);
  const m = meter(main, mainTotal.total, mainTarget, PALETTE);
  // every food today has an unknown value: show 'unknown', never 'all of your target left'
  const allUnknown = entries.length > 0 && mainTotal.unknown === entries.length;
  const date = new Date(`${day}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' });

  // "Removed · Undo" for a few seconds after removing food; Undo puts the same entries back.
  const [undo, setUndo] = useState<{ removed: Removed; what: string } | null>(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (undoTimer.current) clearTimeout(undoTimer.current);
  }, []);
  const screenReader = useRef(false);
  useEffect(() => {
    let changed = false;
    AccessibilityInfo.isScreenReaderEnabled()
      .then((on) => {
        if (!changed) screenReader.current = on;
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('screenReaderChanged', (on) => {
      changed = true;
      screenReader.current = on;
    });
    return () => sub.remove();
  }, []);

  function offerUndo(removed: Removed, what: string) {
    if (!removed.length) return;
    if (undoTimer.current) clearTimeout(undoTimer.current);
    setUndo({ removed, what });
    AccessibilityInfo.announceForAccessibility(`Removed ${what}. Undo is available for a few seconds.`);
    undoTimer.current = setTimeout(() => setUndo(null), screenReader.current ? UNDO_MS_SCREEN_READER : UNDO_MS);
  }

  function undoRemove() {
    if (!undo) return;
    if (undoTimer.current) clearTimeout(undoTimer.current);
    restoreEntries(undo.removed);
    setUndo(null);
  }

  function askRemoveGroup(group: NonNullable<LogEntry['group']>, count: number) {
    confirmDestructive(
      'Remove this meal?',
      `All ${count} item${count === 1 ? '' : 's'} of "${group.name}" will be removed from today's log.`,
      'Remove',
      () => offerUndo(removeGroup(group.id), group.name),
    );
  }

  return (
    <SafeAreaView style={styles.root}>
      {/* more room at the bottom while the Undo bar sits above the Add button */}
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16, paddingBottom: undo ? 170 : 110 }}>
        <View style={styles.topRow}>
          <View style={{ gap: 2 }}>
            <Text style={styles.meta}>{date}</Text>
            <Text style={styles.h1} accessibilityRole="header">Today</Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Pressable accessibilityRole="button" style={styles.goalsBtn} onPress={() => router.push('/onboarding/goals')}>
              <Text style={styles.goalsBtnText}>My goals</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={account.email ? `Account, ${account.email}` : 'Account, not signed in'}
              style={[styles.goalsBtn, account.email ? styles.accountBtn : null]} onPress={() => router.push('/account')}>
              <Text style={styles.goalsBtnText}>{account.email ? account.email[0].toUpperCase() : 'Sign in'}</Text>
              <View style={[styles.syncDot, {
                backgroundColor: account.sync.status === 'synced' ? '#2E9E5B' : account.sync.status === 'error' ? colors.warn : account.sync.status === 'syncing' ? colors.primary : colors.line,
              }]} />
            </Pressable>
          </View>
        </View>

        <View style={[styles.card, styles.ringCard, shadow]}>
          <View style={{ width: 124, height: 124 }}>
            <Svg width={124} height={124}>
              <Circle cx={62} cy={62} r={R} stroke={colors.tint} strokeWidth={12} fill="none" />
              {allUnknown ? null : (
                <Circle cx={62} cy={62} r={R} stroke={m.color} strokeWidth={12} fill="none" strokeLinecap="round"
                  strokeDasharray={`${CIRC * m.pct} ${CIRC}`} transform="rotate(-90 62 62)" />
              )}
            </Svg>
            <View style={styles.ringCenter}>
              <Text style={[styles.ringBig, allUnknown && styles.ringUnknown]}>
                {allUnknown ? 'unknown' : `${mainTotal.estimated ? '≈' : ''}${fmt(main, mainTotal.total).replace(/ (g|mg)$/, '')}`}
              </Text>
              <Text style={styles.metaSmall}>of {fmtTarget(main, mainTarget)}</Text>
            </View>
          </View>
          <View style={{ flex: 1, gap: 6 }}>
            <Text style={styles.kicker}>{main.name.toUpperCase()}</Text>
            <Text style={styles.cardTitle}>{main.nutrient} today</Text>
            <Text style={[styles.status, { color: m.over ? colors.warnText : colors.primaryDark }]}>
              {allUnknown
                ? main.direction === 'avoid' ? 'No gluten known: check the labels' : `${main.nutrient} unknown for today's food`
                : `${m.status}${mainTotal.unknown > 0 && main.direction !== 'avoid' ? ' (known foods only)' : ''}`}
            </Text>
            {mainTotal.unknown > 0 ? <Text style={styles.metaSmall}>{mainTotal.unknown} item(s) with unknown value not counted</Text> : null}
            {mainTotal.estimated > 0 ? <Text style={styles.metaSmall}>{estimateText(mainTotal.estimated)}</Text> : null}
            <Pressable accessibilityRole="button" hitSlop={8} onPress={() => router.push('/insights')}>
              <Text style={styles.insightsLink}>See your week ›</Text>
            </Pressable>
          </View>
        </View>

        {others.length ? (
          <View style={styles.grid}>
            {others.map((g) => {
              const t = totalFor(g, entries);
              const target = targetOf(g, settings);
              const mm = meter(g, t.total, target, PALETTE);
              const note = g.direction === 'avoid' ? (t.unknown > 0 ? `${t.unknown} unknown` : '') : totalNote(t, entries.length);
              return (
                <View key={g.id} style={[styles.card, styles.small, shadow]}>
                  <Text style={styles.metaSmall}>
                    {g.nutrient}{g.direction !== 'avoid' ? ` · ${g.direction === 'min' ? 'goal' : 'target'} ${fmtTarget(g, target)}` : ''}
                  </Text>
                  <Text style={styles.smallValue}>
                    {g.direction === 'avoid' ? (t.total > 0 ? `${t.total} with gluten` : t.unknown > 0 ? 'None known' : 'None') : fmtTotal(g, t, entries.length)}
                  </Text>
                  <View style={styles.track}><View style={[styles.fill, { width: `${mm.pct * 100}%`, backgroundColor: mm.color }]} /></View>
                  {note ? <Text style={styles.metaSmall}>{note}</Text> : null}
                </View>
              );
            })}
          </View>
        ) : null}

        {MEALS.map((meal) => {
          const items = entries.filter((e) => e.meal === meal.id);
          const mealTotal = totalFor(main, items);
          const mealUnknown = mealTotal.unknown > 0 && mealTotal.unknown < items.length ? ` · ${mealTotal.unknown} unknown` : '';
          return (
            <View key={meal.id} style={[styles.card, shadow, { gap: 4 }]}>
              <View style={[styles.rowBetween, { gap: 10 }]}>
                <Text style={styles.cardTitle}>{meal.label}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1 }}>
                  {items.length && main.direction !== 'avoid' ? (
                    <Text style={[styles.meta, { flexShrink: 1, textAlign: 'right' }]}>{totalText(main, mealTotal, items.length, true)}{mealUnknown}</Text>
                  ) : null}
                  <Pressable accessibilityRole="button" accessibilityLabel={`Add food to ${meal.label}`} style={styles.plus} hitSlop={4}
                    onPress={() => router.push({ pathname: '/lookup', params: { meal: meal.id } })}>
                    <Text style={styles.plusText}>+</Text>
                  </Pressable>
                </View>
              </View>
              {items.length === 0 ? <Text style={styles.meta}>Nothing logged yet</Text> : null}
              {items.map((e, idx) => {
                const v = entryAmount(main, e);
                const groupStart = e.group && items[idx - 1]?.group?.id !== e.group.id;
                const groupItems = e.group ? items.filter((x) => x.group?.id === e.group!.id) : [];
                const groupTotal = e.group ? totalFor(main, groupItems) : null;
                const group = e.group;
                const header = groupStart && group ? (
                  <View style={styles.groupHead}>
                    <Text style={styles.groupName} numberOfLines={1}>{group.name}</Text>
                    {main.direction !== 'avoid' && groupTotal ? (
                      <Text style={styles.metaSmall}>
                        {fmtTotal(main, groupTotal, groupItems.length, true)}
                        {groupTotal.unknown > 0 && groupTotal.unknown < groupItems.length ? ` · ${groupTotal.unknown} unknown` : ''}
                      </Text>
                    ) : null}
                    <Pressable accessibilityRole="button" accessibilityLabel={`Remove all of ${group.name}`} hitSlop={10}
                      onPress={() => askRemoveGroup(group, groupItems.length)}>
                      <Text style={styles.remove}>×</Text>
                    </Pressable>
                  </View>
                ) : null;
                const label =
                  v === null ? 'unknown'
                    : main.direction === 'avoid' ? (v ? (e.product.containsGluten ? 'gluten' : 'may contain gluten') : 'no gluten')
                    : `${isEstimate(main, e.product) ? '≈ ' : ''}${fmt(main, v, true)}`;
                return (
                  <View key={e.id}>
                  {header}
                  <View style={[styles.item, e.group && styles.groupItem]}>
                    <View style={styles.thumb}>
                      {e.product.imageUrl ? <Image source={{ uri: e.product.imageUrl }} style={{ width: 36, height: 36 }} resizeMode="contain" /> : null}
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.itemName} numberOfLines={1}>{e.product.name}</Text>
                      <Text style={styles.metaSmall} numberOfLines={1}>{e.portion ? `${portionText(e.portion.count, e.portion.label)} (${e.grams} ${e.product.unit ?? 'g'})` : `${e.grams} ${e.product.unit ?? 'g'}`} · {brandLabel(e.product)}</Text>
                    </View>
                    <Text style={[styles.itemValue, v === null && { color: colors.muted, fontWeight: '500' }]}>{label}</Text>
                    <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${e.product.name}`} hitSlop={10}
                      onPress={() => offerUndo(removeEntry(e.id), e.product.name)}>
                      <Text style={styles.remove}>×</Text>
                    </Pressable>
                  </View>
                  </View>
                );
              })}
            </View>
          );
        })}
      </ScrollView>

      <View style={styles.footer}>
        {undo ? (
          <View style={styles.undoBar} accessibilityLiveRegion="polite">
            <Text style={styles.undoText} numberOfLines={1}>Removed · {undo.what}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={`Undo, put ${undo.what} back`} hitSlop={10} onPress={undoRemove}>
              <Text style={styles.undoAction}>Undo</Text>
            </Pressable>
          </View>
        ) : null}
        <Pressable accessibilityRole="button" style={styles.button} onPress={() => router.push('/lookup')}>
          <Text style={styles.buttonText}>+ Add food</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
  goalsBtn: { height: 40, paddingHorizontal: 14, borderRadius: 20, backgroundColor: colors.surface, justifyContent: 'center' },
  insightsLink: { fontSize: 14, fontWeight: '700', color: colors.primary, paddingTop: 4 },
  accountBtn: { width: 40, paddingHorizontal: 0, alignItems: 'center' },
  syncDot: { position: 'absolute', right: 2, top: 2, width: 10, height: 10, borderRadius: 5, borderWidth: 2, borderColor: colors.surface },
  goalsBtnText: { fontSize: 14, fontWeight: '600', color: colors.primary },
  h1: { fontSize: 30, fontWeight: '700', color: colors.ink },
  meta: { fontSize: 13, color: colors.muted },
  metaSmall: { fontSize: 12, color: colors.muted, fontWeight: '400' },
  card: { backgroundColor: colors.surface, borderRadius: 20, padding: 16 },
  ringCard: { flexDirection: 'row', alignItems: 'center', gap: 18, padding: 20 },
  ringCenter: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  ringBig: { fontSize: 26, fontWeight: '700', color: colors.ink },
  ringUnknown: { fontSize: 18 },
  kicker: { fontSize: 12, fontWeight: '700', color: colors.primaryDark, letterSpacing: 0.8 },
  cardTitle: { fontSize: 16, fontWeight: '700', color: colors.ink },
  status: { fontSize: 14, fontWeight: '600' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  small: { width: '48%', flexGrow: 1, gap: 8, padding: 14 },
  smallValue: { fontSize: 18, fontWeight: '700', color: colors.ink },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.tint, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  plus: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
  plusText: { fontSize: 22, color: colors.primary, marginTop: -2 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, borderTopWidth: 1, borderTopColor: '#EDF3FA' },
  groupHead: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 10, paddingBottom: 2, borderTopWidth: 1, borderTopColor: '#EDF3FA' },
  groupName: { flex: 1, fontSize: 14, fontWeight: '700', color: colors.primaryDark },
  groupItem: { marginLeft: 14, borderTopWidth: 0 },
  thumb: { width: 44, height: 44, borderRadius: 10, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  itemName: { fontSize: 14, fontWeight: '500', color: colors.ink },
  itemValue: { fontSize: 13, fontWeight: '700', color: colors.ink },
  remove: { fontSize: 22, color: colors.muted, paddingHorizontal: 4 },
  footer: { position: 'absolute', left: 20, right: 20, bottom: 28, gap: 10 },
  undoBar: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingHorizontal: 16, borderRadius: radius.md, backgroundColor: colors.ink, ...shadow },
  undoText: { flex: 1, fontSize: 14, color: '#fff' },
  undoAction: { fontSize: 15, fontWeight: '700', color: colors.tint, paddingVertical: 8 },
  button: { height: 56, borderRadius: radius.md, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', ...shadow },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
});
