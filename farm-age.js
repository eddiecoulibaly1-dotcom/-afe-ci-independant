(function (root) {
  "use strict";
  // Calendar-date arithmetic: YYYY-MM-DD is interpreted in the farm's local calendar,
  // never via UTC parsing (which can shift the date in West Africa and other zones).
  function parseLocalDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const parts = value.split("-").map(Number);
    // setFullYear avoids Date's special 1900 offset for numeric years 0–99.
    const date = new Date(0);
    date.setHours(12, 0, 0, 0);
    date.setFullYear(parts[0], parts[1] - 1, parts[2]);
    if (date.getFullYear() !== parts[0] || date.getMonth() !== parts[1] - 1 || date.getDate() !== parts[2]) return null;
    return date;
  }
  function ageOn(hatchDate, todayDate) {
    const hatch = parseLocalDate(hatchDate);
    const today = parseLocalDate(todayDate);
    if (!hatch || !today) return { status: "invalid", days: null, weeks: null, remainderDays: null };
    const ordinal = date => {
      const utc = new Date(0);
      utc.setUTCHours(0, 0, 0, 0);
      utc.setUTCFullYear(date.getFullYear(), date.getMonth(), date.getDate());
      return utc.getTime() / 86400000;
    };
    const days = ordinal(today) - ordinal(hatch);
    if (days < 0) return { status: "future", days: null, weeks: null, remainderDays: null };
    return { status: "ok", days, weeks: Math.floor(days / 7), remainderDays: days % 7 };
  }
  function localToday(now) {
    const d = now || new Date();
    return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"),
      String(d.getDate()).padStart(2, "0")].join("-");
  }
  function format(result) {
    if (result.status === "future") return "Date d’éclosion future à vérifier";
    if (result.status !== "ok") return "Âge indisponible — date d’éclosion à renseigner";
    return result.days + " j · " + result.weeks + " sem. + " + result.remainderDays + " j";
  }
  function migrateData(data) {
    const source = data && typeof data === "object" ? data : {};
    const lots = Array.isArray(source.lots) ? source.lots.map(lot => {
      const item = lot && typeof lot === "object" ? { ...lot } : {};
      if (!item.birthDate && typeof item.hatchDate === "string") item.birthDate = item.hatchDate;
      return item;
    }) : [];
    return { ...source, lots, schemaVersion: Math.max(2, Number(source.schemaVersion) || 0) };
  }
  const api = Object.freeze({ parseLocalDate, ageOn, localToday, format, migrateData });
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.AfeLotAge = api;
})(typeof window !== "undefined" ? window : null);
