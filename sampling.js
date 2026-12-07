(function () {
  "use strict";

  function create(options) {
    const pointInPolygon = options.pointInPolygon;
    const yieldToBrowser = options.yieldToBrowser;

    function createSampleFeature(longitude, latitude, sampleId, design) {
      return {
        type: "Feature",
        geometry: { type: "Point", coordinates: [longitude, latitude] },
        properties: {
          sample_id: sampleId,
          latitude: Number(latitude.toFixed(7)),
          longitude: Number(longitude.toFixed(7)),
          design: design
        }
      };
    }

    async function createRandomSamples(count, bounds, coordinates, onProgress) {
      const points = [];
      const attemptLimit = Math.min(5000000, Math.max(50000, count * 2000));
      let attempts = 0;
      while (points.length < count && attempts < attemptLimit) {
        const batchEnd = Math.min(attemptLimit, attempts + 1000);
        while (attempts < batchEnd && points.length < count) {
          attempts += 1;
          const longitude = bounds.west + Math.random() * (bounds.east - bounds.west);
          const latitude = bounds.south + Math.random() * (bounds.north - bounds.south);
          if (pointInPolygon([longitude, latitude], coordinates)) {
            points.push(createSampleFeature(longitude, latitude, points.length + 1, "random"));
          }
        }
        onProgress(points.length / count);
        if (points.length < count) await yieldToBrowser();
      }
      if (points.length !== count) {
        throw new Error("Could only place " + points.length.toLocaleString() + " of " + count.toLocaleString() +
          " points within the attempt limit. Try a larger polygon or a smaller sample size.");
      }
      return points;
    }

    function projectToMeters(coordinate) {
      const radius = 6378137;
      const maxLatitude = 85.05112878;
      const longitude = coordinate[0] * Math.PI / 180;
      const latitude = Math.max(-maxLatitude, Math.min(maxLatitude, coordinate[1])) * Math.PI / 180;
      return [
        radius * longitude,
        radius * Math.log(Math.tan(Math.PI / 4 + latitude / 2))
      ];
    }

    function ringArea(ring) {
      let area = 0;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
        area += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
      }
      return Math.abs(area / 2);
    }

    async function createSystematicSamples(target, coordinates, onProgress) {
      const projectedRings = coordinates.map(function (ring) {
        return ring.map(projectToMeters);
      });
      const area = ringArea(projectedRings[0]) - projectedRings.slice(1).reduce(function (sum, ring) {
        return sum + ringArea(ring);
      }, 0);
      if (!Number.isFinite(area) || area <= 0) {
        throw new Error("Could not calculate the polygon area. Redraw the polygon and try again.");
      }

      const spacing = Math.sqrt(area / target);
      const angle = Math.random() * Math.PI * 2;
      const cosine = Math.cos(angle);
      const sine = Math.sin(angle);
      const rotatedRings = projectedRings.map(function (ring) {
        return ring.map(function (point) {
          return [
            point[0] * cosine + point[1] * sine,
            -point[0] * sine + point[1] * cosine
          ];
        });
      });
      const vertices = rotatedRings.reduce(function (all, ring) {
        return all.concat(ring);
      }, []);
      const minU = Math.min.apply(null, vertices.map(function (point) { return point[0]; }));
      const maxU = Math.max.apply(null, vertices.map(function (point) { return point[0]; }));
      const minV = Math.min.apply(null, vertices.map(function (point) { return point[1]; }));
      const maxV = Math.max.apply(null, vertices.map(function (point) { return point[1]; }));
      const startU = Math.floor(minU / spacing);
      const endU = Math.ceil(maxU / spacing);
      const startV = Math.floor(minV / spacing);
      const endV = Math.ceil(maxV / spacing);
      const candidateLimit = Math.min(2000000, Math.max(50000, target * 500));
      const points = [];
      const offsetU = Math.random();
      const offsetV = Math.random();
      let candidates = 0;
      const estimatedCandidates = Math.max(1, (endU - startU + 1) * (endV - startV + 1));

      for (let column = startU; column <= endU; column += 1) {
        const u = (column + offsetU) * spacing;
        if (u < minU || u > maxU) continue;
        for (let row = startV; row <= endV; row += 1) {
          const v = (row + offsetV) * spacing;
          if (v < minV || v > maxV) continue;
          candidates += 1;
          if (candidates > candidateLimit) {
            throw new Error("This polygon needs too many grid checks. Try a smaller target or a simpler polygon.");
          }
          const x = u * cosine - v * sine;
          const y = u * sine + v * cosine;
          const longitude = x / 6378137 * 180 / Math.PI;
          const latitude = (2 * Math.atan(Math.exp(y / 6378137)) - Math.PI / 2) * 180 / Math.PI;
          if (pointInPolygon([longitude, latitude], coordinates)) {
            points.push(createSampleFeature(longitude, latitude, points.length + 1, "systematic"));
          }
          if (candidates % 1000 === 0) {
            onProgress(Math.min(0.99, candidates / estimatedCandidates));
            await yieldToBrowser();
          }
        }
      }

      if (!points.length) {
        throw new Error("This randomized grid placed no points inside the polygon. Generate again or increase the target.");
      }
      onProgress(1);
      return points;
    }

    return {
      createRandomSamples: createRandomSamples,
      createSystematicSamples: createSystematicSamples
    };
  }

  window.FieldSampleSampling = { create: create };
}());
