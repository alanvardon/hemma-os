"""Check a built scene against the resolved plan, to 5 mm.

blender -b <scene.blend> -P check.py -- <attic.json>
"""
import json
import sys
from pathlib import Path

import bpy
from mathutils import Vector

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
    near('partition', B(p['x'] + s * p['t'] / 2, c['ridge'] + .006, 0), part)  # its edge stands 6 mm into the plaster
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
if verts('Tread01'):  # built with its landing
    st = plan['stairs'][0]
    # The outer ends sit 10 mm inside the string
    x1, z0 = max(q[0] for q in st['opening']) - .010, min(q[1] for q in st['opening']) + .010
    for i, t in enumerate(st['treads']):
        for q in t['front']:
            near(f'tread {i + 1}', B(min(q[0], x1), t['y'], max(q[1], z0)), verts(f'Tread{i + 1:02}'))
    for x, z in st['opening']:
        near('stair opening', B(x, -plan['below']['slab'], z), verts('HallCeiling'))
    (x, z), r = st['post'], .045
    extent('stair post', verts('StairPost'), (x - r, -z - r, -st['drop']), (x + r, -z + r, 0))
    middle = lambda o: [(min(q) + max(q)) / 2 for q in zip(*(o.matrix_world @ v.co for v in o.data.vertices))]
    at = {k: [middle(o) for o in bpy.data.objects if o.name.split('.')[0] == k] for k in ('Newel', 'Baluster', 'Handrail')}
    for r in st['rails']:
        if r['kind'] == 'box':
            near('railing post', B(r['at'][0], 0, r['at'][2]), [Vector((q[0], q[1], 0)) for k in ('Newel', 'Baluster') for q in at[k]])
        elif abs(r['from'][1] - r['to'][1]) < 1e-6:
            near('handrail', (B(*r['from']) + B(*r['to'])) / 2, [Vector(q) for q in at['Handrail']])
    nooks = [('Storage', s['xe'] + .04, s['zf'], s) for s in plan['storage']] + [('Closet', q['xi'] + q['dir'] * .04, q['zd'], q) for q in plan['closets']]
    for name, free, z, q in nooks:
        front = z - q['sg'] * .04
        near(name + ' corner', B(free, -.022, front), verts(name))
        for k in (-1, 1):
            near(name + ' door', B(q['dc'] + k * q['dw'] / 2, -.022, front), verts(name))
if verts('Hallway'):  # built with the hallway below
    b, o, L = plan['below'], plan['oldStairs'], g['L']
    y0, h, skin = b['y0'], b['hall'], verts('Hallway')
    for x in (h['xw'], L):
        for y in (y0, -b['slab'] + .003):
            near('hallway corner', B(x, y, h['zb']), skin)
    w = b['window']
    for z in (w['z0'], w['z0'] + w['w']):
        for y in (w['sill'], w['sill'] + w['h']):
            near('hallway window', B(L, y0 + y, z), skin)
    leaves = [[o.matrix_world @ v.co for v in o.data.vertices] for o in bpy.data.objects if o.name.split('.')[0] == 'HallLeaf']
    for q in [q for q in b['parts'] if q['kind'] == 'door']:
        k = 1 if q['door']['wall'] == 'W' else 0  # the axis its wall runs along
        at, half = B(q['x'], q['y'], q['z']), q['door']['w'] / 2
        l = min(leaves, key=lambda vs: (sum(vs, Vector()) / len(vs) - at - Vector((0, 0, q['dh'] / 2))).length)
        for side, end in ((-1, min), (1, max)):  # a leaf that closes against a stop is 14 mm narrower than its opening, others 2 mm
            gap = side * (at[k] + side * half - end(v[k] for v in l))
            near(f"door {q['door']['wall']} {q['door']['w']}", Vector(), [Vector((min((abs(gap - g), g) for g in (.0015, .0135))[0], 0, 0))])
    x1, z0 = L - .010, h['za'] + .010
    for i, t in enumerate(o['treads']):
        for q in t['front']:
            near(f'old tread {i + 1}', B(min(q[0], x1), t['y'], max(q[1], z0)), verts(f'TreadOld{i + 1:02}'))
    for q in b['parts']:
        if q['kind'] == 'box' and q['mat'] == 'trim' and q['h'] > .3 and q['w'] < .05:
            near('screen', B(q['x'], q['y'], q['z']), [Vector(middle(s)) for s in bpy.data.objects if s.name.split('.')[0] in ('HallSlat', 'HallBaluster')])
    q = next(q for q in b['parts'] if q['kind'] == 'lampDisc')
    near('ceiling lamp', B(q['x'], 0, q['z']), [Vector((*middle(s)[:2], 0)) for s in bpy.data.objects if s.name == 'HallLamp'])
print(f'CHECK {n} points, worst {worst * 1000:.1f} mm, {len(bad)} outside 5 mm')
for b in bad:
    print('CHECK FAIL', b)
sys.exit(bool(bad))
