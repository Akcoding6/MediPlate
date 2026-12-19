import { router, useLocalSearchParams } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Thumb } from '../../components/Thumb';
import { totalNote, totalText } from '../../lib/log';
import { useMyFoods } from '../../lib/myfoods';
import { freshItems, mealTotal, startDraft, useRecipes } from '../../lib/recipes';
import { activeGoals, useSettings } from '../../lib/settings';
import { colors, radius, shadow } from '../../lib/theme';
import { goBack } from '../../lib/nav';

export default function SavedMeals() {
  const { meal = '' } = useLocalSearchParams<{ meal?: string }>();
  const { recipes, ready } = useRecipes();
  const mine = useMyFoods(); // corrected products and potassium estimates replace the copies saved with a meal
  const { settings } = useSettings();
  const main = activeGoals(settings)[0];

  function create() {
    startDraft();
    router.push('/recipes/edit');
  }

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" style={styles.back} onPress={() => goBack('/today')}>
          <Text style={styles.backText}>‹</Text>
        </Pressable>
        <Text style={styles.h2} accessibilityRole="header">Saved meals</Text>
      </View>

      <ScrollView contentContainerStyle={{ gap: 10, paddingBottom: 110 }}>
        {ready && recipes.length === 0 ? (
          <View style={[styles.card, shadow, { gap: 8 }]}>
            <Text style={styles.name}>No saved meals yet</Text>
            <Text style={styles.meta}>
              Make a meal once from its ingredients (for example your oatmeal with milk and banana). Next time, log it with one tap and adjust the amounts if needed.
            </Text>
          </View>
        ) : null}
        {recipes.map((r) => {
          const t = mealTotal(main, freshItems(r.items, mine));
          const note = main.direction === 'avoid' ? (t.unknown ? `${t.unknown} unknown` : '') : totalNote(t, r.items.length);
          return (
            <View key={r.id} style={[styles.card, shadow]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Log ${r.name}`}
                style={styles.cardMain}
                onPress={() => router.push({ pathname: '/recipes/log', params: { id: r.id, meal } })}
              >
                <View style={styles.thumbs}>
                  {r.items.slice(0, 3).map((it) => (
                    <Thumb key={it.key} uri={it.product.imageUrl} size={36} />
                  ))}
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.name} numberOfLines={1}>{r.name}</Text>
                  <Text style={styles.meta}>
                    {r.items.length} ingredient{r.items.length === 1 ? '' : 's'}
                    {main.direction !== 'avoid' ? ` · ${totalText(main, t, r.items.length, true)}` : ''}
                    {note ? ` · ${note}` : ''}
                  </Text>
                </View>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Edit ${r.name}`}
                style={styles.edit}
                onPress={() => {
                  startDraft(r);
                  router.push('/recipes/edit');
                }}
              >
                <Text style={styles.editText}>Edit</Text>
              </Pressable>
            </View>
          );
        })}
      </ScrollView>

      <View style={styles.footer}>
        <Pressable accessibilityRole="button" style={styles.button} onPress={create}>
          <Text style={styles.buttonText}>+ New meal</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg, paddingHorizontal: 20 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 12, paddingBottom: 16 },
  back: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  backText: { fontSize: 28, color: colors.ink, marginTop: -4 },
  h2: { fontSize: 28, fontWeight: '700', color: colors.ink },
  card: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderRadius: 18, padding: 12, gap: 8 },
  cardMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
  thumbs: { flexDirection: 'row', gap: 4 },
  name: { fontSize: 15, fontWeight: '700', color: colors.ink },
  meta: { fontSize: 13, lineHeight: 19, color: colors.muted },
  edit: { height: 44, paddingHorizontal: 14, borderRadius: 22, backgroundColor: colors.bg, justifyContent: 'center' },
  editText: { fontSize: 14, fontWeight: '600', color: colors.primary },
  footer: { position: 'absolute', left: 20, right: 20, bottom: 28 },
  button: { height: 56, borderRadius: radius.md, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', ...shadow },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
});
