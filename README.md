# Random Sampler

Uses Jscript and PyScript to build apps working on browsers

- url: [Sampling demo](https://jshogland.github.io/jsh_pyscript/)

## Random Spatial Sampling Tool

Open [`index.html`](./index.html) in a browser (or serve the repository with a local static web server). Draw a polygon, choose simple random sampling or a randomly offset and rotated systematic grid, and download the points as GeoJSON, a zipped Shapefile, or a GeoPackage. For systematic sampling, the entered point count is a target; the actual count varies as grid points are clipped to the polygon. Use the map layer control to switch between satellite imagery, a street map, or no basemap. Map tiles and mapping/export libraries are loaded from public CDNs, so an internet connection is required. Sampling and file creation happen in the browser.

### Local raster and vector attributes

Use **Load raster or vector dataset** to add a local GeoTIFF, GeoJSON, zipped Shapefile, or GeoPackage to the map. GeoTIFFs need an EPSG coordinate system; vectors must contain Polygon or MultiPolygon features in WGS 84 (EPSG:4326). Adding a raster preserves the current map view. Expand a raster in the map layer control to access its transparency slider and color-ramp selector (Grayscale, Viridis, Plasma, Inferno, Magma, Cividis, Turbo, Terrain, or Blue-Red). Use **Show legends** on the map to toggle legends for visible added layers; raster legends show the selected color ramp and the current preview range, while vector legends show the polygon style. Raster previews refresh after map movement and zoom, progressively increasing detail as fewer source tiles are visible; large areas are downsampled to keep memory use bounded. Sample values are read from the full-resolution source raster. Each sample receives every raster band's value from its containing pixel, or the properties of the first vector polygon containing it. Samples outside a raster or vector feature receive null values for that dataset. Exported attribute names use `r1_` or `v1_` prefixes and are limited to 10 characters so they fit Shapefile field-name limits.



