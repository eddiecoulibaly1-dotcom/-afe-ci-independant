(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.AfeCiFarmCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const SCHEMA_VERSION = 5;
  const DAY_MS = 86400000;
  const COLLECTIONS = ["products", "orders", "lots", "feeds", "health", "finance", "consumptions", "feedReceipts", "eggs", "customers", "reminders"];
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
  function addCalendarMonths(dateKey, months) {
    const parsed = parseDateKey(dateKey);
    if (!parsed || !Number.isSafeInteger(months)) return "";
    const monthIndex = parsed.year * 12 + (parsed.month - 1) + months;
    const year = Math.floor(monthIndex / 12);
    const month = monthIndex - year * 12 + 1;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const day = Math.min(parsed.day, lastDay);
    return String(year).padStart(4, "0") + "-" + String(month).padStart(2, "0") + "-" + String(day).padStart(2, "0");
  }
  function calculateAgeDetailed(birthDate, todayKey) {
    const age = calculateAge(birthDate, todayKey);
    if (age.status !== "valid") {
      return Object.assign({}, age, { years: null, months: null, daysRemainder: null });
    }
    const birth = parseDateKey(birthDate);
    const reference = parseDateKey(todayKey === undefined ? localDateKey() : todayKey);
    let totalMonths = (reference.year - birth.year) * 12 + reference.month - birth.month;
    let anniversary = parseDateKey(addCalendarMonths(birthDate, totalMonths));
    if (!anniversary || anniversary.dayNumber > reference.dayNumber) {
      totalMonths -= 1;
      anniversary = parseDateKey(addCalendarMonths(birthDate, totalMonths));
    }
    const daysRemainder = reference.dayNumber - anniversary.dayNumber;
    return {
      status: "valid",
      days: age.days,
      weeks: age.weeks,
      remainingDays: age.remainingDays,
      years: Math.floor(totalMonths / 12),
      months: totalMonths % 12,
      daysRemainder
    };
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
  function validateHealthEvent(type, date, count, todayKey) {
    if (typeof type !== "string" || !type.trim()) return { status: "invalid_type", date: null, count: null };
    const eventDate = parseDateKey(date);
    if (!eventDate) return { status: "invalid_date", date: null, count: null };
    const reference = parseDateKey(todayKey === undefined ? localDateKey() : todayKey);
    if (!reference) return { status: "invalid_reference_date", date: null, count: null };
    if (eventDate.dayNumber > reference.dayNumber) return { status: "future_date", date: null, count: null };
    const quantity = Number(count);
    if ((typeof count === "string" && count.trim() === "") || !Number.isSafeInteger(quantity) || quantity < 0 ||
      (type === "Mortalité" && quantity === 0)) {
      return { status: "invalid_count", date: null, count: null };
    }
    return { status: "valid", date, count: quantity };
  }
  function cloneJson(value) { return JSON.parse(JSON.stringify(value)); }
  function migrateFarmData(input, defaults) {
    const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
    const hasVersion = Object.prototype.hasOwnProperty.call(source, "schemaVersion") && source.schemaVersion !== null && source.schemaVersion !== "";
    const incomingVersion = hasVersion ? Number(source.schemaVersion) : 1;
    if (!Number.isSafeInteger(incomingVersion) || incomingVersion < 1) throw new RangeError("BACKUP_VERSION_INVALID");
    if (incomingVersion > SCHEMA_VERSION) throw new RangeError("BACKUP_VERSION_NOT_SUPPORTED");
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
    migrated.orders = migrated.orders.map(function (order) {
      if (!order || typeof order !== "object" || Array.isArray(order)) return order;
      const next = Object.assign({}, order);
      next.productId = next.productId === undefined || next.productId === null ? "" : String(next.productId);
      return next;
    });
    migrated.eggs = migrated.eggs.map(function (egg) {
      if (!egg || typeof egg !== "object" || Array.isArray(egg)) return egg;
      const next = Object.assign({}, egg);
      next.lotId = next.lotId === undefined || next.lotId === null ? "" : String(next.lotId);
      return next;
    });
    migrated.health = migrated.health.map(function (event) {
      if (!event || typeof event !== "object" || Array.isArray(event)) return event;
      const next = Object.assign({}, event);
      next.lotId = next.lotId === undefined || next.lotId === null ? "" : String(next.lotId);
      return next;
    });
    migrated.schemaVersion = SCHEMA_VERSION;
    return migrated;
  }
  function prepareFarmBackup(data, exportedAt) {
    const source = data && typeof data === "object" && !Array.isArray(data) ? data : {};
    return Object.assign({}, source, { schemaVersion: SCHEMA_VERSION, exportedAt: exportedAt || new Date().toISOString() });
  }
  function validateFeedReceipt(sackCount, kgPerSack) {
    const sacks = Number(sackCount), weight = Number(kgPerSack);
    if ((typeof sackCount === "string" && sackCount.trim() === "") ||
        (typeof kgPerSack === "string" && kgPerSack.trim() === "") ||
        !Number.isSafeInteger(sacks) || sacks <= 0 || !Number.isFinite(weight) || weight <= 0) {
      return { status: "invalid_quantity", sacks: null, kgPerSack: null, quantity: null };
    }
    const quantity = Math.round((sacks * weight + Number.EPSILON) * 100) / 100;
    if (!Number.isFinite(quantity) || quantity <= 0) {
      return { status: "invalid_quantity", sacks: null, kgPerSack: null, quantity: null };
    }
    return { status: "valid", sacks, kgPerSack: weight, quantity };
  }
  function calculateFeedForecast(feed, consumptions, todayKey, leadDays) {
    const reference = parseDateKey(todayKey === undefined ? localDateKey() : todayKey);
    if (!reference) return { status: "invalid_reference_date" };
    const stock = Number(feed && feed.qty);
    if (!Number.isFinite(stock) || stock < 0) return { status: "invalid_stock" };
    const lead = leadDays === undefined ? 3 : leadDays;
    if (!Number.isSafeInteger(lead) || lead < 0) return { status: "invalid_lead_time" };
    const records = Array.isArray(consumptions) ? consumptions : [];
    const relevant = records.filter(function (entry) {
      if (!entry || typeof entry !== "object") return false;
      const sameFeed = entry.feedId ? String(entry.feedId) === String(feed.id) : String(entry.feed || "") === String(feed.name || "");
      const date = parseDateKey(entry.date);
      const qty = Number(entry.qty);
      return sameFeed && date && date.dayNumber <= reference.dayNumber && date.dayNumber >= reference.dayNumber - 6 && Number.isFinite(qty) && qty > 0;
    });
    const total = relevant.reduce((sum, entry) => sum + Number(entry.qty), 0);
    const firstDay = relevant.reduce((min, entry) => Math.min(min, parseDateKey(entry.date).dayNumber), reference.dayNumber);
    const observedDays = relevant.length ? Math.max(1, Math.min(7, reference.dayNumber - firstDay + 1)) : 0;
    const dailyAverage = observedDays ? total / observedDays : 0;
    if (!dailyAverage) {
      return { status: stock <= 0 ? "empty" : "no_consumption_data", stock, dailyAverage: null, daysRemaining: null, depletionDate: "", orderDate: "", daysUntilOrder: null, observedDays, consumedInWindow: total, leadDays: lead };
    }
    const daysRemaining = stock <= 0 ? 0 : Math.ceil(stock / dailyAverage);
    const currentDateKey = todayKey === undefined ? localDateKey() : todayKey;
    const depletionDate = stock <= 0 ? currentDateKey : addDaysToDateKey(currentDateKey, Math.max(0, daysRemaining - 1));
    const orderDate = depletionDate ? addDaysToDateKey(depletionDate, -lead) : "";
    const orderDay = parseDateKey(orderDate);
    const daysUntilOrder = orderDay ? orderDay.dayNumber - reference.dayNumber : 0;
    return {
      status: stock <= 0 ? "empty" : daysUntilOrder <= 0 ? "order_now" : daysUntilOrder <= lead ? "order_soon" : "ok",
      stock, dailyAverage, daysRemaining, depletionDate, orderDate, daysUntilOrder,
      observedDays, consumedInWindow: total, leadDays: lead
    };
  }
  function recommendedFeedType(lot, todayKey) {
    if (!lot || typeof lot !== "object") return { status: "missing_lot", feedType: "" };
    const role = String(lot.role || "vente").toLowerCase();
    if (role === "reproducteurs" || role === "reproduction") return { status: "valid", feedType: "Ponte", reason: "lot reproducteur" };
    const age = calculateAge(lot.birthDate, todayKey);
    if (age.status === "valid") return age.days <= 30
      ? { status: "valid", feedType: "Démarrage", reason: "âge inférieur ou égal à 30 jours" }
      : { status: "valid", feedType: "Croissance", reason: "âge supérieur à 30 jours" };
    if (role === "poussins") return { status: "valid", feedType: "Démarrage", reason: "lot de poussins — date d’éclosion à renseigner" };
    return { status: "valid", feedType: "Croissance", reason: "lot de vente — âge non renseigné" };
  }
  function findFeedForLot(lot, feeds, todayKey) {
    const recommendation = recommendedFeedType(lot, todayKey);
    if (recommendation.status !== "valid") return Object.assign({}, recommendation, { feed: null });
    const list = Array.isArray(feeds) ? feeds : [];
    const target = recommendation.feedType.toLowerCase();
    const feed = list.find(function (item) {
      const type = String(item && item.feedType || "").toLowerCase();
      return target === "ponte" ? type.indexOf("ponte") === 0 : type === target.toLowerCase();
    }) || null;
    return Object.assign({}, recommendation, { feed });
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
  function applyOrderTransition(order, product, finance, nextStatus, nextPaymentStatus, dateKey, createId) {
    if (!order || typeof order !== "object") throw new TypeError("ORDER_NOT_FOUND");
    const statuses = ["Reçue", "Confirmée", "En préparation", "Prête", "Livrée", "Annulée"];
    const paymentStatuses = ["À vérifier", "Payé", "Refusé", "Remboursé"];
    if (!statuses.includes(nextStatus) || !paymentStatuses.includes(nextPaymentStatus)) throw new RangeError("INVALID_ORDER_TRANSITION");
    if (!parseDateKey(dateKey)) throw new RangeError("INVALID_ORDER_DATE");
    const currentStatus = order.status || "Reçue";
    const currentPayment = order.paymentStatus || "À vérifier";
    if (currentStatus === "Livrée" && nextStatus !== "Livrée") throw new RangeError("DELIVERED_ORDER_IS_FINAL");
    if (currentStatus === "Annulée" && nextStatus !== "Annulée") throw new RangeError("CANCELLED_ORDER_IS_FINAL");
    if (currentPayment === "Payé" && !["Payé", "Remboursé"].includes(nextPaymentStatus)) throw new RangeError("PAID_ORDER_REQUIRES_REFUND");
    if (currentPayment === "Remboursé" && nextPaymentStatus !== "Remboursé") throw new RangeError("REFUNDED_ORDER_IS_FINAL");
    if (nextStatus === "Annulée" && nextPaymentStatus === "Payé") throw new RangeError("CANCELLED_ORDER_CANNOT_BE_PAID");

    const deliverNow = nextStatus === "Livrée" && currentStatus !== "Livrée" && !order.stockDeductedAt;
    const payNow = nextPaymentStatus === "Payé" && currentPayment !== "Payé" && !order.revenueRecordedAt;
    const refundNow = nextPaymentStatus === "Remboursé" && currentPayment !== "Remboursé" && !order.refundRecordedAt;
    const quantity = Number(order.qty);
    const amount = Number(order.total);
    let remainingStock = null;

    if (deliverNow) {
      if (!Number.isSafeInteger(quantity) || quantity <= 0) throw new RangeError("INVALID_ORDER_QUANTITY");
      if (!product || typeof product !== "object") throw new TypeError("ORDER_PRODUCT_NOT_FOUND");
      const stock = Number(product.stock);
      if (!Number.isSafeInteger(stock) || stock < 0) throw new RangeError("INVALID_PRODUCT_STOCK");
      if (quantity > stock) throw new RangeError("INSUFFICIENT_STOCK");
      remainingStock = stock - quantity;
    }
    if (payNow || refundNow) {
      if (!Number.isFinite(amount) || amount <= 0) throw new RangeError("INVALID_ORDER_AMOUNT");
      if (!Array.isArray(finance) || typeof createId !== "function") throw new TypeError("FINANCE_LEDGER_UNAVAILABLE");
    }
    if (refundNow && (currentPayment !== "Payé" || !order.revenueRecordedAt)) {
      throw new RangeError("REFUND_REQUIRES_RECORDED_PAYMENT");
    }

    if (deliverNow) {
      product.stock = remainingStock;
      order.stockDeductedAt = dateKey;
      order.stockDeductedQty = quantity;
    }
    if (payNow) {
      finance.unshift({
        id: createId(), type: "Recette", category: "Vente boutique", amount,
        date: dateKey, note: "Commande " + String(order.id || "") + " — " + String(order.customer || ""),
        orderId: order.id
      });
      order.revenueRecordedAt = dateKey;
    }
    if (refundNow) {
      finance.unshift({
        id: createId(), type: "Dépense", category: "Remboursement client", amount,
        date: dateKey, note: "Remboursement commande " + String(order.id || ""),
        orderId: order.id
      });
      order.refundRecordedAt = dateKey;
    }
    order.status = nextStatus;
    order.paymentStatus = nextPaymentStatus;
    return { stockDeducted: deliverNow, revenueRecorded: payNow, refundRecorded: refundNow };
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
  return { SCHEMA_VERSION, parseDateKey, localDateKey, addDaysToDateKey, calculateAge, calculateAgeDetailed, validateEggCollection, validateHealthEvent, validateFeedReceipt, calculateFeedForecast, recommendedFeedType, findFeedForLot, migrateFarmData, prepareFarmBackup, applyFeedConsumption, applyMortalityToLot, applyOrderTransition };
});