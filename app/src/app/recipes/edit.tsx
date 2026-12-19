import { router, usePreventRemove } from 'expo-router';
import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Thumb } from '../../components/Thumb';
import { confirmDestructive } from '../../lib/confirm';
import { totalNote, totalText } from '../../lib/log';
import { useMyFoods } from '../../lib/myfoods';
import { deleteRecipe, freshItems, getRecipe, Ingredient, mealTotal, saveRecipe, updateDraft, useDraft, useRecipes } from '../../lib/recipes';
import { activeGoals, useSettings } from '../../lib/settings';
import { colors, radius, shadow } from '../../lib/theme';
import { brandLabel } from '../../lib/openfoodfacts';
import { goBack } from '../../lib/nav';

const sameItems = (a: Ingredient[], b: Ingredient[]) =>
  a.length === b.length && a.every((x, i) => x.key === b[i].key && x.amount === b[i].amount);

export default function EditMeal() {
  const draft = useDraft();
  useRecipes(); // make sure saved meals are loaded
  const existing = getRecipe(draft.id);
  const { settings } = useSettings();
  const main = activeGoals(settings)[0];
  // the user's corrected products and potassium estimates replace the copies saved with the meal
  const mine = useMyFoods();
  const items = freshItems(draft.items, mine);
  // amounts as typed, so "12." or "0." can be typed on the way to 12.5 or 0.5
  const [texts, setTexts] = useState<Record<string, string>>({});

  const amounts = items.map((it) => it.amount);
  const validAll = items.length > 0 && amounts.every((a) => Number.isFinite(a) && a > 0);
  const canSave = draft.name.trim().length > 0 && validAll;

  const t = mealTotal(main, items);
  const note = totalNote(t, items.length);

  // Leaving with unsaved changes (back button, Android back, swipe) asks first.
  const dirty = existing
    ? draft.name.trim() !== existing.name || !sameItems(draft.items, existing.items)
    : draft.name.trim().length > 0 || draft.items.length > 0;
  // Saving, deleting or discarding: leave without asking. The state turns the guard off; the ref
  // covers router.back() in the same handler, which runs before React re-renders.
  const [leaving, setLeaving] = useState(false);
  const leavingNow = useRef(false);
  function leave() {
    leavingNow.current = true;
    setLeaving(true);
  }
  usePreventRemove(dirty && !leaving, ({ repeat }) => {
    if (leavingNow.current) return repeat();
    confirmDestructive(
      existing ? 'Discard changes?' : 'Discard this meal?',
      existing ? `Your changes to "${existing.name}" will not be saved.` : 'The name and ingredients you added will not be saved.',
      'Discard',
      () => {
        leave();
        repeat();
      },
    );
  });

  function setAmount(key: string, text: string) {
    setTexts((cur) => ({ ...cur, [key]: text }));
    const n = parseFloat(text.replace(',', '.'));
    updateDraft({ items: draft.items.map((it) => (it.key === key ? { ...it, amount: Number.isFinite(n) ? n : 0 } : it)) });
  }

  function save() {
    if (!canSave) return;
    leave();
    saveRecipe({ id: draft.id, name: draft.name.trim(), items });
    router.back();
  }

  function remove() {
    if (!existing) return;
    confirmDestructive('Delete meal?', `"${existing.name}" will be removed from your saved meals. Your food log stays as it is.`, 'Delete', () => {
      leave();
      deleteRecipe(existing.id);
      router.back();
    });
  }

  return (
    <SafeAreaView style={styles.root}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back" style={styles.back} onPress={() => goBack('/recipes')}>
            <Text style={styles.backText}>‹</Text>
          </Pressable>
          <Text style={styles.h2} accessibilityRole="header">{existing ? 'Edit meal' : 'New meal'}</Text>
        </View>

        <ScrollView contentContainerStyle={{ gap: 14, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
          <View style={[styles.card, shadow, { gap: 8 }]}>
            <Text style={styles.label}>Name</Text>
            <TextInput
              value={draft.name}
              onChangeText={(t) => updateDraft({ name: t })}
              placeholder="e.g. Oatmeal with banana"
              placeholderTextColor={colors.muted}
              accessibilityLabel="Meal name"
              style={styles.input}
            />
          </View>

          <View style={[styles.card, shadow, { gap: 4 }]}>
            <View style={styles.rowBetween}>
              <Text style={styles.label}>Ingredients</Text>
              {items.length && main.direction !== 'avoid' ? (
                <Text style={[styles.meta, { flexShrink: 1, textAlign: 'right' }]}>
                  Total {totalText(main, t, items.length, true)}{note ? ` · ${note}` : ''}
                </Text>
              ) : null}
            </View>
            {items.length === 0 ? <Text style={styles.meta}>Add the ingredients you use. You can change the amounts every time you log this meal.</Text> : null}
            {items.map((it) => (
              <View key={it.key} style={styles.item}>
                <Thumb uri={it.product.imageUrl} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.itemName} numberOfLines={1}>{it.product.name}</Text>
                  <Text style={styles.meta} numberOfLines={1}>{brandLabel(it.product)}</Text>
                </View>
                <TextInput
                  value={texts[it.key] ?? (it.amount ? String(it.amount) : '')}
                  onChangeText={(t) => setAmount(it.key, t)}
                  keyboardType="decimal-pad"
                  accessibilityLabel={`Amount of ${it.product.name}`}
                  style={styles.amount}
                />
                <Text style={styles.unit}>{it.product.unit ?? 'g'}</Text>
                <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${it.product.name}`} hitSlop={10}
                  onPress={() => updateDraft({ items: draft.items.filter((x) => x.key !== it.key) })}>
                  <Text style={styles.remove}>×</Text>
                </Pressable>
              </View>
            ))}
            <Pressable accessibilityRole="button" style={styles.addIng} onPress={() => router.push({ pathname: '/lookup', params: { mode: 'recipe' } })}>
              <Text style={styles.addIngText}>+ Add ingredient</Text>
            </Pressable>
          </View>

          {existing ? (
            <Pressable accessibilityRole="button" style={styles.delete} onPress={remove}>
              <Text style={styles.deleteText}>Delete this meal</Text>
            </Pressable>
          ) : null}
        </ScrollView>

        <View style={styles.footer}>
          <Pressable accessibilityRole="button" disabled={!canSave} style={[styles.button, !canSave && { opacity: 0.5 }]} onPress={save}>
            <Text style={styles.buttonText}>
              {!draft.name.trim() ? 'Give the meal a name' : !draft.items.length ? 'Add at least one ingredient' : !validAll ? 'Fill in every amount' : 'Save meal'}
            </Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg, paddingHorizontal: 20 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 12, paddingBottom: 16 },
  back: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  backText: { fontSize: 28, color: colors.ink, marginTop: -4 },
  h2: { fontSize: 28, fontWeight: '700', color: colors.ink },
  card: { backgroundColor: colors.surface, borderRadius: 18, padding: 16 },
  label: { fontSize: 13, fontWeight: '600', color: colors.muted },
  meta: { fontSize: 12, lineHeight: 18, color: colors.muted },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  input: { height: 50, borderRadius: 12, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.surfaceSoft, paddingHorizontal: 14, fontSize: 16, color: colors.ink },
  item: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderTopWidth: 1, borderTopColor: '#EDF3FA' },
  itemName: { fontSize: 14, fontWeight: '600', color: colors.ink },
  amount: { width: 64, height: 44, borderRadius: 10, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.surfaceSoft, textAlign: 'center', fontSize: 15, fontWeight: '600', color: colors.ink },
  unit: { fontSize: 12, color: colors.muted, width: 20 },
  remove: { fontSize: 22, color: colors.muted, paddingHorizontal: 2 },
  addIng: { height: 48, borderRadius: 12, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  addIngText: { fontSize: 15, fontWeight: '600', color: colors.primary },
  delete: { height: 44, alignItems: 'center', justifyContent: 'center' },
  deleteText: { fontSize: 14, fontWeight: '600', color: colors.warnText },
  footer: { paddingVertical: 12 },
  button: { height: 56, borderRadius: radius.md, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
});
