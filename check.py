import csv, io, json, sqlite3, sys, tempfile, threading
from pathlib import Path
from urllib.request import urlopen
from urllib.error import HTTPError
from contextlib import closing, redirect_stderr, redirect_stdout
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parent))
import app


def database_state(path):
    with closing(sqlite3.connect(path)) as db:
        return tuple(db.iterdump())


def write_csv(path, rows, quoting=csv.QUOTE_MINIMAL):
    with path.open('w', encoding='utf-8', newline='') as stream:
        csv.writer(stream, delimiter=';', quoting=quoting).writerows(rows)


def run_import(source, database):
    output, errors = io.StringIO(), io.StringIO()
    with patch.object(app.DashboardHandler, 'database', database), \
            patch.object(sys, 'argv', ['app.py', '--import-csv', str(source)]), \
            redirect_stdout(output), redirect_stderr(errors):
        try:
            app.main()
        except SystemExit as error:
            return error.code, output.getvalue(), errors.getvalue()
    return 0, output.getvalue(), errors.getvalue()


with tempfile.TemporaryDirectory() as folder:
    database=Path(folder)/'test.sqlite'
    source=app.ROOT/'data'/'rosaviatsiya_2020.csv'
    app.load_database(source,database,2020)
    app.load_database(source,database,2020)
    with closing(sqlite3.connect(database)) as db:
        assert db.execute('select count(*) from traffic').fetchone()==(1260,)
        assert db.execute('pragma integrity_check').fetchone()==('ok',)
    app.DashboardHandler.database=database
    server=app.ThreadingHTTPServer(('127.0.0.1',0),app.DashboardHandler)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    def request(path):
        return urlopen(f'http://127.0.0.1:{server.server_port}'+path)
    def report(query=''):
        return json.load(request('/api/report'+query))
    assert request('/').status==200
    assert json.load(request('/api/years'))=={'years':[2020]}
    default=report()
    assert default['total']==116058457 and default['peak']=={'month':8,'passengers':15667050}
    assert len(default['ranking'])==105
    assert sum(row['passengers'] for row in default['ranking'])==default['total']
    aid=default['ranking'][0]['id']
    sher=report(f'?airport={aid}')
    assert sher['total']==19566402 and sher['series'][0]['passengers']==3366567
    assert report('?start=4&end=4')['total']==1305374
    assert report('?start=4&end=4')['change'] is None
    for query in ['?start=8&end=4','?year=2019','?airport=9999','?start=notnum']:
        try:
            report(query)
        except HTTPError as e:
            assert e.code==400 and json.load(e)['error']
        else:
            raise AssertionError(query)
    with request(f'/api/export?airport={aid}') as f:
        assert 'attachment' in f.headers['Content-Disposition']
        result=list(csv.reader(io.StringIO(f.read().decode('utf-8-sig')),delimiter=';'))
        assert len(result)==2 and result[1][-1]=='19566402'
    bad=Path(folder)/'bad.csv'
    legacy_rows = list(csv.reader(io.StringIO(source.read_text(encoding='utf-8-sig')), delimiter=';'))
    changed_rows = [row[:] for row in legacy_rows]
    changed_rows[1][1] = str(int(changed_rows[1][1]) + 1)
    changed_rows[1][-1] = str(int(changed_rows[1][-1]) + 1)
    before = database_state(database)
    bad_sum = changed_rows[-1][:]
    bad_sum[-1] = str(int(bad_sum[-1]) + 1)
    oversized = ['Слишком большое число', str(2**63), *(['0'] * 11), str(2**63)]
    damaged = [changed_rows[:-1] + [tail] for tail in
               [bad_sum, ['Оборванная строка'], changed_rows[-1] + ['Лишний столбец'], oversized]]
    for damaged_rows in damaged + [changed_rows + [changed_rows[1]]]:
        write_csv(bad, damaged_rows)
        try:
            app.load_database(bad,database,2020)
        except ValueError as error:
            assert 'Строка' in str(error) and database_state(database) == before
        else:
            raise AssertionError('Повреждённый старый CSV принят')
    write_csv(bad, changed_rows)
    with bad.open('a', encoding='utf-8') as stream:
        stream.write('"Незакрытая кавычка\n')
    try:
        app.load_database(bad,database,2020)
    except ValueError as error:
        assert 'CSV' in str(error) and database_state(database) == before
    else:
        raise AssertionError('Повреждённые кавычки приняты')
    app.load_database(source,database,2021)
    assert json.load(request('/api/years'))=={'years':[2021,2020]}
    assert report('?year=2021')['total']==116058457
    server.shutdown()
print('Все проверки HTTP, SQLite, фильтров, экспорта и импорта пройдены.')

from analytics import compare, delta
from importer import FIELDS, initialize, import_records

with tempfile.TemporaryDirectory() as folder, sqlite3.connect(':memory:') as db:
    observations = app.ROOT / 'data' / 'traffic.csv'
    initialize(db, observations)
    name = 'Владивосток (Кневичи)'
    result = compare(db, name, [2025, 2026], 'months')
    assert len(result['months']) == 10
    assert result['selected']['diff'] == 268000 and round(result['selected']['pct'], 1) == 9.6
    jan = compare(db, name, [2025, 2026], '1-1')['selected']
    assert jan['diff'] is None and jan['pct'] is None
    assert delta({'value':0,'precision':'чел.'}, {'value':5,'precision':'чел.'}) == (5,None)
    assert compare(db, 'Москва (Домодедово)', [2025,2026], '1-9')['selected']['diff'] == -1700000
    missing = compare(db, 'Улан-Удэ (Байкал)', [2025,2026], '')
    assert not missing['options'] and missing['selected'] is None
    assert compare(db, 'Сургут', [2024, 2025], '1-12')['selected']['diff'] == -6500
    assert 'без изменений 3143' in import_records(db, observations)
    rows = list(csv.reader(io.StringIO(observations.read_text(encoding='utf-8-sig')), delimiter=';'))
    changed_rows = [row[:] for row in rows]
    changed_rows[1][5] = str(int(changed_rows[1][5]) + 1)
    bad = Path(folder) / 'bad.csv'
    before = tuple(db.iterdump())
    oversized = changed_rows[-1][:]
    oversized[5] = str(2**63)
    for tail in [['Некорректная строка'], changed_rows[-1] + ['Лишний столбец'], changed_rows[1], oversized]:
        write_csv(bad, changed_rows + [tail])
        try:
            import_records(db, bad)
        except ValueError as error:
            assert 'Строка' in str(error) and tuple(db.iterdump()) == before
        else:
            raise AssertionError('Повреждённый или повторный CSV принят')
    write_csv(bad, changed_rows)
    with bad.open('a', encoding='utf-8') as stream:
        stream.write('"Незакрытая кавычка\n')
    try:
        import_records(db, bad)
    except ValueError as error:
        assert 'CSV' in str(error) and tuple(db.iterdump()) == before
    else:
        raise AssertionError('Повреждённые кавычки приняты')
    db.execute("""CREATE TRIGGER reject_test_observation BEFORE INSERT ON observation
        WHEN NEW.airport='Тест атомарности' BEGIN SELECT RAISE(ABORT, 'Проверка отката'); END""")
    before = tuple(db.iterdump())
    write_csv(bad, [rows[0], changed_rows[1],
                   ['Тест атомарности', 2099, 1, 1, 'месяц', 1, 'чел.', 'https://example.org', '']])
    try:
        import_records(db, bad)
    except sqlite3.IntegrityError:
        assert tuple(db.iterdump()) == before
    else:
        raise AssertionError('Ошибка записи не прервала импорт')
    db.execute('DROP TRIGGER reject_test_observation')
    amended = rows[1][:]
    amended[-2:] = ['https://example.org/corrected', 'Уточнено происхождение']
    write_csv(bad, [rows[0], amended])
    unchanged = db.execute('SELECT * FROM observation WHERE NOT (airport=? AND year=? AND start=? AND end=?)',
                           (amended[0], int(amended[1]), int(amended[2]), int(amended[3]))).fetchall()
    assert import_records(db, bad) == 'Добавлено 0, обновлено 1, без изменений 0'
    assert db.execute('SELECT url,note FROM observation WHERE airport=? AND year=? AND start=? AND end=?',
                      (amended[0], int(amended[1]), int(amended[2]), int(amended[3]))).fetchone() == tuple(amended[-2:])
    assert db.execute('SELECT * FROM observation WHERE NOT (airport=? AND year=? AND start=? AND end=?)',
                      (amended[0], int(amended[1]), int(amended[2]), int(amended[3]))).fetchall() == unchanged
    before = tuple(db.iterdump())
    assert import_records(db, bad) == 'Добавлено 0, обновлено 0, без изменений 1'
    assert tuple(db.iterdump()) == before
print('Проверки межгодового сравнения и нового импорта пройдены.')

with tempfile.TemporaryDirectory() as folder:
    folder = Path(folder)
    database, legacy, incoming = folder/'local.sqlite', folder/'legacy.csv', folder/'incoming.csv'
    legacy_rows = [['airport', *app.MONTHS, 'total'],
                   ['Локальный', *range(1, 13), 78], ['Только итог', *range(1, 13), 78]]
    write_csv(legacy, legacy_rows)
    app.load_database(legacy, database, 2020)
    before = database_state(database)
    record = ['Локальный', 2030, 1, 1, 'месяц', 7, 'чел.', 'https://example.org/local',
              'Примечание; с разделителем\nи переносом']
    for content in [[FIELDS, record, ['Оборванная строка']],
                    [legacy_rows[0], legacy_rows[1], ['Оборванная строка']]]:
        write_csv(incoming, content, quoting=csv.QUOTE_ALL)
        code, output, errors = run_import(incoming, database)
        assert code == 2 and not output and 'Строка' in errors and 'Traceback' not in errors
        assert database_state(database) == before
    code, output, errors = run_import(folder/'missing.csv', database)
    assert code == 2 and not output and errors and 'Traceback' not in errors
    assert database_state(database) == before
    write_csv(incoming, [FIELDS, record], quoting=csv.QUOTE_ALL)
    code, output, errors = run_import(incoming, database)
    assert code == 0 and 'Добавлено 1' in output and not errors
    with closing(sqlite3.connect(database)) as db:
        assert db.execute("SELECT passengers,url,note FROM observation WHERE airport='Локальный' AND year=2030").fetchone() == (
            7, record[-2], record[-1])
        assert db.execute("SELECT passengers FROM observation WHERE airport='Локальный' AND year=2020 AND start=1 AND end=12").fetchone() == (78,)
    before = database_state(database)
    code, output, errors = run_import(incoming, database)
    assert code == 0 and 'без изменений 1' in output and not errors
    assert database_state(database) == before
    legacy_rows[1][1], legacy_rows[1][-1] = 2, 79
    write_csv(legacy, legacy_rows)
    code, output, errors = run_import(legacy, database)
    assert code == 0 and output and not errors
    with closing(sqlite3.connect(database)) as db:
        assert db.execute("SELECT passengers FROM observation WHERE airport='Локальный' AND year=2020 AND start=1 AND end=1").fetchone() == (2,)
        assert db.execute("SELECT passengers FROM observation WHERE airport='Локальный' AND year=2020 AND start=1 AND end=12").fetchone() == (79,)
        assert db.execute("SELECT passengers FROM observation WHERE airport='Локальный' AND year=2030").fetchone() == (7,)
    before = database_state(database)
    code, output, errors = run_import(legacy, database)
    assert code == 0 and not errors and database_state(database) == before

with tempfile.TemporaryDirectory() as folder:
    folder = Path(folder)
    database, legacy, seed = folder/'migration.sqlite', folder/'legacy.csv', folder/'seed.csv'
    names = ['Локальный', 'Только итог']
    write_csv(legacy, [['airport', *app.MONTHS, 'total']] +
              [[name, *range(1, 13), 78] for name in names])
    app.load_database(legacy, database, 2020)
    records = [FIELDS]
    for name in names:
        for month in range(1, 13):
            value = 0 if name == 'Локальный' and month == 1 else month
            records.append([name, 2020, month, month, 'месяц', value, 'чел.', 'https://example.org/seed', ''])
        records.append([name, 2020, 1, 12, 'год', 79, 'чел.', 'https://example.org/seed', ''])
    write_csv(seed, records)
    with closing(sqlite3.connect(database)) as db, db:
        initialize(db, seed)
        for name in names:
            assert db.execute('SELECT start,passengers FROM observation WHERE airport=? AND start=end ORDER BY start',
                              (name,)).fetchall() == [(month, month) for month in range(1, 13)]
            assert db.execute('SELECT passengers,url,note FROM observation WHERE airport=? AND start=1 AND end=12',
                              (name,)).fetchone() == (78, '', 'Сумма месяцев из прежней базы')
    before = database_state(database)
    with closing(sqlite3.connect(database)) as db, db:
        initialize(db, seed)
    assert database_state(database) == before
print('Проверки CLI, транзакционного отката и сохранения прежних наблюдений пройдены.')

from atlas import atlas_data

with sqlite3.connect(':memory:') as db:
    initialize(db, app.ROOT / 'data' / 'traffic.csv')
    atlas = atlas_data(db)
    assert atlas['years'] == [2020, 2021] and len(atlas['airports']) == 20
    for airport in atlas['airports']:
        for year in atlas['years']:
            assert set(atlas['monthly'][airport['name']][year]) == set(range(1,13))
        assert 0 <= airport['xy'][0] <= 1000 and 0 <= airport['xy'][1] <= 400
    assert {r['code']:int(r['departures']) for r in atlas['flights']} == {'KJA':20120,'SGC':11317,'HTA':5830}
    db.execute("""UPDATE observation SET precision='более тыс.', passengers=233000,
        url='https://example.org/month'
        WHERE airport='Владивосток (Кневичи)' AND year=2021 AND start=1 AND end=1""")
    updated = atlas_data(db)
    assert updated['years'] == [2020, 2021]
    assert updated['monthly']['Владивосток (Кневичи)'][2021][1] == {
        'value': 233000, 'precision': 'более тыс.', 'url': 'https://example.org/month'}
    db.execute("DELETE FROM observation WHERE airport='Сургут' AND year=2021 AND start=2 AND end=2")
    assert atlas_data(db)['years'] == [2020]
    no_match = compare(db,'Улан-Удэ (Байкал)',[2025,2026],'')
    assert not no_match['mode'] and all(no_match['available'])
print('Проверки карты, помесячного покрытия и несопоставимых наблюдений пройдены.')

with tempfile.TemporaryDirectory() as folder:
    root = Path(folder)
    data = root / 'data'
    data.mkdir()
    legacy = data / 'rosaviatsiya_2020.csv'
    seed = data / 'traffic.csv'
    bundled_data = app.ROOT / 'data'
    legacy.write_bytes((bundled_data / legacy.name).read_bytes())
    seed.write_text('bad header\n', encoding='utf-8')
    first = root / 'import-first.sqlite'
    second = root / 'start-first.sqlite'
    with patch.object(app, 'ROOT', root):
        try:
            app.prepare_database(first, legacy, 2023)
        except ValueError:
            with closing(sqlite3.connect(first)) as db:
                assert db.execute('SELECT name FROM sqlite_master').fetchall() == []
        else:
            raise AssertionError('Повреждённая поставка принята при первом импорте')
        seed.write_bytes((bundled_data / 'traffic.csv').read_bytes())
        app.prepare_database(first, legacy, 2023)
        app.prepare_database(first)
        app.prepare_database(second)
        app.prepare_database(second, legacy, 2023)
        assert database_state(first) == database_state(second)
        with closing(sqlite3.connect(first)) as db:
            assert db.execute('SELECT DISTINCT year FROM traffic ORDER BY year').fetchall() == [(2020,), (2023,)]
print('Проверки первого запуска, отката и повторного импорта пройдены.')
