from collections import defaultdict


def catalogue(db):
    airports = defaultdict(list)
    for name, year in db.execute('SELECT DISTINCT airport, year FROM observation ORDER BY airport, year'):
        airports[name].append(year)
    return dict(airports)


def delta(left, right):
    if any('более' in point['precision'] for point in (left, right)):
        return None, None
    diff = right['value'] - left['value']
    return diff, 100 * diff / left['value'] if left['value'] else None


def compare(db, name, years, requested):
    if years[0] == years[1]:
        raise ValueError('Выберите разные годы')
    data = defaultdict(lambda: defaultdict(dict))
    for airport, year, start, end, value, precision, url, note in db.execute(
            'SELECT * FROM observation WHERE year IN (?,?)', years):
        data[airport][year][start,end] = dict(value=value, precision=precision, url=url, note=note,
                                               start=start, end=end, year=year)
    if name not in data:
        raise ValueError('Аэропорт отсутствует в выбранных годах')
    pairs = [data[name][y] for y in years]
    common = sorted(pairs[0].keys() & pairs[1].keys())
    months = [s for s,e in common if s == e]
    intervals = [(s,e) for s,e in common if s != e]
    options = (['months'] if months else []) + [f'{s}-{e}' for s,e in intervals] + [f'{m}-{m}' for m in months]
    mode = requested if requested in options else next(iter(options), None)
    ranking = []
    points = []
    basis = ''
    if mode:
        if mode == 'months':
            keys = [(m,m) for m in months]
            span = (months[0],months[-1])
            published = len(months)>1 and len(months)==span[1]-span[0]+1 and span in common
            basis = 'Опубликованные итоги за период' if published else 'По общим месяцам'
            total_keys = [span] if published else keys
        else:
            total_keys = keys = [tuple(map(int,mode.split('-')))]
            basis = 'Опубликованные значения за месяц' if keys[0][0] == keys[0][1] else 'Опубликованные итоги за период'
        for airport, available in data.items():
            totals = []
            for y in years:
                if not all(k in available[y] for k in total_keys):
                    break
                items = [available[y][k] for k in total_keys]
                if len(items)==1:
                    totals.append(items[0])
                else:
                    p = 'чел.'
                    if any('более' in r['precision'] for r in items):
                        p = 'более'
                    elif any(r['precision'] != 'чел.' for r in items):
                        p = 'округлено'
                    totals.append(dict(value=sum(r['value'] for r in items), precision=p))
            if len(totals)==2:
                diff, pct = delta(*totals)
                ranking.append(dict(name=airport, totals=totals, diff=diff, pct=pct))
        ranking.sort(key=lambda r:(-r['totals'][1]['value'], r['name']))
        points = [[p[k] for k in keys] for p in pairs]
    return dict(mode=mode, options=options, months=months, basis=basis, points=points,
                available=[sorted(p.values(), key=lambda item: (item['start'], item['end'])) for p in pairs],
                ranking=ranking, selected=next((r for r in ranking if r['name']==name),None),
                coverage=[[m for m in range(1,13) if (m,m) in p] for p in pairs])
