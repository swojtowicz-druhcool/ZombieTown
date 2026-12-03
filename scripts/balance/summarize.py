"""Summarize balance-sim JSONL into the tables the report uses.
   python3 scripts/balance/summarize.py runs.jsonl [more.jsonl ...] > summary.json
"""
import json
import sys
from collections import defaultdict
from statistics import mean, median

STAGES = ['The dead stir', 'Surrounded', 'Something big', 'The tide', 'Twin terrors', 'The Abomination', 'Last stand']

rows = []
for path in sys.argv[1:]:
    with open(path) as f:
        rows += [json.loads(line) for line in f if line.strip()]


def group(keyf):
    out = defaultdict(list)
    for r in rows:
        out[keyf(r)].append(r)
    return out


def pct(xs):
    return round(100 * sum(xs) / len(xs), 1) if xs else 0


def summarize(rs):
    n = len(rs)
    reached = [sum(1 for r in rs if r['stage'] >= i) / n * 100 for i in range(7)]
    died_in = [sum(1 for r in rs if not r['win'] and r['stage'] == i) for i in range(7)]
    taken = defaultdict(float)
    dealt = defaultdict(float)
    heal = defaultdict(float)
    origin = defaultdict(float)
    for r in rs:
        for k, v in r['takenBySource'].items():
            taken[k] += v / n
        for k, v in r['dealtBySource'].items():
            dealt[k] += v / n
        for k, v in r['healBySource'].items():
            if v:
                heal[k] += v / n
        for k, v in r.get('takenByOrigin', {}).items():
            origin[k] += v / n
    # Per-stage, over the runs that reached the stage.
    per_stage = []
    for i in range(7):
        ss = [r['stages'][i] for r in rs if len(r['stages']) > i]
        so = [r['stageOrigin'][i] for r in rs if len(r.get('stageOrigin', [])) > i]
        if not ss:
            per_stage.append(None)
            continue
        org = defaultdict(float)
        for o in so:
            for k, v in o.items():
                org[k] += v / len(so)
        per_stage.append({
            'n': len(ss),
            'taken': round(mean(s['taken'] for s in ss), 1),
            'dealt': round(mean(s['dealt'] for s in ss), 1),
            'kills': round(mean(s['kills'] for s in ss), 1),
            'level': round(mean(s['level'] for s in ss), 1),
            'minHpPct': round(mean((s['minHp'] if s['minHp'] is not None else (s['maxHp'] or 100)) / max(1, s['maxHp'] or 100) for s in ss) * 100, 1),
            'peak': round(mean(s['zombiesPeak'] for s in ss), 1),
            'origin': {k: round(v, 1) for k, v in org.items()},
        })
    return {
        'n': n,
        'win': pct([r['win'] for r in rs]),
        'time': round(mean(r['time'] for r in rs), 1),
        'medianTime': round(median(r['time'] for r in rs), 1),
        'level': round(mean(r['level'] for r in rs), 1),
        'kills': round(mean(r['kills'] for r in rs), 1),
        'reached': [round(x, 1) for x in reached],
        'diedIn': died_in,
        'taken': {k: round(v, 1) for k, v in sorted(taken.items(), key=lambda x: -x[1])},
        'dealt': {k: round(v, 1) for k, v in sorted(dealt.items(), key=lambda x: -x[1])},
        'heal': {k: round(v, 1) for k, v in sorted(heal.items(), key=lambda x: -x[1])},
        'origin': {k: round(v, 1) for k, v in sorted(origin.items(), key=lambda x: -x[1])},
        'deathCause': dict(sorted(defaultdict(int, {c: sum(1 for r in rs if r['deathCause'] == c) for c in {r['deathCause'] for r in rs if r['deathCause']}}).items(), key=lambda x: -x[1])),
        'perStage': per_stage,
        'bossAliveAtStage7': pct([r['bossAliveAtStage7'] for r in rs if r['stage'] >= 6]),
        'eliteTTK': round(mean([t for r in rs for t in r['eliteTTK']]), 1) if any(r['eliteTTK'] for r in rs) else None,
        'bossTTK': round(mean([r['bossTTK'] for r in rs if r['bossTTK'] is not None]), 1) if any(r['bossTTK'] is not None for r in rs) else None,
        'bossKilled': pct([r['bossTTK'] is not None for r in rs if r['stage'] >= 5]),
        'levelAt60': round(mean(r['stages'][0]['level'] for r in rs), 1),
        'peakZombies': round(mean(r['peakZombies'] for r in rs), 1),
    }


def perk_stats(rs):
    """Pick rate and outcome for each perk, from runs where perks were drafted at random."""
    out = {}
    perks = sorted({p for r in rs for p in r['perks']})
    for p in perks:
        took = [r for r in rs if r['perks'].get(p)]
        not_took = [r for r in rs if not r['perks'].get(p)]
        out[p] = {
            'runsWith': len(took),
            'pickPct': round(100 * len(took) / len(rs), 1),
            'timeWith': round(mean(r['time'] for r in took), 1) if took else None,
            'timeWithout': round(mean(r['time'] for r in not_took), 1) if not_took else None,
            'winWith': pct([r['win'] for r in took]),
        }
    return out


result = {
    'total': len(rows),
    'byTune': {},
}
for tune, rs in group(lambda r: r.get('tune', 'shipped')).items():
    t = {'all': summarize(rs), 'bySkill': {}, 'byBuild': {}, 'bySkillBuild': {}}
    for k, g in group(lambda r: r['skill']).items():
        if r_t := [r for r in g if r.get('tune', 'shipped') == tune]:
            t['bySkill'][k] = summarize(r_t)
    for k, g in group(lambda r: r['build']).items():
        if r_t := [r for r in g if r.get('tune', 'shipped') == tune]:
            t['byBuild'][k] = summarize(r_t)
    for k, g in group(lambda r: (r['skill'], r['build'])).items():
        if r_t := [r for r in g if r.get('tune', 'shipped') == tune]:
            s = summarize(r_t)
            t['bySkillBuild'][f'{k[0]}/{k[1]}'] = {'n': s['n'], 'win': s['win'], 'time': s['time'], 'reached': s['reached']}
    rand = [r for r in rs if r['build'] == 'random']
    if rand:
        t['perks'] = perk_stats(rand)
    # HP trace: median hp at each 5s mark, over the runs still alive.
    traces = defaultdict(list)
    for r in rs:
        for i, h in enumerate(r['hpTrace']):
            traces[(r['skill'], i)].append(h)
    t['hpTrace'] = {s: [round(median(traces[(s, i)]), 1) if traces[(s, i)] else None for i in range(85)] for s in {r['skill'] for r in rs}}
    result['byTune'][tune] = t

json.dump(result, sys.stdout, indent=1)
