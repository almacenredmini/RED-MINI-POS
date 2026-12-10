import { db } from '../db';
import { getDeviceId } from '../meta';
import { enqueue, newMeta, touchMeta } from '../outbox';
import { nowISO, uuidv7 } from '@/services/id';
import { buildSearchWords, tokenize } from '@/services/search';
import { recordCost } from './costs';
import { logProductChange } from './productChanges';
import { applyStockMovement } from './stock';
import type { Barcode, Product, ProductUnit, UUID } from '@/types/domain';

export interface ProductInput {
  name: string;
  brand: string | null;
  sku: string | null;
  category_id: UUID | null;
  unit: ProductUnit;
  cost_cents: number;
  price_cents: number;
  min_stock: number;
  auto_min_stock: boolean;
  /** Con `active_store`, vale sólo para ese local; sin él, para todos. */
  active: boolean;
  active_store?: UUID;
  barcodes: string[];
  /** Entrada (+) o salida (-) de stock que se guarda junto con el producto. */
  stock_adjustment?: { store_id: UUID; user_id: UUID | null; quantity: number };
  /** false = stock ilimitado. Sin valor: queda como estaba (nuevo = controla stock). */
  track_stock?: boolean;
  /** Quién hace el cambio (para el Reporte de movimientos). */
  user_id?: UUID | null;
  /** undefined = sin cambios; null = quitar imagen; Blob = reemplazar. */
  image?: Blob | null;
}

export class DuplicateBarcodeError extends Error {
  constructor(
    public readonly code: string,
    public readonly productId: string,
  ) {
    super(`El código ${code} ya pertenece a otro producto`);
    this.name = 'DuplicateBarcodeError';
  }
}

const TABLES = [db.products, db.barcodes, db.product_images, db.product_cost_history, db.product_changes, db.stock, db.stock_movements, db.sync_queue] as const;

export async function findProductByBarcode(code: string): Promise<Product | undefined> {
  const bc = await db.barcodes.where('code').equals(code.trim()).first();
  if (!bc || bc.deleted_at) return undefined;
  const p = await db.products.get(bc.product_id);
  return p && !p.deleted_at ? p : undefined;
}

/**
 * Búsqueda: código exacto primero; luego por prefijo de cada palabra (AND).
 * Usa el índice multi-entry `search_words` para la primera palabra y filtra el resto en memoria.
 */
export type ProductStatusFilter = 'all' | 'active' | 'inactive';

/** Se puede vender en ese local. Un producto con `active = false` está inactivo en todos. */
export const isActiveIn = (p: Pick<Product, 'active' | 'inactive_stores'>, storeId: UUID | null) => p.active && (!storeId || !(p.inactive_stores ?? []).includes(storeId));

const matchesStatus = (p: Product, status: ProductStatusFilter, storeId: UUID | null) => status === 'all' || (status === 'active') === isActiveIn(p, storeId);

/** Prende o apaga el producto sólo en un local, sin tocar los demás. */
export function withActiveIn(p: Pick<Product, 'active' | 'inactive_stores'>, storeId: UUID, active: boolean, storeIds: UUID[]): Pick<Product, 'active' | 'inactive_stores'> {
  if (!p.active && !active) return { active: false, inactive_stores: p.inactive_stores ?? [] };
  // Inactivo del todo (de antes): queda apagado en los demás locales.
  const off = new Set(p.active ? (p.inactive_stores ?? []) : storeIds);
  if (active) off.delete(storeId);
  else off.add(storeId);
  return { active: true, inactive_stores: [...off].sort() };
}

async function storeNames(): Promise<Map<UUID, string>> {
  const stores = await db.stores.toArray();
  return new Map(stores.filter((s) => !s.deleted_at).map((s) => [s.id, s.name]));
}

const activeLabel = (p: Product, storeId: UUID, stores: Map<UUID, string>) => `${isActiveIn(p, storeId) ? 'Activo' : 'Inactivo'} en ${stores.get(storeId) ?? 'el local'}`;

export async function searchProducts(query: string, limit = 50, status: ProductStatusFilter = 'all', storeId: UUID | null = null): Promise<Product[]> {
  const q = query.trim();
  if (q === '') {
    const all = await db.products.orderBy('name').filter((p) => !p.deleted_at && matchesStatus(p, status, storeId)).limit(limit).toArray();
    return all;
  }

  const found = await findProductByBarcode(q);
  const byCode = found && matchesStatus(found, status, storeId) ? found : undefined;
  const tokens = tokenize(q);
  const [first, ...rest] = tokens;
  if (!first) return byCode ? [byCode] : [];

  const candidates = await db.products
    .where('search_words')
    .startsWith(first)
    .distinct()
    .filter((p) => !p.deleted_at && matchesStatus(p, status, storeId) && rest.every((t) => p.search_words.some((w) => w.startsWith(t))))
    .limit(limit)
    .toArray();

  candidates.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  if (byCode && !candidates.some((p) => p.id === byCode.id)) candidates.unshift(byCode);
  return candidates;
}

export async function getProductBarcodes(productId: string): Promise<Barcode[]> {
  const rows = await db.barcodes.where('product_id').equals(productId).toArray();
  return rows.filter((b) => !b.deleted_at);
}

export async function saveProduct(input: ProductInput, existingId?: string): Promise<Product> {
  const deviceId = await getDeviceId();
  const codes = [...new Set(input.barcodes.map((c) => c.trim()).filter(Boolean))];
  const stores = await storeNames();

  return db.transaction('rw', TABLES, async () => {
    const id = existingId ?? uuidv7();

    for (const code of codes) {
      const owner = await db.barcodes.where('code').equals(code).first();
      if (owner && !owner.deleted_at && owner.product_id !== id) {
        throw new DuplicateBarcodeError(code, owner.product_id);
      }
    }

    const previous = existingId ? await db.products.get(existingId) : undefined;
    const hasImage = input.image === undefined ? (previous?.has_image ?? false) : input.image !== null;

    const fields = {
      name: input.name.trim(),
      brand: input.brand?.trim() || null,
      sku: input.sku?.trim() || null,
      category_id: input.category_id,
      unit: input.unit,
      cost_cents: input.cost_cents,
      price_cents: input.price_cents,
      min_stock: input.min_stock,
      auto_min_stock: input.auto_min_stock,
      ...(input.active_store
        ? withActiveIn(previous ?? { active: true }, input.active_store, input.active, [...stores.keys()])
        : { active: input.active, inactive_stores: previous?.inactive_stores ?? [] }),
      track_stock: input.track_stock ?? tracksStock(previous),
      has_image: hasImage,
      search_words: buildSearchWords(input.name, input.brand, input.sku),
    };

    const product: Product = previous
      ? { ...touchMeta(previous, deviceId), ...fields }
      : { id, image_path: null, ...newMeta(deviceId), ...fields };

    await db.products.put(product);
    await enqueue('products', id, 'upsert', toSyncProduct(product));

    const oldCodes = previous ? (await getProductBarcodes(id)).map((b) => b.code).sort() : [];
    await syncBarcodes(id, codes, deviceId);
    const newCodes = [...codes].sort();
    const label = (track: boolean) => (track ? 'Controla stock' : 'Ilimitado');
    const extra = {
      ...(previous && oldCodes.join(',') !== newCodes.join(',') && { barcodes: [oldCodes.join(', '), newCodes.join(', ')] as [unknown, unknown] }),
      ...(previous && tracksStock(previous) !== tracksStock(product) && { track_stock: [label(tracksStock(previous)), label(tracksStock(product))] as [unknown, unknown] }),
      ...(previous && input.active_store && isActiveIn(previous, input.active_store) !== isActiveIn(product, input.active_store) && { active: [activeLabel(previous, input.active_store, stores), activeLabel(product, input.active_store, stores)] as [unknown, unknown] }),
    };
    await logProductChange(previous, product, { source: 'manual', userId: input.user_id ?? null, deviceId }, Object.keys(extra).length ? extra : undefined);

    if (previous ? previous.cost_cents !== input.cost_cents : input.cost_cents > 0) {
      await recordCost(id, input.cost_cents, deviceId);
    }

    if (input.image === null) await db.product_images.delete(id);
    else if (input.image) await db.product_images.put({ product_id: id, blob: input.image, updated_at: nowISO() });

    // Un producto de stock ilimitado no lleva movimientos de stock.
    if (input.stock_adjustment && tracksStock(product)) {
      const { store_id, user_id, quantity } = input.stock_adjustment;
      await applyStockMovement({
        id: uuidv7(),
        store_id,
        product_id: id,
        type: 'adjustment',
        kind: quantity > 0 ? 'entry' : 'exit',
        quantity,
        unit_cost_cents: input.cost_cents,
        reason: 'Ajuste desde la ficha del producto',
        reference_type: null,
        reference_id: null,
        user_id,
        device_id: deviceId,
        occurred_at: nowISO(),
      });
    }

    return product;
  });
}

async function syncBarcodes(productId: string, codes: string[], deviceId: string) {
  const current = await db.barcodes.where('product_id').equals(productId).toArray();

  for (const bc of current) {
    if (!bc.deleted_at && !codes.includes(bc.code)) {
      const removed = { ...touchMeta(bc, deviceId), deleted_at: nowISO() };
      await db.barcodes.put(removed);
      await enqueue('barcodes', bc.id, 'upsert', removed);
    }
  }

  for (const code of codes) {
    const existing = await db.barcodes.where('code').equals(code).first();
    if (existing && !existing.deleted_at) continue;

    // Un código borrado lógicamente se reactiva (el índice único impide duplicarlo).
    const bc: Barcode = existing
      ? { ...touchMeta(existing, deviceId), product_id: productId, deleted_at: null }
      : { id: uuidv7(), code, product_id: productId, pack_qty: 1, ...newMeta(deviceId) };
    await db.barcodes.put(bc);
    await enqueue('barcodes', bc.id, 'upsert', bc);
  }
}

export async function deleteProduct(id: string, userId: UUID | null = null): Promise<void> {
  const deviceId = await getDeviceId();
  await db.transaction('rw', TABLES, async () => {
    const p = await db.products.get(id);
    if (!p) return;
    const removed = { ...touchMeta(p, deviceId), deleted_at: nowISO(), active: false };
    await db.products.put(removed);
    await enqueue('products', id, 'upsert', toSyncProduct(removed));
    await syncBarcodes(id, [], deviceId);
    await logProductChange(p, removed, { source: 'manual', userId, deviceId });
  });
}

/**
 * Activa o desactiva varios de una vez, sólo en ese local (los locales comparten los códigos, no el stock).
 * Un producto inactivo no se puede vender ahí, pero sigue en el catálogo. Devuelve cuántos cambió.
 */
export async function setProductsActive(ids: string[], active: boolean, storeId: UUID, userId: UUID | null = null): Promise<number> {
  const deviceId = await getDeviceId();
  const stores = await storeNames();
  return db.transaction('rw', TABLES, async () => {
    let count = 0;
    for (const id of new Set(ids)) {
      const p = await db.products.get(id);
      if (!p || p.deleted_at || isActiveIn(p, storeId) === active) continue;
      const next = { ...touchMeta(p, deviceId), ...withActiveIn(p, storeId, active, [...stores.keys()]) };
      await db.products.put(next);
      await enqueue('products', id, 'upsert', toSyncProduct(next));
      await logProductChange(p, next, { source: 'manual', userId, deviceId }, { active: [activeLabel(p, storeId, stores), activeLabel(next, storeId, stores)] });
      count++;
    }
    return count;
  });
}

/** Borra varios de una vez (los mismos pasos que uno solo, cada uno con su registro de cambio). Devuelve cuántos borró. */
export async function deleteProducts(ids: string[], userId: UUID | null = null): Promise<number> {
  let count = 0;
  for (const id of new Set(ids)) {
    const p = await db.products.get(id);
    if (!p || p.deleted_at) continue;
    await deleteProduct(id, userId);
    count++;
  }
  return count;
}

/** Los productos sin el campo (cargados antes) controlan stock. */
export const tracksStock = (p: Pick<Product, 'track_stock'> | undefined) => p?.track_stock !== false;

export function toSyncProduct(p: Product) {
  const { search_words: _sw, has_image: _hi, ...rest } = p;
  return rest;
}
