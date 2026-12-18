#!/usr/bin/env python3
"""A small stateless HTTP service that reads bank statement PDFs. Only the API container talks to it (internal network, no port published).

    POST /v1/extract/intesa   body: the PDF bytes (Content-Type: application/pdf)   ->  200 JSON, see intesa.extract
    GET  /health

It keeps nothing: the PDF is read in memory and forgotten. 413 when the body is too large, 422 when the PDF is not a statement it
understands (the message says why), 400 for a bad request.
"""
import json
import logging
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import intesa

MAX_BYTES = int(os.environ.get("MAX_PDF_BYTES", 20 * 1024 * 1024))
log = logging.getLogger("pdf-service")


class Handler(BaseHTTPRequestHandler):
    server_version = "pdf-service"

    def log_message(self, fmt, *args):  # no client data in the logs, only the request line
        log.info("%s %s", self.command, self.path)

    def _send(self, status, body):
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/health":
            return self._send(200, {"status": "ok"})
        self._send(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/v1/extract/intesa":
            return self._send(404, {"error": "not found"})
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            return self._send(400, {"error": "Content-Length is required"})
        if length <= 0:
            return self._send(400, {"error": "empty body"})
        if length > MAX_BYTES:
            return self._send(413, {"error": f"the PDF is larger than {MAX_BYTES // (1024 * 1024)} MB"})
        body = self.rfile.read(length)
        if not body.startswith(b"%PDF"):
            return self._send(422, {"error": "the file is not a PDF"})
        try:
            self._send(200, intesa.extract(body))
        except intesa.StatementError as e:
            self._send(422, {"error": str(e)})
        except Exception:  # a damaged or hostile PDF must not take the service down
            log.exception("could not read the PDF")
            self._send(422, {"error": "the PDF could not be read"})


def main():
    logging.basicConfig(level=logging.INFO, stream=sys.stdout, format="%(asctime)s %(levelname)s %(message)s")
    port = int(os.environ.get("PORT", "8090"))
    log.info("listening on :%d", port)
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()


if __name__ == "__main__":
    main()
