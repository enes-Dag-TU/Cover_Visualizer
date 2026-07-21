/* =====================================================================
 * EO Satellite Imaging Visualizer
 * - CesiumJS globe (2D / 2.5D Columbus / 3D via built-in scene mode picker)
 * - SGP4 TLE propagation via satellite.js
 * - Pushbroom imaging footprints, one color per satellite
 * - City label layers with open/close toggles
 * ===================================================================== */

(function () {
  "use strict";

  const DEFAULT_PALETTE = [
    "#ff4d4d", "#4d9dff", "#42d977", "#ffb020",
    "#b56dff", "#26d0d0", "#ff6fb5", "#9ecf3a"
  ];

  let viewer = null;
  let scenarioEntities = new Cesium.CustomDataSource("scenario");
  let cityCapitalDS = new Cesium.CustomDataSource("capitals");
  let cityMajorDS = new Cesium.CustomDataSource("major");
  let currentData = null;
  let allFootprintPoints = [];
  let orbitsVisible = false;  // "Orbit lines" toggle state (off by default)
  let tracksVisible = false;  // "Ground tracks" toggle state (off by default)
  let cornerLabelsVisible = false; // "Point order" numbered corner labels (off by default)

  /* ---------- Imagery basemaps (detailed, token-free) ---------- */
  function buildImageryViewModels(hasIonToken) {
    const icon = function (name) {
      return Cesium.buildModuleUrl("Widgets/Images/ImageryProviders/" + name);
    };
    const models = [];

    // 1) Esri World Imagery — high-res satellite/aerial, no token. Default.
    models.push(new Cesium.ProviderViewModel({
      name: "Esri World Imagery",
      iconUrl: icon("esriWorldImagery.png"),
      tooltip: "High-resolution satellite & aerial imagery (Esri / Maxar). Detailed in 2D and 3D.",
      creationFunction: function () {
        return new Cesium.UrlTemplateImageryProvider({
          url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
          maximumLevel: 19,
          credit: "Imagery © Esri, Maxar, Earthstar Geographics, and the GIS User Community"
        });
      }
    }));

    // 2) Sentinel-2 cloudless (EOX) — cloud-free global EO mosaic, no token.
    models.push(new Cesium.ProviderViewModel({
      name: "Sentinel-2 cloudless",
      iconUrl: icon("esriWorldImagery.png"),
      tooltip: "Cloud-free Sentinel-2 global mosaic (EOX). Well suited to EO context.",
      creationFunction: function () {
        return new Cesium.WebMapTileServiceImageryProvider({
          url: "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/{TileMatrix}/{TileRow}/{TileCol}.jpg",
          layer: "s2cloudless-2020_3857",
          style: "default",
          tileMatrixSetID: "g",
          maximumLevel: 17,
          credit: "Sentinel-2 cloudless 2020 by EOX IT Services GmbH (contains modified Copernicus Sentinel data)"
        });
      }
    }));

    // 3) Esri imagery + labels/roads reference overlay.
    models.push(new Cesium.ProviderViewModel({
      name: "Esri Imagery + labels",
      iconUrl: icon("esriWorldImagery.png"),
      tooltip: "Esri satellite imagery with place-name and boundary reference overlay.",
      creationFunction: function () {
        const base = new Cesium.UrlTemplateImageryProvider({
          url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
          maximumLevel: 19,
          credit: "Imagery © Esri, Maxar, Earthstar Geographics"
        });
        // Reference overlay is added as a second layer after creation (see below).
        base._eoOverlay = "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}";
        return base;
      }
    }));

    // 4) OpenStreetMap — detailed street map, no token.
    models.push(new Cesium.ProviderViewModel({
      name: "OpenStreetMap",
      iconUrl: icon("openStreetMap.png"),
      tooltip: "Detailed OpenStreetMap street map.",
      creationFunction: function () {
        return new Cesium.UrlTemplateImageryProvider({
          url: "https://a.tile.openstreetmap.org/{z}/{x}/{y}.png",
          maximumLevel: 19,
          credit: "© OpenStreetMap contributors"
        });
      }
    }));

    // 5) Natural Earth II — offline fallback bundled with Cesium (works with no internet).
    models.push(new Cesium.ProviderViewModel({
      name: "Natural Earth II (offline)",
      iconUrl: icon("naturalEarthII.png"),
      tooltip: "Low-res imagery bundled with Cesium. Works with no internet connection.",
      creationFunction: function () {
        return new Cesium.TileMapServiceImageryProvider({
          url: Cesium.buildModuleUrl("Assets/Textures/NaturalEarthII")
        });
      }
    }));

    // 6) Cesium World Imagery (only if an Ion token is configured).
    if (hasIonToken) {
      models.unshift(new Cesium.ProviderViewModel({
        name: "Cesium World Imagery",
        iconUrl: icon("cesiumWorldImagery.png"),
        tooltip: "Cesium ion high-resolution world imagery (requires token).",
        creationFunction: function () {
          return Cesium.IonImageryProvider.fromAssetId(2);
        }
      }));
    }

    return models;
  }

  // Add a labels/roads overlay if the selected base imagery requested one.
  function applyReferenceOverlay() {
    if (!viewer) return;
    const layers = viewer.imageryLayers;
    // remove any prior overlay we added
    for (let i = layers.length - 1; i >= 0; i--) {
      if (layers.get(i)._isEoOverlay) layers.remove(layers.get(i), true);
    }
    const base = layers.get(0);
    const prov = base && base.imageryProvider;
    if (prov && prov._eoOverlay) {
      const ov = layers.addImageryProvider(new Cesium.UrlTemplateImageryProvider({
        url: prov._eoOverlay, maximumLevel: 19
      }));
      ov._isEoOverlay = true;
    }
  }

  /* ---------- Cesium bootstrap ---------- */
  function initViewer(ionToken) {
    if (ionToken) {
      Cesium.Ion.defaultAccessToken = ionToken;
    }

    // Detailed, token-free imagery providers. Cesium applies the base imagery to
    // ALL scene modes (2D, Columbus, 3D), so these give detailed textures in both
    // 2D and 3D automatically. The picker lets the user switch basemaps.
    const imageryViewModels = buildImageryViewModels(!!ionToken);

    const opts = {
      animation: true,
      timeline: true,
      sceneModePicker: true,   // gives 3D / 2D / Columbus toggle
      baseLayerPicker: true,
      imageryProviderViewModels: imageryViewModels,
      selectedImageryProviderViewModel: imageryViewModels[0], // Esri detailed by default
      terrainProviderViewModels: [],
      geocoder: false,
      homeButton: true,
      navigationHelpButton: false,
      fullscreenButton: true,
      infoBox: true,
      selectionIndicator: true,
      // preserveDrawingBuffer lets us capture the WebGL canvas for screen recording.
      contextOptions: { webgl: { preserveDrawingBuffer: true } }
    };

    viewer = new Cesium.Viewer("cesiumContainer", opts);
    window.eoViewer = viewer; // exposed for debugging / external scripting
    // Lighting off by default so the full Earth texture (and every imaging area,
    // day or night side) stays visible. Toggle the sun in the toolbar if desired.
    viewer.scene.globe.enableLighting = false;
    viewer.scene.globe.depthTestAgainstTerrain = false;
    viewer.dataSources.add(scenarioEntities);
    viewer.dataSources.add(cityCapitalDS);
    viewer.dataSources.add(cityMajorDS);

    // Add a reference overlay when the picked basemap asks for one, now and on change.
    applyReferenceOverlay();
    if (viewer.baseLayerPicker) {
      Cesium.knockout.getObservable(
        viewer.baseLayerPicker.viewModel, "selectedImagery"
      ).subscribe(function () { setTimeout(applyReferenceOverlay, 0); });
    }

    // With an Ion token, also enable detailed world terrain (imagery is in the picker).
    if (ionToken) {
      Cesium.createWorldTerrainAsync().then(function (t) {
        viewer.terrainProvider = t;
      }).catch(function () { /* keep ellipsoid */ });
    }

    buildCityLayers();
    watchRecordingEnd();
  }

  /* ---------- TLE / orbit propagation ---------- */
  function satrecFromTle(tle) {
    return satellite.twoline2satrec(tle.line1.trim(), tle.line2.trim());
  }

  // Returns Cesium.Cartesian3 (ECEF) for a satrec at a JS Date, or null.
  function propagateToCartesian(satrec, jsDate) {
    const pv = satellite.propagate(satrec, jsDate);
    if (!pv || !pv.position) return null;
    const gmst = satellite.gstime(jsDate);
    const geo = satellite.eciToGeodetic(pv.position, gmst);
    const lon = satellite.degreesLong(geo.longitude);
    const lat = satellite.degreesLat(geo.latitude);
    const altM = geo.height * 1000.0;
    if (!isFinite(lon) || !isFinite(lat) || !isFinite(altM)) return null;
    return Cesium.Cartesian3.fromDegrees(lon, lat, altM);
  }

  function propagateToCartographic(satrec, jsDate) {
    const pv = satellite.propagate(satrec, jsDate);
    if (!pv || !pv.position) return null;
    const gmst = satellite.gstime(jsDate);
    const geo = satellite.eciToGeodetic(pv.position, gmst);
    return {
      lon: satellite.degreesLong(geo.longitude),
      lat: satellite.degreesLat(geo.latitude),
      alt: geo.height * 1000.0
    };
  }

  /* ---------- Time helpers ---------- */
  function parseTime(s) { return Cesium.JulianDate.fromIso8601(s); }

  function computeTimeWindow(data) {
    const settings = data.settings || {};
    const scenario = data.scenario || {};

    const times = [];
    data.satellites.forEach(function (s) {
      (s.imaging || []).forEach(function (im) {
        if (im.time) times.push(parseTime(im.time));
      });
    });
    times.sort(Cesium.JulianDate.compare);

    const win = settings.orbitWindowMinutes || 50;

    // Explicit animation start/stop, defined in the JSON, take priority.
    // Accepted as settings.startTime / settings.stopTime or scenario.startTime /
    // scenario.stopTime (UTC ISO-8601). Otherwise derive from the imaging times.
    const startIso = settings.startTime || scenario.startTime;
    const stopIso = settings.stopTime || scenario.stopTime;

    let start, stop;
    if (startIso) {
      start = parseTime(startIso);
    } else if (times.length) {
      start = Cesium.JulianDate.addMinutes(times[0], -win / 2, new Cesium.JulianDate());
    } else {
      start = parseTime(scenario.epoch || new Date().toISOString());
    }

    if (stopIso) {
      stop = parseTime(stopIso);
    } else if (times.length) {
      stop = Cesium.JulianDate.addMinutes(times[times.length - 1], win / 2, new Cesium.JulianDate());
    } else {
      stop = Cesium.JulianDate.addMinutes(start, win, new Cesium.JulianDate());
    }

    // Guarantee the window actually contains every imaging time and start < stop.
    if (times.length) {
      if (Cesium.JulianDate.greaterThan(start, times[0])) {
        start = Cesium.JulianDate.addMinutes(times[0], -1, new Cesium.JulianDate());
      }
      if (Cesium.JulianDate.lessThan(stop, times[times.length - 1])) {
        stop = Cesium.JulianDate.addMinutes(times[times.length - 1], 1, new Cesium.JulianDate());
      }
    }
    if (Cesium.JulianDate.lessThanOrEquals(stop, start)) {
      stop = Cesium.JulianDate.addMinutes(start, win, new Cesium.JulianDate());
    }
    return { start: start, stop: stop };
  }

  /* ---------- Build a satellite: orbit path + moving point + ground track ---------- */
  function buildSatellite(sat, color, window, settings) {
    const satrec = satrecFromTle(sat.tle);
    const step = (settings && settings.orbitSampleSeconds) || 20;

    // Orbital period from the TLE mean motion (satrec.no is rad/min), so we can
    // sample a FULL orbit and draw the complete track, not just the clock window.
    const periodMin = (satrec.no && satrec.no > 0) ? (2 * Math.PI / satrec.no) : 95;
    const periodSec = periodMin * 60;

    const posProp = new Cesium.SampledPositionProperty();
    posProp.setInterpolationOptions({
      interpolationDegree: 2,
      interpolationAlgorithm: Cesium.LagrangePolynomialApproximation
    });

    // Sample one extra period on each side of the window so the path always has
    // enough samples to render a full ellipse (lead/trail = half a period).
    const sampleStart = Cesium.JulianDate.addSeconds(window.start, -periodSec, new Cesium.JulianDate());
    const sampleStop = Cesium.JulianDate.addSeconds(window.stop, periodSec, new Cesium.JulianDate());

    const groundPositions = [];
    let t = sampleStart.clone();
    let guard = 0;
    while (Cesium.JulianDate.compare(t, sampleStop) <= 0 && guard < 100000) {
      const jsDate = Cesium.JulianDate.toDate(t);
      const cart = propagateToCartesian(satrec, jsDate);
      if (cart) {
        posProp.addSample(t.clone(), cart);
        // Keep the ground track to the clock window only (a full-period track
        // would wrap the globe and clutter the map).
        if (Cesium.JulianDate.compare(t, window.start) >= 0 &&
            Cesium.JulianDate.compare(t, window.stop) <= 0) {
          const cg = propagateToCartographic(satrec, jsDate);
          if (cg) groundPositions.push(Cesium.Cartesian3.fromDegrees(cg.lon, cg.lat, 0));
        }
      }
      t = Cesium.JulianDate.addSeconds(t, step, new Cesium.JulianDate());
      guard++;
    }

    // Moving satellite marker
    scenarioEntities.entities.add({
      id: "sat-" + sat.id,
      name: sat.name || sat.id,
      position: posProp,
      point: {
        pixelSize: 11,
        color: color,
        outlineColor: Cesium.Color.WHITE,
        outlineWidth: 1.5
      },
      label: {
        text: sat.name || sat.id,
        font: "13px sans-serif",
        fillColor: color,
        outlineColor: Cesium.Color.BLACK,
        outlineWidth: 3,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        pixelOffset: new Cesium.Cartesian2(12, 0),
        verticalOrigin: Cesium.VerticalOrigin.CENTER
      },
      path: (settings && settings.showOrbitPaths === false) ? undefined : {
        material: new Cesium.PolylineGlowMaterialProperty({
          glowPower: 0.18, color: color
        }),
        width: 2,
        leadTime: periodSec / 2,   // half a period ahead + half behind = one full orbit
        trailTime: periodSec / 2,
        resolution: 30
      },
      description: satInfoHtml(sat)
    });

    // Ground track
    if (!settings || settings.showGroundTracks !== false) {
      if (groundPositions.length > 1) {
        const gt = scenarioEntities.entities.add({
          name: (sat.name || sat.id) + " ground track",
          polyline: {
            positions: groundPositions,
            width: 1.5,
            material: new Cesium.PolylineDashMaterialProperty({ color: color.withAlpha(0.7) }),
            clampToGround: true
          }
        });
        gt._isGroundTrack = true; // tagged so the "Ground tracks" toggle can find it
      }
    }

    return { satrec: satrec, posProp: posProp };
  }

  /* ---------- Pushbroom imaging footprint ---------- */
  function stripeMaterial(color, alpha) {
    return new Cesium.StripeMaterialProperty({
      evenColor: color.withAlpha(alpha),
      oddColor: color.withAlpha(Math.max(0.05, alpha * 0.35)),
      repeat: 24,
      orientation: Cesium.StripeOrientation.HORIZONTAL
    });
  }

  function buildImaging(sat, color, satState, settings, timeWindow) {
    (sat.imaging || []).forEach(function (im, idx) {
      if (!im.area || im.area.length < 3) return;

      // Order the corners around their centroid so the polygon is a proper,
      // non-self-intersecting ring regardless of the input order (fixes footprints
      // whose corners are listed in a bowtie order). The number labels below still
      // use the original input order, so you can see how the file listed them.
      const ring = orderRingByAngle(im.area);
      const degs = [];
      ring.forEach(function (c) { degs.push(c.lon, c.lat); });
      const hierarchy = Cesium.Cartesian3.fromDegreesArray(degs);

      // Remember corners so "fly to imaged areas" frames them regardless of time.
      im.area.forEach(function (c) {
        allFootprintPoints.push(Cesium.Cartesian3.fromDegrees(c.lon, c.lat));
      });

      const alpha = (settings && typeof settings.footprintAlpha === "number")
        ? settings.footprintAlpha : 0.35;
      const useStripes = !settings || settings.pushbroomStripes !== false;

      // The footprint appears when the imaging time arrives and stays visible
      // afterwards, so playing the timeline reveals areas as they are acquired.
      let footprintAvail, rayAvail;
      if (im.time) {
        const t0 = Cesium.JulianDate.fromIso8601(im.time);
        footprintAvail = new Cesium.TimeIntervalCollection([new Cesium.TimeInterval({
          start: t0, stop: timeWindow.stop.clone()
        })]);
        rayAvail = new Cesium.TimeIntervalCollection([new Cesium.TimeInterval({
          start: Cesium.JulianDate.addSeconds(t0, -4, new Cesium.JulianDate()),
          stop: Cesium.JulianDate.addSeconds(t0, 20, new Cesium.JulianDate())
        })]);
      }

      // Footprint polygon (the pushbroom image strip). No text drawn on it.
      scenarioEntities.entities.add({
        name: (sat.name || sat.id) + " image " + (idx + 1),
        availability: footprintAvail,
        polygon: {
          hierarchy: hierarchy,
          material: useStripes ? stripeMaterial(color, alpha) : color.withAlpha(alpha),
          outline: true,
          outlineColor: color,
          outlineWidth: 2,
          classificationType: Cesium.ClassificationType.TERRAIN,
          height: 0
        },
        description: imagingInfoHtml(sat, im)
      });

      // Corner-order labels: number each corner (1..N) in the order given in the
      // JSON, so the point ordering is visible. Toggle with the "Point order" button.
      im.area.forEach(function (c, ci) {
        const lbl = scenarioEntities.entities.add({
          availability: footprintAvail,
          position: Cesium.Cartesian3.fromDegrees(c.lon, c.lat, 0),
          label: {
            text: String(ci + 1),
            font: "bold 12px sans-serif",
            fillColor: Cesium.Color.WHITE,
            showBackground: true,
            backgroundColor: color.withAlpha(0.9),
            scale: 0.9,
            pixelOffset: new Cesium.Cartesian2(0, 0),
            disableDepthTestDistance: Number.POSITIVE_INFINITY
          }
        });
        lbl._isCornerLabel = true;
      });

      // Sensor ray: flashes from the satellite down to the footprint as it images.
      if ((!settings || settings.showSensorRays !== false) && im.time) {
        const jsDate = new Date(im.time);
        const satCart = propagateToCartesian(satState.satrec, jsDate);
        if (satCart) {
          const centroid = polygonCentroidDeg(im.area);
          const target = Cesium.Cartesian3.fromDegrees(centroid.lon, centroid.lat, 0);
          scenarioEntities.entities.add({
            availability: rayAvail,
            polyline: {
              positions: [satCart, target],
              width: 1.5,
              material: new Cesium.PolylineGlowMaterialProperty({
                glowPower: 0.25, color: color.withAlpha(0.9)
              })
            }
          });
        }
      }
    });
  }

  /* ---------- City layers ---------- */
  function buildCityLayers() {
    (window.CITY_DATA || []).forEach(function (c) {
      const ds = c.type === "capital" ? cityCapitalDS : cityMajorDS;
      const isCap = c.type === "capital";
      ds.entities.add({
        position: Cesium.Cartesian3.fromDegrees(c.lon, c.lat),
        point: {
          pixelSize: isCap ? 6 : 4,
          color: isCap ? Cesium.Color.GOLD : Cesium.Color.WHITE,
          outlineColor: Cesium.Color.BLACK,
          outlineWidth: 1,
          disableDepthTestDistance: Number.POSITIVE_INFINITY
        },
        label: {
          text: c.name,
          font: isCap ? "12px sans-serif" : "11px sans-serif",
          fillColor: isCap ? Cesium.Color.GOLD : Cesium.Color.WHITE,
          outlineColor: Cesium.Color.BLACK,
          outlineWidth: 2.5,
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          pixelOffset: new Cesium.Cartesian2(0, -10),
          scale: 0.9,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
          translucencyByDistance: new Cesium.NearFarScalar(2.0e6, 1.0, 2.5e7, 0.0)
        }
      });
    });
    cityCapitalDS.show = false; // all city labels off by default
    cityMajorDS.show = false;
  }

  /* ---------- Scenario normalization (tolerant) ----------
   * Cleans common real-world quirks IN PLACE so a scenario loads even if it is
   * not perfectly formatted, and returns non-fatal warnings. Only a truly
   * unusable file (no satellites array) is rejected outright, by loadScenario.
   */
  function toNum(v) {
    if (typeof v === "number") return v;
    if (typeof v === "string") { const n = parseFloat(v.trim()); return isNaN(n) ? undefined : n; }
    return undefined;
  }

  // Pull the two TLE lines out of whatever shape the user provided:
  // {line1,line2} | {tle1,tle2} | [name?,l1,l2] | "multi-line string" | top-level line1/line2.
  function normalizeTle(s) {
    let l1, l2;
    const t = s.tle;
    if (t && typeof t === "object" && !Array.isArray(t)) {
      l1 = t.line1 || t.l1 || t.tle1 || t["1"];
      l2 = t.line2 || t.l2 || t.tle2 || t["2"];
    } else if (Array.isArray(t)) {
      const lines = t.map(String);
      l1 = lines.find(function (x) { return x.trim().charAt(0) === "1"; });
      l2 = lines.find(function (x) { return x.trim().charAt(0) === "2"; });
    } else if (typeof t === "string") {
      const lines = t.split(/\r?\n/);
      l1 = lines.find(function (x) { return x.trim().charAt(0) === "1"; });
      l2 = lines.find(function (x) { return x.trim().charAt(0) === "2"; });
    }
    l1 = l1 || s.line1 || s.tle1;
    l2 = l2 || s.line2 || s.tle2;
    s.tle = { line1: l1 != null ? String(l1).trim() : l1,
              line2: l2 != null ? String(l2).trim() : l2 };
  }

  // Times without a timezone are treated as UTC by appending "Z", so the clock
  // matches the numbers in the file (instead of shifting by the local offset).
  function ensureUtc(s) {
    if (typeof s !== "string") return s;
    const t = s.trim();
    if (t === "") return s;
    if (/[zZ]$/.test(t)) return t;                       // already ...Z
    const timePart = t.indexOf("T") !== -1 ? t.split("T")[1] : "";
    if (/[+-]\d{2}:?\d{2}$/.test(timePart)) return t;    // already has ±hh:mm offset
    if (t.indexOf("T") === -1) return t;                 // date-only: leave as-is
    return t + "Z";
  }

  function normalizeScenario(data) {
    const warn = [];

    // Normalize animation/epoch times to UTC.
    if (data.settings) {
      if (data.settings.startTime) data.settings.startTime = ensureUtc(data.settings.startTime);
      if (data.settings.stopTime) data.settings.stopTime = ensureUtc(data.settings.stopTime);
    }
    if (data.scenario) {
      if (data.scenario.startTime) data.scenario.startTime = ensureUtc(data.scenario.startTime);
      if (data.scenario.stopTime) data.scenario.stopTime = ensureUtc(data.scenario.stopTime);
      if (data.scenario.epoch) data.scenario.epoch = ensureUtc(data.scenario.epoch);
    }

    data.satellites.forEach(function (s, i) {
      if (!s || typeof s !== "object") { warn.push("satellites[" + i + "] is not an object; skipped."); return; }
      if (s.id == null || s.id === "") s.id = "SAT-" + (i + 1);

      normalizeTle(s);
      if (!s.tle.line1 || !s.tle.line2 ||
          s.tle.line1.charAt(0) !== "1" || s.tle.line2.charAt(0) !== "2") {
        warn.push((s.id) + ": TLE lines look malformed (need a line starting with '1' and one with '2').");
      }

      // Accept imaging as an object or a single pass too.
      if (s.imaging && !Array.isArray(s.imaging)) s.imaging = [s.imaging];
      (s.imaging || []).forEach(function (im, j) {
        if (im.time) im.time = ensureUtc(im.time);
        // Corners may be [{lat,lon}] or [[lat,lon]] or [[lon,lat]] — assume {lat,lon}
        // or [lat,lon]; coerce strings to numbers.
        if (Array.isArray(im.area)) {
          im.area = im.area.map(function (c) {
            if (Array.isArray(c)) return { lat: toNum(c[0]), lon: toNum(c[1]) };
            return { lat: toNum(c.lat != null ? c.lat : c.latitude),
                     lon: toNum(c.lon != null ? c.lon : (c.lng != null ? c.lng : c.longitude)) };
          }).filter(function (c) { return c.lat != null && c.lon != null; });
        }
        if (!im.area || im.area.length < 3) {
          warn.push((s.id) + " imaging[" + j + "]: needs ≥3 numeric {lat,lon} corners; that pass won't draw.");
        }
        if (im.time && isNaN(new Date(im.time).getTime())) {
          warn.push((s.id) + " imaging[" + j + "]: time \"" + im.time + "\" is not valid ISO-8601.");
        }
      });
    });

    // Warn (don't block) on bad animation times.
    const st = data.settings || {}, sc = data.scenario || {};
    [["settings.startTime", st.startTime], ["settings.stopTime", st.stopTime],
     ["scenario.startTime", sc.startTime], ["scenario.stopTime", sc.stopTime]
    ].forEach(function (p) {
      if (p[1] && isNaN(new Date(p[1]).getTime())) warn.push(p[0] + " is not valid ISO-8601; ignored.");
    });
    return warn;
  }

  /* ---------- Scenario load ---------- */
  function loadScenario(data) {
    // Only reject a genuinely unusable file; everything else is normalized/loaded.
    if (!data || typeof data !== "object" || !Array.isArray(data.satellites) || data.satellites.length === 0) {
      showError('This file has no "satellites" array. Expected: { "satellites": [ { "id", "tle", "imaging" } ] }.');
      return;
    }
    const warnings = normalizeScenario(data);
    clearError();

    currentData = data;
    scenarioEntities.entities.removeAll();

    const settings = data.settings || {};
    let window;
    try {
      window = computeTimeWindow(data);
    } catch (e) {
      showError("Bad time value in the scenario: " + e.message);
      return;
    }

    // Clock setup
    viewer.clock.startTime = window.start.clone();
    viewer.clock.stopTime = window.stop.clone();
    viewer.clock.clockRange = Cesium.ClockRange.LOOP_STOP;
    viewer.clock.multiplier = 30;
    viewer.timeline.zoomTo(window.start, window.stop);

    // Imaged areas are time-gated (they appear at their imaging time). So on load,
    // park the playhead at the LAST imaging time — that way every imaged area is
    // visible immediately. Press play or ⏺ Record to replay them appearing in order.
    let latest = null;
    data.satellites.forEach(function (s) {
      (s.imaging || []).forEach(function (im) {
        if (im.time) {
          const t = Cesium.JulianDate.fromIso8601(im.time);
          if (!latest || Cesium.JulianDate.greaterThan(t, latest)) latest = t;
        }
      });
    });
    viewer.clock.currentTime = (latest || window.start).clone();
    viewer.clock.shouldAnimate = false;

    const failures = [];
    allFootprintPoints = [];

    data.satellites.forEach(function (sat, i) {
      const cssColor = sat.color || DEFAULT_PALETTE[i % DEFAULT_PALETTE.length];
      let color;
      try {
        color = Cesium.Color.fromCssColorString(cssColor);
        if (!color) throw new Error("unrecognized color");
      } catch (e) {
        color = Cesium.Color.fromCssColorString(DEFAULT_PALETTE[i % DEFAULT_PALETTE.length]);
      }
      let satState;
      try {
        satState = buildSatellite(sat, color, window, settings);
      } catch (e) {
        console.error("Failed to propagate " + sat.id, e);
        failures.push((sat.id || ("#" + i)) + ": TLE could not be propagated");
        return;
      }
      try {
        buildImaging(sat, color, satState, settings, window);
      } catch (e) {
        console.error("Failed to draw imaging for " + sat.id, e);
        failures.push((sat.id || ("#" + i)) + ": imaging area could not be drawn");
      }
    });

    const issues = warnings.concat(failures);
    const drawn = scenarioEntities.entities.values.length;
    if (drawn === 0) {
      showError("File loaded but nothing could be drawn:\n• " + issues.slice(0, 8).join("\n• "));
    } else if (issues.length) {
      showError("Loaded with some issues (rest is shown):\n• " + issues.slice(0, 8).join("\n• ") +
        (issues.length > 8 ? "\n• …and " + (issues.length - 8) + " more" : ""));
    } else {
      showInfo("✓ Loaded " + data.satellites.length + " satellite(s).", 3500);
    }

    applyLayerVisibility(); // honor the current Orbit / Ground-track toggles

    // Frame the imaged areas (works even though footprints are time-hidden).
    flyToImagedAreas(1.5);
  }

  // Jump the playhead to the JSON-defined start time and play, so imaging areas
  // appear on the globe as each imaging time is reached.
  function resetToStart() {
    if (!viewer) return;
    viewer.clock.clockRange = Cesium.ClockRange.LOOP_STOP;
    viewer.clock.currentTime = viewer.clock.startTime.clone();
    if (!viewer.clock.multiplier || viewer.clock.multiplier <= 0) viewer.clock.multiplier = 30;
    viewer.clock.shouldAnimate = true;
    showInfo("↺ Reset to start time — playing. Imaged areas will appear as their imaging time is reached.", 5000);
  }

  // Apply the current Orbit lines / Ground tracks toggle states to all entities.
  function applyLayerVisibility() {
    scenarioEntities.entities.values.forEach(function (e) {
      if (e.path) e.path.show = orbitsVisible;
      if (e._isGroundTrack) e.show = tracksVisible;
      if (e._isCornerLabel) e.show = cornerLabelsVisible;
    });
  }

  function flyToImagedAreas(duration) {
    if (!viewer) return;
    if (allFootprintPoints.length > 0) {
      const bs = Cesium.BoundingSphere.fromPoints(allFootprintPoints);
      viewer.camera.flyToBoundingSphere(bs, {
        duration: duration == null ? 1.5 : duration,
        offset: new Cesium.HeadingPitchRange(0, -Math.PI / 3, bs.radius * 3 + 800000)
      });
    } else if (scenarioEntities.entities.values.length > 0) {
      viewer.flyTo(scenarioEntities, { duration: duration == null ? 1.5 : duration }).catch(function () {});
    }
  }

  /* ---------- Geometry helpers ---------- */
  function polygonCentroidDeg(area) {
    let lat = 0, lon = 0;
    area.forEach(function (c) { lat += c.lat; lon += c.lon; });
    return { lat: lat / area.length, lon: lon / area.length };
  }

  // Sort corners counter-clockwise around their centroid so they form a proper,
  // non-self-intersecting ring (footprints are convex, so angular order == the
  // perimeter). Returns a new array; the input is not modified.
  function orderRingByAngle(area) {
    const c = polygonCentroidDeg(area);
    return area.slice().sort(function (a, b) {
      return Math.atan2(a.lat - c.lat, a.lon - c.lon) -
             Math.atan2(b.lat - c.lat, b.lon - c.lon);
    });
  }

  /* ---------- HTML / info ---------- */
  function satInfoHtml(sat) {
    return "<table class='cesium-infoBox-defaultTable'><tbody>" +
      "<tr><th>ID</th><td>" + esc(sat.id) + "</td></tr>" +
      "<tr><th>Name</th><td>" + esc(sat.name || "") + "</td></tr>" +
      "<tr><th>TLE 1</th><td><code>" + esc(sat.tle.line1) + "</code></td></tr>" +
      "<tr><th>TLE 2</th><td><code>" + esc(sat.tle.line2) + "</code></td></tr>" +
      "<tr><th>Imaging passes</th><td>" + ((sat.imaging || []).length) + "</td></tr>" +
      "</tbody></table>";
  }

  function imagingInfoHtml(sat, im) {
    const att = im.attitude
      ? ("roll " + fmt(im.attitude.roll) + "°, pitch " + fmt(im.attitude.pitch) + "°, yaw " + fmt(im.attitude.yaw) + "°")
      : "—";
    let corners = "";
    im.area.forEach(function (c, i) {
      corners += "<tr><th>C" + (i + 1) + "</th><td>" + fmt(c.lat) + ", " + fmt(c.lon) + "</td></tr>";
    });
    return "<table class='cesium-infoBox-defaultTable'><tbody>" +
      "<tr><th>Satellite</th><td>" + esc(sat.id) + "</td></tr>" +
      "<tr><th>Time (UTC)</th><td>" + esc(im.time || "—") + "</td></tr>" +
      "<tr><th>Attitude</th><td>" + att + "</td></tr>" +
      corners +
      "</tbody></table>";
  }

  function fmt(v) { return (typeof v === "number") ? v.toFixed(3) : "0"; }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>]/g, function (m) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[m]; }); }
  function shortTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    return d.toISOString().substr(11, 5) + "Z";
  }

  /* ---------- UI wiring ---------- */
  function wireControls() {
    document.getElementById("btnCapitals").addEventListener("click", function () {
      cityCapitalDS.show = !cityCapitalDS.show;
      this.classList.toggle("active", cityCapitalDS.show);
    });
    document.getElementById("btnMajor").addEventListener("click", function () {
      cityMajorDS.show = !cityMajorDS.show;
      this.classList.toggle("active", cityMajorDS.show);
    });
    document.getElementById("btnScenario").addEventListener("click", function () {
      if (currentData) flyToImagedAreas(1.2);
    });
    document.getElementById("btnReset").addEventListener("click", resetToStart);
    document.getElementById("btnOrbits").addEventListener("click", function () {
      orbitsVisible = !orbitsVisible;
      applyLayerVisibility();
      this.classList.toggle("active", orbitsVisible);
    });
    document.getElementById("btnTracks").addEventListener("click", function () {
      tracksVisible = !tracksVisible;
      applyLayerVisibility();
      this.classList.toggle("active", tracksVisible);
    });
    document.getElementById("btnPoints").addEventListener("click", function () {
      cornerLabelsVisible = !cornerLabelsVisible;
      applyLayerVisibility();
      this.classList.toggle("active", cornerLabelsVisible);
    });
    document.getElementById("btnRecord").addEventListener("click", function () {
      recording ? stopRecording() : startRecording();
    });

    // The "Load JSON" control is a <label for="fileInput">, so the browser opens
    // the file dialog natively (no JS .click(), which some browsers block). We only
    // need to react once a file is chosen.
    const fileInput = document.getElementById("fileInput");
    fileInput.addEventListener("change", function (ev) {
      const file = ev.target.files[0];
      fileInput.value = ""; // reset so selecting the SAME file again still fires
      if (file) readScenarioFile(file);
    });

    // Drag-and-drop a .json anywhere onto the page.
    window.addEventListener("dragover", function (e) { e.preventDefault(); });
    window.addEventListener("drop", function (e) {
      e.preventDefault();
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
        readScenarioFile(e.dataTransfer.files[0]);
      }
    });

    // Reflect default toggle states on the buttons.
    document.getElementById("btnOrbits").classList.toggle("active", orbitsVisible);
    document.getElementById("btnTracks").classList.toggle("active", tracksVisible);
    document.getElementById("btnPoints").classList.toggle("active", cornerLabelsVisible);
  }

  function readScenarioFile(file) {
    const reader = new FileReader();
    reader.onerror = function () { showError("Could not read the file: " + file.name); };
    reader.onload = function (e) {
      let data;
      try {
        data = JSON.parse(e.target.result);
      } catch (err) {
        showError('Invalid JSON in "' + file.name + '": ' + err.message);
        return;
      }
      loadScenario(data);
    };
    reader.readAsText(file);
  }

  /* ---------- On-screen error banner ---------- */
  function showError(msg) {
    let el = document.getElementById("errorBanner");
    if (!el) {
      el = document.createElement("div");
      el.id = "errorBanner";
      document.body.appendChild(el);
      el.addEventListener("click", clearError);
    }
    el.textContent = msg;
    el.style.display = "block";
    console.warn(msg);
  }
  function clearError() {
    const el = document.getElementById("errorBanner");
    if (el) el.style.display = "none";
  }
  // Neutral/success toast (auto-dismisses).
  function showInfo(msg, ms) {
    let el = document.getElementById("infoBanner");
    if (!el) {
      el = document.createElement("div");
      el.id = "infoBanner";
      document.body.appendChild(el);
      el.addEventListener("click", function () { el.style.display = "none"; });
    }
    el.textContent = msg;
    el.style.display = "block";
    clearTimeout(el._t);
    el._t = setTimeout(function () { el.style.display = "none"; }, ms || 6000);
  }

  /* ---------- Screen recording (canvas capture -> project folder) ---------- */
  let mediaRecorder = null, recordedChunks = [], recording = false, prevClockRange = null;
  let recordMime = "video/webm", recordExt = "webm";

  // Prefer MP4 (H.264) so the output is an .mp4; fall back to WebM if the browser
  // (e.g. Firefox) can't record MP4 via MediaRecorder.
  function pickRecordingMime() {
    const candidates = [
      "video/mp4;codecs=avc1.640028",
      "video/mp4;codecs=avc1.42E01E",
      "video/mp4;codecs=h264",
      "video/mp4",
      "video/webm;codecs=vp9",
      "video/webm;codecs=vp8",
      "video/webm"
    ];
    for (let i = 0; i < candidates.length; i++) {
      if (window.MediaRecorder && MediaRecorder.isTypeSupported(candidates[i])) return candidates[i];
    }
    return "video/webm";
  }

  function startRecording() {
    if (!viewer) return;
    const canvas = viewer.canvas;
    if (!canvas.captureStream) { showError("This browser doesn't support canvas recording."); return; }

    recordMime = pickRecordingMime();
    recordExt = recordMime.indexOf("mp4") !== -1 ? "mp4" : "webm";

    const stream = canvas.captureStream(30);
    recordedChunks = [];
    try {
      mediaRecorder = new MediaRecorder(stream, { mimeType: recordMime, videoBitsPerSecond: 12000000 });
    } catch (e) { showError("Could not start recorder: " + e.message); return; }

    mediaRecorder.ondataavailable = function (e) { if (e.data && e.data.size) recordedChunks.push(e.data); };
    mediaRecorder.onstop = saveRecording;
    mediaRecorder.start();
    recording = true;

    // Play the animation from the start so the whole pass is captured, once.
    prevClockRange = viewer.clock.clockRange;
    viewer.clock.clockRange = Cesium.ClockRange.CLAMPED;
    viewer.clock.currentTime = viewer.clock.startTime.clone();
    const totalSim = Cesium.JulianDate.secondsDifference(viewer.clock.stopTime, viewer.clock.startTime);
    viewer.clock.multiplier = Math.max(30, totalSim / 40); // ~40 s recording
    viewer.clock.shouldAnimate = true;

    updateRecordUI();
    const fmtNote = recordExt === "mp4"
      ? "Recording MP4…"
      : "Recording (this browser can't do MP4 — saving WebM)…";
    showInfo("● " + fmtNote + " animation is playing from the start. It stops automatically at the end (or click Stop).", 5000);
  }

  function stopRecording() {
    if (mediaRecorder && recording) {
      recording = false;
      try { mediaRecorder.stop(); } catch (e) { /* ignore */ }
      if (prevClockRange !== null) viewer.clock.clockRange = prevClockRange;
      updateRecordUI();
    }
  }

  function saveRecording() {
    const container = recordExt === "mp4" ? "video/mp4" : "video/webm";
    const blob = new Blob(recordedChunks, { type: container });
    const name = "eo-recording-" + new Date().toISOString().replace(/[:.]/g, "-") + "." + recordExt;
    // Prefer saving into the project via the serve.py /save endpoint; else download.
    fetch("/save?name=" + encodeURIComponent(name), { method: "POST", body: blob })
      .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
      .then(function (res) {
        showInfo("✔ Saved recording to project folder: " + (res.path || ("recordings/" + name)), 9000);
      })
      .catch(function () {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        showInfo("Recording downloaded as " + name + ". (Run the project with serve.py to save straight into the recordings/ folder.)", 11000);
      });
  }

  function updateRecordUI() {
    const btn = document.getElementById("btnRecord");
    if (!btn) return;
    btn.textContent = recording ? "⏹ Stop recording" : "⏺ Record animation";
    btn.classList.toggle("recording", recording);
  }

  // Auto-stop recording when the clamped clock reaches the end of the window.
  function watchRecordingEnd() {
    viewer.clock.onTick.addEventListener(function (clock) {
      if (recording && Cesium.JulianDate.greaterThanOrEquals(clock.currentTime, clock.stopTime)) {
        showInfo("Reached end of animation — finishing recording…", 4000);
        stopRecording();
      }
    });
  }

  /* ---------- Startup ---------- */
  // Default input files, tried in order. test.json (the working input) wins if
  // present; sample_data.json is the fallback demo.
  const DEFAULT_INPUTS = ["test.json", "sample_data.json"];

  function fetchFirstAvailable(names, i) {
    i = i || 0;
    if (i >= names.length) return Promise.reject(new Error("no default input found"));
    return fetch(names[i], { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json().then(function (d) { return { data: d, name: names[i] }; }); })
      .catch(function () { return fetchFirstAvailable(names, i + 1); });
  }

  function boot() {
    wireControls();
    fetchFirstAvailable(DEFAULT_INPUTS)
      .then(function (res) {
        initViewer((res.data.settings && res.data.settings.ionAccessToken) || "");
        loadScenario(res.data);
        if (res.name !== DEFAULT_INPUTS[0]) return; // quiet unless it's the primary input
        showInfo("Loaded " + res.name, 2500);
      })
      .catch(function () {
        initViewer("");
        showError(
          "Couldn't auto-load test.json or sample_data.json.\n" +
          "This usually means the page was opened as a file:// URL (double-clicked).\n" +
          "Run EO_Visualizer.exe, or serve the folder over HTTP (python serve.py),\n" +
          "…or just click “📂 Load JSON…” / drag a .json onto the page."
        );
      });
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
