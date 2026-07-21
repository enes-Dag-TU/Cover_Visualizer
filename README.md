# EO Satellite Imaging Visualizer

A 2D/3D web tool for visualizing Earth-observation satellite tasking: it propagates
each satellite from its **TLE** (SGP4 via `satellite.js`), draws orbits + ground
tracks on a **CesiumJS** globe, and renders **pushbroom imaging footprints** — one
color per satellite — over a detailed Earth texture. National-capital and
major-city label layers can be toggled on/off.

## Run

### Option A — Standalone Windows app (`.exe`)

`dist/EO_Visualizer.exe` is a single self-contained executable (no Python needed).
**Double-click it** and it will:

1. start a local web server,
2. open your browser at `http://localhost:8777/` (auto-picks another port if busy),
3. save screen recordings into a `recordings/` folder next to the exe.

A small console window stays open — **close it to stop the app**. You can copy the
`.exe` anywhere; it carries all the web assets inside it.

To rebuild the exe after changing the code:

```bash
py -m pip install pyinstaller     # one time
py build_exe.py                   # -> dist/EO_Visualizer.exe
```

### Option B — Run from source (Linux / macOS / Windows)

The tool loads its JSON with `fetch`, so it must be served over HTTP (not opened as
a `file://` URL). From this folder:

```bash
python3 app.py             # launcher: serves on all interfaces + opens a browser
# or:
python3 serve.py           # plain dev server (also serves on all interfaces)
```

### Changing the address (host / port)

The address is set in **`config.json`**, created automatically next to the app on
first run:

```json
{
  "host": "0.0.0.0",
  "port": 8777
}
```

Edit it and restart the app:
- `"host": "0.0.0.0"` — reachable from other computers on the LAN (default).
- `"host": "127.0.0.1"` — local-only (nobody else can reach it).
- `"port"` — any free port you like (e.g. `8080`).

Command-line overrides also work: `python3 app.py <port> [host]`
(e.g. `python3 app.py 8080 0.0.0.0`). The app prints the exact address it bound to.

### Access from another computer on the network

With `"host": "0.0.0.0"` the server binds all network interfaces, so you can run it
on one machine (e.g. Ubuntu) and open it from another (e.g. Windows). On startup it
prints both URLs:

```
  On this machine : http://localhost:8777/
  From another PC : http://192.168.x.y:8777/     <- open THIS on the other computer
```

On the remote computer, browse to `http://<server-ip>:8777/`. If it won't connect,
open the port in the server's firewall, e.g. on Ubuntu:

```bash
sudo ufw allow 8777/tcp
```

Find the server's IP with `ip addr` (Linux) or `ipconfig` (Windows). Note: the
`.exe` is a **Windows** binary — on Ubuntu run `python3 app.py` instead (or build a
Linux binary there with `python3 build_exe.py`). Binding to `0.0.0.0` exposes the
page (and the `/save` recording endpoint) to everyone on the LAN; use only on a
trusted network, or set `BIND_HOST = "127.0.0.1"` in `app.py` for local-only.

(You can also click **📂 Load JSON…**, or **drag a `.json` file onto the page**, to
load a scenario directly — this works even on `file://`.)

> **"Load JSON doesn't work"?** The most common cause is opening `index.html` by
> double-clicking it (a `file://` URL), which browsers block from auto-loading the
> sample — you'll now see a red banner explaining this. Serve the folder over HTTP
> as shown above. If a specific file fails to load, the banner names exactly what's
> wrong (missing `id`, malformed TLE line, bad `time`, too few corners, …), and the
> previously loaded scenario stays on screen.

## Features

- **2D / 2.5D / 3D** — use the scene-mode picker in the top-right toolbar.
- **Detailed textures (2D & 3D)** — defaults to high-resolution **Esri World
  Imagery** (satellite/aerial), which needs **no token** and applies to every
  scene mode. The base-layer picker (globe icon, top-right) also offers a
  **Sentinel-2 cloudless** EO mosaic, **Esri imagery + labels**, **OpenStreetMap**,
  and an offline **Natural Earth II** fallback. Add a free
  [Cesium Ion](https://ion.cesium.com/) token in `settings.ionAccessToken` to also
  unlock **Cesium World Imagery** + world terrain. (All basemaps except the offline
  one require an internet connection.)
- **Per-satellite color** for orbit, ground track, footprints, and sensor rays.
- **Pushbroom footprints** rendered from the 4 imaging corners, with a striped
  material evoking the along-track scan (toggle via `settings.pushbroomStripes`).
- **Sensor rays** from the satellite position (at imaging time) to each footprint.
- **Layer toggles** — **Orbit lines** and **Ground tracks** each have an on/off
  button (both on by default).
- **City toggles** — Capitals (gold) and Major cities (white); edit `js/cities.js`.
- **Timeline animation** — orbits animate across the imaging window, and **each
  imaging area appears the moment its imaging time is reached** (and stays visible
  afterwards), so playing the timeline reveals coverage as it is acquired.
- **Reset to start time** — the **⏮ Reset to start time** button jumps the playhead
  to `settings.startTime` (or `scenario.startTime`) from the JSON and starts playing,
  so you can replay the whole acquisition sequence from the beginning. On load the
  playhead instead parks at the last imaging time so every area is visible at once.
- **Screen recording** — the **⏺ Record animation** button captures the globe to an
  **`.mp4`** video (H.264, via the browser's MediaRecorder). It replays the animation
  from the start and stops automatically at the end. When served with `serve.py`, the
  video is written to `./recordings/`; otherwise it downloads via the browser. No text
  is drawn over the imaged areas so the recording stays clean. (If the browser can't
  record MP4 — e.g. Firefox — it falls back to `.webm` and the banner says so; Chrome
  and Edge record MP4 directly.)

## JSON input format

```jsonc
{
  "scenario": {
    "name": "EO Tasking Demo",
    "description": "free text",
    "epoch": "2026-07-18T00:00:00Z"      // used only if no imaging times exist
  },

  "settings": {                          // all optional
    "ionAccessToken": "",                // Cesium Ion token for detailed imagery/terrain
    "startTime": "2026-07-18T08:30:00Z", // animation start (⏮ Reset jumps here); UTC ISO-8601
    "stopTime":  "2026-07-18T13:20:00Z", // animation end
    "orbitSampleSeconds": 20,            // propagation step for the orbit path
    "orbitWindowMinutes": 50,            // clock padding used only when start/stopTime are omitted
    "showOrbitPaths": true,
    "showGroundTracks": true,
    "showSensorRays": true,
    "footprintAlpha": 0.35,              // 0..1 fill opacity
    "pushbroomStripes": true             // striped scan look vs. flat fill
  },

  "satellites": [
    {
      "id": "SAT-A",                     // required, unique satellite ID
      "name": "GOAT-EO Alpha",          // display name (optional)
      "color": "#ff4d4d",               // any CSS color; auto-assigned if omitted
      "tle": {
        "line1": "1 39084U ...",
        "line2": "2 39084  ..."
      },
      "imaging": [                       // 0..N imaging passes for this satellite
        {
          "time": "2026-07-18T10:12:00Z",          // UTC ISO-8601
          "attitude": { "roll": 8.0, "pitch": 0.0, "yaw": 0.0 },  // OPTIONAL, degrees
          "area": [                                 // exactly the 4 corners of the
            { "lat": 41.20, "lon": 28.70 },         // rectangular imaging area,
            { "lat": 41.30, "lon": 29.30 },         // in order around the polygon
            { "lat": 40.70, "lon": 29.45 },
            { "lat": 40.60, "lon": 28.85 }
          ]
        }
      ]
    }
  ]
}
```

### Field notes

| Field | Required | Meaning |
|-------|----------|---------|
| `satellites[].id` | ✅ | Unique satellite identifier. |
| `satellites[].tle.line1/line2` | ✅ | Standard two-line element set; propagated with SGP4. |
| `satellites[].color` | — | Per-satellite color; falls back to a palette. |
| `imaging[].time` | ✅* | UTC time of imaging; drives sensor ray + clock window. |
| `imaging[].area` | ✅ | 4 `{lat,lon}` corners of the rectangular footprint. |
| `imaging[].attitude` | — | Optional roll/pitch/yaw (deg), shown in the info box. |

\* If no imaging times are present at all, the clock centers on `scenario.epoch`.

### Tolerant loading

The loader cleans up common quirks instead of rejecting the file, so a scenario
loads even if it isn't perfectly formatted:

- **Coordinates as strings** (`"lat": "41.2"`) are coerced to numbers; corners may
  also be given as `[lat, lon]` pairs.
- **TLE** may be `{ line1, line2 }`, a `[name, line1, line2]` array, or a single
  multi-line string (a leading name line is ignored). Extra spaces are trimmed.
- `imaging` may be a single pass object instead of an array; a missing `id` is
  auto-assigned.

Only a file with no `satellites` array is rejected. Anything that still can't be
drawn (e.g. an unpropagatable TLE) is skipped, the rest is shown, and a banner
lists what was skipped — the load never silently does nothing.

## Files

- `index.html` — UI shell + CDN dependencies.
- `js/app.js` — propagation, orbit/footprint/city rendering, controls.
- `js/cities.js` — capital + major-city reference data.
- `test.json` — the working input scenario, **loaded on startup** if present.
- `sample_data.json` — fallback example scenario (used if `test.json` is missing).
- `config.json` — server address (`host`/`port`); auto-created next to the app, editable.
- `app.py` — desktop launcher (serves the app + opens the browser); the exe entry point.
- `serve.py` — plain dev server (run from source).
- `build_exe.py` — packages everything into `dist/EO_Visualizer.exe` via PyInstaller.
- `dist/EO_Visualizer.exe` — the standalone double-click app.
