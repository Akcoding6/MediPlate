"""Turn the UK CoFID dataset (McCance and Widdowson's Composition of Foods Integrated Dataset 2021,
Office for Health Improvement and Disparities, Open Government Licence v3.0) into SQL for public.foods.

  pip install openpyxl
  python app/scripts/import-cofid.py data/cofid/CoFID_2021.xlsx

Writes supabase/seed/cofid_foods.sql (gitignored). Values per 100 g edible portion.
"N" (not determined) becomes null, "Tr" (trace) becomes 0. Salt = sodium x 2.5.
CoFID has no allergen data: contains_gluten is estimated from the food group and name,
like for NEVO, and shown in the app as an estimate.
"""
import collections
import re
import sys
from pathlib import Path

import openpyxl

src = Path(sys.argv[1] if len(sys.argv) > 1 else 'data/cofid/CoFID_2021.xlsx')
out = Path(__file__).resolve().parents[2] / 'supabase' / 'seed' / 'cofid_foods.sql'

wb = openpyxl.load_workbook(src, read_only=True, data_only=True)


def sheet(name_start):
    """Rows of a CoFID table by food code, with values keyed by nutrient code (row 2)."""
    ws = next(w for w in wb.worksheets if w.title.startswith(name_start))
    rows = ws.iter_rows(values_only=True)
    next(rows)  # long names
    codes = next(rows)  # nutrient codes, e.g. PROT, NA
    next(rows)  # descriptions
    data = {}
    for r in rows:
        if not r or not r[0]:
            continue
        data[str(r[0]).strip()] = {
            'name': str(r[1]).strip(),
            'group': str(r[3] or '').strip(),
            **{c: r[i] for i, c in enumerate(codes) if c},
        }
    return data


prox = sheet('1.3')
inorg = sheet('1.4')
vit = sheet('1.5')


def num(v):
    if v is None:
        return None
    s = str(v).strip()
    if s in ('', 'N'):
        return None
    if s.lower() == 'tr':
        return 0.0
    try:
        return float(s.replace(',', '.'))
    except ValueError:
        return None


# ---------- gluten estimate (CoFID has no allergen data) [placeholder rules] ----------
GLUTEN_YES = re.compile(
    r'\b(wheat|rye|barley|spelt|oat|oats|oatmeal|oatcakes?|porridge|bran|bread|breads|toast|rolls?|bagels?|baps?|'
    r'croissants?|crumpets?|muffins?|scones?|teacakes?|pitta|naan|chapati|paratha|tortilla|wraps?|pasta|spaghetti|'
    r'macaroni|lasagne|noodles?|couscous|bulgur|semolina|flour|biscuits?|crackers?|crispbread|cakes?|sponge|'
    r'pastry|pies?|tarts?|flan|quiche|doughnuts?|pancakes?|waffles?|batter|breaded|breadcrumbs?|crumble|'
    r'stuffing|pizza|beer|lager|ale|stout|malt|malted|muesli|granola|cereal|weetabix|shredded wheat|'
    r'dumplings?|yorkshire pudding|sausage rolls?|pasties|pasty|samosas?|seitan|rusks?|eclairs?|profiteroles|'
    r'trifle|cheesecake|gateau|brownies?|flapjacks?|digestives?|gnocchi|ravioli|tortellini|cous cous)\b'
)
# groups that are bread, biscuits, cakes, pastry, buns
GLUTEN_GROUPS = {'AE', 'AF', 'AG', 'AK', 'AM', 'AN', 'AO', 'AP', 'AT'}
# naturally gluten-free plain foods
NATURAL = re.compile(r'^(D(?!R)|F|G|C|J|MA|MC|ME|MG|B[ACJNL]|O|H)')  # DR = vegetable dishes, not plain
GF_GRAINS = re.compile(r'\b(rice|maize|corn|polenta|quinoa|buckwheat|millet|tapioca|arrowroot|sago|potato|potatoes)\b')
PROCESSED = re.compile(
    r'\b(sausages?|burgers?|sauce|soup|gravy|ready meal|homemade|curry|casserole|stew|dressing|crisps|chips|'
    r'coated|fried in batter|kebab|nuggets?|fingers|grills|meatballs?|pate|paté|faggots|haggis|black pudding|'
    r'white pudding|spread|dessert|ice cream|mousse|custard|pudding|stuffed|filled|flavoured|seasoned|'
    r'marinated|dish|takeaway|retail)\b'
)
DRINKS = re.compile(r'^(P|QC|QE|QF|QG|QK)')  # non-alcoholic drinks, cider, wine, spirits (not beer)


def gluten_for(group, name):
    x = name.lower()
    if re.search(r'gluten[- ]free', x):
        return None  # depends on the product
    if re.search(r'\bflour\b', x) and re.search(r'\b(corn|rice|potato|gram|maize|soya|buckwheat|chick ?pea|tapioca|arrowroot)\b', x):
        return False  # cornflour, rice flour, gram flour...
    if GLUTEN_YES.search(x) or group in GLUTEN_GROUPS:
        return True
    if group.startswith('H') and re.search(r'mix|stock|cube|seasoning|curry powder|gravy|garam', x):
        return None  # spice mixes can contain wheat flour
    if PROCESSED.search(x):
        return None
    if group.startswith('A') and GF_GRAINS.search(x):
        return False  # plain rice, maize, buckwheat...
    if NATURAL.match(group):
        return False
    if DRINKS.match(group) and not re.search(r'malt|horlicks|ovaltine|build up|complan', x):
        return False
    return None


def sql_str(v):
    return 'null' if v is None else "'" + str(v).replace("'", "''") + "'"


def sql_num(v):
    return 'null' if v is None else ('%g' % round(v, 4))


rows = []
counts = collections.Counter()
for code, p in prox.items():
    i = inorg.get(code, {})
    v = vit.get(code, {})
    sodium = num(i.get('NA'))
    fibre = num(p.get('AOACFIB'))
    if fibre is None:
        fibre = num(p.get('ENGFIB'))  # older analyses only have NSP fibre
    gluten = gluten_for(p['group'], p['name'])
    counts[gluten] += 1
    vals = [
        "'cofid'", sql_str(code), sql_str(p['name']), sql_str(p['name']), sql_str(p['group']),
        sql_num(None if sodium is None else sodium * 2.5 / 1000),
        sql_num(num(p.get('SATFOD'))), sql_num(num(p.get('CHO'))), sql_num(num(p.get('TOTSUG'))),
        sql_num(fibre), sql_num(num(p.get('PROT'))), sql_num(num(p.get('KCALS'))),
        sql_num(num(i.get('K'))), sql_num(num(i.get('P'))), sql_num(num(v.get('FOLT'))),
        'null' if gluten is None else ('true' if gluten else 'false'), 'true',
    ]
    rows.append('(' + ', '.join(vals) + ')')

cols = ('(source, source_id, name, name_en, food_group, salt_g, sat_fat_g, carbs_g, sugars_g, fiber_g, '
        'protein_g, energy_kcal, potassium_mg, phosphorus_mg, folate_ug, contains_gluten, verified)')
parts = ["-- Generated by app/scripts/import-cofid.py from CoFID 2021 (OHID, Open Government Licence v3.0). Do not edit.\n"]
for k in range(0, len(rows), 500):
    parts.append(
        f'insert into public.foods {cols} values\n' + ',\n'.join(rows[k:k + 500]) +
        '\non conflict (source, source_id) do update set name = excluded.name, name_en = excluded.name_en, '
        'food_group = excluded.food_group, salt_g = excluded.salt_g, sat_fat_g = excluded.sat_fat_g, '
        'carbs_g = excluded.carbs_g, sugars_g = excluded.sugars_g, fiber_g = excluded.fiber_g, '
        'protein_g = excluded.protein_g, energy_kcal = excluded.energy_kcal, potassium_mg = excluded.potassium_mg, '
        'phosphorus_mg = excluded.phosphorus_mg, folate_ug = excluded.folate_ug, '
        'contains_gluten = excluded.contains_gluten, verified = excluded.verified;\n'
    )
out.write_text('\n'.join(parts), encoding='utf-8')
print(f'Wrote {len(rows)} foods to {out}')
print(f"Gluten (estimated): contains {counts[True]} · free {counts[False]} · unknown {counts[None]}")
