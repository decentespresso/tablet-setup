#!/usr/bin/env python3
"""Local test server for the Chrome version (http://127.0.0.1:8790/, this computer only).
   python3 dev-server.py [PORT]   (8790 if not given; devtools/README.md uses 8791)

Serves the page, plus:
  /decaid/<file>    the latest Decaid release files from GitHub (GitHub's download server
                    doesn't let web pages read its files; the published page uses Decent's mirror)
  /wifi.conf        ./wifi.conf (never committed), so test runs join a Wi-Fi without typing it
"""
import http.server, os, sys, urllib.request, time
HERE = os.path.dirname(os.path.abspath(__file__))
GH = "https://github.com/decentespresso/decaid/releases/latest/download/"
CACHE = {}

class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=HERE, **k)
    def end_headers(self):
        self.send_header("Cache-Control", "no-store"); super().end_headers()
    def blob(self, data, ctype="application/octet-stream"):
        self.send_response(200); self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data))); self.end_headers(); self.wfile.write(data)
    def do_GET(self):
        p = self.path.split("?")[0]
        if p.startswith("/decaid/"):
            name = os.path.basename(p)
            if name not in ("decaid-android-latest.apk", "decaid-latest-SHA256SUMS.txt"): return self.send_error(404)
            hit = CACHE.get(name)
            if not hit or time.time() - hit[0] > 600:
                with urllib.request.urlopen(GH + name, timeout=120) as r: CACHE[name] = (time.time(), r.read())
            return self.blob(CACHE[name][1])
        if p == "/wifi.conf":
            f = os.path.join(HERE, "wifi.conf")
            return self.blob(open(f, "rb").read(), "text/plain") if os.path.exists(f) else self.send_error(404)
        return super().do_GET()

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8790
http.server.ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
