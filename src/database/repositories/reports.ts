import { db } from '../db';
import type { Payment, Sale, SaleReturn } from '@/types/domain';
import { isActiveIn } from './products';

/**
 * Reportes calculados en el dispositivo con lo que tiene en su base local:
 * la PC de un local ve su sucursal; el celular del dueño (sin alcance) ve todas.
 * La ganancia usa el costo guardado en cada ítem al vender, así no cambia si después sube el costo.
 */

export interface Row {
  key: string;
  label: string;
  tickets: number;
  quantity: number;
  total: number;
  cost: number;
}

export interface SalesReport {
  total: number;
  tickets: number;
  cost: number;
  discount: number;
  /** Parte de `discount` que salió de la promo de efectivo (el resto es descuento manual). */
  promoDiscount: number;
  voided: { count: number; total: number };
  /** Productos comunes (inventados en el momento): no entran en ningún total del reporte, se informan aparte. */
  common: { count: number; total: number };
  /** Devoluciones de productos hechas en el período (restan del total). Las de productos comunes no cuentan acá. */
  returns: { count: number; total: number };
  /** Lo cobrado por medio de pago: incluye los productos comunes, porque es plata que entró a la caja. */
  byMethod: Partial<Record<Payment['method'], number>>;
  /** Clave `AAAA-MM-DD` en hora local. */
  byDay: Map<string, number>;
  /** 24 posiciones, una por hora. */
  byHour: { total: number; tickets: number }[];
  byStore: Row[];
  byUser: Row[];
  byCategory: Row[];
  byProduct: Row[];
}

export const localDay = (iso: string | Date) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function bump(map: Map<string, Row>, key: string, label: string, add: Partial<Omit<Row, 'key' | 'label'>>) {
  const row = map.get(key) ?? { key, label, tickets: 0, quantity: 0, total: 0, cost: 0 };
  row.tickets += add.tickets ?? 0;
  row.quantity += add.quantity ?? 0;
  row.total += add.total ?? 0;
  row.cost += add.cost ?? 0;
  map.set(key, row);
}

const byTotal = (a: Row, b: Row) => b.total - a.total;

async function loadSales(storeId: string | null, from: string, to: string): Promise<Sale[]> {
  return storeId
    ? db.sales.where('[store_id+occurred_at]').between([storeId, from], [storeId, to], true, false).toArray()
    : db.sales.where('occurred_at').between(from, to, true, false).toArray();
}

/** Devoluciones del período, sin las de tickets cancelados (esos ya no suman). */
async function loadReturns(storeId: string | null, from: string, to: string): Promise<{ returns: SaleReturn[]; saleById: Map<string, Sale> }> {
  const rows = storeId
    ? await db.sale_returns.where('[store_id+occurred_at]').between([storeId, from], [storeId, to], true, false).toArray()
    : await db.sale_returns.where('occurred_at').between(from, to, true, false).toArray();
  const sales = await db.sales.bulkGet([...new Set(rows.map((r) => r.sale_id))]);
  const saleById = new Map(sales.filter((s): s is Sale => !!s).map((s) => [s.id, s]));
  return { returns: rows.filter((r) => saleById.get(r.sale_id)?.status === 'completed'), saleById };
}

/** Una fila por producto vendido, para exportar a Excel. */
export interface SaleLine {
  date: string;
  time: string;
  ticket: string;
  store: string;
  user: string;
  methods: string;
  category: string;
  product: string;
  quantity: number;
  unitPrice: number;
  /** Descuento del ítem más su parte del descuento general. */
  discount: number;
  total: number;
  cost: number;
}

export async function salesLines(storeId: string | null, from: string, to: string, methodLabel: (m: string) => string): Promise<SaleLine[]> {
  const sales = (await loadSales(storeId, from, to)).filter((s) => s.status === 'completed').sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
  const ids = sales.map((s) => s.id);
  const [items, payments, products, categories, users, stores] = await Promise.all([
    db.sale_items.where('sale_id').anyOf(ids).toArray(),
    db.payments.where('sale_id').anyOf(ids).toArray(),
    db.products.toArray(),
    db.categories.toArray(),
    db.users.toArray(),
    db.stores.toArray(),
  ]);
  const productById = new Map(products.map((p) => [p.id, p]));
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));
  const userName = new Map(users.map((u) => [u.id, u.name]));
  const storeName = new Map(stores.map((s) => [s.id, s.name]));
  const methods = new Map<string, Set<string>>();
  for (const p of payments) (methods.get(p.sale_id) ?? methods.set(p.sale_id, new Set()).get(p.sale_id)!).add(methodLabel(p.method));
  const itemsBySale = new Map<string, typeof items>();
  for (const i of items) (itemsBySale.get(i.sale_id) ?? itemsBySale.set(i.sale_id, []).get(i.sale_id)!).push(i);

  const lines: SaleLine[] = [];
  for (const s of sales) {
    const when = new Date(s.occurred_at);
    for (const i of (itemsBySale.get(s.id) ?? []).sort((a, b) => a.line - b.line)) {
      if (!i.product_id) continue; // Producto común: no entra en los reportes.
      const share = s.subtotal_cents > 0 ? Math.round((i.total_cents * s.discount_cents) / s.subtotal_cents) : 0;
      const product = i.product_id ? productById.get(i.product_id) : undefined;
      const cat = product?.category_id;
      lines.push({
        date: localDay(s.occurred_at),
        time: when.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }),
        ticket: s.number,
        store: storeName.get(s.store_id) ?? '',
        user: s.user_id ? (userName.get(s.user_id) ?? 'Usuario borrado') : '',
        methods: [...(methods.get(s.id) ?? [])].join(' + '),
        category: cat ? (categoryName.get(cat) ?? '') : 'Sin categoría',
        product: product?.name ?? i.description,
        quantity: i.quantity,
        unitPrice: i.unit_price_cents,
        discount: i.discount_cents + share,
        total: i.total_cents - share,
        cost: Math.round(i.unit_cost_cents * i.quantity),
      });
    }
  }
  // Las devoluciones van como filas en negativo, el día que se hicieron.
  const { returns, saleById } = await loadReturns(storeId, from, to);
  for (const r of returns) {
    if (!r.product_id) continue;
    const sale = saleById.get(r.sale_id)!;
    const cat = productById.get(r.product_id)?.category_id;
    lines.push({
      date: localDay(r.occurred_at),
      time: new Date(r.occurred_at).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }),
      ticket: sale.number,
      store: storeName.get(r.store_id) ?? '',
      user: r.user_id ? (userName.get(r.user_id) ?? 'Usuario borrado') : '',
      methods: `Devolución (${methodLabel(r.refund_method)})`,
      category: cat ? (categoryName.get(cat) ?? '') : 'Sin categoría',
      product: productById.get(r.product_id)?.name ?? r.description,
      quantity: -r.quantity,
      unitPrice: r.unit_price_cents,
      discount: 0,
      total: -r.total_cents,
      cost: -Math.round(r.unit_cost_cents * r.quantity),
    });
  }
  lines.sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  return lines;
}

/**
 * Filtros del corte: `userId` = sólo las ventas de ese usuario y las devoluciones que hizo él;
 * `sessionId` = sólo lo de esa caja (un turno), aunque pase la medianoche.
 */
export interface ReportFilter {
  userId?: string | null;
  sessionId?: string | null;
}

export async function salesReport(storeId: string | null, from: string, to: string, { userId = null, sessionId = null }: ReportFilter = {}): Promise<SalesReport> {
  const all = (await loadSales(storeId, from, to)).filter((s) => (userId === null || s.user_id === userId) && (sessionId === null || s.cash_session_id === sessionId));
  const sales = all.filter((s) => s.status === 'completed');
  const voided = all.filter((s) => s.status === 'voided');
  const ids = sales.map((s) => s.id);
  const [items, payments, products, categories, users, stores] = await Promise.all([
    db.sale_items.where('sale_id').anyOf(ids).toArray(),
    db.payments.where('sale_id').anyOf(ids).toArray(),
    db.products.toArray(),
    db.categories.toArray(),
    db.users.toArray(),
    db.stores.toArray(),
  ]);
  const productById = new Map(products.map((p) => [p.id, p]));
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));
  const userName = new Map(users.map((u) => [u.id, u.name]));
  const storeName = new Map(stores.map((s) => [s.id, s.name]));

  const saleById = new Map(sales.map((s) => [s.id, s]));
  // Parte del descuento general que le toca a un ítem, en proporción a su total.
  const shareOf = (i: (typeof items)[number]) => {
    const sale = saleById.get(i.sale_id);
    return sale && sale.subtotal_cents > 0 ? Math.round((i.total_cents * sale.discount_cents) / sale.subtotal_cents) : 0;
  };

  // Los productos comunes (sin producto) quedan fuera de todos los totales y se informan aparte.
  const commonBySale = new Map<string, number>();
  const common = { count: 0, total: 0 };
  for (const i of items) {
    if (i.product_id) continue;
    const amount = i.total_cents - shareOf(i);
    commonBySale.set(i.sale_id, (commonBySale.get(i.sale_id) ?? 0) + amount);
    common.count += 1;
    common.total += amount;
  }
  const productItems = items.filter((i) => i.product_id);
  const totalOf = (s: Sale) => s.total_cents - (commonBySale.get(s.id) ?? 0);
  // Una venta hecha sólo con productos comunes no cuenta como ticket.
  const counted = sales.filter((s) => productItems.some((i) => i.sale_id === s.id));

  // El costo de una venta es el de sus ítems.
  const costBySale = new Map<string, number>();
  for (const i of productItems) costBySale.set(i.sale_id, (costBySale.get(i.sale_id) ?? 0) + Math.round(i.unit_cost_cents * i.quantity));

  const byMethod: SalesReport['byMethod'] = {};
  for (const p of payments) byMethod[p.method] = (byMethod[p.method] ?? 0) + p.amount_cents;

  const byDay = new Map<string, number>();
  const byHour = Array.from({ length: 24 }, () => ({ total: 0, tickets: 0 }));
  const stores_ = new Map<string, Row>();
  const users_ = new Map<string, Row>();
  for (const s of counted) {
    const cost = costBySale.get(s.id) ?? 0;
    const total = totalOf(s);
    const day = localDay(s.occurred_at);
    byDay.set(day, (byDay.get(day) ?? 0) + total);
    const h = byHour[new Date(s.occurred_at).getHours()]!;
    h.total += total;
    h.tickets += 1;
    bump(stores_, s.store_id, storeName.get(s.store_id) ?? 'Sucursal', { tickets: 1, total, cost });
    bump(users_, s.user_id ?? '-', s.user_id ? (userName.get(s.user_id) ?? 'Usuario borrado') : 'Sin usuario', { tickets: 1, total, cost });
  }

  const products_ = new Map<string, Row>();
  const categories_ = new Map<string, Row>();
  for (const i of productItems) {
    const total = i.total_cents - shareOf(i);
    const cost = Math.round(i.unit_cost_cents * i.quantity);
    const product = i.product_id ? productById.get(i.product_id) : undefined;
    bump(products_, i.product_id!, product?.name ?? i.description, { quantity: i.quantity, total, cost });
    const cat = product?.category_id ?? null;
    bump(categories_, cat ?? '-', cat ? (categoryName.get(cat) ?? 'Sin categoría') : 'Sin categoría', { quantity: i.quantity, total, cost });
  }

  // Devoluciones: restan el día y la hora en que se hicieron; el vendedor sigue siendo el del ticket.
  const loaded = await loadReturns(storeId, from, to);
  const allReturns = loaded.returns.filter((r) => (userId === null || r.user_id === userId) && (sessionId === null || r.cash_session_id === sessionId));
  const returnSales = loaded.saleById;
  const returns = { count: 0, total: 0 };
  let returnedCost = 0;
  for (const r of allReturns) {
    byMethod[r.refund_method] = (byMethod[r.refund_method] ?? 0) - r.total_cents;
    if (!r.product_id) {
      common.total -= r.total_cents;
      continue;
    }
    const total = -r.total_cents;
    const cost = -Math.round(r.unit_cost_cents * r.quantity);
    returns.count += 1;
    returns.total += r.total_cents;
    returnedCost -= cost;
    const day = localDay(r.occurred_at);
    byDay.set(day, (byDay.get(day) ?? 0) + total);
    byHour[new Date(r.occurred_at).getHours()]!.total += total;
    const seller = returnSales.get(r.sale_id)?.user_id ?? null;
    bump(stores_, r.store_id, storeName.get(r.store_id) ?? 'Sucursal', { total, cost });
    bump(users_, seller ?? '-', seller ? (userName.get(seller) ?? 'Usuario borrado') : 'Sin usuario', { total, cost });
    const product = productById.get(r.product_id);
    bump(products_, r.product_id, product?.name ?? r.description, { quantity: -r.quantity, total, cost });
    const cat = product?.category_id ?? null;
    bump(categories_, cat ?? '-', cat ? (categoryName.get(cat) ?? 'Sin categoría') : 'Sin categoría', { quantity: -r.quantity, total, cost });
  }

  return {
    total: counted.reduce((t, s) => t + totalOf(s), 0) - returns.total,
    tickets: counted.length,
    cost: [...costBySale.values()].reduce((t, c) => t + c, 0) - returnedCost,
    returns,
    discount: productItems.reduce((t, i) => t + shareOf(i), 0),
    promoDiscount: productItems.filter((i) => saleById.get(i.sale_id)?.discount_label).reduce((t, i) => t + shareOf(i), 0),
    voided: { count: voided.length, total: voided.reduce((t, s) => t + s.total_cents, 0) },
    common,
    byMethod,
    byDay,
    byHour,
    byStore: [...stores_.values()].sort(byTotal),
    byUser: [...users_.values()].sort(byTotal),
    byCategory: [...categories_.values()].sort(byTotal),
    byProduct: [...products_.values()].sort(byTotal),
  };
}

export interface StockValue {
  storeId: string;
  storeName: string;
  units: number;
  /** Productos con stock positivo. */
  products: number;
  cost: number;
  price: number;
  /** Productos con stock negativo: se vendió más de lo cargado. */
  negative: number;
}

/** Stock valorizado por sucursal, a costo y a precio de venta. El stock negativo no suma. */
export async function stockValue(storeId: string | null): Promise<StockValue[]> {
  const [stock, products, stores] = await Promise.all([
    storeId ? db.stock.where('store_id').equals(storeId).toArray() : db.stock.toArray(),
    db.products.toArray(),
    db.stores.toArray(),
  ]);
  const productById = new Map(products.map((p) => [p.id, p]));
  const out = new Map<string, StockValue>();
  for (const s of stock) {
    const p = productById.get(s.product_id);
    if (!p || p.deleted_at || p.track_stock === false) continue;
    const row = out.get(s.store_id) ?? { storeId: s.store_id, storeName: stores.find((x) => x.id === s.store_id)?.name ?? 'Sucursal', units: 0, products: 0, cost: 0, price: 0, negative: 0 };
    if (s.quantity < 0) row.negative += 1;
    else if (s.quantity > 0) {
      row.products += 1;
      row.units += s.quantity;
      row.cost += Math.round(s.quantity * (p.cost_cents ?? 0));
      row.price += Math.round(s.quantity * p.price_cents);
    }
    out.set(s.store_id, row);
  }
  return [...out.values()].sort((a, b) => a.storeName.localeCompare(b.storeName));
}

export interface SlowMover {
  productId: string;
  name: string;
  category: string;
  perishable: boolean;
  stock: number;
  /** Unidades vendidas en el período. */
  sold: number;
  lastSale: string | null;
  /** Última vez que entró mercadería (compra, carga inicial, ajuste positivo o transferencia). */
  lastEntry: string | null;
  /** Días desde la última venta o, si nunca se vendió, desde que entró. null = más que lo que se mira hacia atrás. */
  idleDays: number | null;
}

/** Hasta dónde se busca la última venta o entrada. */
export const LOOKBACK_DAYS = 180;

/**
 * Productos con stock que se vendieron `maxSold` unidades o menos en los últimos `days` días.
 * Con `storeId` null suma todas las sucursales del dispositivo.
 */
export async function slowMovers(storeId: string | null, days: number, maxSold = 0, now = new Date()): Promise<SlowMover[]> {
  const since = new Date(now.getTime() - Math.max(days, LOOKBACK_DAYS) * 86_400_000).toISOString();
  const periodStart = new Date(now.getTime() - days * 86_400_000).toISOString();
  const end = now.toISOString();
  const [stock, products, categories, movements] = await Promise.all([
    storeId ? db.stock.where('store_id').equals(storeId).toArray() : db.stock.toArray(),
    db.products.toArray(),
    db.categories.toArray(),
    storeId
      ? db.stock_movements.where('[store_id+occurred_at]').between([storeId, since], [storeId, end], true, true).toArray()
      : db.stock_movements.where('occurred_at').between(since, end, true, true).toArray(),
  ]);

  const qty = new Map<string, number>();
  for (const s of stock) qty.set(s.product_id, (qty.get(s.product_id) ?? 0) + s.quantity);

  const sold = new Map<string, number>();
  const lastSale = new Map<string, string>();
  const lastEntry = new Map<string, string>();
  for (const m of movements) {
    if (m.type === 'sale' || m.type === 'sale_void') {
      if (m.occurred_at >= periodStart) sold.set(m.product_id, (sold.get(m.product_id) ?? 0) - m.quantity);
      if (m.type === 'sale' && (lastSale.get(m.product_id) ?? '') < m.occurred_at) lastSale.set(m.product_id, m.occurred_at);
    } else if (m.quantity > 0 && (lastEntry.get(m.product_id) ?? '') < m.occurred_at) {
      lastEntry.set(m.product_id, m.occurred_at);
    }
  }

  const category = new Map(categories.map((c) => [c.id, c]));
  const out: SlowMover[] = [];
  for (const p of products) {
    if (p.deleted_at || !isActiveIn(p, storeId) || p.track_stock === false) continue;
    const stockQty = qty.get(p.id) ?? 0;
    const soldQty = Math.max(0, sold.get(p.id) ?? 0);
    if (stockQty <= 0 || soldQty > maxSold) continue;
    // Recién cargado y todavía sin ventas: no tuvo tiempo de rotar.
    const entry = lastEntry.get(p.id);
    if (!lastSale.has(p.id) && entry && entry >= periodStart) continue;
    const cat = p.category_id ? category.get(p.category_id) : undefined;
    const ref = lastSale.get(p.id) ?? lastEntry.get(p.id) ?? null;
    out.push({
      productId: p.id,
      name: p.name,
      category: cat?.name ?? 'Sin categoría',
      perishable: cat?.perishable === true,
      stock: stockQty,
      sold: soldQty,
      lastSale: lastSale.get(p.id) ?? null,
      lastEntry: lastEntry.get(p.id) ?? null,
      idleDays: ref ? Math.floor((now.getTime() - new Date(ref).getTime()) / 86_400_000) : null,
    });
  }
  // Primero los que llevan más tiempo quietos; los de "más de 180 días" arriba de todo.
  return out.sort((a, b) => (b.idleDays ?? Infinity) - (a.idleDays ?? Infinity) || a.name.localeCompare(b.name));
}
