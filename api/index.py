"""Точка входа для Vercel: те же API-маршруты, что и в app.py.

Статические файлы из static/ раздаёт сам Vercel. База SQLite собирается
из data/ во временном каталоге при первом запросе к функции.
"""
import sqlite3
import sys
import tempfile
import threading
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import API_PATHS, DashboardHandler, api_result, prepare_database  # noqa: E402

DATABASE = Path(tempfile.gettempdir()) / "traffic.sqlite3"
_lock = threading.Lock()
_ready = False


def ensure_database():
    global _ready
    with _lock:
        if not _ready:
            DATABASE.unlink(missing_ok=True)
            prepare_database(DATABASE)
            _ready = True


class handler(BaseHTTPRequestHandler):
    send_payload = DashboardHandler.send_payload
    send_json = DashboardHandler.send_json

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path not in API_PATHS:
            return self.send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})
        try:
            ensure_database()
            self.send_payload(HTTPStatus.OK, *api_result(DATABASE, url))
        except ValueError as error:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
