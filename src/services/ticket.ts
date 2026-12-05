import type { DailyCut } from '@/database/repositories/cut';
import type { SaleDetail } from '@/database/repositories/sales';
import { formatMoney } from './money';
import { PAYMENT_LABELS } from './payment';
import { getPrintSettings, type PrintSettings } from './printSettings';
import type { WholesaleCustomer, WholesaleSale } from '@/types/domain';

export interface TicketContext extends SaleDetail {
  storeName: string;
  storeAddress?: string | null;
  cashier: string | null;
}

function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

const lines = (text: string) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => `<div class="c">${esc(l)}</div>`)
    .join('');

const qty = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(3).replace('.', ','));

/**
 * Ticket para impresora térmica de 58 u 80 mm (se elige en Ajustes).
 * El área imprimible es más angosta que el papel: 48 mm en 58 y 72 mm en 80.
 */
export function renderTicketHtml(
  { sale, items, payments, storeName, storeAddress, cashier }: TicketContext,
  settings: PrintSettings = getPrintSettings(),
): string {
  const narrow = settings.paper === 58;
  const date = new Date(sale.occurred_at).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' });
  const rows = items
    .map(
      (i) => `<div class="item">${esc(i.description)}</div>
<div class="row"><span>${qty(i.quantity)} x ${formatMoney(i.unit_price_cents)}${i.discount_cents > 0 ? ' PROMO' : ''}</span><span>${formatMoney(i.total_cents)}</span></div>`,
    )
    .join('');
  const change = payments.reduce((sum, p) => sum + (p.tendered_cents ?? p.amount_cents) - p.amount_cents, 0);
  const pays = payments
    .map((p) => `<div class="row"><span>${PAYMENT_LABELS[p.method]}</span><span>${formatMoney(p.tendered_cents ?? p.amount_cents)}</span></div>`)
    .join('');
  const discount =
    sale.discount_cents > 0
      ? `<div class="row"><span>Subtotal</span><span>${formatMoney(sale.subtotal_cents)}</span></div>
<div class="row"><span>${esc(sale.discount_label ?? 'Descuento')}</span><span>-${formatMoney(sale.discount_cents)}</span></div>`
      : '';

  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(sale.number)}</title><style>
@page { size: ${settings.paper}mm auto; margin: 0; }
html, body { margin: 0; padding: 0; }
body { width: ${narrow ? 48 : 72}mm; margin: 0 auto; padding: 3mm 0 6mm; font: ${narrow ? 11 : 12}px/1.3 'Courier New', monospace; color: #000; background: #fff; }
h1 { font-size: ${narrow ? 16 : 18}px; margin: 0 0 2px; text-align: center; letter-spacing: 1px; }
.c { text-align: center; overflow-wrap: anywhere; } .row { display: flex; justify-content: space-between; gap: 6px; }
.row span:last-child { white-space: nowrap; }
.item { margin-top: 3px; font-weight: bold; overflow-wrap: anywhere; } hr { border: 0; border-top: 1px dashed #000; margin: 5px 0; }
.total { font-size: ${narrow ? 14 : 16}px; font-weight: bold; }
</style></head><body>
${settings.title.trim() ? `<h1>${esc(settings.title.trim())}</h1>` : ''}
${lines(settings.header)}
<div class="c">Sucursal ${esc(storeName)}</div>
${storeAddress ? `<div class="c">${esc(storeAddress)}</div>` : ''}
<hr>
<div class="c">${esc(date)}</div>
<div class="c">Ticket ${esc(sale.number)}</div>
${cashier ? `<div class="c">Atendió: ${esc(cashier)}</div>` : ''}
<hr>${rows}<hr>
${discount}
<div class="row total"><span>TOTAL</span><span>${formatMoney(sale.total_cents)}</span></div>
<hr>${pays}
${change > 0 ? `<div class="row"><span>Vuelto</span><span>${formatMoney(change)}</span></div>` : ''}
${sale.status === 'voided' ? '<hr><div class="c total">ANULADA</div>' : ''}
<hr>${lines(settings.footer)}
<div class="c">Comprobante no válido como factura</div>
</body></html>`;
}

/** Ticket de ejemplo para probar la impresora desde Ajustes. */
export function sampleTicket(storeName: string, storeAddress: string | null, settings: PrintSettings): string {
  const now = new Date().toISOString();
  const item = (line: number, description: string, quantity: number, price: number) => ({
    id: `p${line}`, sale_id: 'prueba', line, product_id: null, barcode: null, description, quantity,
    unit_price_cents: price, unit_cost_cents: 0, discount_cents: 0, total_cents: Math.round(price * quantity),
  });
  const items = [item(1, 'Producto de prueba', 2, 150000), item(2, 'Otro producto con un nombre bastante largo', 1, 99900)];
  const total = items.reduce((t, i) => t + i.total_cents, 0);
  return renderTicketHtml(
    {
      sale: {
        id: 'prueba', store_id: '', device_id: '', cash_session_id: null, user_id: null, number: 'PRUEBA', status: 'completed',
        subtotal_cents: total, discount_cents: 0, total_cents: total, occurred_at: now, voided_at: null, voided_by: null, void_reason: null,
        created_at: now, updated_at: now, version: 1, updated_by_device: '',
      },
      items,
      payments: [{ id: 'pay', sale_id: 'prueba', method: 'cash', amount_cents: total, tendered_cents: 500000, occurred_at: now }],
      storeName,
      storeAddress,
      cashier: null,
    },
    settings,
  );
}

/** Celular o tablet: el navegador no imprime desde un iframe oculto (no aparece "Guardar como PDF"). */
const isTouchDevice = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;

/**
 * Botones para la pestaña del ticket en el celular. Con la app instalada en el iPhone la pestaña no tiene barra
 * del navegador: sin "Volver" no hay forma de salir. No salen en la impresión ni en el PDF.
 */
const TAB_HEAD = `<meta name="viewport" content="width=device-width, initial-scale=1"><style>
.tab-bar { position: fixed; left: 0; right: 0; bottom: 0; display: flex; gap: 10px; padding: 12px 12px calc(12px + env(safe-area-inset-bottom)); background: #fff; border-top: 1px solid #ddd; font-family: system-ui, sans-serif; }
.tab-bar button { flex: 1; padding: 14px 10px; border: 1px solid #222; border-radius: 10px; background: #fff; color: #000; font: 600 16px system-ui, sans-serif; }
.tab-bar button.main { background: #000; color: #fff; }
body { padding-bottom: 110px !important; }
@media print { .tab-bar { display: none !important; } body { padding-bottom: 6mm !important; } }
</style>`;
const TAB_BAR = '<div class="tab-bar"><button type="button" id="tab-back">Volver a la app</button><button type="button" class="main" id="tab-print">Imprimir / PDF</button></div>';

/** En el celular el ticket se abre en su propia pestaña y ahí se imprime: así se puede guardar como PDF y mandarlo por WhatsApp. */
function printInTab(html: string): boolean {
  const tab = window.open('', '_blank');
  if (!tab) return false;
  const appUrl = location.href;
  tab.document.open();
  tab.document.write(html.replace('</head>', `${TAB_HEAD}</head>`).replace('</body>', `${TAB_BAR}</body>`));
  tab.document.close();
  tab.document.getElementById('tab-print')?.addEventListener('click', () => tab.print());
  tab.document.getElementById('tab-back')?.addEventListener('click', () => {
    tab.close();
    // Si el sistema no deja cerrarla, vuelve a la app en esa misma pestaña.
    setTimeout(() => {
      if (!tab.closed) tab.location.replace(window.closed ? appUrl : location.href);
    }, 300);
  });
  // Un momento para que el ticket termine de dibujarse antes de abrir la impresión.
  setTimeout(() => {
    tab.focus();
    tab.print();
  }, 400);
  return true;
}

/** Imprime en un iframe oculto para no sacar al vendedor de la pantalla. La venta ya está guardada antes de llamar a esto. */
export function printHtml(html: string): void {
  if (isTouchDevice() && printInTab(html)) return;
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden';
  frame.srcdoc = html;
  frame.onload = () => {
    frame.contentWindow?.addEventListener('afterprint', () => frame.remove());
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    setTimeout(() => frame.remove(), 60_000);
  };
  document.body.appendChild(frame);
}

export interface CutTicket {
  /** Por defecto "CORTE DEL DÍA". */
  title?: string;
  storeName: string;
  /** Ej.: "domingo 15/11/2026". */
  dayLabel: string;
  /** "Todos" o el nombre del cajero. */
  cashier: string;
  cut: DailyCut;
  showProfit: boolean;
}

/** Corte del día para la ticketera, con el mismo formato que el ticket de venta. */
export function renderCutHtml({ title = 'CORTE DEL DÍA', storeName, dayLabel, cashier, cut, showProfit }: CutTicket, settings: PrintSettings = getPrintSettings()): string {
  const narrow = settings.paper === 58;
  const row = (label: string, value: number, sign = '') => `<div class="row"><span>${esc(label)}</span><span>${sign}${formatMoney(value)}</span></div>`;
  const methods = Object.entries(cut.byMethod)
    .filter(([, v]) => v)
    .map(([m, v]) => row(PAYMENT_LABELS[m as keyof typeof PAYMENT_LABELS], v ?? 0))
    .join('');
  const moves = cut.movements.map((m) => row(m.reason, m.amount_cents, m.type === 'withdrawal' ? '-' : '+')).join('');
  const cats = cut.byCategory.map((c) => row(c.label, c.total)).join('');
  const printed = new Date().toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' });
  return `<!doctype html><html><head><meta charset="utf-8"><title>Corte</title><style>
@page { size: ${settings.paper}mm auto; margin: 0; }
html, body { margin: 0; padding: 0; }
body { width: ${narrow ? 48 : 72}mm; margin: 0 auto; padding: 3mm 0 6mm; font: ${narrow ? 11 : 12}px/1.3 'Courier New', monospace; color: #000; background: #fff; }
h1 { font-size: ${narrow ? 15 : 17}px; margin: 0 0 2px; text-align: center; }
h2 { font-size: ${narrow ? 11 : 12}px; margin: 4px 0 2px; text-transform: uppercase; }
.c { text-align: center; overflow-wrap: anywhere; } .row { display: flex; justify-content: space-between; gap: 6px; }
.row span:first-child { overflow-wrap: anywhere; } .row span:last-child { white-space: nowrap; }
hr { border: 0; border-top: 1px dashed #000; margin: 5px 0; }
.total { font-size: ${narrow ? 13 : 15}px; font-weight: bold; }
</style></head><body>
<h1>${esc(title)}</h1>
<div class="c">Sucursal ${esc(storeName)}</div>
<div class="c">${esc(dayLabel)}</div>
<div class="c">Cajero: ${esc(cashier)}</div>
<hr><h2>Dinero en caja</h2>
${row('Ventas en efectivo', cut.cashSales, '+')}
${cut.deposits ? row('Entradas', cut.deposits, '+') : ''}
${row('Retiros', cut.withdrawals, '-')}
<div class="row total"><span>Total</span><span>${formatMoney(cut.cashInDrawer)}</span></div>
${typeof cut.counted === 'number' ? `${row('Contó', cut.counted)}${row('Diferencia', cut.counted - cut.cashInDrawer)}` : ''}
<hr><h2>Pagos</h2>
${methods || '<div>Sin ventas</div>'}
${moves ? `<hr><h2>Retiros y entradas</h2>${moves}` : ''}
${cats ? `<hr><h2>Ventas por categoría</h2>${cats}` : ''}
<hr>
<div class="row total"><span>VENTAS</span><span>${formatMoney(cut.salesTotal)}</span></div>
<div class="row"><span>Tickets</span><span>${cut.tickets}</span></div>
${cut.returns.count ? row(`Devoluciones (${cut.returns.count})`, cut.returns.total, '-') : ''}
${cut.voided.count ? row(`Anulados (${cut.voided.count})`, cut.voided.total) : ''}
${showProfit ? row('Ganancia', cut.profit) : ''}
<hr><div class="c">Impreso ${esc(printed)}</div>
</body></html>`;
}

export interface WholesaleTicket {
  sale: WholesaleSale;
  customer: Pick<WholesaleCustomer, 'name' | 'phone' | 'tax_id' | 'address'> | null;
  seller: string | null;
}

/** Ticket de una venta mayorista, en la misma ticketera y con los mismos textos de Ajustes. */
export function renderWholesaleHtml({ sale, customer, seller }: WholesaleTicket, settings: PrintSettings = getPrintSettings()): string {
  const narrow = settings.paper === 58;
  const date = new Date(sale.occurred_at).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' });
  const rows = sale.items
    .map(
      (i) => `<div class="item">${esc(i.name)}</div>
<div class="row"><span>${qty(i.quantity)} x ${formatMoney(i.price_cents)}</span><span>${formatMoney(Math.round(i.quantity * i.price_cents))}</span></div>`,
    )
    .join('');
  const name = customer?.name ?? sale.customer_name;
  const client = name
    ? `<div>Cliente: ${esc(name)}</div>${customer?.tax_id ? `<div>CUIT: ${esc(customer.tax_id)}</div>` : ''}${customer?.address ? `<div>${esc(customer.address)}</div>` : ''}${customer?.phone ? `<div>Tel.: ${esc(customer.phone)}</div>` : ''}<hr>`
    : '';
  const payment = sale.paid_at
    ? `<div class="row"><span>Pagó con</span><span>${esc(WHOLESALE_LABELS[sale.method ?? ''] ?? '—')}</span></div>`
    : '<div class="c total">PENDIENTE DE PAGO</div>';

  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(sale.number)}</title><style>
@page { size: ${settings.paper}mm auto; margin: 0; }
html, body { margin: 0; padding: 0; }
body { width: ${narrow ? 48 : 72}mm; margin: 0 auto; padding: 3mm 0 6mm; font: ${narrow ? 11 : 12}px/1.3 'Courier New', monospace; color: #000; background: #fff; }
h1 { font-size: ${narrow ? 16 : 18}px; margin: 0 0 2px; text-align: center; letter-spacing: 1px; }
.c { text-align: center; overflow-wrap: anywhere; } .row { display: flex; justify-content: space-between; gap: 6px; }
.row span:last-child { white-space: nowrap; }
.item { margin-top: 3px; font-weight: bold; overflow-wrap: anywhere; } hr { border: 0; border-top: 1px dashed #000; margin: 5px 0; }
.total { font-size: ${narrow ? 14 : 16}px; font-weight: bold; }
</style></head><body>
${settings.title.trim() ? `<h1>${esc(settings.title.trim())}</h1>` : ''}
${lines(settings.header)}
<hr>
<div class="c total">VENTA MAYORISTA</div>
<div class="c">${esc(date)}</div>
<div class="c">Ticket ${esc(sale.number)}</div>
${seller ? `<div class="c">Atendió: ${esc(seller)}</div>` : ''}
<hr>${client}${rows}<hr>
<div class="row total"><span>TOTAL</span><span>${formatMoney(sale.total_cents)}</span></div>
<hr>${payment}
${sale.notes ? `<hr><div>${esc(sale.notes)}</div>` : ''}
${sale.voided_at ? '<hr><div class="c total">ANULADO</div>' : ''}
<hr>${lines(settings.footer)}
<div class="c">Comprobante no válido como factura</div>
</body></html>`;
}

const WHOLESALE_LABELS: Record<string, string> = { cash: 'Efectivo', card: 'Tarjeta/QR', transfer: 'Transferencia' };
