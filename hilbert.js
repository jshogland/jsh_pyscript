(function () {
  "use strict";

  const coordinateBits = 16;
  const maximumCoordinate = (1 << coordinateBits) - 1;

  function hilbertDistance(coordinates) {
    const dimensions = coordinates.length;
    const axes = coordinates.slice();
    const highestBit = 1 << (coordinateBits - 1);

    for (let mask = highestBit; mask > 1; mask >>= 1) {
      const lowerBits = mask - 1;
      for (let dimension = dimensions - 1; dimension >= 0; dimension -= 1) {
        if (axes[dimension] & mask) {
          axes[0] ^= lowerBits;
        } else {
          const exchange = (axes[0] ^ axes[dimension]) & lowerBits;
          axes[0] ^= exchange;
          axes[dimension] ^= exchange;
        }
      }
    }

    for (let dimension = 1; dimension < dimensions; dimension += 1) {
      axes[dimension] ^= axes[dimension - 1];
    }
    let reflection = 0;
    for (let mask = highestBit; mask > 1; mask >>= 1) {
      if (axes[dimensions - 1] & mask) reflection ^= mask - 1;
    }
    for (let dimension = 0; dimension < dimensions; dimension += 1) {
      axes[dimension] ^= reflection;
    }

    let distance = 0n;
    for (let bit = coordinateBits - 1; bit >= 0; bit -= 1) {
      for (let dimension = 0; dimension < dimensions; dimension += 1) {
        distance = (distance << 1n) | BigInt((axes[dimension] >> bit) & 1);
      }
    }
    return distance;
  }

  function normalizeAttribute(candidates, propertyName) {
    const values = candidates.map(function (candidate) {
      return candidate.properties[propertyName];
    });
    const validValues = values.filter(function (value) {
      return value !== null && value !== undefined;
    });
    if (!validValues.length) return null;

    const numeric = validValues.every(function (value) {
      return typeof value === "number" && Number.isFinite(value);
    });
    if (numeric) {
      let minimum = Infinity;
      let maximum = -Infinity;
      validValues.forEach(function (value) {
        minimum = Math.min(minimum, value);
        maximum = Math.max(maximum, value);
      });
      const range = maximum - minimum;
      const normalizedValues = new Uint16Array(values.length);
      values.forEach(function (value, index) {
        if (value === null || value === undefined) return 0;
        const normalized = range === 0 ? 0.5 : (value - minimum) / range;
        normalizedValues[index] = 1 + Math.round(normalized * (maximumCoordinate - 1));
      });
      return normalizedValues;
    }

    const categories = Array.from(new Set(validValues.map(String))).sort();
    const categoryCodes = new Map();
    categories.forEach(function (category, index) {
      const normalized = categories.length === 1 ? 0.5 : index / (categories.length - 1);
      categoryCodes.set(category, 1 + Math.round(normalized * (maximumCoordinate - 1)));
    });
    const normalizedValues = new Uint16Array(values.length);
    values.forEach(function (value, index) {
      normalizedValues[index] = value === null || value === undefined ? 0 : categoryCodes.get(String(value));
    });
    return normalizedValues;
  }

  async function createSystematicSample(candidates, target, propertyNames, onProgress, yieldToBrowser) {
    if (!Array.isArray(candidates) || candidates.length < target) {
      throw new Error("Not enough candidate locations to create the requested Hilbert sample.");
    }

    const dimensions = propertyNames.map(function (propertyName) {
      return normalizeAttribute(candidates, propertyName);
    }).filter(Boolean);
    if (!dimensions.length) {
      throw new Error("The loaded datasets have no valid attributes at candidate locations.");
    }

    const ranked = new Array(candidates.length);
    const updateInterval = Math.max(1, Math.floor(candidates.length / 100));
    for (let index = 0; index < candidates.length; index += 1) {
      const coordinates = dimensions.map(function (dimension) {
        return dimension[index];
      });
      const distance = hilbertDistance(coordinates);
      const candidate = candidates[index];
      candidate.properties.hilbert_d = distance.toString();
      ranked[index] = { distance: distance, feature: candidate };
      if ((index + 1) % updateInterval === 0 || index + 1 === candidates.length) {
        onProgress((index + 1) / candidates.length);
        await yieldToBrowser();
      }
    }

    ranked.sort(function (left, right) {
      return left.distance < right.distance ? -1 : left.distance > right.distance ? 1 : 0;
    });
    const interval = ranked.length / target;
    const start = Math.random() * interval;
    const selected = new Array(target);
    for (let index = 0; index < target; index += 1) {
      const feature = ranked[Math.floor(start + index * interval)].feature;
      const longitude = feature.geometry.coordinates[0];
      const latitude = feature.geometry.coordinates[1];
      feature.properties.sample_id = index + 1;
      feature.properties.design = "hilbert";
      feature.properties.longitude = Number(longitude.toFixed(7));
      feature.properties.latitude = Number(latitude.toFixed(7));
      feature.properties.x = feature.properties.longitude;
      feature.properties.y = feature.properties.latitude;
      selected[index] = feature;
    }
    onProgress(1);
    return selected;
  }

  window.HilbertSampling = {
    createSystematicSample: createSystematicSample
  };
}());
