import { applyVoiceCommands } from './fase2_logic.js?v=3.7.2';

const DB_NAME = 'cynthia_attachments_db';
const DB_STORE = 'attachments';
const OCR_ENDPOINT_KEY = 'cynthia_ocr_endpoint';
const R2_ENDPOINT_KEY = 'cynthia_r2_endpoint';
const STT_ENGINE_KEY = 'cynthia_stt_engine';

export function getOcrEndpoint() {
  return localStorage.getItem(OCR_ENDPOINT_KEY) || 'http://127.0.0.1:8795/ocr';
}

export function setOcrEndpoint(url) {
  localStorage.setItem(OCR_ENDPOINT_KEY, String(url || '').trim());
}

export function getR2Endpoint() {
  return localStorage.getItem(R2_ENDPOINT_KEY) || '';
}

export function setR2Endpoint(url) {
  localStorage.setItem(R2_ENDPOINT_KEY, String(url || '').trim());
}

export function getSttEngine() {
  return localStorage.getItem(STT_ENGINE_KEY) || 'browser';
}

export function setSttEngine(mode) {
  localStorage.setItem(STT_ENGINE_KEY, mode === 'local' ? 'local' : 'browser');
}

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DB_STORE)) {
        const store = db.createObjectStore(DB_STORE, { keyPath: 'id' });
        store.createIndex('noteId', 'noteId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveAttachmentRecord(rec) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).put(rec);
    tx.oncomplete = () => resolve(rec);
    tx.onerror = () => reject(tx.error);
  });
}

export async function listAllAttachments() {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readonly');
      const req = tx.objectStore(DB_STORE).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function listNoteAttachments(noteId) {
  const all = await listAllAttachments();
  return all.filter(r => r.noteId === noteId).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

export async function deleteAttachmentRecord(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).delete(id);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

export function searchAttachmentsByQuery(records, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const hits = [];
  for (const r of records) {
    const nameMatch = String(r.filename || '').toLowerCase().includes(q);
    const txt = String(r.ocrText || '');
    const idx = txt.toLowerCase().indexOf(q);
    if (nameMatch || idx >= 0) {
      const start = Math.max(0, idx - 28);
      const snippet = idx >= 0 ? txt.slice(start, start + 110).replace(/\s+/g, ' ').trim() : r.filename;
      hits.push({ noteId: r.noteId, attachmentId: r.id, filename: r.filename, snippet, confidence: r.confidence || 0 });
    }
  }
  return hits;
}

export function readFileAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(file);
  });
}

// Preprocesado ligero en navegador para fotos suaves o con bajo contraste
export async function preprocessImageForOCR(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.max(1, Math.min(2.2, 1200 / Math.max(1, img.width, img.height)));
      const w = Math.round(img.width * scale);
      const h = Math.round(img.height * scale);
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      const im = ctx.getImageData(0, 0, w, h);
      const d = im.data;
      for (let i = 0; i < d.length; i += 4) {
        const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        const boosted = Math.max(0, Math.min(255, (g - 128) * 1.28 + 128));
        d[i] = d[i + 1] = d[i + 2] = boosted;
      }
      ctx.putImageData(im, 0, 0);
      resolve(c.toDataURL('image/png'));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export async function runOCR(dataUrl, mime) {
  const endpoint = getOcrEndpoint();
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataUrl, mime })
    });
    if (res.ok) {
      const json = await res.json();
      return {
        text: String(json.text || '').trim(),
        engine: json.kind === 'pdf' ? 'PyMuPDF + RapidOCR PP-OCR' : `RapidOCR PP-OCR (${json.variant || 'auto'})`,
        confidence: Number(json.avgConfidence || 0),
        elapsedMs: Number(json.elapsedMs || 0)
      };
    }
  } catch {
    // Continúa al respaldo nativo del navegador si el servidor local no está encendido
  }

  if (mime.startsWith('image/') && 'TextDetector' in window) {
    try {
      const clean = await preprocessImageForOCR(dataUrl);
      const img = new Image();
      img.src = clean;
      await new Promise((r) => { img.onload = r; });
      const detector = new window.TextDetector();
      const blocks = await detector.detect(img);
      const txt = blocks.map(b => b.rawValue).join('\n').trim();
      return { text: txt, engine: 'TextDetector (navegador)', confidence: txt ? 0.7 : 0, elapsedMs: 0 };
    } catch {}
  }

  return {
    text: '',
    engine: 'Servidor OCR apagado (inicia ocr-server/server.py)',
    confidence: 0,
    elapsedMs: 0,
    offline: true
  };
}

export async function uploadToR2IfConfigured(fileId, file, getIdToken) {
  const base = getR2Endpoint().replace(/\/$/, '');
  if (!base) return { uploaded: false, storage: 'indexeddb' };
  const token = getIdToken ? await getIdToken() : '';
  if (!token) return { uploaded: false, storage: 'indexeddb' };
  const res = await fetch(`${base}/files/${encodeURIComponent(fileId)}`, {
    method: 'PUT',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': file.type || 'application/octet-stream'
    },
    body: file
  });
  if (!res.ok) throw new Error('Falló subida a Cloudflare R2');
  return { uploaded: true, storage: 'r2', url: `${base}/files/${encodeURIComponent(fileId)}` };
}

export class VoiceDictator {
  constructor(callbacks = {}) {
    this.onPartial = callbacks.onPartial || (() => {});
    this.onFinal = callbacks.onFinal || (() => {});
    this.onStatus = callbacks.onStatus || (() => {});
    this.rec = null;
    this.active = false;
  }

  isSupported() {
    return !!(window.SpeechRecognition || window.webkitSpeechRecognition);
  }

  start() {
    if (getSttEngine() === 'local') {
      this.onStatus('Modo privado local (Moonshine WASM) requiere descargar el modelo local; usando dictado del navegador.');
    }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      this.onStatus('Tu navegador no soporta dictado en vivo.');
      return false;
    }
    this.stop();
    const rec = new SR();
    rec.lang = 'es-PE';
    rec.continuous = true;
    rec.interimResults = true;

    rec.onstart = () => {
      this.active = true;
      this.onStatus('Escuchando… (audio procesado por el navegador)');
    };
    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const chunk = event.results[i][0]?.transcript || '';
        if (event.results[i].isFinal) {
          this.onFinal(applyVoiceCommands(chunk).trim());
        } else {
          interim += chunk;
        }
      }
      this.onPartial(interim.trim());
    };
    rec.onerror = (e) => {
      this.onStatus(`Micrófono: ${e.error || 'error'}`);
      this.active = false;
    };
    rec.onend = () => {
      this.active = false;
      this.onPartial('');
      this.onStatus('');
    };
    this.rec = rec;
    try {
      rec.start();
      return true;
    } catch {
      this.active = false;
      return false;
    }
  }

  stop() {
    if (this.rec) {
      try { this.rec.stop(); } catch {}
      this.rec = null;
    }
    this.active = false;
  }
}
