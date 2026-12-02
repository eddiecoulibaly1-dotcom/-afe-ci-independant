(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.AfeCiFarmCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const SCHEMA_VERSION = 2;
  const DAY_MS = 86400000;
  const COLLECTIONS = ["products", "orders", "lots", "feeds", "health", "finance", "consumptions", "eggs"];
  function parseDateKey(value) {
    if (typeof value !== "string") return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return null;
    const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
    const date = new Date(0);
    date.setUTCHours(0, 0, 0, 0);
    date.setUTCFullYear(year, month - 1, day);
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    return { year, month, day, dayNumber: date.getTime() / DAY_MS };
  }
  function localDateKey(date) {
    const value = date === undefined ? new Date() : date;
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) return "";
    return String(value.getFullYear()).padStart(4, "0") + "-" +
      String(value.getMonth() + 1).padStart(2, "0") + "-" +
      String(value.getDate()).padStart(2, "0");
  }
  function addDaysToDateKey(dateKey, days) {
    const parsed = parseDateKey(dateKey);
    if (!parsed || !Number.isSafeInteger(days)) return "";
    return new Date((parsed.dayNumber + days) * DAY_MS).toISOString().slice(0, 10);
  }

  function calculateAge(birthDate, todayKey) {
    if (birthDate === undefined || birthDate === null || String(birthDate).trim() === "") {
      return { status: "missing", days: null, weeks: null, remainingDays: null };
    }
    const birth = parseDateKey(birthDate);
    if (!birth) return { status: "invalid", days: null, weeks: null, remainingDays: null };
    const reference = parseDateKey(todayKey === undefined ? localDateKey() : todayKey);
    if (!reference) return { status: "invalid_reference_date", days: null, weeks: null, remainingDays: null };
    const days = reference.dayNumber - birth.dayNumber;
    if (days < 0) return { status: "future", days: null, weeks: null, remainingDays: null };
    return { status: "valid", days, weeks: Math.floor(days / 7), remainingDays: days % 7 };
  }
  function validateEggCollection(date, quantity, todayKey) {
    const collection = parseDateKey(date);
    if (!collection) return { status: "invalid_date", date: null, quantity: null };
    const reference = parseDateKey(todayKey === undefined ? localDateKey() : todayKey);
    if (!reference) return { status: "invalid_reference_date", date: null, quantity: null };
    if (collection.dayNumber > reference.dayNumber) {
      return { status: "future_date", date: null, quantity: null };
    }
    const count = Number(quantity);
    if ((typeof quantity === "string" && quantity.trim() === "") || !Number.isSafeInteger(count) || count < 0) {
      return { status: "invalid_quantity", date: null, quantity: null };
    }
    return { status: "valid", date, quantity: count };
  }
  function cloneJson(value) { return JSON.parse(JSON.stringify(value)); }
  function migrateFarmData(input, defaults) {
    const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
    const incomingVersion = Number(source.schemaVersion || 1);
    if (Number.isFinite(incomingVersion) && incomingVersion > SCHEMA_VERSION) throw new RangeError("BACKUP_VERSION_NOT_SUPPORTED");
    const base = defaults && typeof defaults === "object" ? cloneJson(defaults) : {};
    const migrated = Object.assign(base, source);
    for (const key of COLLECTIONS) {
      if (!Array.isArray(source[key])) migrated[key] = Array.isArray(base[key]) ? cloneJson(base[key]) : [];
    }
    migrated.lots = migrated.lots.map(function (lot) {
      if (!lot || typeof lot !== "object" || Array.isArray(lot)) return lot;
      const next = Object.assign({}, lot);
      if (typeof next.birthDate !== "string") next.birthDate = "";
      return next;
    });
    migrated.feeds = migrated.feeds.map(function (feed) {
      if (!feed || typeof feed !== "object" || Array.isArray(feed)) return feed;
      return Object.assign({ feedType: "Non précisé" }, feed);
    });
    migrated.schemaVersion = SCHEMA_VERSION;
    return migrated;
  }
  function prepareFarmBackup(data, exportedAt) {
    const source = data && typeof data === "object" && !Array.isArray(data) ? data : {};
    return Object.assign({}, source, { schemaVersion: SCHEMA_VERSION, exportedAt: exportedAt || new Date().toISOString() });
  }
  function applyFeedConsumption(feed, quantity) {
    if (!feed || typeof feed !== "object") throw new TypeError("FEED_NOT_FOUND");
    const stock = Number(feed.qty), consumed = Number(quantity);
    if (!Number.isFinite(stock) || stock < 0) throw new RangeError("INVALID_FEED_STOCK");
    if (!Number.isFinite(consumed) || consumed <= 0) throw new RangeError("INVALID_CONSUMPTION");
    if (consumed > stock + 1e-9) throw new RangeError("INSUFFICIENT_STOCK");
    const remaining = Math.round((stock - consumed + Number.EPSILON) * 100) / 100;
    feed.qty = remaining < 0 && remaining > -1e-9 ? 0 : remaining;
    return feed.qty;
  }
  function applyMortalityToLot(lot, count) {
    if (!lot || typeof lot !== "object") throw new TypeError("LOT_NOT_FOUND");
    const current = Number(lot.current), deaths = Number(count);
    if (!Number.isSafeInteger(current) || current < 0) throw new RangeError("INVALID_LOT_COUNT");
    if (!Number.isSafeInteger(deaths) || deaths <= 0) throw new RangeError("INVALID_MORTALITY_COUNT");
    if (deaths > current) throw new RangeError("MORTALITY_EXCEEDS_AVAILABLE");
    lot.current = current - deaths;
    return lot.current;
  }
  return { SCHEMA_VERSION, parseDateKey, localDateKey, addDaysToDateKey, calculateAge, validateEggCollection, migrateFarmData, prepareFarmBackup, applyFeedConsumption, applyMortalityToLot };
});