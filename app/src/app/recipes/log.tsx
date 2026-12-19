import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Thumb } from '../../components/Thumb';
import { fmtTarget } from '../../lib/goals';
import { addGroup, fmtTotal, Meal, MEALS, totalNote } from '../../lib/log';
import { useMyFoods } from '../../lib/myfoods';
import { freshItems, getRecipe, Ingredient, mealTotal, saveRecipe, useRecipes } from '../../lib/recipes';
import { activeGoals, targetOf, useSettings } from '../../lib/settings';
import { colors, radius, shadow } from '../../lib/theme';
import { brandLabel } from '../../lib/openfoodfacts';
import { goBack } from '../../lib/nav';

function defaultMeal(): Meal {
  const h = new Date().getHours();
  return h < 11 ? 'breakfast' : h < 15 ? 'lunch' : h < 21 ? 'dinner' : 'snack';
}

// Log a saved meal. Amounts can be changed for this time only, or saved back to the meal.
export default function LogMeal() {
  const { id, meal: mealParam } = useLocalSearchParams<{ id: string; meal?: string }>();
  const { ready } = useRecipes();
  const recipe = getRecipe(id);
  const { settings } = useSettings();
  const goals = activeGoals(settings);
  // the user's corrected products and potassium estimates replace the copies saved with the meal
  const mine = useMyFoods();
  const fresh = freshItems(recipe?.items ?? [], mine);

  // changes for this time only: edited amounts (as typed) and left-out ingredients
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [left, setLeft] = useState<string[]>([]);
  const [meal, setMeal] = useState<Meal>(MEALS.some((m) => m.id === mealParam) ? (mealParam as Meal) : defaultMeal());
  const [updateSaved, setUpdateSaved] = useState(false);

  const items: (Ingredient & { text: string })[] = fresh
    .filter((it) => !left.includes(it.key))
    .map((it) => ({ ...it, text: texts[it.key] ?? String(it.amount) }));

  if (!recipe) {
    return (
      <SafeAreaView style={[styles.root, { justifyContent: 'center', gap: 12 }]}>
        <Text style={styles.h2}>{ready ? 'Meal not found' : 'Loading…'}</Text>
        <Pressable accessibilityRole="button" style={styles.button} onPress={() => goBack('/recipes')}>
          <Text style={styles.buttonText}>Back</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  const parsed = items.map((it) => ({ ...it, amount: parseFloat(it.text.replace(',', '.')) }));
  const valid = parsed.length > 0 && parsed.every((it) => Number.isFinite(it.amount) && it.amount > 0);
  // only changed amounts can be saved back; leaving an ingredient out is for this time only
  const changed = parsed.some((it) => it.amount !== recipe.items.find((x) => x.key === it.key)?.amount);

  function add() {
    if (!valid || !recipe) return;
    const list = parsed.map(({ key, product, amount }) => ({ key, product, amount }));
    addGroup(recipe.name, meal, list);
    if (updateSaved && changed) {
      // new amounts for the ingredients used; left-out ingredients stay in the meal as they were
      const items = fresh.map((it) => {
        const used = list.find((x) => x.key === it.key);
        return used ? { ...it, amount: used.amount } : it;
      });
      saveRecipe({ id: recipe.id, name: recipe.name, items });
    }
    router.dismissTo('/today');
  }

  return (
    <SafeAreaView style={styles.root}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back" style={styles.back} onPress={() => goBack('/recipes')}>
            <Text style={styles.backText}>‹</Text>
          </Pressable>
          <Text style={styles.h2} accessibilityRole="header" numberOfLines={1}>{recipe.name}</Text>
        </View>

        <ScrollView contentContainerStyle={{ gap: 14, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
          <View style={[styles.card, shadow, { gap: 10 }]}>
            <Text style={styles.label}>This meal</Text>
            {!parsed.length ? <Text style={styles.meta}>All ingredients are left out.</Text> : null}
            {(parsed.length ? goals : []).map((g) => {
              const t = mealTotal(g, parsed);
              const allUnknown = parsed.length > 0 && t.unknown === parsed.length;
              const target = targetOf(g, settings);
              const pct = g.direction === 'avoid' || !target || allUnknown ? null : Math.round((t.total / target) * 100);
              const note = g.direction === 'avoid' ? '' : totalNote(t, parsed.length);
              const gluten =
                parsed.some((it) => it.product.containsGluten) ? 'contains gluten'
                  : t.total > 0 ? 'may contain gluten'
                  : t.unknown ? 'check labels'
                  : 'gluten-free';
              return (
                <View key={g.id} style={{ gap: 2 }}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.rowText}>{g.nutrient}</Text>
                    <Text style={styles.rowValue}>
                      {g.direction === 'avoid' ? gluten : fmtTotal(g, t, parsed.length, true)}
                      {pct !== null ? <Text style={styles.meta}>  {pct}% of {fmtTarget(g, target)}</Text> : null}
                    </Text>
                  </View>
                  {note ? <Text style={[styles.meta, { textAlign: 'right' }]}>{note}</Text> : null}
                </View>
              );
            })}
          </View>

          <View style={[styles.card, shadow, { gap: 4 }]}>
            <Text style={styles.label}>Ingredients — change amounts for this time</Text>
            {items.map((it) => (
              <View key={it.key} style={styles.item}>
                <Thumb uri={it.product.imageUrl} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.itemName} numberOfLines={1}>{it.product.name}</Text>
                  {String(recipe.items.find((x) => x.key === it.key)?.amount) !== it.text ? (
                    <Text style={styles.changed}>usually {recipe.items.find((x) => x.key === it.key)?.amount ?? 0} {it.product.unit ?? 'g'}</Text>
                  ) : (
                    <Text style={styles.meta} numberOfLines={1}>{brandLabel(it.product)}</Text>
                  )}
                </View>
                <TextInput
                  value={it.text}
                  onChangeText={(t) => setTexts((cur) => ({ ...cur, [it.key]: t }))}
                  keyboardType="decimal-pad"
                  accessibilityLabel={`Amount of ${it.product.name}`}
                  style={styles.amount}
                />
                <Text style={styles.unit}>{it.product.unit ?? 'g'}</Text>
                <Pressable accessibilityRole="button" accessibilityLabel={`Leave out ${it.product.name} this time`} hitSlop={10}
                  onPress={() => setLeft((cur) => [...cur, it.key])}>
                  <Text style={styles.remove}>×</Text>
                </Pressable>
              </View>
            ))}
            {fresh.filter((it) => left.includes(it.key)).map((it) => (
              <View key={it.key} style={styles.leftOutRow}>
                <Text style={[styles.meta, { flex: 1 }]} numberOfLines={1}>Left out: {it.product.name}</Text>
                <Pressable accessibilityRole="button" accessibilityLabel={`Put ${it.product.name} back`} hitSlop={8}
                  onPress={() => setLeft((cur) => cur.filter((k) => k !== it.key))}>
                  <Text style={styles.putBack}>Put back</Text>
                </Pressable>
              </View>
            ))}
            {changed ? (
              <View style={styles.switchRow}>
                <Text style={[styles.rowText, { flex: 1 }]}>Also save these amounts to the meal</Text>
                <Switch value={updateSaved} onValueChange={setUpdateSaved} trackColor={{ true: colors.primary, false: colors.line }}
                  accessibilityLabel="Also save these amounts to the meal" />
              </View>
            ) : null}
          </View>

          <View style={[styles.card, shadow, { gap: 10 }]}>
            <Text style={styles.label}>Meal</Text>
            <View style={styles.wrap}>
              {MEALS.map((m) => (
                <Pressable key={m.id} accessibilityRole="button" accessibilityState={{ selected: meal === m.id }} onPress={() => setMeal(m.id)}
                  style={[styles.chip, meal === m.id && styles.chipOn]}>
                  <Text style={[styles.chipText, meal === m.id && styles.chipTextOn]}>{m.label}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        </ScrollView>

        <View style={styles.footer}>
          <Pressable accessibilityRole="button" disabled={!valid} style={[styles.button, !valid && { opacity: 0.5 }]} onPress={add}>
            <Text style={styles.buttonText}>
              {valid ? `Add to ${MEALS.find((m) => m.id === meal)!.label.toLowerCase()}` : parsed.length ? 'Fill in every amount' : 'Put back at least one ingredient'}
            </Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  leftOutRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 36 },
  putBack: { color: colors.primaryDark, fontWeight: '600', fontSize: 14 },
  root: { flex: 1, backgroundColor: colors.bg, paddingHorizontal: 20 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 12, paddingBottom: 16 },
  back: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  backText: { fontSize: 28, color: colors.ink, marginTop: -4 },
  h2: { flex: 1, fontSize: 26, fontWeight: '700', color: colors.ink },
  card: { backgroundColor: colors.surface, borderRadius: 18, padding: 16 },
  label: { fontSize: 13, fontWeight: '600', color: colors.muted },
  meta: { fontSize: 12, color: colors.muted, fontWeight: '400' },
  changed: { fontSize: 12, color: colors.primaryDark, fontWeight: '600' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  rowText: { fontSize: 14, color: colors.ink },
  rowValue: { fontSize: 15, fontWeight: '700', color: colors.ink },
  item: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderTopWidth: 1, borderTopColor: '#EDF3FA' },
  itemName: { fontSize: 14, fontWeight: '600', color: colors.ink },
  amount: { width: 64, height: 44, borderRadius: 10, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.surfaceSoft, textAlign: 'center', fontSize: 15, fontWeight: '600', color: colors.ink },
  unit: { fontSize: 12, color: colors.muted, width: 20 },
  remove: { fontSize: 22, color: colors.muted, paddingHorizontal: 2 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#EDF3FA' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { height: 40, paddingHorizontal: 14, borderRadius: 20, backgroundColor: colors.bg, justifyContent: 'center' },
  chipOn: { backgroundColor: colors.primary },
  chipText: { fontSize: 14, fontWeight: '600', color: colors.primaryDark },
  chipTextOn: { color: '#fff' },
  footer: { paddingVertical: 12 },
  button: { height: 56, borderRadius: radius.md, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
});
