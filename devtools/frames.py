#!/usr/bin/env python3
"""Saves what camera.html posts (http://127.0.0.1:8799/NAME) as devtools/frames/NAME.
   python3 frames.py [DIR]"""
import http.server, os, sys
DIR = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "frames")
os.makedirs(DIR, exist_ok=True)

class H(http.server.BaseHTTPRequestHandler):
    def cors(self):
        self.send_header("Access-Control-Allow-Origin", "*"); self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header("Access-Control-Allow-Methods", "POST")
    def do_OPTIONS(self):
        self.send_response(204); self.cors(); self.end_headers()
    def do_POST(self):
        n = int(self.headers["Content-Length"]); name = os.path.basename(self.path.strip("/")) or "x.jpg"
        with open(os.path.join(DIR, name), "wb") as f: f.write(self.rfile.read(n))
        self.send_response(200); self.cors(); self.end_headers(); self.wfile.write(b"ok")
    def log_message(self, *a): pass

http.server.HTTPServer(("127.0.0.1", 8799), H).serve_forever()
