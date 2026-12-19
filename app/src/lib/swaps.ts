import { Goal } from './goals';
import { loadMyFoods, preferMine } from './myfoods';
import { Product, similarProducts, suspiciousValues } from './openfoodfacts';

export type Swap = { product: Product; diffPct: number };

// Similar products, with the user's own (corrected) version where they have one.
async function candidates(p: Product): Promise<Product[]> {
  const [list] = await Promise.all([similarProducts(p), loadMyFoods()]);
  return list.map(preferMine);
}

// Better alternatives for the main goal: at least 15% better [placeholder threshold],
// same kind of product (same unit), and with a known value.
export async function findSwaps(p: Product, goal: Goal, max = 3): Promise<Swap[]> {
  if (p.source === 'nevo' || p.source === 'cofid') return []; // generic foods (apple, rice): no brand alternatives
  if (goal.direction === 'avoid') {
    if (p.containsGluten !== true && !p.glutenTraces) return [];
    const list = await candidates(p);
    // 'may contain gluten' (traces) is never offered as a gluten-free alternative
    return list.filter((x) => x.containsGluten === false && !x.glutenTraces && x.unit === p.unit).slice(0, max).map((product) => ({ product, diffPct: 100 }));
  }
  const mine = goal.per100(p);
  if (mine === null) return [];
  const list = await candidates(p);
  // [placeholder] values below this count as a trace, e.g. 0.03 g salt, 1 g carbohydrate or 10 mg potassium
  const trace = goal.defaultTarget * 0.005;
  const better: (Swap & { zero: boolean })[] = [];
  for (const x of list) {
    if (x.unit !== p.unit) continue;
    // probable typing errors (mg entered as g) would otherwise rank first as "99% less"
    if (suspiciousValues(x).length) continue;
    const v = goal.per100(x);
    if (v === null) continue;
    // 0 is often typed for a missing value, but diet drinks and 0% yoghurt really have 0:
    // keep them, but after the non-zero improvements when this product has more than a trace
    const zero = goal.direction === 'max' && v === 0 && mine > trace;
    if (goal.direction === 'max' && mine > 0 && v <= mine * 0.85) better.push({ product: x, diffPct: Math.round((1 - v / mine) * 100), zero });
    if (goal.direction === 'min' && v >= mine * 1.15 && v > 0) better.push({ product: x, diffPct: mine > 0 ? Math.round((v / mine - 1) * 100) : 100, zero });
  }
  // believable non-zero values first, then products with a photo, then the biggest improvement
  better.sort(
    (a, b) =>
      Number(a.zero) - Number(b.zero) || Number(!!b.product.imageUrl) - Number(!!a.product.imageUrl) || b.diffPct - a.diffPct,
  );
  return better.slice(0, max).map(({ product, diffPct }) => ({ product, diffPct }));
}
