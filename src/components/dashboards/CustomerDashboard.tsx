import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  Building2,
  Clock,
  ExternalLink,
  Flag,
  Mail,
  MapPin,
  MessageSquare,
  Package,
  Phone,
  Search,
  Send,
  ShoppingBag,
  Star,
  Store,
  X,
} from 'lucide-react';
import type { BusinessProfile, Connection, CustomerOrder, Message, Product, Review, UserProfile } from '../../types/index.ts';
import {
  createCustomerOrder,
  incrementBusinessView,
  recordProductContactEvent,
  recordProductSearchEvent,
  recordProductViewEvent,
  reportReview,
  sendDirectMessage,
  submitReview,
} from '../../services/firestoreService.ts';
import { formatINR } from '../../lib/currency.ts';
import { SafeImage } from '../BrandLogo.tsx';
import { ImageLightbox, LandscapeImage16x9, type LightboxImageState } from '../ImageLightbox.tsx';

interface CustomerDashboardProps {
  user: UserProfile;
  businesses: BusinessProfile[];
  products: Product[];
  reviews: Review[];
  orders: CustomerOrder[];
  connections: Connection[];
  messages: Message[];
  requestedTab?: { tab: string; nonce: number } | null;
  onRefresh: () => Promise<void>;
}

type MainTab = 'businesses' | 'compare' | 'reviews' | 'orders';
type BusinessDetailTab = 'about' | 'products' | 'reviews';
type BusinessSort = 'rating' | 'name' | 'views';
type CompareSort = 'price_asc' | 'price_desc' | 'rating';

function getCustomerSessionHash(): string {
  try {
    const key = 'bizconnect_session_hash';
    let id = localStorage.getItem(key);
    if (!id) {
      id = `ses_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(key, id);
    }
    return id;
  } catch {
    return `ses_mem_${Math.random().toString(36).slice(2, 10)}`;
  }
}

function formatOrderDate(val: unknown): string {
  if (!val) return 'Just now';
  try {
    if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
      return (val as { toDate: () => Date }).toDate().toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    }
    if (typeof val === 'object' && val !== null && 'seconds' in val && typeof (val as { seconds: number }).seconds === 'number') {
      return new Date((val as { seconds: number }).seconds * 1000).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    }
  } catch {
    // ignore
  }
  return 'Recent';
}

export function CustomerDashboard({
  user,
  businesses,
  products,
  reviews,
  orders,
  connections,
  messages,
  requestedTab,
  onRefresh,
}: CustomerDashboardProps) {
  const [subTab, setSubTab] = useState<MainTab>('businesses');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [lightboxImg, setLightboxImg] = useState<LightboxImageState | null>(null);

  // Order / Enquiry Modal State
  const [orderTarget, setOrderTarget] = useState<{ product: Product; type: 'order' | 'enquiry' } | null>(null);
  const [orderQty, setOrderQty] = useState(1);
  const [orderPhone, setOrderPhone] = useState(user.mobile || '');
  const [orderNotes, setOrderNotes] = useState('');
  const [placingOrder, setPlacingOrder] = useState(false);

  // Customer-Owner messaging
  const [activeConnId, setActiveConnId] = useState(connections[0]?.id ?? '');
  const [chatInput, setChatInput] = useState('');

  useEffect(() => {
    if (!requestedTab) return;
    const valid: MainTab[] = ['businesses', 'compare', 'reviews', 'orders'];
    if (valid.includes(requestedTab.tab as MainTab)) {
      setSubTab(requestedTab.tab as MainTab);
      if (requestedTab.tab !== 'businesses') setSelectedBizId(null);
    } else if (requestedTab.tab === 'network') {
      setSubTab('orders');
    }
  }, [requestedTab]);

  useEffect(() => {
    if (!activeConnId && connections.length > 0) setActiveConnId(connections[0].id);
  }, [activeConnId, connections]);

  // Nearby Businesses Filters
  const [bizSearch, setBizSearch] = useState('');
  const [bizLocation, setBizLocation] = useState('');
  const [bizCategory, setBizCategory] = useState('All');
  const [bizSort, setBizSort] = useState<BusinessSort>('rating');

  // Price Comparison Filters
  const [cmpSearch, setCmpSearch] = useState('');
  const [cmpLocation, setCmpLocation] = useState('');
  const [cmpCategory, setCmpCategory] = useState('All');
  const [cmpMinPrice, setCmpMinPrice] = useState('');
  const [cmpMaxPrice, setCmpMaxPrice] = useState('');
  const [cmpSort, setCmpSort] = useState<CompareSort>('price_asc');

  // Dedicated Business Detail Page state
  const [selectedBizId, setSelectedBizId] = useState<string | null>(null);
  const [bizDetailTab, setBizDetailTab] = useState<BusinessDetailTab>('about');
  const [bizGalleryIdx, setBizGalleryIdx] = useState(0);

  // Product Detail Modal state
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [prodGalleryIdx, setProdGalleryIdx] = useState(0);

  // Reviews Forms
  const [bizReviewRating, setBizReviewRating] = useState(5);
  const [bizReviewComment, setBizReviewComment] = useState('');
  const [prodReviewRating, setProdReviewRating] = useState(5);
  const [prodReviewComment, setProdReviewComment] = useState('');
  const [globalReviewForm, setGlobalReviewForm] = useState({
    targetType: 'business' as 'business' | 'product',
    targetId: businesses[0]?.id ?? '',
    rating: 5,
    comment: '',
  });
  const [submittingReview, setSubmittingReview] = useState(false);

  // Demand tracking deduplication
  const sessionHash = useMemo(() => getCustomerSessionHash(), []);
  const viewedProductSetRef = useRef<Set<string>>(new Set());
  const lastSearchSigRef = useRef<string>('');

  const selectedBiz = useMemo(
    () => businesses.find((b) => b.id === selectedBizId) ?? null,
    [businesses, selectedBizId],
  );

  // Ratings computed purely from real database reviews
  const businessRatingsMap = useMemo(() => {
    const map = new Map<string, { sum: number; count: number; avg: number }>();
    for (const r of reviews) {
      if (!r.isActive || r.targetType !== 'business') continue;
      const cur = map.get(r.targetId) ?? { sum: 0, count: 0, avg: 0 };
      cur.sum += r.rating;
      cur.count += 1;
      cur.avg = cur.sum / cur.count;
      map.set(r.targetId, cur);
    }
    return map;
  }, [reviews]);

  const productRatingsMap = useMemo(() => {
    const map = new Map<string, { sum: number; count: number; avg: number }>();
    for (const r of reviews) {
      if (!r.isActive || r.targetType !== 'product') continue;
      const cur = map.get(r.targetId) ?? { sum: 0, count: 0, avg: 0 };
      cur.sum += r.rating;
      cur.count += 1;
      cur.avg = cur.sum / cur.count;
      map.set(r.targetId, cur);
    }
    return map;
  }, [reviews]);

  const businessCategories = useMemo(() => {
    const set = new Set<string>(['All']);
    businesses.forEach((b) => {
      if (b.category) set.add(b.category);
    });
    return Array.from(set);
  }, [businesses]);

  const productCategories = useMemo(() => {
    const set = new Set<string>(['All']);
    products.forEach((p) => {
      if (p.category) set.add(p.category);
    });
    return Array.from(set);
  }, [products]);

  const bizMap = useMemo(() => {
    const m = new Map<string, BusinessProfile>();
    businesses.forEach((b) => m.set(b.id, b));
    return m;
  }, [businesses]);

  const filteredBusinesses = useMemo(() => {
    const q = bizSearch.trim().toLowerCase();
    const loc = bizLocation.trim().toLowerCase();
    const list = businesses.filter((b) => {
      const mQ =
        !q ||
        b.name.toLowerCase().includes(q) ||
        b.description.toLowerCase().includes(q) ||
        b.category.toLowerCase().includes(q);
      const mCat = bizCategory === 'All' || b.category === bizCategory;
      const mLoc =
        !loc ||
        b.location.toLowerCase().includes(loc) ||
        (b.address || '').toLowerCase().includes(loc);
      return mQ && mCat && mLoc;
    });

    return [...list].sort((a, b) => {
      if (bizSort === 'rating') {
        const ra = businessRatingsMap.get(a.id)?.avg ?? 0;
        const rb = businessRatingsMap.get(b.id)?.avg ?? 0;
        if (rb !== ra) return rb - ra;
        return (b.viewsCount || 0) - (a.viewsCount || 0);
      }
      if (bizSort === 'views') return (b.viewsCount || 0) - (a.viewsCount || 0);
      return a.name.localeCompare(b.name);
    });
  }, [businesses, bizSearch, bizLocation, bizCategory, bizSort, businessRatingsMap]);

  const comparedProducts = useMemo(() => {
    const q = cmpSearch.trim().toLowerCase();
    const loc = cmpLocation.trim().toLowerCase();
    const minP = cmpMinPrice.trim() ? Number(cmpMinPrice) : null;
    const maxP = cmpMaxPrice.trim() ? Number(cmpMaxPrice) : null;

    const list = products.filter((p) => {
      const biz = bizMap.get(p.businessId);
      const locationStr = `${p.businessLocation || ''} ${biz?.location || ''} ${biz?.address || ''}`.toLowerCase();
      const mQ =
        !q ||
        p.name.toLowerCase().includes(q) ||
        (p.description || '').toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.businessName.toLowerCase().includes(q);
      const mCat = cmpCategory === 'All' || p.category === cmpCategory;
      const mLoc = !loc || locationStr.includes(loc);
      const mMin = minP === null || Number.isNaN(minP) || p.price >= minP;
      const mMax = maxP === null || Number.isNaN(maxP) || p.price <= maxP;
      return mQ && mCat && mLoc && mMin && mMax;
    });

    return [...list].sort((a, b) => {
      if (cmpSort === 'price_asc') return a.price - b.price;
      if (cmpSort === 'price_desc') return b.price - a.price;
      const ra = businessRatingsMap.get(a.businessId)?.avg ?? 0;
      const rb = businessRatingsMap.get(b.businessId)?.avg ?? 0;
      return rb - ra;
    });
  }, [products, bizMap, cmpSearch, cmpLocation, cmpCategory, cmpMinPrice, cmpMaxPrice, cmpSort, businessRatingsMap]);

  // Track real customer search activity for BizTwin AI (debounced, Price Comparison search)
  useEffect(() => {
    if (subTab !== 'compare') return;
    const keyword = cmpSearch.trim();
    if (!keyword || keyword.length < 2) return;

    const sig = `${keyword.toLowerCase()}|${cmpCategory}|${cmpLocation.trim().toLowerCase()}|${cmpMinPrice}|${cmpMaxPrice}`;
    if (lastSearchSigRef.current === sig) return;

    const timer = window.setTimeout(() => {
      lastSearchSigRef.current = sig;
      const matchedOwnerIds = Array.from(new Set(comparedProducts.map((p) => p.ownerId)));
      const matchedBizIds = Array.from(new Set(comparedProducts.map((p) => p.businessId)));
      const matchedProdIds = comparedProducts.map((p) => p.id);
      const matchedProdNames = comparedProducts.map((p) => p.name);
      const targetOwners =
        matchedOwnerIds.length > 0 ? matchedOwnerIds : Array.from(new Set(products.map((p) => p.ownerId)));

      void recordProductSearchEvent({
        searchKeyword: keyword,
        normalizedKeyword: keyword.toLowerCase(),
        category: cmpCategory !== 'All' ? cmpCategory : undefined,
        location: cmpLocation.trim() || undefined,
        minPrice: cmpMinPrice.trim() ? Number(cmpMinPrice) : undefined,
        maxPrice: cmpMaxPrice.trim() ? Number(cmpMaxPrice) : undefined,
        resultsCount: comparedProducts.length,
        matchedProductIds: matchedProdIds,
        matchedProductNames: matchedProdNames,
        matchedBusinessIds: matchedBizIds,
        matchedBusinessOwnerIds: targetOwners,
        customerId: user.uid,
        sessionHash,
        searchedDate: new Date().toISOString().slice(0, 10),
      });
    }, 900);

    return () => window.clearTimeout(timer);
  }, [subTab, cmpSearch, cmpCategory, cmpLocation, cmpMinPrice, cmpMaxPrice, comparedProducts, products, user.uid, sessionHash]);

  const handleOpenBusiness = (biz: BusinessProfile, initialTab: BusinessDetailTab = 'about') => {
    setSelectedBizId(biz.id);
    setBizDetailTab(initialTab);
    setBizGalleryIdx(0);
    setSubTab('businesses');
    void incrementBusinessView(biz.id);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenProduct = (prod: Product, source: 'browse' | 'compare' = 'browse') => {
    setSelectedProduct(prod);
    setProdGalleryIdx(0);
    if (!viewedProductSetRef.current.has(prod.id)) {
      viewedProductSetRef.current.add(prod.id);
      void recordProductViewEvent({
        productId: prod.id,
        productName: prod.name,
        category: prod.category,
        businessId: prod.businessId,
        businessName: prod.businessName,
        businessOwnerId: prod.ownerId,
        customerId: user.uid,
        sessionHash,
        source,
        viewedDate: new Date().toISOString().slice(0, 10),
      });
    }
  };

  const handleContactAction = (prod: Product, actionType: 'contact' | 'maps' | 'inquiry') => {
    void recordProductContactEvent({
      productId: prod.id,
      productName: prod.name,
      businessId: prod.businessId,
      businessOwnerId: prod.ownerId,
      customerId: user.uid,
      sessionHash,
      actionType,
      actionDate: new Date().toISOString().slice(0, 10),
    });
  };

  const openOrderModal = (product: Product, type: 'order' | 'enquiry') => {
    setOrderQty(1);
    setOrderNotes('');
    setOrderTarget({ product, type });
  };

  const handlePlaceOrderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orderTarget) return;
    const prod = orderTarget.product;
    const ownerBiz = bizMap.get(prod.businessId);
    const qty = Math.max(1, Math.min(100, Number(orderQty) || 1));
    setPlacingOrder(true);
    try {
      await createCustomerOrder({
        businessId: prod.businessId,
        businessName: ownerBiz?.name || prod.businessName,
        ownerId: prod.ownerId,
        ownerEmail: ownerBiz?.contactEmail,
        customerId: user.uid,
        customerName: user.fullName,
        customerEmail: user.email,
        customerPhone: orderPhone.trim() || user.mobile || '',
        items: [
          {
            productId: prod.id,
            productName: prod.name,
            quantity: qty,
            unitPrice: prod.price,
            subtotal: prod.price * qty,
          },
        ],
        orderType: orderTarget.type,
        notes: orderNotes.trim(),
      });
      handleContactAction(prod, 'inquiry');
      const label = orderTarget.type === 'enquiry' ? 'Enquiry sent' : 'Order placed';
      setOrderTarget(null);
      setSelectedProduct(null);
      setSelectedBizId(null);
      setSubTab('orders');
      setFeedback({
        type: 'ok',
        text: `${label} for ${qty}x ${prod.name} with ${ownerBiz?.name || prod.businessName}! Track status live in My Orders.`,
      });
      await onRefresh();
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Could not place order.' });
    } finally {
      setPlacingOrder(false);
    }
  };

  const handleSendCustomerMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const conn = connections.find((c) => c.id === activeConnId);
    if (!conn || !chatInput.trim()) return;
    const receiverId = conn.userA === user.uid ? conn.userB : conn.userA;
    try {
      await sendDirectMessage({
        connectionId: conn.id,
        senderId: user.uid,
        senderName: user.fullName,
        receiverId,
        text: chatInput.trim(),
      });
      setChatInput('');
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Could not send message.' });
    }
  };

  const activeMessages = useMemo(
    () => messages.filter((m) => m.connectionId === activeConnId),
    [messages, activeConnId],
  );

  const handleSubmitBusinessReview = async (e: React.FormEvent, biz: BusinessProfile) => {
    e.preventDefault();
    if (!bizReviewComment.trim()) return;
    setSubmittingReview(true);
    try {
      await submitReview({
        targetType: 'business',
        targetId: biz.id,
        businessId: biz.id,
        reviewerId: user.uid,
        reviewerName: user.fullName,
        rating: bizReviewRating,
        comment: bizReviewComment.trim(),
      });
      setBizReviewComment('');
      setBizReviewRating(5);
      setFeedback({ type: 'ok', text: `Thank you! Your review for ${biz.name} has been published.` });
      await onRefresh();
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Could not submit review.' });
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleSubmitProductReview = async (e: React.FormEvent, prod: Product) => {
    e.preventDefault();
    if (!prodReviewComment.trim()) return;
    setSubmittingReview(true);
    try {
      await submitReview({
        targetType: 'product',
        targetId: prod.id,
        businessId: prod.businessId,
        reviewerId: user.uid,
        reviewerName: user.fullName,
        rating: prodReviewRating,
        comment: prodReviewComment.trim(),
      });
      setProdReviewComment('');
      setProdReviewRating(5);
      setFeedback({ type: 'ok', text: `Review published for ${prod.name}.` });
      await onRefresh();
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Could not submit product review.' });
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleSubmitGlobalReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!globalReviewForm.targetId || !globalReviewForm.comment.trim()) {
      setFeedback({ type: 'err', text: 'Select a business or product and write your review.' });
      return;
    }
    const targetBizId =
      globalReviewForm.targetType === 'business'
        ? globalReviewForm.targetId
        : products.find((p) => p.id === globalReviewForm.targetId)?.businessId || '';

    setSubmittingReview(true);
    try {
      await submitReview({
        targetType: globalReviewForm.targetType,
        targetId: globalReviewForm.targetId,
        businessId: targetBizId,
        reviewerId: user.uid,
        reviewerName: user.fullName,
        rating: globalReviewForm.rating,
        comment: globalReviewForm.comment.trim(),
      });
      setGlobalReviewForm({ ...globalReviewForm, comment: '' });
      setFeedback({ type: 'ok', text: 'Thank you! Your review has been published.' });
      await onRefresh();
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Could not submit review.' });
    } finally {
      setSubmittingReview(false);
    }
  };

  const renderStars = (avg: number, sizeClass = 'w-3.5 h-3.5') => (
    <span className="inline-flex items-center gap-0.5">
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          className={`${sizeClass} ${
            n <= Math.round(avg) ? 'text-amber-500 fill-amber-500' : 'text-slate-300'
          }`}
        />
      ))}
    </span>
  );

  // ==================== BUSINESS DETAIL PAGE VIEW ====================
  const renderBusinessDetailPage = (biz: BusinessProfile) => {
    const galleryImages = Array.from(
      new Set([...(biz.imageUrls || []), ...(biz.logoUrl ? [biz.logoUrl] : [])].filter(Boolean)),
    );
    const bizProducts = products.filter((p) => p.businessId === biz.id);
    const bizReviews = reviews.filter((r) => r.isActive && r.targetType === 'business' && r.targetId === biz.id);
    const stats = businessRatingsMap.get(biz.id);
    const mapsQuery = encodeURIComponent(`${biz.name} ${biz.address || biz.location}`);
    const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${mapsQuery}`;

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setSelectedBizId(null)}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-700 hover:text-[#0F172A] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Nearby Businesses
          </button>
          <div className="flex flex-wrap items-center gap-2">
            {biz.contactPhone && (
              <a
                href={`tel:${biz.contactPhone}`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 bg-white rounded-lg hover:bg-slate-50"
              >
                <Phone className="w-3.5 h-3.5 text-[#4F46E5]" />
                Call
              </a>
            )}
            {biz.contactEmail && (
              <a
                href={`mailto:${biz.contactEmail}`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 bg-white rounded-lg hover:bg-slate-50"
              >
                <Mail className="w-3.5 h-3.5 text-[#4F46E5]" />
                Email
              </a>
            )}
            <a
              href={mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#0F172A] text-white rounded-lg hover:bg-[#1E1B4B]"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Google Maps
            </a>
          </div>
        </div>

        {/* Storefront Header Card */}
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100">
            <div className="flex items-center gap-4 min-w-0">
              <div className="w-16 h-16 rounded-xl overflow-hidden border border-slate-200 bg-slate-50 shrink-0">
                <SafeImage
                  src={biz.logoUrl || biz.imageUrls?.[0]}
                  alt={biz.name}
                  className="w-full h-full object-cover"
                  fallbackTitle={biz.name}
                />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-medium text-[#4F46E5]">{biz.category}</p>
                <h2 className="font-display text-2xl font-bold text-[#0F172A] truncate">{biz.name}</h2>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 mt-1">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-slate-400" />
                    {biz.location}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    {renderStars(stats?.avg ?? 0)}
                    <span className="font-semibold text-[#0F172A] tabular-nums">
                      {stats ? stats.avg.toFixed(1) : 'No ratings'}
                    </span>
                    {stats && <span className="text-slate-500">({stats.count})</span>}
                  </span>
                  <span className="text-slate-500">{bizProducts.length} product(s)</span>
                </div>
              </div>
            </div>
          </div>

          {/* Dedicated 3 Tabs */}
          <div className="px-5 sm:px-6 pt-3 pb-3 bg-slate-50/70 border-b border-slate-200 flex flex-wrap gap-1.5">
            {(
              [
                { id: 'about', label: 'About the Business' },
                { id: 'products', label: `Products (${bizProducts.length})` },
                { id: 'reviews', label: `Ratings and Reviews (${bizReviews.length})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setBizDetailTab(t.id)}
                className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  bizDetailTab === t.id
                    ? 'bg-[#0F172A] text-white'
                    : 'bg-white border border-slate-200 text-slate-600 hover:text-[#0F172A]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="p-5 sm:p-6">
            {bizDetailTab === 'about' && (
              <div className="grid lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7 space-y-3">
                  <div className="group rounded-xl overflow-hidden border border-slate-200">
                    <LandscapeImage16x9
                      src={galleryImages[bizGalleryIdx] || galleryImages[0]}
                      alt={`${biz.name} gallery ${bizGalleryIdx + 1}`}
                      fallbackTitle={biz.name}
                      onExpand={setLightboxImg}
                      showExpandHint
                    />
                  </div>
                  {galleryImages.length > 1 && (
                    <div className="flex gap-2.5 overflow-x-auto pb-1">
                      {galleryImages.map((url, idx) => (
                        <button
                          key={`${url}_${idx}`}
                          type="button"
                          onClick={() => setBizGalleryIdx(idx)}
                          className={`w-24 aspect-video rounded-lg overflow-hidden border-2 shrink-0 cursor-pointer ${
                            bizGalleryIdx === idx ? 'border-[#4F46E5]' : 'border-slate-200 hover:border-slate-300'
                          }`}
                        >
                          <SafeImage src={url} alt={`${biz.name} photo ${idx + 1}`} className="w-full h-full object-cover" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="lg:col-span-5 space-y-5">
                  <div>
                    <h3 className="font-display font-bold text-base text-[#0F172A] mb-2">About {biz.name}</h3>
                    <p className="text-sm text-slate-600 leading-relaxed whitespace-pre-line">
                      {biz.description || 'No description added yet.'}
                    </p>
                  </div>

                  <div className="space-y-3 pt-4 border-t border-slate-200 text-sm">
                    <div className="flex items-start gap-3">
                      <MapPin className="w-4 h-4 text-[#4F46E5] mt-0.5 shrink-0" />
                      <div>
                        <p className="text-xs font-semibold text-slate-700">Address &amp; Location</p>
                        <p className="text-slate-600">{biz.address || biz.location}</p>
                        {biz.address && <p className="text-xs text-slate-500">{biz.location}</p>}
                      </div>
                    </div>
                    <div className="flex items-start gap-3">
                      <Clock className="w-4 h-4 text-[#4F46E5] mt-0.5 shrink-0" />
                      <div>
                        <p className="text-xs font-semibold text-slate-700">Working Hours</p>
                        <p className="text-slate-600">{biz.workingHours || 'Contact business for hours'}</p>
                      </div>
                    </div>
                    {biz.contactPhone && (
                      <div className="flex items-start gap-3">
                        <Phone className="w-4 h-4 text-[#4F46E5] mt-0.5 shrink-0" />
                        <div>
                          <p className="text-xs font-semibold text-slate-700">Phone</p>
                          <a href={`tel:${biz.contactPhone}`} className="text-[#4F46E5] hover:underline">
                            {biz.contactPhone}
                          </a>
                        </div>
                      </div>
                    )}
                    {biz.contactEmail && (
                      <div className="flex items-start gap-3">
                        <Mail className="w-4 h-4 text-[#4F46E5] mt-0.5 shrink-0" />
                        <div>
                          <p className="text-xs font-semibold text-slate-700">Email</p>
                          <a href={`mailto:${biz.contactEmail}`} className="text-[#4F46E5] hover:underline break-all">
                            {biz.contactEmail}
                          </a>
                        </div>
                      </div>
                    )}
                    {biz.website && (
                      <div className="flex items-start gap-3">
                        <ExternalLink className="w-4 h-4 text-[#4F46E5] mt-0.5 shrink-0" />
                        <div>
                          <p className="text-xs font-semibold text-slate-700">Website</p>
                          <a
                            href={biz.website.startsWith('http') ? biz.website : `https://${biz.website}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[#4F46E5] hover:underline break-all"
                          >
                            {biz.website}
                          </a>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {bizDetailTab === 'products' && (
              <div>
                {bizProducts.length === 0 ? (
                  <div className="py-12 text-center text-sm text-slate-500">
                    <Package className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                    No products have been listed by {biz.name} yet.
                  </div>
                ) : (
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
                    {bizProducts.map((prod) => {
                      const pStats = productRatingsMap.get(prod.id);
                      return (
                        <div
                          key={prod.id}
                          onClick={() => handleOpenProduct(prod, 'browse')}
                          className="group border border-slate-200 rounded-xl overflow-hidden bg-white hover:border-indigo-200 hover:shadow-md transition-all cursor-pointer flex flex-col"
                        >
                          <div className="border-b border-slate-200">
                            <LandscapeImage16x9
                              src={prod.imageUrls?.[0]}
                              alt={prod.name}
                              fallbackTitle={prod.name}
                              imgClassName="transition-transform duration-500 group-hover:scale-105"
                              onExpand={setLightboxImg}
                            />
                          </div>
                          <div className="p-4 flex-1 flex flex-col justify-between">
                            <div>
                              <p className="text-xs text-slate-500">
                                {prod.category} · {prod.availability}
                              </p>
                              <h4 className="font-display font-bold text-base text-[#0F172A] mt-0.5">{prod.name}</h4>
                              {prod.description && (
                                <p className="text-xs text-slate-600 line-clamp-2 mt-1.5">{prod.description}</p>
                              )}
                            </div>
                            <div className="pt-3 mt-3 border-t border-slate-100 space-y-2.5">
                              <div className="flex items-center justify-between">
                                <span className="font-mono font-bold text-lg text-[#0F172A] tabular-nums">
                                  {formatINR(prod.price)}
                                </span>
                                <span className="inline-flex items-center gap-1 text-xs text-slate-600 tabular-nums">
                                  <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                                  {pStats ? `${pStats.avg.toFixed(1)} (${pStats.count})` : 'Unrated'}
                                </span>
                              </div>
                              <div className="flex gap-2">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openOrderModal(prod, 'order');
                                  }}
                                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#0F172A] text-white rounded-lg hover:bg-[#1E1B4B] cursor-pointer"
                                >
                                  <ShoppingBag className="w-3.5 h-3.5" />
                                  Order Now
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openOrderModal(prod, 'enquiry');
                                  }}
                                  className="px-3 py-1.5 text-xs font-semibold border border-indigo-200 bg-indigo-50 text-[#4F46E5] rounded-lg hover:bg-indigo-100 cursor-pointer"
                                >
                                  Enquire
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {bizDetailTab === 'reviews' && (
              <div className="grid lg:grid-cols-12 gap-6">
                <form
                  onSubmit={(e) => void handleSubmitBusinessReview(e, biz)}
                  className="lg:col-span-5 bg-slate-50 border border-slate-200 rounded-xl p-5 space-y-4 h-fit"
                >
                  <div>
                    <h4 className="font-display font-bold text-base text-[#0F172A]">Rate {biz.name}</h4>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Business ratings are stored separately from individual product reviews.
                    </p>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Star Rating</label>
                    <select
                      value={bizReviewRating}
                      onChange={(e) => setBizReviewRating(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      {[5, 4, 3, 2, 1].map((n) => (
                        <option key={n} value={n}>
                          {n} Star{n > 1 ? 's' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Your Review</label>
                    <textarea
                      rows={3}
                      required
                      value={bizReviewComment}
                      onChange={(e) => setBizReviewComment(e.target.value)}
                      placeholder={`Share your experience with ${biz.name}...`}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={submittingReview}
                    className="w-full py-2.5 bg-[#0F172A] text-white text-xs font-semibold rounded-lg hover:bg-[#1E1B4B] disabled:opacity-60 cursor-pointer"
                  >
                    {submittingReview ? 'Publishing...' : 'Submit Business Review'}
                  </button>
                </form>

                <div className="lg:col-span-7 space-y-4">
                  <div className="p-4 rounded-xl border border-slate-200 bg-white flex items-center justify-between">
                    <div>
                      <p className="text-xs text-slate-500">Average Business Rating</p>
                      <div className="flex items-center gap-2 mt-1">
                        <span className="font-mono text-2xl font-bold text-[#0F172A] tabular-nums">
                          {stats ? stats.avg.toFixed(1) : '0.0'}
                        </span>
                        {renderStars(stats?.avg ?? 0, 'w-4 h-4')}
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="text-xs text-slate-500">Total Reviews</p>
                      <p className="font-mono text-2xl font-bold text-[#4F46E5] tabular-nums">
                        {bizReviews.length}
                      </p>
                    </div>
                  </div>

                  {bizReviews.length === 0 ? (
                    <p className="text-sm text-slate-500 py-8 text-center border border-dashed border-slate-200 rounded-xl">
                      No reviews yet for {biz.name}. Be the first to review!
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {bizReviews.map((r) => (
                        <div key={r.id} className="p-4 rounded-xl border border-slate-200 bg-white space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-sm text-[#0F172A]">{r.reviewerName}</span>
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700">
                              <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                              {r.rating}/5
                            </span>
                          </div>
                          <p className="text-sm text-slate-600">{r.comment}</p>
                          <div className="flex justify-end pt-1">
                            <button
                              type="button"
                              onClick={async () => {
                                await reportReview(r.id);
                                setFeedback({ type: 'ok', text: 'Review flagged for admin moderation.' });
                              }}
                              className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-rose-600 cursor-pointer"
                            >
                              <Flag className="w-3 h-3" />
                              Report
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* ONLY 3 PRIMARY NAVIGATION SECTIONS */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 p-1 bg-slate-200/70 rounded-xl w-fit">
          {(
            [
              { id: 'businesses', label: `Nearby Businesses (${businesses.length})` },
              { id: 'compare', label: 'Price Comparison' },
              { id: 'reviews', label: `Ratings and Reviews (${reviews.length})` },
              { id: 'orders', label: `My Orders (${orders.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setSubTab(t.id);
                if (t.id !== 'businesses') setSelectedBizId(null);
              }}
              className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                subTab === t.id ? 'bg-white text-[#0F172A] shadow-xs' : 'text-slate-600 hover:text-[#0F172A]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-700'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer p-0.5">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ============ TAB 1: NEARBY BUSINESSES (OR BUSINESS DETAIL PAGE) ============ */}
      {subTab === 'businesses' &&
        (selectedBiz ? (
          renderBusinessDetailPage(selectedBiz)
        ) : (
          <div className="space-y-6">
            {/* Search & Filters */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={bizSearch}
                  onChange={(e) => setBizSearch(e.target.value)}
                  placeholder="Search businesses..."
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="relative">
                <MapPin className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={bizLocation}
                  onChange={(e) => setBizLocation(e.target.value)}
                  placeholder="Search by location / city..."
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <select
                value={bizCategory}
                onChange={(e) => setBizCategory(e.target.value)}
                className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {businessCategories.map((c) => (
                  <option key={c} value={c}>
                    {c === 'All' ? 'All Categories' : c}
                  </option>
                ))}
              </select>
              <select
                value={bizSort}
                onChange={(e) => setBizSort(e.target.value as BusinessSort)}
                className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="rating">Sort by Rating</option>
                <option value="views">Sort by Popularity</option>
                <option value="name">Sort by Name (A–Z)</option>
              </select>
            </div>

            {filteredBusinesses.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-2">
                <Store className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-sm font-semibold text-[#0F172A]">No businesses match your search.</p>
                <p className="text-xs text-slate-500">Try clearing location or category filters.</p>
              </div>
            ) : (
              <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
                {filteredBusinesses.map((biz) => {
                  const stats = businessRatingsMap.get(biz.id);
                  const prodCount = products.filter((p) => p.businessId === biz.id).length;
                  return (
                    <div
                      key={biz.id}
                      onClick={() => handleOpenBusiness(biz, 'about')}
                      className="group bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col hover:border-indigo-200 hover:shadow-md transition-all cursor-pointer"
                    >
                      <div className="border-b border-slate-200">
                        <LandscapeImage16x9
                          src={biz.imageUrls?.[0] || biz.logoUrl}
                          alt={biz.name}
                          fallbackTitle={biz.name}
                          imgClassName="transition-transform duration-500 group-hover:scale-105"
                          onExpand={setLightboxImg}
                        />
                      </div>
                      <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                        <div>
                          <div className="flex items-center justify-between gap-2 text-xs text-slate-500 mb-1.5">
                            <span className="font-medium text-[#4F46E5] truncate">{biz.category}</span>
                            <span className="inline-flex items-center gap-1 shrink-0 tabular-nums">
                              <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                              {stats ? `${stats.avg.toFixed(1)} (${stats.count})` : 'New'}
                            </span>
                          </div>
                          <h3 className="font-display font-bold text-lg text-[#0F172A]">{biz.name}</h3>
                          <p className="text-xs text-slate-500 mt-0.5 inline-flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="truncate">{biz.location}</span>
                          </p>
                          <p className="text-sm text-slate-600 line-clamp-2 mt-2">{biz.description}</p>
                        </div>

                        <div className="pt-3 border-t border-slate-100 space-y-2">
                          <p className="text-xs text-slate-500 truncate">
                            {biz.contactPhone || biz.contactEmail || 'Open storefront for contact info'}
                          </p>
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-slate-500">{prodCount} product(s)</span>
                            <span className="font-semibold text-[#4F46E5] group-hover:underline">
                              View Business Details →
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ))}

      {/* ============ TAB 2: PRICE COMPARISON ============ */}
      {subTab === 'compare' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={cmpSearch}
                  onChange={(e) => setCmpSearch(e.target.value)}
                  placeholder="Compare product (e.g. Cake, Pasta)..."
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <input
                type="text"
                value={cmpLocation}
                onChange={(e) => setCmpLocation(e.target.value)}
                placeholder="Filter by city / location..."
                className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <select
                value={cmpCategory}
                onChange={(e) => setCmpCategory(e.target.value)}
                className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {productCategories.map((c) => (
                  <option key={c} value={c}>
                    {c === 'All' ? 'All Categories' : c}
                  </option>
                ))}
              </select>
              <select
                value={cmpSort}
                onChange={(e) => setCmpSort(e.target.value as CompareSort)}
                className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="price_asc">Lowest Price First</option>
                <option value="price_desc">Highest Price First</option>
                <option value="rating">Highest Business Rating</option>
              </select>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
              <input
                type="number"
                min="0"
                value={cmpMinPrice}
                onChange={(e) => setCmpMinPrice(e.target.value)}
                placeholder="Min Price (₹ INR)"
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
              <input
                type="number"
                min="0"
                value={cmpMaxPrice}
                onChange={(e) => setCmpMaxPrice(e.target.value)}
                placeholder="Max Price (₹ INR)"
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
              <button
                type="button"
                onClick={() => {
                  setCmpSearch('');
                  setCmpLocation('');
                  setCmpCategory('All');
                  setCmpMinPrice('');
                  setCmpMaxPrice('');
                }}
                className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Reset Filters
              </button>
              <div className="flex items-center justify-end text-xs text-slate-500">
                Showing <span className="font-mono font-semibold text-[#0F172A] mx-1">{comparedProducts.length}</span> product(s)
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-[#0F172A]">
                Product Price Comparison (₹ INR)
              </h3>
              <button
                type="button"
                onClick={() => setCmpSort((s) => (s === 'price_asc' ? 'price_desc' : 'price_asc'))}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                <ArrowUpDown className="w-3.5 h-3.5" />
                {cmpSort === 'price_desc' ? 'Highest First' : 'Lowest First'}
              </button>
            </div>
            {comparedProducts.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No products match your comparison filters.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="py-3 px-4 font-semibold">Product</th>
                      <th className="py-3 px-4 font-semibold">Business &amp; Location</th>
                      <th className="py-3 px-4 font-semibold">Availability</th>
                      <th className="py-3 px-4 font-semibold text-right">Price (INR)</th>
                      <th className="py-3 px-4 font-semibold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {comparedProducts.map((p) => {
                      const biz = bizMap.get(p.businessId);
                      const bRating = businessRatingsMap.get(p.businessId);
                      return (
                        <tr key={p.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-3 min-w-[200px]">
                              <div className="w-24 aspect-video rounded-lg overflow-hidden border border-slate-200 shrink-0 group">
                                <LandscapeImage16x9
                                  src={p.imageUrls?.[0]}
                                  alt={p.name}
                                  fallbackTitle={p.name}
                                  onExpand={setLightboxImg}
                                />
                              </div>
                              <div>
                                <p className="font-semibold text-[#0F172A]">{p.name}</p>
                                <p className="text-xs text-slate-500">{p.category}</p>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <p className="font-medium text-[#0F172A]">{p.businessName}</p>
                            <p className="text-xs text-slate-500">
                              {p.businessLocation || biz?.location || 'Local'}
                              {bRating ? ` · ★ ${bRating.avg.toFixed(1)}` : ''}
                            </p>
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600">{p.availability}</td>
                          <td className="py-3 px-4 text-right font-mono font-bold text-[#0F172A] tabular-nums">
                            {formatINR(p.price)}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleOpenProduct(p, 'compare')}
                                className="px-2.5 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                              >
                                Details
                              </button>
                              {biz && (
                                <button
                                  type="button"
                                  onClick={() => handleOpenBusiness(biz, 'about')}
                                  className="px-2.5 py-1.5 text-xs font-semibold text-white bg-[#0F172A] rounded-lg hover:bg-[#1E1B4B] cursor-pointer"
                                >
                                  Open Shop
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============ TAB 3: RATINGS AND REVIEWS ============ */}
      {subTab === 'reviews' && (
        <div className="grid lg:grid-cols-12 gap-6">
          <form onSubmit={handleSubmitGlobalReview} className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4 h-fit">
            <h3 className="font-display font-bold text-lg text-[#0F172A]">Write a Rating &amp; Review</h3>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Review Target Type</label>
              <select
                value={globalReviewForm.targetType}
                onChange={(e) => {
                  const tt = e.target.value as 'business' | 'product';
                  setGlobalReviewForm({
                    ...globalReviewForm,
                    targetType: tt,
                    targetId: tt === 'business' ? businesses[0]?.id ?? '' : products[0]?.id ?? '',
                  });
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="business">Business Storefront</option>
                <option value="product">Specific Product</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Select {globalReviewForm.targetType === 'business' ? 'Business' : 'Product'}
              </label>
              <select
                value={globalReviewForm.targetId}
                onChange={(e) => setGlobalReviewForm({ ...globalReviewForm, targetId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {(globalReviewForm.targetType === 'business' ? businesses : products).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Rating</label>
              <select
                value={globalReviewForm.rating}
                onChange={(e) => setGlobalReviewForm({ ...globalReviewForm, rating: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {[5, 4, 3, 2, 1].map((n) => (
                  <option key={n} value={n}>
                    {n} Star{n > 1 ? 's' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Comment</label>
              <textarea
                rows={3}
                required
                value={globalReviewForm.comment}
                onChange={(e) => setGlobalReviewForm({ ...globalReviewForm, comment: e.target.value })}
                placeholder="Share your honest experience..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <button
              type="submit"
              disabled={submittingReview}
              className="w-full py-2.5 bg-[#0F172A] text-white text-sm font-semibold rounded-lg hover:bg-[#1E1B4B] disabled:opacity-60 cursor-pointer"
            >
              {submittingReview ? 'Publishing...' : 'Publish Review'}
            </button>
          </form>

          <div className="lg:col-span-7 space-y-3">
            {reviews.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                No customer reviews published yet.
              </div>
            ) : (
              reviews.map((r) => {
                const targetName =
                  r.targetType === 'business'
                    ? bizMap.get(r.targetId)?.name || 'Business'
                    : products.find((p) => p.id === r.targetId)?.name || 'Product';
                return (
                  <div key={r.id} className="bg-white border border-slate-200 rounded-xl p-4 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs text-slate-500">
                        <span className="font-semibold text-[#0F172A]">{r.reviewerName}</span>
                        <span>·</span>
                        <span className="capitalize font-medium text-[#4F46E5]">
                          {r.targetType}: {targetName}
                        </span>
                      </div>
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700">
                        <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                        {r.rating}/5
                      </span>
                    </div>
                    <p className="text-sm text-slate-700">{r.comment}</p>
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={async () => {
                          await reportReview(r.id);
                          setFeedback({ type: 'ok', text: 'Review flagged for admin moderation.' });
                        }}
                        className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-rose-600 cursor-pointer"
                      >
                        <Flag className="w-3 h-3" />
                        Report
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* ============ TAB 4: MY ORDERS & ENQUIRIES ============ */}
      {subTab === 'orders' && (
        <div className="grid lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="p-4 border-b border-slate-200 flex items-center justify-between">
                <div>
                  <h3 className="font-display font-bold text-base text-[#0F172A]">My Orders &amp; Enquiries</h3>
                  <p className="text-xs text-slate-500">Order statuses update live when business owners respond.</p>
                </div>
                <span className="font-mono text-xs font-semibold text-slate-600">{orders.length} total</span>
              </div>
              {orders.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500">
                  <ShoppingBag className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                  You have not placed any orders or enquiries yet. Open any business in Nearby Businesses to order.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {orders.map((ord) => {
                    const matchedConn = connections.find((c) => c.participantIds.includes(ord.ownerId));
                    const tone =
                      ord.status === 'Delivered' || ord.status === 'Completed'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                        : ord.status === 'Cancelled'
                          ? 'bg-rose-50 border-rose-200 text-rose-700'
                          : ord.status === 'Order Placed'
                            ? 'bg-amber-50 border-amber-200 text-amber-700'
                            : 'bg-indigo-50 border-indigo-200 text-[#4F46E5]';
                    const steps = ['Order Placed', 'Accepted', 'Preparing', 'Ready for Pickup', 'Delivered', 'Completed'];
                    const curIdx = ord.status === 'Cancelled' ? -1 : ord.status === 'Out for Delivery' ? 3 : steps.indexOf(ord.status);

                    return (
                      <div key={ord.id} className="p-5 space-y-2.5">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <h4 className="font-display font-bold text-base text-[#0F172A]">
                              {ord.businessName}
                              <span className="ml-2 text-xs font-medium text-slate-500 capitalize">({ord.orderType})</span>
                            </h4>
                            <p className="text-xs text-slate-500">
                              {formatOrderDate(ord.createdAt)} · Total:{' '}
                              <span className="font-mono font-semibold text-[#0F172A]">{formatINR(ord.totalAmountINR)}</span>
                            </p>
                          </div>
                          <span className={`px-2.5 py-1 text-xs font-semibold rounded-lg border ${tone}`}>
                            {ord.status}
                          </span>
                        </div>

                        <div className="text-xs text-slate-700 space-y-1">
                          {ord.items.map((it, i) => (
                            <div key={`${ord.id}_${i}`} className="flex justify-between">
                              <span>
                                {it.quantity}× {it.productName}
                              </span>
                              <span className="font-mono tabular-nums">{formatINR(it.subtotal)}</span>
                            </div>
                          ))}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                          {steps.map((step, idx) => (
                            <React.Fragment key={step}>
                              <span className={curIdx >= idx ? 'text-[#4F46E5] font-semibold' : ''}>{step}</span>
                              {idx < steps.length - 1 && <span>→</span>}
                            </React.Fragment>
                          ))}
                          {ord.status === 'Cancelled' && <span className="text-rose-600 font-semibold ml-1">(Cancelled)</span>}
                        </div>

                        {ord.notes && (
                          <p className="text-xs text-slate-500">
                            <strong>Your Note:</strong> {ord.notes}
                          </p>
                        )}

                        {ord.ownerResponse && (
                          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">
                            <span className="font-semibold text-[#0F172A]">Shop Response: </span>
                            {ord.ownerResponse}
                          </div>
                        )}

                        {matchedConn && (
                          <button
                            type="button"
                            onClick={() => setActiveConnId(matchedConn.id)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#4F46E5] hover:underline cursor-pointer"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            Chat with Shop
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl flex flex-col min-h-[420px] h-fit">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-[#4F46E5]" />
                <h3 className="font-display font-bold text-sm text-[#0F172A]">Shop Messages</h3>
              </div>
              {connections.length > 0 && (
                <select
                  value={activeConnId || connections[0].id}
                  onChange={(e) => setActiveConnId(e.target.value)}
                  className="px-2.5 py-1 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  {connections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.userA === user.uid ? c.userBName : c.userAName}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className="flex-1 p-4 space-y-2.5 overflow-y-auto max-h-[300px]">
              {connections.length === 0 ? (
                <p className="py-10 text-center text-xs text-slate-500">
                  Direct replies from shops about your orders or enquiries appear here.
                </p>
              ) : activeMessages.length === 0 ? (
                <p className="py-10 text-center text-xs text-slate-500">No messages yet.</p>
              ) : (
                activeMessages.map((m) => (
                  <div
                    key={m.id}
                    className={`max-w-[85%] p-2.5 rounded-xl text-xs ${
                      m.senderId === user.uid ? 'ml-auto bg-[#0F172A] text-white' : 'bg-slate-100 text-[#0F172A]'
                    }`}
                  >
                    <p className="text-[10px] opacity-75 mb-0.5">{m.senderName}</p>
                    <p>{m.text}</p>
                  </div>
                ))
              )}
            </div>
            {connections.length > 0 && (
              <form onSubmit={handleSendCustomerMessage} className="p-3 border-t border-slate-200 flex gap-2">
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Write a message..."
                  className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
                <button
                  type="submit"
                  className="px-3 py-2 bg-[#4F46E5] text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  Send
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* ============ PRODUCT DETAIL MODAL (16:9 GALLERY + PRODUCT-ONLY REVIEWS) ============ */}
      {selectedProduct && (() => {
        const ownerBiz = bizMap.get(selectedProduct.businessId);
        const prodReviews = reviews.filter(
          (r) => r.isActive && r.targetType === 'product' && r.targetId === selectedProduct.id,
        );
        const pStats = productRatingsMap.get(selectedProduct.id);
        const pImages = selectedProduct.imageUrls || [];

        return (
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setSelectedProduct(null);
            }}
            className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <div className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full p-6 max-h-[92vh] overflow-y-auto relative space-y-5">
              <button
                type="button"
                onClick={() => setSelectedProduct(null)}
                className="absolute top-4 right-4 p-2 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                aria-label="Close product details"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="space-y-2.5 pt-1">
                <div className="group rounded-xl overflow-hidden border border-slate-200">
                  <LandscapeImage16x9
                    src={pImages[prodGalleryIdx] || pImages[0]}
                    alt={selectedProduct.name}
                    fallbackTitle={selectedProduct.name}
                    onExpand={setLightboxImg}
                    showExpandHint
                  />
                </div>
                {pImages.length > 1 && (
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {pImages.map((url, idx) => (
                      <button
                        key={`${url}_${idx}`}
                        type="button"
                        onClick={() => setProdGalleryIdx(idx)}
                        className={`w-20 aspect-video rounded-lg overflow-hidden border-2 shrink-0 cursor-pointer ${
                          prodGalleryIdx === idx ? 'border-[#4F46E5]' : 'border-slate-200'
                        }`}
                      >
                        <SafeImage src={url} alt={`${selectedProduct.name} ${idx + 1}`} className="w-full h-full object-cover" />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-xs text-slate-500">
                    {selectedProduct.category} · {selectedProduct.availability} ({selectedProduct.stockQuantity} in stock)
                  </p>
                  <h3 className="font-display text-2xl font-bold text-[#0F172A] mt-0.5">{selectedProduct.name}</h3>
                  <button
                    type="button"
                    onClick={() => {
                      if (ownerBiz) {
                        setSelectedProduct(null);
                        handleOpenBusiness(ownerBiz, 'about');
                      }
                    }}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#4F46E5] hover:underline mt-1 cursor-pointer"
                  >
                    <Building2 className="w-3.5 h-3.5" />
                    {selectedProduct.businessName} · {selectedProduct.businessLocation || ownerBiz?.location || 'Local'}
                  </button>
                </div>
                <div className="text-right">
                  <p className="font-mono text-2xl font-bold text-[#0F172A] tabular-nums">
                    {formatINR(selectedProduct.price)}
                  </p>
                  <p className="inline-flex items-center gap-1 text-xs text-slate-600 mt-0.5">
                    <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                    {pStats ? `${pStats.avg.toFixed(1)} (${pStats.count} reviews)` : 'No product reviews yet'}
                  </p>
                </div>
              </div>

              {selectedProduct.description && (
                <p className="text-sm text-slate-600 leading-relaxed">{selectedProduct.description}</p>
              )}

              {/* Order / Enquiry + Direct Contact Actions */}
              {ownerBiz && (
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => openOrderModal(selectedProduct, 'order')}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#0F172A] text-white rounded-lg hover:bg-[#1E1B4B] cursor-pointer"
                    >
                      <ShoppingBag className="w-3.5 h-3.5" />
                      Place Order ({formatINR(selectedProduct.price)})
                    </button>
                    <button
                      type="button"
                      onClick={() => openOrderModal(selectedProduct, 'enquiry')}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold border border-indigo-200 bg-indigo-50 text-[#4F46E5] rounded-lg hover:bg-indigo-100 cursor-pointer"
                    >
                      Send Enquiry
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                    <span className="text-xs font-medium text-slate-600">Or contact {ownerBiz.name} directly:</span>
                    <div className="flex flex-wrap gap-2">
                      {ownerBiz.contactPhone && (
                        <a
                          href={`tel:${ownerBiz.contactPhone}`}
                          onClick={() => handleContactAction(selectedProduct, 'contact')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
                        >
                          <Phone className="w-3.5 h-3.5 text-[#4F46E5]" />
                          Call
                        </a>
                      )}
                      {ownerBiz.contactEmail && (
                        <a
                          href={`mailto:${ownerBiz.contactEmail}?subject=${encodeURIComponent(`Inquiry: ${selectedProduct.name}`)}`}
                          onClick={() => handleContactAction(selectedProduct, 'inquiry')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
                        >
                          <Mail className="w-3.5 h-3.5 text-[#4F46E5]" />
                          Email
                        </a>
                      )}
                      <a
                        href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${ownerBiz.name} ${ownerBiz.address || ownerBiz.location}`)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => handleContactAction(selectedProduct, 'maps')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Maps
                      </a>
                    </div>
                  </div>
                </div>
              )}

              {/* Separate Product Ratings & Reviews */}
              <div className="pt-4 border-t border-slate-200 space-y-4">
                <h4 className="font-display font-bold text-sm text-[#0F172A]">
                  Product Reviews ({prodReviews.length})
                </h4>
                <form onSubmit={(e) => void handleSubmitProductReview(e, selectedProduct)} className="flex flex-col sm:flex-row gap-2">
                  <select
                    value={prodReviewRating}
                    onChange={(e) => setProdReviewRating(Number(e.target.value))}
                    className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white sm:w-28"
                  >
                    {[5, 4, 3, 2, 1].map((n) => (
                      <option key={n} value={n}>
                        {n} ★
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    required
                    value={prodReviewComment}
                    onChange={(e) => setProdReviewComment(e.target.value)}
                    placeholder="Write a review for this product..."
                    className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                  <button
                    type="submit"
                    disabled={submittingReview}
                    className="px-4 py-2 bg-[#4F46E5] text-white text-xs font-semibold rounded-lg hover:bg-indigo-700 cursor-pointer shrink-0"
                  >
                    Post
                  </button>
                </form>

                {prodReviews.length > 0 && (
                  <div className="space-y-2 max-h-48 overflow-y-auto">
                    {prodReviews.map((r) => (
                      <div key={r.id} className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-[#0F172A]">{r.reviewerName}</span>
                          <span className="text-amber-700 font-semibold">★ {r.rating}/5</span>
                        </div>
                        <p className="text-slate-600 mt-1">{r.comment}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {orderTarget && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setOrderTarget(null);
          }}
          className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 relative space-y-4 shadow-xl">
            <button
              type="button"
              onClick={() => setOrderTarget(null)}
              className="absolute top-4 right-4 p-2 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <div>
              <p className="text-xs font-semibold text-[#4F46E5]">{orderTarget.product.businessName}</p>
              <h3 className="font-display font-bold text-xl text-[#0F172A]">
                {orderTarget.type === 'enquiry' ? 'Send Product Enquiry' : 'Place Order'}
              </h3>
              <p className="text-sm text-slate-600 mt-0.5">{orderTarget.product.name}</p>
            </div>
            <form onSubmit={handlePlaceOrderSubmit} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Quantity</label>
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={orderQty}
                    onChange={(e) => setOrderQty(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <p className="text-[11px] text-slate-500">Total (INR)</p>
                  <p className="font-mono text-base font-bold text-[#0F172A] tabular-nums">
                    {formatINR(orderTarget.product.price * Math.max(1, orderQty || 1))}
                  </p>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Contact Phone</label>
                <input
                  type="text"
                  required
                  value={orderPhone}
                  onChange={(e) => setOrderPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes / Delivery Instructions</label>
                <textarea
                  rows={3}
                  value={orderNotes}
                  onChange={(e) => setOrderNotes(e.target.value)}
                  placeholder={orderTarget.type === 'enquiry' ? 'Ask about availability, customization, or bulk pricing...' : 'Pickup time, flavor preferences, or address...'}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <button
                type="submit"
                disabled={placingOrder}
                className="w-full py-2.5 bg-[#0F172A] text-white text-sm font-semibold rounded-lg hover:bg-[#1E1B4B] disabled:opacity-60 cursor-pointer"
              >
                {placingOrder
                  ? 'Sending...'
                  : orderTarget.type === 'enquiry'
                    ? 'Send Enquiry to Shop'
                    : `Confirm Order (${formatINR(orderTarget.product.price * Math.max(1, orderQty || 1))})`}
              </button>
            </form>
          </div>
        </div>
      )}

      <ImageLightbox image={lightboxImg} onClose={() => setLightboxImg(null)} />
    </div>
  );
}
