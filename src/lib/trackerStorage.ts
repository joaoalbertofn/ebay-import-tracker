import fs from 'fs/promises';
import path from 'path';
import { CDItem, Shipment } from '@/types/tracker';

const BUNDLED_DATA_DIR = path.join(process.cwd(), 'data');
const LEGACY_DB_FILE = path.join(BUNDLED_DATA_DIR, 'tracker-db.json');

const WRITABLE_BASE_DIR = process.env.VERCEL
  ? path.join('/tmp', 'cd-import-tracker-data')
  : BUNDLED_DATA_DIR;
const USERS_DIR = path.join(WRITABLE_BASE_DIR, 'users');

const KV_URL =
  process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const KV_TOKEN =
  process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

export class TrackerStorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TrackerStorageError';
  }
}

export interface TrackerDbRecord {
  exists: boolean;
  userId: string;
  shipments?: Shipment[];
  cdItems?: CDItem[];
  updatedAt?: string | null;
}

function getUserDbFile(userId: string): string {
  const safeUserId = userId.replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(USERS_DIR, `${safeUserId}.json`);
}

async function kvGet(
  key: string
): Promise<{ ok: true; value: string | null } | { ok: false }> {
  if (!KV_URL || !KV_TOKEN) return { ok: true, value: null };
  try {
    const res = await fetch(`${KV_URL}/get/${encodeURIComponent(key)}`, {
      headers: { Authorization: `Bearer ${KV_TOKEN}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return { ok: false };
    const data = await res.json();
    return {
      ok: true,
      value: typeof data?.result === 'string' ? data.result : null,
    };
  } catch {
    return { ok: false };
  }
}

async function kvSet(key: string, value: string): Promise<boolean> {
  if (!KV_URL || !KV_TOKEN) return false;
  try {
    const res = await fetch(`${KV_URL}/set/${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${KV_TOKEN}` },
      body: value,
      signal: AbortSignal.timeout(6000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function migrateLegacyDbIfFirstUser(
  userId: string,
  userDbFile: string
): Promise<string | null> {
  try {
    const legacyRaw = await fs.readFile(LEGACY_DB_FILE, 'utf-8');

    if (KV_URL && KV_TOKEN) {
      const existingOwner = await kvGet('cd_tracker:first_owner');
      if (existingOwner.ok && !existingOwner.value) {
        const ownerSaved = await kvSet('cd_tracker:first_owner', userId);
        const dataSaved = await kvSet(`cd_tracker:user:${userId}`, legacyRaw);
        if (ownerSaved && dataSaved) {
          return legacyRaw;
        }
      }
      return null;
    }

    await fs.mkdir(USERS_DIR, { recursive: true });
    const existingUserFiles = (await fs.readdir(USERS_DIR)).filter((f) =>
      f.endsWith('.json')
    );
    if (existingUserFiles.length === 0) {
      await fs.writeFile(userDbFile, legacyRaw, 'utf-8');
      return legacyRaw;
    }
  } catch {
    // Sem arquivo legado para migrar
  }
  return null;
}

export async function loadUserTrackerData(
  userId: string
): Promise<TrackerDbRecord> {
  const userDbFile = getUserDbFile(userId);
  const isUsingKv = Boolean(KV_URL && KV_TOKEN);
  let raw: string | null = null;
  let kvFailed = false;

  if (isUsingKv) {
    const kvRes = await kvGet(`cd_tracker:user:${userId}`);
    if (kvRes.ok) {
      raw = kvRes.value;
    } else {
      kvFailed = true;
    }
  }

  // Fallback para o arquivo JSON local caso o Upstash esteja inacessível (ex: offline/sandbox)
  if (!raw) {
    try {
      raw = await fs.readFile(userDbFile, 'utf-8');
    } catch {
      raw = null;
    }
  }

  // Se o KV falhou e não há fallback local, propaga erro para evitar que o cliente interprete como "banco vazio"
  if (!raw && kvFailed) {
    throw new TrackerStorageError(
      'Armazenamento na nuvem temporariamente indisponível.'
    );
  }

  if (!raw) {
    raw = await migrateLegacyDbIfFirstUser(userId, userDbFile);
  }

  if (!raw) {
    return { exists: false, userId };
  }

  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed.shipments) && Array.isArray(parsed.cdItems)) {
      // Espelha localmente em dev apenas se o arquivo local estiver desatualizado
      if (!process.env.VERCEL && isUsingKv && !kvFailed) {
        try {
          const prettyLocal = JSON.stringify(parsed, null, 2);
          const existingLocal = await fs
            .readFile(userDbFile, 'utf-8')
            .catch(() => null);
          if (existingLocal !== prettyLocal) {
            await fs.mkdir(USERS_DIR, { recursive: true });
            await Promise.all([
              fs.writeFile(userDbFile, prettyLocal, 'utf-8'),
              fs.writeFile(LEGACY_DB_FILE, prettyLocal, 'utf-8'),
            ]);
          }
        } catch {
          // ignora erro de espelhamento local
        }
      }

      return {
        exists: true,
        userId,
        shipments: parsed.shipments,
        cdItems: parsed.cdItems,
        updatedAt: parsed.updatedAt || parsed.exportedAt || null,
      };
    }

    return { exists: false, userId };
  } catch {
    throw new TrackerStorageError('Erro ao interpretar os dados armazenados.');
  }
}

export async function saveUserTrackerData(
  userId: string,
  shipments: Shipment[],
  cdItems: CDItem[]
): Promise<{ updatedAt: string }> {
  const payload = {
    version: 2,
    userId,
    updatedAt: new Date().toISOString(),
    shipments,
    cdItems,
  };
  const minified = JSON.stringify(payload);
  const isUsingKv = Boolean(KV_URL && KV_TOKEN);

  if (isUsingKv) {
    const saved = await kvSet(`cd_tracker:user:${userId}`, minified);
    if (!saved) {
      throw new TrackerStorageError(
        'Falha ao persistir os dados no armazenamento na nuvem.'
      );
    }
  }

  if (!process.env.VERCEL || !isUsingKv) {
    const pretty = JSON.stringify(payload, null, 2);
    await fs.mkdir(USERS_DIR, { recursive: true });
    const userDbFile = getUserDbFile(userId);
    const writes: Promise<void>[] = [
      fs.writeFile(userDbFile, pretty, 'utf-8'),
    ];
    if (!process.env.VERCEL) {
      writes.push(fs.writeFile(LEGACY_DB_FILE, pretty, 'utf-8'));
    }
    await Promise.all(writes);
  }

  return { updatedAt: payload.updatedAt };
}
