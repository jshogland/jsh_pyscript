# Random Sampler

Uses Jscript and PyScript to build apps working on browsers

- url: [Sampling demo](https://jshogland.github.io/jsh_pyscript/)

## Random Spatial Sampling Tool

Open [`index.html`](./index.html) in a browser (or serve the repository with a local static web server). Draw a polygon, choose simple random sampling or a randomly offset and rotated systematic grid, and download the points as GeoJSON, a zipped Shapefile, or a GeoPackage. For systematic sampling, the entered point count is a target; the actual count varies as grid points are clipped to the polygon. Use the map layer control to switch between satellite imagery, a street map, or no basemap. Map tiles and mapping/export libraries are loaded from public CDNs, so an internet connection is required. Sampling and file creation happen in the browser; no user data is uploaded.



