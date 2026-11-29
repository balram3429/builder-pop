export interface CafeOrderItem {
  menu_number: number;
  sku: string;
  name: string;
  category: string;
  veg: boolean;
  quantity: number;
  unit_price: number;
  subtotal: number;
}

export interface CafeOrderData {
  order_id: string;
  sequence_number: number;
  token_display: string;
  token_short: string;
  invoice_id: string;
  merchant_name: string;
  merchant_address?: string;
  merchant_gstin?: string;
  customer_name: string;
  source_channel: string;
  state: string;
  status: string;
  payment_status: string;
  payment_method?: string | null;
  pendingAuthorization: boolean;
  demo_otp_hint?: string | null;
  signed_receipt?: string | null;
  items: CafeOrderItem[];
  subtotal: number;
  gst_rate: number;
  gst_amount: number;
  freight_cost: number;
  grand_total: number;
  created_at?: string | null;
}

export interface MenuItemDef {
  menu_number: number;
  sku: string;
  name: string;
  category: string;
  veg: boolean;
  price: number;
}

let runtimePublicBaseUrl = '';

export function setRuntimePublicBaseUrl(url: string) {
  if (url && url.trim()) {
    runtimePublicBaseUrl = url.trim().replace(/\/$/, '');
  }
}

export function getMobileAccessibleUrl(relativePath: string): string {
  const cleanPath = relativePath.startsWith('/') ? relativePath : `/${relativePath}`;
  if (runtimePublicBaseUrl && !runtimePublicBaseUrl.includes('localhost') && !runtimePublicBaseUrl.includes('127.0.0.1')) {
    return `${runtimePublicBaseUrl}${cleanPath}`;
  }
  const envBase = (process.env.NEXT_PUBLIC_PUBLIC_BASE_URL || '').trim().replace(/\/$/, '');
  if (envBase && !envBase.includes('localhost') && !envBase.includes('127.0.0.1')) {
    return `${envBase}${cleanPath}`;
  }
  if (typeof window !== 'undefined') {
    return `${window.location.origin}${cleanPath}`;
  }
  return `http://localhost:3000${cleanPath}`;
}
