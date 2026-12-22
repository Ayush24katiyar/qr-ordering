// Hinglish: backend API contract ke saare request/response shapes yahan ek jagah hain.
// Naye field backend contract ke bahar mat add karo; money hamesha integer paise me hai.

export type Id = number | string;
export type Role = "owner" | "manager";

// ---------- Auth / restaurant ----------

export interface StaffUser {
  id: Id;
  name: string;
  email: string;
  role: Role;
  disabled: boolean;
}

export interface Restaurant {
  id: Id;
  name: string;
  slug: string;
  gstin: string | null;
  phone: string | null;
  address: string | null;
  prices_tax_inclusive: boolean;
  default_tax_rate_bp: number;
  timezone: string;
}

export interface MeResponse {
  user: StaffUser;
  restaurant: Restaurant;
}

// Password login ka result: TOTP off ho to backend seedha session+csrf cookies set karke "ok" deta hai;
// TOTP on ho to challenge milta hai aur cookies sirf /login/totp verify ke baad lagti hain.
export type LoginResponse =
  | { status: "ok"; user: StaffUser; restaurant: Restaurant }
  | {
      status: "totp_required" | "totp_setup_required";
      challenge_token: string;
      otpauth_uri?: string;
      secret?: string;
    };

// ---------- Menu ----------

export interface OptionChoice {
  id: Id;
  name: string;
  price_delta_paise: number;
  is_available: boolean;
}

export interface OptionGroup {
  id: Id;
  name: string;
  required: boolean;
  min_select: number;
  max_select: number;
  options: OptionChoice[];
}

export interface ComboComponent {
  name: string;
  quantity: number;
}

export interface GuestItem {
  id: Id;
  name: string;
  description: string | null;
  price_paise: number;
  tax_rate_bp: number | null;
  effective_tax_rate_bp: number;
  is_veg: boolean;
  is_combo: boolean;
  is_available: boolean;
  image_url: string | null;
  option_groups: OptionGroup[];
  components: ComboComponent[];
}

export interface GuestCategory {
  id: Id;
  name: string;
  sort_order: number;
  items: GuestItem[];
}

export interface GuestMenu {
  restaurant: {
    name: string;
    prices_tax_inclusive: boolean;
    default_tax_rate_bp: number;
    phone: string | null;
    address: string | null;
  };
  table: { id: Id; name: string; area: string | null };
  categories: GuestCategory[];
  // true = order se pehle SMS OTP zaroori; false = OTP-off pilot (name+phone se seedha guest session).
  // Runtime pe field missing ho to frontend ise true maanta hai — OTP kabhi accidentally bypass na ho.
  otp_required: boolean;
}

export interface AdminOptionChoice extends OptionChoice {
  id: Id;
}

export interface AdminOptionGroup extends OptionGroup {
  options: AdminOptionChoice[];
}

export interface AdminComponent {
  id: Id;
  name: string;
  quantity: number;
}

export interface AdminItem {
  id: Id;
  category_id: Id;
  category_name: string;
  name: string;
  description: string | null;
  price_paise: number;
  tax_rate_bp: number | null;
  effective_tax_rate_bp: number;
  is_veg: boolean;
  is_combo: boolean;
  is_available: boolean;
  is_archived: boolean;
  image_url: string | null;
  sort_order: number;
  option_groups: AdminOptionGroup[];
  components: AdminComponent[];
}

export interface AdminCategory {
  id: Id;
  name: string;
  sort_order: number;
  items: AdminItem[];
}

export interface AdminMenu {
  categories: AdminCategory[];
}

// Menu item create/update payload (server option_groups/components ko replace karta hai).
export interface OptionPayload {
  name: string;
  price_delta_paise: number;
  is_available: boolean;
}

export interface OptionGroupPayload {
  name: string;
  required: boolean;
  min_select: number;
  max_select: number;
  options: OptionPayload[];
}

export interface ComponentPayload {
  name: string;
  quantity: number;
}

export interface MenuItemPayload {
  // Backend ids UUID strings ho sakte hain ya integers; form numeric strings ko number bana ke bhejta hai.
  category_id: Id;
  name: string;
  description: string;
  price_paise: number;
  tax_rate_bp: number | null;
  is_veg: boolean;
  is_combo: boolean;
  is_available: boolean;
  is_archived: boolean;
  image_url: string | null;
  sort_order: number;
  option_groups: OptionGroupPayload[];
  components: ComponentPayload[];
}

// ---------- Guest cart / quote ----------

export interface GuestCartLine {
  menu_item_id: Id;
  quantity: number;
  option_ids: Id[];
  notes: string;
}

export interface QuoteRequestItem {
  menu_item_id: Id;
  quantity: number;
  option_ids: Id[];
  notes?: string;
}

export interface QuoteLine {
  menu_item_id: Id;
  name: string;
  quantity: number;
  unit_price_paise: number;
  line_gross_paise: number;
  line_discount_paise: number;
  line_taxable_paise: number;
  line_tax_paise: number;
  line_total_paise: number;
  options: { name: string; price_paise: number }[];
  notes: string | null;
}

export interface GuestQuote {
  items: QuoteLine[];
  subtotal_paise: number;
  discount_paise: number;
  taxable_paise: number;
  tax_paise: number;
  cgst_paise: number;
  sgst_paise: number;
  round_off_paise: number;
  total_paise: number;
  applied_offer: { id: Id; name: string; code: string | null } | null;
  prices_tax_inclusive: boolean;
}

// ---------- Guest OTP / session ----------

export interface OtpRequestResponse {
  sent: boolean;
  resend_after_seconds: number;
  dev_code?: string;
}

export interface GuestSessionInfo {
  name: string;
  phone_masked: string;
  table_id: Id;
  table_name: string;
  expires_at: string;
}

// OTP-off mode me POST /api/guest/session/start ka response (cookies bhi isi response se set hoti hain).
export interface GuestSessionStartResponse {
  guest: GuestSessionInfo;
  otp_required?: boolean;
}

// ---------- Orders ----------

export type OrderStatus =
  | "placed"
  | "accepted"
  | "preparing"
  | "ready"
  | "served"
  | "closed"
  | "cancelled";

export type PaymentMethod = "cash" | "upi" | "card";

export interface OrderItem {
  id: Id;
  name: string;
  quantity: number;
  unit_price_paise: number;
  line_total_paise: number;
  options: { name: string; price_paise: number }[];
  notes: string | null;
  is_ready: boolean;
}

export interface GuestOrderDetail {
  id: Id;
  order_number: string;
  table_id: Id;
  table_name: string;
  status: OrderStatus;
  payment_status: string;
  guest_name: string;
  guest_phone_masked: string;
  items: OrderItem[];
  subtotal_paise: number;
  offer_discount_paise: number;
  manual_discount_paise: number;
  discount_paise: number;
  taxable_paise: number;
  tax_paise: number;
  cgst_paise: number;
  sgst_paise: number;
  round_off_paise: number;
  total_paise: number;
  applied_offer: { name: string; code: string | null } | null;
  placed_at: string;
  accepted_at: string | null;
  preparing_at: string | null;
  ready_at: string | null;
  served_at: string | null;
  closed_at: string | null;
  cancelled_at: string | null;
  can_cancel: boolean;
}

export interface AdminOrderDetail extends GuestOrderDetail {
  guest_phone: string;
  payment_method: PaymentMethod | null;
  cancel_reason: string | null;
}

export interface AdminOrderSummary {
  id: Id;
  order_number: string;
  table_id: Id;
  table_name: string;
  guest_name: string;
  guest_phone: string;
  status: OrderStatus;
  payment_status: string;
  total_paise: number;
  item_count: number;
  placed_at: string;
}

export type OrderScope = "active" | "today" | "all";

// ---------- Tables ----------

export interface RestaurantTable {
  id: Id;
  name: string;
  area: string | null;
  qr_token: string;
  active: boolean;
  guest_path: string;
  open_orders_count?: number;
}

// Root guest entry (table number form) ka resolve response — guest_path hi /t/[token] route hai.
export interface ResolveTableResponse {
  qr_token: string;
  guest_path: string;
  table: { id: Id; name: string; area: string | null };
  restaurant: { name: string; slug: string };
}

// ---------- Offers ----------

export type DiscountType = "flat" | "percent";

export interface Offer {
  id: Id;
  name: string;
  code: string | null;
  discount_type: DiscountType;
  value: number;
  min_order_paise: number;
  max_discount_paise: number | null;
  active: boolean;
  active_days: number[];
  start_time: string | null;
  end_time: string | null;
}

export interface OfferPayload {
  name: string;
  code: string | null;
  discount_type: DiscountType;
  value: number;
  min_order_paise: number;
  max_discount_paise: number | null;
  active: boolean;
  active_days: number[];
  start_time: string | null;
  end_time: string | null;
}

// ---------- Kitchen ----------

export interface KitchenOrderItem {
  id: Id;
  name: string;
  quantity: number;
  options: { name: string; price_paise: number }[];
  notes: string | null;
  is_ready: boolean;
}

export interface KitchenOrder {
  id: Id;
  order_number: string;
  table_name: string;
  guest_name: string;
  status: OrderStatus;
  placed_at: string;
  accepted_at: string | null;
  preparing_at: string | null;
  ready_at: string | null;
  served_at: string | null;
  items: KitchenOrderItem[];
}

export interface KitchenDevice {
  id: Id;
  label: string;
  paired_at?: string | null;
  last_seen_at?: string | null;
  revoked_at?: string | null;
  active?: boolean;
}

export interface KitchenMe {
  device: { id: Id; label: string };
  restaurant: { id: Id; name: string };
}

export interface KitchenMenuItem {
  id: Id;
  name: string;
  category_name: string;
  is_available: boolean;
}

// ---------- Reports ----------

export interface ReportKpis {
  orders: number;
  gross_sales_paise: number;
  net_sales_paise: number;
  tax_paise: number;
  discounts_paise: number;
  avg_order_value_paise: number;
}

export interface ReportDailyRow {
  date: string;
  orders: number;
  gross_sales_paise: number;
  net_sales_paise: number;
  tax_paise: number;
  discounts_paise: number;
  cancelled_orders: number;
}

export interface ReportDayEnd extends ReportDailyRow {
  paid_total_paise: number;
  unpaid_total_paise: number;
}

export interface ReportSummary {
  days: number;
  from_date: string;
  to_date: string;
  kpis: ReportKpis;
  daily: ReportDailyRow[];
  hourly: { hour: number; orders: number }[];
  top_items: { name: string; qty: number; revenue_paise: number }[];
  zero_sellers: string[];
  category_mix: { category: string; qty: number; revenue_paise: number }[];
  offer_usage: { offer_name: string; orders: number; discount_paise: number }[];
  table_performance: { table_name: string; orders: number; revenue_paise: number }[];
  day_end: ReportDayEnd;
}
