import { GoogleGenAI } from '@google/genai';

export interface SalesInputRecord {
  productName: string;
  quantitySold: number;
  sellingPrice: number;
  date: string;
  totalRevenue: number;
  isSample?: boolean;
}

export interface ExpenseInputRecord {
  expenseCategory: string;
  amount: number;
  date: string;
  description?: string;
  isSample?: boolean;
}

export interface InventoryInputRecord {
  productName: string;
  availableStock: number;
  minimumStockLevel: number;
  reorderQuantity: number;
  productCategory: string;
  isSample?: boolean;
}

export interface ProductInputRecord {
  id: string;
  businessId: string;
  businessName: string;
  name: string;
  category: string;
  price: number;
  stockQuantity: number;
  availability: string;
}

export interface SearchEventInput {
  id?: string;
  searchKeyword: string;
  normalizedKeyword?: string;
  category?: string;
  location?: string;
  resultsCount: number;
  matchedProductIds?: string[];
  matchedProductNames?: string[];
  sessionHash: string;
  searchedDate: string;
}

export interface ViewEventInput {
  id?: string;
  productId: string;
  productName: string;
  category: string;
  businessId: string;
  businessName: string;
  sessionHash: string;
  source?: string;
  viewedDate: string;
}

export interface ContactEventInput {
  id?: string;
  productId: string;
  productName: string;
  businessId: string;
  sessionHash: string;
  actionType?: string;
  actionDate: string;
}

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function linearRegression(points: { x: number; y: number }[]): { slope: number; intercept: number; r2: number } {
  const n = points.length;
  if (n < 2) {
    return { slope: 0, intercept: points[0]?.y ?? 0, r2: 0 };
  }
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (const p of points) {
    sumX += p.x;
    sumY += p.y;
    sumXY += p.x * p.y;
    sumXX += p.x * p.x;
  }
  const denom = n * sumXX - sumX * sumX;
  const slope = denom === 0 ? 0 : (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / n;

  const meanY = sumY / n;
  let ssTot = 0;
  let ssRes = 0;
  for (const p of points) {
    const pred = slope * p.x + intercept;
    ssTot += (p.y - meanY) ** 2;
    ssRes += (p.y - pred) ** 2;
  }
  const r2 = ssTot === 0 ? 1 : Math.max(0, 1 - ssRes / ssTot);
  return { slope, intercept, r2 };
}

function normalizeDateKey(raw: string): string {
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return (raw || '').slice(0, 10);
  return parsed.toISOString().slice(0, 10);
}

function getWeekKey(dateStr: string): string {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  const tmp = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = tmp.getUTCDay() || 7;
  tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((tmp.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${tmp.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function isWithinRange(dateStr: string, startDate?: string, endDate?: string): boolean {
  const normalized = normalizeDateKey(dateStr);
  if (!normalized) return false;
  if (startDate && normalized < startDate) return false;
  if (endDate && normalized > endDate) return false;
  return true;
}

export function computeSalesMetrics(sales: SalesInputRecord[], expenses: ExpenseInputRecord[]) {
  const totalUnitsSold = sales.reduce((acc, s) => acc + (Number(s.quantitySold) || 0), 0);
  const totalRevenue = sales.reduce((acc, s) => acc + (Number(s.totalRevenue) || Number(s.quantitySold) * Number(s.sellingPrice) || 0), 0);
  const totalExpenses = expenses.reduce((acc, e) => acc + (Number(e.amount) || 0), 0);
  const netProfit = totalRevenue - totalExpenses;
  const profitMarginPct = totalRevenue > 0 ? Number(((netProfit / totalRevenue) * 100).toFixed(1)) : 0;

  const productMap = new Map<string, { productName: string; unitsSold: number; revenue: number; transactions: number }>();
  const dailyMap = new Map<string, { date: string; unitsSold: number; revenue: number }>();
  const weeklyMap = new Map<string, { period: string; unitsSold: number; revenue: number }>();
  const monthlyMap = new Map<string, { period: string; unitsSold: number; revenue: number }>();

  for (const s of sales) {
    const units = Number(s.quantitySold) || 0;
    const rev = Number(s.totalRevenue) || units * (Number(s.sellingPrice) || 0);
    const dateKey = normalizeDateKey(s.date);
    const weekKey = getWeekKey(dateKey);
    const monthKey = dateKey.slice(0, 7);

    const p = productMap.get(s.productName) ?? { productName: s.productName, unitsSold: 0, revenue: 0, transactions: 0 };
    p.unitsSold += units;
    p.revenue += rev;
    p.transactions += 1;
    productMap.set(s.productName, p);

    const d = dailyMap.get(dateKey) ?? { date: dateKey, unitsSold: 0, revenue: 0 };
    d.unitsSold += units;
    d.revenue += rev;
    dailyMap.set(dateKey, d);

    const w = weeklyMap.get(weekKey) ?? { period: weekKey, unitsSold: 0, revenue: 0 };
    w.unitsSold += units;
    w.revenue += rev;
    weeklyMap.set(weekKey, w);

    const m = monthlyMap.get(monthKey) ?? { period: monthKey, unitsSold: 0, revenue: 0 };
    m.unitsSold += units;
    m.revenue += rev;
    monthlyMap.set(monthKey, m);
  }

  const bestSellingProducts = Array.from(productMap.values())
    .sort((a, b) => b.revenue - a.revenue)
    .map((p) => ({
      ...p,
      revenue: Number(p.revenue.toFixed(2)),
    }));

  const dailySeries = Array.from(dailyMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => ({ ...d, revenue: Number(d.revenue.toFixed(2)) }));

  const weeklySeries = Array.from(weeklyMap.values())
    .sort((a, b) => a.period.localeCompare(b.period))
    .map((w) => ({ ...w, revenue: Number(w.revenue.toFixed(2)) }));

  const monthlySeries = Array.from(monthlyMap.values())
    .sort((a, b) => a.period.localeCompare(b.period))
    .map((m) => ({ ...m, revenue: Number(m.revenue.toFixed(2)) }));

  const expenseByCategory = new Map<string, number>();
  for (const e of expenses) {
    expenseByCategory.set(e.expenseCategory, (expenseByCategory.get(e.expenseCategory) ?? 0) + (Number(e.amount) || 0));
  }

  return {
    recordCount: sales.length,
    distinctDates: dailySeries.length,
    hasSampleData: sales.some((s) => s.isSample) || expenses.some((e) => e.isSample),
    sufficientData: sales.length >= 3 && dailySeries.length >= 2,
    totalUnitsSold,
    totalRevenue: Number(totalRevenue.toFixed(2)),
    totalExpenses: Number(totalExpenses.toFixed(2)),
    netProfit: Number(netProfit.toFixed(2)),
    profitMarginPct,
    bestSellingProducts,
    dailySeries,
    weeklySeries,
    monthlySeries,
    expenseBreakdown: Array.from(expenseByCategory.entries()).map(([category, amount]) => ({
      category,
      amount: Number(amount.toFixed(2)),
    })),
  };
}

export function computeDemandForecast(sales: SalesInputRecord[]) {
  const dailyMap = new Map<string, number>();
  const productDaily = new Map<string, Map<string, number>>();

  for (const s of sales) {
    const dateKey = normalizeDateKey(s.date);
    const qty = Number(s.quantitySold) || 0;
    dailyMap.set(dateKey, (dailyMap.get(dateKey) ?? 0) + qty);

    if (!productDaily.has(s.productName)) {
      productDaily.set(s.productName, new Map<string, number>());
    }
    const pMap = productDaily.get(s.productName)!;
    pMap.set(dateKey, (pMap.get(dateKey) ?? 0) + qty);
  }

  const sortedDates = Array.from(dailyMap.keys()).sort();
  if (sortedDates.length < 3) {
    return {
      sufficientData: false,
      message: `At least 3 distinct dated sales entries are required for time-series demand forecasting (currently ${sortedDates.length} date(s) recorded).`,
      historicalPoints: sortedDates.map((d) => ({ date: d, actualUnits: dailyMap.get(d) ?? 0, predictedUnits: null })),
      forecastPoints: [],
      productForecasts: [],
    };
  }

  const regInput = sortedDates.map((d, idx) => ({ x: idx, y: dailyMap.get(d) ?? 0 }));
  const { slope, intercept, r2 } = linearRegression(regInput);

  const historicalPoints = sortedDates.map((d, idx) => ({
    date: d,
    actualUnits: dailyMap.get(d) ?? 0,
    predictedUnits: Math.max(0, Number((slope * idx + intercept).toFixed(1))),
  }));

  const lastDate = new Date(sortedDates[sortedDates.length - 1]);
  const forecastPoints: { date: string; actualUnits: null; predictedUnits: number }[] = [];
  for (let i = 1; i <= 7; i++) {
    const nextDate = new Date(lastDate.getTime() + i * 86400000);
    const idx = sortedDates.length - 1 + i;
    const predicted = Math.max(0, Math.round(slope * idx + intercept));
    forecastPoints.push({
      date: nextDate.toISOString().slice(0, 10),
      actualUnits: null,
      predictedUnits: predicted,
    });
  }

  const productForecasts = Array.from(productDaily.entries()).map(([productName, pMap]) => {
    const pDates = Array.from(pMap.keys()).sort();
    const totalUnits = Array.from(pMap.values()).reduce((a, b) => a + b, 0);
    if (pDates.length < 2) {
      return {
        productName,
        historicalDays: pDates.length,
        avgDailyUnits: Number((totalUnits / Math.max(1, pDates.length)).toFixed(1)),
        next7DayDemand: Math.round(totalUnits * (7 / Math.max(1, pDates.length))),
        trendDirection: 'insufficient_history' as const,
        slope: 0,
      };
    }
    const pts = pDates.map((d, i) => ({ x: i, y: pMap.get(d) ?? 0 }));
    const pReg = linearRegression(pts);
    let next7 = 0;
    for (let i = 1; i <= 7; i++) {
      next7 += Math.max(0, pReg.slope * (pDates.length - 1 + i) + pReg.intercept);
    }
    const trendDirection = pReg.slope > 0.15 ? 'rising' : pReg.slope < -0.15 ? 'declining' : 'steady';
    return {
      productName,
      historicalDays: pDates.length,
      avgDailyUnits: Number((totalUnits / pDates.length).toFixed(1)),
      next7DayDemand: Math.round(next7),
      trendDirection,
      slope: Number(pReg.slope.toFixed(2)),
    };
  });

  return {
    sufficientData: true,
    slope: Number(slope.toFixed(2)),
    r2: Number(r2.toFixed(2)),
    overallTrend: slope > 0.2 ? 'Growing' : slope < -0.2 ? 'Declining' : 'Stable',
    historicalPoints,
    forecastPoints,
    combinedSeries: [...historicalPoints, ...forecastPoints],
    productForecasts: productForecasts.sort((a, b) => b.next7DayDemand - a.next7DayDemand),
  };
}

export function computeInventoryInsights(inventory: InventoryInputRecord[], sales: SalesInputRecord[]) {
  if (inventory.length === 0) {
    return {
      sufficientData: false,
      message: 'No inventory records found. Add inventory items or upload an inventory CSV to generate stock insights.',
      lowStockItems: [],
      outOfStockItems: [],
      slowMovingItems: [],
      healthyItems: [],
      totalSkus: 0,
      totalUnitsInStock: 0,
    };
  }

  const salesVelocity = new Map<string, number>();
  for (const s of sales) {
    salesVelocity.set(s.productName.toLowerCase(), (salesVelocity.get(s.productName.toLowerCase()) ?? 0) + (Number(s.quantitySold) || 0));
  }

  const outOfStockItems: (InventoryInputRecord & { soldUnits: number })[] = [];
  const lowStockItems: (InventoryInputRecord & { soldUnits: number })[] = [];
  const slowMovingItems: (InventoryInputRecord & { soldUnits: number })[] = [];
  const healthyItems: (InventoryInputRecord & { soldUnits: number })[] = [];

  for (const item of inventory) {
    const soldUnits = salesVelocity.get(item.productName.toLowerCase()) ?? 0;
    const enriched = { ...item, soldUnits };
    if (item.availableStock <= 0) {
      outOfStockItems.push(enriched);
    } else if (item.availableStock <= item.minimumStockLevel) {
      lowStockItems.push(enriched);
    } else if (soldUnits <= 2 && item.availableStock > item.minimumStockLevel * 2) {
      slowMovingItems.push(enriched);
    } else {
      healthyItems.push(enriched);
    }
  }

  return {
    sufficientData: true,
    totalSkus: inventory.length,
    totalUnitsInStock: inventory.reduce((acc, i) => acc + (Number(i.availableStock) || 0), 0),
    outOfStockItems,
    lowStockItems,
    slowMovingItems,
    healthyItems,
  };
}

export interface DemandProductMetric {
  productId: string;
  productName: string;
  businessName: string;
  category: string;
  price: number;
  availability: string;
  availableStock: number;
  searchCount: number;
  viewCount: number;
  contactCount: number;
  uniqueInterestedCustomers: number;
  unitsSold: number;
  salesRevenue: number;
  recentSearches: number;
  previousSearches: number;
  trendDeltaPct: number;
  demandTrend: 'rising' | 'declining' | 'steady' | 'new';
  demandStatus: string;
  score: number;
}

export function computeCustomerDemandAnalytics(params: {
  products: ProductInputRecord[];
  searchEvents: SearchEventInput[];
  viewEvents: ViewEventInput[];
  contactEvents: ContactEventInput[];
  salesRecords: SalesInputRecord[];
  inventoryRecords: InventoryInputRecord[];
  startDate?: string;
  endDate?: string;
}) {
  const {
    products,
    searchEvents,
    viewEvents,
    contactEvents,
    salesRecords,
    inventoryRecords,
    startDate,
    endDate,
  } = params;

  const filteredSearches = searchEvents.filter((e) => isWithinRange(e.searchedDate, startDate, endDate));
  const filteredViews = viewEvents.filter((e) => isWithinRange(e.viewedDate, startDate, endDate));
  const filteredContacts = contactEvents.filter((e) => isWithinRange(e.actionDate, startDate, endDate));
  const filteredSales = salesRecords.filter((s) => isWithinRange(s.date, startDate, endDate));

  // Determine split midpoint for trend velocity (rising vs declining)
  const allDates = [
    ...filteredSearches.map((s) => normalizeDateKey(s.searchedDate)),
    ...filteredViews.map((v) => normalizeDateKey(v.viewedDate)),
  ]
    .filter(Boolean)
    .sort();
  const minD = startDate || allDates[0] || new Date().toISOString().slice(0, 10);
  const maxD = endDate || allDates[allDates.length - 1] || new Date().toISOString().slice(0, 10);
  const midMs = (new Date(minD).getTime() + new Date(maxD).getTime()) / 2;
  const midDate = Number.isFinite(midMs) ? new Date(midMs).toISOString().slice(0, 10) : maxD;

  interface MutableProdAgg {
    productId: string;
    productName: string;
    businessName: string;
    category: string;
    price: number;
    availability: string;
    availableStock: number;
    searchCount: number;
    viewCount: number;
    contactCount: number;
    sessions: Set<string>;
    unitsSold: number;
    salesRevenue: number;
    recentSearches: number;
    previousSearches: number;
  }

  const productAgg = new Map<string, MutableProdAgg>();
  const inventoryMap = new Map<string, number>();
  for (const inv of inventoryRecords) {
    inventoryMap.set(inv.productName.trim().toLowerCase(), Number(inv.availableStock) || 0);
  }

  for (const p of products) {
    const invStock = inventoryMap.get(p.name.trim().toLowerCase());
    productAgg.set(p.id, {
      productId: p.id,
      productName: p.name,
      businessName: p.businessName,
      category: p.category,
      price: Number(p.price) || 0,
      availability: p.availability || 'In Stock',
      availableStock: invStock !== undefined ? invStock : Number(p.stockQuantity) || 0,
      searchCount: 0,
      viewCount: 0,
      contactCount: 0,
      sessions: new Set<string>(),
      unitsSold: 0,
      salesRevenue: 0,
      recentSearches: 0,
      previousSearches: 0,
    });
  }

  const byLowerName = new Map<string, string>();
  for (const p of products) {
    byLowerName.set(p.name.trim().toLowerCase(), p.id);
  }

  const dailyMap = new Map<string, { date: string; searches: number; views: number; contacts: number }>();
  const weeklyMap = new Map<string, { period: string; searches: number; views: number; contacts: number }>();
  const monthlyMap = new Map<string, { period: string; searches: number; views: number; contacts: number }>();
  const keywordMap = new Map<string, { keyword: string; searchCount: number; sessions: Set<string>; resultsSum: number }>();
  const allUniqueSessions = new Set<string>();

  const touchTimeBuckets = (dateRaw: string, field: 'searches' | 'views' | 'contacts') => {
    const dKey = normalizeDateKey(dateRaw);
    if (!dKey) return;
    const wKey = getWeekKey(dKey);
    const mKey = dKey.slice(0, 7);

    const d = dailyMap.get(dKey) ?? { date: dKey, searches: 0, views: 0, contacts: 0 };
    d[field] += 1;
    dailyMap.set(dKey, d);

    const w = weeklyMap.get(wKey) ?? { period: wKey, searches: 0, views: 0, contacts: 0 };
    w[field] += 1;
    weeklyMap.set(wKey, w);

    const m = monthlyMap.get(mKey) ?? { period: mKey, searches: 0, views: 0, contacts: 0 };
    m[field] += 1;
    monthlyMap.set(mKey, m);
  };

  for (const s of filteredSearches) {
    allUniqueSessions.add(s.sessionHash);
    const dKey = normalizeDateKey(s.searchedDate);
    touchTimeBuckets(dKey, 'searches');

    const kw = (s.normalizedKeyword || s.searchKeyword || '').trim().toLowerCase();
    if (kw) {
      const kEntry = keywordMap.get(kw) ?? {
        keyword: s.searchKeyword.trim(),
        searchCount: 0,
        sessions: new Set<string>(),
        resultsSum: 0,
      };
      kEntry.searchCount += 1;
      kEntry.sessions.add(s.sessionHash);
      kEntry.resultsSum += Number(s.resultsCount) || 0;
      keywordMap.set(kw, kEntry);
    }

    const matchedIds = Array.isArray(s.matchedProductIds) ? s.matchedProductIds : [];
    const seenForEvent = new Set<string>();
    for (const pid of matchedIds) {
      const agg = productAgg.get(pid);
      if (agg && !seenForEvent.has(pid)) {
        seenForEvent.add(pid);
        agg.searchCount += 1;
        agg.sessions.add(s.sessionHash);
        if (dKey >= midDate) {
          agg.recentSearches += 1;
        } else {
          agg.previousSearches += 1;
        }
      }
    }
  }

  for (const v of filteredViews) {
    allUniqueSessions.add(v.sessionHash);
    touchTimeBuckets(v.viewedDate, 'views');
    const targetId = productAgg.has(v.productId) ? v.productId : byLowerName.get(v.productName.trim().toLowerCase());
    if (targetId && productAgg.has(targetId)) {
      const agg = productAgg.get(targetId)!;
      agg.viewCount += 1;
      agg.sessions.add(v.sessionHash);
    }
  }

  for (const c of filteredContacts) {
    allUniqueSessions.add(c.sessionHash);
    touchTimeBuckets(c.actionDate, 'contacts');
    const targetId = productAgg.has(c.productId) ? c.productId : byLowerName.get(c.productName.trim().toLowerCase());
    if (targetId && productAgg.has(targetId)) {
      const agg = productAgg.get(targetId)!;
      agg.contactCount += 1;
      agg.sessions.add(c.sessionHash);
    }
  }

  for (const sale of filteredSales) {
    const targetId = byLowerName.get(sale.productName.trim().toLowerCase());
    const qty = Number(sale.quantitySold) || 0;
    const rev = Number(sale.totalRevenue) || qty * (Number(sale.sellingPrice) || 0);
    if (targetId && productAgg.has(targetId)) {
      const agg = productAgg.get(targetId)!;
      agg.unitsSold += qty;
      agg.salesRevenue += rev;
    } else {
      const syntheticId = `sales_only_${sale.productName.trim().toLowerCase()}`;
      const existing = productAgg.get(syntheticId) ?? {
        productId: syntheticId,
        productName: sale.productName,
        businessName: 'Recorded Sales',
        category: 'Sales Log',
        price: Number(sale.sellingPrice) || 0,
        availability: 'In Stock',
        availableStock: inventoryMap.get(sale.productName.trim().toLowerCase()) ?? 0,
        searchCount: 0,
        viewCount: 0,
        contactCount: 0,
        sessions: new Set<string>(),
        unitsSold: 0,
        salesRevenue: 0,
        recentSearches: 0,
        previousSearches: 0,
      };
      existing.unitsSold += qty;
      existing.salesRevenue += rev;
      productAgg.set(syntheticId, existing);
    }
  }

  const productMetrics: DemandProductMetric[] = Array.from(productAgg.values()).map((agg) => {
    let trendDeltaPct = 0;
    let demandTrend: DemandProductMetric['demandTrend'] = 'steady';

    if (agg.searchCount === 0 && agg.viewCount === 0) {
      demandTrend = 'steady';
    } else if (agg.previousSearches === 0 && agg.recentSearches > 0) {
      trendDeltaPct = 100;
      demandTrend = agg.searchCount >= 2 ? 'rising' : 'new';
    } else if (agg.previousSearches > 0) {
      trendDeltaPct = Math.round(((agg.recentSearches - agg.previousSearches) / agg.previousSearches) * 100);
      if (trendDeltaPct >= 20) demandTrend = 'rising';
      else if (trendDeltaPct <= -20) demandTrend = 'declining';
      else demandTrend = 'steady';
    }

    let demandStatus = 'Aligned';
    if (agg.searchCount >= 2 && agg.availableStock <= 3) {
      demandStatus = 'High Demand · Low Stock';
    } else if (agg.searchCount >= 2 && agg.unitsSold <= 1) {
      demandStatus = 'High Search · Low Sales';
    } else if (demandTrend === 'rising') {
      demandStatus = 'Rising Customer Interest';
    } else if (demandTrend === 'declining') {
      demandStatus = 'Declining Demand';
    } else if (agg.unitsSold > 0 && agg.searchCount === 0 && agg.viewCount === 0) {
      demandStatus = 'Offline / Direct Sales';
    }

    const score = agg.searchCount * 3 + agg.viewCount * 2 + agg.contactCount * 4 + agg.unitsSold;

    return {
      productId: agg.productId,
      productName: agg.productName,
      businessName: agg.businessName,
      category: agg.category,
      price: Number(agg.price.toFixed(2)),
      availability: agg.availability,
      availableStock: agg.availableStock,
      searchCount: agg.searchCount,
      viewCount: agg.viewCount,
      contactCount: agg.contactCount,
      uniqueInterestedCustomers: agg.sessions.size,
      unitsSold: agg.unitsSold,
      salesRevenue: Number(agg.salesRevenue.toFixed(2)),
      recentSearches: agg.recentSearches,
      previousSearches: agg.previousSearches,
      trendDeltaPct,
      demandTrend,
      demandStatus,
      score,
    };
  });

  const mostSearched = [...productMetrics]
    .filter((p) => p.searchCount > 0)
    .sort((a, b) => b.searchCount - a.searchCount || b.viewCount - a.viewCount)
    .slice(0, 10);

  const mostViewed = [...productMetrics]
    .filter((p) => p.viewCount > 0)
    .sort((a, b) => b.viewCount - a.viewCount || b.searchCount - a.searchCount)
    .slice(0, 10);

  const mostContacted = [...productMetrics]
    .filter((p) => p.contactCount > 0)
    .sort((a, b) => b.contactCount - a.contactCount)
    .slice(0, 10);

  const increasingDemand = [...productMetrics]
    .filter((p) => p.demandTrend === 'rising' || p.demandTrend === 'new')
    .sort((a, b) => b.trendDeltaPct - a.trendDeltaPct || b.searchCount - a.searchCount)
    .slice(0, 10);

  const decliningDemand = [...productMetrics]
    .filter((p) => p.demandTrend === 'declining')
    .sort((a, b) => a.trendDeltaPct - b.trendDeltaPct)
    .slice(0, 10);

  const highSearchLowSales = [...productMetrics]
    .filter((p) => (p.searchCount >= 2 || p.viewCount >= 3) && (p.unitsSold <= 2 || p.searchCount > p.unitsSold * 2))
    .sort((a, b) => b.searchCount + b.viewCount - (a.searchCount + a.viewCount))
    .slice(0, 10);

  const whatCustomersWant = [...productMetrics]
    .filter((p) => p.searchCount > 0 || p.viewCount > 0 || p.contactCount > 0 || p.unitsSold > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 15);

  const topKeywords = Array.from(keywordMap.values())
    .map((k) => ({
      keyword: k.keyword,
      searchCount: k.searchCount,
      uniqueCustomers: k.sessions.size,
      avgResults: Number((k.resultsSum / Math.max(1, k.searchCount)).toFixed(1)),
      unmetDemand: k.resultsSum === 0,
    }))
    .sort((a, b) => b.searchCount - a.searchCount)
    .slice(0, 15);

  const dailySearchTrends = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));
  const weeklySearchTrends = Array.from(weeklyMap.values()).sort((a, b) => a.period.localeCompare(b.period));
  const monthlySearchTrends = Array.from(monthlyMap.values()).sort((a, b) => a.period.localeCompare(b.period));

  const searchComparisonChart = [...productMetrics]
    .filter((p) => p.searchCount > 0 || p.viewCount > 0 || p.unitsSold > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map((p) => ({
      productName: p.productName.length > 20 ? `${p.productName.slice(0, 18)}…` : p.productName,
      fullName: p.productName,
      searches: p.searchCount,
      views: p.viewCount,
      contacts: p.contactCount,
      unitsSold: p.unitsSold,
    }));

  const demandVsSalesInsights: string[] = [];
  if (filteredSearches.length === 0 && filteredViews.length === 0 && filteredContacts.length === 0) {
    demandVsSalesInsights.push(
      'No customer search, view, or contact events have been recorded in this date window yet. Once customers search and inspect products in the Customer Dashboard, real demand trends appear here automatically.',
    );
  } else {
    if (mostSearched[0]) {
      demandVsSalesInsights.push(
        `Top searched item: "${mostSearched[0].productName}" (${mostSearched[0].searchCount} searches, ${mostSearched[0].uniqueInterestedCustomers} unique customer session(s), ${mostSearched[0].unitsSold} unit(s) sold).`,
      );
    }
    if (highSearchLowSales.length > 0) {
      const topGap = highSearchLowSales[0];
      demandVsSalesInsights.push(
        `Demand-to-Sales gap on "${topGap.productName}": ${topGap.searchCount} searches and ${topGap.viewCount} views vs ${topGap.unitsSold} unit(s) sold — check INR pricing, stock availability (${topGap.availableStock} left), or product photos.`,
      );
    }
    const unmet = topKeywords.filter((k) => k.unmetDemand);
    if (unmet.length > 0) {
      demandVsSalesInsights.push(
        `Unmet search keywords detected (${unmet.map((u) => `"${u.keyword}"`).slice(0, 3).join(', ')}): customers searched for items with zero active inventory matches.`,
      );
    }
  }

  return {
    summary: {
      totalSearches: filteredSearches.length,
      totalViews: filteredViews.length,
      totalContacts: filteredContacts.length,
      uniqueCustomerSessions: allUniqueSessions.size,
      trackedProductsCount: products.length,
      insufficientData: filteredSearches.length === 0 && filteredViews.length === 0 && filteredContacts.length === 0,
      message:
        filteredSearches.length === 0 && filteredViews.length === 0 && filteredContacts.length === 0
          ? 'No customer search or product view activity recorded yet for this period.'
          : 'Computed from verified customer search, product view, contact, and sales records.',
    },
    mostSearched,
    mostViewed,
    mostContacted,
    increasingDemand,
    decliningDemand,
    highSearchLowSales,
    whatCustomersWant,
    topKeywords,
    searchComparisonChart,
    dailySearchTrends,
    weeklySearchTrends,
    monthlySearchTrends,
    demandVsSalesInsights,
  };
}

export async function generateGeminiNarrative(
  analysisType: 'sales-analysis' | 'demand-forecast' | 'inventory-insights' | 'customer-demand' | 'business-recommendations',
  businessName: string,
  metricsPayload: unknown,
) {
  const ai = getAiClient();
  const prompt = `Analyze the following real quantitative business metrics for "${businessName}" for the "${analysisType}" report.
All monetary figures are strictly in Indian Rupees (INR, ₹) using the Indian numbering system (for example ₹1,25,000). Never use dollars ($ or USD).
Base every statement strictly on the numbers provided. Do not invent fake metrics or extrapolate beyond the provided dataset.
Data:
${JSON.stringify(metricsPayload)}`;

  const interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    input: prompt,
    system_instruction:
      'You are BizTwin AI, a concise, factual business intelligence analyst for Indian businesses. Always format currency in Indian Rupees (₹, INR) using Indian numbering format. Always cite exact figures from the provided JSON metrics. Keep customer search demand separate from completed sales unless explicitly comparing them. Return structured JSON only.',
    generation_config: { thinking_level: 'low' },
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          executiveSummary: { type: 'string' },
          keyFindings: {
            type: 'array',
            items: { type: 'string' },
          },
          recommendations: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                priority: { type: 'string' },
                action: { type: 'string' },
                rationale: { type: 'string' },
              },
              required: ['title', 'priority', 'action', 'rationale'],
            },
          },
        },
        required: ['executiveSummary', 'keyFindings', 'recommendations'],
      },
    },
  });

  const text = interaction.output_text?.trim();
  if (!text) {
    throw new Error('BizTwin AI returned an empty response.');
  }
  return JSON.parse(text);
}
