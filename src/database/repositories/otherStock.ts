import { db } from '../db';
import { getMeta } from '../meta';

/** Stock de todas las sucursales, tal como lo mandó el servidor en la última sincronización. */
export const OTHER_STOCK_KEY = 'stock_by_store';

export interface OtherStockSnapshot {
  at: string;
  rows: { store_id: string; product_id: string; quantity: number }[];
}

export interface StockElsewhere {
  storeName: string;
  quantity: number;
}

/** Por producto, cuánto hay en las otras sucursales (sólo las que tienen). Vacío si nunca se sincronizó. */
export async function stockInOtherStores(storeId: string): Promise<Map<string, StockElsewhere[]>> {
  const snap = await getMeta<OtherStockSnapshot>(OTHER_STOCK_KEY);
  const out = new Map<string, StockElsewhere[]>();
  if (!snap) return out;
  const names = new Map((await db.stores.toArray()).map((s) => [s.id, s.name]));
  for (const r of snap.rows) {
    if (r.store_id === storeId || r.quantity <= 0) continue;
    const list = out.get(r.product_id) ?? [];
    list.push({ storeName: names.get(r.store_id) ?? 'Otra sucursal', quantity: r.quantity });
    out.set(r.product_id, list);
  }
  return out;
}
