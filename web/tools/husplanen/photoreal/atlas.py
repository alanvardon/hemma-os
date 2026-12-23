"""Light maps as arrays. Plain numpy, for web_bake.py."""
import numpy as np


def grow(rgb, mask, steps):
    """Carry each chart's own light outwards. Charts lie twice this far apart,
    so none ever borrows a neighbour's."""
    a, m = rgb * mask[..., None], mask.astype('f4')
    for _ in range(steps):
        A, M = np.pad(a, ((1, 1), (1, 1), (0, 0))), np.pad(m, 1)
        s, n = np.zeros_like(a), np.zeros_like(m)
        for i in (0, 1, 2):
            for j in (0, 1, 2):
                k = 1. if i == 1 or j == 1 else .5
                s += k * A[i:i + a.shape[0], j:j + a.shape[1]]
                n += k * M[i:i + m.shape[0], j:j + m.shape[1]]
        new = (m == 0) & (n > 0)
        a[new], m[new] = s[new] / n[new][:, None], 1
    return a, m > 0


def soften(rgb, mask, r):
    """Mean over a (2r+1)-square, counting only the texels in `mask`."""
    a = np.dstack([rgb * mask[..., None], mask]).astype('f8')
    for axis in (0, 1):
        a = np.moveaxis(a, axis, 0)
        c = np.cumsum(np.concatenate([np.zeros((r + 1, *a.shape[1:])), a, np.zeros((r, *a.shape[1:]))]), 0)
        a = np.moveaxis(c[2 * r + 1:] - c[:-2 * r - 1], 0, axis)
    return (a[..., :3] / np.maximum(a[..., 3:], .5)).astype('f4'), a[..., 3] > .5


def fill(rgb, mask):
    """Push-pull: extend charts into the empty space between them."""
    levels, a, m = [], rgb * mask[..., None], mask.astype('f4')
    while min(m.shape) > 1:
        levels.append((a, m))
        h, w = (m.shape[0] + 1) // 2, (m.shape[1] + 1) // 2
        A, M = np.zeros((h, w, 3), 'f4'), np.zeros((h, w), 'f4')
        for i in (0, 1):
            for j in (0, 1):
                s, t = a[i::2, j::2], m[i::2, j::2]
                A[:s.shape[0], :s.shape[1]] += s
                M[:t.shape[0], :t.shape[1]] += t
        k = np.maximum(M, 1e-6)[..., None]
        a, m = np.where(M[..., None] > 0, A / k, 0), (M > 0).astype('f4')
    for fa, fm in reversed(levels):
        up = a.repeat(2, 0).repeat(2, 1)
        up = np.pad(up, ((1, 1), (1, 1), (0, 0)), 'edge')  # blurred, or its blocks survive as edges
        up = (up[:-2] + 2 * up[1:-1] + up[2:]) / 4
        up = ((up[:, :-2] + 2 * up[:, 1:-1] + up[:, 2:]) / 4)[:fa.shape[0], :fa.shape[1]]
        a = np.where(fm[..., None] > 0, fa, up)
    return a


def surround(rgb, mask):
    """What a denoiser should see beyond a chart's edge: the same light, just as
    noisy. Next to calm padding it takes the chart's own noise for detail.
    Seven texels reach no neighbour, as charts lie sixteen apart."""
    a, near = soften(rgb, mask, 7)
    a = soften(fill(a, near), np.ones_like(mask), 2)[0]
    rough = np.clip(rgb / np.maximum(soften(rgb, mask, 4)[0], 1e-6), 0, 4)
    rng, (h, w) = np.random.default_rng(5), mask.shape
    y, x = np.nonzero(~mask)
    all_y, all_x = np.nonzero(mask)
    k = rng.integers(0, len(all_y), len(y))
    from_y, from_x = all_y[k], all_x[k]
    for reach in (96, 48, 24, 12):  # prefer noise from close by
        p, q = np.clip(y + rng.integers(-reach, reach + 1, len(y)), 0, h - 1), np.clip(x + rng.integers(-reach, reach + 1, len(y)), 0, w - 1)
        ok = mask[p, q]
        from_y, from_x = np.where(ok, p, from_y), np.where(ok, q, from_x)
    a[y, x] *= rough[from_y, from_x]
    return a


def rgb9e5(a):
    a = np.clip(a, 0, 65408).astype('f8')
    m = np.maximum(a.max(-1), 1e-9)
    e = np.maximum(-16, np.floor(np.log2(m))) + 16
    d = 2.0 ** (e - 24)
    over = np.floor(m / d + .5) == 512
    e, d = e + over, d * (1 + over)
    q = np.floor(a / d[..., None] + .5).astype('u4')
    return (q[..., 0] | q[..., 1] << 9 | q[..., 2] << 18 | e.astype('u4') << 27).astype('<u4')
