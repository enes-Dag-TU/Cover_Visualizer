#!/usr/bin/env python3
"""
EO Satellite Imaging Visualizer — desktop launcher.

Double-click the built EO_Visualizer.exe (or run `py app.py`) and it will:
  1. start a local web server that serves the visualizer,
  2. open your default browser at http://localhost:<port>/, and
  3. save screen recordings into a  recordings/  folder next to the exe.

Close the console window to stop the server.

Build the exe with:  py build_exe.py     (or see build_exe.py for the command)
"""
import http.server
import socketserver
import os
import sys
import socket
import json
import threading
import webbrowser
from urllib.parse import urlparse, parse_qs

# Defaults; overridden by config.json (next to the exe) or command-line args.
DEFAULT_HOST = "0.0.0.0"   # all interfaces (reachable over the LAN); "127.0.0.1" = local only
DEFAULT_PORT = 8777


def resource_dir():
    """Folder that holds the web assets (index.html, js/, sample_data.json).
    When frozen by PyInstaller these are unpacked to a temp dir (sys._MEIPASS)."""
    if getattr(sys, "frozen", False):
        return sys._MEIPASS
    return os.path.dirname(os.path.abspath(__file__))


def app_dir():
    """Folder the program actually lives in — where recordings/ should go."""
    if getattr(sys, "frozen", False):
        return os.path.dirname(sys.executable)
    return os.path.dirname(os.path.abspath(__file__))


RES_DIR = resource_dir()
REC_DIR = os.path.join(app_dir(), "recordings")


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=RES_DIR, **kwargs)

    def translate_path(self, path):
        # Serve from the bundled assets, but let a file of the same name placed
        # NEXT TO the exe override it — so you can edit test.json beside the exe
        # (and reload the page) without rebuilding.
        default_path = super().translate_path(path)
        try:
            rel = os.path.relpath(default_path, RES_DIR)
            if not rel.startswith(".."):
                external = os.path.join(app_dir(), rel)
                if os.path.isfile(external):
                    return external
        except ValueError:
            pass
        return default_path

    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path == "/save":
            name = parse_qs(parsed.query).get("name", ["recording.mp4"])[0]
            name = os.path.basename(name) or "recording.mp4"   # no path traversal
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
            print("  saved recording -> recordings/%s (%d bytes)" % (name, len(data)))
        else:
            self.send_error(404, "Unknown POST path")

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        pass  # keep the console clean


CONFIG_PATH = os.path.join(app_dir(), "config.json")


def load_config():
    """Host/port come from config.json (created next to the exe on first run), then
    optional command-line overrides:  app.py [port] [host]."""
    cfg = {"host": DEFAULT_HOST, "port": DEFAULT_PORT}

    if os.path.isfile(CONFIG_PATH):
        try:
            with open(CONFIG_PATH, "r", encoding="utf-8") as f:
                user = json.load(f)
            if isinstance(user.get("host"), str) and user["host"].strip():
                cfg["host"] = user["host"].strip()
            if isinstance(user.get("port"), int):
                cfg["port"] = user["port"]
        except Exception as e:
            print("  ! Could not read config.json (%s); using defaults." % e)
    else:
        # Write a template so the address is easy to change without editing code.
        try:
            with open(CONFIG_PATH, "w", encoding="utf-8") as f:
                json.dump({"host": DEFAULT_HOST, "port": DEFAULT_PORT}, f, indent=2)
            print("  Created config.json — edit \"host\"/\"port\" there to change the address.")
        except Exception:
            pass

    # Command-line overrides win:  app.py [port] [host]
    argv = sys.argv[1:]
    if len(argv) >= 1:
        try:
            cfg["port"] = int(argv[0])
        except ValueError:
            pass
    if len(argv) >= 2 and argv[1].strip():
        cfg["host"] = argv[1].strip()
    return cfg


def find_free_port(host, preferred):
    for p in [preferred, preferred + 1, preferred + 2, 8888, 0]:
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            s.bind((host, p))
            port = s.getsockname()[1]
            s.close()
            return port
        except OSError:
            s.close()
    return preferred


def lan_ip():
    """Best-effort LAN IP of this machine (no packets are actually sent)."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
    except Exception:
        ip = "127.0.0.1"
    finally:
        s.close()
    return ip


def main():
    cfg = load_config()
    host = cfg["host"]
    port = find_free_port(host, cfg["port"])
    local_url = "http://localhost:%d/" % port
    net_url = "http://%s:%d/" % (lan_ip(), port)
    socketserver.ThreadingTCPServer.allow_reuse_address = True
    httpd = socketserver.ThreadingTCPServer((host, port), Handler)

    on_lan = host not in ("127.0.0.1", "localhost")

    print("=" * 60)
    print(" EO Satellite Imaging Visualizer")
    print("=" * 60)
    print("  Bound to          : %s:%d   (config.json / args)" % (host, port))
    print("  On this machine   : " + local_url)
    if on_lan:
        print("  From another PC   : " + net_url)
        print("  (open that address in the other computer's browser)")
    print("  Recordings folder : " + REC_DIR)
    print("  Change the address in config.json (\"host\", \"port\"),")
    print("  or run:  app  <port> [host]")
    print("  Keep this window open. Press Ctrl+C / close it to stop.")
    if on_lan:
        print("  If a remote PC can't connect, allow the port in the firewall,")
        print("        e.g. on Ubuntu:  sudo ufw allow %d/tcp" % port)
    print("=" * 60)
    sys.stdout.flush()

    # Open a browser on THIS machine (harmless/no-op on a headless server).
    def _open():
        try:
            webbrowser.open(local_url)
        except Exception:
            pass
    threading.Timer(1.0, _open).start()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.shutdown()
        print("stopped.")


if __name__ == "__main__":
    main()
