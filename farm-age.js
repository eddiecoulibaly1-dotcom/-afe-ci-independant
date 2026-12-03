(function (root) {
  "use strict";
  // Calendar-date arithmetic: YYYY-MM-DD is interpreted in the farm's local calendar,
  // never via UTC parsing (which can shift the date in West Africa and other zones).
  function parseLocalDate(value) {
    if (typeof value !== "string" || !/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) return null;
    const parts = value.split("-").map(Number);
    const date = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0, 0);
    if (date.getFullYear() !== parts[0] || date.getMonth() !== parts[1] - 1 || date.getDate() !== parts[2]) return null;
    return date;
  }
  function ageOn(hatchDate, todayDate) {
    const hatch = parseLocalDate(hatchDate);
    const today = parseLocalDate(todayDate);
    if (!hatch || !today) return { status: "invalid", days: null, weeks: null, remainderDays: null };
    const days = Math.round((Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) -
      Date.UTC(hatch.getFullYear(), hatch.getMonth(), hatch.getDate())) / 86400000);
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
  const api = Object.freeze({ parseLocalDate, ageOn, localToday, format });
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.AfeLotAge = api;
})(typeof window !== "undefined" ? window : null);
