import { db } from '../db';
import { getMeta, setMeta } from '../meta';
import { nowISO } from '@/services/id';
import type { Product, StoreMinStock } from '@/types/domain';
import { listSales } from './sales';
import { stockInOtherStores, type StockElsewhere } from './otherStock';
import { isActiveIn } from './products';
import { getStockMap } from './stores';


/** 00:00 hora local del día de `date`. */
export function dayStart(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** El día que se usa para "lo que debería tener": el mismo día de la semana pasada (hoy lunes, el lunes anterior). */
export function minStockWindow(now: Date = new Date()): { from: Date; to: Date } {
  const today = dayStart(now);
  return {
    from: new Date(today.getFullYear(), today.getMonth(), today.getDate() - 7),
    to: new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6),
  };
}

/**
 * Recalcula lo que debería tener cada producto de una sucursal: lo que se vendió el mismo día de la semana
 * pasada, que es lo que se espera vender hoy. Se recalcula todos los días.
 */
export async function recalcMinStock(storeId: string, now: Date = new Date()): Promise<void> {
  const { from, to } = minStockWindow(now);

  const sold = await soldBetween(storeId, from, to);

  const computedAt = nowISO();
  const rows: StoreMinStock[] = [...sold].map(([productId, units]) => ({
    id: `${storeId}:${productId}`,
    store_id: storeId,
    product_id: productId,
    // Se redondea para arriba: medio kilo vendido pide tener al menos 1.
    min_stock: Math.ceil(units),
    weekly_avg: units,
    computed_at: computedAt,
  }));

  await db.transaction('rw', db.store_min_stock, db.meta, async () => {
    await db.store_min_stock.where('store_id').equals(storeId).delete();
    await db.store_min_stock.bulkPut(rows);
    await setMeta(dayKey(storeId), dayStart(now).toISOString());
  });
}

/** Unidades vendidas por producto entre dos fechas (sin anuladas). */
async function soldBetween(storeId: string, from: Date, to: Date): Promise<Map<string, number>> {
  const sales = (await listSales(storeId, from.toISOString(), to.toISOString())).filter((s) => s.status === 'completed');
  const items = await db.sale_items.where('sale_id').anyOf(sales.map((s) => s.id)).toArray();
  const sold = new Map<string, number>();
  for (const i of items) {
    if (i.product_id) sold.set(i.product_id, (sold.get(i.product_id) ?? 0) + i.quantity);
  }
  return sold;
}

/** Para cuántos días se calcula lo que falta: 0 = hoy; 1, 3 o 5 = desde mañana. */
export type Horizon = 0 | 1 | 3 | 5;

export interface HorizonDays {
  /** Los días que tiene que cubrir el stock. */
  days: Date[];
  /** Los mismos días de la semana pasada, de donde salen las ventas: [from, to). */
  from: Date;
  to: Date;
}

/** Hoy miércoles y 3 días: cubre jueves, viernes y sábado, y mira jueves, viernes y sábado pasados. */
export function horizonDays(horizon: Horizon, now: Date = new Date()): HorizonDays {
  const today = dayStart(now);
  const at = (offset: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
  const first = horizon === 0 ? 0 : 1;
  const count = horizon === 0 ? 1 : horizon;
  const days = Array.from({ length: count }, (_, i) => at(first + i));
  return { days, from: at(first - 7), to: at(first + count - 7) };
}

const dayKey = (storeId: string) => `min_stock_day:${storeId}`;

/** Se ejecuta al entrar a la sucursal y cada tanto con la app abierta: recalcula una vez por día. */
export async function recalcMinStockIfNewDay(storeId: string, now: Date = new Date()): Promise<void> {
  const last = await getMeta<string>(dayKey(storeId));
  if (last !== dayStart(now).toISOString()) await recalcMinStock(storeId, now);
}

export async function getAutoMinMap(storeId: string): Promise<Map<string, StoreMinStock>> {
  const rows = await db.store_min_stock.where('store_id').equals(storeId).toArray();
  return new Map(rows.map((r) => [r.product_id, r]));
}

/** Sin ventas suficientes, o con el cálculo apagado, vale el mínimo cargado a mano. */
export function effectiveMinStock(product: Pick<Product, 'id' | 'min_stock' | 'auto_min_stock'>, auto: Map<string, StoreMinStock>): number {
  if (!product.auto_min_stock) return product.min_stock;
  return auto.get(product.id)?.min_stock ?? product.min_stock;
}

export interface Shortage {
  product: Product;
  /** Lo que debería haber: lo vendido el mismo día de la semana pasada, o el mínimo cargado a mano. */
  should: number;
  have: number;
  missing: number;
  /** true = sale de las ventas de ese día; false = mínimo cargado a mano. */
  fromSales: boolean;
  /** Lo que hay en las otras sucursales, para pedirlo de ahí. */
  elsewhere: StockElsewhere[];
}

/**
 * Todo lo que falta en la sucursal para cubrir los días elegidos: lo que se vendió esos mismos días la semana
 * pasada, menos lo que hay. "Falta" es la compra sugerida. Lo que más falta, primero.
 */
export async function listShortages(storeId: string, horizon: Horizon = 0, now: Date = new Date()): Promise<Shortage[]> {
  const { from, to } = horizonDays(horizon, now);
  const [products, stock, sold, others] = await Promise.all([
    db.products.filter((p) => !p.deleted_at && isActiveIn(p, storeId) && p.track_stock !== false).toArray(),
    getStockMap(storeId),
    // Hoy sale de lo ya calculado a la mañana; para los otros días se suma al momento.
    horizon === 0 ? getAutoMinMap(storeId).then((m) => new Map([...m].map(([id, r]) => [id, r.weekly_avg]))) : soldBetween(storeId, from, to),
    stockInOtherStores(storeId),
  ]);
  return products
    .map((p) => {
      const units = p.auto_min_stock ? sold.get(p.id) : undefined;
      const should = units !== undefined ? Math.ceil(units) : p.min_stock;
      const have = stock.get(p.id) ?? 0;
      // El stock negativo es mercadería sin cargar, no una deuda: para la compra sugerida cuenta como 0.
      return { product: p, should, have, missing: should - Math.max(have, 0), fromSales: units !== undefined, elsewhere: others.get(p.id) ?? [] };
    })
    .filter((s) => s.should > 0 && s.missing > 0)
    .sort((a, b) => b.missing - a.missing || a.product.name.localeCompare(b.product.name, 'es'));
}

/** Productos con stock negativo en la sucursal: se vendió algo que nunca se cargó. Hay que revisarlos. */
export async function listNegativeStock(storeId: string): Promise<{ product: Product; have: number }[]> {
  const stock = await getStockMap(storeId);
  const products = await db.products.filter((p) => isActiveIn(p, storeId) && !p.deleted_at && p.track_stock !== false && (stock.get(p.id) ?? 0) < 0).toArray();
  return products.map((product) => ({ product, have: stock.get(product.id) ?? 0 })).sort((a, b) => a.have - b.have || a.product.name.localeCompare(b.product.name));
}
