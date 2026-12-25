import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useCurrentStore } from '@/contexts/DeviceContext';
import { useToast } from '@/contexts/ToastContext';
import { db } from '@/database/db';
import { AccountError } from '@/database/repositories/accounts';
import { getOpenSession } from '@/database/repositories/cash';
import { WithdrawModal } from '@/components/cash/CashModals';
import { findProductByBarcode, isActiveIn } from '@/database/repositories/products';
import { createSale } from '@/database/repositories/sales';
import { useCart } from '@/hooks/useCart';
import { useHotkeys } from '@/hooks/useHotkeys';
import { scanFeedback } from '@/scanner/feedback';
import { ScannerModal } from '@/scanner/ScannerModal';
import { useKeyboardWedge } from '@/scanner/useKeyboardWedge';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/Card';
import { Input } from '@/components/ui/Field';
import { CartLines } from '@/components/pos/CartLines';
import { DiscountModal } from '@/components/pos/DiscountModal';
import { PaymentModal, type PromoOffer, type PromoOffers } from '@/components/pos/PaymentModal';
import { listPromos } from '@/database/repositories/cashPromos';
import { listProductPromos } from '@/database/repositories/productPromos';
import { dayKey } from '@/database/repositories/tasks';
import { withProductPromos } from '@/services/productPromo';
import { ALL_METHODS, computeDiscount } from '@/services/cashPromo';
import { useLiveQuery } from 'dexie-react-hooks';
import { ProductSearchModal } from '@/components/pos/ProductSearchModal';
import { addCommonLine, addLine, cartTotals, changeQuantity, EMPTY_CART, removeLine, type Cart } from '@/services/cart';
import { logCartRemoval, removedBetween } from '@/database/repositories/cartRemovals';
import { ClearCartModal } from '@/components/pos/ClearCartModal';
import { CommonProductModal } from '@/components/pos/CommonProductModal';
import { HeldCartsModal } from '@/components/pos/HeldCartsModal';
import { holdCart, listHeldCarts, takeHeldCart } from '@/database/repositories/heldCarts';
import { DayTicketsModal } from '@/components/sales/DayTicketsModal';
import { uuidv7 } from '@/services/id';
import { formatMoney } from '@/services/money';
import type { PaymentDraft } from '@/services/payment';
import { printHtml, renderTicketHtml } from '@/services/ticket';
import type { DiscountMethod, Product } from '@/types/domain';
import styles from '@/components/pos/Pos.module.css';

type Dialog = 'search' | 'pay' | 'discount' | 'camera' | 'common' | 'tickets' | 'held' | 'clear' | null;

/** Debajo del total: cuánto queda con el descuento de cada forma de pago. */
const SUMMARY_TEXT: Record<DiscountMethod, string> = { cash: 'En efectivo', card: 'Con tarjeta', transfer: 'Con transferencia' };

/** Un lector escribe mucho más rápido: un + o - pegado a otra tecla es parte de un código, no un atajo. */
const MIN_MANUAL_KEY_GAP_MS = 120;

/** En un celular, enfocar el recuadro abriría el teclado y taparía la venta. */
const hasPhysicalKeyboard = () => window.matchMedia('(hover: hover)').matches;

export function PosPage() {
  const store = useCurrentStore();
  const { user, can } = useAuth();
  const toast = useToast();
  const { cart, setCart, loaded } = useCart();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  const openCash = useLiveQuery(() => getOpenSession(), []);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [lastScan, setLastScan] = useState<string | null>(null);
  const [saleId, setSaleId] = useState(uuidv7);
  const keyGap = useRef(Infinity);
  /** Tecla anterior: un + o - rápido después de otro + o - es el cajero, no el lector. */
  const prevKey = useRef('');
  const [code, setCode] = useState('');
  const [searchText, setSearchText] = useState('');
  const box = useRef<HTMLInputElement>(null);
  // En el celular el total queda fijo abajo y tapa el final de la lista: se deja lugar según lo que mide.
  const page = useRef<HTMLDivElement>(null);
  const summary = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = summary.current;
    if (!el) return;
    const fit = () => page.current?.style.setProperty('--summary-h', `${el.offsetHeight}px`);
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /** Vuelve al recuadro salvo que haya un diálogo abierto o el usuario esté en otro campo. */
  const focusBox = useCallback(() => {
    if (!hasPhysicalKeyboard() || document.querySelector('dialog[open]')) return;
    const active = document.activeElement;
    if (active instanceof HTMLInputElement || active instanceof HTMLSelectElement) return;
    box.current?.focus();
  }, []);

  // Promos por cantidad: el carrito guarda el precio normal y el precio promo se aplica al mostrar y al vender.
  const productPromos = useLiveQuery(() => listProductPromos(store.id), [store.id], []);
  const priced = withProductPromos(cart, productPromos, dayKey());
  const totals = cartTotals(priced);
  const promos = useLiveQuery(() => listPromos(store.id), [store.id], []);
  // Categoría de cada producto del carrito: decide qué descuentos le tocan.
  const productIds = cart.lines.filter((l) => !l.common).map((l) => l.product_id).join(',');
  const lineCategory = useLiveQuery(
    async () => {
      const ids = productIds ? productIds.split(',') : [];
      const found = await db.products.bulkGet(ids);
      return new Map(found.flatMap((p) => (p ? [[p.id, p.category_id] as const] : [])));
    },
    [productIds],
    new Map<string, string | null>(),
  );
  const categoryNames = useLiveQuery(async () => new Map((await db.categories.toArray()).map((c) => [c.id, c.name])), [], new Map<string, string>());
  // Descuentos por forma de pago. No se suman a un descuento manual. Se evalúan en cada render: valen el día y la hora de ahora.
  const promoOffers: PromoOffers = {};
  if (!cart.discount) {
    for (const method of ALL_METHODS) {
      const r = computeDiscount(priced.lines, (id) => lineCategory.get(id), promos, method);
      if (!r) continue;
      const skipped = r.skippedCategories.map((c) => (c ? (categoryNames.get(c) ?? 'Sin categoría') : 'Sin categoría'));
      promoOffers[method] = { label: r.label, discount: r.discount, note: skipped.length ? `Sin descuento: ${[...new Set(skipped)].join(', ')}` : null };
    }
  }
  const canDiscount = can('sales.discount');
  const canReturn = can('sales.void');
  const selected = cart.lines.find((l) => l.product_id === selectedId) ?? cart.lines.at(-1) ?? null;

  const addProduct = (p: Product, barcode: string | null) => {
    setCart((c) => addLine(c, { product_id: p.id, name: p.name, barcode, unit: p.unit, unit_price_cents: p.price_cents, unit_cost_cents: p.cost_cents }));
    setSelectedId(p.id);
  };

  const addByCode = async (code: string, beep: boolean) => {
    const p = await findProductByBarcode(code);
    if (!p || !isActiveIn(p, store.id)) {
      const message = p ? `"${p.name}" está inactivo en ${store.name}` : `Código ${code} no registrado`;
      scanFeedback(false);
      toast(message, 'error');
      setLastScan(message);
      return;
    }
    if (beep) scanFeedback(true);
    addProduct(p, code);
    setLastScan(`Agregado: ${p.name}`);
  };

  /** Código exacto: se agrega. Otro texto: abre la búsqueda con lo escrito. */
  const onBoxKeyDown = async (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const text = code.trim();
    setCode('');
    if (!text) return;
    if (/^\d+$/.test(text) || (await findProductByBarcode(text))) return void (await addByCode(text, true));
    setSearchText(text);
    setDialog('search');
  };

  const openPayment = () => {
    if (cart.lines.length === 0) return toast('Agregá un producto para vender', 'info');
    setDialog('pay');
  };

  const closeSale = async (payments: PaymentDraft[], print: boolean, applied: PromoOffer | null) => {
    try {
      const saleCart = applied ? { ...priced, discount: { type: 'amount' as const, value: applied.discount, label: applied.label } } : priced;
      const detail = await createSale({ id: saleId, store, userId: user?.id ?? null, cart: saleCart, payments });
      setCart(EMPTY_CART);
      setSelectedId(null);
      setSaleId(uuidv7());
      setDialog(null);
      toast(`Venta ${detail.sale.number} guardada`, 'success');
      // La impresión va después de guardar: si la impresora falla, la venta ya está registrada.
      if (print) {
        try {
          printHtml(renderTicketHtml({ ...detail, storeName: store.name, storeAddress: store.address, cashier: user?.name ?? null }));
        } catch {
          toast('La venta se guardó, pero no se pudo imprimir', 'error');
        }
      }
    } catch (e) {
      setDialog(null);
      toast(e instanceof AccountError ? e.message : 'No se pudo guardar la venta. Volvé a intentar.', 'error');
    }
  };

  const clearCart = () => {
    setCart(EMPTY_CART);
    setSelectedId(null);
  };

  // Todo lo que se saca del carrito antes de cobrar queda registrado (Reportes → Borrado en la caja).
  const who = { store_id: store.id, user_id: user?.id ?? null, user_name: user?.name ?? 'Sin usuario' };
  const takeOut = (change: (c: Cart) => Cart) => {
    const next = change(cart);
    const removed = removedBetween(cart, next);
    setCart(next);
    if (removed) void logCartRemoval({ ...who, ...removed });
  };
  const confirmClear = (reason: string) => {
    const removed = removedBetween(cart, EMPTY_CART);
    clearCart();
    setDialog(null);
    if (removed) void logCartRemoval({ ...who, kind: 'clear', reason, items: removed.items });
  };

  // Tickets pendientes: quedan en esta PC y cualquier cajero los retoma.
  const held = useLiveQuery(listHeldCarts, [], []);
  const holdCurrent = async () => {
    if (cart.lines.length === 0) return toast('No hay nada para dejar pendiente', 'info');
    await holdCart(cart, user?.name ?? null);
    clearCart();
    toast('Ticket pendiente. Lo retomás con "Pendientes".', 'success');
  };
  const takeHeld = async (id: string) => {
    const taken = await takeHeldCart(id);
    setDialog(null);
    if (!taken) return;
    // Si había otro ticket a medio cargar, no se pierde: queda pendiente en su lugar.
    if (cart.lines.length > 0) {
      await holdCart(cart, user?.name ?? null);
      toast('El ticket que tenías quedó pendiente', 'info');
    }
    setCart(taken.cart);
    setSelectedId(null);
  };

  useKeyboardWedge({ onScan: (code) => void addByCode(code, true), enabled: dialog === null });

  const whenIdle = (action: () => void) => () => {
    if (dialog === null) action();
  };

  // Este efecto va antes que useHotkeys para que el intervalo ya esté medido cuando llega el atajo.
  useEffect(() => {
    let last = 0;
    let lastKey = '';
    const onKey = (e: KeyboardEvent) => {
      const now = performance.now();
      keyGap.current = now - last;
      last = now;
      prevKey.current = lastKey;
      lastKey = e.key;
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // Con el recuadro vacío, + y - manejan la cantidad; con texto se escriben, como en "coca-cola".
  const manualKey = (action: () => void) => (e: KeyboardEvent) => {
    const inOtherField = e.target instanceof HTMLInputElement && e.target !== box.current;
    // Rápido después de un número o letra es parte de un código escaneado; después de otro + o -, es el cajero apurado.
    const scanning = keyGap.current <= MIN_MANUAL_KEY_GAP_MS && prevKey.current !== '+' && prevKey.current !== '-';
    if (inOtherField || code !== '' || dialog !== null || scanning) return false;
    action();
  };

  useEffect(() => {
    if (dialog === null && loaded) focusBox();
  }, [dialog, loaded, focusBox]);

  // Al volver de otra ventana o del diálogo de impresión, el cajero sigue listo para escanear.
  useEffect(() => {
    window.addEventListener('focus', focusBox);
    return () => window.removeEventListener('focus', focusBox);
  }, [focusBox]);

  const moveSelection = (delta: number) => {
    if (!selected) return;
    const next = cart.lines[cart.lines.indexOf(selected) + delta];
    if (next) setSelectedId(next.product_id);
  };

  // Supr borra el producto marcado y marca el de al lado. Con texto en el recuadro, Supr borra letras como siempre.
  const deleteSelected = (e: KeyboardEvent) => {
    const inOtherField = e.target instanceof HTMLInputElement && e.target !== box.current;
    if (inOtherField || code !== '' || dialog !== null || !selected) return false;
    const i = cart.lines.indexOf(selected);
    const neighbor = cart.lines[i + 1] ?? cart.lines[i - 1] ?? null;
    takeOut((c) => removeLine(c, selected.product_id));
    setSelectedId(neighbor?.product_id ?? null);
  };

  // Con el cobro abierto, F1/F2/F10/F12 los atiende PaymentModal.
  useHotkeys(
    dialog === 'pay'
      ? {}
      : {
          F10: whenIdle(() => {
            setSearchText('');
            setDialog('search');
          }),
          F12: whenIdle(openPayment),
          F6: whenIdle(() => void holdCurrent()),
          'ctrl+p': whenIdle(() => setDialog('common')),
          '+': manualKey(() => selected && setCart((c) => changeQuantity(c, selected.product_id, 1))),
          '-': manualKey(() => selected && takeOut((c) => changeQuantity(c, selected.product_id, -1))),
          Delete: deleteSelected,
          ArrowUp: whenIdle(() => moveSelection(-1)),
          ArrowDown: whenIdle(() => moveSelection(1)),
        },
  );

  return (
    <div className={styles.pos} ref={page}>
      <section className={styles.cart}>
        <Input
          ref={box}
          className={styles.codeBox}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => void onBoxKeyDown(e)}
          // El timeout deja que el foco termine de moverse antes de decidir si hay que recuperarlo.
          onBlur={() => setTimeout(focusBox, 0)}
          placeholder="Escaneá o escribí el código y Enter"
          autoComplete="off"
          aria-label="Código de barras"
        />
        <div className={styles.toolbar}>
          <Button
            icon="search"
            onClick={() => {
              setSearchText('');
              setDialog('search');
            }}
          >
            Buscar <kbd className={styles.kbd}>F10</kbd>
          </Button>
          <Button icon="scan" onClick={() => setDialog('camera')}>
            Cámara
          </Button>
          <Button icon="plus" onClick={() => setDialog('common')}>
            Producto común <kbd className={styles.kbd}>Ctrl+P</kbd>
          </Button>
          {cart.lines.length > 0 && (
            <Button icon="trash" onClick={() => setDialog('clear')}>
              Vaciar
            </Button>
          )}
          {openCash && can('cash.withdraw') && (
            <Button icon="minus" onClick={() => setWithdrawing(true)}>
              Retiro
            </Button>
          )}
        </div>
        {withdrawing && openCash && <WithdrawModal session={openCash} onClose={() => setWithdrawing(false)} />}

        {loaded && cart.lines.length === 0 ? (
          <EmptyState icon="scan" title="Escaneá un producto para empezar">
            <p>El recuadro de arriba ya está listo. Para buscar por nombre, escribilo ahí o apretá F10.</p>
          </EmptyState>
        ) : (
          <CartLines
            lines={priced.lines}
            selectedId={selected?.product_id ?? null}
            onSelect={setSelectedId}
            onChange={(id, delta) => (delta < 0 ? takeOut((c) => changeQuantity(c, id, delta)) : setCart((c) => changeQuantity(c, id, delta)))}
            onRemove={(id) => takeOut((c) => removeLine(c, id))}
          />
        )}
      </section>

      <aside className={styles.summary} ref={summary}>
        {totals.discount > 0 && (
          <>
            <div className={`${styles.summaryRow} num`}>
              <span>Subtotal</span>
              <span>{formatMoney(totals.subtotal)}</span>
            </div>
            <div className={`${styles.summaryRow} num`}>
              <span>Descuento</span>
              <span>-{formatMoney(totals.discount)}</span>
            </div>
          </>
        )}
        <div className={styles.summaryRow}>
          <span>{totals.units} {totals.units === 1 ? 'unidad' : 'unidades'}</span>
          {canDiscount && (
            <Button size="sm" onClick={() => setDialog('discount')} disabled={cart.lines.length === 0}>
              Descuento
            </Button>
          )}
        </div>
        <div className={`${styles.total} num`}>{formatMoney(totals.total)}</div>
        {ALL_METHODS.filter((m) => promoOffers[m]).map((m) => (
          <div key={m} className={`${styles.summaryRow} ${styles.summaryPromo} num`}>
            <span>{SUMMARY_TEXT[m]}</span>
            <span>{formatMoney(totals.total - promoOffers[m]!.discount)}</span>
          </div>
        ))}
        <Button variant="primary" size="lg" block disabled={cart.lines.length === 0} onClick={openPayment}>
          Vender <kbd className={styles.kbdDark}>F12</kbd>
        </Button>
        <div className={styles.holdRow}>
          <Button disabled={cart.lines.length === 0} onClick={() => void holdCurrent()}>
            Dejar pendiente <kbd className={styles.kbd}>F6</kbd>
          </Button>
          <Button disabled={held.length === 0} onClick={() => setDialog('held')}>
            Pendientes ({held.length})
          </Button>
        </div>
        {canReturn && (
          <Button icon="purchases" block className={styles.sideButton} onClick={() => setDialog('tickets')}>
            Ventas del día y devoluciones
          </Button>
        )}
      </aside>

      {dialog === 'search' && (
        <ProductSearchModal
          storeId={store.id}
          initialQuery={searchText}
          onClose={() => setDialog(null)}
          onPick={(p) => {
            void db.barcodes.where('product_id').equals(p.id).first().then((b) => addProduct(p, b?.code ?? null));
            setDialog(null);
          }}
        />
      )}
      {dialog === 'held' && <HeldCartsModal items={held} onTake={(id) => void takeHeld(id)} onClose={() => setDialog(null)} />}
      {dialog === 'common' && (
        <CommonProductModal
          onClose={() => setDialog(null)}
          onAdd={(name, price) => {
            const id = uuidv7();
            setCart((c) => addCommonLine(c, name, price, id));
            setSelectedId(`comun:${id}`);
          }}
        />
      )}
      {dialog === 'tickets' && canReturn && <DayTicketsModal onClose={() => setDialog(null)} />}
      {dialog === 'pay' && <PaymentModal total={totals.total} promos={promoOffers} canRemovePromo={can('sales.promo_remove')} onClose={() => setDialog(null)} onConfirm={closeSale} />}
      {dialog === 'clear' && <ClearCartModal totalCents={totals.total} onConfirm={confirmClear} onClose={() => setDialog(null)} />}
      {dialog === 'discount' && canDiscount && <DiscountModal current={cart.discount} onApply={(discount) => setCart((c) => ({ ...c, discount }))} onClose={() => setDialog(null)} />}
      <ScannerModal open={dialog === 'camera'} continuous status={lastScan} onClose={() => setDialog(null)} onDetected={(code) => void addByCode(code, false)} />
    </div>
  );
}
