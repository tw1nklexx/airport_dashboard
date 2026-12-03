import csv
import json
from pathlib import Path

DATA = Path(__file__).resolve().parent / 'data'
AIRPORTS = json.loads((DATA / 'atlas_airports.json').read_text(encoding='utf-8'))
NAMES = {a['name'] for a in AIRPORTS}


def atlas_data(db):
    monthly = {name: {} for name in NAMES}
    for name, year, month, value, precision, url in db.execute(
        'SELECT airport,year,start,passengers,precision,url FROM observation WHERE start=end ORDER BY start'
    ):
        if name in NAMES:
            monthly[name].setdefault(year, {})[month] = dict(value=value, precision=precision, url=url)
    full_years = sorted(set.intersection(*(
        {year for year, values in series.items() if len(values) == 12}
        for series in monthly.values()
    )))
    with (DATA / 'departures.csv').open(encoding='utf-8') as stream:
        flights = list(csv.DictReader(stream, delimiter=';'))
    return dict(airports=AIRPORTS, years=full_years, flights=flights,
                monthly={name: {year: values[year] for year in full_years}
                         for name, values in monthly.items()})


def overview(db, years):
    series = {name: {year: {} for year in years} for name in NAMES}
    for name, year, start, end, value, precision, url in db.execute(
        'SELECT airport,year,start,end,passengers,precision,url FROM observation WHERE year IN (?,?)', years
    ):
        if name in series:
            series[name][year][f'{start}-{end}'] = dict(value=value, precision=precision, urls=[url])
    for by_year in series.values():
        for periods in by_year.values():
            months = [periods.get(f'{m}-{m}') for m in range(1, 13)]
            if '1-12' in periods or not all(months):
                continue
            units = [p['precision'] for p in months]
            precision = 'чел.'
            if any('более' in unit for unit in units):
                precision = 'более'
            elif any(unit != 'чел.' for unit in units):
                precision = 'округлено'
            periods['1-12'] = dict(value=sum(p['value'] for p in months), precision=precision, calculated=True,
                                   urls=list(dict.fromkeys(url for p in months for url in p['urls'])))
    return series
