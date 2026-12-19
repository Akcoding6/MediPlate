import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Image, Keyboard, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { fmt as fmtGoal, Goal } from '../lib/goals';
import { isEstimate, productCache } from '../lib/log';
import { myFoodByBarcode, preferMine, searchMyFoods } from '../lib/myfoods';
import { getRegion } from '../lib/region';
import { activeGoals, useSettings } from '../lib/settings';
import { genericSourceName, searchGeneric } from '../lib/nevo';
import { getByBarcode, isGeneric, normalizeBarcode, Product, searchProducts, SearchResult } from '../lib/openfoodfacts';
import { colors, radius, shadow } from '../lib/theme';
import { goBack } from '../lib/nav';

// Search products (Open Food Facts and generic foods) or scan a barcode.
export default function Lookup() {
  // loads the goals and country (also when this screen is opened directly, e.g. a web reload)
  // and re-renders the rows when they change
  useSettings();
  // mode "recipe": picking an ingredient for a saved meal instead of logging
  const { meal = '', mode = '' } = useLocalSearchParams<{ meal?: string; mode?: string }>();
  const forRecipe = mode === 'recipe';
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Product[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState('');
  const [exact, setExact] = useState(true);
  const [message, setMessage] = useState(
    `Search a product name (e.g. "${getRegion() === 'nl' ? 'ontbijtkoek' : 'baked beans'}") or type a barcode.`,
  );
  // only the latest search may show its results (an older, slower one finishing later is ignored)
  const reqId = useRef(0);

  async function run() {
    const q = query.trim();
    if (!q) return;
    Keyboard.dismiss();
    const id = ++reqId.current;
    const latest = () => id === reqId.current;
    setLoading(true);
    setMessage('');
    const isCode = /^\d{8,14}$/.test(q);
    const code = isCode ? normalizeBarcode(q) : q;
    try {
      // your own products first; they work offline too
      const mine = isCode ? [await myFoodByBarcode(code)].filter((p): p is Product => !!p) : await searchMyFoods(q);
      if (!latest()) return;
      // generic foods (CoFID / NEVO) and branded products (Open Food Facts) at the same time;
      // when one of them fails, the other's results are still shown
      const [offRes, genericRes] = await Promise.allSettled([
        isCode
          ? mine.length
            ? Promise.resolve<SearchResult>({ products: [], exact: true })
            : getByBarcode(code).then((p): SearchResult => ({ products: p ? [p] : [], exact: true }))
          : searchProducts(q),
        isCode ? Promise.resolve<Product[]>([]) : searchGeneric(q, 5),
      ]);
      if (!latest()) return;
      const offFailed = offRes.status === 'rejected';
      const genericFailed = genericRes.status === 'rejected';
      const generic = genericRes.status === 'fulfilled' ? genericRes.value : [];
      const branded = offRes.status === 'fulfilled' ? offRes.value.products : [];
      // the user's own (corrected) version replaces the Open Food Facts copy with the same barcode
      // (also the 12/13-digit form of it); dedupe on the preferred object's barcode, so that copy drops out
      const other = [...generic, ...branded].map(preferMine);
      const list = [...mine, ...other].filter((p, i, all) => all.findIndex((x) => x.barcode === p.barcode) === i);
      list.forEach((p) => productCache.set(p.barcode, p));
      setResults(list);
      // "not in the database yet" only when every database answered
      setExact(offFailed || genericFailed || (offRes.status === 'fulfilled' && offRes.value.exact) || mine.length > 0 || generic.length > 0);
      if (offFailed) {
        setMessage(
          list.length
            ? 'Could not reach Open Food Facts, so branded products are missing. Check your connection and try again in a minute.'
            : 'Could not reach Open Food Facts. Check your connection and try again in a minute.',
        );
      } else if (genericFailed) {
        setMessage(`Could not load generic foods (${genericSourceName()}). Check your connection and try again in a minute.`);
      } else if (list.length === 0) {
        setMessage('No products found. Try another word or the brand name, or add the product yourself.');
      }
    } catch {
      if (latest()) {
        setResults([]);
        setMessage('Something went wrong. Please try again.');
      }
    } finally {
      if (latest()) {
        setSearched(q);
        setLoading(false);
      }
    }
  }

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" style={styles.back} onPress={() => goBack('/today')}>
          <Text style={styles.backText}>‹</Text>
        </Pressable>
        <Text style={styles.h2} accessibilityRole="header">{forRecipe ? 'Add ingredient' : 'Add food'}</Text>
      </View>

      <View style={styles.actions}>
        <Pressable accessibilityRole="button" style={[styles.scan, forRecipe && { flex: 1 }]} onPress={() => router.push({ pathname: '/scan', params: { meal, mode } })}>
          <Text style={styles.scanIcon}>▥</Text>
          <Text style={styles.scanText}>Scan barcode</Text>
        </Pressable>
        {!forRecipe ? (
          <Pressable accessibilityRole="button" style={styles.saved} onPress={() => router.push({ pathname: '/recipes', params: { meal } })}>
            <Text style={styles.savedText}>Saved meals</Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.searchRow}>
        <TextInput
          value={query}
          onChangeText={setQuery}
          onSubmitEditing={run}
          placeholder="Search a product or barcode"
          placeholderTextColor={colors.muted}
          returnKeyType="search"
          accessibilityLabel="Search a product or barcode"
          style={styles.input}
        />
        <Pressable accessibilityRole="button" style={styles.go} onPress={run}>
          <Text style={styles.goText}>Search</Text>
        </Pressable>
      </View>

      {loading ? <ActivityIndicator color={colors.primary} style={{ marginTop: 24 }} /> : null}
      {message ? <Text style={styles.message}>{message}</Text> : null}

      <FlatList
        data={results}
        keyboardShouldPersistTaps="handled"
        keyExtractor={(p) => p.barcode}
        contentContainerStyle={{ gap: 10, paddingBottom: 24 }}
        renderItem={({ item }) => <ProductRow p={item} meal={meal} mode={mode} />}
        ListHeaderComponent={
          searched && !loading && results.length && !exact ? (
            <View style={styles.notExact}>
              <Text style={styles.notExactTitle}>“{searched}” is not in the database yet</Text>
              <Text style={styles.meta}>Below are similar products. Is yours not there? Scan its barcode, or add it yourself with the values from the label.</Text>
              <Pressable accessibilityRole="button" hitSlop={6}
                onPress={() => router.push({ pathname: '/addproduct', params: { meal, mode, name: searched } })}>
                <Text style={styles.notExactLink}>+ Add “{searched}” yourself</Text>
              </Pressable>
            </View>
          ) : undefined
        }
        ListFooterComponent={
          searched && !loading ? (
            <View style={{ gap: 10 }}>
              <Pressable accessibilityRole="button" style={styles.addOwn}
                onPress={() => router.push({
                  pathname: '/addproduct',
                  params: { meal, mode, ...(/^\d{8,14}$/.test(searched) ? { barcode: normalizeBarcode(searched) } : { name: searched }) },
                })}>
                <Text style={styles.addOwnTitle}>Can’t find it? Add it yourself</Text>
                <Text style={styles.meta}>Copy the values from the label. Takes about a minute.</Text>
              </Pressable>
              {results.length ? (
                <Text style={styles.source}>
                  Source: Open Food Facts (ODbL) and products you added. Values per 100 g or 100 ml.
                  {results.some((p) => isEstimate(activeGoals()[0], p)) ? ' ≈ = estimated potassium.' : ''}
                </Text>
              ) : null}
            </View>
          ) : undefined
        }
      />
    </SafeAreaView>
  );
}

function fmt(v: number | null, unit: string) {
  return v === null ? 'unknown' : `${v.toFixed(2)} ${unit}`;
}

// Short nutrient names keep the value column narrow on small phones.
const SHORT_NUTRIENT: Partial<Record<string, string>> = { chol: 'sat fat', sugar: 'carbs' };
const shortNutrient = (goal: Goal) => SHORT_NUTRIENT[goal.id] ?? goal.nutrient.toLowerCase();

function ProductRow({ p, meal, mode }: { p: Product; meal: string; mode: string }) {
  const goal = activeGoals()[0];
  const v = goal.direction === 'avoid' ? null : goal.per100(p);
  // "high" = a 100 g/ml portion uses 20%+ of the daily target [placeholder threshold, to be reviewed];
  // for the gluten-free goal: contains or may contain gluten
  const high =
    (goal.direction === 'max' && v !== null && v >= goal.defaultTarget * 0.2) ||
    (goal.direction === 'avoid' && (p.containsGluten === true || !!p.glutenTraces));
  const main =
    goal.direction === 'avoid'
      ? p.containsGluten
        ? 'gluten'
        : p.glutenTraces
          ? 'may contain gluten' // traces on the label: never shown as gluten-free
          : p.containsGluten === null ? 'unknown' : isGeneric(p) ? 'no gluten*' : 'no gluten'
      : v === null ? 'unknown' : `${isEstimate(goal, p) ? '≈ ' : ''}${fmtGoal(goal, v, true)}`; // ≈ = potassium estimated from a generic food
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${p.name}`}
      style={({ pressed }) => [styles.card, shadow, pressed && { opacity: 0.7 }]}
      onPress={() => router.push({ pathname: '/product', params: { barcode: p.barcode, meal, mode } })}
    >
      <View style={styles.thumb}>
        {p.imageUrl ? (
          <Image source={{ uri: p.imageUrl }} style={styles.img} resizeMode="contain" accessibilityLabel={`Photo of ${p.name}`} />
        ) : (
          <Text style={styles.noImg}>{isGeneric(p) ? 'Generic' : 'No photo'}</Text>
        )}
      </View>
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={styles.name} numberOfLines={2}>{p.name}</Text>
        <Text style={styles.meta} numberOfLines={1}>
          {isGeneric(p)
            ? `Generic food · ${genericSourceName(p.source as 'nevo' | 'cofid')}`
            : `${p.source === 'user' ? '★ Added by you · ' : ''}${p.brand || 'Unknown brand'}${p.barcode.startsWith('user-') ? '' : ` · ${p.barcode}`}`}
        </Text>
        <Text style={styles.meta}>Sat. fat {fmt(p.per100.satFatG, 'g')} · Fibre {fmt(p.per100.fiberG, 'g')}</Text>
      </View>
      <View style={styles.valueCol}>
        <Text style={[styles.salt, styles.right, { color: high ? colors.warnText : colors.ink }]}>{main}</Text>
        <Text style={[styles.meta, styles.right]}>{goal.direction === 'avoid' ? (isGeneric(p) ? '*estimated' : 'allergens') : `${shortNutrient(goal)} / 100 ${p.unit}`}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg, paddingHorizontal: 20 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 12, paddingBottom: 16 },
  back: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  backText: { fontSize: 28, color: colors.ink, marginTop: -4 },
  h2: { fontSize: 28, fontWeight: '700', color: colors.ink },
  notExact: { backgroundColor: '#FFF6EE', borderRadius: 16, padding: 14, gap: 6, borderWidth: 1.5, borderColor: '#F2C9A8' },
  notExactTitle: { fontSize: 15, fontWeight: '700', color: colors.warnText },
  notExactLink: { fontSize: 15, fontWeight: '700', color: colors.primary, paddingTop: 2 },
  addOwn: { borderRadius: 18, borderWidth: 1.5, borderStyle: 'dashed', borderColor: '#9CC8F2', backgroundColor: colors.surfaceSoft, padding: 16, gap: 4 },
  addOwnTitle: { fontSize: 15, fontWeight: '700', color: colors.primary },
  actions: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  scan: { flex: 1.3, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, height: 56, borderRadius: radius.md, backgroundColor: colors.primary },
  saved: { flex: 1, height: 56, borderRadius: radius.md, backgroundColor: colors.surface, borderWidth: 1.5, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  savedText: { color: colors.primary, fontSize: 16, fontWeight: '600' },
  scanIcon: { color: '#fff', fontSize: 20 },
  scanText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  searchRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  input: { flex: 1, height: 52, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.surface, paddingHorizontal: 14, fontSize: 15, color: colors.ink },
  go: { height: 52, paddingHorizontal: 18, borderRadius: radius.md, backgroundColor: colors.primaryDark, alignItems: 'center', justifyContent: 'center' },
  goText: { color: '#fff', fontWeight: '600', fontSize: 15 },
  message: { color: colors.muted, fontSize: 13, lineHeight: 19, marginVertical: 8 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.surface, borderRadius: 18, padding: 10 },
  thumb: { width: 68, height: 68, borderRadius: 14, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  img: { width: 60, height: 60 },
  noImg: { fontSize: 10, color: colors.muted },
  name: { fontSize: 14, fontWeight: '600', color: colors.ink },
  meta: { fontSize: 12, color: colors.muted },
  salt: { fontSize: 14, fontWeight: '700' },
  valueCol: { alignItems: 'flex-end', maxWidth: 104 }, // long labels wrap instead of squeezing the product name
  right: { textAlign: 'right' },
  source: { fontSize: 11, color: colors.muted, textAlign: 'center', marginTop: 8 },
});
