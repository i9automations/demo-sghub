// ── Mercado Livre ──────────────────────────────────────────────

export interface MLOrder {
  id: string | number;
  status: string;
  date_created: string;
  total_amount?: number;
  paid_amount?: number;
  coupon_amount?: number;
  buyer?: { nickname?: string };
  shipping?: { status?: string };
  [key: string]: any;
}

export interface MLOrderItem {
  id: string | number;
  order_id: string | number;
  sku: string | null;
  quantity: number;
  unit_price: number;
  total_price: number;
  title?: string;
  [key: string]: any;
}

export interface MLStockItem {
  id?: string | number;
  item_id?: string;
  sku: string | null;
  title?: string;
  variation_name?: string;
  available_quantity: number;
  [key: string]: any;
}

// ── Bling ERP ──────────────────────────────────────────────────

export interface BlingStockItem {
  sku: string;
  product_name?: string;
  quantity: number;
  updated_at?: string;
}

// ── Nuvemshop ──────────────────────────────────────────────────

export interface NSOrder {
  id: string | number;
  payment_status: string;
  nuvemshop_created_at: string;
  paid_at?: string | null;
  cancelled_at?: string | null;
  status?: string;
  total?: number;
  subtotal?: number;
  total_amount?: number;
  payment_gateway?: string;
  utm_source?: string;
  utm_campaign?: string;
  [key: string]: any;
}

export interface NSOrderItem {
  id: string | number;
  order_id: string | number;
  sku: string | null;
  quantity: number;
  unit_price: number;
  total_price: number;
  product_name?: string;
  [key: string]: any;
}

// ── Shopee ─────────────────────────────────────────────────────

export interface ShopeeItemJSON {
  item_sku: string;
  item_name?: string;
  model_quantity_purchased: number;
  model_discounted_price: number;
  [key: string]: any;
}

export interface ShopeeOrder {
  id?: string | number;
  order_sn?: string;
  order_status: string;
  create_time: string | number;
  total_amount?: number;
  items: ShopeeItemJSON[];
  seller_discount?: number;
  shopee_discount?: number;
  voucher_from_seller?: number;
  voucher_from_shopee?: number;
  [key: string]: any;
}

// ── TikTok Shop ────────────────────────────────────────────────

export interface TikTokOrder {
  id: string;
  status: string;
  create_time: string;          // timestamptz — order creation
  paid_time: string | null;     // timestamptz — payment time (used for GMV date filter)
  sub_total: number;            // product revenue (excludes shipping)
  total_amount: number;         // sub_total + shipping (TikTok GMV)
  order_type: string;
  [key: string]: any;
}

export interface TikTokOrderItem {
  id: string;
  order_id: string;
  product_id?: string | null;
  sku_id?: string | null;
  sku_name?: string | null;
  seller_sku: string | null;    // maps to unified "sku" field
  quantity: number;
  sale_price?: number;          // per-item discounted price
  original_price?: number;
  product_name?: string;
  [key: string]: any;
}

// ── Unified ────────────────────────────────────────────────────

export interface UnifiedSale {
  sku: string;
  channel: "ml" | "site" | "atacado" | "shopee" | "tiktok";
  quantity: number;
  revenue: number;
  date: string; // ISO date YYYY-MM-DD
  orderId: string | number;
  productName?: string;
}

export interface UnifiedStockRow {
  sku: string;
  productName: string;
  mlStock: number;
  blingStock: number;
  totalStock: number;
  sales90d: number;
  /** Sales per 30-day window, newest first: m0_30 (last 30d), m30_60, m60_90 */
  monthlySales90d: { m0_30: number; m30_60: number; m60_90: number };
  /** Rolling daily average over last 90 days (sales90d / 90) */
  avgDailySales: number;
  /** True when the SKU had at least 1 unit sold in the last 90 days */
  hasSalesLast90d: boolean;
  coverageDays: number;
  coverageStatus: "RUPTURA" | "CRITICO" | "BAIXO" | "OK" | "SAUDAVEL";
  /** Projected stockout date from seasonal simulation (null = >400d horizon, no stockout) */
  coverageUntilDate?: Date | null;
  isActive: boolean;
}

export interface SKURow {
  sku: string;
  productName: string;
  totalQuantity: number;
  totalRevenue: number;
  revenuePct: number;
  growthPct: number | null;
  mlStock: number;
  blingStock: number;
  abcMl: "A" | "B" | "C" | null;
  abcNs: "A" | "B" | "C" | null;
  abcShopee: "A" | "B" | "C" | null;
  abcTiktok: "A" | "B" | "C" | null;
}

// ── SKU Hierarchy (Phase 8) ──────────────────────────────────

export interface SkuHierarchyRow {
  id: string;
  parent_sku: string;
  parent_name: string;
  child_sku: string;
  created_at: string;
  updated_at: string;
}

export interface ParentStockRow {
  type: "parent";
  parentSku: string;
  parentName: string;
  totalNsStock: number;
  totalMlStock: number;
  totalStock: number;
  totalSales90d: number;
  monthlySales90d: { m0_30: number; m30_60: number; m60_90: number };
  avgDailySales: number;
  hasSalesLast90d: boolean;
  coverageDays: number;
  coverageStatus: "RUPTURA" | "CRITICO" | "BAIXO" | "OK" | "SAUDAVEL";
  /** Projected stockout date from seasonal simulation (null = >400d horizon, no stockout) */
  coverageUntilDate?: Date | null;
  isActive: boolean;
  children: UnifiedStockRow[];
}

export interface IndividualStockRow {
  type: "individual";
  row: UnifiedStockRow;
}

export type GroupedStockItem = ParentStockRow | IndividualStockRow;

// -- Purchase Orders (Phase 9) ──────────────────────────────────

export interface PurchaseOrderItem {
  id: string;
  order_id: string;
  sku: string;
  quantity: number;
  total_cost: number;  // 0 is allowed per user decision
  created_at: string;
}

export type PurchaseOrderStatus =
  | "pending"
  | "em_producao"
  | "em_transito"
  /**
   * Goods have physically arrived and been received into Bling, but the
   * nationalization cost has not been entered yet. Excluded from both
   * replenishment (Supply) and CMV until moved to `entregue`.
   */
  | "aguardando_custo"
  | "entregue"
  | "cancelled";

export interface PurchaseOrder {
  id: string;
  name: string;
  expected_at: string;       // ISO date YYYY-MM-DD (final delivery date)
  shipped_at: string | null;
  delivered_at: string | null;
  notes: string | null;
  status: PurchaseOrderStatus;
  created_at: string;
  updated_at: string;
  items: PurchaseOrderItem[]; // joined client-side in usePurchaseOrders
}

export interface RepositionInfo {
  nearestOrderName: string;
  nearestOrderDate: string;           // YYYY-MM-DD
  nearestOrderQty: number;
  allPendingOrderCount: number;
  totalPendingQty: number;
  daysUntilDelivery: number;          // 0 if past-due
  projectedStockAtDelivery: number;
  /**
   * Units of projected stock at delivery.
   *  > 0  stock survives until the PO arrives (this is the leftover quantity)
   *  <= 0 stock ran out before delivery; |value| = units we would lose selling
   */
  coverageDelta: number;
  /** Projected date when current stock (minus incoming POs before that date) hits zero. */
  stockoutDate: Date | null;
}

export interface SkuCostData {
  sku: string;
  weightedAvgCost: number;            // R$/unit
  orderCount: number;                 // count of confirmed orders with this SKU
  sparklinePoints: { x: number; value: number }[];  // running weighted avg series
  totalQty: number;                   // total units across all confirmed orders
  totalCost: number;                  // total R$ across all confirmed orders
}

// ── SKU Delivery Entries (for stock popover + timeline) ──────

export interface SkuDeliveryEntry {
  orderName: string;
  orderId: string;
  expectedAt: string;     // YYYY-MM-DD
  quantity: number;
  status: PurchaseOrderStatus;
}

// ── SKU Kits ──────────────────────────────────────────────────

export interface SkuKit {
  id: string;
  kit_sku: string;
  kit_name: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  components: SkuKitComponent[];
}

export interface SkuKitComponent {
  id: string;
  kit_id: string;
  parent_sku: string;
  quantity: number;
  created_at: string;
}

// ── Meta Ads ──────────────────────────────────────────────────

export interface MetaAdAccount {
  id: string;
  name: string;
  account_status: number;
  currency: string;
  timezone_name: string;
  is_active: boolean;
}

export interface MetaCampaign {
  id: string;
  account_id: string;
  name: string;
  status: string;
  effective_status: string;
  objective: string | null;
  daily_budget: number | null;
  lifetime_budget: number | null;
  created_time: string | null;
  product_category: string | null;
}

export interface MetaAdset {
  id: string;
  campaign_id: string;
  account_id: string;
  name: string;
  status: string;
  effective_status: string;
  optimization_goal: string | null;
  daily_budget: number | null;
  lifetime_budget: number | null;
}

export interface MetaAd {
  id: string;
  adset_id: string;
  campaign_id: string;
  account_id: string;
  name: string;
  status: string;
  effective_status: string;
  creative_id: string | null;
}

export interface MetaCreative {
  id: string;
  account_id: string;
  name: string | null;
  title: string | null;
  body: string | null;
  call_to_action_type: string | null;
  link_url: string | null;
  image_url: string | null;
  video_id: string | null;
  video_url: string | null;
  thumbnail_url: string | null;
  product_category: string | null;
}

export interface MetaDailyInsight {
  date_start: string;
  ad_id: string;
  adset_id: string;
  campaign_id: string;
  account_id: string;
  spend: number;
  impressions: number;
  clicks: number;
  reach: number;
  cpc: number | null;
  cpm: number | null;
  ctr: number | null;
  purchases: number;
  purchase_value: number;
  purchase_roas: number | null;
}

export interface MetaCreativeSku {
  id: number;
  creative_id: string;
  sku: string;
  weight: number;
  notes: string | null;
}

export interface MetaInsightsSummary {
  totalSpend: number;
  totalImpressions: number;
  totalClicks: number;
  totalReach: number;
  totalPurchases: number;
  totalPurchaseValue: number;
  avgCpc: number;
  avgCpm: number;
  avgCtr: number;
  roas: number;
  dailySpend: { date: string; spend: number; impressions: number; clicks: number }[];
  spendByAccount: { account_id: string; spend: number }[];
  spendByCampaign: { campaign_id: string; campaign_name: string; spend: number; impressions: number; clicks: number; purchases: number }[];
  spendByAdset: { adset_id: string; spend: number; impressions: number; clicks: number }[];
  spendByAd: { ad_id: string; spend: number; impressions: number; clicks: number }[];
  spendByCategory: { category: string; spend: number; purchase_value: number }[];
  uncategorizedCreatives: { creativeId: string; spend: number }[];
  /**
   * Campaigns with spend that couldn't resolve to any category AND whose ads
   * aren't in meta_ads (so we don't have a creativeId to surface). Categorizing
   * the campaign triggers the campaign fallback and moves the spend out of
   * "sem categoria".
   */
  uncategorizedCampaigns: { campaignId: string; accountId: string; spend: number }[];
}

// ── Google Ads ───────────────────────────────────────────────────

export interface GoogleAdsCampaign {
  id: string;
  name: string;
  status: string;
  advertising_channel_type: string;       // SEARCH, SHOPPING, PERFORMANCE_MAX, DISPLAY, VIDEO
  bidding_strategy_type: string | null;
  budget: number | null;                  // daily budget in BRL (already converted from micros by sync)
  product_category: string | null;        // manually tagged for P&L attribution
  created_at: string;
  updated_at: string;
}

export interface GoogleAdsAdGroup {
  id: string;
  campaign_id: string;
  name: string;
  status: string;
  type: string | null;                    // e.g. SEARCH_STANDARD, SHOPPING_PRODUCT_ADS
  created_at: string;
  updated_at: string;
}

export interface GoogleAdsDailyRow {
  id: string;
  campaign_id: string;
  date: string;                           // YYYY-MM-DD
  cost: number;                           // BRL (converted from cost_micros by sync)
  impressions: number;
  clicks: number;
  conversions: number;
  conversions_value: number;              // BRL
  ctr: number;
  cpc: number;
  cpm: number;
  created_at: string;
  updated_at: string;
}

export interface GoogleAdsAssetGroup {
  id: string;
  campaign_id: string;
  name: string;
  status: string;
}

export interface GoogleAdsKeyword {
  id: string;
  ad_group_id: string;
  campaign_id: string;
  keyword_text: string;
  match_type: string;                     // EXACT, PHRASE, BROAD
  quality_score: number | null;           // 1-10 or null if not enough data
  created_at: string;
  updated_at: string;
}

export interface GoogleAdsInsightsSummary {
  totalSpend: number;
  totalImpressions: number;
  totalClicks: number;
  totalConversions: number;
  totalConversionsValue: number;
  avgCpc: number;                         // totalSpend / totalClicks
  avgCpm: number;                         // (totalSpend / totalImpressions) * 1000
  avgCtr: number;                         // (totalClicks / totalImpressions) * 100
  roas: number;                           // totalConversionsValue / totalSpend
  dailySpend: {
    date: string;
    spend: number;
    impressions: number;
    clicks: number;
  }[];
  spendByCampaign: {
    campaign_id: string;
    campaign_name: string;
    campaign_type: string;                // advertising_channel_type
    spend: number;
    impressions: number;
    clicks: number;
    conversions: number;
    assetGroups?: {
      asset_group_id: string;
      asset_group_name: string;
      spend: number;
      impressions: number;
      clicks: number;
      conversions: number;
    }[];
  }[];
  spendByType: {
    type: string;                         // SEARCH, SHOPPING, PERFORMANCE_MAX, DISPLAY, VIDEO
    spend: number;
    conversions: number;
    conversions_value: number;
  }[];
  spendByCategory: {
    category: string;                     // product_category from campaigns
    spend: number;
  }[];
}

// ── KPI ────────────────────────────────────────────────────────

export interface SGKpiChannelBreakdown {
  channel: string;
  label: string;
  color: string;
  value: number;
  formatted: string;
  trend: number | null; // % change vs same time-window of previous period
}

export interface SGKpi {
  label: string;
  value: number;
  formatted: string;
  trend: number | null; // % change vs previous period
  icon: string; // lucide icon name
  color?: string;
  byChannel?: SGKpiChannelBreakdown[];
}

// ── Period ──────────────────────────────────────────────────────

export interface DateRange {
  startDate: string; // ISO YYYY-MM-DD
  endDate: string;   // ISO YYYY-MM-DD
  endTime?: string;  // HH:MM:SS — cap end at this time-of-day (for fair same-hour comparisons)
}

// ── QuoteFlow (Phase 10) ─────────────────────────────────────────

export interface SGSupplier {
  id: string;
  name: string;
  contact_name: string | null;
  email: string | null;
  phone: string | null;
  notes: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface SGQuoteProcess {
  id: string;
  name: string;
  status: "open" | "quoting" | "finalized" | "cancelled";
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface SGQuoteProcessItem {
  id: string;
  process_id: string;
  sku: string;
  quantity: number;
  bath_type: string | null;
  tool_type: string | null;
  is_sample: boolean;
  notes: string | null;
  image_url: string | null;
  created_at: string;
}

export interface SGQuoteInvitation {
  id: string;
  process_id: string;
  supplier_id: string;
  access_password: string;
  created_at: string;
}

export interface SGQuoteInvitationItem {
  id: string;
  invitation_id: string;
  process_item_id: string;
}

export interface SGQuoteResponse {
  id: string;
  invitation_id: string;
  process_item_id: string;
  status: "accepted" | "rejected" | "counter_proposal";
  proposed_price: number | null;
  available_qty: number | null;
  lead_time_days: number | null;
  observations: string | null;
  has_sample: boolean | null;
  tooling_prices: Record<string, number> | null;
  responded_at: string;
}

export interface SGQuoteResponseHeader {
  id: string;
  invitation_id: string;
  lead_time_days: number | null;
  observations: string | null;
  responded_at: string;
}

export interface SGQuoteAllocation {
  id: string;
  process_id: string;
  process_item_id: string;
  supplier_id: string;
  allocated_quantity: number;
  final_price: number | null;
  status: "allocated" | "confirmed" | "cancelled";
  purchase_order_id: string | null;
  created_at: string;
}

export interface SGQuotePayment {
  id: string;
  allocation_id: string;
  amount: number;
  due_date: string;        // ISO date YYYY-MM-DD
  status: "pending" | "paid";
  paid_at: string | null;
  notes: string | null;
  created_at: string;
}
