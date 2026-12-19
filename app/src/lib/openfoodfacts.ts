import { Platform } from 'react-native';
import { getRegion, regionInfo } from './region';

// Open Food Facts: free, open product database (barcodes, photos, nutrients).
// Licence: ODbL. Show "Source: Open Food Facts" wherever this data appears.
// Rate limits (check current docs): product lookups are generous, search is limited,
// so debounce search input in the UI.

const BASE = 'https://world.openfoodfacts.org';
const FIELDS =
  'code,product_name,product_name_en,product_name_nl,brands,image_front_small_url,image_front_url,serving_size,quantity,' +
  'serving_quantity_unit,product_quantity_unit,categories_tags,allergens_tags,traces_tags,nutriments';
// The search service names the allergen and trace lists "allergens" and "traces" (no _tags).
const SEARCH_FIELDS = `${FIELDS},categories,allergens,traces`;

// Gives up after 12 s, so a stalled mobile connection shows an error instead of an endless spinner
// (React Native's fetch has no timeout of its own, and it resolves only after the whole body has arrived).
export const REQUEST_TIMEOUT_MS = 12000;
export async function fetchWithTimeout(url: string, init: RequestInit = {}, ms = REQUEST_TIMEOUT_MS): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

// A 12-digit UPC-A code is the same product as the 13-digit EAN with a leading 0, and Open Food Facts
// uses the 13-digit form. Use this before looking a code up, so corrections saved under it are found.
export const normalizeBarcode = (code: string) => (/^\d{12}$/.test(code) ? `0${code}` : code);

export type Product = {
  barcode: string;
  name: string;
  brand: string;
  imageUrl: string | null;
  servingSize: string | null;
  unit: 'g' | 'ml'; // drinks are measured in ml (nutrients then per 100 ml)
  containsGluten: boolean | null; // from the allergen list; null = no allergen info
  glutenTraces?: boolean; // 'may contain gluten' on the label (Open Food Facts traces); never counts as gluten-free
  categories: string[]; // general -> specific, e.g. en:snacks ... en:gingerbreads
  // values per 100 g / 100 ml; null = unknown (never treat unknown as 0)
  per100: {
    saltG: number | null;
    satFatG: number | null;
    carbsG: number | null;
    sugarsG: number | null;
    fiberG: number | null;
    potassiumMg: number | null;
    proteinG?: number | null; // optional: products saved before Dec 2026 lack these
    energyKcal?: number | null;
    fatG?: number | null; // total fat, only used to check the energy value
  };
  source: 'openfoodfacts' | 'user' | 'nevo' | 'cofid'; // 'user' = entered by the user from the label; 'nevo' / 'cofid' = generic food
  // values the user filled in from a similar generic food, e.g. { potassium: 'Milk, semi-skimmed, pasteurised, average', potassiumSource: 'cofid' }
  // (potassiumSource = the database the estimate came from; estimates saved before Dec 2026 lack it)
  estimated?: { potassium?: string; potassiumSource?: 'cofid' | 'nevo' };
};

const headers: Record<string, string> =
  Platform.OS === 'web' ? {} : { 'User-Agent': 'MediPlate/0.1 (prototype)' };

function num(v: unknown): number | null {
  const n = typeof v === 'string' ? parseFloat(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) ? n : null;
}

function isLiquid(raw: any): boolean {
  const units = [raw.serving_quantity_unit, raw.product_quantity_unit].map((u) => String(u ?? '').toLowerCase());
  if (units.includes('ml') || units.includes('l') || units.includes('cl')) return true;
  if (units.includes('g') || units.includes('kg')) return false;
  if (/\d\s*(ml|cl|l)\b/i.test(`${raw.serving_size ?? ''} ${raw.quantity ?? ''}`)) return true;
  const cats: string[] = Array.isArray(raw.categories_tags) ? raw.categories_tags : Array.isArray(raw.categories) ? raw.categories : [];
  if (cats.length) return cats.includes('en:beverages') && !cats.includes('en:dried-products-to-be-rehydrated');
  // no units and no categories: guess from the name
  const name = `${raw.product_name_nl ?? ''} ${raw.product_name ?? ''}`.toLowerCase();
  return /\b(melk|milk|karnemelk|drink|drank|sap|juice|cola|fanta|frisdrank|limonade|thee|tea|koffie|water|bier|beer|wijn|smoothie)\b/.test(name);
}

// kcal per 100 g; some products only list kJ (1 kcal = 4.184 kJ)
function kcalOf(n: any): number | null {
  const kcal = num(n['energy-kcal_100g']);
  if (kcal !== null) return kcal;
  const kj = num(n['energy-kj_100g']) ?? num(n.energy_100g);
  return kj === null ? null : Math.round(kj / 4.184);
}

// The first list among the given values, e.g. allergens_tags (product API) or allergens (search service).
function tagList(...values: unknown[]): string[] {
  const list = values.find(Array.isArray);
  return list ? list.map(String) : [];
}

function normalize(raw: any): Product {
  const n = raw.nutriments ?? {};
  let salt = num(n.salt_100g);
  const sodium = num(n.sodium_100g);
  if (salt === null && sodium !== null) salt = sodium * 2.5; // salt = sodium x 2.5
  const potassiumG = num(n.potassium_100g);
  const allergens = tagList(raw.allergens_tags, raw.allergens);
  const traces = tagList(raw.traces_tags, raw.traces);
  return {
    barcode: String(raw.code ?? ''),
    name: (getRegion() === 'nl' ? raw.product_name_nl || raw.product_name : raw.product_name_en || raw.product_name || raw.product_name_nl) || 'Unknown product',
    brand: (raw.brands ?? '').split(',')[0].trim(),
    imageUrl: raw.image_front_small_url || raw.image_front_url || null,
    servingSize: raw.serving_size || null,
    unit: isLiquid(raw) ? 'ml' : 'g',
    containsGluten: allergens.length ? allergens.includes('en:gluten') : null,
    // 'may contain gluten' on the label: never shown or counted as gluten-free
    ...(traces.includes('en:gluten') ? { glutenTraces: true } : {}),
    categories: Array.isArray(raw.categories_tags)
      ? raw.categories_tags
      : Array.isArray(raw.categories) ? raw.categories : [],
    per100: {
      saltG: salt,
      satFatG: num(n['saturated-fat_100g']),
      carbsG: num(n.carbohydrates_100g),
      sugarsG: num(n.sugars_100g),
      fiberG: num(n.fiber_100g),
      potassiumMg: potassiumG === null ? null : potassiumG * 1000,
      proteinG: num(n.proteins_100g),
      energyKcal: kcalOf(n),
      fatG: num(n.fat_100g),
    },
    source: 'openfoodfacts',
  };
}

export async function getByBarcode(barcode: string): Promise<Product | null> {
  const res = await fetchWithTimeout(`${BASE}/api/v2/product/${encodeURIComponent(barcode)}.json?fields=${FIELDS}`, { headers });
  // 404 = not in Open Food Facts. Rate limits and outages are errors, not "add it yourself".
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Lookup failed (${res.status})`);
  const json = await res.json();
  return json.status === 1 && json.product ? normalize({ code: barcode, ...json.product }) : null;
}

// The old /cgi/search.pl endpoint now requires an OFF login (checked 11 Dec 2026),
// so search goes through their newer search service. Long term: import the NL subset
// of the OFF data dump into our own database and search there.
const SEARCH = 'https://search.openfoodfacts.org/search';

// Same food, other languages: product names in OFF are often German, French or English.
const SYNONYMS: Record<string, string[]> = {
  oatmeal: ['havermout', 'porridge', 'oats'],
  havermout: ['porridge', 'oats', 'haferflocken'],
  porridge: ['havermout', 'oats'],
  oats: ['havermout', 'porridge'],
  pap: ['porridge', 'havermout'],
  muesli: ['müsli'],
  granola: ['crunchy'],
  yogurt: ['yoghurt'],
  yoghurt: ['yogurt', 'joghurt'],
  kwark: ['quark'],
  bread: ['brood'],
  brood: ['bread'],
  cheese: ['kaas'],
  kaas: ['cheese'],
  milk: ['melk'],
  melk: ['milk'],
  pindakaas: ['peanut butter'],
  chips: ['crisps'],
  // flavours: many products in Open Food Facts have German or English names
  cinnamon: ['kaneel', 'zimt'],
  kaneel: ['cinnamon', 'zimt'],
  roll: ['broodje', 'schnecke'],
  apple: ['appel', 'apfel'],
  appel: ['apple', 'apfel'],
  chocolate: ['chocolade', 'schoko', 'kakao'],
  chocolade: ['chocolate', 'schoko', 'kakao'],
  cocoa: ['cacao', 'kakao'],
  cacao: ['cocoa', 'kakao'],
  banana: ['banaan', 'banane'],
  banaan: ['banana', 'banane'],
  strawberry: ['aardbei', 'erdbeer'],
  aardbei: ['strawberry', 'erdbeer'],
  berry: ['bes', 'beere'],
  peanut: ['pinda', 'erdnuss'],
  pinda: ['peanut', 'erdnuss'],
  coconut: ['kokos'],
  kokos: ['coconut'],
  vanilla: ['vanille'],
  vanille: ['vanilla'],
  almond: ['amandel', 'mandel'],
  amandel: ['almond', 'mandel'],
  hazelnut: ['hazelnoot', 'haselnuss'],
  hazelnoot: ['hazelnut', 'haselnuss'],
  honey: ['honing', 'honig'],
  honing: ['honey', 'honig'],
};

// Whether a product name matches every word of the search (or a synonym), ignoring a brand word.
// Hyphens count as spaces, as in the search words ("semi-skimmed" -> "semi skimmed").
function nameMatches(name: string, words: string[]) {
  const n = name.toLowerCase().replace(/-/g, ' ');
  return words.every((w) => [w, ...(SYNONYMS[w] ?? [])].some((x) => n.includes(x)));
}

export type SearchResult = { products: Product[]; exact: boolean };

type Raw = Record<string, any>;

async function searchRaw(q: string, size = 40): Promise<Raw[]> {
  const res = await fetchWithTimeout(`${SEARCH}?q=${encodeURIComponent(q)}&page_size=${size}&fields=${SEARCH_FIELDS},countries_tags`, { headers });
  if (!res.ok) throw new Error(`Search failed (${res.status})`);
  const json = await res.json();
  return json.hits ?? [];
}

const esc = (s: string) => s.replace(/["\\():^~*?![\]{}+-]/g, ' ').trim();

// Search that also finds a product by brand ("3bears oatmeal"), when not every word is in the
// name, and in other languages. Products sold in the user's country, products with nutrition values and with a
// photo come first.
export async function searchProducts(query: string): Promise<SearchResult> {
  const words = query.toLowerCase().split(/\s+/).map(esc).filter(Boolean);
  if (!words.length) return { products: [], exact: false };
  const phrase = words.join(' ');

  // possible brand spellings: each word, and words joined ("3 bears" -> "3bears", "3-bears")
  const brandGuesses = new Set<string>(words.filter((w) => w.length >= 2));
  for (let i = 0; i < words.length - 1; i++) {
    brandGuesses.add(words[i] + words[i + 1]);
    brandGuesses.add(`${words[i]}-${words[i + 1]}`);
  }

  const expanded = Array.from(new Set(words.flatMap((w) => [w, ...(SYNONYMS[w] ?? [])])));
  const country = regionInfo().offCountry;
  const tasks: Promise<{ kind: 'exact' | 'local' | 'brand' | 'loose'; hits: Raw[]; brand?: string }>[] = [
    searchRaw(phrase).then((hits) => ({ kind: 'exact' as const, hits })),
    // the same words, only products sold in the user's country (English names are shared with the US)
    searchRaw(`(${phrase}) AND countries:"${country}"`).then((hits) => ({ kind: 'local' as const, hits })),
    searchRaw(expanded.map((w) => (w.includes(' ') ? `"${w}"` : w)).join(' OR '), 60).then((hits) => ({ kind: 'loose' as const, hits })),
    ...[...brandGuesses].slice(0, 6).map((b) =>
      searchRaw(`brands:"xx:${b}"`, 100).then((hits) => ({ kind: 'brand' as const, hits, brand: b })),
    ),
  ];
  const settled = await Promise.allSettled(tasks);
  const ok = settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []));
  if (!ok.length) throw new Error('Search failed');

  const score = new Map<string, { raw: Raw; s: number }>();
  const bump = (raw: Raw, s: number) => {
    const code = String(raw.code ?? '');
    if (!code) return;
    const cur = score.get(code);
    score.set(code, { raw, s: (cur?.s ?? 0) + s });
  };

  // which words are a brand (a brand search found products), so they need not be in the name
  const brandWords = new Set<string>();
  // (food words with synonyms, like "cinnamon", are never treated as a brand)
  for (const r of ok) {
    if (r.kind === 'brand' && r.hits.length >= 3) words.forEach((w) => !SYNONYMS[w] && r.brand!.includes(w) && brandWords.add(w));
  }
  const nameWords = words.filter((w) => !brandWords.has(w));
  const brandHit = (raw: Raw) => {
    const b = String(raw.brands ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
    return [...brandWords].every((w) => b.includes(w.replace(/[^a-z0-9]/g, '')));
  };

  for (const r of ok) {
    r.hits.forEach((raw, i) => {
      if (r.kind === 'exact' || r.kind === 'local') bump(raw, 100 - i);
      if (r.kind === 'loose') bump(raw, 30 - i * 0.4);
      if (r.kind === 'brand') {
        // brand match: rank by how many of the other words (or their synonyms) are in the name
        const name = String(raw.product_name ?? '').toLowerCase();
        const others = words.filter((w) => !r.brand!.includes(w));
        const hitsName = others.filter((w) => [w, ...(SYNONYMS[w] ?? [])].some((x) => name.includes(x))).length;
        bump(raw, 60 + hitsName * 40 - (others.length && !hitsName ? 20 : 0));
      }
    });
  }

  // products the country-limited search found (the service does not return countries_tags)
  const localCodes = new Set(ok.filter((r) => r.kind === 'local').flatMap((r) => r.hits.map((h) => String(h.code ?? ''))));

  let exact = false;
  const products = [...score.values()]
    .map(({ raw, s }) => {
      const name = `${raw.product_name_en ?? ''} ${raw.product_name_nl ?? ''} ${raw.product_name ?? ''}`;
      // full match: all non-brand words in the name, and the brand (if typed) is right
      const full = nameMatches(name, nameWords) && (brandWords.size === 0 || brandHit(raw));
      if (full) exact = true;
      const local = localCodes.has(String(raw.code ?? '')) ? 60 : 0;
      const hasNutr = raw.nutriments && Object.keys(raw.nutriments).length > 2 ? 15 : 0;
      const img = raw.image_front_small_url || raw.image_small_url ? 5 : 0;
      return { p: normalize({ ...raw, brands: cleanBrands(raw.brands) }), s: s + local + hasNutr + img + (full ? 80 : 0) };
    })
    .filter((x) => x.p.barcode && x.p.name)
    .sort((a, b) => b.s - a.s)
    .slice(0, 30)
    .map((x) => x.p);
  return { products, exact };
}

// Products in the same category sold in the user's country, most specific category first.
// Walks up to broader categories when the specific one has too few products.
export async function similarProducts(p: Product, enough = 40): Promise<Product[]> {
  const cats = [...p.categories].reverse().slice(0, 3);
  const seen = new Map<string, Product>();
  for (const cat of cats) {
    const q = `categories:"${cat}" AND countries:"${regionInfo().offCountry}"`;
    try {
      const res = await fetchWithTimeout(`${SEARCH}?q=${encodeURIComponent(q)}&page_size=100&fields=${SEARCH_FIELDS}`, { headers });
      if (!res.ok) continue;
      const json = await res.json();
      for (const h of json.hits ?? []) {
        const x = normalize({ ...h, brands: cleanBrands(h.brands) });
        if (x.barcode && x.barcode !== p.barcode && !seen.has(x.barcode)) seen.set(x.barcode, x);
      }
    } catch {}
    if (seen.size >= enough) break;
  }
  return [...seen.values()];
}

// The search service returns brands as a list of tags like "xx:peijnenburg".
function cleanBrands(b: unknown): string {
  const list = Array.isArray(b) ? b : typeof b === 'string' ? b.split(',') : [];
  return list.map((x) => String(x).replace(/^[a-z]{2}:/, '').replace(/-/g, ' ').trim()).filter(Boolean).join(', ');
}

// Values that are probably typing errors in Open Food Facts (often mg entered as g).
// Salt: above 0 but under 5 mg per 100 g while the product contains fat is very unlikely
// (only plain oils, sugar and fresh produce have virtually no salt) [placeholder rule].
export function suspiciousValues(p: Product): string[] {
  const out: string[] = [];
  const { saltG, satFatG, carbsG, proteinG, fatG, fiberG, energyKcal } = p.per100;
  if (saltG !== null && saltG > 0 && saltG < 0.005 && (satFatG ?? 0) >= 0.5) out.push('salt');
  // energy should roughly match 4 kcal per g carbohydrate and protein, 9 per g fat, 2 per g fibre
  // (e.g. baked beans entered as 277 kcal instead of 277 kJ); wide margins for rounding. Not for
  // alcoholic drinks: alcohol (7 kcal per g) is not on the label.
  const alcohol = (p.categories ?? []).some((c) => /alcoholic-beverages|wines|beers|spirits|ciders/.test(c));
  if (!alcohol && energyKcal != null && carbsG !== null && proteinG != null && fatG != null) {
    const expected = 4 * carbsG + 4 * proteinG + 9 * fatG + 2 * (fiberG ?? 0);
    if (energyKcal > expected * 1.5 + 30 || energyKcal < expected * 0.6 - 30) out.push('energy');
  }
  return out;
}

// Generic foods (NEVO, CoFID) have no brand or barcode.
export const isGeneric = (p: Product) => p.source === 'nevo' || p.source === 'cofid';

// What to show where a brand goes.
export function brandLabel(p: Product): string {
  return isGeneric(p) ? 'Generic food' : p.brand || 'Unknown brand';
}
