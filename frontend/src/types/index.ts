export type Role = "SUPER_ADMIN" | "PROPRIETAIRE" | "GERANT" | "CAISSIER" | "MAGASINIER" | "COMPTABLE" | "LIVREUR";

export interface Company {
  id: string;
  name: string;
  logo?: string | null;
  currency: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  receiptFooter?: string | null;
  activities?: string | null; // activités affichées sur le bordereau de livraison
  slogan?: string | null; // devise affichée sous le logo du bordereau
  city?: string | null; // ville affichée devant la date des documents
  docTitle?: string | null; // titre de l'en-tête des documents commerciaux
  docFooter?: string | null; // pied de page des documents commerciaux
  bordereauCounter?: number;
  proformaCounter?: number;
  definitiveCounter?: number;
  isActive?: boolean;
}

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  companyId: string | null;
  company: Company | null;
}

export interface Store {
  id: string;
  name: string;
  type: "MAGASIN_PRINCIPAL" | "DEPOT_PRINCIPAL" | "DEPOT_SECONDAIRE";
  address?: string | null;
  isActive: boolean;
}

export interface Category {
  id: string;
  name: string;
  description?: string | null;
  subCategories?: SubCategory[];
}

export interface SubCategory {
  id: string;
  name: string;
  categoryId: string;
  category?: Category;
}

export interface Brand {
  id: string;
  name: string;
}

export interface Supplier {
  id: string;
  name: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  balance: number;
}

export interface Customer {
  id: string;
  name: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  discount: number;
  balance: number;
  credit?: number; // avoir : argent déposé d'avance
}

export interface Product {
  id: string;
  name: string;
  reference?: string | null;
  sku: string;
  barcode?: string | null;
  qrCode?: string | null;
  categoryId?: string | null;
  category?: Category | null;
  subCategoryId?: string | null;
  subCategory?: SubCategory | null;
  brandId?: string | null;
  brand?: Brand | null;
  supplierId?: string | null;
  supplier?: Supplier | null;
  description?: string | null;
  unit: string;
  altUnit?: string | null;
  altUnitFactor?: number | null;
  altSellingPrice?: number | null;
  altWholesalePrice?: number | null;
  altResellerPrice?: number | null;
  allowDecimal?: boolean;
  soldByLength?: boolean; // tôles : vendues en « N feuilles de L m », prix au mètre
  purchasePrice: number;
  sellingPrice: number;
  wholesalePrice?: number | null;
  resellerPrice?: number | null;
  promoPrice?: number | null;
  vatRate: number;
  minStock: number;
  maxStock?: number | null;
  hasSerial: boolean;
  isActive: boolean;
  photoUrl?: string | null;
  totalStock?: number;
  stocks?: { id: string; storeId: string; quantity: number; reserved: number; damaged: number; store?: Store }[];
  images?: { id: string; url: string; isPrimary: boolean }[];
}

export interface SaleItem {
  id: string;
  productId: string;
  product?: Product;
  quantity: number;
  unit?: string | null; // unité de vente (null = unité de base du produit)
  unitFactor?: number;
  pieceLength?: number | null; // tôles : longueur d'une feuille (m) ; quantity = nb de feuilles
  color?: string | null; // couleur demandée (tôles)
  unitPrice: number;
  discount: number;
  priceDiscount?: number; // rabais de tarif (écart avec le prix de vente normal)
  total: number;
  deliveredQty?: number; // quantité déjà remise au client par le magasinier
  returnedQty?: number; // quantité rapportée par le client (retour / échange)
}

// Retour de produits (échange, remboursement ou avoir)
export interface SaleReturn {
  id: string;
  number: string;
  saleId: string;
  customerId?: string | null;
  total: number;
  debtReduced: number;
  remaining: number;
  usedInSales: number;
  refunded: number;
  refundMethod?: string | null;
  toAvoir: number;
  createdAt: string;
  sale?: { number: string; deliveryNumber?: number | null; customer?: { id?: string; name: string } | null };
}

export interface SalePayment {
  id: string;
  method: string;
  amount: number;
}

export interface Sale {
  id: string;
  number: string;
  type: "VENTE" | "DEVIS" | "BON_LIVRAISON";
  status: "VALIDEE" | "ANNULEE" | "RETOURNEE";
  storeId: string;
  store?: Store;
  customerId?: string | null;
  customer?: Customer | null;
  user?: { name: string };
  subtotal: number;
  discount: number;
  totalAmount: number;
  paidAmount: number;
  paymentMethod: string;
  note?: string | null; // observation saisie à la caisse
  deliveryNumber?: number | null; // n° du bordereau de livraison (null = ancienne vente)
  deliveryStatus?: DeliveryStatus;
  // Code secret du reçu magasinier : renvoyé UNE SEULE FOIS, à la création de la vente.
  pickupCode?: string;
  items: SaleItem[];
  salePayments?: SalePayment[];
  createdAt: string;
}

export type DeliveryStatus = "NON_APPLICABLE" | "EN_ATTENTE" | "PARTIELLE" | "SERVIE";

// Vue « magasinier » d'une vente (sans aucun prix), renvoyée par /deliveries/lookup et /deliveries/deliver
export interface DeliverySlip {
  id: string;
  number: string;
  deliveryNumber: number | null;
  createdAt: string;
  status: string;
  deliveryStatus: DeliveryStatus;
  store: { id: string; name: string };
  customerName: string | null;
  items: { id: string; productId: string; productName: string; sku: string | null; unit: string; pieceLength?: number | null; allowDecimal: boolean; quantity: number; deliveredQty: number; remaining: number }[];
  deliveries: { id: string; createdAt: string; userName: string | null; note: string | null; lines: { saleItemId: string; productName: string; quantity: number }[] }[];
}

export interface PendingDelivery {
  id: string;
  number: string;
  deliveryNumber: number | null;
  createdAt: string;
  deliveryStatus: DeliveryStatus;
  storeName: string;
  customerName: string | null;
  remainingLines: { id: string; productName: string; unit: string; pieceLength?: number | null; remaining: number }[];
}

export interface Purchase {
  id: string;
  number: string;
  supplierId: string;
  supplier?: Supplier;
  store?: Store;
  totalAmount: number;
  paidAmount: number;
  items: { id: string; productId: string; product?: Product; quantity: number; unitPrice: number; total: number }[];
  createdAt: string;
}

export interface Expense {
  id: string;
  category: string;
  label: string;
  amount: number;
  note?: string | null;
  createdAt: string;
}

export interface Employee {
  id: string;
  name: string;
  phone?: string | null;
  position?: string | null;
  role: Role;
  status: "ACTIF" | "SUSPENDU" | "PARTI";
  createdAt: string;
}

export interface AppUser {
  id: string;
  name: string;
  email: string;
  phone?: string | null;
  role: Role;
  isActive: boolean;
  lastLoginAt?: string | null;
}

export interface Notification {
  id: string;
  type: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export interface StockRow {
  id: string;
  productId: string;
  storeId: string;
  quantity: number;
  reserved: number;
  damaged: number;
  product: { id: string; name: string; sku: string; minStock: number; unit: string; photoUrl?: string | null };
  store: Store;
}

export interface DashboardData {
  revenueMonth: number;
  salesCountMonth: number;
  revenueToday: number;
  salesCountToday: number;
  purchasesMonth: number;
  expensesMonth: number;
  profitMonth: number;
  customersDebt: number;
  suppliersDebt: number;
  lowStockCount: number;
  lowStockProducts: { id: string; name: string; sku: string; totalStock: number; minStock: number }[];
  topProducts: { product?: { id: string; name: string; sku: string }; quantity: number; total: number }[];
  recentSales: Sale[];
  salesChart: { date: string; total: number }[];
}

// Documents commerciaux libres (bordereau, facture proforma, facture définitive)
export type BusinessDocType = "BORDEREAU" | "PROFORMA" | "DEFINITIVE";
export interface BusinessDocLine {
  designation: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  total: number;
  observation: string;
}
export interface BusinessDocument {
  id: string;
  type: BusinessDocType;
  seq: number;
  number: string;
  docDate: string;
  clientName: string;
  subject?: string | null;
  lines: BusinessDocLine[];
  totalAmount: number;
  createdByName?: string | null;
  createdAt: string;
}
