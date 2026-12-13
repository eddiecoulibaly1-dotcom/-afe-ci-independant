(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.AfeCiFarmCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const SCHEMA_VERSION = 6;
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
      // Keep both historical field names during the additive migration.
      // birthDate is the UI's canonical field; hatchDate remains interoperable
      // with older exports and the previous schema-3 prototype.
      const birth = typeof next.birthDate === "string" ? next.birthDate : "";
      const hatch = typeof next.hatchDate === "string" ? next.hatchDate : "";
      if (!birth && hatch) next.birthDate = hatch;
      else if (typeof next.birthDate !== "string") next.birthDate = "";
      if (!hatch && next.birthDate) next.hatchDate = next.birthDate;
      else if (typeof next.hatchDate !== "string") next.hatchDate = "";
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

  function sumAmounts(records, predicate) {
    return (Array.isArray(records) ? records : []).reduce(function (sum, item) {
      if (!item || typeof item !== "object" || (predicate && !predicate(item))) return sum;
      const amount = Number(item.amount);
      return Number.isFinite(amount) && amount > 0 ? sum + amount : sum;
    }, 0);
  }
  function calculateFarmDashboard(data, todayKey) {
    const source = data && typeof data === "object" ? data : {};
    const lots = Array.isArray(source.lots) ? source.lots : [];
    const feeds = Array.isArray(source.feeds) ? source.feeds : [];
    const orders = Array.isArray(source.orders) ? source.orders : [];
    const health = Array.isArray(source.health) ? source.health : [];
    const finance = Array.isArray(source.finance) ? source.finance : [];
    const animals = lots.reduce((sum, lot) => sum + (Number.isSafeInteger(Number(lot && lot.current)) && Number(lot.current) > 0 ? Number(lot.current) : 0), 0);
    const openOrders = orders.filter(order => order && !["Livrée", "Annulée"].includes(order.status || "Reçue")).length;
    const feedKg = feeds.reduce((sum, feed) => sum + (Number.isFinite(Number(feed && feed.qty)) && Number(feed.qty) > 0 ? Number(feed.qty) : 0), 0);
    const income = sumAmounts(finance, item => item.type === "Recette");
    const expenses = sumAmounts(finance, item => item.type === "Dépense");
    const overdueHealth = health.filter(event => event && event.nextDate && parseDateKey(event.nextDate) && parseDateKey(event.nextDate).dayNumber < (parseDateKey(todayKey || localDateKey()) || {}).dayNumber).length;
    const bySpecies = {};
    lots.forEach(lot => {
      if (!lot || typeof lot !== "object") return;
      const species = String(lot.species || lot.type || lot.name || "Non précisé");
      const count = Number.isSafeInteger(Number(lot.current)) && Number(lot.current) > 0 ? Number(lot.current) : 0;
      const currentCount = Object.prototype.hasOwnProperty.call(bySpecies, species) ? bySpecies[species] : 0;
      Object.defineProperty(bySpecies, species, { value: currentCount + count, enumerable: true, configurable: true, writable: true });
    });
    return { animals, openOrders, feedKg: Math.round(feedKg * 100) / 100, income, expenses, cashNet: income - expenses, overdueHealth, lotCount: lots.length, bySpecies };
  }
  function forecastLotReadiness(lot, todayKey, horizonDays) {
    if (!lot || typeof lot !== "object") return { status: "missing_lot" };
    const ageTarget = Number(lot.saleAgeDays);
    if (!Number.isSafeInteger(ageTarget) || ageTarget < 0) return { status: "missing_target_age" };
    const age = calculateAge(lot.birthDate, todayKey);
    if (age.status !== "valid") return { status: age.status, ageDays: null, daysUntilReady: null, readyDate: "" };
    const daysUntilReady = Math.max(0, ageTarget - age.days);
    const readyDate = addDaysToDateKey(todayKey || localDateKey(), daysUntilReady);
    const horizon = horizonDays === undefined ? 30 : horizonDays;
    return { status: "valid", ageDays: age.days, targetAgeDays: ageTarget, daysUntilReady, readyDate, withinHorizon: daysUntilReady <= horizon, current: Number(lot.current) || 0 };
  }
  function listHealthSchedule(events, todayKey) {
    const reference = parseDateKey(todayKey || localDateKey());
    if (!reference) return [];
    return (Array.isArray(events) ? events : []).filter(event => event && parseDateKey(event.nextDate))
      .map(event => {
        const date = parseDateKey(event.nextDate);
        const delta = date.dayNumber - reference.dayNumber;
        return { id: event.id || "", lotId: event.lotId || "", lot: event.lot || "", type: event.type || "Intervention", nextDate: event.nextDate, daysRemaining: delta, status: delta < 0 ? "overdue" : delta === 0 ? "due" : "upcoming" };
      }).sort((a,b) => a.daysRemaining - b.daysRemaining);
  }
  function calculateLotUnitCost(costs, liveAnimals) {
    const count = Number(liveAnimals);
    if (!Number.isSafeInteger(count) || count <= 0) return { status: "invalid_live_count", totalCost: 0, costPerAnimal: null };
    const categories = {};
    let totalCost = 0;
    (Array.isArray(costs) ? costs : []).forEach(item => {
      if (!item || typeof item !== "object") return;
      const amount = Number(item.amount);
      if (!Number.isFinite(amount) || amount < 0) return;
      const category = String(item.category || "Autres");
      const currentCategoryTotal = Object.prototype.hasOwnProperty.call(categories, category) ? categories[category] : 0;
      Object.defineProperty(categories, category, { value: currentCategoryTotal + amount, enumerable: true, configurable: true, writable: true });
      totalCost += amount;
    });
    return { status: "valid", totalCost, costPerAnimal: totalCost / count, liveAnimals: count, categories };
  }
  function calculateGrowthMetrics(weights, targetWeight) {
    const records = (Array.isArray(weights) ? weights : []).filter(item => item && parseDateKey(item.date) && Number.isFinite(Number(item.weightKg)) && Number(item.weightKg) > 0)
      .slice().sort((a,b) => parseDateKey(a.date).dayNumber - parseDateKey(b.date).dayNumber);
    if (!records.length) return { status: "no_weight_data", latestWeightKg: null, averageDailyGainKg: null, targetGapKg: null };
    const first = records[0], last = records[records.length - 1];
    const elapsed = parseDateKey(last.date).dayNumber - parseDateKey(first.date).dayNumber;
    const gain = Number(last.weightKg) - Number(first.weightKg);
    const target = Number(targetWeight);
    return { status: "valid", latestWeightKg: Number(last.weightKg), firstWeightKg: Number(first.weightKg), averageDailyGainKg: elapsed > 0 ? Math.round((gain / elapsed + Number.EPSILON) * 1000) / 1000 : null, targetWeightKg: Number.isFinite(target) && target > 0 ? target : null, targetGapKg: Number.isFinite(target) && target > 0 ? target - Number(last.weightKg) : null, daysBetween: elapsed, records: records.length };
  }
  function forecastCashflow(finance, orders, days, todayKey) {
    const reference = parseDateKey(todayKey || localDateKey());
    if (!reference) return { status: "invalid_reference_date" };
    const horizon = days === undefined ? 30 : days;
    if (!Number.isSafeInteger(horizon) || horizon < 1 || horizon > 365) return { status: "invalid_horizon" };
    const entries = Array.isArray(finance) ? finance : [];
    const isRecorded = function (item) {
      const date = parseDateKey(item && item.date);
      // Legacy undated entries remain part of the recorded ledger; future-dated
      // expenses are forecasts and must not reduce the actual cash position.
      return !date || date.dayNumber <= reference.dayNumber;
    };
    const income = sumAmounts(entries, item => item.type === "Recette" && isRecorded(item));
    const expenses = sumAmounts(entries, item => item.type === "Dépense" && isRecorded(item));
    const openOrders = (Array.isArray(orders) ? orders : []).filter(order =>
      order && !["Annulée", "Livrée"].includes(order.status)
    );
    // Partial sales live in the finance ledger (saleTotal/balanceDue), not in
    // the separate web-order collection. Include them in receivables too.
    const saleEntries = entries.filter(item =>
      item && item.type === "Recette" && item.saleTotal !== undefined
    );
    const balanceOf = item => {
      const due = Number(item && item.balanceDue);
      return Number.isFinite(due) && due > 0 ? due : 0;
    };
    const receivables = openOrders.reduce((sum, order) => sum + balanceOf(order), 0) +
      saleEntries.reduce((sum, sale) => sum + balanceOf(sale), 0);
    const datedExpenses = entries.filter(item => {
      if (!item || item.type !== "Dépense") return false;
      const date = parseDateKey(item.date);
      return date && date.dayNumber > reference.dayNumber && date.dayNumber <= reference.dayNumber + horizon;
    }).reduce((sum, item) => sum + Math.max(0, Number(item.amount) || 0), 0);
    const isDueWithinHorizon = item => {
      const date = parseDateKey(item && item.expectedPaymentDate);
      return date && date.dayNumber >= reference.dayNumber && date.dayNumber <= reference.dayNumber + horizon;
    };
    const projectedOrderReceipts = openOrders.filter(isDueWithinHorizon)
      .reduce((sum, order) => sum + balanceOf(order), 0);
    const projectedSaleReceipts = saleEntries.filter(isDueWithinHorizon)
      .reduce((sum, sale) => sum + balanceOf(sale), 0);
    const projectedReceipts = projectedOrderReceipts + projectedSaleReceipts;
    return {
      status: "valid",
      horizonDays: horizon,
      recordedIncome: income,
      recordedExpenses: expenses,
      recordedNet: income - expenses,
      receivables,
      projectedReceipts,
      plannedExpenses: datedExpenses,
      projectedNet: income - expenses + projectedReceipts - datedExpenses
    };
  }
  function isIsolatedPreviewHost(hostname, search) {
    const host = typeof hostname === "string" ? hostname.toLowerCase() : "";
    const query = typeof search === "string" ? search : "";
    const explicitPreviewAliases = new Set([
      "afe-ci-ferme-boutique-preview.vercel.app",
      "afe-ci-ferme-boutique-preview-eddiecoulibaly1-dotcom.vercel.app",
      "afe-ci-independant-dpkm-r22v9f2dr-eddiecoulibaly1-dotcom.vercel.app"
    ]);
    const productionHosts = new Set([
      "afe-ci-independant-fqcav3k2z-eddiecoulibaly1-dotcom.vercel.app"
    ]);
    const isFarmDeploymentPreview = host.endsWith("-eddiecoulibaly1-dotcom.vercel.app") &&
      host.startsWith("afe-ci-independant-") && !productionHosts.has(host);
    const isLegacyPreview = host.endsWith(".vercel.app") && host.startsWith("afe-ci-ferme-boutique-preview-");
    return !productionHosts.has(host) && (
      explicitPreviewAliases.has(host) || isFarmDeploymentPreview || isLegacyPreview ||
      new URLSearchParams(query).get("afe-ci-preview") === "1"
    );
  }
  return { SCHEMA_VERSION, isIsolatedPreviewHost, calculateFarmDashboard, forecastLotReadiness, listHealthSchedule, calculateLotUnitCost, calculateGrowthMetrics, forecastCashflow, parseDateKey, localDateKey, addDaysToDateKey, calculateAge, calculateAgeDetailed, validateEggCollection, validateHealthEvent, validateFeedReceipt, calculateFeedForecast, recommendedFeedType, findFeedForLot, migrateFarmData, prepareFarmBackup, applyFeedConsumption, applyMortalityToLot, applyOrderTransition };
});