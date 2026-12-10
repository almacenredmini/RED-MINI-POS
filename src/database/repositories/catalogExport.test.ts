import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db';
import { catalogCsv, costWarning } from './catalogExport';
import { deleteProduct, saveProduct, setProductsActive, type ProductInput } from './products';

const base: ProductInput = { name: 'Fernet 750', brand: 'Branca', sku: null, category_id: null, unit: 'unit', cost_cents: 1200000, price_cents: 2000000, min_stock: 0, auto_min_stock: false, active: true, barcodes: ['779'] };
const ORO = { id: 'oro', name: 'Oroño' };

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('exportar el catálogo', () => {
  it('una fila por producto con costo, ganancia, aviso, stock y estado del local', async () => {
    const f = await saveProduct({ ...base, stock_adjustment: { store_id: 'oro', user_id: null, quantity: 5 } });
    await saveProduct({ ...base, name: 'Cinzano', brand: null, cost_cents: 0, price_cents: 800000, barcodes: [], track_stock: false });
    const gone = await saveProduct({ ...base, name: 'Borrado', barcodes: [] });
    await deleteProduct(gone.id);
    await setProductsActive([f.id], false, 'oro');

    const { header, rows } = await catalogCsv(ORO, true);
    expect(header).toEqual(['Producto', 'Marca', 'Categoría', 'Códigos', 'Unidad', 'Costo', 'Precio', 'Ganancia %', 'Revisar', 'Stock en Oroño', 'Estado en Oroño']);
    expect(rows).toEqual([
      ['Cinzano', '', '', '', 'Unidad', 0, 8000, 100, 'Sin costo', 'Ilimitado', 'Activo'],
      ['Fernet 750', 'Branca', '', '779', 'Unidad', 12000, 20000, 40, '', 5, 'Inactivo'],
    ]);
  });

  it('sin permiso de costos no salen costo ni ganancia', async () => {
    await saveProduct(base);
    const { header, rows } = await catalogCsv(ORO, false);
    expect(header).not.toContain('Costo');
    expect(header).not.toContain('Ganancia %');
    expect(rows[0]).toHaveLength(header.length);
  });

  it('avisa los costos para revisar', () => {
    expect(costWarning(0, 1000)).toBe('Sin costo');
    expect(costWarning(1350100, 300000)).toBe('Costo mayor al precio');
    expect(costWarning(500, 0)).toBe('Sin precio');
    expect(costWarning(500, 1000)).toBe('');
  });
});
