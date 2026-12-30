"""Turns what map_extract.py saved into one tile file: python3 map_tiles.py in_dir maps/amman.pmtiles   Needs: pip install tippecanoe"""
import json, os, subprocess, sys
SRC, OUT = sys.argv[1:3]
ROAD = {'motorway': (1, 7), 'trunk': (1, 7), 'primary': (2, 9), 'secondary': (3, 10), 'tertiary': (4, 12), 'residential': (5, 13), 'unclassified': (5, 13), 'living_street': (5, 13), 'service': (6, 14), 'pedestrian': (6, 14)}
GREEN = {'park', 'horticulture', 'recreation_ground', 'protected', 'cemetery'}
def lines(n):
    for l in open(os.path.join(SRC, n + '.geojsonl')): yield json.loads(l)
def keep(n, f):
    p = f['properties']; name = {k: p[k] for k in ('en', 'ar') if k in p}
    if n == 'roads':
        r = ROAD.get(p.get('class'))
        return r and ({'r': r[0], **(name if r[0] < 5 else {})}, r[1])
    if n == 'water': return f['geometry']['type'] in ('Polygon', 'MultiPolygon') and ({}, 9)
    if n == 'land':
        if p.get('class') in ('pitch', 'stadium', 'track'): return {'k': 'pitch'}, 12
        return p.get('kind') in GREEN and ({'k': 'green'}, 10)
    if n == 'places': return name and p['kind'] in ('locality', 'macrohood', 'neighborhood') and ({'k': {'city': 'city', 'town': 'town'}.get(p.get('class'), 'area' if p['kind'] == 'macrohood' else 'hood'), **name}, {'city': 7, 'town': 9}.get(p.get('class'), 11 if p['kind'] == 'macrohood' else 12))
    return {'h': min(p.get('h') or 9, 200)}, 14
args = []
for n in ('water', 'land', 'roads', 'buildings', 'places'):
    path = os.path.join(SRC, n + '.tile.json')
    with open(path, 'w') as o:
        for f in lines(n):
            k = keep(n, f)
            if k: o.write(json.dumps({'type': 'Feature', 'properties': k[0], 'tippecanoe': {'minzoom': k[1]}, 'geometry': f['geometry']}, ensure_ascii=False) + '\n')
    args += ['-L', f'{n}:{path}']
subprocess.run(['tippecanoe', '-o', OUT, '--force', '-q', '-Z7', '-z14', '--simplification=6', '--coalesce', '--reorder', '--no-tile-size-limit', '--drop-rate=1', '-A', '© OpenStreetMap contributors, Overture Maps Foundation', *args], check=True)
