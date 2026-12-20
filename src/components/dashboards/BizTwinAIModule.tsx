import React, { useMemo, useState } from 'react';
import Papa from 'papaparse';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertCircle,
  BarChart3,
  BrainCircuit,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  FileSpreadsheet,
  LayoutDashboard,
  Lightbulb,
  Package,
  PhoneCall,
  Plus,
  Search,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type {
  BusinessProfile,
  ExpenseRecord,
  InventoryRecord,
  Product,
  ProductContactEvent,
  ProductSearchEvent,
  ProductViewEvent,
  SalesRecord,
} from '../../types/index.ts';
import {
  addExpenseRecordsBatch,
  addInventoryRecordsBatch,
  addSalesRecordsBatch,
  saveAiPrediction,
} from '../../services/firestoreService.ts';
import { formatINR, formatINRCompact } from '../../lib/currency.ts';

interface BizTwinAIModuleProps {
  ownerId: string;
  businesses: BusinessProfile[];
  products: Product[];
  salesRecords: SalesRecord[];
  expenseRecords: ExpenseRecord[];
  inventoryRecords: InventoryRecord[];
  searchEvents: ProductSearchEvent[];
  viewEvents: ProductViewEvent[];
  contactEvents: ProductContactEvent[];
  onRefresh: () => Promise<void>;
}

type BizTwinSection = 'overview' | 'sales' | 'demand' | 'suggestions';
type DateWindow = 'today' | '7d' | '30d' | '90d';

interface NarrativeOutput {
  executiveSummary: string;
  keyFindings: string[];
  recommendations: {
    title: string;
    priority: string;
    action: string;
    rationale: string;
  }[];
}

function getStartDateForWindow(windowKey: DateWindow): string {
  const now = new Date();
  const days = windowKey === 'today' ? 0 : windowKey === '7d' ? 6 : windowKey === '30d' ? 29 : 89;
  const start = new Date(now.getTime() - days * 86400000);
  return start.toISOString().slice(0, 10);
}

export function BizTwinAIModule({
  ownerId,
  businesses,
  products,
  salesRecords,
  expenseRecords,
  inventoryRecords,
  searchEvents,
  viewEvents,
  contactEvents,
  onRefresh,
}: BizTwinAIModuleProps) {
  const [selectedBusinessId, setSelectedBusinessId] = useState<string>(businesses[0]?.id ?? '');
  const [section, setSection] = useState<BizTwinSection>('overview');
  const [dateWindow, setDateWindow] = useState<DateWindow>('30d');

  // Compact toggle for manual entry / CSV import so the 4 sections stay clean
  const [dataDrawerOpen, setDataDrawerOpen] = useState(false);
  const [dataEntryTab, setDataEntryTab] = useState<'sales' | 'expenses' | 'inventory'>('sales');
  const [saleForm, setSaleForm] = useState({
    productName: '',
    quantitySold: '1',
    sellingPrice: '350',
    date: new Date().toISOString().slice(0, 10),
  });
  const [expenseForm, setExpenseForm] = useState({
    expenseCategory: 'Supplies',
    amount: '1500',
    date: new Date().toISOString().slice(0, 10),
    description: '',
  });
  const [inventoryForm, setInventoryForm] = useState({
    productName: '',
    availableStock: '20',
    minimumStockLevel: '8',
    reorderQuantity: '15',
    productCategory: 'General',
  });

  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiNarrative, setAiNarrative] = useState<NarrativeOutput | null>(null);

  const activeBiz = useMemo(
    () => businesses.find((b) => b.id === selectedBusinessId) ?? businesses[0],
    [businesses, selectedBusinessId],
  );

  const startDate = useMemo(() => getStartDateForWindow(dateWindow), [dateWindow]);

  const activeProducts = useMemo(
    () => (activeBiz ? products.filter((p) => p.businessId === activeBiz.id && !p.isDeleted) : products),
    [activeBiz, products],
  );

  const filteredSales = useMemo(
    () =>
      salesRecords.filter(
        (s) => (!activeBiz || s.businessId === activeBiz.id) && (!s.date || s.date >= startDate),
      ),
    [salesRecords, activeBiz, startDate],
  );

  const filteredExpenses = useMemo(
    () =>
      expenseRecords.filter(
        (e) => (!activeBiz || e.businessId === activeBiz.id) && (!e.date || e.date >= startDate),
      ),
    [expenseRecords, activeBiz, startDate],
  );

  const activeInventory = useMemo(
    () => (activeBiz ? inventoryRecords.filter((i) => i.businessId === activeBiz.id) : inventoryRecords),
    [inventoryRecords, activeBiz],
  );

  // Customer Demand Events — strictly separated from manual sales!
  const filteredSearches = useMemo(
    () =>
      searchEvents.filter(
        (s) =>
          (!activeBiz || s.matchedBusinessIds.includes(activeBiz.id)) &&
          (!s.searchedDate || s.searchedDate >= startDate),
      ),
    [searchEvents, activeBiz, startDate],
  );

  const filteredViews = useMemo(
    () =>
      viewEvents.filter(
        (v) =>
          (!activeBiz || v.businessId === activeBiz.id) &&
          (!v.viewedDate || v.viewedDate >= startDate),
      ),
    [viewEvents, activeBiz, startDate],
  );

  const filteredContacts = useMemo(
    () =>
      contactEvents.filter(
        (c) =>
          (!activeBiz || c.businessId === activeBiz.id) &&
          (!c.actionDate || c.actionDate >= startDate),
      ),
    [contactEvents, activeBiz, startDate],
  );

  // Overview & Sales calculations
  const salesMetrics = useMemo(() => {
    const totalSales = filteredSales.reduce((acc, s) => acc + (s.totalRevenue || s.quantitySold * s.sellingPrice), 0);
    const totalExpenses = filteredExpenses.reduce((acc, e) => acc + (e.amount || 0), 0);
    const estimatedProfit = totalSales - totalExpenses;
    const totalUnits = filteredSales.reduce((acc, s) => acc + (s.quantitySold || 0), 0);

    const byProd = new Map<string, { name: string; units: number; revenue: number }>();
    filteredSales.forEach((s) => {
      const k = s.productName.trim().toLowerCase();
      const prev = byProd.get(k) || { name: s.productName, units: 0, revenue: 0 };
      prev.units += s.quantitySold || 0;
      prev.revenue += s.totalRevenue || s.quantitySold * s.sellingPrice;
      byProd.set(k, prev);
    });
    const bestSeller = Array.from(byProd.values()).sort((a, b) => b.revenue - a.revenue)[0] || null;

    // Monthly graph series
    const monthlyMap = new Map<string, { month: string; revenue: number; expenses: number; units: number }>();
    filteredSales.forEach((s) => {
      const m = (s.date || '').slice(0, 7) || 'Current';
      const prev = monthlyMap.get(m) || { month: m, revenue: 0, expenses: 0, units: 0 };
      prev.revenue += s.totalRevenue || s.quantitySold * s.sellingPrice;
      prev.units += s.quantitySold || 0;
      monthlyMap.set(m, prev);
    });
    filteredExpenses.forEach((e) => {
      const m = (e.date || '').slice(0, 7) || 'Current';
      const prev = monthlyMap.get(m) || { month: m, revenue: 0, expenses: 0, units: 0 };
      prev.expenses += e.amount || 0;
      monthlyMap.set(m, prev);
    });
    const monthlySeries = Array.from(monthlyMap.values()).sort((a, b) => a.month.localeCompare(b.month));

    const lowStockProducts = activeProducts.filter((p) => p.availability === 'Low Stock' || p.availability === 'Out of Stock' || p.stockQuantity <= 5);
    const lowStockInv = activeInventory.filter((i) => i.availableStock <= i.minimumStockLevel);

    return {
      totalSales,
      totalExpenses,
      estimatedProfit,
      totalUnits,
      bestSeller,
      monthlySeries,
      lowStockCount: lowStockProducts.length + lowStockInv.length,
      lowStockProducts,
      lowStockInv,
      byProd,
    };
  }, [filteredSales, filteredExpenses, activeProducts, activeInventory]);

  // Customer Demand calculations (strictly distinct from manual sales)
  const demandMetrics = useMemo(() => {
    const prodStats = activeProducts.map((p) => {
      const searches = filteredSearches.filter((s) => s.matchedProductIds.includes(p.id)).length;
      const views = filteredViews.filter((v) => v.productId === p.id).length;
      const contacts = filteredContacts.filter((c) => c.productId === p.id).length;
      const sold = salesMetrics.byProd.get(p.name.trim().toLowerCase())?.units || 0;
      return {
        productId: p.id,
        productName: p.name,
        shortName: p.name.length > 16 ? `${p.name.slice(0, 15)}…` : p.name,
        price: p.price,
        searches,
        views,
        contacts,
        unitsSold: sold,
      };
    });

    const mostSearched = [...prodStats].sort((a, b) => b.searches - a.searches)[0] || null;
    const mostViewed = [...prodStats].sort((a, b) => b.views - a.views)[0] || null;
    const mostContacted = [...prodStats].sort((a, b) => b.contacts - a.contacts)[0] || null;

    const insights: string[] = [];
    if (mostSearched && mostSearched.searches > 0) {
      insights.push(`"${mostSearched.productName}" is your most searched product (${mostSearched.searches} searches) in this period.`);
    }
    const highSearchLowSale = prodStats.find((p) => p.searches >= 2 && p.unitsSold === 0);
    if (highSearchLowSale) {
      insights.push(`"${highSearchLowSale.productName}" has strong customer search interest (${highSearchLowSale.searches}) but 0 recorded sales — consider checking pricing or stock availability.`);
    }
    if (filteredSearches.length === 0 && filteredViews.length === 0 && filteredContacts.length === 0) {
      insights.push('No customer search, view, or contact activity recorded for this time window yet.');
    }

    return {
      totalSearches: filteredSearches.length,
      totalViews: filteredViews.length,
      totalContacts: filteredContacts.length,
      prodStats,
      mostSearched: mostSearched && mostSearched.searches > 0 ? mostSearched : null,
      mostViewed: mostViewed && mostViewed.views > 0 ? mostViewed : null,
      mostContacted: mostContacted && mostContacted.contacts > 0 ? mostContacted : null,
      insights,
    };
  }, [activeProducts, filteredSearches, filteredViews, filteredContacts, salesMetrics.byProd]);

  // Plain-language actionable suggestions
  const suggestions = useMemo(() => {
    const items: { title: string; priority: 'High' | 'Medium' | 'Info'; detail: string }[] = [];

    for (const p of salesMetrics.lowStockProducts.slice(0, 4)) {
      items.push({
        priority: 'High',
        title: `Restock ${p.name}`,
        detail: `Only ${p.stockQuantity} unit(s) left (${p.availability}). Replenish stock to avoid losing customer orders.`,
      });
    }
    for (const inv of salesMetrics.lowStockInv.slice(0, 3)) {
      items.push({
        priority: 'High',
        title: `Reorder ${inv.productName}`,
        detail: `Stock is ${inv.availableStock}, below your minimum level of ${inv.minimumStockLevel}. Recommended reorder: ${inv.reorderQuantity} units.`,
      });
    }
    for (const ps of demandMetrics.prodStats) {
      if (ps.searches >= 2 && ps.unitsSold === 0) {
        items.push({
          priority: 'Medium',
          title: `Review pricing for ${ps.productName}`,
          detail: `Customers searched for this product ${ps.searches} time(s) at ${formatINR(ps.price)}, with no recorded sales yet.`,
        });
      } else if (ps.views === 0 && activeProducts.length > 0) {
        items.push({
          priority: 'Info',
          title: `Promote ${ps.productName}`,
          detail: `No customer detail views in this window. Add clearer 16:9 photos or a short description to improve visibility.`,
        });
      }
    }
    if (salesMetrics.totalSales > 0 && salesMetrics.estimatedProfit < 0) {
      items.push({
        priority: 'High',
        title: 'Expenses exceed sales revenue',
        detail: `Your expenses (${formatINR(salesMetrics.totalExpenses)}) are higher than recorded sales (${formatINR(salesMetrics.totalSales)}) in this period.`,
      });
    }
    if (items.length === 0) {
      items.push({
        priority: 'Info',
        title: 'Keep recording sales and product details',
        detail: 'Add daily sales/expense records and keep product stock updated so BizTwin AI can highlight restock and pricing opportunities.',
      });
    }
    return items;
  }, [salesMetrics, demandMetrics.prodStats, activeProducts.length]);

  const handleGenerateAiRecommendations = async () => {
    setAiLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/biztwin/business-recommendations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessName: activeBiz?.name ?? 'Your Business',
          products: activeProducts,
          salesRecords: filteredSales,
          expenseRecords: filteredExpenses,
          inventoryRecords: activeInventory,
          searchEvents: filteredSearches,
          viewEvents: filteredViews,
          contactEvents: filteredContacts,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not generate AI suggestions.');
      if (json.aiNarrative) {
        setAiNarrative(json.aiNarrative as NarrativeOutput);
        if (activeBiz && json.aiNarrative.executiveSummary) {
          await saveAiPrediction({
            businessId: activeBiz.id,
            ownerId,
            analysisType: 'recommendations',
            summary: json.aiNarrative.executiveSummary,
          });
        }
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to generate AI suggestions.');
    } finally {
      setAiLoading(false);
    }
  };

  const requireBusiness = (): string | null => {
    if (!activeBiz?.id) {
      setErrorMsg('Create a Business Profile first before adding sales or stock data.');
      return null;
    }
    return activeBiz.id;
  };

  const handleAddSale = async (e: React.FormEvent) => {
    e.preventDefault();
    const businessId = requireBusiness();
    if (!businessId) return;
    const qty = Number(saleForm.quantitySold);
    const price = Number(saleForm.sellingPrice);
    if (!saleForm.productName.trim() || Number.isNaN(qty) || qty <= 0 || Number.isNaN(price) || price < 0) {
      setErrorMsg('Enter a valid product name, positive quantity, and INR price.');
      return;
    }
    setErrorMsg('');
    await addSalesRecordsBatch([
      {
        businessId,
        ownerId,
        productName: saleForm.productName.trim(),
        quantitySold: qty,
        sellingPrice: price,
        date: saleForm.date,
        totalRevenue: Number((qty * price).toFixed(2)),
        isSample: false,
      },
    ]);
    setSaleForm({ ...saleForm, productName: '' });
    setStatusMsg('Sale recorded (INR).');
    await onRefresh();
  };

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const businessId = requireBusiness();
    if (!businessId) return;
    const amt = Number(expenseForm.amount);
    if (!expenseForm.expenseCategory.trim() || Number.isNaN(amt) || amt < 0) {
      setErrorMsg('Enter a valid expense category and INR amount.');
      return;
    }
    setErrorMsg('');
    await addExpenseRecordsBatch([
      {
        businessId,
        ownerId,
        expenseCategory: expenseForm.expenseCategory.trim(),
        amount: amt,
        date: expenseForm.date,
        description: expenseForm.description.trim(),
        isSample: false,
      },
    ]);
    setExpenseForm({ ...expenseForm, description: '' });
    setStatusMsg('Expense recorded (INR).');
    await onRefresh();
  };

  const handleAddInventory = async (e: React.FormEvent) => {
    e.preventDefault();
    const businessId = requireBusiness();
    if (!businessId) return;
    const stock = Number(inventoryForm.availableStock);
    if (!inventoryForm.productName.trim() || Number.isNaN(stock) || stock < 0) {
      setErrorMsg('Enter a valid product name and stock quantity.');
      return;
    }
    setErrorMsg('');
    await addInventoryRecordsBatch([
      {
        businessId,
        ownerId,
        productName: inventoryForm.productName.trim(),
        availableStock: stock,
        minimumStockLevel: Number(inventoryForm.minimumStockLevel) || 5,
        reorderQuantity: Number(inventoryForm.reorderQuantity) || 10,
        productCategory: inventoryForm.productCategory.trim() || 'General',
        isSample: false,
      },
    ]);
    setInventoryForm({ ...inventoryForm, productName: '' });
    setStatusMsg('Stock record saved.');
    await onRefresh();
  };

  const handleCsvUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const businessId = requireBusiness();
    if (!businessId) return;

    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: true,
      complete: async (results) => {
        try {
          const rows = results.data;
          if (dataEntryTab === 'sales') {
            const batch = rows
              .filter((r) => r.productName || r['Product Name'])
              .map((r) => {
                const qty = Number(r.quantitySold || r['Quantity Sold'] || 0);
                const price = Number(r.sellingPrice || r['Selling Price'] || 0);
                return {
                  businessId,
                  ownerId,
                  productName: (r.productName || r['Product Name'] || '').trim(),
                  quantitySold: qty,
                  sellingPrice: price,
                  date: (r.date || r['Date'] || new Date().toISOString().slice(0, 10)).trim(),
                  totalRevenue: Number(r.totalRevenue || r['Total Revenue'] || qty * price),
                  isSample: false,
                };
              });
            await addSalesRecordsBatch(batch);
            setStatusMsg(`Imported ${batch.length} sales record(s).`);
          } else if (dataEntryTab === 'expenses') {
            const batch = rows
              .filter((r) => r.expenseCategory || r['Expense Category'])
              .map((r) => ({
                businessId,
                ownerId,
                expenseCategory: (r.expenseCategory || r['Expense Category'] || '').trim(),
                amount: Number(r.amount || r['Amount'] || 0),
                date: (r.date || r['Date'] || new Date().toISOString().slice(0, 10)).trim(),
                description: (r.description || r['Description'] || '').trim(),
                isSample: false,
              }));
            await addExpenseRecordsBatch(batch);
            setStatusMsg(`Imported ${batch.length} expense record(s).`);
          } else {
            const batch = rows
              .filter((r) => r.productName || r['Product Name'])
              .map((r) => ({
                businessId,
                ownerId,
                productName: (r.productName || r['Product Name'] || '').trim(),
                availableStock: Number(r.availableStock || r['Available Stock'] || 0),
                minimumStockLevel: Number(r.minimumStockLevel || r['Minimum Stock Level'] || 5),
                reorderQuantity: Number(r.reorderQuantity || r['Reorder Quantity'] || 10),
                productCategory: (r.productCategory || r['Product Category'] || 'General').trim(),
                isSample: false,
              }));
            await addInventoryRecordsBatch(batch);
            setStatusMsg(`Imported ${batch.length} stock record(s).`);
          }
          await onRefresh();
        } catch (err: unknown) {
          setErrorMsg(err instanceof Error ? err.message : 'Failed to import CSV.');
        }
      },
    });
    e.target.value = '';
  };

  const downloadCsvTemplate = () => {
    const templates = {
      sales: 'productName,quantitySold,sellingPrice,date,totalRevenue\nFilter Coffee Pack,8,350,2026-12-14,2800\n',
      expenses: 'expenseCategory,amount,date,description\nIngredients,4200,2026-12-14,Supplier invoice\n',
      inventory: 'productName,availableStock,minimumStockLevel,reorderQuantity,productCategory\nFilter Coffee Pack,5,10,20,Beverages\n',
    };
    const blob = new Blob([templates[dataEntryTab]], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `biztwin_${dataEntryTab}_inr.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Compact Header */}
      <div className="bg-gradient-to-r from-[#0F172A] via-[#1E1B4B] to-[#312E81] text-white rounded-2xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-indigo-300 text-xs font-medium mb-1">
            <BrainCircuit className="w-4 h-4" />
            <span>BizTwin AI · Business Intelligence (₹ INR)</span>
          </div>
          <h2 className="font-display text-2xl font-bold">Clear Sales, Demand &amp; Growth Insights</h2>
          <p className="text-sm text-slate-300 mt-0.5">
            Track your business performance, separate customer search demand from recorded sales, and spot next steps.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {businesses.length > 0 && (
            <select
              value={activeBiz?.id ?? ''}
              onChange={(e) => setSelectedBusinessId(e.target.value)}
              className="px-3 py-2 text-xs font-medium bg-white/10 border border-white/20 text-white rounded-lg"
            >
              {businesses.map((b) => (
                <option key={b.id} value={b.id} className="text-slate-900">
                  {b.name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => setDataDrawerOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-white text-[#0F172A] rounded-lg hover:bg-slate-100 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Sales / Stock Data
            {dataDrawerOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Messages */}
      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}
      {statusMsg && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {/* Collapsible Data Entry & CSV Drawer */}
      {dataDrawerOpen && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div className="inline-flex p-1 bg-slate-100 rounded-lg">
              {(['sales', 'expenses', 'inventory'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setDataEntryTab(t)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md capitalize cursor-pointer ${
                    dataEntryTab === t ? 'bg-white text-[#0F172A]' : 'text-slate-600'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1E1B4B] bg-indigo-50 border border-indigo-200 rounded-lg cursor-pointer">
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Upload CSV
                <input type="file" accept=".csv,text/csv" onChange={handleCsvUpload} className="hidden" />
              </label>
              <button
                type="button"
                onClick={downloadCsvTemplate}
                className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-[#0F172A] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Template
              </button>
            </div>
          </div>

          {dataEntryTab === 'sales' && (
            <form onSubmit={handleAddSale} className="grid sm:grid-cols-5 gap-3 items-end">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Product Name</label>
                <input type="text" required value={saleForm.productName} onChange={(e) => setSaleForm({ ...saleForm, productName: e.target.value })} placeholder="e.g. Dark Chocolate Cake" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Qty Sold</label>
                <input type="number" min="1" required value={saleForm.quantitySold} onChange={(e) => setSaleForm({ ...saleForm, quantitySold: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Price (₹ INR)</label>
                <input type="number" min="0" step="0.01" required value={saleForm.sellingPrice} onChange={(e) => setSaleForm({ ...saleForm, sellingPrice: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums" />
              </div>
              <div className="flex gap-2">
                <input type="date" required value={saleForm.date} onChange={(e) => setSaleForm({ ...saleForm, date: e.target.value })} className="w-full px-2 py-2 text-xs border border-slate-300 rounded-lg" />
                <button type="submit" className="px-3.5 py-2 bg-[#0F172A] text-white text-xs font-semibold rounded-lg shrink-0 cursor-pointer">Save</button>
              </div>
            </form>
          )}

          {dataEntryTab === 'expenses' && (
            <form onSubmit={handleAddExpense} className="grid sm:grid-cols-5 gap-3 items-end">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                <input type="text" required value={expenseForm.expenseCategory} onChange={(e) => setExpenseForm({ ...expenseForm, expenseCategory: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Amount (₹ INR)</label>
                <input type="number" min="0" step="0.01" required value={expenseForm.amount} onChange={(e) => setExpenseForm({ ...expenseForm, amount: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Date</label>
                <input type="date" required value={expenseForm.date} onChange={(e) => setExpenseForm({ ...expenseForm, date: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              </div>
              <div className="sm:col-span-2 flex gap-2 items-end">
                <input type="text" value={expenseForm.description} onChange={(e) => setExpenseForm({ ...expenseForm, description: e.target.value })} placeholder="Notes (optional)" className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                <button type="submit" className="px-3.5 py-2 bg-[#0F172A] text-white text-xs font-semibold rounded-lg shrink-0 cursor-pointer">Save</button>
              </div>
            </form>
          )}

          {dataEntryTab === 'inventory' && (
            <form onSubmit={handleAddInventory} className="grid sm:grid-cols-6 gap-3 items-end">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Product Name</label>
                <input type="text" required value={inventoryForm.productName} onChange={(e) => setInventoryForm({ ...inventoryForm, productName: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Stock</label>
                <input type="number" min="0" required value={inventoryForm.availableStock} onChange={(e) => setInventoryForm({ ...inventoryForm, availableStock: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Min Level</label>
                <input type="number" min="0" required value={inventoryForm.minimumStockLevel} onChange={(e) => setInventoryForm({ ...inventoryForm, minimumStockLevel: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Reorder</label>
                <input type="number" min="0" required value={inventoryForm.reorderQuantity} onChange={(e) => setInventoryForm({ ...inventoryForm, reorderQuantity: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums" />
              </div>
              <button type="submit" className="px-3.5 py-2 bg-[#0F172A] text-white text-xs font-semibold rounded-lg cursor-pointer">Save</button>
            </form>
          )}
        </div>
      )}

      {/* 4 Main Section Navigation + Simple Date Filter Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {(
            [
              { id: 'overview', label: 'Business Overview', icon: LayoutDashboard },
              { id: 'sales', label: 'Sales Analysis', icon: BarChart3 },
              { id: 'demand', label: 'Customer Demand', icon: Search },
              { id: 'suggestions', label: 'Business Suggestions', icon: Lightbulb },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold rounded-xl border transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#0F172A] text-white border-[#0F172A]'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${active ? 'text-indigo-300' : 'text-[#4F46E5]'}`} />
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="inline-flex flex-wrap items-center gap-1 bg-white border border-slate-200 rounded-xl p-1">
          <Calendar className="w-3.5 h-3.5 text-slate-400 ml-2 mr-1" />
          {(
            [
              { id: 'today', label: 'Today' },
              { id: '7d', label: 'Last 7 Days' },
              { id: '30d', label: 'Last 30 Days' },
              { id: '90d', label: 'Last 3 Months' },
            ] as const
          ).map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => setDateWindow(d.id)}
              className={`px-2.5 py-1 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap ${
                dateWindow === d.id ? 'bg-indigo-50 text-[#4F46E5]' : 'text-slate-600 hover:text-[#0F172A]'
              }`}
            >
              {d.label}
            </button>
          ))}
        </div>
      </div>

      {/* SECTION 1: BUSINESS OVERVIEW */}
      {section === 'overview' && (
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-5">
            <p className="text-xs font-medium text-slate-500">Total Sales (INR)</p>
            <p className="font-mono text-2xl font-bold text-[#0F172A] tabular-nums mt-1">{formatINR(salesMetrics.totalSales)}</p>
            <p className="text-[11px] text-slate-400 mt-1">From recorded sales transactions</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-5">
            <p className="text-xs font-medium text-slate-500">Total Expenses (INR)</p>
            <p className="font-mono text-2xl font-bold text-[#0F172A] tabular-nums mt-1">{formatINR(salesMetrics.totalExpenses)}</p>
            <p className="text-[11px] text-slate-400 mt-1">Recorded operating costs</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-5">
            <p className="text-xs font-medium text-slate-500">Estimated Profit (INR)</p>
            <p
              className={`font-mono text-2xl font-bold tabular-nums mt-1 ${
                salesMetrics.estimatedProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
              }`}
            >
              {formatINR(salesMetrics.estimatedProfit)}
            </p>
            <p className="text-[11px] text-slate-400 mt-1">Sales minus recorded expenses</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-5">
            <Package className="w-4 h-4 text-[#4F46E5] mb-2" />
            <p className="text-xs font-medium text-slate-500">Total Products</p>
            <p className="font-mono text-2xl font-bold text-[#0F172A] tabular-nums mt-1">{activeProducts.length}</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-5">
            <AlertCircle className="w-4 h-4 text-amber-600 mb-2" />
            <p className="text-xs font-medium text-slate-500">Low Stock Products</p>
            <p className="font-mono text-2xl font-bold text-amber-700 tabular-nums mt-1">{salesMetrics.lowStockCount}</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-5">
            <Search className="w-4 h-4 text-[#4F46E5] mb-2" />
            <p className="text-xs font-medium text-slate-500">Customer Search Activity</p>
            <p className="font-mono text-2xl font-bold text-[#4F46E5] tabular-nums mt-1">{demandMetrics.totalSearches}</p>
            <p className="text-[11px] text-slate-400 mt-1">Separate from recorded sales</p>
          </div>
        </div>
      )}

      {/* SECTION 2: SALES ANALYSIS */}
      {section === 'sales' && (
        <div className="space-y-5">
          <div className="grid sm:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <p className="text-xs text-slate-500">Total Revenue (INR)</p>
              <p className="font-mono text-2xl font-bold text-[#0F172A] tabular-nums mt-1">{formatINR(salesMetrics.totalSales)}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <p className="text-xs text-slate-500">Total Units Sold</p>
              <p className="font-mono text-2xl font-bold text-[#0F172A] tabular-nums mt-1">{salesMetrics.totalUnits}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <p className="text-xs text-slate-500">Best-Selling Product</p>
              <p className="font-display text-lg font-bold text-[#4F46E5] mt-1 truncate">
                {salesMetrics.bestSeller ? salesMetrics.bestSeller.name : 'No sales recorded yet'}
              </p>
              {salesMetrics.bestSeller && (
                <p className="text-xs text-slate-500 tabular-nums">
                  {salesMetrics.bestSeller.units} units · {formatINR(salesMetrics.bestSeller.revenue)}
                </p>
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-6">
            <h3 className="font-display font-bold text-base text-[#0F172A] mb-1">Monthly Sales vs Expenses (INR)</h3>
            <p className="text-xs text-slate-500 mb-4">Based on your recorded transactions in the selected time window.</p>
            {salesMetrics.monthlySeries.length === 0 ? (
              <div className="h-56 flex flex-col items-center justify-center text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
                <TrendingUp className="w-6 h-6 text-slate-300 mb-2" />
                No sales records in this period. Use &ldquo;Add Sales / Stock Data&rdquo; above to log sales in ₹ INR.
              </div>
            ) : (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={salesMetrics.monthlySeries}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="month" tick={{ fontSize: 12 }} />
                    <YAxis tickFormatter={(v) => formatINRCompact(Number(v))} tick={{ fontSize: 11 }} />
                    <Tooltip formatter={(val: unknown) => formatINR(Number(val))} />
                    <Legend />
                    <Bar dataKey="revenue" name="Sales (₹)" fill="#4F46E5" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="expenses" name="Expenses (₹)" fill="#94A3B8" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SECTION 3: CUSTOMER DEMAND (Strictly separated from manual sales) */}
      {section === 'demand' && (
        <div className="space-y-5">
          <div className="grid sm:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <Search className="w-4 h-4 text-[#4F46E5] mb-2" />
              <p className="text-xs text-slate-500">Most Searched Product</p>
              <p className="font-display text-base font-bold text-[#0F172A] mt-1 truncate">
                {demandMetrics.mostSearched ? demandMetrics.mostSearched.productName : 'No searches yet'}
              </p>
              <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                {demandMetrics.mostSearched ? `${demandMetrics.mostSearched.searches} searches` : `${demandMetrics.totalSearches} total`}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <Eye className="w-4 h-4 text-[#5B21B6] mb-2" />
              <p className="text-xs text-slate-500">Most Viewed Product</p>
              <p className="font-display text-base font-bold text-[#0F172A] mt-1 truncate">
                {demandMetrics.mostViewed ? demandMetrics.mostViewed.productName : 'No views yet'}
              </p>
              <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                {demandMetrics.mostViewed ? `${demandMetrics.mostViewed.views} views` : `${demandMetrics.totalViews} total`}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-5">
              <PhoneCall className="w-4 h-4 text-emerald-600 mb-2" />
              <p className="text-xs text-slate-500">Most Contacted Product</p>
              <p className="font-display text-base font-bold text-[#0F172A] mt-1 truncate">
                {demandMetrics.mostContacted ? demandMetrics.mostContacted.productName : 'No inquiries yet'}
              </p>
              <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                {demandMetrics.mostContacted ? `${demandMetrics.mostContacted.contacts} contacts` : `${demandMetrics.totalContacts} total`}
              </p>
            </div>
          </div>

          <div className="bg-indigo-50/70 border border-indigo-200 rounded-2xl p-5">
            <h3 className="font-display font-bold text-sm text-[#1E1B4B] mb-2">Customer Demand vs Actual Sales</h3>
            <ul className="space-y-1.5 text-xs text-slate-700 list-disc pl-5">
              {demandMetrics.insights.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-6">
            <h3 className="font-display font-bold text-base text-[#0F172A] mb-1">Search Interest vs Recorded Units Sold</h3>
            <p className="text-xs text-slate-500 mb-4">Customer search activity is tracked independently from manual sales records.</p>
            {demandMetrics.prodStats.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">Add products to compare customer demand against recorded sales.</p>
            ) : (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={demandMetrics.prodStats}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="shortName" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="searches" name="Customer Searches" fill="#4F46E5" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="views" name="Product Views" fill="#8B5CF6" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="unitsSold" name="Recorded Units Sold" fill="#10B981" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SECTION 4: BUSINESS SUGGESTIONS */}
      {section === 'suggestions' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-2xl p-5">
            <div>
              <h3 className="font-display font-bold text-base text-[#0F172A]">Actionable Business Suggestions</h3>
              <p className="text-xs text-slate-500">Plain-language guidance based on your real inventory, sales (INR), and customer demand.</p>
            </div>
            <button
              type="button"
              disabled={aiLoading}
              onClick={() => void handleGenerateAiRecommendations()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#4F46E5] text-white rounded-lg hover:bg-indigo-700 disabled:opacity-60 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {aiLoading ? 'Generating...' : 'Generate AI Summary'}
            </button>
          </div>

          <div className="grid md:grid-cols-2 gap-4">
            {suggestions.map((s, idx) => (
              <div key={idx} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-1.5">
                <span
                  className={`inline-block text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                    s.priority === 'High'
                      ? 'bg-rose-50 text-rose-700 border border-rose-200'
                      : s.priority === 'Medium'
                        ? 'bg-amber-50 text-amber-800 border border-amber-200'
                        : 'bg-indigo-50 text-[#4F46E5] border border-indigo-200'
                  }`}
                >
                  {s.priority} Priority
                </span>
                <h4 className="font-display font-bold text-sm text-[#0F172A] pt-1">{s.title}</h4>
                <p className="text-xs text-slate-600 leading-relaxed">{s.detail}</p>
              </div>
            ))}
          </div>

          {aiNarrative && (
            <div className="bg-white border border-indigo-200 rounded-2xl p-6 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-[#1E1B4B]">
                <Sparkles className="w-4 h-4 text-[#4F46E5]" />
                BizTwin AI Executive Summary
              </div>
              <p className="text-sm text-slate-700 leading-relaxed">{aiNarrative.executiveSummary}</p>
              {aiNarrative.recommendations?.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-slate-100">
                  {aiNarrative.recommendations.map((rec, i) => (
                    <div key={i} className="text-xs bg-slate-50 rounded-xl p-3 border border-slate-100">
                      <p className="font-semibold text-[#0F172A]">
                        {rec.title} ({rec.priority})
                      </p>
                      <p className="text-slate-600 mt-0.5">{rec.action}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
