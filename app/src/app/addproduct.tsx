import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { productCache } from '../lib/log';
import { saveMyFood } from '../lib/myfoods';
import { Product } from '../lib/openfoodfacts';
import { packagePortion } from '../lib/portions';
import { getRegion } from '../lib/region';
import { colors, radius, shadow } from '../lib/theme';

type Field = 'energy' | 'salt' | 'satFat' | 'carbs' | 'sugars' | 'fiber' | 'protein' | 'potassium';
// hint = the word printed on a UK label; hintNl = the word on a Dutch label (region 'nl', for testing)
const FIELDS: { key: Field; label: string; hint: string; hintNl: string; unit: 'g' | 'mg' | 'kcal' }[] = [
  { key: 'energy', label: 'Energy', hint: 'Energy (kcal)', hintNl: 'Energie (kcal)', unit: 'kcal' },
  { key: 'salt', label: 'Salt', hint: 'Salt', hintNl: 'Zout', unit: 'g' },
  { key: 'satFat', label: 'Saturated fat', hint: 'of which saturates', hintNl: 'waarvan verzadigd', unit: 'g' },
  { key: 'carbs', label: 'Carbohydrates', hint: 'Carbohydrate', hintNl: 'Koolhydraten', unit: 'g' },
  { key: 'sugars', label: 'Sugars', hint: 'of which sugars', hintNl: 'waarvan suikers', unit: 'g' },
  { key: 'fiber', label: 'Fibre', hint: 'Fibre', hintNl: 'Voedingsvezel', unit: 'g' },
  { key: 'protein', label: 'Protein', hint: 'Protein', hintNl: 'Eiwitten', unit: 'g' },
  { key: 'potassium', label: 'Potassium', hint: 'Potassium (rarely listed)', hintNl: 'Kalium (often not listed)', unit: 'mg' },
];

const str = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v));
// id for a product added without a barcode (only called when saving)
const newUserId = () => `user-${Date.now()}`;

// Values per 100 g / 100 ml that cannot be right, or are very unusual: typing slips such as the kJ figure
// in the kcal field, or mg typed in a g field. The user fixes them or confirms they are on the label.
function unusualValues(n: (k: Field) => number | null, saltG: number | null, sodium: boolean, unit: 'g' | 'ml') {
  const per = `per 100 ${unit}`;
  const out: { key: Field; text: string }[] = [];
  for (const f of FIELDS) {
    const v = n(f.key);
    if (f.unit === 'g' && f.key !== 'salt' && v !== null && v > 100) {
      out.push({ key: f.key, text: `${f.label}: more than 100 g ${per} is ${unit === 'g' ? 'not possible' : 'very unusual'}. Check the value.` });
    }
  }
  if (saltG !== null && saltG > 40) {
    out.push({
      key: 'salt',
      text: sodium
        ? `Sodium: ${n('salt')} g ${per} would be ${Math.round(saltG * 10) / 10} g salt. Enter sodium in grams, not mg.`
        : `Salt: more than 40 g ${per} is very unusual. Enter salt in grams, not mg.`,
    });
  }
  const sugars = n('sugars');
  const carbs = n('carbs');
  if (sugars !== null && carbs !== null && sugars > carbs) {
    out.push({ key: 'sugars', text: 'Sugars: higher than the carbohydrates. Sugars are part of the carbohydrates, so check both values.' });
  }
  const energy = n('energy');
  if (energy !== null && energy > 900) out.push({ key: 'energy', text: `Energy: more than 900 kcal ${per} is not possible. Is this the kJ value?` });
  const potassium = n('potassium');
  if (potassium !== null && potassium > 10000) out.push({ key: 'potassium', text: `Potassium: more than 10000 mg ${per} is very unusual. Check the value.` });
  return out;
}

// Add a product that is not in Open Food Facts, using the nutrition table on the package.
// With fix=1: correct the values of an existing product (your version is used for that barcode from then on).
export default function AddProduct() {
  const params = useLocalSearchParams<{ barcode?: string; name?: string; meal?: string; mode?: string; fix?: string }>();
  const original = params.fix && params.barcode ? productCache.get(params.barcode) : undefined;
  const [name, setName] = useState(original?.name ?? params.name ?? '');
  const [brand, setBrand] = useState(original?.brand ?? '');
  const [unit, setUnit] = useState<'g' | 'ml'>(original?.unit ?? 'g');
  const [values, setValues] = useState<Record<Field, string>>({
    salt: str(original?.per100.saltG),
    satFat: str(original?.per100.satFatG),
    carbs: str(original?.per100.carbsG),
    sugars: str(original?.per100.sugarsG),
    fiber: str(original?.per100.fiberG),
    potassium: str(original?.per100.potassiumMg),
    protein: str(original?.per100.proteinG),
    energy: str(original?.per100.energyKcal),
  });
  const [sodium, setSodium] = useState(false); // label shows sodium (natrium) instead of salt
  const [gluten, setGluten] = useState<boolean | null>(original?.containsGluten ?? null);
  // When correcting: start from the package portion. Left as it is, the original serving size
  // (e.g. "1 bar (45 g)") is kept, so the package portion chip and its label stay.
  const [initialServing] = useState(() => str(original ? packagePortion(original)?.grams : null));
  const [serving, setServing] = useState(initialServing);
  // a potassium estimate (≈, from a similar generic food) stays an estimate unless the user types another value
  const [initialPotassium] = useState(() => str(original?.per100.potassiumMg));
  const keepEstimate = !!original?.estimated?.potassium && values.potassium.trim() === initialPotassium;
  const nl = getRegion() === 'nl';

  const parse = (s: string) => {
    const n = parseFloat(s.replace(',', '.'));
    return s.trim() === '' || !Number.isFinite(n) || n < 0 ? null : n;
  };
  const num = (k: Field) => parse(values[k]);
  const badNumber = (Object.keys(values) as Field[]).some((k) => values[k].trim() !== '' && parse(values[k]) === null);
  const salt = num('salt');
  const saltG = salt === null ? null : sodium ? Math.round(salt * 2.5 * 1000) / 1000 : salt;
  const unusual = badNumber ? [] : unusualValues(num, saltG, sodium, unit);
  // the confirmation counts only for the exact warnings the user saw; a new warning needs a new check
  const unusualKey = unusual.map((w) => w.text).join('\n');
  const [confirmedKey, setConfirmedKey] = useState('');
  const confirmed = unusual.length > 0 && confirmedKey === unusualKey;
  const canSave = name.trim().length > 1 && !badNumber && (unusual.length === 0 || confirmed);

  function save() {
    if (!canSave) return;
    const servingG = parse(serving);
    const p: Product = {
      barcode: params.barcode || newUserId(),
      name: name.trim(),
      brand: brand.trim(),
      imageUrl: original?.imageUrl ?? null,
      servingSize: original && serving.trim() === initialServing ? original.servingSize : servingG ? `${servingG} ${unit}` : null,
      unit,
      containsGluten: gluten,
      // 'may contain gluten' from the database stays unless the user chooses 'Contains gluten':
      // 'may contain' warnings are not in the bold allergen list, so 'Gluten-free' there does not rule out traces
      ...(original?.glutenTraces && gluten !== true ? { glutenTraces: true } : {}),
      categories: original?.categories ?? [],
      per100: {
        saltG,
        satFatG: parse(values.satFat),
        carbsG: parse(values.carbs),
        sugarsG: parse(values.sugars),
        fiberG: parse(values.fiber),
        potassiumMg: parse(values.potassium),
        proteinG: parse(values.protein),
        energyKcal: parse(values.energy),
      },
      source: 'user',
      ...(keepEstimate && original?.estimated ? { estimated: original.estimated } : {}),
    };
    saveMyFood(p);
    productCache.set(p.barcode, p);
    // correcting: go back to the product screen (it shows the corrected values), instead of stacking a second one
    if (original && router.canGoBack()) router.back();
    else router.replace({ pathname: '/product', params: { barcode: p.barcode, meal: params.meal ?? '', mode: params.mode ?? '' } });
  }

  // Correcting, but the product is not loaded (e.g. after a web reload): an empty form saved here would
  // replace the user's existing version for this barcode. Send them back to the product screen, which looks it up.
  const fixBarcode = params.fix && params.barcode && !original ? params.barcode : null;
  if (fixBarcode) {
    return (
      <SafeAreaView style={[styles.root, { gap: 12 }]}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back" style={styles.back}
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/today'))}>
            <Text style={styles.backText}>‹</Text>
          </Pressable>
          <Text style={styles.h2} accessibilityRole="header">Correct the values</Text>
        </View>
        <Text style={styles.note}>Open the product again to correct its values.</Text>
        <Pressable accessibilityRole="button" style={styles.button}
          onPress={() => router.replace({ pathname: '/product', params: { barcode: fixBarcode, meal: params.meal ?? '', mode: params.mode ?? '' } })}>
          <Text style={styles.buttonText}>Open the product</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.root}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back" style={styles.back}
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/today'))}>
            <Text style={styles.backText}>‹</Text>
          </Pressable>
          <Text style={styles.h2} accessibilityRole="header">{original ? 'Correct the values' : 'Add a product'}</Text>
        </View>

        <ScrollView contentContainerStyle={{ gap: 14, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
          <View style={[styles.card, shadow]}>
            <Text style={styles.label}>Product</Text>
            <TextInput value={name} onChangeText={setName} placeholder={nl ? 'Name, e.g. Porridge Zimtiger Apfel' : 'Name, e.g. Porridge oats, cinnamon'} placeholderTextColor={colors.muted}
              accessibilityLabel="Product name" style={styles.input} />
            <TextInput value={brand} onChangeText={setBrand} placeholder="Brand (optional), e.g. 3Bears" placeholderTextColor={colors.muted}
              accessibilityLabel="Brand" style={styles.input} />
            {original ? (
              <Text style={styles.meta}>Check each value against the nutrition table on the package. Your version replaces the database values for this barcode, only for you.</Text>
            ) : null}
            {params.barcode && /^\d{8,14}$/.test(params.barcode) ? (
              <Text style={styles.meta}>Barcode {params.barcode} — scanning it next time finds this product.</Text>
            ) : null}
          </View>

          <View style={[styles.card, shadow]}>
            <Text style={styles.label}>The label shows values per</Text>
            <View style={styles.wrap}>
              {(['g', 'ml'] as const).map((u) => (
                <Pressable key={u} accessibilityRole="button" accessibilityState={{ selected: unit === u }} onPress={() => setUnit(u)}
                  style={[styles.chip, unit === u && styles.chipOn]}>
                  <Text style={[styles.chipText, unit === u && styles.chipTextOn]}>100 {u}</Text>
                </Pressable>
              ))}
            </View>

            {FIELDS.map((f) => {
              const bad = values[f.key].trim() !== '' && parse(values[f.key]) === null;
              const notes = unusual.filter((w) => w.key === f.key);
              return (
                <View key={f.key} style={{ gap: 6 }}>
                  <View style={styles.fieldRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.fieldLabel}>{f.key === 'salt' && sodium ? 'Sodium' : f.label}</Text>
                      <Text style={styles.meta}>
                        {f.key === 'salt' && sodium ? (nl ? 'Natrium · in grams, not mg' : 'in grams, not mg') : nl ? f.hintNl : f.hint}
                      </Text>
                    </View>
                    <TextInput value={values[f.key]} onChangeText={(t) => setValues({ ...values, [f.key]: t })} keyboardType="decimal-pad"
                      placeholder="–" placeholderTextColor={colors.muted} accessibilityLabel={`${f.key === 'salt' && sodium ? 'Sodium' : f.label} per 100 ${unit}`}
                      style={[styles.num, (bad || notes.length > 0) && { borderColor: colors.warn }]} />
                    <Text style={styles.unit}>{f.unit}</Text>
                  </View>
                  {notes.map((w) => (
                    <Text key={w.text} style={styles.warnText}>{w.text}</Text>
                  ))}
                  {f.key === 'potassium' && keepEstimate ? (
                    <Text style={styles.meta}>≈ Estimate from “{original?.estimated?.potassium}”. Leave it as it is to keep the estimate, or type the value from the label.</Text>
                  ) : null}
                </View>
              );
            })}
            <View style={styles.switchRow}>
              <Text style={[styles.meta, { flex: 1 }]}>The label shows sodium{nl ? ' (natrium)' : ''} instead of salt. MediPlate converts it: salt = sodium × 2.5.</Text>
              <Switch value={sodium} onValueChange={setSodium} trackColor={{ true: colors.primary, false: colors.line }}
                accessibilityLabel="Label shows sodium instead of salt" />
            </View>
            <Text style={styles.meta}>Leave a field empty if it is not on the label. Empty means “unknown”, never 0.</Text>
            {unusual.length ? (
              <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: confirmed }} onPress={() => setConfirmedKey(confirmed ? '' : unusualKey)}
                style={styles.confirm}>
                <View style={[styles.box, confirmed && styles.boxOn]}>{confirmed ? <Text style={styles.boxTick}>✓</Text> : null}</View>
                <Text style={styles.confirmText}>I checked: the values marked above are on the label exactly like this.</Text>
              </Pressable>
            ) : null}
          </View>

          <View style={[styles.card, shadow]}>
            <Text style={styles.label}>Gluten (see the allergens in bold on the label)</Text>
            <View style={styles.wrap}>
              {([['Contains gluten', true], ['Gluten-free', false], ['Not sure', null]] as const).map(([l, v]) => (
                <Pressable key={l} accessibilityRole="button" accessibilityState={{ selected: gluten === v }} onPress={() => setGluten(v)}
                  style={[styles.chip, gluten === v && styles.chipOn]}>
                  <Text style={[styles.chipText, gluten === v && styles.chipTextOn]}>{l}</Text>
                </Pressable>
              ))}
            </View>
            {original?.glutenTraces ? (
              <Text style={styles.meta}>Open Food Facts also lists gluten as a possible trace (“may contain”). ‘May contain gluten’ keeps being shown unless you choose ‘Contains gluten’.</Text>
            ) : null}
            <Text style={styles.label}>Portion on the package (optional)</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <TextInput value={serving} onChangeText={setServing} keyboardType="decimal-pad" placeholder="e.g. 60" placeholderTextColor={colors.muted}
                accessibilityLabel={`Portion size in ${unit}`} style={[styles.num, { width: 100 }]} />
              <Text style={styles.unit}>{unit}</Text>
            </View>
          </View>
        </ScrollView>

        <View style={styles.footer}>
          <Pressable accessibilityRole="button" disabled={!canSave} style={[styles.button, !canSave && { opacity: 0.5 }]} onPress={save}>
            <Text style={styles.buttonText}>
              {name.trim().length < 2 ? 'Enter the product name' : badNumber ? 'Check the red fields' : unusual.length && !confirmed ? 'Check the unusual values' : 'Save product'}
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
  card: { backgroundColor: colors.surface, borderRadius: 18, padding: 16, gap: 10 },
  label: { fontSize: 13, fontWeight: '600', color: colors.muted },
  meta: { fontSize: 12, lineHeight: 17, color: colors.muted },
  input: { height: 50, borderRadius: 12, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.surfaceSoft, paddingHorizontal: 14, fontSize: 16, color: colors.ink },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { height: 40, paddingHorizontal: 14, borderRadius: 20, backgroundColor: colors.bg, justifyContent: 'center' },
  chipOn: { backgroundColor: colors.primary },
  chipText: { fontSize: 14, fontWeight: '600', color: colors.primaryDark },
  chipTextOn: { color: '#fff' },
  fieldRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#EDF3FA' },
  fieldLabel: { fontSize: 15, fontWeight: '600', color: colors.ink },
  num: { width: 86, height: 46, borderRadius: 10, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.surfaceSoft, textAlign: 'center', fontSize: 16, fontWeight: '600', color: colors.ink },
  unit: { fontSize: 13, color: colors.muted, width: 24 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#EDF3FA' },
  warnText: { fontSize: 12, lineHeight: 17, color: colors.warnText },
  confirm: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#FFF6EE', borderRadius: 12, padding: 12, borderWidth: 1.5, borderColor: '#F2C9A8' },
  confirmText: { flex: 1, fontSize: 13, lineHeight: 18, color: colors.ink },
  note: { fontSize: 15, lineHeight: 21, color: colors.ink },
  box: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: colors.warn, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: colors.warn },
  boxTick: { color: '#fff', fontSize: 15, fontWeight: '700' },
  footer: { paddingVertical: 12 },
  button: { height: 56, borderRadius: radius.md, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
});
