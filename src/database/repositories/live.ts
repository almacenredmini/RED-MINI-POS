import { db } from '../db';
import type { Payment, Sale } from '@/types/domain';
import { cashSummary, listOpenSessions, type CashSummary } from './cash';
import { dayStart } from './minStock';

export interface LiveTicket {
  sale: Sale;
  /** "Fernet x2", "Coca": como se lee rápido de un vistazo. */
  items: string[];
  methods: Payment['method'][];
}

export interface LiveFeed {
  /** Cajas abiertas ahora, la más nueva primero. */
  cashes: CashSummary[];
  /** Tickets de hoy, el más nuevo primero (anulados incluidos, marcados por su estado). */
  tickets: LiveTicket[];
}

const itemText = (description: string, quantity: number) => (quantity === 1 ? description : `${description} x${quantity.toLocaleString('es-AR', { maximumFractionDigits: 3 })}`);

/**
 * Lo que está pasando en las cajas: las abiertas con su resumen y los últimos tickets de hoy.
 * Lee lo que ya está en el dispositivo; la sincronización de siempre lo mantiene al día.
 */
export async function liveFeed(storeId: string | null, limit = 30, now: Date = new Date()): Promise<LiveFeed> {
  const open = await listOpenSessions(storeId);
  const cashes = (await Promise.all(open.map((s) => cashSummary(s.id)))).filter((c) => c !== null);

  const from = dayStart(now).toISOString();
  const today = storeId
    ? await db.sales.where('[store_id+occurred_at]').between([storeId, from], [storeId, '￿']).toArray()
    : await db.sales.where('occurred_at').aboveOrEqual(from).toArray();
  const latest = today.sort((a, b) => b.occurred_at.localeCompare(a.occurred_at)).slice(0, limit);

  const ids = latest.map((s) => s.id);
  const [items, payments] = await Promise.all([db.sale_items.where('sale_id').anyOf(ids).toArray(), db.payments.where('sale_id').anyOf(ids).toArray()]);
  const tickets = latest.map((sale) => ({
    sale,
    items: items
      .filter((i) => i.sale_id === sale.id)
      .sort((a, b) => a.line - b.line)
      .map((i) => itemText(i.description, i.quantity)),
    methods: [...new Set(payments.filter((p) => p.sale_id === sale.id).map((p) => p.method))],
  }));
  return { cashes, tickets };
}
