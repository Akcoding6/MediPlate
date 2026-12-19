import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { genericSource as genericSourceNow, genericSourceFull, potassiumCandidates } from '../lib/nevo';
import { Product } from '../lib/openfoodfacts';
import { colors, radius, shadow } from '../lib/theme';

// For packaged products without potassium on the label: pick a similar generic food (CoFID / NEVO) and use
// its value as an estimate (≈). The user always chooses; nothing is filled in automatically.
export function PotassiumEstimate({ product: p, onChange }: { product: Product; onChange: (p: Product) => void }) {
  const estimate = p.estimated?.potassium;
  // the database the estimate came from; older estimates did not store it, so assume the current one
  const estimateSource = p.estimated?.potassiumSource ?? genericSourceNow();
  const [open, setOpen] = useState(!estimate);
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<{ key: string; list: Product[]; failed?: boolean } | null>(null);
  const [searchKey, setSearchKey] = useState(`${p.barcode}|`);
  const [attempt, setAttempt] = useState(0); // "Try again" after a connection error
  const list = result?.key === searchKey ? result.list : null; // null = searching
  const failed = result?.key === searchKey && !!result.failed;
  // search examples that match the region's database (CoFID has English names, NEVO Dutch ones)
  const examples = genericSourceNow() === 'cofid' ? '“tomato soup” or “semi-skimmed milk”' : '“tomatensoep” or “melk halfvolle”';

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const own = searchKey.split('|').slice(1).join('|');
    potassiumCandidates(p, own || undefined)
      .then((l) => alive && setResult({ key: searchKey, list: l }))
      .catch(() => alive && setResult({ key: searchKey, list: [], failed: true }));
    return () => {
      alive = false;
    };
  }, [open, searchKey, attempt]); // eslint-disable-line react-hooks/exhaustive-deps -- p is captured by searchKey

  function retry() {
    setResult(null);
    setAttempt((n) => n + 1);
  }

  function use(x: Product) {
    const potassiumSource = x.source === 'cofid' || x.source === 'nevo' ? x.source : undefined;
    onChange({ ...p, per100: { ...p.per100, potassiumMg: x.per100.potassiumMg }, estimated: { ...p.estimated, potassium: x.name, potassiumSource } });
    setOpen(false);
  }

  function remove() {
    const rest = { ...p.estimated };
    delete rest.potassium;
    delete rest.potassiumSource;
    onChange({ ...p, per100: { ...p.per100, potassiumMg: null }, estimated: Object.keys(rest).length ? rest : undefined });
    setOpen(true);
  }

  if (estimate && !open) {
    return (
      <View style={[styles.card, shadow]}>
        <Text style={styles.title}>Potassium ≈ {Math.round(p.per100.potassiumMg ?? 0)} mg / 100 {p.unit}</Text>
        <Text style={styles.meta}>Estimate: average for “{estimate}” in {genericSourceFull(estimateSource)}. The label does not show potassium.</Text>
        <View style={styles.row}>
          <Pressable accessibilityRole="button" hitSlop={6} onPress={() => setOpen(true)}>
            <Text style={styles.link}>Choose another food</Text>
          </Pressable>
          <Pressable accessibilityRole="button" hitSlop={6} onPress={remove}>
            <Text style={[styles.link, { color: colors.muted }]}>Remove estimate</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.card, shadow]}>
      <Text style={styles.title}>Potassium is not on the label</Text>
      <Text style={styles.meta}>
        Pick the food that is most like this product. Its average potassium from {genericSourceFull(genericSourceNow())} is then used as an estimate, shown with ≈.
      </Text>
      {list === null ? (
        <ActivityIndicator color={colors.primary} style={{ paddingVertical: 8 }} />
      ) : failed ? (
        <View style={{ gap: 6 }}>
          <Text style={styles.meta}>Could not load foods. Check your connection.</Text>
          <Pressable accessibilityRole="button" hitSlop={6} onPress={retry}>
            <Text style={styles.link}>Try again</Text>
          </Pressable>
        </View>
      ) : list.length === 0 ? (
        <Text style={styles.meta}>No similar food found. Try other words below, e.g. {examples}.</Text>
      ) : (
        list.map((x) => (
          <Pressable key={x.barcode} accessibilityRole="button" accessibilityLabel={`Use ${x.name}, about ${Math.round(x.per100.potassiumMg ?? 0)} milligrams potassium per 100 grams`}
            onPress={() => use(x)} style={({ pressed }) => [styles.option, pressed && { opacity: 0.7 }]}>
            <Text style={styles.optionName} numberOfLines={2}>{x.name}</Text>
            <Text style={styles.optionValue}>≈ {Math.round(x.per100.potassiumMg ?? 0)} mg</Text>
          </Pressable>
        ))
      )}
      <View style={styles.searchRow}>
        <TextInput value={query} onChangeText={setQuery} placeholder="Search another food" placeholderTextColor={colors.muted}
          accessibilityLabel="Search a similar generic food" style={styles.input} returnKeyType="search"
          onSubmitEditing={() => query.trim() && setSearchKey(`${p.barcode}|${query.trim()}`)} />
        <Pressable accessibilityRole="button" accessibilityLabel="Search" style={styles.searchBtn}
          onPress={() => query.trim() && setSearchKey(`${p.barcode}|${query.trim()}`)}>
          <Text style={styles.searchBtnText}>Search</Text>
        </Pressable>
      </View>
      {estimate ? (
        <Pressable accessibilityRole="button" hitSlop={6} onPress={() => setOpen(false)}>
          <Text style={[styles.link, { color: colors.muted }]}>Keep “{estimate}”</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 18, padding: 16, gap: 10 },
  title: { fontSize: 16, fontWeight: '700', color: colors.ink },
  meta: { fontSize: 13, lineHeight: 19, color: colors.muted },
  row: { flexDirection: 'row', gap: 20, flexWrap: 'wrap' },
  link: { fontSize: 15, fontWeight: '700', color: colors.primary, paddingTop: 2 },
  option: {
    flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingHorizontal: 14, paddingVertical: 10,
    borderRadius: radius.md, backgroundColor: colors.surfaceSoft,
  },
  optionName: { flex: 1, fontSize: 15, fontWeight: '600', color: colors.ink },
  optionValue: { fontSize: 14, fontWeight: '700', color: colors.primaryDark },
  searchRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  input: {
    flex: 1, height: 46, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.line, paddingHorizontal: 12,
    fontSize: 15, color: colors.ink, backgroundColor: colors.surface,
  },
  searchBtn: { height: 46, paddingHorizontal: 16, borderRadius: radius.md, backgroundColor: colors.primary, justifyContent: 'center' },
  searchBtnText: { color: '#fff', fontSize: 15, fontWeight: '700' },
});
