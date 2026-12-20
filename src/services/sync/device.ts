import { db } from '@/database/db';
import { getCurrentStoreId, getMeta, setMeta } from '@/database/meta';
import { getSyncConfig, updateSession } from './config';
import { createSupabaseTransport } from './supabase';
import type { DeviceInfo, DeviceRow, DeviceStatus, SyncTransport } from './transport';

export type { DeviceRow, DeviceStatus };

/** Lo último que dijo el servidor de este dispositivo. Sin conexión vale lo último que se supo. */
export const DEVICE_STATUS_KEY = 'device_status';
/** Queda después de borrar todo, para avisar en la pantalla de ingreso por qué está vacío. */
export const WIPED_FLAG = 'redmini.wiped';
const SESSION_KEY = 'redmini.session';

export const getDeviceStatus = async (): Promise<DeviceStatus> => (await getMeta<DeviceStatus>(DEVICE_STATUS_KEY)) ?? 'active';

/** Qué es este dispositivo, para reconocerlo en la lista: "Android · Chrome", "iPhone · Safari", "Windows · Edge". */
export function deviceLabel(ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''): string {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Dispositivo';
  const browser = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return browser ? `${os} · ${browser}` : os;
}

async function currentInfo(deviceId: string): Promise<DeviceInfo> {
  let userId: string | null = null;
  try {
    userId = localStorage.getItem(SESSION_KEY);
  } catch {
    userId = null;
  }
  const user = userId ? await db.users.get(userId) : undefined;
  return { id: deviceId, label: deviceLabel(), user_id: user?.id ?? null, user_name: user?.name ?? null, store_id: (await getCurrentStoreId()) ?? null };
}

/**
 * Se anota en el servidor y guarda lo que tiene que hacer. Si falla (sin la migración 0031, sin red)
 * sigue con lo último que se supo: la sincronización no se frena por esto.
 */
export async function checkIn(transport: SyncTransport, deviceId: string): Promise<DeviceStatus> {
  const last = await getDeviceStatus();
  if (!transport.checkIn) return last;
  try {
    const status = await transport.checkIn(await currentInfo(deviceId));
    if (status !== last) await setMeta(DEVICE_STATUS_KEY, status);
    return status;
  } catch (e) {
    console.warn('No se pudo consultar el estado del dispositivo', e);
    return last;
  }
}

/** Después de borrar se recarga la página y queda como recién instalada. Los tests lo reemplazan. */
export const afterWipe = { reload: () => window.location.reload() };

/** Borra todo lo de la app en este dispositivo: la base, la sesión y lo guardado en el navegador. */
export async function wipeThisDevice(transport: SyncTransport, deviceId: string): Promise<void> {
  try {
    await transport.deviceWiped?.(deviceId);
  } catch (e) {
    console.warn('No se pudo avisar el borrado', e);
  }
  db.close();
  await db.delete();
  try {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem(WIPED_FLAG, '1');
  } catch {
    // Sin almacenamiento no queda nada que borrar.
  }
  if (typeof caches !== 'undefined') {
    for (const key of await caches.keys()) await caches.delete(key);
  }
  afterWipe.reload();
}

async function ownerTransport(): Promise<SyncTransport> {
  const config = await getSyncConfig();
  if (!config) throw new Error('Este dispositivo no está vinculado');
  return createSupabaseTransport(config, config.session, updateSession);
}

export async function listDevices(): Promise<DeviceRow[]> {
  const t = await ownerTransport();
  return (await t.listDevices?.()) ?? [];
}

export async function setDeviceStatus(id: string, status: DeviceStatus, by: string): Promise<void> {
  const t = await ownerTransport();
  await t.setDeviceStatus?.(id, status, by);
}
