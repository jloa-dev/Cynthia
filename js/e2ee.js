const PBKDF2_ITERS = 210000;
const ENC = new TextEncoder();
const DEC = new TextDecoder();

export function bytesToB64Url(bytes) {
  let bin = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64UrlToBytes(str) {
  const clean = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = '='.repeat((4 - (clean.length % 4)) % 4);
  const bin = atob(clean + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function randomBytes(len = 16) {
  const arr = new Uint8Array(len);
  crypto.getRandomValues(arr);
  return arr;
}

export function generateRecoveryCode() {
  const raw = bytesToB64Url(randomBytes(24)).toUpperCase();
  return raw.match(/.{1,4}/g).join('-');
}

export async function generateDataKey() {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

export async function exportKeyB64(key) {
  const raw = await crypto.subtle.exportKey('raw', key);
  return bytesToB64Url(new Uint8Array(raw));
}

export async function importKeyB64(b64) {
  const raw = b64UrlToBytes(b64);
  if (raw.byteLength !== 32) throw new Error('Llave inválida');
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

async function deriveKEK(secretStr, saltBytes) {
  const baseKey = await crypto.subtle.importKey('raw', ENC.encode(String(secretStr)), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: saltBytes, iterations: PBKDF2_ITERS, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function wrapKeyWithSecret(dek, secretStr) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const kek = await deriveKEK(secretStr, salt);
  const rawDek = await crypto.subtle.exportKey('raw', dek);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, kek, rawDek);
  return {
    salt: bytesToB64Url(salt),
    iv: bytesToB64Url(iv),
    wrapped: bytesToB64Url(new Uint8Array(ct))
  };
}

async function unwrapKeyWithSecret(bundle, secretStr) {
  const salt = b64UrlToBytes(bundle.salt);
  const iv = b64UrlToBytes(bundle.iv);
  const wrapped = b64UrlToBytes(bundle.wrapped);
  const kek = await deriveKEK(secretStr, salt);
  const rawDek = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, kek, wrapped);
  return crypto.subtle.importKey('raw', rawDek, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

export async function createVaultBundle(passphrase) {
  const pass = String(passphrase || '');
  if (pass.length < 8) throw new Error('La frase debe tener al menos 8 caracteres');
  const dek = await generateDataKey();
  const recoveryCode = generateRecoveryCode();
  const normalizedRecovery = recoveryCode.replace(/-/g, '').trim();
  const byPass = await wrapKeyWithSecret(dek, pass);
  const byRecovery = await wrapKeyWithSecret(dek, normalizedRecovery);
  return {
    dek,
    recoveryCode,
    meta: {
      v: 1,
      alg: 'AES-256-GCM',
      kdf: 'PBKDF2-SHA256',
      iters: PBKDF2_ITERS,
      byPass,
      byRecovery,
      createdAt: new Date().toISOString()
    }
  };
}

export async function unlockVaultWithPassphrase(meta, passphrase) {
  if (!meta?.byPass) throw new Error('Metadatos de bóveda inválidos');
  try {
    return await unwrapKeyWithSecret(meta.byPass, String(passphrase || ''));
  } catch {
    throw new Error('Frase de cifrado incorrecta');
  }
}

export async function unlockVaultWithRecovery(meta, recoveryCode) {
  if (!meta?.byRecovery) throw new Error('Metadatos de bóveda inválidos');
  const norm = String(recoveryCode || '').replace(/-/g, '').replace(/\s+/g, '').trim().toUpperCase();
  try {
    return await unwrapKeyWithSecret(meta.byRecovery, norm);
  } catch {
    throw new Error('Clave de recuperación incorrecta');
  }
}

export async function encryptJSON(obj, key) {
  const iv = randomBytes(12);
  const data = ENC.encode(JSON.stringify(obj));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data);
  return {
    iv: bytesToB64Url(iv),
    ciphertext: bytesToB64Url(new Uint8Array(ct)),
    v: 1
  };
}

export async function decryptJSON(payload, key) {
  if (!payload?.ciphertext || !payload?.iv) throw new Error('Carga cifrada incompleta');
  const iv = b64UrlToBytes(payload.iv);
  const ct = b64UrlToBytes(payload.ciphertext);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  return JSON.parse(DEC.decode(plain));
}

export async function encryptNoteForStorage(note, dek) {
  const secretFields = {
    title: note.title || 'Sin título',
    content: note.content || '',
    tags: Array.isArray(note.tags) ? note.tags : [],
    dueDate: note.dueDate || null,
    status: note.status || 'todo',
    priority: note.priority || 'medium'
  };
  const enc = await encryptJSON(secretFields, dek);
  return {
    id: note.id,
    type: note.type || 'idea',
    color: note.color || 'graphite',
    cover: note.cover || null,
    isPinned: !!note.isPinned,
    isArchived: !!note.isArchived,
    isDeleted: !!note.isDeleted,
    isTemplate: !!note.isTemplate,
    deletedAt: note.deletedAt || null,
    updatedAt: note.updatedAt || new Date().toISOString(),
    enc: true,
    iv: enc.iv,
    ciphertext: enc.ciphertext,
    v: 1
  };
}

export async function decryptNoteFromStorage(doc, dek) {
  if (!doc || !doc.enc) return doc;
  const fields = await decryptJSON({ iv: doc.iv, ciphertext: doc.ciphertext }, dek);
  return {
    ...doc,
    title: fields.title || 'Sin título',
    content: fields.content || '',
    tags: Array.isArray(fields.tags) ? fields.tags : [],
    dueDate: fields.dueDate || null,
    status: fields.status || 'todo',
    priority: fields.priority || 'medium',
    enc: false
  };
}
