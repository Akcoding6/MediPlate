import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PotassiumEstimate } from '../components/PotassiumEstimate';
import { Thumb } from '../components/Thumb';
import { confirmDestructive } from '../lib/confirm';
import { amountFor, fmt, fmtTarget } from '../lib/goals';
import { addEntry, Meal, MEALS, productCache } from '../lib/log';
import { allMyFoods, deleteMyFood, myFoodByBarcode, saveMyFood, useMyFoods } from '../lib/myfoods';
import { genericById, genericSourceFull, genericSourceName } from '../lib/nevo';
import { brandLabel, getByBarcode, isGeneric, Product, suspiciousValues } from '../lib/openfoodfacts';
import { addMyPortion, packagePortion, Portion, portionText, removeMyPortion, usePortions } from '../lib/portions';
import { addToDraft } from '../lib/recipes';
import { activeGoals, targetOf, useSettings } from '../lib/settings';
import { findSwaps, Swap } from '../lib/swaps';
import { colors, radius, shadow } from '../lib/theme';
import { regionInfo } from '../lib/region';

function defaultMeal(): Meal {
  const h = new Date().getHours();
  return h < 11 ? 'breakfast' : h < 15 ? 'lunch' : h < 21 ? 'dinner' : 'snack';
}

// The package portion in g / ml, parsed like the package portion chip ("1 glass (250ml)" -> 250, not 1).
const servingOf = (p: Product | undefined) => (p ? packagePortion(p)?.grams ?? null : null);
const defaultGrams = (p: Product | undefined) => String(servingOf(p) ?? (p?.unit === 'ml' ? 250 : 30));

// The user's own version of a product (corrected values, potassium estimate) wins over the cached copy.
function readProduct(barcode: string | undefined): Product | undefined {
  return barcode ? (allMyFoods().find((m) => m.barcode === barcode) ?? productCache.get(barcode)) : undefined;
}

export default function ProductScreen() {
  const { barcode, meal: mealParam, mode = '' } = useLocalSearchParams<{ barcode: string; meal?: string; mode?: string }>();
  const forRecipe = mode === 'recipe';
  const [, setVersion] = useState(0); // re-render after the product is changed here (potassium estimate)
  useMyFoods(); // re-render when the user's own products change (a correction saved, a version deleted)
  const [reload, setReload] = useState(0); // look the product up again ("Try again", "Delete my version")
  const p = readProduct(barcode);
  // Not in the cache (web reload, opened from a link): look it up (own products, Open Food Facts, or a generic food).
  const lookupKey = `${barcode}|${reload}`;
  const [lookup, setLookup] = useState<{ key: string; status: 'notfound' | 'error' } | null>(null);
  const canLookUp = !!barcode;
  const status = !canLookUp ? 'notfound' : lookup?.key === lookupKey ? lookup.status : 'loading';
  const { settings } = useSettings();
  const mainGoal = activeGoals(settings)[0];
  const unit = p?.unit ?? 'g';
  const serving = servingOf(p);
  const [grams, setGrams] = useState(defaultGrams(p));
  const [meal, setMeal] = useState<Meal>(
    MEALS.some((m) => m.id === mealParam) ? (mealParam as Meal) : defaultMeal(),
  );
  const [swapResult, setSwapResult] = useState<{ key: string; list: Swap[] } | null>(null);
  // includes the values the swaps are compared on, so a correction or estimate made here looks again
  const swapKey = p ? `${p.barcode}|${mainGoal.id}|${mainGoal.per100(p)}|${p.containsGluten}|${!!p.glutenTraces}` : '';
  const swaps = swapResult?.key === swapKey ? swapResult.list : null; // null = still looking
  const portions = usePortions(p);
  // selected portion key ("label|grams"); undefined = pick the first portion automatically; null = grams
  const [sel, setSel] = useState<string | null | undefined>(undefined);
  const [count, setCount] = useState(1);
  const [form, setForm] = useState<{ label: string; grams: string } | null>(null);
  const keyOf = (x: Portion) => `${x.label}|${x.grams}`;
  const selKey = sel === undefined ? (portions[0] ? keyOf(portions[0]) : null) : sel;
  const portion = portions.find((x) => keyOf(x) === selKey) ?? null;

  useEffect(() => {
    let alive = true;
    if (p) {
      findSwaps(p, mainGoal)
        .then((list) => alive && setSwapResult({ key: swapKey, list }))
        .catch(() => alive && setSwapResult({ key: swapKey, list: [] }));
    }
    return () => {
      alive = false;
    };
  }, [swapKey]); // eslint-disable-line react-hooks/exhaustive-deps -- p and mainGoal are captured by swapKey

  useEffect(() => {
    if (!canLookUp || readProduct(barcode)) return;
    let alive = true;
    (async () => {
      const mine = await myFoodByBarcode(barcode);
      const generic = /^(cofid|nevo)-/.test(barcode);
      const off = mine ? null : generic ? await genericById(barcode) : /^\d{8,14}$/.test(barcode) ? await getByBarcode(barcode) : null;
      const found = mine ?? (off ? (allMyFoods().find((m) => m.barcode === off.barcode) ?? off) : null);
      if (!alive) return;
      if (!found) {
        setLookup({ key: lookupKey, status: 'notfound' });
        return;
      }
      productCache.set(barcode, found);
      setGrams(defaultGrams(found));
      setVersion((n) => n + 1);
    })().catch(() => {
      if (alive) setLookup({ key: lookupKey, status: 'error' });
    });
    return () => {
      alive = false;
    };
  }, [lookupKey]); // eslint-disable-line react-hooks/exhaustive-deps -- barcode and reload are captured by lookupKey

  // after a web reload there is no history to go back to
  // the navigation object can be asked during render; router.canGoBack() throws before the first render (web reload)
  const navigation = useNavigation();
  const goBack = () => (router.canGoBack() ? router.back() : router.replace('/today'));

  function openSwap(x: Product) {
    productCache.set(x.barcode, allMyFoods().find((m) => m.barcode === x.barcode) ?? x);
    router.push({ pathname: '/product', params: { barcode: x.barcode, meal, mode } });
  }

  if (!p) {
    return (
      <SafeAreaView style={[styles.root, { padding: 20, gap: 12 }]}>
        {status === 'loading' ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <ActivityIndicator color={colors.primary} />
            <Text style={styles.meta}>Loading the product…</Text>
          </View>
        ) : status === 'error' ? (
          <>
            <Text style={styles.h2}>Could not load this product</Text>
            <Text style={styles.meta}>Check your connection and try again in a minute.</Text>
            <Pressable accessibilityRole="button" style={styles.button} onPress={() => setReload((n) => n + 1)}>
              <Text style={styles.buttonText}>Try again</Text>
            </Pressable>
          </>
        ) : (
          <>
            <Text style={styles.h2}>Product not found</Text>
            {/^\d{8,14}$/.test(barcode ?? '') ? <Text style={styles.meta}>Barcode {barcode} is not in Open Food Facts.</Text> : null}
          </>
        )}
        <Pressable accessibilityRole="button" style={[styles.button, status !== 'notfound' && styles.buttonSoft]} onPress={goBack}>
          <Text style={[styles.buttonText, status !== 'notfound' && styles.buttonSoftText]}>{navigation.canGoBack() ? 'Back to search' : 'Go to Today'}</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  const g = portion ? Math.round(portion.grams * count * 10) / 10 : parseFloat(grams.replace(',', '.'));
  const valid = Number.isFinite(g) && g > 0;

  function choosePortion(x: Portion | null) {
    setSel(x ? keyOf(x) : null);
    setCount(1);
    if (!x && valid) setGrams(String(g));
  }

  function savePortion() {
    if (!form || !p) return;
    const label = form.label.trim().toLowerCase();
    const n = parseFloat(form.grams.replace(',', '.'));
    if (!label || !Number.isFinite(n) || n <= 0) return;
    addMyPortion(p.barcode, label, n);
    setSel(`${label}|${n}`);
    setCount(1);
    setForm(null);
  }
  const suspicious = suspiciousValues(p);
  const showPotassium = !isGeneric(p) && activeGoals(settings).some((g) => g.id === 'kidney') && (p.per100.potassiumMg === null || !!p.estimated?.potassium);
  // saved as the user's own version of this product, so search, scan and sync use it too
  const updateProduct = (x: Product) => {
    saveMyFood(x);
    productCache.set(x.barcode, x);
    setVersion((n) => n + 1);
  };
  const correct = () => {
    productCache.set(p.barcode, p); // the correction form starts from the values shown here (the user's own version)
    router.push({ pathname: '/addproduct', params: { barcode: p.barcode, fix: '1', meal, mode: mode ?? '' } });
  };
  // the user's own version (added, corrected or with a potassium estimate) can be deleted again
  const myVersion = allMyFoods().some((m) => m.barcode === p.barcode);
  // not a 'user-…' id: Open Food Facts may have this product, but not always (the user may have added it
  // because it was not found), so the wording does not promise database values
  const realBarcode = /^\d{8,14}$/.test(p.barcode);
  function deleteMine() {
    if (!p) return;
    const code = p.barcode;
    confirmDestructive(
      realBarcode ? 'Delete my version?' : 'Delete this product?',
      realBarcode
        ? 'Your own values for this product are deleted. If Open Food Facts has this product, its values are shown again. Items already in your diary keep the values they were logged with.'
        : 'This product is deleted from your own products. Items already in your diary keep the values they were logged with.',
      realBarcode ? 'Delete my version' : 'Delete',
      () => {
        deleteMyFood(code);
        productCache.delete(code);
        if (barcode) productCache.delete(barcode);
        setSel(undefined);
        setCount(1);
        setReload((n) => n + 1);
        if (!realBarcode) goBack();
      },
    );
  }
  const header = isGeneric(p)
    ? `Generic food · ${genericSourceName(p.source as 'nevo' | 'cofid')}`
    : [p.source === 'user' ? `★ Added by you${p.brand ? ` · ${p.brand}` : ''}` : brandLabel(p), p.barcode.startsWith('user-') ? '' : p.barcode]
        .filter(Boolean)
        .join(' · ');
  // gluten: only 'Contains gluten' / 'May contain gluten' (traces) / unknown / not in the allergen list.
  // 'Gluten-free' is a label claim; for packaged products the data only shows that gluten is not in the allergen list.
  const glutenTrace = p.containsGluten !== true && !!p.glutenTraces;
  const glutenText =
    p.containsGluten === true ? 'Contains gluten'
      : glutenTrace ? 'May contain gluten'
      : p.containsGluten === null ? 'unknown'
      : isGeneric(p) ? 'Gluten-free'
      : 'No gluten in the allergen list';
  const impacts = activeGoals(settings).map((goal) => {
    const v = valid ? amountFor(goal, p, g) : null;
    const target = targetOf(goal, settings);
    const pct = v === null || goal.direction === 'avoid' || !target ? null : Math.round((v / target) * 100);
    return { goal, v, target, pct };
  });
  // swap line: with 0 in this product a percentage means nothing ('100% more fibre'), so it is left out
  const swapWord = mainGoal.direction === 'min' ? 'more' : 'less';
  const swapText = (diffPct: number) =>
    mainGoal.direction === 'avoid'
      ? 'No gluten in the allergen list'
      : mainGoal.per100(p) === 0
        ? `${swapWord === 'more' ? 'More' : 'Less'} ${mainGoal.nutrient.toLowerCase()}`
        : `${diffPct}% ${swapWord} ${mainGoal.nutrient.toLowerCase()}`;
  // [placeholder] quick amounts: glass / can / bottle for drinks
  const presets = unit === 'ml' ? [200, 250, 330, 500] : [25, 50, 100];
  const chips = Array.from(new Set([serving, ...presets].filter((x): x is number => !!x)));

  function add() {
    // read again: the product may have been corrected while this screen was in the background
    const cur = readProduct(barcode) ?? p;
    if (!valid || !cur) return;
    if (forRecipe) {
      addToDraft(cur, g);
      router.dismissTo('/recipes/edit');
      return;
    }
    addEntry({ meal, grams: g, product: cur, portion: portion ? { label: portion.label, count } : undefined });
    router.dismissTo('/today');
  }

  return (
    <SafeAreaView style={styles.root} edges={['bottom']}>
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        <View style={styles.hero}>
          <View style={styles.heroCircle} />
          {p.imageUrl ? (
            <Image source={{ uri: p.imageUrl }} style={styles.heroImg} resizeMode="contain" accessibilityLabel={`Photo of ${p.name}`} />
          ) : (
            <Text style={styles.meta}>No photo yet</Text>
          )}
          <SafeAreaView edges={['top']} style={styles.backWrap}>
            <Pressable accessibilityRole="button" accessibilityLabel="Back" style={[styles.back, shadow]} onPress={goBack}>
              <Text style={styles.backText}>‹</Text>
            </Pressable>
          </SafeAreaView>
        </View>

        <View style={styles.body}>
          <View style={{ gap: 4 }}>
            <Text style={styles.meta}>{header}</Text>
            <Text style={styles.h2}>{p.name}</Text>
          </View>

          <View style={[styles.card, shadow]}>
            <Text style={styles.label}>This portion</Text>
            {impacts.map(({ goal, v, target, pct }, i) => (
              <View key={goal.id} style={[{ gap: 8 }, i > 0 && styles.impactDivider]}>
                <View style={styles.rowBetween}>
                  <Text style={[i === 0 ? styles.big : styles.mid, { flexShrink: 1 }, goal.direction === 'avoid' && glutenTrace && { color: colors.warnText }]}>
                    {goal.direction === 'avoid' ? glutenText : v === null ? 'unknown' : `${goal.id === 'kidney' && p.estimated?.potassium ? '≈ ' : ''}${fmt(goal, v, true)}`}
                  </Text>
                  <Text style={styles.meta}>{goal.nutrient.toLowerCase()}</Text>
                </View>
                {pct !== null ? (
                  <>
                    <View style={styles.track}>
                      <View style={[styles.fill, { width: `${Math.min(100, pct)}%`, backgroundColor: goal.direction === 'max' && pct >= 15 ? colors.warn : colors.primary }]} />
                    </View>
                    <Text style={styles.meta}>
                      {pct}% of your daily {goal.direction === 'min' ? 'goal' : 'target'} of {fmtTarget(goal, target)}
                    </Text>
                  </>
                ) : goal.direction === 'avoid' ? (
                  glutenTrace ? (
                    <Text style={styles.warnText}>Gluten is listed as a possible trace (“may contain gluten”). Check the label.</Text>
                  ) : p.containsGluten === null ? (
                    <Text style={styles.warnText}>No allergen information for this product. Check the label.</Text>
                  ) : isGeneric(p) ? (
                    <Text style={styles.meta}>
                      Estimated from the type of food: {genericSourceName(p.source as 'nevo' | 'cofid')} has no allergen data. {p.containsGluten ? '' : 'Packaged versions can still contain gluten, so check the label.'}
                    </Text>
                  ) : p.containsGluten ? null : (
                    <Text style={styles.meta}>Based on the allergen list only. Check the label for “may contain” warnings.</Text>
                  )
                ) : v === null ? (
                  <Text style={styles.warnText}>{`The ${goal.nutrient.toLowerCase()} value is unknown. It will be logged but not counted.`}</Text>
                ) : null}
              </View>
            ))}
          </View>

          {showPotassium ? <PotassiumEstimate key={p.barcode} product={p} onChange={updateProduct} /> : null}

          {p.source === 'openfoodfacts' && suspicious.length ? (
            <View style={styles.suspect}>
              <Text style={styles.suspectTitle}>These values look wrong</Text>
              <Text style={styles.meta}>
                {suspicious.map((x) => (x === 'salt'
                  ? 'The salt value is unusually low for this kind of product.'
                  : 'The energy (kcal) does not match the carbohydrate, protein and fat values.')).join(' ')} Open Food Facts is filled in by volunteers, so this may be a typing error. Compare it with the label on the package.
              </Text>
              <Pressable accessibilityRole="button" hitSlop={6} onPress={correct}>
                <Text style={styles.fixLink}>Correct the values from the label</Text>
              </Pressable>
            </View>
          ) : null}

          {swaps === null ? (
            <View style={[styles.swapCard, { flexDirection: 'row', alignItems: 'center', gap: 10 }]}>
              <ActivityIndicator color={colors.primary} />
              <Text style={styles.meta}>Looking for a better swap…</Text>
            </View>
          ) : swaps.length ? (
            <View style={styles.swapCard}>
              <Text style={styles.swapKicker}>BETTER SWAP</Text>
              {swaps.map(({ product: x, diffPct }) => (
                <Pressable key={x.barcode} accessibilityRole="button" accessibilityLabel={`Open ${x.name}`}
                  style={({ pressed }) => [styles.swapRow, pressed && { opacity: 0.6 }]} onPress={() => openSwap(x)}>
                  <Thumb uri={x.imageUrl} size={48} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.swapName} numberOfLines={2}>{x.name}</Text>
                    <Text style={styles.meta} numberOfLines={1}>{x.brand || 'Unknown brand'}</Text>
                    <Text style={styles.swapDiff}>{swapText(diffPct)}</Text>
                  </View>
                  <Text style={styles.chev}>›</Text>
                </Pressable>
              ))}
              <Text style={styles.source}>Similar products sold in the {regionInfo().name} (Open Food Facts).</Text>
            </View>
          ) : null}

          <View style={[styles.card, shadow]}>
            <Text style={styles.label}>How much?</Text>
            <View style={styles.wrap}>
              {portions.map((x) => {
                const on = portion && keyOf(x) === keyOf(portion);
                return (
                  <Pressable key={keyOf(x)} accessibilityRole="button" accessibilityState={{ selected: !!on }} onPress={() => choosePortion(x)}
                    style={[styles.chip, on && styles.chipOn]}>
                    <Text style={[styles.chipText, on && styles.chipTextOn]}>
                      {x.source === 'mine' ? '★ ' : ''}{x.label} · {x.grams} {unit}
                    </Text>
                  </Pressable>
                );
              })}
              <Pressable accessibilityRole="button" accessibilityState={{ selected: !portion }} onPress={() => choosePortion(null)}
                style={[styles.chip, !portion && styles.chipOn]}>
                <Text style={[styles.chipText, !portion && styles.chipTextOn]}>{unit === 'ml' ? 'In millilitres' : 'In grams'}</Text>
              </Pressable>
            </View>

            {portion ? (
              <View style={styles.stepper}>
                <Pressable accessibilityRole="button" accessibilityLabel="Less" disabled={count <= 0.5}
                  style={[styles.stepBtn, count <= 0.5 && { opacity: 0.4 }]} onPress={() => setCount((c) => Math.max(0.5, c - 0.5))}>
                  <Text style={styles.stepText}>−</Text>
                </Pressable>
                <View style={{ flex: 1, alignItems: 'center' }}>
                  <Text style={styles.stepValue}>{portionText(count, portion.label)}</Text>
                  <Text style={styles.meta}>= {g} {unit}</Text>
                </View>
                <Pressable accessibilityRole="button" accessibilityLabel="More" style={styles.stepBtn} onPress={() => setCount((c) => c + 0.5)}>
                  <Text style={styles.stepText}>+</Text>
                </Pressable>
              </View>
            ) : (
              <>
                <View style={styles.wrap}>
                  {chips.map((c) => (
                    <Pressable key={c} accessibilityRole="button" accessibilityState={{ selected: String(c) === grams }} onPress={() => setGrams(String(c))}
                      style={[styles.chip, String(c) === grams && styles.chipOn]}>
                      <Text style={[styles.chipText, String(c) === grams && styles.chipTextOn]}>{c} {unit}</Text>
                    </Pressable>
                  ))}
                </View>
                <TextInput value={grams} onChangeText={setGrams} keyboardType="decimal-pad" accessibilityLabel={unit === 'ml' ? 'Amount in millilitres' : 'Amount in grams'} style={styles.input} />
              </>
            )}

            {form ? (
              <View style={styles.form}>
                <Text style={styles.label}>Save a portion for this product</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TextInput value={form.label} onChangeText={(t) => setForm({ ...form, label: t })} placeholder="Name, e.g. slice"
                    placeholderTextColor={colors.muted} accessibilityLabel="Portion name" style={[styles.input, { flex: 1 }]} autoFocus />
                  <TextInput value={form.grams} onChangeText={(t) => setForm({ ...form, grams: t })} keyboardType="decimal-pad"
                    accessibilityLabel={`Portion size in ${unit}`} style={[styles.input, { width: 80, textAlign: 'center' }]} />
                  <Text style={[styles.meta, { alignSelf: 'center' }]}>{unit}</Text>
                </View>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Pressable accessibilityRole="button" style={[styles.smallBtn, { backgroundColor: colors.bg }]} onPress={() => setForm(null)}>
                    <Text style={[styles.smallBtnText, { color: colors.primaryDark }]}>Cancel</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" style={styles.smallBtn} onPress={savePortion}>
                    <Text style={styles.smallBtnText}>Save portion</Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setForm({ label: '', grams: valid ? String(g) : '' })}>
                  <Text style={styles.link}>+ Save my own portion</Text>
                </Pressable>
                {portion?.source === 'mine' ? (
                  <Pressable accessibilityRole="button" hitSlop={8} onPress={() => { removeMyPortion(p.barcode, portion.label); setSel(null); }}>
                    <Text style={[styles.link, { color: colors.warnText }]}>Remove “{portion.label}”</Text>
                  </Pressable>
                ) : null}
              </View>
            )}
            {portion?.source === 'typical' ? (
              <Text style={styles.source}>Typical portion [placeholder]. Weigh it once and save your own portion for more accuracy.</Text>
            ) : null}
            {!forRecipe ? (
              <>
                <Text style={styles.label}>Meal</Text>
                <View style={styles.wrap}>
                  {MEALS.map((m) => (
                    <Pressable key={m.id} accessibilityRole="button" accessibilityState={{ selected: meal === m.id }} onPress={() => setMeal(m.id)}
                      style={[styles.chip, meal === m.id && styles.chipOn]}>
                      <Text style={[styles.chipText, meal === m.id && styles.chipTextOn]}>{m.label}</Text>
                    </Pressable>
                  ))}
                </View>
              </>
            ) : null}
          </View>

          <View style={[styles.card, shadow]}>
            <Text style={styles.label}>Per 100 {unit}</Text>
            {[
              ['Energy', p.per100.energyKcal ?? null, 'kcal'],
              ['Salt', p.per100.saltG, 'g'],
              ['Saturated fat', p.per100.satFatG, 'g'],
              ['Carbohydrates', p.per100.carbsG, 'g'],
              ['Sugars', p.per100.sugarsG, 'g'],
              ['Fibre', p.per100.fiberG, 'g'],
              ['Protein', p.per100.proteinG ?? null, 'g'],
            ].map(([k, v, u]) => (
              <View key={k as string} style={styles.rowBetween}>
                <Text style={styles.rowText}>{k}</Text>
                <Text style={styles.rowValue}>{v === null ? 'unknown' : u === 'kcal' ? `${Math.round(v as number)} kcal` : `${(v as number).toFixed(2)} ${u}`}</Text>
              </View>
            ))}
            <Text style={styles.source}>{p.source === 'user' ? 'Source: added or corrected by you from the label' : isGeneric(p) ? `Source: ${genericSourceFull(p.source as 'nevo' | 'cofid')} · average values per 100 g` : 'Source: Open Food Facts'}</Text>
            {!isGeneric(p) ? (
              <Pressable accessibilityRole="button" hitSlop={6} onPress={correct}>
                <Text style={styles.fixLink}>Values not right? Correct them</Text>
              </Pressable>
            ) : null}
            {myVersion ? (
              <Pressable accessibilityRole="button" hitSlop={6} onPress={deleteMine}>
                <Text style={[styles.fixLink, { color: colors.warnText }]}>Delete my version</Text>
              </Pressable>
            ) : null}
          </View>

          <Pressable accessibilityRole="button" disabled={!valid} style={[styles.button, !valid && { opacity: 0.5 }]} onPress={add}>
            <Text style={styles.buttonText}>{forRecipe ? 'Add to meal recipe' : `Add to ${MEALS.find((m) => m.id === meal)!.label.toLowerCase()}`}</Text>
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  suspect: { backgroundColor: '#FFF6EE', borderRadius: 16, padding: 14, gap: 6, borderWidth: 1.5, borderColor: '#F2C9A8' },
  suspectTitle: { fontSize: 15, fontWeight: '700', color: colors.warnText },
  fixLink: { fontSize: 15, fontWeight: '700', color: colors.primary, paddingTop: 6 },
  root: { flex: 1, backgroundColor: colors.bg },
  hero: { height: 310, paddingTop: 50, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  heroCircle: { position: 'absolute', width: 230, height: 230, borderRadius: 115, backgroundColor: colors.bg },
  heroImg: { width: 170, height: 170 },
  backWrap: { position: 'absolute', top: 0, left: 16 },
  back: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  backText: { fontSize: 28, color: colors.ink, marginTop: -4 },
  body: { padding: 20, gap: 14, marginTop: -18, backgroundColor: colors.bg, borderTopLeftRadius: 22, borderTopRightRadius: 22 },
  h2: { fontSize: 24, fontWeight: '700', color: colors.ink },
  meta: { fontSize: 13, color: colors.muted },
  card: { backgroundColor: colors.surface, borderRadius: 18, padding: 16, gap: 10 },
  label: { fontSize: 13, fontWeight: '600', color: colors.muted },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  big: { fontSize: 30, fontWeight: '700', color: colors.ink },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.surfaceSoft, borderRadius: 14, padding: 8 },
  stepBtn: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  stepText: { fontSize: 26, color: '#fff', marginTop: -2 },
  stepValue: { fontSize: 20, fontWeight: '700', color: colors.ink },
  form: { gap: 10, backgroundColor: colors.surfaceSoft, borderRadius: 14, padding: 12 },
  smallBtn: { flex: 1, height: 44, borderRadius: 12, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  smallBtnText: { fontSize: 15, fontWeight: '600', color: '#fff' },
  link: { fontSize: 14, fontWeight: '600', color: colors.primary, paddingVertical: 4 },
  swapCard: { backgroundColor: colors.surface, borderRadius: 18, padding: 16, gap: 6, borderWidth: 1.5, borderColor: '#9CC8F2' },
  swapKicker: { fontSize: 12, fontWeight: '700', color: colors.primary, letterSpacing: 0.8 },
  swapRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, borderTopWidth: 1, borderTopColor: '#EDF3FA' },
  swapName: { fontSize: 14, fontWeight: '600', color: colors.ink },
  swapDiff: { fontSize: 13, fontWeight: '700', color: colors.primaryDark },
  chev: { fontSize: 24, color: colors.primary },
  mid: { fontSize: 20, fontWeight: '700', color: colors.ink },
  impactDivider: { borderTopWidth: 1, borderTopColor: '#EDF3FA', paddingTop: 12 },
  track: { height: 8, borderRadius: 4, backgroundColor: colors.tint, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4 },
  warnText: { fontSize: 13, lineHeight: 19, color: colors.warnText },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { height: 40, paddingHorizontal: 14, borderRadius: 20, backgroundColor: colors.bg, justifyContent: 'center' },
  chipOn: { backgroundColor: colors.primary },
  chipText: { fontSize: 14, fontWeight: '600', color: colors.primaryDark },
  chipTextOn: { color: '#fff' },
  input: { height: 48, borderRadius: 12, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.surfaceSoft, paddingHorizontal: 14, fontSize: 16, color: colors.ink },
  rowText: { fontSize: 14, color: colors.ink },
  rowValue: { fontSize: 14, fontWeight: '600', color: colors.ink },
  source: { fontSize: 11, color: colors.muted },
  button: { height: 56, borderRadius: radius.md, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  buttonSoft: { backgroundColor: colors.surface },
  buttonSoftText: { color: colors.primaryDark },
});
