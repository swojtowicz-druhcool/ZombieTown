"""Turn balance-sim JSONL into the CSVs the balance report draws.
   python3 scripts/balance/export.py OUT_DIR baseline.jsonl sweep.jsonl combo.jsonl perks.jsonl
"""
import csv
import json
import os
import sys
from collections import defaultdict
from statistics import mean

out = sys.argv[1]
rows = []
for path in sys.argv[2:]:
    src = os.path.basename(path).split('.')[0]
    with open(path) as f:
        for line in f:
            if line.strip():
                r = json.loads(line)
                r['_set'] = src
                rows.append(r)

STAGE = ['1 Dead stir', '2 Surrounded', '3 Something big', '4 The tide', '5 Twin terrors', '6 Abomination', '7 Last stand']
os.makedirs(out, exist_ok=True)


def write(name, header, data):
    with open(os.path.join(out, name), 'w', newline='') as f:
        w = csv.writer(f)
        w.writerow(header)
        w.writerows(data)


def r1(x):
    return round(x, 1)


# Headline variant table: the sweep and combos, average bot, all builds pooled.
def variant_rows(rs, label):
    n = len(rs)
    ttk = [t for r in rs for t in r['eliteTTK']]
    boss_reach = [r for r in rs if r['stage'] >= 5]
    return [label, n, r1(100 * sum(r['win'] for r in rs) / n)] + [r1(100 * sum(r['stage'] >= i for r in rs) / n) for i in range(7)] + [
        r1(mean(r['stages'][0]['level'] for r in rs)),
        r1(mean(r['level'] for r in rs)),
        r1(mean(ttk)) if ttk else '',
        r1(100 * sum(r['bossTTK'] is not None for r in boss_reach) / len(boss_reach)) if boss_reach else '',
        r1(mean(r['time'] for r in rs)),
    ]


hdr = ['variant', 'runs', 'win_pct'] + [f'reach_s{i + 1}' for i in range(7)] + ['level_at_60s', 'final_level', 'elite_ttk_s', 'boss_killed_pct', 'avg_survival_s']
var = defaultdict(list)
for r in rows:
    if r['_set'] in ('sweep',) or (r['_set'] == 'combo' and r['skill'] == 'average'):
        var[r['tune']].append(r)
order = ['shipped', 'spawn x0.5', 'cap 40', 'bite x0.6', 'ring x0.5', 'elite+boss hp x0.35', 'zombie hp x0.6', 'xp x2']
labels = order + sorted(k for k in var if k not in order)
write('variants.csv', hdr, [variant_rows(var[k], k) for k in labels if k in var])

# Skill comparison: shipped baseline vs. proposal A, by bot skill.
skill_rows = []
for label, pick in [('shipped', lambda r: r['_set'] == 'baseline'), ('proposal A', lambda r: r['_set'] == 'combo' and r['tune'].startswith('A:'))]:
    for sk in ['novice', 'average', 'skilled']:
        rs = [r for r in rows if pick(r) and r['skill'] == sk]
        if rs:
            skill_rows.append([label, sk, len(rs), r1(100 * sum(r['win'] for r in rs) / len(rs))] + [r1(100 * sum(r['stage'] >= i for r in rs) / len(rs)) for i in range(7)])
write('by_skill.csv', ['game', 'bot', 'runs', 'win_pct'] + [f'reach_s{i + 1}' for i in range(7)], skill_rows)

# Shipped baseline by perk strategy.
b = defaultdict(list)
for r in rows:
    if r['_set'] == 'baseline':
        b[r['build']].append(r)
write('by_build.csv', ['build', 'runs', 'win_pct', 'reach_s3_pct', 'avg_survival_s', 'final_level'],
      [[k, len(v), r1(100 * sum(x['win'] for x in v) / len(v)), r1(100 * sum(x['stage'] >= 2 for x in v) / len(v)), r1(mean(x['time'] for x in v)), r1(mean(x['level'] for x in v))]
       for k, v in sorted(b.items(), key=lambda kv: -mean(x['time'] for x in kv[1]))])

# Per stage, shipped baseline vs proposal A (average + novice pooled): damage in by origin, damage out, deaths.
stage_rows = []
for label, pick in [('shipped', lambda r: r['_set'] == 'baseline'), ('proposal A', lambda r: r['_set'] == 'combo' and r['tune'].startswith('A:'))]:
    rs = [r for r in rows if pick(r)]
    for i in range(7):
        ss = [(r['stages'][i], r['stageOrigin'][i]) for r in rs if len(r['stages']) > i]
        if not ss:
            stage_rows.append([label, STAGE[i], 0, 0, '', '', '', '', '', '', '', '', ''])
            continue
        org = defaultdict(float)
        for _, o in ss:
            for k, v in o.items():
                org[k] += v / len(ss)
        died = sum(1 for r in rs if not r['win'] and r['stage'] == i)
        stage_rows.append([label, STAGE[i], len(ss), r1(100 * died / len(ss)),
                           r1(org['trickle']), r1(org['ring']), r1(org['elite']), r1(org['boss'] + org['summon']), r1(org['spikes']),
                           r1(mean(s['dealt'] for s, _ in ss)), r1(mean(s['kills'] for s, _ in ss)), r1(mean(s['level'] for s, _ in ss)),
                           r1(mean(s['zombiesPeak'] for s, _ in ss))])
write('stages.csv', ['game', 'stage', 'runs_reaching', 'died_here_pct', 'dmg_in_trickle', 'dmg_in_ring', 'dmg_in_elite', 'dmg_in_boss', 'dmg_in_spikes',
                     'dmg_out', 'kills', 'level_at_end', 'peak_zombies'], stage_rows)

# Where damage out and healing come from, proposal A.
src = defaultdict(float)
heal = defaultdict(float)
ra = [r for r in rows if r['_set'] in ('combo', 'perks') and r['tune'].startswith('A:')]
for r in ra:
    for k, v in r['dealtBySource'].items():
        src[k] += v / len(ra)
    for k, v in r['healBySource'].items():
        if v > 0:
            heal[k] += v / len(ra)
write('damage_out.csv', ['source', 'avg_per_run'], [[k, r1(v)] for k, v in sorted(src.items(), key=lambda kv: -kv[1])])
write('healing.csv', ['source', 'avg_per_run'], [[k, r1(v)] for k, v in sorted(heal.items(), key=lambda kv: -kv[1]) if v >= 0.5])

# Perks, from random-draft runs on proposal A.
pr = [r for r in rows if r['_set'] == 'perks']
if pr:
    base_win = 100 * sum(r['win'] for r in pr) / len(pr)
    # Ranks at 120s are what decide the mid game; use final ranks for runs, compare survival.
    perks = sorted({p for r in pr for p in r['perks']})
    prow = []
    for p in perks:
        w = [r for r in pr if r['perks'].get(p)]
        wo = [r for r in pr if not r['perks'].get(p)]
        dmg = mean(r['dealtBySource'].get({'orbit': 'buzzsaw', 'sentry': 'sentry', 'storm': 'storm', 'explode': 'explode', 'shatter': 'shatter', 'charge': 'charge', 'exec': 'executioner'}.get(p, '_'), 0) for r in w) if w else 0
        prow.append([p, len(w), r1(100 * len(w) / len(pr)), r1(100 * sum(r['win'] for r in w) / len(w)) if w else '',
                     r1(100 * sum(r['win'] for r in wo) / len(wo)) if wo else '', r1(dmg)])
    write('perks.csv', ['perk', 'runs_with', 'taken_pct', 'win_pct_with', 'win_pct_without', 'own_damage_per_run'], prow)
    print('perk runs', len(pr), 'base win', base_win)

# Survival curve, shipped vs A: % alive at each 10s.
curve = []
for label, pick in [('shipped', lambda r: r['_set'] == 'baseline' and r['skill'] == 'average'), ('proposal A', lambda r: r['_set'] == 'combo' and r['tune'].startswith('A:') and r['skill'] == 'average')]:
    rs = [r for r in rows if pick(r)]
    for t in range(0, 421, 10):
        curve.append([label, t, r1(100 * sum(1 for r in rs if r['win'] or r['time'] > t) / len(rs))])
write('survival.csv', ['game', 'second', 'alive_pct'], curve)
print('wrote', sorted(os.listdir(out)))
