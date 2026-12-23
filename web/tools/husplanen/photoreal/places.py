"""Where in the hallway and on its stairs someone, or a camera, may be."""
import random


def inside(x, z, poly):
    """Is a point of the plan inside a convex or concave outline?"""
    odd = False
    for (ax, az), (bx, bz) in zip(poly, poly[1:] + poly[:1]):
        if (az > z) != (bz > z) and x < ax + (z - az) / (bz - az) * (bx - ax):
            odd = not odd
    return odd


def hallway(plan, seed=1):
    """Endless app-space points: most in the hallway, the rest up and down both
    stairs, at their foot, and on the landing round the opening."""
    rnd = random.Random(seed)
    b, st, old, KZ = plan['below'], plan['stairs'][0], plan['oldStairs'], plan['geo']['KZ']
    y0, top, h, sw, L = b['y0'], -b['slab'], b['hall'], b['sw'], plan['geo']['L']
    steps = [(t, 1.95, .45) for t in old['treads']] + [(t, 1.95, .45) for t in st['treads']]
    size = lambda poly: abs(sum(ax * bz - bx * az for (ax, az), (bx, bz) in zip(poly, poly[1:] + poly[:1]))) / 2  # noqa: E731
    west = min(q[0] for t in old['treads'] for q in t['poly'])
    hole = [min(q[0] for q in st['opening']), max(q[0] for q in st['opening']), min(q[1] for q in st['opening']), max(q[1] for q in st['opening'])]
    ridge, knee = plan['ceiling']['ridge'], plan['ceiling']['knee']
    under = lambda x, z: next((t['y'] for t in st['treads'] if inside(x, z, t['poly'])), None)  # noqa: E731
    while True:
        kind = rnd.random()
        if kind < .58:  # the hallway itself, and the air over the old stairs
            x, z, y = rnd.uniform(h['xw'], L), rnd.uniform(h['za'], h['zb']), rnd.uniform(y0, top)
            t = under(x, z)
            if t is not None and t - .3 < y < t + .2:
                continue
            yield x, y, z
        elif kind < .70:  # at the foot of the old stairs, under the floor
            x = rnd.uniform(west - 1.49, west)
            yield x, rnd.uniform(old['foot'], y0 - .25), rnd.uniform(sw['z0'], sw['z1'])
        elif kind < .92:  # on a step
            t, high, low = rnd.choices(steps, [size(s[0]['poly']) for s in steps])[0]
            xs, zs = zip(*t['poly'])
            x, z = rnd.uniform(min(xs), max(xs)), rnd.uniform(min(zs), max(zs))
            if inside(x, z, t['poly']):
                yield x, t['y'] + rnd.uniform(low, high), z
        else:
            x, z, y = rnd.uniform(hole[0] - .5, hole[1]), rnd.uniform(hole[2], hole[3] + .5), rnd.uniform(.8, 1.7)
            if y < ridge - (ridge - knee) * abs(z) / KZ - .1 and abs(z) < KZ - .1:
                yield x, y, z


def spots(plan, count, margin=.08, seed=1):
    """`count` of them, clear of the walls by `margin`."""
    b, KZ = plan['below'], plan['geo']['KZ']
    h, L = b['hall'], plan['geo']['L']
    out = []
    for x, y, z in hallway(plan, seed):
        wall = b['inner'] if y < b['y0'] else h['zb'] if y < 0 else KZ
        if x < L - margin and x > h['xw'] + margin and h['za'] + margin < z < wall - margin:
            out.append((x, y, z))
            if len(out) == count:
                return out


def people(plan, count, seed=7):
    """Eyes of `count` people standing about: in the hallway, on both stairs, at
    their foot and on the landing."""
    rnd = random.Random(seed)
    b, old, st, L = plan['below'], plan['oldStairs'], plan['stairs'][0], plan['geo']['L']
    h, steps, out = b['hall'], old['treads'] + st['treads'], []
    west = min(q[0] for t in old['treads'] for q in t['poly'])
    while len(out) < count:
        kind, up = rnd.random(), rnd.uniform(1.4, 1.8)
        if kind < .3:
            x, z = rnd.uniform(h['xw'] + .25, L - .25), rnd.uniform(h['za'] + .25, h['zb'] - .25)
            if not any(inside(x, z, t['poly']) for t in steps):
                out.append((x, b['y0'] + up, z))
        elif kind < .4:
            out.append((rnd.uniform(west - .6, west), old['foot'] + up, rnd.uniform(b['sw']['z0'] + .2, b['sw']['z1'] - .2)))
        elif kind < .5:
            xs, zs = zip(*st['opening'])
            out.append((rnd.uniform(min(xs) - .5, max(xs)), up, rnd.uniform(max(zs) - .2, max(zs) + .8)))
        else:
            t = rnd.choice(old['treads'] if kind < .8 else st['treads'])
            xs, zs = zip(*t['poly'])
            x, z = rnd.uniform(min(xs), max(xs)), rnd.uniform(min(zs), max(zs))
            if inside(x, z, t['poly']):
                out.append((x, t['y'] + up, z))
    return out
