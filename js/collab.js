import { generateDataKey, exportKeyB64, importKeyB64, encryptJSON, decryptJSON, bytesToB64Url, randomBytes } from './e2ee.js?v=3.8.0';

const LOCAL_SHARES_KEY = 'cynthia_shares_v1';
const CHANNEL_NAME = 'cynthia_share_sync';

function getLocalSharesMap() {
  try {
    const raw = JSON.parse(localStorage.getItem(LOCAL_SHARES_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

function saveLocalSharesMap(map) {
  try {
    localStorage.setItem(LOCAL_SHARES_KEY, JSON.stringify(map));
  } catch {}
}

export function getShareChannel() {
  if (typeof BroadcastChannel === 'undefined') return null;
  try {
    return new BroadcastChannel(CHANNEL_NAME);
  } catch {
    return null;
  }
}

export function buildShareUrl(shareId, keyB64, baseOrigin = window.location.origin) {
  return `${baseOrigin}/share.html?id=${encodeURIComponent(shareId)}#k=${encodeURIComponent(keyB64)}`;
}

export function parseShareLocation(loc = window.location) {
  const params = new URLSearchParams(loc.search || '');
  const shareId = params.get('id') || '';
  const hash = String(loc.hash || '').replace(/^#/, '');
  const hashParams = new URLSearchParams(hash);
  const keyB64 = hashParams.get('k') || '';
  return { shareId, keyB64 };
}

export function computeExpiryIso(days) {
  const n = Number(days || 0);
  if (!n || n <= 0) return null;
  return Date.now() + n * 86400000;
}

export function isShareExpired(shareDoc) {
  if (!shareDoc) return true;
  if (shareDoc.revoked) return true;
  if (shareDoc.expiresAt) {
    const expMs = typeof shareDoc.expiresAt === 'number' ? shareDoc.expiresAt : Date.parse(shareDoc.expiresAt);
    if (Number.isFinite(expMs) && expMs <= Date.now()) return true;
  }
  return false;
}

export async function createEncryptedShare({ note, role = 'viewer', expiresDays = 0, ownerId = 'local', saveRemote = null }) {
  const shareId = `sh_${bytesToB64Url(randomBytes(9))}`;
  const key = await generateDataKey();
  const keyB64 = await exportKeyB64(key);
  const safeRole = role === 'editor' ? 'editor' : 'viewer';
  const payload = {
    title: note.title || 'Sin título',
    content: note.content || '',
    tags: Array.isArray(note.tags) ? note.tags : [],
    updatedAt: note.updatedAt || new Date().toISOString()
  };
  const enc = await encryptJSON(payload, key);
  const record = {
    id: shareId,
    noteId: note.id,
    ownerId,
    role: safeRole,
    revoked: false,
    expiresAt: computeExpiryIso(expiresDays),
    iv: enc.iv,
    ciphertext: enc.ciphertext,
    revision: 1,
    updatedAt: new Date().toISOString(),
    createdAt: new Date().toISOString()
  };

  // Guarda copia cifrada local (respaldo offline y pruebas entre pestañas)
  const localMap = getLocalSharesMap();
  localMap[shareId] = { ...record, localKeyHint: keyB64 };
  saveLocalSharesMap(localMap);

  let storedRemote = false;
  if (saveRemote && ownerId !== 'local') {
    try {
      await saveRemote(record);
      storedRemote = true;
    } catch {
      storedRemote = false;
    }
  }

  return {
    record,
    keyB64,
    url: buildShareUrl(shareId, keyB64),
    storedRemote
  };
}

export function listSharesForNote(noteId) {
  const map = getLocalSharesMap();
  return Object.values(map)
    .filter(s => s && s.noteId === noteId)
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

export async function revokeShareById(shareId, revokeRemote = null) {
  const map = getLocalSharesMap();
  if (map[shareId]) {
    map[shareId].revoked = true;
    map[shareId].updatedAt = new Date().toISOString();
    saveLocalSharesMap(map);
  }
  const ch = getShareChannel();
  ch?.postMessage({ type: 'revoked', shareId });
  ch?.close();
  if (revokeRemote) {
    try { await revokeRemote(shareId); } catch {}
  }
  return true;
}

export async function loadEncryptedShare({ shareId, keyB64, fetchRemote = null }) {
  if (!shareId || !keyB64) throw new Error('Enlace incompleto o sin llave de descifrado');
  let record = null;
  if (fetchRemote) {
    try { record = await fetchRemote(shareId); } catch {}
  }
  if (!record) {
    const map = getLocalSharesMap();
    record = map[shareId] || null;
  }
  if (!record) throw new Error('Enlace no encontrado');
  if (isShareExpired(record)) {
    throw new Error(record.revoked ? 'Este enlace fue revocado por el propietario' : 'Este enlace ha caducado');
  }
  const key = await importKeyB64(keyB64);
  const plain = await decryptJSON({ iv: record.iv, ciphertext: record.ciphertext }, key);
  return { record, plain, key };
}

export async function updateEncryptedShare({ shareId, key, plainPayload, prevRevision = 1, updateRemote = null }) {
  const enc = await encryptJSON({
    title: String(plainPayload.title || 'Sin título').slice(0, 200),
    content: String(plainPayload.content || ''),
    tags: Array.isArray(plainPayload.tags) ? plainPayload.tags : [],
    updatedAt: new Date().toISOString()
  }, key);
  const nextRev = Number(prevRevision || 1) + 1;
  const updatedAt = new Date().toISOString();

  const map = getLocalSharesMap();
  if (map[shareId]) {
    if (map[shareId].revoked) throw new Error('Enlace revocado');
    if (map[shareId].role !== 'editor') throw new Error('Solo lectura');
    map[shareId].iv = enc.iv;
    map[shareId].ciphertext = enc.ciphertext;
    map[shareId].revision = nextRev;
    map[shareId].updatedAt = updatedAt;
    saveLocalSharesMap(map);
  }

  const ch = getShareChannel();
  ch?.postMessage({ type: 'updated', shareId, iv: enc.iv, ciphertext: enc.ciphertext, revision: nextRev, updatedAt });
  ch?.close();

  if (updateRemote) {
    try {
      await updateRemote(shareId, { iv: enc.iv, ciphertext: enc.ciphertext, revision: nextRev, updatedAt });
    } catch {}
  }
  return { iv: enc.iv, ciphertext: enc.ciphertext, revision: nextRev, updatedAt };
}
