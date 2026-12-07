    (function () {
      "use strict";

      const sampleCountInput = document.getElementById("sampleCount");
      const sampleDesignSelect = document.getElementById("sampleDesign");
      const hilbertCoordinateControl = document.getElementById("hilbertCoordinateControl");
      const hilbertIncludeCoordinates = document.getElementById("hilbertIncludeCoordinates");
      let hilbertCoordinatePreference = hilbertIncludeCoordinates.checked;
      const sampleCountLabel = document.getElementById("sampleCountLabel");
      const designDescription = document.getElementById("designDescription");
      const sampleSizeHelp = document.getElementById("sampleSizeHelp");
      const generateButtonLabel = document.getElementById("generateButtonLabel");
      const generateButton = document.getElementById("generateButton");
      const areaState = document.getElementById("areaState");
      const status = document.getElementById("status");
      const sampleProgressContainer = document.getElementById("sampleProgressContainer");
      const sampleProgress = document.getElementById("sampleProgress");
      const sampleProgressLabel = document.getElementById("sampleProgressLabel");
      const sampleSummary = document.getElementById("sampleSummary");
      const sampleTotal = document.getElementById("sampleTotal");
      const mapCardTitle = document.querySelector(".map-card-title");
      const mapCardCopy = document.querySelector(".map-card-copy");
      const polygonUpload = document.getElementById("polygonUpload");
      const datasetUpload = document.getElementById("datasetUpload");
      const loadDatasetButton = document.getElementById("loadDatasetButton");
      const datasetState = document.getElementById("datasetState");
      const geoPackageLayerDialog = document.getElementById("geoPackageLayerDialog");
      const geoPackageLayerDescription = document.getElementById("geoPackageLayerDescription");
      const geoPackageLayerOptions = document.getElementById("geoPackageLayerOptions");
      const geoPackageLayerError = document.getElementById("geoPackageLayerError");
      const confirmGeoPackageLayers = document.getElementById("confirmGeoPackageLayers");
      const cancelGeoPackageLayers = document.getElementById("cancelGeoPackageLayers");
      const exportButtons = [
        document.getElementById("geojsonButton"),
        document.getElementById("shapefileButton"),
        document.getElementById("geopackageButton")
      ];

      const map = L.map("map", { zoomControl: false }).setView([39.5, -98.35], 4);
      L.control.zoom({ position: "bottomright" }).addTo(map);
      const esriAttribution = "Tiles &copy; Esri &mdash; Source: Esri, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community";
      const satelliteTiles = L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        { attribution: esriAttribution, maxZoom: 18 }
      );
      const streetTiles = L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
        { attribution: esriAttribution, maxZoom: 18 }
      );
      const baseLayers = {
        "Satellite imagery": satelliteTiles,
        "Street map": streetTiles,
        "No basemap": L.layerGroup()
      };
      satelliteTiles.addTo(map);
      const layerControl = L.control.layers(baseLayers, null, { position: "topright" }).addTo(map);
      const localDatasets = [];
      let localDatasetCounter = 0;
      const maxRasterPreviewDimension = 1024;
      const maxRasterReadPixels = 4000000;
      const maxLargeRasterPreviewPixels = 4096;
      const maxLargeRasterPreviewTiles = 256;
      const rasterColorRamps = [
        { name: "Grayscale", colors: [[0, 0, 0], [255, 255, 255]] },
        { name: "Viridis", colors: [[68, 1, 84], [59, 82, 139], [33, 145, 140], [94, 201, 98], [253, 231, 37]] },
        { name: "Plasma", colors: [[13, 8, 135], [126, 3, 168], [204, 71, 120], [248, 149, 64], [240, 249, 33]] },
        { name: "Inferno", colors: [[0, 0, 4], [87, 15, 109], [187, 55, 84], [249, 142, 8], [252, 255, 164]] },
        { name: "Magma", colors: [[0, 0, 4], [81, 18, 124], [183, 55, 121], [252, 137, 97], [252, 253, 191]] },
        { name: "Cividis", colors: [[0, 32, 76], [65, 77, 107], [124, 123, 120], [188, 174, 108], [254, 232, 56]] },
        { name: "Turbo", colors: [[48, 18, 59], [70, 107, 227], [40, 187, 236], [50, 242, 152], [164, 252, 60], [249, 186, 56], [232, 90, 23], [122, 4, 3]] },
        { name: "Terrain", colors: [[45, 99, 55], [156, 166, 84], [210, 190, 132], [151, 190, 205], [245, 248, 250]] },
        { name: "Blue-Red", colors: [[33, 102, 172], [103, 169, 207], [209, 229, 240], [247, 247, 247], [253, 219, 199], [239, 138, 98], [178, 24, 43]] }
      ];

      let mapLegendPanel;
      let mapLegendToggle;

      function updateMapLegend() {
        if (!mapLegendPanel) return;
        while (mapLegendPanel.firstChild) mapLegendPanel.removeChild(mapLegendPanel.firstChild);
        const visibleDatasets = localDatasets.filter(function (dataset) {
          return map.hasLayer(dataset.layer);
        });
        if (!visibleDatasets.length) {
          const emptyMessage = document.createElement("p");
          emptyMessage.className = "map-legend-empty";
          emptyMessage.textContent = "No visible added layers.";
          mapLegendPanel.appendChild(emptyMessage);
          return;
        }

        visibleDatasets.forEach(function (dataset) {
          const section = document.createElement("section");
          section.className = "map-legend-entry";
          const title = document.createElement("h3");
          title.className = "map-legend-title";
          title.textContent = dataset.prefix + ": " + dataset.name;
          section.appendChild(title);

          if (dataset.kind === "raster") {
            if (!dataset.previewData) {
              const message = document.createElement("p");
              message.className = "map-legend-empty";
              message.textContent = "Raster preview is not available in this map view.";
              section.appendChild(message);
            } else {
              const ramp = rasterColorRamps[dataset.rampIndex];
              const gradient = document.createElement("div");
              gradient.className = "map-legend-gradient";
              gradient.style.backgroundImage = "linear-gradient(to right, " +
                ramp.colors.map(function (color, index) {
                  return "rgb(" + color.join(",") + ") " +
                    Math.round(index * 100 / (ramp.colors.length - 1)) + "%";
                }).join(", ") + ")";
              gradient.style.opacity = String(1 - dataset.transparency / 100);
              section.appendChild(gradient);

              const range = document.createElement("div");
              range.className = "map-legend-range";
              const minimum = document.createElement("span");
              minimum.textContent = Number(dataset.previewData.min).toLocaleString(undefined, {
                maximumSignificantDigits: 5
              });
              const maximum = document.createElement("span");
              maximum.textContent = Number(dataset.previewData.max).toLocaleString(undefined, {
                maximumSignificantDigits: 5
              });
              range.appendChild(minimum);
              range.appendChild(maximum);
              section.appendChild(range);
            }
          } else {
            const vectorLegend = document.createElement("div");
            vectorLegend.className = "map-legend-vector";
            const swatch = document.createElement("span");
            swatch.className = "map-legend-vector-swatch";
            vectorLegend.appendChild(swatch);
            const description = document.createElement("span");
            description.textContent = "Polygon features";
            vectorLegend.appendChild(description);
            section.appendChild(vectorLegend);
          }
          mapLegendPanel.appendChild(section);
        });
      }

      const mapLegendControl = L.control({ position: "bottomright" });
      mapLegendControl.onAdd = function () {
        const container = L.DomUtil.create("div", "leaflet-control map-legend");
        L.DomEvent.disableClickPropagation(container);
        L.DomEvent.disableScrollPropagation(container);
        mapLegendToggle = document.createElement("button");
        mapLegendToggle.type = "button";
        mapLegendToggle.className = "map-legend-toggle";
        mapLegendToggle.textContent = "Show legends";
        mapLegendToggle.setAttribute("aria-expanded", "false");
        mapLegendToggle.setAttribute("aria-controls", "map-legend-panel");
        mapLegendPanel = document.createElement("div");
        mapLegendPanel.className = "map-legend-panel";
        mapLegendPanel.id = "map-legend-panel";
        mapLegendPanel.hidden = true;
        mapLegendToggle.addEventListener("click", function () {
          const showPanel = mapLegendPanel.hidden;
          mapLegendPanel.hidden = !showPanel;
          mapLegendToggle.textContent = showPanel ? "Hide legends" : "Show legends";
          mapLegendToggle.setAttribute("aria-expanded", String(showPanel));
        });
        container.appendChild(mapLegendToggle);
        container.appendChild(mapLegendPanel);
        updateMapLegend();
        return container;
      };
      mapLegendControl.addTo(map);

      const drawnItems = new L.FeatureGroup().addTo(map);
      const sampleCanvas = L.canvas({ padding: 0.5 });
      const sampleLayer = L.geoJSON(null, {
        pointToLayer: function (_feature, latlng) {
          return L.circleMarker(latlng, {
            radius: 4,
            color: "#fff",
            weight: 1.5,
            fillColor: "#e56d3d",
            fillOpacity: 0.9,
            renderer: sampleCanvas
          });
        }
      }).addTo(map);

      map.addControl(new L.Control.Draw({
        position: "bottomleft",
        draw: {
          polygon: {
            allowIntersection: false,
            showArea: true,
            shapeOptions: { color: "#23755b", weight: 2, fillColor: "#48a77c", fillOpacity: 0.16 }
          },
          polyline: false,
          rectangle: false,
          circle: false,
          circlemarker: false,
          marker: false
        },
        edit: { featureGroup: drawnItems, remove: true }
      }));

      let samplingPolygon = null;
      let sampleFeatures = [];

      function setStatus(message, kind) {
        status.textContent = message;
        status.className = "status" + (kind ? " " + kind : "");
      }

      function updateSampleProgress(progress, message) {
        sampleProgressContainer.hidden = false;
        sampleProgress.value = Math.max(0, Math.min(100, progress));
        sampleProgressLabel.textContent = message;
      }

      function hideSampleProgress() {
        sampleProgressContainer.hidden = true;
        sampleProgress.value = 0;
        sampleProgressLabel.textContent = "";
      }

      function yieldToBrowser() {
        return new Promise(function (resolve) {
          window.requestAnimationFrame(resolve);
        });
      }

      function hasHilbertAttributes() {
        return selectedHilbertDatasets().length > 0;
      }

      function selectedHilbertDatasets() {
        return localDatasets.filter(function (dataset) {
          return map.hasLayer(dataset.layer) &&
            dataset.attributeNames && dataset.attributeNames.length > 0;
        });
      }

      function updateHilbertCoordinateAvailability() {
        const hasAttributes = hasHilbertAttributes();
        hilbertIncludeCoordinates.checked = hasAttributes ? hilbertCoordinatePreference : true;
        hilbertIncludeCoordinates.disabled = !hasAttributes;
        if (sampleDesignSelect.value === "hilbert") {
          designDescription.textContent = hasAttributes
            ? "Systematically generate candidate locations inside your polygon, rank them by selected layer attributes (optionally including x/y coordinates) along a Hilbert curve, then select a randomized systematic sample."
            : "No raster or vector layers are selected in the map, so x/y coordinates are used automatically to calculate Hilbert distances.";
          sampleSizeHelp.textContent = hasAttributes
            ? "Choose a target from 1 to 10,000. Hilbert sampling uses selected layer attributes and can optionally include x/y coordinates."
            : "Choose a target from 1 to 10,000. With no raster or vector layers selected, Hilbert sampling uses x/y coordinates automatically.";
        }
        updateGenerateButtonState();
      }

      function updateDesignControls() {
        const systematic = sampleDesignSelect.value === "systematic";
        const hilbert = sampleDesignSelect.value === "hilbert";
        hilbertCoordinateControl.hidden = !hilbert;
        sampleCountLabel.textContent = systematic || hilbert ? "TARGET NUMBER OF POINTS" : "NUMBER OF POINTS";
        if (!hilbert) {
          designDescription.textContent = systematic
            ? "A randomly positioned and rotated grid places points across your polygon."
            : "Each point is independently placed at random within your polygon.";
          sampleSizeHelp.textContent = systematic
            ? "Choose a target from 1 to 10,000. Grid clipping means the actual point count can vary."
            : "Choose a value from 1 to 10,000. Generating a new sample replaces the current points.";
        }
        generateButtonLabel.textContent = hilbert
          ? "Generate Hilbert sample"
          : systematic ? "Generate systematic sample" : "Generate random sample";
        updateHilbertCoordinateAvailability();
      }

      function updateGenerateButtonState() {
        generateButton.disabled = !samplingPolygon ||
          (sampleDesignSelect.value === "hilbert" &&
            !hasHilbertAttributes() && !hilbertIncludeCoordinates.checked);
      }

      function clearSamples() {
        sampleFeatures = [];
        sampleLayer.clearLayers();
        sampleSummary.classList.remove("visible");
        exportButtons.forEach(function (button) { button.disabled = true; });
      }

      function invalidateSamples(message) {
        clearSamples();
        if (message) setStatus(message);
      }

      function polygonLayer() {
        let result = null;
        drawnItems.eachLayer(function (layer) { result = layer; });
        return result;
      }

      function updateAreaState() {
        samplingPolygon = polygonLayer();
        const hasPolygon = Boolean(samplingPolygon);
        updateGenerateButtonState();
        areaState.textContent = hasPolygon ? "Sampling area is ready. Draw again to replace it." : "No area drawn yet.";
        mapCardTitle.textContent = hasPolygon ? "Sampling area is ready" : "Draw a polygon to get started";
        mapCardCopy.textContent = hasPolygon
          ? "Edit the outline with the pencil tool, or adjust the point count and generate a sample."
          : "Select the polygon icon in the map toolbar, then click to add corners and double-click to finish.";
      }

      function polygonRingArea(ring) {
        let area = 0;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
          area += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
        }
        return Math.abs(area / 2);
      }

      function largestPolygon(polygons) {
        let largest = null;
        let largestArea = -1;
        polygons.forEach(function (polygon) {
          if (!polygon || !polygon.length) return;
          const area = polygon[0] ? polygonRingArea(polygon[0]) : 0;
          if (area > largestArea) {
            largest = polygon;
            largestArea = area;
          }
        });
        return largest;
      }

      function polygonGeometryToLeaflet(coordinates) {
        if (!coordinates || !coordinates.length) {
          throw new Error("The uploaded file contains no polygon geometry.");
        }
        const outerRing = coordinates[0];
        const latLngs = outerRing.map(function (coordinate) {
          return [coordinate[1], coordinate[0]];
        });
        if (latLngs.length < 3) {
          throw new Error("The uploaded polygon does not contain enough coordinates.");
        }
        const holes = coordinates.slice(1).filter(function (ring) {
          return ring.length >= 3;
        }).map(function (ring) {
          return ring.map(function (coordinate) { return [coordinate[1], coordinate[0]]; });
        });
        return L.polygon([latLngs].concat(holes), {
          color: "#23755b",
          weight: 2,
          fillColor: "#48a77c",
          fillOpacity: 0.16
        });
      }

      function installImportedPolygon(coordinates, sourceName) {
        const layer = polygonGeometryToLeaflet(coordinates);
        drawnItems.clearLayers();
        clearSamples();
        drawnItems.addLayer(layer);
        updateAreaState();
        map.fitBounds(layer.getBounds(), { padding: [35, 35], maxZoom: 14 });
        polygonUpload.value = "";
        setStatus("Loaded polygon from " + sourceName + ". Choose a sample size and generate points.", "success");
      }

      function parseShapefilePolygon(arrayBuffer, sourceName) {
        const view = new DataView(arrayBuffer);
        if (arrayBuffer.byteLength < 100 || view.getInt32(0) !== 9994) {
          throw new Error(sourceName + " is not a valid ESRI Shapefile.");
        }
        const shapeType = view.getInt32(32, true);
        if (![5, 15, 25].includes(shapeType)) {
          throw new Error(sourceName + " is not a polygon Shapefile.");
        }

        const polygons = [];
        let offset = 100;
        while (offset + 8 <= arrayBuffer.byteLength) {
          const contentLength = view.getInt32(offset + 4, false) * 2;
          const contentStart = offset + 8;
          const contentEnd = contentStart + contentLength;
          if (contentEnd > arrayBuffer.byteLength) break;
          const recordShapeType = view.getInt32(contentStart, true);
          if ([5, 15, 25].includes(recordShapeType)) {
            const numParts = view.getInt32(contentStart + 36, true);
            const numPoints = view.getInt32(contentStart + 40, true);
            if (numParts < 1 || numPoints < 3) {
              offset = contentEnd;
              continue;
            }
            const partsOffset = contentStart + 44;
            const pointsOffset = partsOffset + numParts * 4;
            const parts = [];
            for (let i = 0; i < numParts; i += 1) {
              parts.push(view.getInt32(partsOffset + i * 4, true));
            }
            const recordPolygon = [];
            for (let i = 0; i < parts.length; i += 1) {
              const ringStart = parts[i];
              const ringEnd = i + 1 < parts.length ? parts[i + 1] : numPoints;
              const ring = [];
              for (let pointIndex = ringStart; pointIndex < ringEnd; pointIndex += 1) {
                const pointOffset = pointsOffset + pointIndex * 16;
                ring.push([
                  view.getFloat64(pointOffset, true),
                  view.getFloat64(pointOffset + 8, true)
                ]);
              }
              if (ring.length >= 3) recordPolygon.push(ring);
            }
            if (recordPolygon.length) polygons.push(recordPolygon);
          }
          offset = contentEnd;
        }
        if (!polygons.length) {
          throw new Error(sourceName + " contains no usable polygon rings.");
        }
        return largestPolygon(polygons);
      }

      async function loadShapefile(files) {
        const zipFile = Array.from(files).find(function (file) {
          return /\.zip$/i.test(file.name);
        });
        if (zipFile) {
          if (!window.JSZip) throw new Error("Shapefile ZIP support could not load.");
          const zip = await JSZip.loadAsync(await zipFile.arrayBuffer());
          const shpPaths = Object.keys(zip.files).filter(function (path) {
            return /\.shp$/i.test(path) && !zip.files[path].dir;
          });
          if (!shpPaths.length) throw new Error("The ZIP does not contain a .shp file.");
          const shpBuffer = await zip.files[shpPaths[0]].async("arraybuffer");
          return parseShapefilePolygon(shpBuffer, zipFile.name);
        }

        const shpFile = Array.from(files).find(function (file) {
          return /\.shp$/i.test(file.name);
        });
        if (!shpFile) throw new Error("Choose a .shp file, a zipped Shapefile, or a .gpkg file.");
        return parseShapefilePolygon(await shpFile.arrayBuffer(), shpFile.name);
      }

      function readUint32(view, offset, littleEndian) {
        return view.getUint32(offset, littleEndian);
      }

      function readFloat64(view, offset, littleEndian) {
        return view.getFloat64(offset, littleEndian);
      }

      function wkbPolygon(view, offset) {
        const littleEndian = view.getUint8(offset) === 1;
        const type = readUint32(view, offset + 1, littleEndian) & 0x1fffffff;
        if (type !== 3) throw new Error("The GeoPackage contains unsupported geometry.");
        let cursor = offset + 5;
        const ringCount = readUint32(view, cursor, littleEndian);
        cursor += 4;
        const rings = [];
        for (let ringIndex = 0; ringIndex < ringCount; ringIndex += 1) {
          const pointCount = readUint32(view, cursor, littleEndian);
          cursor += 4;
          const ring = [];
          for (let pointIndex = 0; pointIndex < pointCount; pointIndex += 1) {
            ring.push([
              readFloat64(view, cursor, littleEndian),
              readFloat64(view, cursor + 8, littleEndian)
            ]);
            cursor += 16;
          }
          rings.push(ring);
        }
        return { type: "Polygon", coordinates: rings, polygons: [rings], next: cursor };
      }

      function wkbGeometry(view, offset) {
        const littleEndian = view.getUint8(offset) === 1;
        const type = readUint32(view, offset + 1, littleEndian) & 0x1fffffff;
        if (type === 3) return wkbPolygon(view, offset);
        if (type === 6) {
          let cursor = offset + 5;
          const polygonCount = readUint32(view, cursor, littleEndian);
          cursor += 4;
          const polygons = [];
          for (let i = 0; i < polygonCount; i += 1) {
            const polygon = wkbPolygon(view, cursor);
            polygons.push(polygon.coordinates);
            cursor = polygon.next;
          }
          return {
            type: "MultiPolygon",
            coordinates: polygons,
            polygons: polygons,
            next: cursor
          };
        }
        throw new Error("The GeoPackage table must contain Polygon or MultiPolygon features.");
      }

      function quoteSqlIdentifier(identifier) {
        return '"' + String(identifier).replace(/"/g, '""') + '"';
      }

      async function loadGeoPackage(file) {
        if (!window.initSqlJs) throw new Error("GeoPackage support could not load.");
        const SQL = await window.initSqlJs({
          locateFile: function (filename) {
            return "https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.10.3/" + filename;
          }
        });
        const bytes = new Uint8Array(await file.arrayBuffer());
        const database = new SQL.Database(bytes);
        try {
          const result = database.exec(
            "SELECT table_name, column_name, srs_id FROM gpkg_geometry_columns " +
            "WHERE lower(geometry_type_name) LIKE '%polygon%'"
          );
          if (!result.length || !result[0].values.length) {
            throw new Error("The GeoPackage does not contain a polygon table.");
          }
          let selected = null;
          for (const row of result[0].values) {
            if (row[2] === 4326 || row[2] === 0) {
              selected = row;
              break;
            }
          }
          if (!selected) {
            throw new Error("Only WGS 84 (EPSG:4326) GeoPackage polygons are supported.");
          }
          const tableName = selected[0];
          const geometryColumn = selected[1];
          const rows = database.exec(
            "SELECT " + quoteSqlIdentifier(geometryColumn) + " FROM " + quoteSqlIdentifier(tableName) + " LIMIT 100"
          );
          if (!rows.length) throw new Error("The polygon table is empty.");

          const polygons = [];
          rows[0].values.forEach(function (row) {
            if (!row[0]) return;
            const data = row[0] instanceof Uint8Array ? row[0] : new Uint8Array(row[0]);
            if (data.length < 12) return;
            const envelopeType = (data[3] >> 1) & 0x07;
            const envelopeLengths = [0, 32, 48, 48, 64];
            const wkbOffset = 8 + (envelopeLengths[envelopeType] || 0);
            if (wkbOffset >= data.length) return;
            try {
              const geometry = wkbGeometry(new DataView(data.buffer, data.byteOffset, data.byteLength), wkbOffset);
              if (geometry.polygons && geometry.polygons.length) {
                geometry.polygons.forEach(function (polygon) { polygons.push(polygon); });
              }
            } catch (_error) {
              // Skip unsupported or malformed features and try the remaining rows.
            }
          });
          if (!polygons.length) throw new Error("No usable Polygon or MultiPolygon features were found.");
          return largestPolygon(polygons);
        } finally {
          database.close();
        }
      }

      function vectorFeatureBounds(feature) {
        const bounds = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity };
        let foundCoordinate = false;
        function collect(value) {
          if (!Array.isArray(value)) return;
          if (value.length >= 2 && Number.isFinite(Number(value[0])) && Number.isFinite(Number(value[1]))) {
            const longitude = Number(value[0]);
            const latitude = Number(value[1]);
            bounds.west = Math.min(bounds.west, longitude);
            bounds.south = Math.min(bounds.south, latitude);
            bounds.east = Math.max(bounds.east, longitude);
            bounds.north = Math.max(bounds.north, latitude);
            foundCoordinate = true;
            return;
          }
          value.forEach(collect);
        }
        collect(feature.geometry.coordinates);
        return foundCoordinate ? bounds : null;
      }

      function polygonalVectorFeatures(collection) {
        const features = collection.type === "FeatureCollection"
          ? collection.features
          : collection.type === "Feature"
            ? [collection]
            : [{ type: "Feature", properties: {}, geometry: collection }];
        return features.filter(function (feature) {
          return feature && feature.geometry &&
            (feature.geometry.type === "Polygon" || feature.geometry.type === "MultiPolygon");
        }).map(function (feature) {
          return {
            type: "Feature",
            properties: feature.properties && typeof feature.properties === "object" && !Array.isArray(feature.properties)
              ? feature.properties
              : {},
            geometry: feature.geometry,
            bounds: vectorFeatureBounds(feature)
          };
        }).filter(function (feature) { return Boolean(feature.bounds); });
      }

      function createVectorDataset(collection, fileName) {
        const features = polygonalVectorFeatures(collection);
        if (!features.length) {
          throw new Error(fileName + " contains no Polygon or MultiPolygon features.");
        }
        return {
          kind: "vector",
          name: fileName,
          features: features
        };
      }

      async function loadGeoJSONDataset(file) {
        let parsed;
        try {
          parsed = JSON.parse(await file.text());
        } catch (_error) {
          throw new Error(file.name + " is not valid GeoJSON.");
        }
        if (!parsed || typeof parsed !== "object") {
          throw new Error(file.name + " does not contain valid GeoJSON.");
        }
        return createVectorDataset(parsed, file.name);
      }

      async function loadShapefileDataset(file) {
        if (typeof window.shp !== "function") {
          throw new Error("Shapefile support could not load.");
        }
        const parsed = await window.shp(await file.arrayBuffer());
        const collections = Array.isArray(parsed) ? parsed : [parsed];
        const features = [];
        collections.forEach(function (collection) {
          if (collection && Array.isArray(collection.features)) {
            features.push.apply(features, collection.features);
          }
        });
        return createVectorDataset({ type: "FeatureCollection", features: features }, file.name);
      }

      function chooseGeoPackageLayers(fileName, layers) {
        while (geoPackageLayerOptions.lastChild &&
            geoPackageLayerOptions.lastChild.tagName !== "LEGEND") {
          geoPackageLayerOptions.removeChild(geoPackageLayerOptions.lastChild);
        }
        geoPackageLayerDescription.textContent =
          "Select one or more polygon tables from " + fileName + ". Only WGS 84 (EPSG:4326) layers are supported.";
        geoPackageLayerError.hidden = true;

        layers.forEach(function (layer) {
          const label = document.createElement("label");
          const checkbox = document.createElement("input");
          checkbox.type = "checkbox";
          checkbox.value = layer.tableName;
          const name = document.createElement("span");
          name.textContent = layer.tableName;
          label.appendChild(checkbox);
          label.appendChild(name);
          geoPackageLayerOptions.appendChild(label);
        });

        return new Promise(function (resolve) {
          function finishSelection() {
            const selectedNames = new Set(
              Array.from(geoPackageLayerOptions.querySelectorAll("input:checked")).map(function (input) {
                return input.value;
              })
            );
            const selectedLayers = layers.filter(function (layer) {
              return selectedNames.has(layer.tableName);
            });
            const selection = geoPackageLayerDialog.returnValue === "load" ? selectedLayers : null;
            geoPackageLayerDialog.removeEventListener("close", finishSelection);
            confirmGeoPackageLayers.removeEventListener("click", confirmSelection);
            cancelGeoPackageLayers.removeEventListener("click", cancelSelection);
            resolve(selection);
          }

          function confirmSelection() {
            if (!geoPackageLayerOptions.querySelector("input:checked")) {
              geoPackageLayerError.hidden = false;
              return;
            }
            geoPackageLayerDialog.close("load");
          }

          function cancelSelection() {
            geoPackageLayerDialog.close("cancel");
          }

          geoPackageLayerDialog.addEventListener("close", finishSelection);
          confirmGeoPackageLayers.addEventListener("click", confirmSelection);
          cancelGeoPackageLayers.addEventListener("click", cancelSelection);
          geoPackageLayerDialog.showModal();
        });
      }

      async function loadGeoPackageDataset(file) {
        if (!window.initSqlJs) throw new Error("GeoPackage support could not load.");
        const SQL = await window.initSqlJs({
          locateFile: function (filename) {
            return "https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.10.3/" + filename;
          }
        });
        const database = new SQL.Database(new Uint8Array(await file.arrayBuffer()));
        try {
          const tables = database.exec(
            "SELECT table_name, column_name, srs_id FROM gpkg_geometry_columns " +
            "WHERE lower(geometry_type_name) IN ('polygon','multipolygon')"
          );
          if (!tables.length || !tables[0].values.length) {
            throw new Error(file.name + " contains no polygon geometry table.");
          }
          const polygonLayers = tables[0].values.map(function (row) {
            return {
              tableName: row[0],
              geometryColumn: row[1],
              srsId: Number(row[2])
            };
          }).filter(function (layer) { return layer.srsId === 4326; });
          if (!polygonLayers.length) {
            throw new Error("Only GeoPackage polygons in WGS 84 (EPSG:4326) are supported.");
          }

          const selectedLayers = await chooseGeoPackageLayers(file.name, polygonLayers);
          if (!selectedLayers) return null;

          return selectedLayers.map(function (layer) {
            const result = database.exec(
              "SELECT * FROM " + quoteSqlIdentifier(layer.tableName) + " LIMIT 50001"
            );
            if (!result.length || !result[0].values.length) {
              throw new Error("The GeoPackage polygon table " + layer.tableName + " is empty.");
            }
            if (result[0].values.length > 50000) {
              throw new Error("The GeoPackage table " + layer.tableName + " exceeds the 50,000-feature import limit.");
            }
            const geometryIndex = result[0].columns.indexOf(layer.geometryColumn);
            const features = [];
            result[0].values.forEach(function (row) {
              const blob = row[geometryIndex];
              if (!blob) return;
              const data = blob instanceof Uint8Array ? blob : new Uint8Array(blob);
              if (data.length < 12) return;
              const envelopeType = (data[3] >> 1) & 0x07;
              const envelopeLengths = [0, 32, 48, 48, 64];
              const wkbOffset = 8 + (envelopeLengths[envelopeType] || 0);
              if (wkbOffset >= data.length) return;
              try {
                const geometry = wkbGeometry(
                  new DataView(data.buffer, data.byteOffset, data.byteLength),
                  wkbOffset
                );
                const properties = {};
                result[0].columns.forEach(function (column, index) {
                  if (index !== geometryIndex && !(row[index] instanceof Uint8Array)) {
                    properties[column] = row[index];
                  }
                });
                features.push({
                  type: "Feature",
                  properties: properties,
                  geometry: { type: geometry.type, coordinates: geometry.coordinates }
                });
              } catch (_error) {
                return;
              }
            });
            return createVectorDataset(
              { type: "FeatureCollection", features: features },
              file.name + " (" + layer.tableName + ")"
            );
          });
        } finally {
          database.close();
        }
      }

      const projectionDefinitionCache = new Map();

      async function ensureProjectionDefinition(epsgCode) {
        const code = Number(epsgCode);
        const name = "EPSG:" + code;
        if (window.proj4.defs(name)) return name;
        if ((code >= 32601 && code <= 32660) || (code >= 32701 && code <= 32760)) {
          const zone = code % 100;
          const south = code >= 32700;
          window.proj4.defs(name,
            "+proj=utm +zone=" + zone + (south ? " +south" : "") +
            " +datum=WGS84 +units=m +no_defs +type=crs");
          return name;
        }
        if (code >= 26901 && code <= 26923) {
          window.proj4.defs(name,
            "+proj=utm +zone=" + (code - 26900) + " +datum=NAD83 +units=m +no_defs +type=crs");
          return name;
        }
        if (code === 3857) {
          window.proj4.defs(name,
            "+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +no_defs +type=crs");
          return name;
        }
        if (!projectionDefinitionCache.has(code)) {
          projectionDefinitionCache.set(code, (async function () {
            const response = await fetch("https://epsg.io/" + code + ".proj4");
            if (!response.ok) throw new Error("Could not retrieve the GeoTIFF EPSG:" + code + " projection.");
            const definition = (await response.text()).trim();
            if (!definition || definition.charAt(0) === "<") {
              throw new Error("The GeoTIFF EPSG:" + code + " projection is unsupported.");
            }
            window.proj4.defs(name, definition);
            return name;
          }()));
        }
        return projectionDefinitionCache.get(code);
      }

      function rasterOverlayBounds(image, projection) {
        const box = image.getBoundingBox();
        const points = [];
        for (let step = 0; step <= 16; step += 1) {
          const fraction = step / 16;
          points.push([box[0] + (box[2] - box[0]) * fraction, box[1]]);
          points.push([box[0] + (box[2] - box[0]) * fraction, box[3]]);
          points.push([box[0], box[1] + (box[3] - box[1]) * fraction]);
          points.push([box[2], box[1] + (box[3] - box[1]) * fraction]);
        }
        const geographic = points.map(function (point) {
          return window.proj4(projection, "EPSG:4326", point);
        });
        const longitudes = geographic.map(function (point) { return point[0]; });
        const latitudes = geographic.map(function (point) { return point[1]; });
        return L.latLngBounds(
          [Math.min.apply(null, latitudes), Math.min.apply(null, longitudes)],
          [Math.max.apply(null, latitudes), Math.max.apply(null, longitudes)]
        );
      }

      function rasterWindowForBounds(dataset, bounds) {
        const image = dataset.image;
        const sourceBounds = dataset.bounds;
        if (!sourceBounds.intersects(bounds)) return null;

        const west = Math.max(bounds.getWest(), sourceBounds.getWest());
        const east = Math.min(bounds.getEast(), sourceBounds.getEast());
        const south = Math.max(bounds.getSouth(), sourceBounds.getSouth());
        const north = Math.min(bounds.getNorth(), sourceBounds.getNorth());
        const projectedPoints = [];
        for (let step = 0; step <= 16; step += 1) {
          const fraction = step / 16;
          projectedPoints.push(window.proj4("EPSG:4326", dataset.projection, [
            west + (east - west) * fraction, south
          ]));
          projectedPoints.push(window.proj4("EPSG:4326", dataset.projection, [
            west + (east - west) * fraction, north
          ]));
          projectedPoints.push(window.proj4("EPSG:4326", dataset.projection, [
            west, south + (north - south) * fraction
          ]));
          projectedPoints.push(window.proj4("EPSG:4326", dataset.projection, [
            east, south + (north - south) * fraction
          ]));
        }

        const origin = image.getOrigin();
        const resolution = image.getResolution();
        const pixelCoordinates = projectedPoints.map(function (point) {
          return [
            (point[0] - origin[0]) / resolution[0],
            (point[1] - origin[1]) / resolution[1]
          ];
        });
        const minX = Math.max(0, Math.floor(Math.min.apply(null, pixelCoordinates.map(function (point) { return point[0]; }))));
        const minY = Math.max(0, Math.floor(Math.min.apply(null, pixelCoordinates.map(function (point) { return point[1]; }))));
        const maxX = Math.min(image.getWidth(), Math.ceil(Math.max.apply(null, pixelCoordinates.map(function (point) { return point[0]; }))));
        const maxY = Math.min(image.getHeight(), Math.ceil(Math.max.apply(null, pixelCoordinates.map(function (point) { return point[1]; }))));
        if (maxX <= minX || maxY <= minY) return null;
        return [minX, minY, maxX, maxY];
      }

      function rasterWindowBounds(dataset, rasterWindow) {
        const image = dataset.image;
        const origin = image.getOrigin();
        const resolution = image.getResolution();
        const projectedCorners = [
          [rasterWindow[0], rasterWindow[1]],
          [rasterWindow[2], rasterWindow[1]],
          [rasterWindow[0], rasterWindow[3]],
          [rasterWindow[2], rasterWindow[3]]
        ].map(function (pixel) {
          return [
            origin[0] + pixel[0] * resolution[0],
            origin[1] + pixel[1] * resolution[1]
          ];
        });
        const geographicCorners = projectedCorners.map(function (point) {
          return window.proj4(dataset.projection, "EPSG:4326", point);
        });
        const longitudes = geographicCorners.map(function (point) { return point[0]; });
        const latitudes = geographicCorners.map(function (point) { return point[1]; });
        return L.latLngBounds(
          [Math.min.apply(null, latitudes), Math.min.apply(null, longitudes)],
          [Math.max.apply(null, latitudes), Math.max.apply(null, longitudes)]
        );
      }

      function rasterPreviewDimensions(dataset, rasterWindow, bounds) {
        const image = dataset.image;
        const northwest = map.project(bounds.getNorthWest(), map.getZoom());
        const southeast = map.project(bounds.getSouthEast(), map.getZoom());
        const sourceWidth = rasterWindow[2] - rasterWindow[0];
        const sourceHeight = rasterWindow[3] - rasterWindow[1];
        let width = Math.max(1, Math.min(sourceWidth, Math.ceil(Math.abs(southeast.x - northwest.x))));
        let height = Math.max(1, Math.min(sourceHeight, Math.ceil(Math.abs(southeast.y - northwest.y))));
        const displayScale = Math.min(
          1,
          maxRasterPreviewDimension / width,
          maxRasterPreviewDimension / height,
          Math.sqrt((maxRasterPreviewDimension * maxRasterPreviewDimension) / (width * height))
        );
        width = Math.max(1, Math.floor(width * displayScale));
        height = Math.max(1, Math.floor(height * displayScale));

        const sourcePixelCount = sourceWidth * sourceHeight;
        if (sourcePixelCount > maxRasterReadPixels) {
          const visibleTileCount =
            Math.ceil(sourceWidth / image.getTileWidth()) *
            Math.ceil(sourceHeight / image.getTileHeight());
          const largeRasterPixelBudget = Math.min(
            maxRasterPreviewDimension * maxRasterPreviewDimension,
            maxLargeRasterPreviewPixels * Math.max(1, maxLargeRasterPreviewTiles / visibleTileCount)
          );
          const largeRasterScale = Math.min(
            1,
            Math.sqrt(largeRasterPixelBudget / (width * height))
          );
          width = Math.max(1, Math.floor(width * largeRasterScale));
          height = Math.max(1, Math.floor(height * largeRasterScale));
        }
        return { width: width, height: height };
      }

      function rasterColorAt(ramp, position) {
        const scaledPosition = Math.max(0, Math.min(1, position)) * (ramp.colors.length - 1);
        const startIndex = Math.floor(scaledPosition);
        const endIndex = Math.min(ramp.colors.length - 1, startIndex + 1);
        const fraction = scaledPosition - startIndex;
        return ramp.colors[startIndex].map(function (value, channel) {
          return Math.round(value + (ramp.colors[endIndex][channel] - value) * fraction);
        });
      }

      function renderRasterPreview(dataset, preview) {
        const canvas = document.createElement("canvas");
        canvas.width = preview.width;
        canvas.height = preview.height;
        const context = canvas.getContext("2d");
        const imageData = context.createImageData(preview.width, preview.height);
        const range = preview.max === preview.min ? 1 : preview.max - preview.min;
        const ramp = rasterColorRamps[dataset.rampIndex];
        for (let index = 0; index < preview.values.length; index += 1) {
          const value = Number(preview.values[index]);
          const pixel = index * 4;
          if (!Number.isFinite(value) ||
              (preview.noData !== null && preview.noData !== undefined && value === Number(preview.noData))) {
            imageData.data[pixel + 3] = 0;
          } else {
            const color = rasterColorAt(ramp, (value - preview.min) / range);
            imageData.data[pixel] = color[0];
            imageData.data[pixel + 1] = color[1];
            imageData.data[pixel + 2] = color[2];
            imageData.data[pixel + 3] = 255;
          }
        }
        context.putImageData(imageData, 0, 0);
        return canvas.toDataURL();
      }

      async function createRasterPreview(dataset, rasterWindow, bounds) {
        const image = dataset.image;
        const dimensions = rasterPreviewDimensions(dataset, rasterWindow, bounds);
        const sourcePixelCount = (rasterWindow[2] - rasterWindow[0]) * (rasterWindow[3] - rasterWindow[1]);
        const previousTileCache = image.tiles;
        image.tiles = {};
        let values;
        try {
          if (sourcePixelCount > maxRasterReadPixels) {
            values = new Float64Array(dimensions.width * dimensions.height);
            let nextIndex = 0;
            async function samplePreviewPixels() {
              while (nextIndex < values.length) {
                const index = nextIndex;
                nextIndex += 1;
                const x = index % dimensions.width;
                const y = Math.floor(index / dimensions.width);
                const sourceX = Math.min(
                  rasterWindow[2] - 1,
                  rasterWindow[0] + Math.floor((x + 0.5) * (rasterWindow[2] - rasterWindow[0]) / dimensions.width)
                );
                const sourceY = Math.min(
                  rasterWindow[3] - 1,
                  rasterWindow[1] + Math.floor((y + 0.5) * (rasterWindow[3] - rasterWindow[1]) / dimensions.height)
                );
                const raster = await image.readRasters({
                  window: [sourceX, sourceY, sourceX + 1, sourceY + 1],
                  samples: [0],
                  interleave: false
                });
                values[index] = raster[0][0];
              }
            }
            await Promise.all(Array.from(
              { length: Math.min(8, values.length) },
              samplePreviewPixels
            ));
          } else {
            const rasters = await image.readRasters({
              window: rasterWindow,
              width: dimensions.width,
              height: dimensions.height,
              samples: [0],
              interleave: false
            });
            values = rasters[0];
          }
        } finally {
          image.tiles = previousTileCache;
        }
        const noData = dataset.noData;
        let min = Infinity;
        let max = -Infinity;
        let validCount = 0;
        for (let index = 0; index < values.length; index += 1) {
          const value = Number(values[index]);
          if (Number.isFinite(value) && (noData === null || value !== Number(noData))) {
            min = Math.min(min, value);
            max = Math.max(max, value);
            validCount += 1;
          }
        }
        if (!validCount) throw new Error("The raster’s first band has no valid cells in this map area.");
        return {
          values: values,
          min: min,
          max: max,
          noData: noData,
          bounds: bounds,
          width: dimensions.width,
          height: dimensions.height,
          sourcePixelCount: sourcePixelCount
        };
      }

      async function refreshRasterPreview(dataset) {
        dataset.previewPending = true;
        if (dataset.previewInProgress) return;
        dataset.previewInProgress = true;
        try {
          while (dataset.previewPending) {
            dataset.previewPending = false;
            if (!map.hasLayer(dataset.layer)) continue;
            const rasterWindow = rasterWindowForBounds(dataset, map.getBounds());
            if (!rasterWindow) {
              dataset.previewData = null;
              dataset.layer.setUrl("data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=");
              dataset.layer.setBounds(dataset.bounds);
              updateMapLegend();
              continue;
            }
            const overlayBounds = rasterWindowBounds(dataset, rasterWindow);
            const preview = await createRasterPreview(dataset, rasterWindow, overlayBounds);
            if (dataset.previewPending || !map.hasLayer(dataset.layer)) continue;
            dataset.previewData = preview;
            dataset.layer.setBounds(preview.bounds);
            dataset.layer.setUrl(renderRasterPreview(dataset, preview));
            updateMapLegend();
          }
        } catch (error) {
          setStatus("Could not update raster preview for " + dataset.name + ": " + error.message, "error");
        } finally {
          dataset.previewInProgress = false;
          if (dataset.previewPending) refreshRasterPreview(dataset);
        }
      }

      function scheduleRasterPreviewRefresh(dataset) {
        window.clearTimeout(dataset.previewTimer);
        dataset.previewTimer = window.setTimeout(function () {
          refreshRasterPreview(dataset);
        }, 120);
      }

      function refreshVisibleRasterPreviews() {
        localDatasets.forEach(function (dataset) {
          if (dataset.kind === "raster" && map.hasLayer(dataset.layer)) {
            scheduleRasterPreviewRefresh(dataset);
          }
        });
      }

      map.on("moveend zoomend resize", refreshVisibleRasterPreviews);
      map.on("layeradd", function (event) {
        localDatasets.forEach(function (dataset) {
          if (dataset.kind === "raster" && dataset.layer === event.layer) {
            scheduleRasterPreviewRefresh(dataset);
          }
        });
        updateMapLegend();
        updateHilbertCoordinateAvailability();
      });
      map.on("layerremove", function () {
        updateMapLegend();
        updateHilbertCoordinateAvailability();
      });
      map.on("baselayerchange", function () {
        window.setTimeout(attachRasterControlsToLayerControl, 0);
      });

      function addRasterDisplayControls(dataset) {
        dataset.transparency = 20;
        dataset.rampIndex = 0;
        const control = document.createElement("div");
        control.className = "leaflet-raster-controls";

        const transparencyLabel = document.createElement("label");
        transparencyLabel.className = "raster-transparency";
        transparencyLabel.appendChild(document.createTextNode("Transparency"));

        const slider = document.createElement("input");
        slider.type = "range";
        slider.min = "0";
        slider.max = "100";
        slider.step = "1";
        slider.value = String(dataset.transparency);
        slider.setAttribute("aria-label", "Transparency for " + dataset.name);

        const value = document.createElement("output");
        value.value = dataset.transparency + "%";
        value.textContent = value.value;
        transparencyLabel.appendChild(slider);
        transparencyLabel.appendChild(value);
        control.appendChild(transparencyLabel);

        const rampSelect = document.createElement("select");
        rampSelect.className = "raster-ramp-select";
        rampSelect.setAttribute("aria-label", "Color ramp for " + dataset.name);
        rasterColorRamps.forEach(function (ramp, index) {
          const option = document.createElement("option");
          option.value = String(index);
          option.textContent = ramp.name;
          rampSelect.appendChild(option);
        });
        control.appendChild(rampSelect);

        slider.addEventListener("input", function () {
          dataset.transparency = Number(slider.value);
          value.value = dataset.transparency + "%";
          value.textContent = value.value;
          dataset.layer.setOpacity(1 - dataset.transparency / 100);
          updateMapLegend();
        });
        rampSelect.addEventListener("change", function () {
          dataset.rampIndex = Number(rampSelect.value);
          if (dataset.previewData) {
            dataset.layer.setUrl(renderRasterPreview(dataset, dataset.previewData));
            updateMapLegend();
          } else {
            scheduleRasterPreviewRefresh(dataset);
          }
        });
        dataset.controls = control;
        dataset.layer.setOpacity(1 - dataset.transparency / 100);
      }

      function attachRasterControlsToLayerControl() {
        const container = layerControl.getContainer();
        const overlays = container.querySelector(".leaflet-control-layers-overlays");
        if (!overlays) return;
        localDatasets.forEach(function (dataset) {
          if (dataset.kind !== "raster" || !dataset.controls) return;
          const currentWrapper = dataset.controls.parentElement;
          if (currentWrapper &&
              currentWrapper.classList.contains("leaflet-raster-layer-control") &&
              currentWrapper.parentElement === overlays) return;
          const label = Array.from(overlays.querySelectorAll("label")).find(function (candidate) {
            return candidate.textContent.trim() === dataset.prefix + ": " + dataset.name;
          });
          if (!label) return;
          const wrapper = document.createElement("div");
          wrapper.className = "leaflet-raster-layer-control";
          overlays.insertBefore(wrapper, label);
          wrapper.appendChild(label);
          wrapper.appendChild(dataset.controls);
        });
      }

      async function loadRasterDataset(file) {
        if (!window.GeoTIFF || !window.proj4) {
          throw new Error("GeoTIFF or projection support could not load.");
        }
        const tiff = await window.GeoTIFF.fromBlob(file);
        const image = await tiff.getImage();
        const keys = image.getGeoKeys();
        const epsgCode = keys.ProjectedCSTypeGeoKey || keys.GeographicTypeGeoKey;
        if (!epsgCode || epsgCode === 32767) {
          throw new Error("The GeoTIFF must declare a supported EPSG coordinate system.");
        }
        const projection = await ensureProjectionDefinition(epsgCode);
        const bounds = rasterOverlayBounds(image, projection);
        const overlay = L.imageOverlay(
          "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=",
          bounds,
          { opacity: 0.8 }
        );
        const samplesPerPixel = image.getSamplesPerPixel();
        return {
          kind: "raster",
          name: file.name,
          image: image,
          projection: projection,
          bounds: bounds,
          overlay: overlay,
          rampIndex: 0,
          transparency: 20,
          noData: image.getGDALNoData(),
          bands: Array.from({ length: samplesPerPixel }, function (_value, index) {
            return "band_" + (index + 1);
          })
        };
      }

      function installLocalDataset(dataset, deferMapView) {
        localDatasetCounter += 1;
        dataset.prefix = (dataset.kind === "raster" ? "raster_" : "vector_") + localDatasetCounter;
        dataset.attributePrefix = (dataset.kind === "raster" ? "r" : "v") + localDatasetCounter;
        dataset.layer = dataset.kind === "raster"
          ? dataset.overlay
          : L.geoJSON({
            type: "FeatureCollection",
            features: dataset.features.map(function (feature) {
              return {
                type: "Feature",
                properties: feature.properties,
                geometry: feature.geometry
              };
            })
          }, {
            style: { color: "#b06a22", weight: 2, fillColor: "#e5aa54", fillOpacity: 0.2 }
          });
        dataset.layer.addTo(map);
        localDatasets.push(dataset);
        if (dataset.kind === "raster") addRasterDisplayControls(dataset);
        const layerLabel = document.createElement("span");
        layerLabel.textContent = dataset.prefix + ": " + dataset.name;
        layerControl.addOverlay(dataset.layer, layerLabel.innerHTML);
        attachRasterControlsToLayerControl();
        if (!deferMapView) {
          const bounds = dataset.layer.getBounds();
          if (dataset.kind !== "raster" && bounds.isValid()) {
            map.fitBounds(bounds, { padding: [35, 35], maxZoom: 14 });
          } else if (dataset.kind === "raster" && bounds.isValid() && !map.getBounds().intersects(bounds)) {
            map.panTo(bounds.getCenter(), { animate: false });
          }
        }
        if (dataset.kind === "vector") {
          dataset.attributeNames = Array.from(new Set(dataset.features.reduce(function (names, feature) {
            return names.concat(Object.keys(feature.properties));
          }, [])));
        } else {
          dataset.attributeNames = dataset.bands;
        }
        dataset.attributeKeyMap = Object.create(null);
        const usedAttributeKeys = new Set();
        dataset.attributeNames.forEach(function (fieldName, index) {
          const field = String(fieldName).toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "") || "value";
          const base = dataset.attributePrefix + "_" + field;
          let key = base.slice(0, 10);
          let suffix = 1;
          while (usedAttributeKeys.has(key)) {
            const ending = "_" + suffix;
            key = base.slice(0, 10 - ending.length) + ending;
            suffix += 1;
          }
          usedAttributeKeys.add(key);
          dataset.attributeKeyMap[fieldName] = key;
        });
        updateHilbertCoordinateAvailability();
        datasetState.textContent = localDatasets.length.toLocaleString() + " dataset" +
          (localDatasets.length === 1 ? "" : "s") + " loaded. Attributes will be added to generated points.";
        updateMapLegend();
        setStatus("Loaded " + dataset.kind + " dataset " + dataset.name + ".", "success");
        if (dataset.kind === "raster") scheduleRasterPreviewRefresh(dataset);
      }

      async function loadLocalDataset(event) {
        const file = event.target.files && event.target.files[0];
        if (!file) return;
        loadDatasetButton.disabled = true;
        try {
          setStatus("Loading dataset " + file.name + "…");
          const name = file.name.toLowerCase();
          let datasets;
          if (name.endsWith(".tif") || name.endsWith(".tiff")) {
            datasets = [await loadRasterDataset(file)];
          } else if (name.endsWith(".gpkg")) {
            datasets = await loadGeoPackageDataset(file);
            if (!datasets) {
              setStatus("GeoPackage layer selection canceled.");
              return;
            }
          } else if (name.endsWith(".zip")) {
            datasets = [await loadShapefileDataset(file)];
          } else if (name.endsWith(".geojson") || name.endsWith(".json")) {
            datasets = [await loadGeoJSONDataset(file)];
          } else {
            throw new Error("Choose a GeoTIFF, GeoJSON, zipped Shapefile, or GeoPackage.");
          }
          datasets.forEach(function (dataset) {
            installLocalDataset(dataset, datasets.length > 1);
          });
          if (datasets.length > 1) {
            const combinedBounds = L.latLngBounds([]);
            datasets.forEach(function (dataset) {
              const bounds = dataset.layer.getBounds();
              if (bounds.isValid()) combinedBounds.extend(bounds);
            });
            if (combinedBounds.isValid()) {
              map.fitBounds(combinedBounds, { padding: [35, 35], maxZoom: 14 });
            }
            setStatus("Loaded " + datasets.length.toLocaleString() + " polygon layers from " + file.name + ".", "success");
          }
        } catch (error) {
          setStatus(error.message || "Could not load the dataset.", "error");
        } finally {
          datasetUpload.value = "";
          loadDatasetButton.disabled = false;
        }
      }

      function collectGeoJSONPolygons(geometry, polygons) {
        if (!geometry) return;
        if (geometry.type === "Polygon") {
          if (geometry.coordinates && geometry.coordinates.length) polygons.push(geometry.coordinates);
          return;
        }
        if (geometry.type === "MultiPolygon") {
          if (geometry.coordinates) {
            geometry.coordinates.forEach(function (polygon) {
              if (polygon && polygon.length) polygons.push(polygon);
            });
          }
          return;
        }
        if (geometry.type === "GeometryCollection" && geometry.geometries) {
          geometry.geometries.forEach(function (child) {
            collectGeoJSONPolygons(child, polygons);
          });
        }
      }

      async function loadGeoJSON(file) {
        let parsed;
        try {
          parsed = JSON.parse(await file.text());
        } catch (_error) {
          throw new Error(file.name + " is not valid JSON.");
        }
        if (!parsed || typeof parsed !== "object") {
          throw new Error(file.name + " does not contain valid GeoJSON.");
        }

        const polygons = [];
        if (parsed.type === "FeatureCollection") {
          if (!Array.isArray(parsed.features)) {
            throw new Error(file.name + " is missing its features list.");
          }
          parsed.features.forEach(function (feature) {
            collectGeoJSONPolygons(feature && feature.geometry, polygons);
          });
        } else if (parsed.type === "Feature") {
          collectGeoJSONPolygons(parsed.geometry, polygons);
        } else {
          collectGeoJSONPolygons(parsed, polygons);
        }

        if (!polygons.length) {
          throw new Error(file.name + " contains no Polygon or MultiPolygon geometry.");
        }
        return largestPolygon(polygons);
      }

      async function uploadPolygon(event) {
        const files = Array.from(event.target.files || []);
        if (!files.length) return;
        const file = files[0];
        try {
          setStatus("Loading polygon…");
          const lowerName = file.name.toLowerCase();
          let coordinates;
          if (lowerName.endsWith(".gpkg")) {
            coordinates = await loadGeoPackage(file);
          } else if (lowerName.endsWith(".geojson") || lowerName.endsWith(".json")) {
            coordinates = await loadGeoJSON(file);
          } else {
            coordinates = await loadShapefile(files);
          }
          installImportedPolygon(coordinates, file.name);
        } catch (error) {
          polygonUpload.value = "";
          setStatus(error.message || "Could not import the uploaded polygon.", "error");
        }
      }

      map.on(L.Draw.Event.CREATED, function (event) {
        drawnItems.clearLayers();
        sampleLayer.clearLayers();
        clearSamples();
        drawnItems.addLayer(event.layer);
        updateAreaState();
        setStatus("Area drawn. Choose a sample size and generate points.");
        map.fitBounds(event.layer.getBounds(), { padding: [35, 35], maxZoom: 14 });
      });

      map.on(L.Draw.Event.EDITED, function () {
        updateAreaState();
        invalidateSamples("Area updated. Generate a new sample for the edited polygon.");
      });

      map.on(L.Draw.Event.DELETED, function () {
        updateAreaState();
        invalidateSamples("Area deleted. Draw a polygon to generate a sample.");
      });

      function isInsideRing(point, ring) {
        const x = point[0];
        const y = point[1];
        let inside = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
          const xi = ring[i][0];
          const yi = ring[i][1];
          const xj = ring[j][0];
          const yj = ring[j][1];
          const crosses = (yi > y) !== (yj > y) &&
            x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
          if (crosses) inside = !inside;
        }
        return inside;
      }

      function pointInPolygon(point, coordinates) {
        if (!coordinates.length || !isInsideRing(point, coordinates[0])) return false;
        for (let i = 1; i < coordinates.length; i += 1) {
          if (isInsideRing(point, coordinates[i])) return false;
        }
        return true;
      }

      const mappingTools = window.FieldSampleMapping.create({
        pointInPolygon: pointInPolygon,
        yieldToBrowser: yieldToBrowser,
        getDatasets: function () { return localDatasets; }
      });
      const samplingTools = window.FieldSampleSampling.create({
        pointInPolygon: pointInPolygon,
        yieldToBrowser: yieldToBrowser
      });

      function requestedCount() {
        const value = Number(sampleCountInput.value);
        if (!Number.isInteger(value) || value < 1 || value > 10000) {
          throw new Error("Enter a whole number from 1 to 10,000.");
        }
        return value;
      }

      async function generateSamples() {
        if (!samplingPolygon) {
          setStatus("Draw a polygon before generating points.", "error");
          return;
        }

        let count;
        try {
          count = requestedCount();
        } catch (error) {
          setStatus(error.message, "error");
          sampleCountInput.focus();
          return;
        }

        const geometry = samplingPolygon.toGeoJSON().geometry;
        if (!geometry || geometry.type !== "Polygon" || !geometry.coordinates.length) {
          setStatus("The drawn area is not a valid polygon. Please redraw it.", "error");
          return;
        }

        const leafletBounds = samplingPolygon.getBounds();
        const bounds = {
          south: leafletBounds.getSouth(),
          north: leafletBounds.getNorth(),
          west: leafletBounds.getWest(),
          east: leafletBounds.getEast()
        };
        if (bounds.south === bounds.north || bounds.west === bounds.east) {
          setStatus("The polygon is too small to sample. Draw a larger area.", "error");
          return;
        }

        const systematic = sampleDesignSelect.value === "systematic";
        const hilbert = sampleDesignSelect.value === "hilbert";
        const hasLocalDatasets = localDatasets.length > 0;
        const hilbertDatasets = hilbert ? selectedHilbertDatasets() : [];
        if (hilbert && !hasHilbertAttributes() && !hilbertIncludeCoordinates.checked) {
          setStatus("Enable x/y coordinates to use Hilbert sampling without selected raster or vector attributes.", "error");
          return;
        }
        generateButton.disabled = true;
        updateSampleProgress(0, "Generating sample locations…");
        await yieldToBrowser();

        let points;
        try {
          if (hilbert) {
            if (!window.HilbertSampling ||
                typeof window.HilbertSampling.createSystematicSample !== "function") {
              throw new Error("Hilbert sampling support could not load. Reload the page and try again.");
            }
            const candidateTarget = Math.min(100000, count * 100);
            let candidates = await samplingTools.createSystematicSamples(
              candidateTarget,
              geometry.coordinates,
              function (progress) {
                updateSampleProgress(progress * 25, "Generating systematic candidate locations…");
              }
            );
            if (hilbertDatasets.length) {
              await mappingTools.attributeLocalDatasets(candidates, function (progress) {
                updateSampleProgress(
                  25 + progress * 55,
                  "Reading selected dataset attributes: " + Math.floor(progress * candidates.length).toLocaleString() +
                    " of " + candidates.length.toLocaleString()
                );
              }, hilbertDatasets);
            }
            const propertyNames = Array.from(new Set(hilbertDatasets.reduce(function (names, dataset) {
              return names.concat(Object.keys(dataset.attributeKeyMap).map(mappingTools.datasetPropertyName.bind(null, dataset)));
            }, [])));
            if (hilbertIncludeCoordinates.checked) {
              candidates.forEach(function (candidate) {
                candidate.properties.x = candidate.geometry.coordinates[0];
                candidate.properties.y = candidate.geometry.coordinates[1];
              });
              propertyNames.push("x", "y");
            }
            points = await window.HilbertSampling.createSystematicSample(
              candidates,
              count,
              propertyNames,
              function (progress) {
                updateSampleProgress(80 + progress * 20, "Ranking candidate attributes along the Hilbert curve…");
              },
              yieldToBrowser
            );
            candidates = null;
          } else {
            points = systematic
              ? await samplingTools.createSystematicSamples(count, geometry.coordinates, function (progress) {
                updateSampleProgress(progress * (hasLocalDatasets ? 50 : 100), "Generating sample locations…");
              })
              : await samplingTools.createRandomSamples(count, bounds, geometry.coordinates, function (progress) {
                updateSampleProgress(progress * (hasLocalDatasets ? 50 : 100), "Generating sample locations: " +
                  Math.floor(progress * count).toLocaleString() + " of " + count.toLocaleString());
              });
            if (hasLocalDatasets) {
              await mappingTools.attributeLocalDatasets(points, function (progress) {
                updateSampleProgress(
                  50 + progress * 50,
                  "Reading loaded datasets: " + Math.floor(progress * points.length).toLocaleString() +
                    " of " + points.length.toLocaleString()
                );
              });
            }
          }
        } catch (error) {
          clearSamples();
          hideSampleProgress();
          setStatus(error.message, "error");
          updateGenerateButtonState();
          return;
        }

        sampleFeatures = points;
        updateGenerateButtonState();
        updateSampleProgress(100, "Sample generation complete.");
        sampleLayer.clearLayers();
        sampleLayer.addData({ type: "FeatureCollection", features: sampleFeatures });
        sampleTotal.textContent = points.length.toLocaleString();
        sampleSummary.classList.add("visible");
        exportButtons.forEach(function (button) { button.disabled = false; });
        const resultMessage = hilbert
          ? "Hilbert sample generated: " + points.length.toLocaleString() +
            " points selected from a systematic candidate grid."
          : systematic
            ? "Systematic sample generated: " + points.length.toLocaleString() + " points for a target of " + count.toLocaleString() + "."
            : "Random sample generated: " + points.length.toLocaleString() + " points.";
        setStatus(resultMessage + " Download it in GeoJSON, Shapefile, or GeoPackage format.", "success");
      }

      function featureCollection() {
        return {
          type: "FeatureCollection",
          name: "random_sample_points",
          features: sampleFeatures
        };
      }

      function downloadBlob(blob, filename) {
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      }

      function exportGeoJSON() {
        if (!sampleFeatures.length) return;
        const content = JSON.stringify(featureCollection(), null, 2);
        downloadBlob(new Blob([content], { type: "application/geo+json;charset=utf-8" }), "random-sample-points.geojson");
      }

      function exportShapefile() {
        if (!sampleFeatures.length) return;
        if (!window.shpwrite || typeof window.shpwrite.write !== "function" || !window.JSZip) {
          setStatus("Shapefile export could not load. Check your internet connection and reload the page.", "error");
          return;
        }
        try {
          const rows = sampleFeatures.map(function (feature) { return feature.properties; });
          const coordinates = sampleFeatures.map(function (feature) { return feature.geometry.coordinates; });
          window.shpwrite.write(rows, "POINT", coordinates, function (error, files) {
            if (error) {
              setStatus("Could not create Shapefile: " + error.message, "error");
              return;
            }
            try {
              const archive = new window.JSZip();
              const folder = archive.folder("random-sample-points");
              folder.file("sample_points.shp", files.shp.buffer, { binary: true });
              folder.file("sample_points.shx", files.shx.buffer, { binary: true });
              folder.file("sample_points.dbf", files.dbf.buffer, { binary: true });
              folder.file("sample_points.prj", files.prj);
              const zip = archive.generate({ type: "uint8array", compression: "STORE" });
              downloadBlob(new Blob([zip], { type: "application/zip" }), "random-sample-points.zip");
              setStatus("Shapefile ZIP downloaded.", "success");
            } catch (zipError) {
              setStatus("Could not create Shapefile ZIP: " + zipError.message, "error");
            }
          });
        } catch (error) {
          setStatus("Could not create Shapefile: " + error.message, "error");
        }
      }

      function createGeometryBlob(longitude, latitude) {
        const buffer = new ArrayBuffer(29);
        const bytes = new Uint8Array(buffer);
        const view = new DataView(buffer);
        bytes.set([0x47, 0x50, 0, 1], 0);
        view.setInt32(4, 4326, true);
        bytes[8] = 1;
        view.setUint32(9, 1, true);
        view.setFloat64(13, longitude, true);
        view.setFloat64(21, latitude, true);
        return bytes;
      }

      async function exportGeoPackage() {
        if (!sampleFeatures.length) return;
        if (typeof window.initSqlJs !== "function") {
          setStatus("GeoPackage export could not load. Check your internet connection and reload the page.", "error");
          return;
        }

        const button = document.getElementById("geopackageButton");
        button.disabled = true;
        setStatus("Building your GeoPackage…");
        let database;
        try {
          const SQL = await window.initSqlJs({
            locateFile: function (file) {
              return "https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.10.3/" + file;
            }
          });
          database = new SQL.Database();
          database.run("PRAGMA application_id = 1196437808; PRAGMA user_version = 10300;");
          database.run("CREATE TABLE gpkg_spatial_ref_sys (srs_name TEXT NOT NULL, srs_id INTEGER NOT NULL PRIMARY KEY, organization TEXT NOT NULL, organization_coordsys_id INTEGER NOT NULL, definition TEXT NOT NULL, description TEXT)");
          database.run("INSERT INTO gpkg_spatial_ref_sys VALUES " +
            "('Undefined Cartesian',-1,'NONE',-1,'undefined','undefined Cartesian coordinate reference system')," +
            "('Undefined Geographic',0,'NONE',0,'undefined','undefined geographic coordinate reference system')," +
            "('WGS 84 geodetic',4326,'EPSG',4326,'GEOGCS[\"WGS 84\",DATUM[\"WGS_1984\",SPHEROID[\"WGS 84\",6378137,298.257223563]],PRIMEM[\"Greenwich\",0],UNIT[\"degree\",0.0174532925199433],AUTHORITY[\"EPSG\",\"4326\"]]','longitude/latitude coordinates in decimal degrees')");
          database.run("CREATE TABLE gpkg_contents (table_name TEXT NOT NULL PRIMARY KEY, data_type TEXT NOT NULL, identifier TEXT UNIQUE, description TEXT DEFAULT '', last_change DATETIME NOT NULL, min_x DOUBLE, min_y DOUBLE, max_x DOUBLE, max_y DOUBLE, srs_id INTEGER)");
          database.run("CREATE TABLE gpkg_geometry_columns (table_name TEXT NOT NULL, column_name TEXT NOT NULL, geometry_type_name TEXT NOT NULL, srs_id INTEGER NOT NULL, z TINYINT NOT NULL, m TINYINT NOT NULL, PRIMARY KEY (table_name, column_name))");

          const longitudes = sampleFeatures.map(function (feature) { return feature.geometry.coordinates[0]; });
          const latitudes = sampleFeatures.map(function (feature) { return feature.geometry.coordinates[1]; });
          const minX = Math.min.apply(null, longitudes);
          const maxX = Math.max.apply(null, longitudes);
          const minY = Math.min.apply(null, latitudes);
          const maxY = Math.max.apply(null, latitudes);
          const lastChange = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
          database.run(
            "INSERT INTO gpkg_contents (table_name,data_type,identifier,description,last_change,min_x,min_y,max_x,max_y,srs_id) VALUES (?,?,?,?,?,?,?,?,?,?)",
            ["sample_points", "features", "sample_points", "Sample points in WGS 84", lastChange, minX, minY, maxX, maxY, 4326]
          );
          database.run("INSERT INTO gpkg_geometry_columns VALUES ('sample_points','geom','POINT',4326,0,0)");
          const basePropertyNames = ["sample_id", "latitude", "longitude", "design"];
          const additionalPropertyNames = Array.from(new Set(sampleFeatures.reduce(function (names, feature) {
            return names.concat(Object.keys(feature.properties));
          }, []))).filter(function (name) {
            return basePropertyNames.indexOf(name) === -1;
          });
          const additionalColumns = additionalPropertyNames.map(function (name) {
            const value = sampleFeatures.map(function (feature) {
              return feature.properties[name];
            }).find(function (candidate) {
              return candidate !== null && candidate !== undefined;
            });
            const type = typeof value === "number"
              ? (Number.isInteger(value) ? "INTEGER" : "REAL")
              : typeof value === "boolean" ? "INTEGER" : "TEXT";
            return quoteSqlIdentifier(name) + " " + type;
          });
          const tableColumns = [
            "fid INTEGER PRIMARY KEY AUTOINCREMENT",
            "geom POINT NOT NULL",
            "sample_id INTEGER NOT NULL",
            "latitude REAL NOT NULL",
            "longitude REAL NOT NULL",
            "design TEXT NOT NULL"
          ].concat(additionalColumns);
          database.run("CREATE TABLE sample_points (" + tableColumns.join(", ") + ")");
          const insertColumns = ["geom", "sample_id", "latitude", "longitude", "design"];
          insertColumns.push.apply(insertColumns, additionalPropertyNames);
          const insertPlaceholders = insertColumns.map(function () { return "?"; }).join(",");
          const insert = database.prepare(
            "INSERT INTO sample_points (" + insertColumns.map(quoteSqlIdentifier).join(",") +
              ") VALUES (" + insertPlaceholders + ")"
          );
          sampleFeatures.forEach(function (feature) {
            const longitude = feature.geometry.coordinates[0];
            const latitude = feature.geometry.coordinates[1];
            const values = [
              createGeometryBlob(longitude, latitude),
              feature.properties.sample_id,
              latitude,
              longitude,
              feature.properties.design
            ];
            additionalPropertyNames.forEach(function (name) {
              const value = feature.properties[name];
              values.push(typeof value === "boolean" ? Number(value) : value === undefined ? null :
                value !== null && typeof value === "object" ? JSON.stringify(value) : value);
            });
            insert.run(values);
          });
          insert.free();

          const bytes = database.export();
          downloadBlob(new Blob([bytes], { type: "application/geopackage+sqlite3" }), "random-sample-points.gpkg");
          setStatus("GeoPackage downloaded with " + sampleFeatures.length.toLocaleString() + " point features.", "success");
        } catch (error) {
          setStatus("Could not create GeoPackage: " + error.message, "error");
        } finally {
          if (database) database.close();
          button.disabled = sampleFeatures.length === 0;
        }
      }

      sampleDesignSelect.addEventListener("change", updateDesignControls);
      hilbertIncludeCoordinates.addEventListener("change", function () {
        hilbertCoordinatePreference = hilbertIncludeCoordinates.checked;
        updateGenerateButtonState();
      });
      updateDesignControls();
      generateButton.addEventListener("click", generateSamples);
      sampleCountInput.addEventListener("keydown", function (event) {
        if (event.key === "Enter") generateSamples();
      });
      document.getElementById("geojsonButton").addEventListener("click", exportGeoJSON);
      document.getElementById("shapefileButton").addEventListener("click", exportShapefile);
      document.getElementById("geopackageButton").addEventListener("click", exportGeoPackage);
      polygonUpload.addEventListener("change", uploadPolygon);
      loadDatasetButton.addEventListener("click", function () { datasetUpload.click(); });
      datasetUpload.addEventListener("change", loadLocalDataset);

      if (!window.L || !L.Control.Draw) {
        setStatus("The map tools could not load. Check your internet connection and reload the page.", "error");
      }
    }());