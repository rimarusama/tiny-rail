#!/usr/bin/env python3
"""Builds the two files the page loads.

  data/india.json   the map: land, states, rivers, lakes, towns, hills and the rail network
  data/trains.json  every timetabled train, each leg routed along the track

Sources: Natural Earth (public domain, India's official boundary) and the unofficial
Indian Railways GTFS feed by P. Radha Krishna (github.com/Neo2308/indianrailways-gtfs).
Run from the repo root:  python3 tools/build_data.py      (needs numpy, scipy, shapely)
Coordinates in both files are integers in units of 10 m, on the Lambert conic below.
"""
import csv, io, json, math, os, re, sys, urllib.request, zipfile
from collections import defaultdict, Counter
from datetime import date
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra, connected_components
from scipy.spatial import cKDTree
from shapely.geometry import shape, box, Point, LineString, Polygon, MultiPolygon
from shapely.prepared import prep
import shapely
from shapely.ops import unary_union

RAW = 'data/raw'
NE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/'
GTFS = 'https://raw.githubusercontent.com/Neo2308/indianrailways-gtfs/main/gtfs/gtfs.zip'
U = 10  # metres per file unit

def fetch(url, name, fresh=False):
    path = os.path.join(RAW, name)
    if os.path.exists(path) and not fresh: return path
    os.makedirs(RAW, exist_ok=True)
    print('download', url, flush=True)
    req = urllib.request.Request(url, headers={'User-Agent': 'tiny-rail (github.com/rimarusama)'})
    with urllib.request.urlopen(req, timeout=600) as r: body = r.read()
    with open(path, 'wb') as f: f.write(body)
    return path

def ne(name): return json.load(open(fetch(NE + name + '.geojson', name + '.geojson')))['features']

# ---------- projection: Lambert conformal conic centred on India ----------
R = 6371000.0
P1, P2, LAT0, LON0 = math.radians(12.5), math.radians(35.2), math.radians(22.0), 80.0
N_ = math.log(math.cos(P1) / math.cos(P2)) / math.log(math.tan(math.pi / 4 + P2 / 2) / math.tan(math.pi / 4 + P1 / 2))
F_ = math.cos(P1) * math.tan(math.pi / 4 + P1 / 2) ** N_ / N_
RHO0 = R * F_ / math.tan(math.pi / 4 + LAT0 / 2) ** N_

def pj(lon, lat):  # works on floats and numpy arrays; returns metres east, metres north
    lon, lat = np.asarray(lon, float), np.asarray(lat, float)
    rho = R * F_ / np.tan(np.pi / 4 + np.radians(lat) / 2) ** N_
    th = N_ * np.radians(lon - LON0)
    return rho * np.sin(th), RHO0 - rho * np.cos(th)

def P(g): return shapely.transform(g, lambda c: np.c_[pj(c[:, 0], c[:, 1])])

# ---------- encoding ----------
def enc(coords):  # [[x, n], ...] metres -> delta-coded ints in 10 m units
    out, px, py = [], 0, 0
    for x, y in coords:
        ix, iy = int(round(x / U)), int(round(y / U))
        out += [ix - px, iy - py]; px, py = ix, iy
    return out

def rings(g, min_area=0):
    polys = g.geoms if isinstance(g, MultiPolygon) else [g] if isinstance(g, Polygon) else [p for p in getattr(g, 'geoms', []) if isinstance(p, Polygon)]
    out = []
    for p in polys:
        if p.is_empty or p.area < min_area: continue
        out.append([enc(p.exterior.coords[:-1])] + [enc(i.coords[:-1]) for i in p.interiors if Polygon(i).area > max(min_area, 4e6)])
    return out

def lines(g):
    if g.is_empty: return []
    if g.geom_type == 'LineString': return [list(g.coords)]
    if hasattr(g, 'geoms'): return [c for s in g.geoms for c in lines(s)]
    return []

# ---------- the map ----------
NEIGHBOURS = {'Pakistan', 'Nepal', 'Bhutan', 'Bangladesh', 'Sri Lanka', 'Myanmar', 'China', 'Afghanistan'}
SKIP_TOWNS = {'Amaravati'}  # Natural Earth gives the new capital Vijayawada's population
RENAME = {'Haora': 'Howrah'}

def build_map():
    countries = ne('ne_10m_admin_0_countries_ind')
    india = next(shape(f['geometry']) for f in countries if f['properties']['ADM0_A3'] == 'IND')
    india_p = P(india).buffer(0)
    x0, y0, x1, y1 = india_p.bounds
    slab = box(x0 - 220e3, y0 - 160e3, x1 + 220e3, y1 + 120e3)
    india_s = india_p.simplify(600)
    look = box(60, 0, 105, 42)
    land, labels, others = [], [], []
    for f in countries:
        g = shape(f['geometry'])
        if f['properties']['ADM0_A3'] == 'IND' or not g.intersects(look): continue
        c = P(g).buffer(0).intersection(slab)
        others.append(c)
        c = c.simplify(900)
        if c.area < 5e8: continue
        land += rings(c, 2e7)
        if f['properties']['NAME'] in NEIGHBOURS:
            rp = c.representative_point()
            labels.append([int(rp.x / U), int(rp.y / U), f['properties']['NAME']])
    ind_prep = prep(india_p.buffer(1500))
    border = [enc(l) for l in lines(india_s.boundary.intersection(unary_union(others).buffer(3000)).simplify(600)) if len(l) > 1]  # land borders, not the coast

    states = []
    for f in ne('ne_10m_admin_1_states_provinces_lines'):
        if f['properties'].get('ADM0_A3') != 'IND': continue
        g = P(shape(f['geometry'])).intersection(india_p.buffer(-800)).simplify(500)
        states += [enc(l) for l in lines(g) if len(l) > 1]

    rivers = []
    for f in ne('ne_10m_rivers_lake_centerlines'):
        p = f['properties']
        if p['featurecla'] != 'River' or p['scalerank'] > 9: continue
        g = shape(f['geometry'])
        if not g.intersects(look): continue
        g = P(g).intersection(slab).simplify(400)
        w = 3 if p['scalerank'] <= 4 else 2 if p['scalerank'] <= 6 else 1
        rivers += [[w] + enc(l) for l in lines(g) if len(l) > 1]

    lakes = []
    for f in ne('ne_10m_lakes'):
        g = shape(f['geometry'])
        if not g.intersects(look): continue
        lakes += rings(P(g).buffer(0).intersection(slab).simplify(300), 1.5e7)

    urban = []
    for f in ne('ne_10m_urban_areas'):
        if f['properties']['area_sqkm'] < 8: continue
        g = shape(f['geometry'])
        if not g.intersects(look): continue
        g = P(g).buffer(0)
        if ind_prep.intersects(g): urban += rings(g.simplify(250), 4e6)

    towns = []
    for f in ne('ne_10m_populated_places_simple'):
        p = f['properties']
        if p['adm0_a3'] != 'IND' or p['pop_max'] < 150000 or p['name'] in SKIP_TOWNS: continue
        x, y = pj(p['longitude'], p['latitude'])
        towns.append([int(x / U), int(y / U), int(p['pop_max'] / 1000), RENAME.get(p['name'], p['name'])])
    towns.sort(key=lambda t: -t[2])

    regions = {r: g for r, g in ((f['properties']['NAME'], shape(f['geometry'])) for f in ne('ne_10m_geography_regions_polys'))}
    tints = []
    for name, cls in [('THAR DESERT', 'sand'), ('PLATEAU OF TIBET', 'tibet'), ('DECCAN PLATEAU', 'deccan'), ('Chota Nägpur Plateau', 'deccan'), ('Sundarbans', 'mangrove')]:
        if name in regions:
            g = P(regions[name]).buffer(0).intersection(slab).simplify(1500)
            for r in rings(g, 1e8): tints.append([cls] + r)
    return dict(india=rings(india_s), border=border, land=land, labels=labels, states=states, rivers=rivers, lakes=lakes, urban=urban,
                towns=towns, tints=tints), india_p, slab, regions

HILLS = {  # range name -> (grid spacing km, height km min-max as drawn, snow)
    'HIMALAYAS': (30, 20, 38, 1), 'KARAKORAM RA.': (30, 22, 40, 1), 'HINDU KUSH': (32, 16, 28, 1),
    'Siwalik Hills': (18, 3, 6, 0), 'WESTERN GHATS': (17, 4, 8, 0), 'Southern Ghats': (16, 5, 9, 0), 'EASTERN GHATS': (20, 3, 6, 0),
    'Khasi Hills': (16, 3.5, 6, 0), 'Naga Hills': (16, 4, 7, 0), 'Chin Hills': (18, 4, 7, 0), 'Vindhya Range': (22, 2, 3.5, 0),
    'Satpura Range': (20, 2.2, 4, 0), 'Arvalli Ra.': (20, 2, 3.5, 0), 'Sulaiman Ra.': (26, 4, 8, 0), 'Salt Ra.': (18, 2, 3, 0),
}

def build_hills(regions, slab, avoid_pts):
    rng = np.random.default_rng(11)
    tree = cKDTree(avoid_pts)
    out = []
    for name, (sp, h0, h1, snow) in HILLS.items():
        if name not in regions: continue
        g = P(regions[name]).buffer(0).intersection(slab)
        if g.is_empty: continue
        gp = prep(g)
        bx0, by0, bx1, by1 = g.bounds
        step = sp * 1000
        for gx in np.arange(bx0, bx1, step):
            for gy in np.arange(by0, by1, step):
                x, y = gx + rng.uniform(0, step), gy + rng.uniform(0, step)
                if not gp.contains(Point(x, y)): continue
                h = rng.uniform(h0, h1) * 1000
                r = h * (0.75 if snow else 1.6) * rng.uniform(0.85, 1.2)
                d, _ = tree.query([x, y])
                if d < r + 4000:  # keep the tracks and towns clear
                    r = d - 4000; h = h * max(r, 0) / (h * (0.75 if snow else 1.6))
                    if r < 3000: continue
                out.append([int(x / U), int(y / U), int(h / U), int(r / U), snow])
    return out

# ---------- the rail graph ----------
def build_graph(india_p):
    zone = prep(india_p.buffer(6000))
    look = box(66, 5, 99, 38)
    node_id, xy = {}, []
    edges = set()
    line_of = defaultdict(set)
    li = 0
    for f in ne('ne_10m_railroads'):
        g = shape(f['geometry'])
        if not g.intersects(look): continue
        g = P(g)
        if not zone.intersects(g): continue
        g = g.intersection(india_p.buffer(6000))
        for l in lines(g):
            prev = None
            for x, y in l:
                k = (int(round(x / U)), int(round(y / U)))
                i = node_id.get(k)
                if i is None: i = node_id[k] = len(xy); xy.append(k)
                line_of[i].add(li)
                if prev is not None and prev != i: edges.add((min(prev, i), max(prev, i)))
                prev = i
            li += 1
    xy = np.array(xy, float) * U
    deg = Counter()
    for a, b in edges: deg[a] += 1; deg[b] += 1
    tree = cKDTree(xy)
    added = 0
    # join line ends to the nearest point on another line, and lines that cross without sharing a point
    for i in range(len(xy)):
        near = tree.query_ball_point(xy[i], 2500 if deg[i] == 1 else 150)
        best, bd = None, 1e9
        for j in near:
            if j == i or line_of[i] & line_of[j]: continue
            d = math.dist(xy[i], xy[j])
            if d < bd: best, bd = j, d
        if best is not None:
            e = (min(i, best), max(i, best))
            if e not in edges: edges.add(e); added += 1
    print(f'rail lines: {len(xy)} points, {len(edges)} edges ({added} joins)', flush=True)
    return [tuple(p) for p in xy], edges

SNAP = 7000  # a station this close to a mapped line is put on it

def snap_stations(xy, edges, sxy):
    """Moves each station onto the nearest track within SNAP metres, splitting that edge. Returns a point id per station, or None."""
    E = sorted(edges)
    geoms = [LineString([xy[a], xy[b]]) for a, b in E]
    pts = shapely.points(sxy)
    (si, ei), _ = shapely.STRtree(geoms).query_nearest(pts, max_distance=SNAP, return_distance=True, all_matches=False)
    out, split = [None] * len(sxy), defaultdict(list)
    for s, e in zip(si, ei):
        a, b = E[e]
        L, t = geoms[e].length, geoms[e].project(pts[s], normalized=True)
        if t * L < 150: out[s] = a
        elif (1 - t) * L < 150: out[s] = b
        else: split[e].append((t, s))
    for e, lst in split.items():
        a, b = E[e]
        edges.discard((a, b))
        prev = a
        for t, s in sorted(lst):
            p = geoms[e].interpolate(t, normalized=True)
            if math.dist(xy[prev], (p.x, p.y)) < 60: out[s] = prev; continue  # two stations on one spot
            i = len(xy); xy.append((p.x, p.y)); out[s] = i
            edges.add((min(prev, i), max(prev, i))); prev = i
        edges.add((min(prev, b), max(prev, b)))
    return out

def csr(xy, edges):
    E, X = np.array(sorted(edges)), np.array(xy)
    w = np.maximum(np.hypot(*(X[E[:, 0]] - X[E[:, 1]]).T), 1)
    n = len(xy)
    G = coo_matrix((np.r_[w, w], (np.r_[E[:, 0], E[:, 1]], np.r_[E[:, 1], E[:, 0]])), shape=(n, n)).tocsr()
    nc, lab = connected_components(G, directed=False)
    print(f'rail graph: {n} points, {len(E)} edges, {nc} pieces, largest {Counter(lab).most_common(1)[0][1]}', flush=True)
    return G

def chains(n, E):  # split the graph into polylines that run between junctions
    adj = defaultdict(list)
    E = [(int(a), int(b)) for a, b in E]
    for a, b in E: adj[a].append(b); adj[b].append(a)
    seen, out = set(), []
    for s in range(n):
        if len(adj[s]) == 2: continue
        for t in adj[s]:
            if (s, t) in seen: continue
            path, a, b = [s, t], s, t
            seen.add((s, t)); seen.add((t, s))
            while len(adj[b]) == 2:
                c = adj[b][0] if adj[b][0] != a else adj[b][1]
                if (b, c) in seen: break
                seen.add((b, c)); seen.add((c, b)); path.append(c); a, b = b, c
            out.append(path)
    for a, b in E:  # loops with no junction
        if (a, b) not in seen:
            path, q = [a, b], b
            seen.add((a, b)); seen.add((b, a))
            while True:
                c = next((c for c in adj[q] if (q, c) not in seen), None)
                if c is None: break
                seen.add((q, c)); seen.add((c, q)); path.append(c); q = c
            out.append(path)
    return out

# ---------- trains ----------
DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
WORDS = {'EXP': 'Express', 'EXPRES': 'Express', 'EXPRESS': 'Express', 'EX': 'Express', 'EXPR': 'Express', 'SPL': 'Special', 'SPECIAL': 'Special',
         'PASS': 'Passenger', 'PASSR': 'Passenger', 'PASSENGER': 'Passenger', 'JN': 'Jn', 'SF': 'SF', 'AC': 'AC', 'MEMU': 'MEMU', 'DEMU': 'DEMU',
         'EMU': 'EMU', 'DMU': 'DMU', 'MRTS': 'MRTS', 'MMTS': 'MMTS', 'RAJ': 'Rajdhani', 'SHTBDI': 'Shatabdi', 'JANSHTBDI': 'Jan Shatabdi',
         'INTERCITY': 'Intercity', 'SUPFAST': 'Superfast', 'SUP': 'Superfast', 'DURONTO': 'Duronto', 'HUMSAFAR': 'Humsafar', 'VB': 'Vande Bharat',
         'FTR': 'FTR', 'II': 'II', 'III': 'III', 'SUB': 'Suburban', 'LOCAL': 'Local', 'DD': 'Double Decker', 'GR': 'Garib Rath', 'ANTYODAYA': 'Antyodaya'}

def nice(name, codes):
    def word(w):
        u = w.upper()
        if u in WORDS: return WORDS[u]
        if u in codes and len(u) <= 5: return u
        return u.capitalize()
    return re.sub(r"[A-Za-z]+", lambda m: word(m.group(0)), name.strip()).replace(' - ', '–').strip()

def kind(num, name):
    u = name.upper()
    if 'VANDE' in u or re.search(r'\bVB\b', u): return 'vb'
    if re.search(r'RAJDHANI|\bRAJ\b|RJDHN', u): return 'raj'
    if re.search(r'SHATABDI|SHTBDI|SHATABDHI|SHTB', u): return 'sht'
    if 'DURONTO' in u or 'DRNT' in u: return 'drn'
    if 'TEJAS' in u: return 'tej'
    if 'HUMSAFAR' in u or 'HMSFR' in u: return 'hms'
    if 'GARIB' in u or re.search(r'\bG ?RATH\b|\bGR\b', u): return 'gr'
    if 'AMRIT' in u: return 'ab'
    if 'DOUBLE' in u or re.search(r'\bDD\b', u): return 'dd'
    if re.search(r'LOCAL|\bEMU\b|MRTS|MMTS|SUBURB|\bSUB\b', u): return 'sub'
    if re.search(r'MEMU|DEMU|\bDMU\b|\bPASS|PASSENGER|\bPAS\b', u) or num[0] in '567': return 'memu'
    if num[0] == '0': return 'spl'
    if re.search(r'\bSF\b|SUPERFAST|SUPFAST', u) or num[:2] in ('12', '20', '22'): return 'sf'
    return 'exp'

def hm(t):
    h, m, s = t.split(':')
    return int(h) * 60 + int(m)

def build_trains(xy, edges, today):
    z = zipfile.ZipFile(fetch(GTFS, 'gtfs.zip', fresh='--fresh' in sys.argv))
    rd = lambda f: csv.DictReader(io.TextIOWrapper(z.open(f), 'utf-8-sig'))
    feed = next(rd('feed_info.txt'), {})
    stops = {r['stop_id']: r for r in rd('stops.txt')}
    routes = {r['route_id']: r for r in rd('routes.txt')}
    trips = {t['trip_id']: t for t in rd('trips.txt')}
    st = defaultdict(list)
    for r in rd('stop_times.txt'): st[r['trip_id']].append(r)
    codes = set(stops)

    trains, skipped = [], Counter()
    for tid, t in trips.items():
        days, _, rng = t['service_id'].partition('_')
        try: d0, d1 = (int(v) for v in rng.split('-'))
        except ValueError: skipped['service'] += 1; continue
        mask = sum(1 << DAYS.index(d) for d in days.split('-') if d in DAYS)
        if not mask or d0 > d1: skipped['service'] += 1; continue
        if d1 < today: skipped['ended'] += 1; continue
        s = sorted(st.get(tid, []), key=lambda r: int(r['stop_sequence']))
        s = [r for r in s if r['stop_id'] in stops and stops[r['stop_id']]['stop_lat']]
        if len(s) < 2: skipped['stops'] += 1; continue
        name = routes[t['route_id']]['route_long_name'] or t['trip_headsign']
        trains.append((tid, name, mask, d0, d1, s))
    print(f'trains: {len(trains)} kept, skipped {dict(skipped)}', flush=True)

    # stations, snapped onto the track when it passes close by
    used = sorted({r['stop_id'] for *_, s in trains for r in s})
    sx, sy = pj([float(stops[c]['stop_lon']) for c in used], [float(stops[c]['stop_lat']) for c in used])
    snapped = snap_stations(xy, edges, np.c_[sx, sy])
    G = csr(xy, edges)
    pts = list(xy)
    st_pt, idx = [], {c: k for k, c in enumerate(used)}
    for k in range(len(used)):
        if snapped[k] is not None: st_pt.append(snapped[k])
        else: st_pt.append(len(pts)); pts.append((float(sx[k]), float(sy[k])))
    print(f'stations: {len(used)}, on the drawn track {sum(p is not None for p in snapped)}', flush=True)

    # each pair of consecutive halts gets one leg, shared by every train that runs it
    kms = defaultdict(list)
    for *_, s in trains:
        for a, b in zip(s, s[1:]):
            ia, ib = idx[a['stop_id']], idx[b['stop_id']]
            if ia == ib: continue
            km = abs(float(b['shape_dist_traveled'] or 0) - float(a['shape_dist_traveled'] or 0))
            kms[(min(ia, ib), max(ia, ib))].append(km)
    legs = {k: sorted(v)[len(v) // 2] for k, v in kms.items()}  # median timetable distance
    by_src = defaultdict(list)
    for (a, b), km in legs.items():
        if snapped[a] is not None and snapped[b] is not None: by_src[st_pt[a]].append((a, b, km))
    paths, routed = {}, 0
    for src, items in by_src.items():
        lim = max(max((km * 1350 + 8000) if km else math.dist(pts[st_pt[a]], pts[st_pt[b]]) * 1.6 + 8000 for a, b, km in items), 5000)
        dist, pred = dijkstra(G, indices=src, return_predecessors=True, limit=lim)
        for a, b, km in items:
            t = st_pt[b]
            L = dist[t]
            straight = math.dist(pts[st_pt[a]], pts[t])
            ok = np.isfinite(L) and (0.72 * km - 3000 <= L <= 1.35 * km * 1000 + 5000 if km else L <= 1.5 * straight + 5000)
            if not ok: continue
            path = [t]
            while path[-1] != src: path.append(int(pred[path[-1]]))
            paths[(a, b)] = path[::-1] if len(path) > 1 else [t, t]; routed += 1
    straight = []
    seg_list, seg_of = [], {}
    for k in sorted(legs):
        p = paths.get(k)
        if not p:
            p = [st_pt[k[0]], st_pt[k[1]]]
            straight.append(p)
        seg_of[k] = len(seg_list)
        d = [p[0]] + [p[i] - p[i - 1] for i in range(1, len(p))]
        seg_list.append([k[0], k[1]] + d)
    print(f'legs: {len(legs)}, along the track {routed}, straight {len(legs) - routed}', flush=True)

    out_tr, per_station = [], Counter()
    for tid, name, mask, d0, d1, s in trains:
        t0 = hm(s[0]['departure_time'])
        row, last = [], t0
        for i, r in enumerate(s):
            a = hm(r['arrival_time']) if i else t0
            dp = hm(r['departure_time']) if i < len(s) - 1 else a
            a = max(a, last); dp = max(dp, a)
            row += [idx[r['stop_id']], a - last, dp - a]
            last = dp
            per_station[idx[r['stop_id']]] += 1
        nm = nice(name, codes)
        out_tr.append([tid, nm, kind(tid, name), mask, d0, d1, t0, row])
    stations = [[c, nice(stops[c]['stop_name'], set()), st_pt[k], per_station[k]] for k, c in enumerate(used)]
    flat = []
    px = py = 0
    for x, y in pts:
        ix, iy = int(round(x / U)), int(round(y / U)); flat += [ix - px, iy - py]; px, py = ix, iy
    return dict(feed=feed.get('feed_version', ''), feedStart=feed.get('feed_start_date', ''), pts=flat, st=stations, seg=seg_list, tr=out_tr), straight, pts

def main():
    today = int(date.today().strftime('%Y%m%d'))
    M, india_p, slab, regions = build_map()
    xy, edges = build_graph(india_p)
    T, straight, pts = build_trains(xy, edges, today)
    rail = []
    for c in chains(len(xy), sorted(edges)):
        rail.append([c[0]] + [c[i] - c[i - 1] for i in range(1, len(c))])
    M['rail'] = rail
    M['links'] = [p for p in straight if math.dist(pts[p[0]], pts[p[1]]) < 400e3]  # legs with no mapped track
    avoid = np.r_[np.array(pts), np.array([[t[0] * U, t[1] * U] for t in M['towns']])]
    M['hills'] = build_hills(regions, slab, avoid)
    M['built'] = date.today().isoformat()
    os.makedirs('data', exist_ok=True)
    for name, obj in (('india', M), ('trains', T)):
        s = json.dumps(obj, separators=(',', ':'), ensure_ascii=False)
        open(f'data/{name}.json', 'w').write(s)
        print(f'data/{name}.json {len(s) / 1e6:.2f} MB', flush=True)
    # self-check: every train's legs exist and times never run backwards
    legs = {(s[0], s[1]) for s in T['seg']}
    for tr in T['tr']:
        r = tr[7]
        assert all(v >= 0 for v in r[1::3]) and all(v >= 0 for v in r[2::3]), tr[0]
        for a, b in zip(r[0::3], r[3::3]):
            assert a == b or (min(a, b), max(a, b)) in legs, tr[0]
    print('check ok:', len(T['tr']), 'trains', flush=True)

if __name__ == '__main__':
    main()
