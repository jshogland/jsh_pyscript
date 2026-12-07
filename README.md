# Random Sampler

Uses Jscript and PyScript to build apps working on browsers

- url: [Sampling demo](https://jshogland.github.io/jsh_pyscript/)

## Random Spatial Sampling Tool

Open [`index.html`](./index.html) in a browser (or serve the repository with a local static web server). Draw a polygon, choose simple random sampling or a randomly offset and rotated systematic grid, and download the points as GeoJSON, a zipped Shapefile, or a GeoPackage. For systematic sampling, the entered point count is a target; the actual count varies as grid points are clipped to the polygon. The map starts with ESRI satellite imagery. Displaying an Esri basemap sends your IP address and requested map-tile coordinates to Esri. Mapping and export libraries are loaded from public CDNs with pinned versions and Subresource Integrity checks, so an internet connection is required. Sampling and file creation happen in the browser.

The browser code is divided by responsibility: `mapping.js` extracts selected raster/vector attributes at sample locations, `sampling.js` generates random and systematic point locations, and `app.js` connects those operations to the interface and map.

### Local raster and vector attributes

Use **Load raster or vector dataset** to add a local GeoTIFF, GeoJSON, zipped Shapefile, or GeoPackage to the map. GeoTIFFs need an EPSG coordinate system; vectors must contain Polygon or MultiPolygon features in WGS 84 (EPSG:4326). When loading a GeoPackage for map attributes, choose one or more polygon tables; each selected table is added as a separate layer. Adding a raster preserves the current map view. Expand a raster in the map layer control to access its transparency slider and color-ramp selector (Grayscale, Viridis, Plasma, Inferno, Magma, Cividis, Turbo, Terrain, or Blue-Red). Use **Show legends** on the map to toggle legends for visible added layers; raster legends show the selected color ramp and the current preview range, while vector legends show the polygon style. Raster previews refresh after map movement and zoom, progressively increasing detail as fewer source tiles are visible; large areas are downsampled to keep memory use bounded. Sample values are read from the full-resolution source raster. Each sample receives every raster band's value from its containing pixel, or the properties of the first vector polygon containing it. Samples outside a raster or vector feature receive null values for that dataset. Exported attribute names use `r1_` or `v1_` prefixes and are limited to 10 characters so they fit Shapefile field-name limits.

Choose **Hilbert attribute sample** to generate systematic candidate locations inside the drawn polygon and read attributes from selected raster and vector layers at those locations. The attributes are normalized to 16-bit values (categorical values are ranked deterministically), converted to multidimensional Hilbert distances, sorted, and sampled at regular intervals with a random start. The optional **Include x/y coordinates** setting adds longitude and latitude as two more Hilbert dimensions; if no raster or vector layers are selected in the map, coordinates are included automatically. Coordinates are included in downloads either way. The candidate target is 100 times the requested sample size, capped at 100,000; polygon clipping can make the actual candidate count vary. The returned count matches the requested number when enough valid candidates are available. Exports include the extracted attributes, `hilbert_d` distance, and `x`/`y` coordinates in longitude/latitude, alongside the normal point geometry and metadata. Open **Methods & references** in the app for the methods overview and citations for simple random sampling, systematic sampling, and the Hilbert curve.



