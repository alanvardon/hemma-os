"""Check a built scene against the resolved plan, to 5 mm.

blender -b <scene.blend> -P check.py -- <attic.json>
"""
import json
import sys
from pathlib import Path

import bpy

sys.path.insert(0, str(Path(__file__).parent))
from kit import B  # noqa: E402

plan = json.loads(Path(sys.argv[-1]).expanduser().read_text())
TOL, bad, worst, n = .005, [], 0., 0


def near(label, want, points):
    global worst, n
    d = min((p - want).length for p in points)
    worst, n = max(worst, d), n + 1
    if d > TOL:
        bad.append(f'{label}: off by {d * 1000:.1f} mm')


def verts(*names):
    return [o.matrix_world @ v.co for o in bpy.data.objects if o.type == 'MESH' and o.name.split('.')[0] in names for v in o.data.vertices]


def extent(label, points, lo, hi, axes=(0, 1, 2)):
    global worst, n
    for i in axes:
        for want, got in ((lo[i], min(p[i] for p in points)), (hi[i], max(p[i] for p in points))):
            worst, n = max(worst, abs(want - got)), n + 1
            if abs(want - got) > TOL:
                bad.append(f'{label} axis {i}: {got:.4f}, plan {want:.4f}')


g, c = plan['geo'], plan['ceiling']
rooms, part = verts('Bedroom', 'Landing'), verts('Partition')
for x in (0, g['L']):
    near('ridge', B(x, c['ridge'], 0), rooms)
    for s in (-1, 1):
        near('knee wall', B(x, c['knee'], s * g['KZ']), rooms)
for w in plan['windows']:
    for p in w['ceiling']:
        near('window ' + w['id'], B(*p), rooms)
p = plan['partitions'][0]
for s in (-1, 1):
    near('partition', B(p['x'] + s * p['t'] / 2, c['ridge'], 0), part)
    near('door jamb', B(p['x'] + s * p['t'] / 2, 0, p['doorZ'] + s * p['doorW'] / 2), part)
by = {}
for f in plan['furniture']:
    by.setdefault(f['type'], []).append(f)
box = lambda f, h: ((min(q[0] for q in f['corners']), min(-q[1] for q in f['corners']), 0), (max(q[0] for q in f['corners']), max(-q[1] for q in f['corners']), h))
extent('bed', verts('BedFrame', 'Headboard'), *box(by['bed'][0], 1.0))
for i, f in enumerate(sorted(by['nightstand'], key=lambda f: f['z'])):
    extent(f'bedside table {i}', verts(f'Nightstand{i}'), *box(f, f['h']), axes=(0, 1, 2))
lo_hi = [box(f, f['h']) for f in by['dresser']]
extent('chests', verts('Chest'), [min(b[0][i] for b in lo_hi) for i in range(3)], [max(b[1][i] for b in lo_hi) for i in range(3)])
print(f'CHECK {n} points, worst {worst * 1000:.1f} mm, {len(bad)} outside 5 mm')
for b in bad:
    print('CHECK FAIL', b)
sys.exit(bool(bad))
