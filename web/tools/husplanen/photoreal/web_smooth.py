"""Clean the furniture's light by where it is in the room.

    uv run --with numpy --with scipy python web_smooth.py <private-dir> <preset>

A light map cuts an armrest into strips and scatters them over the sheet.
Denoised one by one they disagree where they meet. Here each texel averages the
nearest raw samples in space, whatever strip or sheet they are on, as long as
they face the same way and are about as bright: shadow edges stay.
"""
import json
import sys
import time
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree

sys.path.insert(0, str(Path(__file__).parent))
from atlas import fill, rgb9e5  # noqa: E402

root, preset = Path(sys.argv[1]).expanduser(), sys.argv[2]
SHEETS, NEAR = ('room', 'soft', 'props', 'trim'), 40
scene = json.loads((root / 'web/scene.json').read_text())
blob = (root / 'web/scene.bin').read_bytes()
t0 = time.time()


def get(span, kind):
    return np.frombuffer(blob, kind, span[1], span[0])


def places(sheet, w, h):
    """Position and normal at the centre of every covered texel."""
    P, N, best = np.zeros((h * w, 3), 'f4'), np.zeros((h * w, 3), 'f4'), np.full(h * w, -9., 'f4')
    for m in (m for m in scene['meshes'] if m['light'] == sheet):
        tri = get(m['index'], '<u4').reshape(-1, 3)
        uv = get(m['uv1'], '<u2').reshape(-1, 2)[tri] / 65535 * (w, h) - .5
        pos, nor = get(m['position'], '<f4').reshape(-1, 3)[tri], get(m['normal'], 'i1').reshape(-1, 4)[tri][..., :3] / 127
        lo = np.maximum(np.floor(uv.min(1)), 0).astype(int)
        n = np.minimum(np.ceil(uv.max(1)).astype(int) + 1, (w, h)) - lo
        a, b, c = uv[:, 0], uv[:, 1], uv[:, 2]
        det = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (c[:, 0] - a[:, 0]) * (b[:, 1] - a[:, 1])
        ok = np.nonzero((np.abs(det) > 1e-9) & (n > 0).all(1))[0]
        size = n[ok].prod(1)
        cut = np.searchsorted(np.cumsum(size), np.arange(4_000_000, size.sum() + 4_000_000, 4_000_000)) + 1
        for part in np.split(ok, cut[cut < len(ok)]):
            k = n[part].prod(1)
            i = part.repeat(k)
            j = np.arange(k.sum()) - (np.cumsum(k) - k).repeat(k)
            x, y = lo[i, 0] + j % n[i, 0], lo[i, 1] + j // n[i, 0]
            v = ((x - a[i, 0]) * (c[i, 1] - a[i, 1]) - (c[i, 0] - a[i, 0]) * (y - a[i, 1])) / det[i]
            u = ((b[i, 0] - a[i, 0]) * (y - a[i, 1]) - (x - a[i, 0]) * (b[i, 1] - a[i, 1])) / det[i]
            bary = np.stack([1 - u - v, v, u], 1)
            # How far outside, in texels: a little is fine, the texel is still seen
            e = np.stack([np.hypot(*(c - b)[i].T), np.hypot(*(a - c)[i].T), np.hypot(*(b - a)[i].T)], 1)
            out = (bary * np.abs(det[i])[:, None] / np.maximum(e, 1e-9)).min(1)
            s = np.nonzero(out > -1)[0]
            s = s[np.argsort(out[s])]
            at = y[s] * w + x[s]
            s = s[out[s] >= best[at]]
            at = y[s] * w + x[s]
            q = np.clip(bary[s], 0, 1)
            q /= q.sum(1, keepdims=True)
            best[at] = out[s]
            P[at], N[at] = (pos[i[s]] * q[..., None]).sum(1), (nor[i[s]] * q[..., None]).sum(1)
    N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-6)
    return P, N, best > -9


pool, sheets = [], {}
for g in SHEETS:
    z = np.load(root / f'build/raw/{preset}/{g}.npz')
    h, w = z['mask'].shape
    P, N, hit = places(g, w, h)
    good = np.nonzero(hit & z['mask'].ravel())[0]
    clean = z['clean'].reshape(-1, 3)
    use = clean if g == 'room' else z['raw'].reshape(-1, 3)
    pool.append((P[good], N[good], use[good], clean[good]))
    sheets[g] = P, N, hit, (h, w)
    print(f'{g}: {hit.mean():.2f} covered, {len(good)} samples, {time.time() - t0:.0f} s', flush=True)
SP, SN, light, clean = (np.concatenate(x) for x in zip(*pool))
tree = cKDTree(SP, balanced_tree=False, compact_nodes=False)
tone = np.log(clean @ np.array([.2126, .7152, .0722], 'f4') + 1e-3)
print(f'pooled {len(SP)} samples, {time.time() - t0:.0f} s', flush=True)

for g in SHEETS[1:]:
    P, N, hit, (h, w) = sheets[g]
    at, res = np.nonzero(hit)[0], np.zeros((h * w, 3), 'f4')
    for part in np.array_split(at, max(1, len(at) // 250_000)):
        d, j = tree.query(P[part], NEAR, workers=-1)
        facing = np.clip(np.einsum('nc,nkc->nk', N[part], SN[j]), 0, 1) ** 12
        k = facing * np.exp(-(d / np.maximum(d[:, -1:], 1e-6)) ** 2 * 1.5)
        near = tone[j]
        # The middle tone of the samples facing the same way: a stray black texel cannot sway it
        same = facing > .4
        ranked = np.sort(np.where(same, near, np.inf), 1)
        typical = np.where(same.any(1), ranked[np.arange(len(part)), np.maximum(same.sum(1) - 1, 0) // 2], np.median(near, 1))[:, None]
        k = k * np.exp(-((near - typical) / .45) ** 2) + 1e-9 * np.exp(-d / .01)
        res[part] = np.einsum('nk,nkc->nc', k, light[j]) / k.sum(1, keepdims=True)
    a = fill(res.reshape(h, w, 3), hit.reshape(h, w))
    (root / f'web/{preset}/light-{g}.bin').write_bytes(rgb9e5(a).tobytes())
    print(f'SMOOTHED {g} mean {res[at].mean():.3f}, {time.time() - t0:.0f} s', flush=True)
