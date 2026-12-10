import { db } from '../db';
import { pesos, type Cell } from '@/services/csv';
import { isActiveIn, tracksStock } from './products';
import { getStockMap } from './stores';
import type { Store } from '@/types/domain';

/** Avisos para revisar el costo contra la factura. */
export function costWarning(costCents: number, priceCents: number): string {
  if (priceCents <= 0) return 'Sin precio';
  if (costCents <= 0) return 'Sin costo';
  if (costCents > priceCents) return 'Costo mayor al precio';
  return '';
}

/**
 * El catálogo entero para Excel: una fila por producto, con el stock y el estado del local.
 * Sin permiso para ver costos, no salen ni el costo ni la ganancia.
 */
export async function catalogCsv(store: Pick<Store, 'id' | 'name'>, showCost: boolean): Promise<{ header: string[]; rows: Cell[][] }> {
  const [products, categories, barcodes, stock] = await Promise.all([db.products.toArray(), db.categories.toArray(), db.barcodes.toArray(), getStockMap(store.id)]);
  const category = new Map(categories.map((c) => [c.id, c.name]));
  const codes = new Map<string, string[]>();
  for (const b of barcodes) if (!b.deleted_at) codes.set(b.product_id, [...(codes.get(b.product_id) ?? []), b.code]);

  const header = ['Producto', 'Marca', 'Categoría', 'Códigos', 'Unidad'];
  if (showCost) header.push('Costo');
  header.push('Precio');
  if (showCost) header.push('Ganancia %', 'Revisar');
  header.push(`Stock en ${store.name}`, `Estado en ${store.name}`);

  const rows = products
    .filter((p) => !p.deleted_at)
    .sort((a, b) => a.name.localeCompare(b.name, 'es'))
    .map((p) => {
      const row: Cell[] = [p.name, p.brand ?? '', p.category_id ? (category.get(p.category_id) ?? '') : '', (codes.get(p.id) ?? []).join(' '), p.unit === 'kg' ? 'Kg' : 'Unidad'];
      if (showCost) row.push(pesos(p.cost_cents));
      row.push(pesos(p.price_cents));
      if (showCost) row.push(p.price_cents > 0 ? Math.round(((p.price_cents - p.cost_cents) / p.price_cents) * 1000) / 10 : null, costWarning(p.cost_cents, p.price_cents));
      row.push(tracksStock(p) ? (stock.get(p.id) ?? 0) : 'Ilimitado', isActiveIn(p, store.id) ? 'Activo' : 'Inactivo');
      return row;
    });
  return { header, rows };
}
