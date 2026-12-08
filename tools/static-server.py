#!/usr/bin/env python3
"""Простой многопоточный статический сервер для локальных замеров (без сжатия)."""
import os, sys
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler

ROOT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else '.')
PORT = int(sys.argv[2] if len(sys.argv) > 2 else 4182)
HOST = sys.argv[3] if len(sys.argv) > 3 else '127.0.0.1'

class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)
    def log_message(self, *a):
        pass
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
