"""Serve a deterministic live Codeforces contest for deployment and browser checks."""
import argparse
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from time import time
from urllib.parse import urlsplit

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--port", type=int, required=True)
args = parser.parse_args()
fixture = json.loads((Path(__file__).parent / "fixtures" / "1735.json").read_text())
contest = fixture["standings"]["result"]["contest"]
contest.update(phase="CODING", startTimeSeconds=int(time()) - 600, relativeTimeSeconds=600)
responses = {
    "/api/contest.standings": fixture["standings"],
    "/api/contest.status": fixture["submissions"],
    "/api/contest.hacks": {"status": "OK", "result": []},
}
encoded = {path: json.dumps(payload).encode() for path, payload in responses.items()}


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        payload = encoded.get(urlsplit(self.path).path)
        if payload is None:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


ThreadingHTTPServer(("127.0.0.1", args.port), Handler).serve_forever()
