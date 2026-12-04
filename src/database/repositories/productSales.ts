import { db } from '../db';

/** Cuántas compras se llevaron esa cantidad de unidades (1, 2, 3, 4 a 5, 6 a 11, 12 o más). */
export interface QuantityBucket {
  label: string;
  tickets: number;
}

export interface ProductSalesSummary {
  units: number;
  tickets: number;
  /** Unidades por compra, en promedio. */
  average: number;
  /** La compra más grande del período. */
  biggest: { quantity: number; occurred_at: string } | null;
  buckets: QuantityBucket[];
  /** Las compras con más unidades, de mayor a menor (máximo 5). */
  top: { quantity: number; occurred_at: string; number: string }[];
}

const BUCKETS: { label: string; min: number; max: number }[] = [
  { label: '1 unidad', min: 0, max: 1 },
  { label: '2 unidades', min: 1, max: 2 },
  { label: '3 unidades', min: 2, max: 3 },
  { label: '4 a 5', min: 3, max: 5 },
  { label: '6 a 11', min: 5, max: 11 },
  { label: '12 o más', min: 11, max: Infinity },
];

/**
 * Lo vendido de un producto en el período (`from` incluido, `to` excluido), por sucursal o en todas.
 * Cuenta sólo tickets cobrados (no los anulados) y descuenta lo devuelto de cada ticket.
 */
export async function productSales(productId: string, storeId: string | null, from: string, to: string): Promise<ProductSalesSummary> {
  const items = await db.sale_items.where('product_id').equals(productId).toArray();
  const sales = new Map((await db.sales.bulkGet([...new Set(items.map((i) => i.sale_id))])).filter((s) => s !== undefined).map((s) => [s.id, s]));
  const returned = new Map<string, number>();
  for (const r of await db.sale_returns.where('sale_id').anyOf([...sales.keys()]).toArray()) {
    if (r.product_id === productId) returned.set(r.sale_id, (returned.get(r.sale_id) ?? 0) + r.quantity);
  }

  // Un ticket puede tener el producto en más de una línea: se suma como una sola compra.
  const perSale = new Map<string, number>();
  for (const item of items) {
    const sale = sales.get(item.sale_id);
    if (!sale || sale.status !== 'completed' || sale.occurred_at < from || sale.occurred_at >= to) continue;
    if (storeId !== null && sale.store_id !== storeId) continue;
    perSale.set(sale.id, (perSale.get(sale.id) ?? 0) + item.quantity);
  }

  const purchases = [...perSale]
    .map(([saleId, qty]) => ({ sale: sales.get(saleId)!, quantity: Math.round((qty - (returned.get(saleId) ?? 0)) * 1000) / 1000 }))
    .filter((p) => p.quantity > 0);

  const units = Math.round(purchases.reduce((t, p) => t + p.quantity, 0) * 1000) / 1000;
  const sorted = [...purchases].sort((a, b) => b.quantity - a.quantity || b.sale.occurred_at.localeCompare(a.sale.occurred_at));
  return {
    units,
    tickets: purchases.length,
    average: purchases.length ? Math.round((units / purchases.length) * 10) / 10 : 0,
    biggest: sorted[0] ? { quantity: sorted[0].quantity, occurred_at: sorted[0].sale.occurred_at } : null,
    buckets: BUCKETS.map((b) => ({ label: b.label, tickets: purchases.filter((p) => p.quantity > b.min && p.quantity <= b.max).length })),
    top: sorted.slice(0, 5).map((p) => ({ quantity: p.quantity, occurred_at: p.sale.occurred_at, number: p.sale.number })),
  };
}
