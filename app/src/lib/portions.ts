import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { cloud } from './cloud';
import { Product } from './openfoodfacts';
import { getRegion } from './region';

// A named portion, e.g. "slice" = 35 g. Amount logged = count x grams.
// plural = English plural for labels that don't just take an 's' ("splashes in tea").
export type Portion = { label: string; grams: number; source: 'package' | 'typical' | 'mine'; plural?: string };
type Typical = { label: string; grams: number; plural?: string };

// [placeholder] typical portions per Open Food Facts category, to be reviewed by a doctor.
// Base list = Dutch (Voedingscentrum "standaardporties"); TYPICAL_UK below overrides it for UK
// users. Most specific category wins.
const TYPICAL: Record<string, Typical[]> = {
  'en:breads': [{ label: 'slice', grams: 35 }],
  'en:sliced-breads': [{ label: 'slice', grams: 35 }],
  'en:crispbreads': [{ label: 'cracker', grams: 10 }],
  'en:rusks': [{ label: 'rusk', grams: 10 }],
  'en:gingerbreads': [{ label: 'slice', grams: 27 }],
  'en:cheeses': [{ label: 'slice', grams: 20 }],
  'en:chocolate-sprinkles': [{ label: 'sandwich topping', grams: 15, plural: 'sandwich toppings' }],
  'en:sprinkles': [{ label: 'sandwich topping', grams: 15, plural: 'sandwich toppings' }],
  'en:spreads': [{ label: 'sandwich spread', grams: 15, plural: 'sandwich spreads' }],
  'en:peanut-butters': [{ label: 'sandwich spread', grams: 15, plural: 'sandwich spreads' }],
  'en:jams': [{ label: 'sandwich spread', grams: 15, plural: 'sandwich spreads' }],
  'en:butters': [{ label: 'thin layer', grams: 5, plural: 'thin layers' }],
  'en:margarines': [{ label: 'thin layer', grams: 5, plural: 'thin layers' }],
  'en:sliced-meats': [{ label: 'slice', grams: 15 }],
  'en:hams': [{ label: 'slice', grams: 15 }],
  'en:biscuits': [{ label: 'biscuit', grams: 10 }],
  'en:cookies': [{ label: 'cookie', grams: 12 }],
  'en:breakfast-cereals': [{ label: 'bowl', grams: 40 }],
  'en:mueslis': [{ label: 'bowl', grams: 40 }],
  'en:yogurts': [{ label: 'bowl', grams: 150 }],
  'en:quarks': [{ label: 'bowl', grams: 150 }],
  'en:milks': [{ label: 'glass', grams: 200 }],
  'en:beverages': [{ label: 'glass', grams: 200 }],
  'en:carbonated-drinks': [{ label: 'glass', grams: 200 }, { label: 'can', grams: 330 }],
  'en:fruit-juices': [{ label: 'glass', grams: 200 }],
  'en:coffees': [{ label: 'cup', grams: 125 }],
  'en:teas': [{ label: 'cup', grams: 150 }],
  'en:eggs': [{ label: 'egg', grams: 55 }],
  'en:bananas': [{ label: 'banana', grams: 120 }],
  'en:apples': [{ label: 'apple', grams: 135 }],
  'en:soups': [{ label: 'bowl', grams: 250 }],
  'en:pastas': [{ label: 'dinner portion (dry)', grams: 75, plural: 'dinner portions (dry)' }],
  'en:rices': [{ label: 'dinner portion (dry)', grams: 70, plural: 'dinner portions (dry)' }],
  'en:chips-and-fries': [{ label: 'small bag', grams: 25, plural: 'small bags' }],
  'en:crisps': [{ label: 'small bag', grams: 25, plural: 'small bags' }],
  'en:nuts': [{ label: 'handful', grams: 25 }],
  'en:sauces': [{ label: 'tablespoon', grams: 15 }],
  'en:ketchup': [{ label: 'tablespoon', grams: 15 }],
  'en:mayonnaises': [{ label: 'tablespoon', grams: 15 }],
  // generic foods from NEVO [placeholder]
  'nevo:pears': [{ label: 'pear', grams: 150 }],
  'nevo:oranges': [{ label: 'orange', grams: 150 }],
  'nevo:mandarins': [{ label: 'mandarin', grams: 70 }],
  'nevo:kiwis': [{ label: 'kiwi', grams: 75 }],
  'nevo:potatoes': [{ label: 'potato', grams: 70, plural: 'potatoes' }, { label: 'dinner portion', grams: 200, plural: 'dinner portions' }],
  'nevo:cooked-grains': [{ label: 'dinner portion (cooked)', grams: 180, plural: 'dinner portions (cooked)' }],
  'nevo:vegetables': [{ label: 'serving spoon', grams: 50, plural: 'serving spoons' }, { label: 'dinner portion', grams: 200, plural: 'dinner portions' }],
  'nevo:meat-fish': [{ label: 'dinner portion', grams: 100, plural: 'dinner portions' }],
  // UK generic foods (CoFID) [placeholder]
  'cofid:porridge': [{ label: 'bowl', grams: 200 }],
  'cofid:beans-on-toast': [{ label: 'half a can', grams: 200 }, { label: 'serving spoon', grams: 80, plural: 'serving spoons' }],
};

// "1 reep (55 g)" -> {label: 'reep', grams: 55}; "35 gram" -> {label: 'package portion', grams: 35}
export function packagePortion(p: Product): Portion | null {
  const s = p.servingSize ?? '';
  const m = s.match(/(\d+(?:[.,]\d+)?)\s*(g|gram|grams|ml)\b/i);
  if (!m) return null;
  const grams = parseFloat(m[1].replace(',', '.'));
  if (!grams || grams <= 0) return null;
  const named = s.match(/^\s*(?:1(?:[.,]0)?\s+)?([^\d()]+?)\s*\(/);
  // "Per serving (30g)" -> "serving"; "per bar (45 g)" -> "bar"
  const word = named?.[1]?.trim().toLowerCase().replace(/^per\s+/, '');
  const label = word && !/^(portion|serving|portie|g|ml)$/.test(word) ? word : 'package portion';
  return { label, grams: Math.round(grams * 10) / 10, source: 'package' };
}

// [placeholder] UK portions (British packs and household measures), used before TYPICAL in the UK.
const TYPICAL_UK: Record<string, Typical[]> = {
  'en:breads': [{ label: 'medium slice', grams: 40, plural: 'medium slices' }, { label: 'thick slice', grams: 47, plural: 'thick slices' }],
  'en:sliced-breads': [{ label: 'medium slice', grams: 40, plural: 'medium slices' }, { label: 'thick slice', grams: 47, plural: 'thick slices' }],
  'en:crumpets': [{ label: 'crumpet', grams: 55 }],
  'en:cheeses': [{ label: 'matchbox-size piece', grams: 30, plural: 'matchbox-size pieces' }],
  'en:butters': [{ label: 'thin spread', grams: 7, plural: 'thin spreads' }],
  'en:margarines': [{ label: 'thin spread', grams: 7, plural: 'thin spreads' }],
  'en:spreads': [{ label: 'thin spread', grams: 10, plural: 'thin spreads' }],
  'en:peanut-butters': [{ label: 'heaped teaspoon', grams: 15, plural: 'heaped teaspoons' }],
  'en:jams': [{ label: 'heaped teaspoon', grams: 15, plural: 'heaped teaspoons' }],
  'en:sliced-meats': [{ label: 'slice', grams: 20 }],
  'en:hams': [{ label: 'slice', grams: 20 }],
  'en:bacon': [{ label: 'rasher', grams: 25 }],
  'en:sausages': [{ label: 'sausage', grams: 50 }],
  'en:biscuits': [{ label: 'biscuit', grams: 12 }],
  'en:breakfast-cereals': [{ label: 'bowl', grams: 30 }],
  'en:porridge-oats': [{ label: 'bowl (dry oats)', grams: 40, plural: 'bowls (dry oats)' }],
  'en:yogurts': [{ label: 'pot', grams: 125 }, { label: 'bowl', grams: 150 }],
  'en:milks': [{ label: 'glass', grams: 200 }, { label: 'splash in tea', grams: 30, plural: 'splashes in tea' }],
  'en:teas': [{ label: 'mug', grams: 250 }],
  'en:coffees': [{ label: 'mug', grams: 250 }],
  'en:carbonated-drinks': [{ label: 'can', grams: 330 }, { label: 'glass', grams: 200 }],
  'en:fruit-juices': [{ label: 'small glass', grams: 150, plural: 'small glasses' }],
  'en:baked-beans': [{ label: 'half a can', grams: 200 }],
  'en:soups': [{ label: 'bowl', grams: 300 }],
  'en:crisps': [{ label: 'bag', grams: 25 }],
  'en:chips-and-fries': [{ label: 'bag', grams: 25 }],
  'en:chocolate-bars': [{ label: 'bar', grams: 45 }],
};

// Plurals of the labels above, also for portions logged earlier (Today only stores the label).
const PLURALS: Record<string, string> = { 'package portion': 'package portions' };
for (const list of [...Object.values(TYPICAL), ...Object.values(TYPICAL_UK)]) {
  for (const x of list) if (x.plural) PLURALS[x.label] = x.plural;
}

// A drink measure: wrong for a powder or granules sold in grams (instant coffee, drinking chocolate).
const DRINK = /^(small )?(glass|mug|cup|can)$|^splash\b/;
// Products sold dry and made up with water or milk: a bowl of the dry product is far too much.
const DRIED = /^en:(dried-products-to-be-rehydrated|dried-soups|dehydrated-soups|instant-soups|soup-mixes|milk-powders|powdered-milks)$|powders?$/;

export function typicalPortions(p: Product): Portion[] {
  const uk = getRegion() === 'uk';
  const dried = (p.categories ?? []).some((c) => DRIED.test(c));
  const fits = (x: Typical) =>
    !(DRINK.test(x.label) && ((p.unit ?? 'g') === 'g' || dried)) && !(dried && /^bowl\b/.test(x.label) && !/\(dry\b/.test(x.label));
  for (const cat of [...(p.categories ?? [])].reverse()) {
    const list = ((uk && TYPICAL_UK[cat]) || TYPICAL[cat])?.filter(fits);
    if (list?.length) return list.map((x) => ({ ...x, source: 'typical' as const }));
  }
  return [];
}

// ---- Portions the user saved, per product (barcode) ----
const KEY = 'mediplate.portions.v1';
let mine: Record<string, Portion[]> = {};
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

// A change can come before the stored data is read (a screen opened directly by a link or a
// web reload). Then the stored data is merged with it, and nothing is written before the read,
// so the change never overwrites what was stored. 'wiped' = cleared on purpose (sign out).
let wiped = false;
let loading: Promise<void> | null = null;
export function loadPortions() {
  loading ??= AsyncStorage.getItem(KEY)
    .then((raw) => {
      const stored: Record<string, Portion[]> = raw ? JSON.parse(raw) : {};
      if (wiped) return;
      mine = { ...stored, ...mine };
    })
    .catch(() => {})
    .finally(() => {
      notify();
    });
  return loading;
}
const load = loadPortions;

function save() {
  notify();
  void load().then(() => AsyncStorage.setItem(KEY, JSON.stringify(mine))).catch(() => {});
}

export function addMyPortion(barcode: string, label: string, grams: number) {
  const old = (mine[barcode] ?? []).filter((x) => x.label.toLowerCase() === label.toLowerCase());
  const list = (mine[barcode] ?? []).filter((x) => x.label.toLowerCase() !== label.toLowerCase());
  mine = { ...mine, [barcode]: [{ label, grams, source: 'mine' }, ...list] };
  save();
  old.filter((x) => x.label !== label).forEach((x) => cloud.portionDelete(barcode, x.label));
  cloud.portionUpsert(barcode, label, grams);
}

export function removeMyPortion(barcode: string, label: string) {
  mine = { ...mine, [barcode]: (mine[barcode] ?? []).filter((x) => x.label !== label) };
  save();
  cloud.portionDelete(barcode, label);
}

// ---- used by sync.ts ----
export const allMyPortions = () => mine;
export function mergeMyPortions(remote: { barcode: string; label: string; grams: number }[]) {
  let changed = false;
  const next = { ...mine };
  for (const r of remote) {
    const list = next[r.barcode] ?? [];
    if (!list.some((x) => x.label === r.label)) {
      next[r.barcode] = [...list, { label: r.label, grams: Number(r.grams), source: 'mine' }];
      changed = true;
    }
  }
  if (changed) {
    mine = next;
    save();
  }
}
export function resetMyPortions() {
  wiped = true;
  mine = {};
  save();
}

// All portions for a product: mine first, then package, then typical. No duplicates.
export function usePortions(p: Product | undefined): Portion[] {
  const [, setTick] = useState(0);
  useEffect(() => {
    const l = () => setTick((t) => t + 1);
    listeners.add(l);
    load();
    return () => {
      listeners.delete(l);
    };
  }, []);
  if (!p) return [];
  const all = [...(mine[p.barcode] ?? []), ...[packagePortion(p)].filter((x): x is Portion => !!x), ...typicalPortions(p)];
  const seen = new Set<string>();
  return all.filter((x) => {
    const k = `${x.label.toLowerCase()}|${x.grams}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// "2 slices", "½ glass", "1½ bowls", "2 splashes in tea", "2 × half a can"
export function portionText(count: number, label: string, plural?: string) {
  const n = count === 0.5 ? '½' : count % 1 === 0.5 ? `${Math.floor(count)}½` : String(count);
  // a label that is itself an amount reads wrong after a number ("2 half a cans", "1 ½ pizza")
  if (/^(half|quarter)\b|^[\d½¼¾⅓⅔]/i.test(label)) return `${n} × ${label}`;
  if (count <= 1) return `${n} ${label}`;
  const known = plural ?? PLURALS[label];
  if (known) return `${n} ${known}`;
  // one plain English word: add s or es
  if (/^[a-z]+$/.test(label)) return `${n} ${/(ss|sh|ch|x)$/.test(label) ? `${label}es` : /s$/.test(label) ? label : `${label}s`}`;
  // more words, or a label we can't make plural (the user's own, a Dutch package label)
  return `${n} × ${label}`;
}
