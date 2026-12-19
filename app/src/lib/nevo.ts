import { Product, REQUEST_TIMEOUT_MS } from './openfoodfacts';
import { supabase } from './supabase';
import { getRegion } from './region';

// Generic foods without a barcode (apple, rice, chicken...), imported into our Supabase
// table public.foods. Values per 100 g. UK users get CoFID (McCance and Widdowson's),
// Dutch users NEVO-online (RIVM).
export const NEVO_SOURCE = 'NEVO-online, RIVM';
export const COFID_SOURCE = "McCance and Widdowson's CoFID 2021 (OHID)";
export type GenericSource = 'nevo' | 'cofid';
export const genericSource = (): GenericSource => (getRegion() === 'uk' ? 'cofid' : 'nevo');
export const genericSourceName = (s: GenericSource = genericSource()) => (s === 'cofid' ? 'CoFID' : 'NEVO');
export const genericSourceFull = (s: GenericSource) => (s === 'cofid' ? COFID_SOURCE : NEVO_SOURCE);

type FoodRow = {
  source_id: string;
  name: string;
  name_en: string | null;
  food_group: string | null;
  salt_g: number | null;
  sat_fat_g: number | null;
  carbs_g: number | null;
  sugars_g: number | null;
  fiber_g: number | null;
  potassium_mg: number | null;
  protein_g: number | null;
  energy_kcal?: number | null; // added in migration 0004
  contains_gluten: boolean | null;
};

const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));

// Map a CoFID food (English name, group code like "FA" = fruit) to portion categories.
function categoriesForCofid(group: string, name: string): string[] {
  const x = name.toLowerCase();
  const byName: [RegExp, string][] = [
    [/^apples?, (eating|cooking), raw/, 'en:apples'],
    [/^bananas?\b/, 'en:bananas'],
    [/^pears?, .*raw/, 'nevo:pears'],
    [/^oranges?, /, 'nevo:oranges'],
    [/^(satsumas|clementines|mandarin|tangerines)/, 'nevo:mandarins'],
    [/^kiwi/, 'nevo:kiwis'],
    [/^eggs, chicken/, 'en:eggs'],
    [/^potatoes/, 'nevo:potatoes'],
    [/^(rice|pasta|spaghetti|macaroni|couscous|quinoa).*\bboiled/, 'nevo:cooked-grains'],
    [/^rice/, 'en:rices'],
    [/^(pasta|spaghetti|macaroni)/, 'en:pastas'],
    [/^yogurt|^fromage frais|^quark/, 'en:yogurts'],
    [/^milk, /, 'en:milks'],
    [/^cheese, /, 'en:cheeses'],
    [/^(butter|margarine|fat spread)/, 'en:butters'],
    [/^bread, |^rolls?, /, 'en:breads'],
    [/^porridge, /, 'cofid:porridge'],
    [/^baked beans/, 'cofid:beans-on-toast'],
    [/^breakfast cereal|^muesli|^granola/, 'en:breakfast-cereals'],
    [/^peanut butter/, 'en:peanut-butters'],
    [/^(potato crisps|crisps)/, 'en:crisps'],
    [/^soup, /, 'en:soups'],
  ];
  for (const [re, cat] of byName) if (re.test(x)) return [cat];
  if (/^D(?!R)/.test(group)) return ['nevo:vegetables'];
  if (/^(MA|MC|ME|J)/.test(group)) return ['nevo:meat-fish'];
  if (/^G/.test(group)) return ['en:nuts'];
  if (/^P/.test(group)) return ['en:beverages'];
  return [];
}

// Map a NEVO food to categories we already have typical portions for (see portions.ts).
function categoriesFor(group: string, name: string): string[] {
  const g = group.toLowerCase();
  const x = name.toLowerCase();
  const byName: [RegExp, string][] = [
    [/^appel(?!moes|sap|stroop)/, 'en:apples'],
    [/^banaan/, 'en:bananas'],
    [/^peer/, 'nevo:pears'],
    [/^sinaasappel(?!sap)/, 'nevo:oranges'],
    [/^mandarijn/, 'nevo:mandarins'],
    [/^kiwi/, 'nevo:kiwis'],
    [/^ei\b|^eieren|^ei kippen/, 'en:eggs'],
    [/^aardappel/, 'nevo:potatoes'],
    // NEVO lists rice and pasta both dry ("ongekookt") and cooked ("gekookt")
    [/^(rijst|macaroni|spaghetti|pasta|couscous|quinoa).*\bgekookt/, 'nevo:cooked-grains'],
    [/^rijst/, 'en:rices'],
    [/^(macaroni|spaghetti|pasta)/, 'en:pastas'],
    [/^yoghurt|^kwark/, 'en:yogurts'],
    [/^melk|^karnemelk/, 'en:milks'],
    [/^kaas/, 'en:cheeses'],
    [/^(boter|halvarine|margarine)/, 'en:butters'],
  ];
  for (const [re, cat] of byName) if (re.test(x)) return [cat];
  if (g.includes('brood')) return ['en:breads'];
  if (g.includes('groente')) return ['nevo:vegetables'];
  if (g.includes('vlees') || g.includes('vis')) return ['nevo:meat-fish'];
  if (g.includes('soep')) return ['en:soups'];
  if (g.includes('noten')) return ['en:nuts'];
  if (g.includes('kaas')) return ['en:cheeses'];
  if (g.includes('drank')) return ['en:beverages'];
  return [];
}

// Powders, dried foods and condensed milk (instant coffee, drinking chocolate powder, dried milk,
// instant soup "as purchased") are not drunk by the glass: weigh them in grams and give them no glass
// or bowl portion. Prepared versions ("made up with milk", "as served", "bereid", "m halfvolle melk") stay drinks.
function isConcentrate(name: string): boolean {
  return (
    /powder|dried|granules|condensed|evaporated|poeder|gedroogd|gecondenseerd/i.test(name) &&
    !/made up|infusion|reconstituted|prepared|as served|bereid|\bm(et)? (halfvolle |volle |magere )?melk\b/i.test(name)
  );
}
// Squash, cordial and juice concentrate ("undiluted", "concentrate", "onverdund", "siroop") are measured
// in ml but not drunk by the glass: a 200 ml glass of squash would log far too much. Diluted, ready-to-drink
// and "from concentrate" versions stay drinks (\bdiluted\b, so "undiluted" does not count as diluted).
function isLiquidConcentrate(name: string): boolean {
  return (
    /undiluted|concentrate|onverdund|geconcentreerd|siroop/i.test(name) &&
    !/\bdiluted\b|\bverdund\b|ready to drink|from concentrate|made up|reconstituted|as served|bereid/i.test(name)
  );
}
// categories with a glass or bowl portion (see portions.ts)
const POURED = ['en:milks', 'en:beverages', 'en:soups', 'en:fruit-juices', 'en:carbonated-drinks', 'en:teas', 'en:coffees'];

function toProduct(r: FoodRow, src: GenericSource): Product {
  const group = r.food_group ?? '';
  const concentrate = isConcentrate(r.name);
  // squash, cordial and juice concentrate are weighed in g as well (values are per 100 g), so the
  // amount starts at a small 30 g measure instead of the 250 ml default for drinks
  const liquid =
    !concentrate && !isLiquidConcentrate(r.name) &&
    (src === 'cofid'
      ? /^(P|Q)/.test(group) || /^(milk|tea|coffee|water|.*juice)\b/i.test(r.name)
      : /drank|dranken/i.test(group) || /^(melk|karnemelk|thee|koffie|water|sap|bier|wijn)/i.test(r.name));
  const categories = src === 'cofid' ? categoriesForCofid(group, r.name) : categoriesFor(group, r.name);
  // no glass or bowl portion for powders and dried foods, or for squash and syrups (all weighed in g)
  const noPoured = concentrate || isLiquidConcentrate(r.name);
  return {
    barcode: `${src}-${r.source_id}`,
    name: getRegion() === 'uk' && r.name_en ? r.name_en : r.name, // NEVO has an English name for every food
    brand: '',
    imageUrl: null,
    servingSize: null,
    unit: liquid ? 'ml' : 'g', // NEVO is per 100 g; for watery drinks 100 g is about 100 ml
    containsGluten: r.contains_gluten,
    categories: noPoured ? categories.filter((c) => !POURED.includes(c)) : categories,
    per100: {
      saltG: n(r.salt_g),
      satFatG: n(r.sat_fat_g),
      carbsG: n(r.carbs_g),
      sugarsG: n(r.sugars_g),
      fiberG: n(r.fiber_g),
      potassiumMg: n(r.potassium_mg),
      proteinG: n(r.protein_g),
      energyKcal: n(r.energy_kcal),
    },
    source: src,
  };
}

// Generic foods for the user's country (CoFID in the UK, NEVO in the Netherlands).
// Throws when the database cannot be reached (or takes too long), so screens can tell
// "offline" apart from "nothing found".
export async function searchGeneric(query: string, max = 6, src: GenericSource = genericSource()): Promise<Product[]> {
  // the database reads ( ) , / - in food names as spaces, so "semi-skimmed" is sent as "semi skimmed"
  const q = query.toLowerCase().replace(/[(),/-]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!supabase || q.length < 2) return [];
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  try {
    const { data, error } = await supabase.rpc('search_generic', { q, src, max_rows: max }).abortSignal(ctrl.signal);
    if (error) throw new Error(`Generic food search failed: ${error.message}`);
    return ((data ?? []) as FoodRow[]).map((r) => toProduct(r, src));
  } finally {
    clearTimeout(timer);
  }
}

// One generic food by its id ('cofid-11-001', 'nevo-123'), e.g. when the product screen is opened
// directly by a link. null = no such food; throws when the database cannot be reached.
export async function genericById(id: string): Promise<Product | null> {
  const m = /^(cofid|nevo)-(.+)$/.exec(id); // CoFID codes contain a hyphen themselves: split on the first one
  if (!m || !supabase) return null;
  const src = m[1] as GenericSource;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  try {
    const { data, error } = await supabase.from('foods').select('*').eq('source', src).eq('source_id', m[2])
      .abortSignal(ctrl.signal).maybeSingle();
    if (error) throw new Error(`Generic food lookup failed: ${error.message}`);
    return data ? toProduct(data as FoodRow, src) : null;
  } finally {
    clearTimeout(timer);
  }
}

// ---------- Potassium estimate for packaged products ----------
// Labels in the UK and EU rarely show potassium. For a packaged product we look up similar
// generic foods (CoFID or NEVO); the user picks one, and its value is used as an estimate (≈).

// NEVO writes compounds the other way round ("Soep tomaten-", "Noten cashew-"),
// so "tomatensoep" becomes "tomaten soep" before searching.
const HEADS = ['soep', 'saus', 'kaas', 'noten', 'bonen', 'sap', 'melk', 'brood', 'worst', 'koek', 'taart', 'vla', 'yoghurt', 'kwark', 'olie', 'chips', 'salade', 'boter', 'schotel', 'pap', 'jam', 'thee', 'drank', 'kool'];
function splitCompound(w: string): string[] {
  for (const h of HEADS) if (w.length >= h.length + 3 && w.endsWith(h)) return [w.slice(0, -h.length), h];
  return [w];
}

const STOP = new Set(['de', 'het', 'een', 'met', 'en', 'van', 'voor', 'zonder', 'in', 'op', 'bio', 'biologisch', 'organic', 'ah', 'jumbo', 'plus', 'lidl', 'aldi', 'huismerk', 'basic', 'excellent', 'original', 'classic', 'pak', 'fles', 'stuk', 'stuks', 'per', 'the', 'and', 'with', 'of', 'mini', 'maxi', 'xl', 'family']);

// Reliable search words for common Open Food Facts categories (most specific wins), per database.
const BY_CATEGORY_UK: Record<string, string> = {
  'en:semi-skimmed-milks': 'milk semi-skimmed pasteurised',
  'en:skimmed-milks': 'milk skimmed pasteurised',
  'en:whole-milks': 'milk whole pasteurised',
  'en:greek-style-yogurts': 'yogurt greek style',
  'en:yogurts': 'yogurt whole milk plain',
  'en:cheddar-cheeses': 'cheese cheddar',
  'en:cheeses': 'cheese cheddar',
  'en:orange-juices': 'orange juice',
  'en:apple-juices': 'apple juice',
  'en:peanut-butters': 'peanut butter smooth',
  'en:crisps': 'potato crisps',
  'en:potato-crisps': 'potato crisps',
  'en:milk-chocolates': 'chocolate milk',
  'en:dark-chocolates': 'chocolate plain',
  'en:baked-beans': 'baked beans tomato sauce',
  'en:breads': 'bread white sliced',
  'en:wholemeal-breads': 'bread wholemeal',
  'en:hummus': 'hummus',
  'en:eggs': 'eggs chicken whole raw',
  'en:ketchup': 'tomato ketchup',
  'en:mayonnaises': 'mayonnaise',
  'en:jams': 'jam',
  'en:porridge-oats': 'porridge oats',
  'en:smoked-salmons': 'salmon smoked',
};
const BY_CATEGORY: Record<string, string> = {
  'en:semi-skimmed-milks': 'melk halfvolle',
  'en:skimmed-milks': 'melk magere',
  'en:whole-milks': 'melk volle',
  'en:greek-style-yogurts': 'yoghurt griekse',
  'en:yogurts': 'yoghurt halfvolle',
  'en:quarks': 'kwark halfvolle',
  'en:gouda': 'kaas goudse 48+',
  'en:cheeses': 'kaas goudse 48+',
  'en:orange-juices': 'sap sinaasappel',
  'en:apple-juices': 'sap appel',
  'en:peanut-butters': 'pindakaas',
  'en:crisps': 'chips naturel',
  'en:potato-crisps': 'chips naturel',
  'en:milk-chocolates': 'chocolade melk',
  'en:dark-chocolates': 'chocolade puur',
  'en:coffees': 'koffie bereid',
  'en:teas': 'thee bereid',
  'en:hummus': 'hummus naturel',
  'en:eggs': 'ei kippen',
  'en:ketchup': 'ketchup tomaten',
  'en:mayonnaises': 'mayonaise',
  'en:jams': 'jam',
  'en:gingerbreads': 'koek ontbijt',
  'en:rusks': 'beschuit naturel',
  'en:smoked-salmons': 'zalm gerookt',
};

function searchWords(p: Product): string[] {
  const brand = new Set(p.brand.toLowerCase().split(/[\s,]+/));
  return p.name
    .toLowerCase()
    .replace(/[^a-z0-9à-ÿ+ ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w) && !brand.has(w) && !/\d/.test(w))
    .flatMap(splitCompound);
}

// Up to `max` generic foods (with a potassium value) that look like this product, best first.
export async function potassiumCandidates(p: Product, own?: string, max = 5): Promise<Product[]> {
  const queries: string[] = [];
  if (own?.trim()) {
    const q = own.trim().toLowerCase();
    queries.push(q.split(/\s+/).flatMap(splitCompound).join(' '), q);
  } else {
    const byCat = genericSource() === 'cofid' ? BY_CATEGORY_UK : BY_CATEGORY;
    for (const c of [...(p.categories ?? [])].reverse()) if (byCat[c]) queries.push(byCat[c]);
    const words = searchWords(p);
    if (words.length) queries.push(words.join(' '));
    if (words.length > 2) queries.push(words.slice(0, 2).join(' '), words.slice(-2).join(' '));
    for (const w of [...words].sort((a, b) => b.length - a.length)) queries.push(w);
  }
  const out: Product[] = [];
  let failure: unknown = null;
  for (const q of [...new Set(queries)]) {
    try {
      for (const x of await searchGeneric(q, 5)) {
        if (x.per100.potassiumMg !== null && !out.some((o) => o.barcode === x.barcode)) out.push(x);
      }
    } catch (e) {
      failure = e; // probably offline: stop instead of waiting for every other query
      break;
    }
    if (out.length >= max) break;
  }
  // nothing found because the database could not be reached: let the screen say so
  if (failure && !out.length) throw failure;
  return out.slice(0, max);
}
