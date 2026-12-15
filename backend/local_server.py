#!/usr/bin/env python3
"""Local HTTP development server for CuidaVoz backend (mirrors Lambda API behavior)."""

from __future__ import annotations

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import sys
from pathlib import Path
from urllib.parse import urlparse

BACKEND_DIR = Path(__file__).resolve().parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from src.api_core import CuidaVozApp  # noqa: E402

APP = CuidaVozApp()


class CuidaVozRequestHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _send_json(self, status_code: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type,Authorization")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type,Authorization")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        status, payload = APP.handle_request("GET", parsed.path)
        self._send_json(status, payload)

    def _handle_write(self, method: str) -> None:
        parsed = urlparse(self.path)
        length = int(self.headers.get("Content-Length", "0") or 0)
        body_data = {}
        if length > 0:
            raw = self.rfile.read(length).decode("utf-8")
            try:
                loaded = json.loads(raw)
                if isinstance(loaded, dict):
                    body_data = loaded
            except json.JSONDecodeError:
                self._send_json(400, {"error": "JSON inválido en el cuerpo de la solicitud."})
                return
        status, payload = APP.handle_request(method, parsed.path, body_data)
        self._send_json(status, payload)

    def do_POST(self) -> None:  # noqa: N802
        self._handle_write("POST")

    def do_PUT(self) -> None:  # noqa: N802
        self._handle_write("PUT")

    def do_DELETE(self) -> None:  # noqa: N802
        self._handle_write("DELETE")

    def log_message(self, format: str, *args) -> None:  # noqa: A003
        sys.stdout.write(f"[CuidaVoz API] {self.address_string()} - {format % args}\n")


def main() -> None:
    port = int(os.getenv("PORT", "8000"))
    server = ThreadingHTTPServer(("0.0.0.0", port), CuidaVozRequestHandler)
    print(f"CuidaVoz local server listening on http://localhost:{port} (mode={APP.mode})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down CuidaVoz local server...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
