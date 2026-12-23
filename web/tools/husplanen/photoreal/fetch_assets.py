"""Download CC0 assets from Poly Haven into the private asset folder and log them.

Usage: python3 -I fetch_assets.py <private-dir>
"""
import datetime
import hashlib
import json
import sys
import urllib.request
from pathlib import Path

API = 'https://api.polyhaven.com'
AGENT = {'User-Agent': 'asset-fetch/1.0'}
TEXTURES = {
    'oak_veneer_01': 'floor boards', 'ash_veneer': 'bedside tables', 'white_oak_veneer': 'chests of drawers, threshold',
    'rough_linen': 'bed linen', 'wool_boucle': 'bed upholstery', 'poly_wool_herringbone': 'throw',
    'hessian_230': 'cushion', 'painted_plaster_wall': 'wall relief', 'clay_roof_tiles_02': 'neighbouring roof',
    'cotton_jersey': 'folded jumper',
}
MODELS = {
    'wicker_basket_01': 'basket', 'ceramic_vase_03': 'on the chest',
    'potted_plant_04': 'on the chest', 'tree_small_02': 'outside',
}
MAPS = {'Diffuse', 'nor_gl', 'Rough', 'Displacement'}


def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=120).read()


def save(entry, path):
    if not (path.exists() and hashlib.md5(path.read_bytes()).hexdigest() == entry['md5']):
        path.parent.mkdir(parents=True, exist_ok=True)
        data = get(entry['url'])
        assert hashlib.md5(data).hexdigest() == entry['md5'], path
        path.write_bytes(data)


def main():
    root = Path(sys.argv[1]).expanduser() / 'assets'
    log = []
    for kind, wanted in (('textures', TEXTURES), ('models', MODELS)):
        for name, use in wanted.items():
            info = json.loads(get(f'{API}/info/{name}'))
            files = json.loads(get(f'{API}/files/{name}'))
            folder = root / kind / name
            if kind == 'textures':
                for key in MAPS & files.keys():
                    res = files[key]['2k']
                    ext = 'jpg' if 'jpg' in res else 'png'
                    save(res[ext], folder / f'{key.lower()}.{ext}')
            else:
                if 'gltf' not in files:
                    print('SKIPPED, no glTF:', name)
                    continue
                gltf = files['gltf']['2k' if '2k' in files['gltf'] and 'tree' not in name else '1k']['gltf']
                save(gltf, folder / f'{name}.gltf')
                for rel, entry in gltf['include'].items():
                    target = (folder / rel).resolve()
                    assert target.is_relative_to(folder.resolve()), rel
                    save(entry, target)
            log.append({
                'name': info['name'], 'url': f'https://polyhaven.com/a/{name}', 'author': ', '.join(info['authors']),
                'licence': 'CC0 1.0', 'date': datetime.date.today().isoformat(), 'use': use,
                'size_mm': info.get('dimensions'),
            })
            print(name, sum(f.stat().st_size for f in folder.rglob('*') if f.is_file()) // 1024, 'kB', flush=True)
    (root / 'asset-log.json').write_text(json.dumps(log, indent=1) + '\n')


main()
