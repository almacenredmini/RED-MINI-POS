/**
 * Lo único que el motor necesita del servidor. Cambiar de proveedor es escribir otra implementación:
 * ni el motor ni las pantallas saben que existe Supabase.
 */
export interface PushOp {
  id: string;
  table: string;
  record_id: string;
  op: string;
  payload: unknown;
  created_at: string;
}

export interface PushResult {
  id: string;
  result: 'applied' | 'duplicate' | 'conflict_resolved' | 'rejected';
  detail?: string;
}

export interface PullChange {
  table: string;
  seq: number;
  row: Record<string, unknown>;
}

export interface PullPage {
  changes: PullChange[];
  next_cursor: number;
  has_more: boolean;
}

export interface SyncTransport {
  push(deviceId: string, ops: PushOp[]): Promise<PushResult[]>;
  pull(cursor: number, storeId: string | null, limit: number): Promise<PullPage>;
  /** Stock mayor a 0 de todas las sucursales, para avisar si lo que falta acá hay en otro local. */
  stockByStore?(): Promise<StoreStockRow[]>;
  /** Anota el dispositivo y devuelve si puede seguir, está desactivado o hay que borrarlo. */
  checkIn?(info: DeviceInfo): Promise<DeviceStatus>;
  deviceWiped?(deviceId: string): Promise<void>;
  listDevices?(): Promise<DeviceRow[]>;
  setDeviceStatus?(deviceId: string, status: DeviceStatus, by: string): Promise<void>;
}

/** active: funciona; disabled: nadie puede entrar y los datos quedan; wipe: se borra todo al conectarse. */
export type DeviceStatus = 'active' | 'disabled' | 'wipe';

export interface DeviceInfo {
  id: string;
  label: string;
  user_id: string | null;
  user_name: string | null;
  store_id: string | null;
}

export interface DeviceRow extends DeviceInfo {
  /** wiped: ya se borró y no se puede volver a usar con este id. */
  status: DeviceStatus | 'wiped';
  status_by: string | null;
  status_at: string | null;
  first_seen_at: string;
  last_seen_at: string;
}

export interface StoreStockRow {
  store_id: string;
  product_id: string;
  quantity: number | string;
}

/** Sin conexión o servidor caído: se reintenta solo. */
export class SyncNetworkError extends Error {}

/** La sesión venció o el correo no está autorizado: hace falta que alguien vuelva a vincular. */
export class SyncAuthError extends Error {}
