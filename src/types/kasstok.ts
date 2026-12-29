export type StockHealthStatus =
  | "CRITICAL_LOW"
  | "LOW"
  | "HEALTHY"
  | "DEAD_STOCK";

export interface StoreProfile {
  storeName: string;
  ownerName: string;
  ownerEmail: string;
  roleTitle: string;
  businessCategory: string;
  channels: string[];
  cashBalanceRp: number;
  reservedCashRp: number;
  pendingPayablesRp: number;
  monthlyRevenueRp: number;
}

export interface Product {
  id: string;
  sku: string;
  name: string;
  category: string;
  currentStock: number;
  reorderPoint: number;
  optimalStock: number;
  dailySalesVelocity: number;
  daysSinceLastSale: number;
  costPriceRp: number;
  sellingPriceRp: number;
  activeDiscountPercent: number;
  unit: string;
  status: StockHealthStatus;
}

export interface SupplierOffer {
  productId: string;
  wholesalePriceRp: number;
  moq: number;
}

export interface Supplier {
  id: string;
  name: string;
  city: string;
  rating: number;
  leadTimeDays: number;
  email: string;
  paymentTerms: string;
  reliabilityScore: number;
  offers: SupplierOffer[];
}

export interface CashTransaction {
  id: string;
  timestamp: string;
  type: "IN" | "OUT" | "RESERVED";
  category: string;
  amountRp: number;
  description: string;
  referenceId?: string;
}

export interface GuardrailPolicy {
  maxAutoSpendRp: number;
  minSafeCashReserveRp: number;
  maxAutoDiscountPercent: number;
  requireApprovalForExternalWebhook: boolean;
  alertRecipientEmail: string;
  updatedAt: string;
}

export interface PurchaseOrderItem {
  productId: string;
  sku: string;
  productName: string;
  quantity: number;
  unitPriceRp: number;
  subtotalRp: number;
}

export interface EmailDispatchRecord {
  id: string;
  sentAt: string;
  to: string;
  subject: string;
  category: "PURCHASE_ORDER" | "LOW_STOCK_ALERT" | "PROMO_CAMPAIGN" | "TEST";
  delivered: boolean;
  mode: "LIVE_RESEND_API" | "SIMULATED_EMAIL";
  sandboxRouted?: boolean;
  resendMessageId?: string;
  textPreview: string;
  errorDetail?: string;
}

export interface PurchaseOrder {
  id: string;
  poNumber: string;
  createdAt: string;
  approvedAt: string;
  approvedBy: string;
  supplierId: string;
  supplierName: string;
  supplierCity: string;
  supplierEmail: string;
  leadTimeDays: number;
  items: PurchaseOrderItem[];
  totalAmountRp: number;
  status: "APPROVED_SENT" | "COMPLETED" | "CANCELLED";
  emailDelivered: boolean;
  emailMode: "LIVE_RESEND_API" | "SIMULATED_EMAIL";
  emailMessageText: string;
  notes?: string;
}

export interface RestockApprovalPayload {
  kind: "CREATE_AND_SEND_PO";
  supplierId: string;
  supplierName: string;
  supplierCity: string;
  supplierEmail: string;
  leadTimeDays: number;
  items: PurchaseOrderItem[];
  notes: string;
}

export interface DiscountItemPlan {
  productId: string;
  sku: string;
  productName: string;
  currentStock: number;
  costPriceRp: number;
  originalPriceRp: number;
  proposedDiscountPercent: number;
  discountedPriceRp: number;
  estimatedMarginPerUnitRp: number;
}

export interface DiscountApprovalPayload {
  kind: "APPLY_DEADSTOCK_DISCOUNT";
  campaignName: string;
  recipientEmail: string;
  broadcastMessage: string;
  items: DiscountItemPlan[];
}

export interface LowStockAlertItem {
  productId: string;
  sku: string;
  productName: string;
  currentStock: number;
  reorderPoint: number;
  estimatedDaysLeft: number;
  recommendedSupplier: string;
}

export interface LowStockAlertApprovalPayload {
  kind: "SEND_LOW_STOCK_EMAIL";
  recipientEmail: string;
  subject: string;
  bodyNote: string;
  items: LowStockAlertItem[];
}

export type ApprovalPayload =
  | RestockApprovalPayload
  | DiscountApprovalPayload
  | LowStockAlertApprovalPayload;

export interface PendingApproval {
  id: string;
  createdAt: string;
  actionType:
    | "CREATE_AND_SEND_PO"
    | "APPLY_DEADSTOCK_DISCOUNT"
    | "SEND_LOW_STOCK_EMAIL";
  status: "PENDING" | "APPROVED" | "EDITED_AND_APPROVED" | "REJECTED";
  riskLevel: "MEDIUM" | "HIGH" | "CRITICAL";
  title: string;
  agentReasoning: string;
  guardrailsTriggered: string[];
  financialImpact: {
    totalSpendRp: number;
    cashBeforeRp: number;
    cashAfterRp: number;
    projectedRevenueRp: number;
  };
  payload: ApprovalPayload;
  resolvedAt?: string;
  resolvedBy?: string;
  resolutionNote?: string;
  resultingPoId?: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actor: "AI_AGENT" | "HUMAN_OWNER" | "SYSTEM_GUARDRAIL";
  actorLabel: string;
  eventType: string;
  summary: string;
  details: string;
  badge: "SAFE" | "GUARDED" | "APPROVED" | "REJECTED";
}

export interface AgentExecutionStep {
  id: string;
  stepNumber: number;
  type:
    | "PLANNING"
    | "THOUGHT"
    | "TOOL_CALL"
    | "TOOL_RESULT"
    | "HITL_GATE"
    | "FINAL_ANSWER";
  title: string;
  detail: string;
  toolName?: string;
  toolCategory?: "SAFE_READ" | "SAFE_COMPUTE" | "CRITICAL_WRITE";
  payload?: unknown;
  timestamp: string;
}

export interface CustomerOrder {
  id: string;
  orderNumber: string;
  createdAt: string;
  customerCode: string;
  customerLabel: string;
  channel: string;
  productId: string;
  sku: string;
  productName: string;
  quantity: number;
  unitPriceRp: number;
  totalAmountRp: number;
  profitRp: number;
  status: "SELESAI" | "DIKIRIM" | "DIPROSES";
}

export type BusinessReportType =
  | "SALES_ORDERS"
  | "INVENTORY_STOCK"
  | "PROCUREMENT_PO"
  | "EXECUTIVE_SUMMARY";

export interface GeneratedReport {
  id: string;
  createdAt: string;
  reportType: BusinessReportType;
  title: string;
  subtitle: string;
  summaryMetrics: Array<{ label: string; value: string; note?: string }>;
  columns: string[];
  rows: string[][];
  recommendations: string[];
}

export interface AgentRunRecord {
  id: string;
  createdAt: string;
  userPrompt: string;
  engineMode: "LIVE_GEMINI_API" | "LOCAL_FALLBACK_ENGINE";
  modelName: string;
  interactionId?: string;
  steps: AgentExecutionStep[];
  finalReply: string;
  triggeredApprovalIds: string[];
  generatedReportIds?: string[];
}

export interface KasStokDatabase {
  store: StoreProfile;
  guardrails: GuardrailPolicy;
  products: Product[];
  suppliers: Supplier[];
  customerOrders: CustomerOrder[];
  generatedReports: GeneratedReport[];
  transactions: CashTransaction[];
  purchaseOrders: PurchaseOrder[];
  pendingApprovals: PendingApproval[];
  emailDispatches: EmailDispatchRecord[];
  auditLogs: AuditLogEntry[];
  agentRuns: AgentRunRecord[];
}
