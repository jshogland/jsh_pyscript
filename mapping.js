(function () {
  "use strict";

  function create(options) {
    const pointInPolygon = options.pointInPolygon;
    const yieldToBrowser = options.yieldToBrowser;
    const getDatasets = options.getDatasets;

    function datasetPropertyName(dataset, fieldName) {
      return dataset.attributeKeyMap[fieldName];
    }

    function attributeValue(value) {
      if (value === undefined) return null;
      if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
        return value;
      }
      return JSON.stringify(value);
    }

    function matchingVectorFeature(dataset, longitude, latitude) {
      return dataset.features.find(function (feature) {
        const bounds = feature.bounds;
        if (longitude < bounds.west || longitude > bounds.east ||
            latitude < bounds.south || latitude > bounds.north) return false;
        if (feature.geometry.type === "Polygon") {
          return pointInPolygon([longitude, latitude], feature.geometry.coordinates);
        }
        return feature.geometry.coordinates.some(function (polygon) {
          return pointInPolygon([longitude, latitude], polygon);
        });
      });
    }

    async function rasterValuesAt(dataset, longitude, latitude) {
      const projected = window.proj4("EPSG:4326", dataset.projection, [longitude, latitude]);
      const image = dataset.image;
      const origin = image.getOrigin();
      const resolution = image.getResolution();
      const pixelX = Math.floor((projected[0] - origin[0]) / resolution[0]);
      const pixelY = Math.floor((projected[1] - origin[1]) / resolution[1]);
      if (pixelX < 0 || pixelX >= image.getWidth() || pixelY < 0 || pixelY >= image.getHeight()) {
        return dataset.bands.map(function () { return null; });
      }
      const rasters = await image.readRasters({
        window: [pixelX, pixelY, pixelX + 1, pixelY + 1],
        samples: dataset.bands.map(function (_band, index) { return index; }),
        interleave: false
      });
      return rasters.map(function (band) {
        const value = Number(band[0]);
        return !Number.isFinite(value) ||
          (dataset.noData !== null && dataset.noData !== undefined && value === Number(dataset.noData))
          ? null
          : value;
      });
    }

    async function attributeLocalDatasets(features, onProgress, datasets) {
      let completed = 0;
      const total = features.length;
      const datasetsToSample = datasets || getDatasets();
      const yieldInterval = Math.max(10, Math.ceil(total / 200));
      for (let featureIndex = 0; featureIndex < features.length; featureIndex += 1) {
        const feature = features[featureIndex];
        const longitude = feature.geometry.coordinates[0];
        const latitude = feature.geometry.coordinates[1];
        for (let datasetIndex = 0; datasetIndex < datasetsToSample.length; datasetIndex += 1) {
          const dataset = datasetsToSample[datasetIndex];
          if (dataset.kind === "raster") {
            const values = await rasterValuesAt(dataset, longitude, latitude);
            dataset.bands.forEach(function (band, index) {
              feature.properties[datasetPropertyName(dataset, band)] = values[index];
            });
          } else {
            const match = matchingVectorFeature(dataset, longitude, latitude);
            dataset.attributeNames.forEach(function (fieldName) {
              feature.properties[datasetPropertyName(dataset, fieldName)] = match
                ? attributeValue(match.properties[fieldName])
                : null;
            });
          }
        }
        completed += 1;
        if (completed % Math.max(1, Math.ceil(total / 100)) === 0 || completed === total) {
          onProgress(completed / total);
        }
        if (completed % yieldInterval === 0) await yieldToBrowser();
      }
    }

    return {
      attributeLocalDatasets: attributeLocalDatasets,
      datasetPropertyName: datasetPropertyName
    };
  }

  window.FieldSampleMapping = { create: create };
}());
