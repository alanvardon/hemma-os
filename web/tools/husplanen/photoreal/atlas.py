"""Light maps as arrays. Plain numpy, shared by web_bake.py and web_smooth.py."""
import numpy as np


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


def rgb9e5(a):
    a = np.clip(a, 0, 65408).astype('f8')
    m = np.maximum(a.max(-1), 1e-9)
    e = np.maximum(-16, np.floor(np.log2(m))) + 16
    d = 2.0 ** (e - 24)
    over = np.floor(m / d + .5) == 512
    e, d = e + over, d * (1 + over)
    q = np.floor(a / d[..., None] + .5).astype('u4')
    return (q[..., 0] | q[..., 1] << 9 | q[..., 2] << 18 | e.astype('u4') << 27).astype('<u4')
