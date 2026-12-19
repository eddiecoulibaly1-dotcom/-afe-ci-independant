(function (root) {
  "use strict";
  function migrate(input, defaults) {
    const source = input && typeof input === "object" ? input : {};
    const clone = value => JSON.parse(JSON.stringify(value));
    const result = { ...clone(defaults), ...source };
    for (const key of ["products", "orders", "lots", "feeds", "health", "finance", "consumptions", "eggs"]) {
      if (!Array.isArray(result[key])) result[key] = [];
    }
    result.feeds = result.feeds.map(feed => ({ ...feed, feedType: feed.feedType || "Non précisé" }));
    result.lots = result.lots.map(lot => ({
      ...lot,
      // Never infer hatching from arrival date or legacy age.
      hatchDate: typeof lot.hatchDate === "string" ? lot.hatchDate : ""
    }));
    result.schemaVersion = Math.max(2, Number(result.schemaVersion) || 0);
    return result;
  }
  const api = Object.freeze({ migrate });
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.AfeFarmMigration = api;
})(typeof window !== "undefined" ? window : null);
