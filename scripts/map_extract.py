"""Cuts one city out of the open Overture Maps data: python3 map_extract.py west,south,east,north out_dir
Needs: pip install pyarrow requests shapely. See docs/how-it-works.md, "City maps"."""
import io, json, os, re, sys, time
from concurrent.futures import ThreadPoolExecutor
import pyarrow.parquet as pq, requests
from shapely import from_wkb, to_geojson

RELEASE = '2026-12-16.0'
HOST = 'https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/'
W, S, E, N = map(float, sys.argv[1].split(','))
OUT = sys.argv[2]
http = requests.Session()
http.mount('https://', requests.adapters.HTTPAdapter(pool_maxsize=64, max_retries=4))

class Remote(io.RawIOBase):
    """A file read in ranges, so only the wanted part of each big file is downloaded."""
    def __init__(self, key, size): self.url, self.size, self.at, self.tail = HOST + key, size, 0, None
    def readable(self): return True
    def seekable(self): return True
    def tell(self): return self.at
    def seek(self, o, how=0): self.at = o if how == 0 else self.at + o if how == 1 else self.size + o; return self.at
    def get(self, a, b):
        for k in range(4):
            r = http.get(self.url, headers={'Range': f'bytes={a}-{b - 1}'}, timeout=120)
            if r.status_code == 206 and len(r.content) == b - a: return r.content
            time.sleep(k + 1)
        raise IOError(self.url)
    def read(self, n=-1):
        n = self.size - self.at if n is None or n < 0 else min(n, self.size - self.at)
        if n <= 0: return b''
        start = max(0, self.size - 2_000_000)
        if self.at >= start:
            if self.tail is None: self.tail = self.get(start, self.size)
            d = self.tail[self.at - start:self.at - start + n]
        else: d = self.get(self.at, self.at + n)
        self.at += n
        return d

def files(prefix):
    out, token = [], None
    while True:
        r = http.get(HOST, params={'list-type': 2, 'prefix': prefix, **({'continuation-token': token} if token else {})}, timeout=60).text
        out += [(k, int(s)) for k, s in re.findall(r'<Key>([^<]+\.parquet)</Key>.*?<Size>(\d+)</Size>', r, re.S)]
        m = re.search(r'<NextContinuationToken>([^<]+)<', r)
        if not m: return out
        token = m[1]

def groups(f):
    p = pq.ParquetFile(Remote(*f)); md = p.metadata; hits = []
    col = {md.row_group(0).column(i).path_in_schema: i for i in range(md.num_columns)}
    for g in range(md.num_row_groups):
        st = {k: md.row_group(g).column(col['bbox.' + k]).statistics for k in ('xmin', 'xmax', 'ymin', 'ymax')}
        if st['xmin'].min <= E and st['xmax'].max >= W and st['ymin'].min <= N and st['ymax'].max >= S: hits.append((f, g))
    return hits

def rows(hit, cols):
    f, g = hit; p = pq.ParquetFile(Remote(*f)); have = set(p.schema_arrow.names)
    t = p.read_row_group(g, columns=[c for c in cols if c in have] + ['bbox', 'geometry'])
    return [r for r in t.to_pylist() if r['bbox']['xmin'] <= E and r['bbox']['xmax'] >= W and r['bbox']['ymin'] <= N and r['bbox']['ymax'] >= S]

def names(r):
    n = r.get('names') or {}; common = dict(n.get('common') or []); p = n.get('primary')
    arabic = bool(p and re.search('[\u0600-\u06ff]', p))
    return {'en': common.get('en') or (None if arabic else p), 'ar': common.get('ar') or (p if arabic else None)}

LAYERS = {
    'roads': ('transportation/type=segment', ['subtype', 'class', 'names'], lambda r: r['subtype'] == 'road' and {'class': r['class'], **names(r)}),
    'water': ('base/type=water', ['subtype', 'class', 'names'], lambda r: {'class': r['class']}),
    'land': ('base/type=land_use', ['subtype', 'class', 'names'], lambda r: {'kind': r['subtype'], 'class': r['class'], **names(r)}),
    'places': ('divisions/type=division', ['subtype', 'class', 'names', 'population'], lambda r: {'kind': r['subtype'], 'class': r['class'], **names(r)}),
    'buildings': ('buildings/type=building', ['height', 'num_floors'], lambda r: {'h': round(r['height'] or (r['num_floors'] or 0) * 3.2) or None}),
}
for name in sys.argv[3].split(',') if len(sys.argv) > 3 else LAYERS:
    path, cols, props = LAYERS[name]; t = time.time()
    fs = files(f'release/{RELEASE}/theme={path}/')
    with ThreadPoolExecutor(48) as ex: hits = [h for hs in ex.map(groups, fs) for h in hs]
    n = 0
    with open(os.path.join(OUT, name + '.geojsonl'), 'w') as out, ThreadPoolExecutor(6) as ex:
        for part in ex.map(lambda h: rows(h, cols), hits):
            for r in part:
                p = props(r)
                if p is False: continue
                out.write(json.dumps({'type': 'Feature', 'properties': {k: v for k, v in p.items() if v}, 'geometry': json.loads(to_geojson(from_wkb(r['geometry'])))}, ensure_ascii=False) + '\n'); n += 1
    print(name, len(fs), 'files', len(hits), 'groups', n, 'features', round(time.time() - t), 's', flush=True)
