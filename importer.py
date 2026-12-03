import csv
from urllib.parse import urlsplit

FIELDS = 'airport year month_start month_end period_type passengers precision source_url note'.split()
CREATE = """CREATE TABLE IF NOT EXISTS observation (
 airport TEXT NOT NULL, year INTEGER NOT NULL, start INTEGER NOT NULL, end INTEGER NOT NULL,
 passengers INTEGER NOT NULL, precision TEXT NOT NULL, url TEXT NOT NULL, note TEXT NOT NULL,
 PRIMARY KEY(airport, year, start, end))"""
INSERT = "INSERT OR REPLACE INTO observation VALUES (?,?,?,?,?,?,?,?)"


def read_records(path):
    try:
        with path.open(encoding='utf-8-sig', newline='') as stream:
            reader = csv.DictReader(stream, delimiter=';', strict=True)
            if reader.fieldnames != FIELDS:
                raise ValueError('Неверные столбцы файла наблюдений')
            records = {}
            for row in reader:
                try:
                    if None in row or any(value is None for value in row.values()):
                        raise ValueError('Неверное число столбцов')
                    name = row['airport'].strip()
                    year, start, end, value = (int(row[k]) for k in ('year','month_start','month_end','passengers'))
                    kind = 'месяц' if start == end else 'год' if (start,end) == (1,12) else 'период'
                    url = urlsplit(row['source_url'])
                    if (not name or not 1900 <= year <= 2100 or not 1 <= start <= end <= 12 or
                        not 0 <= value <= 2**63 - 1 or kind != row['period_type'] or not row['precision'].strip() or
                        url.scheme not in ('http','https') or not url.hostname):
                        raise ValueError('Проверьте аэропорт, период, число, точность и ссылку')
                    key = (name, year, start, end)
                    record = (*key, value, row['precision'], row['source_url'], row['note'])
                    if key in records:
                        raise ValueError('Повтор периода')
                    records[key] = record
                except ValueError as exc:
                    raise ValueError(f'Строка {reader.line_num}: некорректное или повторное наблюдение. {exc}') from exc
    except csv.Error as exc:
        raise ValueError(f'Строка {reader.line_num}: неверный CSV. {exc}') from exc
    if not records:
        raise ValueError('Файл пуст')
    return records


def apply_records(db, records):
    db.execute('SAVEPOINT import_observations')
    try:
        db.execute(CREATE)
        old = {r[:4]: r for r in db.execute('SELECT * FROM observation')}
        changed = [r for key,r in records.items() if old.get(key) != r]
        db.executemany(INSERT, changed)
        added = sum(r[:4] not in old for r in changed)
    except Exception:
        db.execute('ROLLBACK TO import_observations')
        db.execute('RELEASE import_observations')
        raise
    db.execute('RELEASE import_observations')
    return f'Добавлено {added}, обновлено {len(changed)-added}, без изменений {len(records)-len(changed)}'


def import_records(db, path):
    return apply_records(db, read_records(path))


def initialize(db, path):
    if not db.in_transaction:
        db.execute('BEGIN IMMEDIATE')
    if db.execute("SELECT 1 FROM sqlite_master WHERE name='observation'").fetchone():
        return
    import_records(db, path)
    if db.execute("SELECT 1 FROM sqlite_master WHERE name='traffic'").fetchone():
        legacy = db.execute("""SELECT a.name,t.year,t.month,t.passengers
                               FROM traffic t JOIN airport a ON t.airport_id=a.id
                               ORDER BY a.name,t.year,t.month""")
        from itertools import groupby
        for (name, year), group in groupby(legacy, key=lambda r: r[:2]):
            months = list(group)
            original = dict(db.execute("""SELECT start, passengers FROM observation
                WHERE airport=? AND year=? AND start=end""", (name,year)))
            changes = [(name,year,m,m,v,'чел.','','Импорт из прежней базы')
                       for _,_,m,v in months if original.get(m) != v]
            if changes:
                db.executemany(INSERT, changes)
            if len(months) == 12:
                total = sum(r[3] for r in months)
                original_total = db.execute("""SELECT passengers FROM observation
                    WHERE airport=? AND year=? AND start=1 AND end=12""", (name,year)).fetchone()
                if original_total != (total,):
                    db.execute(INSERT, (name,year,1,12,total,
                                        'чел.','','Сумма месяцев из прежней базы'))
