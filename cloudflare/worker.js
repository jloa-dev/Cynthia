// Cloudflare Worker para adjuntos privados de Cynthia en R2
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const ALLOWED_MIME = /^(image\/(png|jpe?g|webp|gif)|application\/pdf|audio\/(webm|ogg|mp4|wav)|application\/octet-stream)$/i;
const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

let cachedJwks = null;
let cachedJwksExp = 0;

function corsHeaders(origin, allowedRaw) {
  const allowed = String(allowedRaw || '').split(',').map(s => s.trim()).filter(Boolean);
  const ok = origin && allowed.includes(origin);
  return {
    'Access-Control-Allow-Origin': ok ? origin : (allowed[0] || '*'),
    'Access-Control-Allow-Methods': 'GET, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Vary': 'Origin'
  };
}

function b64urlToBytes(str) {
  const pad = '='.repeat((4 - (str.length % 4)) % 4);
  const b64 = (str + pad).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function getJwks() {
  const now = Date.now();
  if (cachedJwks && now < cachedJwksExp) return cachedJwks;
  const res = await fetch(JWKS_URL);
  if (!res.ok) throw new Error('No se pudieron obtener claves JWT');
  const json = await res.json();
  cachedJwks = json.keys || [];
  cachedJwksExp = now + 3600 * 1000;
  return cachedJwks;
}

async function verifyFirebaseToken(authHeader, projectId) {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const header = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[0])));
  const payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[1])));
  const nowSec = Math.floor(Date.now() / 1000);

  if (
    header.alg !== 'RS256' ||
    payload.aud !== projectId ||
    payload.iss !== `https://securetoken.googleapis.com/${projectId}` ||
    !payload.sub ||
    typeof payload.exp !== 'number' ||
    payload.exp <= nowSec
  ) {
    return null;
  }

  const keys = await getJwks();
  const jwk = keys.find(k => k.kid === header.kid);
  if (!jwk) return null;

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const data = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const sig = b64urlToBytes(parts[2]);
  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', cryptoKey, sig, data);
  return valid ? payload.sub : null;
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const cors = corsHeaders(origin, env.ALLOWED_ORIGINS);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return new Response(JSON.stringify({ ok: true, service: 'cynthia-r2-api' }), {
        headers: { 'Content-Type': 'application/json', ...cors }
      });
    }

    const match = url.pathname.match(/^\/files\/([a-zA-Z0-9._-]{1,128})$/);
    if (!match) {
      return new Response(JSON.stringify({ error: 'Ruta inválida' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json', ...cors }
      });
    }

    let uid = null;
    try {
      uid = await verifyFirebaseToken(request.headers.get('Authorization'), env.FIREBASE_PROJECT_ID);
    } catch {
      uid = null;
    }
    if (!uid) {
      return new Response(JSON.stringify({ error: 'No autorizado' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json', ...cors }
      });
    }

    const key = `users/${uid}/${match[1]}`;

    if (request.method === 'PUT') {
      const contentType = (request.headers.get('Content-Type') || 'application/octet-stream').split(';')[0].trim();
      if (!ALLOWED_MIME.test(contentType)) {
        return new Response(JSON.stringify({ error: 'Tipo de archivo no permitido' }), {
          status: 415,
          headers: { 'Content-Type': 'application/json', ...cors }
        });
      }
      const len = Number(request.headers.get('Content-Length') || 0);
      if (len > MAX_UPLOAD_BYTES) {
        return new Response(JSON.stringify({ error: 'Límite 15 MB excedido' }), {
          status: 413,
          headers: { 'Content-Type': 'application/json', ...cors }
        });
      }
      const buf = await request.arrayBuffer();
      if (buf.byteLength > MAX_UPLOAD_BYTES) {
        return new Response(JSON.stringify({ error: 'Límite 15 MB excedido' }), {
          status: 413,
          headers: { 'Content-Type': 'application/json', ...cors }
        });
      }
      await env.R2_BUCKET.put(key, buf, {
        httpMetadata: { contentType },
        customMetadata: { owner: uid, uploadedAt: new Date().toISOString() }
      });
      return new Response(JSON.stringify({ ok: true, id: match[1], bytes: buf.byteLength, contentType }), {
        status: 201,
        headers: { 'Content-Type': 'application/json', ...cors }
      });
    }

    if (request.method === 'GET') {
      const obj = await env.R2_BUCKET.get(key);
      if (!obj) {
        return new Response(JSON.stringify({ error: 'No encontrado' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json', ...cors }
        });
      }
      const headers = new Headers(cors);
      obj.writeHttpMetadata(headers);
      headers.set('Cache-Control', 'private, max-age=3600');
      headers.set('X-Content-Type-Options', 'nosniff');
      return new Response(obj.body, { headers });
    }

    if (request.method === 'DELETE') {
      await env.R2_BUCKET.delete(key);
      return new Response(JSON.stringify({ ok: true, deleted: match[1] }), {
        headers: { 'Content-Type': 'application/json', ...cors }
      });
    }

    return new Response(JSON.stringify({ error: 'Método no permitido' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json', ...cors }
    });
  }
};
