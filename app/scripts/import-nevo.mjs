// Converts the NEVO table (RIVM) into SQL that fills public.foods.
//
// 1. Download NEVO yourself from https://www.rivm.nl/nevo (you accept their licence terms there).
// 2. Save the CSV/TXT export somewhere, e.g. ../data/nevo.csv
// 3. Run:  npm run import:nevo -- ../data/nevo.csv
// 4. Paste/run the generated ../supabase/seed/nevo_foods.sql in the Supabase SQL editor.
//
// Column headers differ per NEVO edition. Check the mapping below against your file
// (the script prints the headers it finds and which ones it matched).

import fs from 'node:fs';
import path from 'node:path';

const file = process.argv[2];
if (!file) {
  console.error('Usage: npm run import:nevo -- <path-to-nevo.csv>');
  process.exit(1);
}

const text = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
const lines = text.split(/\r?\n/).filter((l) => l.trim());
const delim = ['|', ';', '\t', ','].sort((a, b) => lines[0].split(b).length - lines[0].split(a).length)[0];
const header = lines[0].split(delim).map((h) => h.replace(/^"|"$/g, '').trim());

// header text (case-insensitive "includes") or exact nutrient code -> our column
const MAP = {
  code: ['nevo-code', 'nevo code'],
  name: ['voedingsmiddelnaam', 'dutch food name'],
  name_en: ['engelse naam', 'english name'],
  food_group: ['voedingsmiddelgroep', 'food group'],
  sodium_mg: ['NA'],
  sat_fat_g: ['FASAT'],
  carbs_g: ['CHO'],
  sugars_g: ['SUGAR'],
  fiber_g: ['FIBT'],
  protein_g: ['PROT'],
  energy_kcal: ['ENERCC'],
  potassium_mg: ['K'],
  phosphorus_mg: ['P'],
  folate_ug: ['FOL'],
};

const idx = {};
for (const [key, names] of Object.entries(MAP)) {
  idx[key] = header.findIndex((h) =>
    // nutrient codes may carry a unit, e.g. "NA (mg)"
    names.some((n) => (n === n.toUpperCase() ? h.replace(/\s*\(.*\)$/, "") === n : h.toLowerCase().includes(n))),
  );
}
console.log(`Delimiter "${delim}", ${header.length} columns, ${lines.length - 1} rows`);
for (const [k, i] of Object.entries(idx)) console.log(`  ${k.padEnd(14)} -> ${i >= 0 ? header[i] : 'NOT FOUND'}`);
if (idx.code < 0 || idx.name < 0) {
  console.error('Could not find code/name columns. Adjust MAP in this script.');
  process.exit(1);
}

const num = (v) => {
  if (v == null) return null;
  const s = String(v).replace(/"/g, '').replace(',', '.').trim();
  if (s === '') return null; // empty = not measured: unknown
  if (s.toLowerCase() === 'tr') return 0; // "trace": a negligible amount
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};
const sqlStr = (v) => (v == null || v === '' ? 'null' : `'${String(v).replace(/'/g, "''")}'`);
const sqlNum = (v) => (v == null ? 'null' : String(Math.round(v * 1000) / 1000));


// NEVO has no allergen data, so gluten is ESTIMATED from food group and name (reviewed rules,
// [placeholder] until checked by a doctor / a dietitian). Cautious: true = clearly contains
// gluten; false = only unprocessed, naturally gluten-free foods; null = unknown (mixed/processed).
// substrings, so Dutch compounds match too ("roggebrood", "varkensworst"); short words need word edges
const GLUTEN_YES = /tarwe|rogge|gerst|spelt|kamut|haver|brood|beschuit|cracker|toast|croissant|pasta|macaroni|spaghetti|lasagne|noedel|\bmie\b|couscous|bulgur|griesmeel|roti|meel\b|paneer|koek|gebak\b|taart|cake|wafel|poffertje|bier|pizza|kroket|bitterbal|frikandel|loempia|tosti|seitan|muesli|cruesli|ontbijtgranen|soepstengel|speculaas|biscuit|deeg|gnocchi|ravioli|tortellini|\bwrap|\bpita|beslag|tempura|kruimel|lekkerbek|granola/;
const GLUTEN_FREE_WORD = /glutenvrij|gluten free/;
const NATURAL_FREE_GROUPS = /^(fruit|groente|eieren|peulvruchten|noten en zaden|aardappelen en knolgewassen|vis, schaal- en schelpdieren|vlees en gevogelte|melk en melkproducten|kaas|vetten en oliën)$/;
const PROCESSED = /worst|burger|gehakt|saus|ragout|soep|salade|schnitzel|cordon|nugget|kibbeling|stoof|kant-en-klaar|gevuld|gemarineerd|maaltijd|\bvla\b|pap\b|pudding|toetje|ijs\b|dessert|smeerkaas|fondue|bouillon|chips|frites|patat|kroepoek|sticks|vingers|snack|krokant|kruiden|gefrituurd|gebakken|\bjus\b|smeltjus|mousse|milkshake|toevoeging/;
function glutenFor(group, name, nameEn) {
  const g = (group ?? '').toLowerCase();
  // words that look like gluten words but are not: "ongepaneerd", "studentenhaver" (nuts and raisins)
  const n = `${name ?? ''} ${nameEn ?? ''}`.toLowerCase().replace(/ongepaneerd|studentenhaver|student's mix/g, '');
  if (GLUTEN_FREE_WORD.test(n)) return null; // "gluten-free bread": depends on the brand, check the label
  if (GLUTEN_YES.test(n) || /^(brood|gebak en koek)$/.test(g)) return true;
  if (/^(rijst|mais|maïs|quinoa|boekweit|gierst)/.test(name.toLowerCase()) && !PROCESSED.test(n)) return false;
  if (NATURAL_FREE_GROUPS.test(g) && !PROCESSED.test(n)) return false;
  if (/^(water|thee|koffie|sap |sap,|sinaasappelsap|appelsap)/.test(name.toLowerCase())) return false;
  return null;
}

const rows = [];
const glutenCount = { true: 0, false: 0, null: 0 };
for (const line of lines.slice(1)) {
  const c = line.split(delim).map((x) => x.replace(/^"|"$/g, '').trim());
  const get = (k) => (idx[k] >= 0 ? c[idx[k]] : null);
  const na = num(get('sodium_mg'));
  const gluten = glutenFor(get('food_group'), get('name'), get('name_en'));
  glutenCount[String(gluten)]++;
  rows.push(
    `('nevo', ${sqlStr(get('code'))}, ${sqlStr(get('name'))}, ${sqlStr(get('name_en'))}, ${sqlStr(get('food_group'))}, ` +
      `${sqlNum(na == null ? null : (na * 2.5) / 1000)}, ${sqlNum(num(get('sat_fat_g')))}, ${sqlNum(num(get('carbs_g')))}, ` +
      `${sqlNum(num(get('sugars_g')))}, ${sqlNum(num(get('fiber_g')))}, ${sqlNum(num(get('protein_g')))}, ${sqlNum(num(get('energy_kcal')))}, ` +
      `${sqlNum(num(get('potassium_mg')))}, ${sqlNum(num(get('phosphorus_mg')))}, ${sqlNum(num(get('folate_ug')))}, ${gluten === null ? 'null' : gluten}, true)`,
  );
}

const out = path.resolve(process.cwd(), '../supabase/seed/nevo_foods.sql');
fs.mkdirSync(path.dirname(out), { recursive: true });
const cols = '(source, source_id, name, name_en, food_group, salt_g, sat_fat_g, carbs_g, sugars_g, fiber_g, protein_g, energy_kcal, potassium_mg, phosphorus_mg, folate_ug, contains_gluten, verified)';
const chunks = [];
for (let i = 0; i < rows.length; i += 500) {
  chunks.push(
    `insert into public.foods ${cols} values\n${rows.slice(i, i + 500).join(',\n')}\n` +
      `on conflict (source, source_id) do update set name = excluded.name, name_en = excluded.name_en, food_group = excluded.food_group, salt_g = excluded.salt_g, ` +
      `sat_fat_g = excluded.sat_fat_g, carbs_g = excluded.carbs_g, sugars_g = excluded.sugars_g, fiber_g = excluded.fiber_g, ` +
      `protein_g = excluded.protein_g, energy_kcal = excluded.energy_kcal, potassium_mg = excluded.potassium_mg, phosphorus_mg = excluded.phosphorus_mg, ` +
      `folate_ug = excluded.folate_ug, contains_gluten = excluded.contains_gluten, updated_at = now();`,
  );
}
fs.writeFileSync(out, `-- Generated from ${path.basename(file)} on ${new Date().toISOString()}\n${chunks.join('\n\n')}\n`);
console.log(`Wrote ${rows.length} foods to ${out}`);
console.log('Gluten (estimated): contains', glutenCount.true, '· free', glutenCount.false, '· unknown', glutenCount.null);
