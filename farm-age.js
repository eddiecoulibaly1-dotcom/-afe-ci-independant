/* AFE-CI Ferme & Boutique — calcul d'âge basé exclusivement sur l'éclosion.
 * CommonJS + navigateur; aucune dépendance et aucune écriture de stockage.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.AFEFarmAge = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const DATA_VERSION = 2;
  const DAY_MS = 86400000;

  function calendarDayNumber(year, month, day) {
    const date = new Date(0);
    date.setUTCHours(0, 0, 0, 0);
    date.setUTCFullYear(year, month - 1, day);
    return Math.floor(date.getTime() / DAY_MS);
  }

  function parseLocalDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(0);
    date.setHours(12, 0, 0, 0);
    date.setFullYear(year, month - 1, day);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
    return { year, month, day, dayNumber: calendarDayNumber(year, month, day) };
  }

  function localDateString(date) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
    const pad = n => String(n).padStart(2, "0");
    return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate());
  }

  function calculateAge(hatchDate, todayDate) {
    const hatch = parseLocalDate(hatchDate);
    const today = parseLocalDate(todayDate || localDateString(new Date()));
    if (!hatch) return { status: "missing_or_invalid", days: null, weeks: null, remainingDays: null, label: "Âge indisponible" };
    if (!today) return { status: "invalid_today", days: null, weeks: null, remainingDays: null, label: "Date du jour invalide" };
    if (hatch.dayNumber > today.dayNumber) return { status: "future", days: null, weeks: null, remainingDays: null, label: "Date d’éclosion future" };
    const days = today.dayNumber - hatch.dayNumber;
    const weeks = Math.floor(days / 7);
    const remainingDays = days % 7;
    return { status: "ok", days, weeks, remainingDays, label: days + " jour(s) · " + weeks + " semaine(s) + " + remainingDays + " jour(s)" };
  }

  function migrateFarmData(input) {
    const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
    const lots = Array.isArray(source.lots) ? source.lots.map(lot => {
      if (!lot || typeof lot !== "object" || Array.isArray(lot)) return lot;
      const next = { ...lot };
      if (typeof next.hatchDate !== "string") next.hatchDate = "";
      return next;
    }) : [];
    return { ...source, lots, schemaVersion: Math.max(DATA_VERSION, Number(source.schemaVersion) || 0) };
  }

  function normalizeImportedFarmData(input) {
    return migrateFarmData(input);
  }

  return { DATA_VERSION, parseLocalDate, localDateString, calculateAge, migrateFarmData, normalizeImportedFarmData };
});
