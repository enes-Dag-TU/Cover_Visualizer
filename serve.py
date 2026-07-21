#!/usr/bin/env python3
"""
Static file server for the EO Visualizer + a /save endpoint that writes screen
recordings straight into this project's  recordings/  folder.

Usage:
    python serve.py [port]      # default port 8777
    ->  http://localhost:8777/

The Record button in the app POSTs the captured .webm to  /save?name=<file>,
and this server stores it under  recordings/.  If you serve the folder with a
plain `python -m http.server` instead, recordings simply download to your
browser's Downloads folder rather than the project.
"""
import http.server
import socketserver
import os
import sys
from urllib.parse import urlparse, parse_qs

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8777
ROOT = os.path.dirname(os.path.abspath(__file__))
REC_DIR = os.path.join(ROOT, "recordings")


class Handler(http.server.SimpleHTTPRequestHandler):
    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path == "/save":
            name = parse_qs(parsed.query).get("name", ["recording.webm"])[0]
            name = os.path.basename(name) or "recording.webm"   # no path traversal
            length = int(self.headers.get("Content-Length", 0))
            data = self.rfile.read(length)
            os.makedirs(REC_DIR, exist_ok=True)
            with open(os.path.join(REC_DIR, name), "wb") as f:
                f.write(data)
            body = ('{"ok":true,"path":"recordings/%s"}' % name).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            print("Saved recording -> recordings/%s (%d bytes)" % (name, len(data)))
        else:
            self.send_error(404, "Unknown POST path")

    def end_headers(self):
        # Avoid caching stale JS/JSON during development.
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        # Quieter console: only log POSTs and errors.
        if args and str(args[0]).startswith("POST"):
            super().log_message(fmt, *args)


def lan_ip():
    import socket
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
    except Exception:
        ip = "127.0.0.1"
    finally:
        s.close()
    return ip


if __name__ == "__main__":
    os.chdir(ROOT)
    socketserver.ThreadingTCPServer.allow_reuse_address = True
    # ("", PORT) binds all interfaces (0.0.0.0), so it is reachable over the LAN.
    with socketserver.ThreadingTCPServer(("", PORT), Handler) as httpd:
        print("EO Visualizer serving %s" % ROOT)
        print("  on this machine :  http://localhost:%d/" % PORT)
        print("  from another PC :  http://%s:%d/" % (lan_ip(), PORT))
        print("  recordings saved to:  %s" % REC_DIR)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nstopped.")
