from atlas import atlas_data, overview, NAMES
from analytics import compare, catalogue
from importer import initialize, read_records, apply_records
import argparse
import csv
import io
import json
import sqlite3
from contextlib import closing
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parent
MONTHS = tuple(f"{m:02}" for m in range(1, 13))


def read_legacy_rows(source, year):
    if not 1900 <= year <= 2100:
        raise ValueError("Год должен быть в диапазоне 1900–2100")
    try:
        with source.open(encoding="utf-8-sig", newline="") as stream:
            reader = csv.DictReader(stream, delimiter=";", strict=True)
            if reader.fieldnames != ["airport", *MONTHS, "total"]:
                raise ValueError("Ожидается CSV airport;01;…;12;total")
            rows = []
            seen = set()
            for row in reader:
                try:
                    if None in row or any(value is None for value in row.values()):
                        raise ValueError("Неверное число столбцов")
                    name = row["airport"].strip()
                    values = [int(row[month]) for month in MONTHS]
                    total = int(row["total"])
                    if (not name or name in seen or min(values) < 0 or
                        sum(values) != total or total > 2**63 - 1):
                        raise ValueError(f"Проверьте аэропорт, повтор, месяцы и итог: {name!r}")
                    rows.append((name, values))
                    seen.add(name)
                except ValueError as exc:
                    raise ValueError(f"Строка {reader.line_num}: некорректное наблюдение. {exc}") from exc
            if not rows:
                raise ValueError("Файл не содержит наблюдений")
    except csv.Error as exc:
        raise ValueError(f"Строка {reader.line_num}: неверный CSV. {exc}") from exc
    return rows


def apply_legacy_rows(db, rows, year, *, sync_observations=True):
    db.execute("""CREATE TABLE IF NOT EXISTS airport (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE)""")
    db.execute("""CREATE TABLE IF NOT EXISTS traffic (
        airport_id INTEGER NOT NULL REFERENCES airport(id),
        year INTEGER NOT NULL, month INTEGER NOT NULL CHECK(month BETWEEN 1 AND 12),
        passengers INTEGER NOT NULL CHECK(passengers >= 0),
        PRIMARY KEY (airport_id, year, month))""")
    db.execute("DELETE FROM traffic WHERE year = ?", (year,))
    for name, values in rows:
        db.execute("INSERT OR IGNORE INTO airport(name) VALUES (?)", (name,))
        airport_id = db.execute("SELECT id FROM airport WHERE name = ?", (name,)).fetchone()[0]
        db.executemany("INSERT INTO traffic VALUES (?, ?, ?, ?)",
                       [(airport_id, year, month, count) for month, count in enumerate(values, 1)])
    if sync_observations and db.execute("SELECT 1 FROM sqlite_master WHERE name='observation'").fetchone():
        for name, values in rows:
            for start, end, value in [(m,m,v) for m,v in enumerate(values,1)] + [(1,12,sum(values))]:
                db.execute("INSERT OR REPLACE INTO observation VALUES (?,?,?,?,?,?,?,?)",
                           (name,year,start,end,value,"чел.","","Пользовательский CSV"))
    db.execute("DELETE FROM airport WHERE NOT EXISTS (SELECT 1 FROM traffic WHERE airport_id = airport.id)")


def load_database(source, destination, year):
    rows = read_legacy_rows(source, year)
    with closing(sqlite3.connect(destination)) as db, db:
        db.execute("PRAGMA foreign_keys = ON")
        db.execute("BEGIN IMMEDIATE")
        apply_legacy_rows(db, rows, year)


def prepare_database(destination, source=None, year=2020):
    modern = legacy = None
    if source is not None:
        with source.open(encoding="utf-8-sig", newline="") as stream:
            header = next(csv.reader(stream, delimiter=";", strict=True), [])
        if "month_start" in header:
            modern = read_records(source)
        else:
            legacy = read_legacy_rows(source, year)

    with closing(sqlite3.connect(destination)) as db, db:
        db.execute("PRAGMA foreign_keys = ON")
        db.execute("BEGIN IMMEDIATE")
        if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='traffic'").fetchone():
            seed = read_legacy_rows(ROOT / "data" / "rosaviatsiya_2020.csv", 2020)
            apply_legacy_rows(db, seed, 2020, sync_observations=False)
        initialize(db, ROOT / "data" / "traffic.csv")
        if modern is not None:
            return apply_records(db, modern)
        if legacy is not None:
            apply_legacy_rows(db, legacy, year)
            return "Импорт завершён."



def report(db, year, start, end, airport):
    if not 1 <= start <= end <= 12 or airport < 0:
        raise ValueError("Выберите месяцы в порядке от начала к концу периода")
    airports = [dict(id=i, name=n) for i, n in db.execute(
        "SELECT DISTINCT a.id, a.name FROM airport a JOIN traffic t ON a.id=t.airport_id "
        "WHERE t.year=? ORDER BY a.name", (year,))]
    if not airports or (airport and all(a["id"] != airport for a in airports)):
        raise ValueError("Аэропорт или год отсутствует в наборе")
    base = "FROM traffic t JOIN airport a ON a.id=t.airport_id WHERE year=? AND month BETWEEN ? AND ?"
    params = (year, start, end)
    ranking = [dict(id=i, name=n, passengers=p) for i, n, p in db.execute(
        "SELECT a.id, a.name, SUM(passengers) " + base +
        " GROUP BY a.id ORDER BY SUM(passengers) DESC, a.name", params)]
    series = [dict(month=m, passengers=p) for m, p in db.execute(
        "SELECT month, SUM(passengers) " + base +
        " AND (?=0 OR a.id=?) GROUP BY month ORDER BY month", (*params, airport, airport))]
    first, last = series[0]["passengers"], series[-1]["passengers"]
    return dict(airports=airports, ranking=ranking, series=series,
                total=sum(point["passengers"] for point in series),
                peak=max(series, key=lambda point: point["passengers"]),
                change=(last / first - 1) * 100 if first and len(series) > 1 else None)


def export(data, year, start, end, airport):
    buffer = io.StringIO()
    writer = csv.writer(buffer, delimiter=";")
    writer.writerow(["Аэропорт", "Год", "Месяц с", "Месяц по", "Пассажиры"])
    for row in data["ranking"]:
        if airport and row["id"] != airport:
            continue
        name = row["name"]
        if name.lstrip().startswith(("=", "+", "-", "@")):
            name = "'" + name
        writer.writerow([name, year, start, end, row["passengers"]])
    return buffer.getvalue().encode("utf-8-sig")


API_PATHS = {"/api/report", "/api/export", "/api/years", "/api/catalogue", "/api/atlas", "/api/compare", "/api/overview", "/api/publications"}


def json_result(payload):
    return json.dumps(payload, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8", False


def api_result(database, url):
    with closing(sqlite3.connect(database)) as db, db:
        db.execute("BEGIN")
        args = parse_qs(url.query)
        if url.path == "/api/atlas":
            return json_result(atlas_data(db))
        if url.path == "/api/catalogue":
            return json_result(catalogue(db))
        if url.path in {"/api/compare", "/api/overview", "/api/publications"}:
            years = [int(args[k][0]) for k in ("base","target") if k in args]
            if len(years) != 2:
                raise ValueError("Укажите два года")
            if url.path == "/api/overview":
                if years[0] == years[1]:
                    raise ValueError("Выберите разные годы")
                return json_result(overview(db, years))
            if url.path == "/api/publications":
                result = {}
            else:
                result = compare(db, args.get("airport", [""])[0], years, args.get("mode", [""])[0])
                if args.get("sample") == ["20"]:
                    result["ranking"] = [r for r in result["ranking"] if r["name"] in NAMES]
            for key, filename in (("alternatives","source_comparison.csv"), ("milestones","dated_milestones.csv")):
                with (ROOT / "data" / filename).open(encoding="utf-8-sig", newline="") as stream:
                    result[key] = [r for r in csv.DictReader(stream, delimiter=";")
                                   if (url.path == "/api/publications" or r["airport"] == args["airport"][0])
                                   and int(r.get("year") or r["publication_date"][:4]) in years]
            return json_result(result)
        if url.path == "/api/years":
            years = [year for (year,) in db.execute("SELECT DISTINCT year FROM traffic ORDER BY year DESC")]
            return json_result({"years": years})
        args = parse_qs(url.query)
        year, start, end, airport = [int(args.get(key, [default])[0])
                                    for key, default in (("year", 2020), ("start", 1), ("end", 12), ("airport", 0))]
        data = report(db, year, start, end, airport)
    if url.path == "/api/export":
        return export(data, year, start, end, airport), "text/csv; charset=utf-8", True
    return json_result(data)


class DashboardHandler(SimpleHTTPRequestHandler):
    database = ROOT / "traffic.sqlite3"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT / "static"), **kwargs)

    def send_payload(self, status, data, content_type, download=False):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        if download:
            self.send_header("Content-Disposition", 'attachment; filename="passenger-traffic.csv"')
        self.end_headers()
        self.wfile.write(data)

    def send_json(self, status, payload):
        self.send_payload(status, json.dumps(payload, ensure_ascii=False).encode(), "application/json; charset=utf-8")

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path not in API_PATHS:
            return super().do_GET()
        try:
            self.send_payload(HTTPStatus.OK, *api_result(self.database, url))
        except ValueError as error:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})


def main():
    parser = argparse.ArgumentParser(description="Local passenger traffic dashboard, Python 3.10+.")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--import-csv", type=Path)
    parser.add_argument("--year", type=int, default=2020)
    args = parser.parse_args()
    if not 1900 <= args.year <= 2100:
        parser.error("Год должен быть в диапазоне 1900–2100")
    try:
        message = prepare_database(DashboardHandler.database, args.import_csv, args.year)
        if message is not None:
            print(message)
            return
    except (ValueError, OSError, csv.Error, sqlite3.Error) as error:
        parser.error(f"Не удалось загрузить данные: {error}")
    with ThreadingHTTPServer(("127.0.0.1", args.port), DashboardHandler) as server:
        print(f"http://127.0.0.1:{args.port}", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
