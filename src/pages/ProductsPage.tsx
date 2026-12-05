import { useMemo, useState, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/database/db';
import { deleteProducts, findProductByBarcode, searchProducts } from '@/database/repositories/products';
import { listCategories } from '@/database/repositories/categories';
import { effectiveMinStock, getAutoMinMap } from '@/database/repositories/minStock';
import { getStockMap } from '@/database/repositories/stores';
import { useAuth } from '@/contexts/AuthContext';
import { useCurrentStore } from '@/contexts/DeviceContext';
import { useDebounce } from '@/hooks/useDebounce';
import { useKeyboardWedge } from '@/scanner/useKeyboardWedge';
import { ScannerModal } from '@/scanner/ScannerModal';
import { ButtonLink, Button } from '@/components/ui/Button';
import { Card, EmptyState } from '@/components/ui/Card';
import { Input } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';
import { useToast } from '@/contexts/ToastContext';
import { ProductRow } from '@/components/products/ProductRow';
import { CategoriesModal } from '@/components/products/CategoriesModal';
import styles from './ProductsPage.module.css';

export function ProductsPage() {
  const navigate = useNavigate();
  const store = useCurrentStore();
  const { can, user } = useAuth();
  const toast = useToast();
  const [query, setQuery] = useState('');
  const [scanning, setScanning] = useState(false);
  const [editingCategories, setEditingCategories] = useState(false);
  const q = useDebounce(query);
  // Modo selección para borrar varios juntos: id → nombre (el nombre sirve para confirmar aunque cambie la búsqueda).
  const [picked, setPicked] = useState<Map<string, string> | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const results = useLiveQuery(() => searchProducts(q, 200), [q]);
  const total = useLiveQuery(() => db.products.filter((p) => !p.deleted_at).count(), [], 0);
  const categories = useLiveQuery(listCategories, [], []);
  const stock = useLiveQuery(() => getStockMap(store.id), [store.id], new Map<string, number>());
  const autoMin = useLiveQuery(() => getAutoMinMap(store.id), [store.id], new Map());
  const categoryName = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);

  /** Código escaneado: abre el producto si existe, si no lo crea con el código precargado. */
  const openByCode = async (code: string) => {
    const p = await findProductByBarcode(code);
    navigate(p ? `/productos/${p.id}` : `/productos/nuevo?codigo=${encodeURIComponent(code)}`);
  };

  useKeyboardWedge({ onScan: openByCode });

  const onSearchKey = async (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' || !query.trim()) return;
    // Un lector con el cursor en el buscador también termina acá: un código desconocido abre el alta.
    if (/^\d{6,}$/.test(query.trim())) return void (await openByCode(query.trim()));
    const p = await findProductByBarcode(query);
    if (p) navigate(`/productos/${p.id}`);
  };

  const toggle = (id: string, name: string) =>
    setPicked((prev) => {
      const next = new Map(prev);
      if (next.has(id)) next.delete(id);
      else next.set(id, name);
      return next;
    });
  const allPicked = !!picked && !!results?.length && results.every((p) => picked.has(p.id));
  const toggleAll = () =>
    setPicked((prev) => {
      const next = new Map(prev);
      for (const p of results ?? []) {
        if (allPicked) next.delete(p.id);
        else next.set(p.id, p.name);
      }
      return next;
    });
  const stopPicking = () => {
    setPicked(null);
    setConfirmDelete(false);
  };

  const onDeleteMany = async () => {
    if (!picked?.size) return;
    setDeleting(true);
    try {
      const n = await deleteProducts([...picked.keys()], user?.id ?? null);
      toast(n === 1 ? 'Se eliminó 1 producto' : `Se eliminaron ${n} productos`, 'success');
      stopPicking();
    } catch {
      toast('No se pudieron eliminar los productos', 'error');
    } finally {
      setDeleting(false);
    }
  };
  const pickedNames = picked ? [...picked.values()] : [];

  return (
    <>
      <PageHeader
        title="Productos"
        subtitle={`${total} ${total === 1 ? 'producto' : 'productos'} en el catálogo`}
        actions={
          <>
            <Button icon="trash" onClick={() => (picked ? stopPicking() : setPicked(new Map()))}>
              {picked ? 'Cancelar selección' : 'Borrar varios'}
            </Button>
            <Button onClick={() => setEditingCategories(true)}>Categorías</Button>
            {can('products.edit_price') && (
              <Button icon="cash" onClick={() => navigate('/productos/promociones')}>
                Promociones
              </Button>
            )}
            {can('sales.discount') && (
              <Button icon="cash" onClick={() => navigate('/productos/descuentos')}>
                Descuentos
              </Button>
            )}
            <Button icon="scan" onClick={() => setScanning(true)}>
              Escanear
            </Button>
            <ButtonLink to="/productos/nuevo" variant="primary" icon="plus">
              Nuevo
            </ButtonLink>
          </>
        }
      />

      <div className={styles.search}>
        <Input
          type="search"
          prefix="⌕"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onSearchKey}
          placeholder="Buscar por nombre o código…"
          autoComplete="off"
          aria-label="Buscar productos"
        />
        {picked && (
          <div className={styles.pickBar}>
            <span className={styles.pickCount}>
              {picked.size} {picked.size === 1 ? 'seleccionado' : 'seleccionados'}
            </span>
            <Button size="sm" onClick={toggleAll} disabled={!results?.length}>
              {allPicked ? 'Quitar los de la lista' : `Seleccionar los de la lista (${results?.length ?? 0})`}
            </Button>
            <Button size="sm" onClick={stopPicking}>
              Cancelar
            </Button>
            <Button size="sm" variant="danger" icon="trash" disabled={picked.size === 0} onClick={() => setConfirmDelete(true)}>
              Eliminar ({picked.size})
            </Button>
          </div>
        )}
      </div>

      <Card className={styles.list}>
        {results === undefined ? null : results.length === 0 ? (
          q ? (
            <EmptyState icon="search" title="Sin resultados">
              <p>No hay productos que coincidan con “{q}”.</p>
              <ButtonLink to={`/productos/nuevo?nombre=${encodeURIComponent(q)}`} variant="primary" icon="plus">
                Crear “{q}”
              </ButtonLink>
            </EmptyState>
          ) : (
            <EmptyState icon="products" title="Todavía no hay productos">
              <p>Cargá el primero a mano o escaneando su código con el celular o el lector.</p>
              <ButtonLink to="/productos/nuevo" variant="primary" icon="plus">
                Nuevo producto
              </ButtonLink>
            </EmptyState>
          )
        ) : (
          results.map((p) => (
            <ProductRow
              key={p.id}
              product={p}
              categoryName={p.category_id ? categoryName.get(p.category_id) : undefined}
              stock={stock.get(p.id) ?? 0}
              showMargin={can('products.view_cost')}
              minStock={effectiveMinStock(p, autoMin)}
              {...(picked && { selected: picked.has(p.id), onToggle: () => toggle(p.id, p.name) })}
            />
          ))
        )}
      </Card>

      <ScannerModal open={scanning} onClose={() => setScanning(false)} onDetected={(c) => void openByCode(c)} />
      {editingCategories && <CategoriesModal onClose={() => setEditingCategories(false)} />}
      <Modal
        open={confirmDelete}
        title={pickedNames.length === 1 ? 'Eliminar 1 producto' : `Eliminar ${pickedNames.length} productos`}
        onClose={() => setConfirmDelete(false)}
        footer={
          <>
            <Button onClick={() => setConfirmDelete(false)}>Cancelar</Button>
            <Button variant="danger" disabled={deleting} onClick={() => void onDeleteMany()}>
              {deleting ? 'Eliminando…' : 'Eliminar'}
            </Button>
          </>
        }
      >
        <p>Dejan de aparecer en el catálogo y en la venta. El historial de ventas y movimientos se conserva.</p>
        <ul className={styles.pickList}>
          {pickedNames.slice(0, 12).map((n, i) => (
            <li key={i}>{n}</li>
          ))}
          {pickedNames.length > 12 && <li className="muted">y {pickedNames.length - 12} más</li>}
        </ul>
      </Modal>
    </>
  );
}
