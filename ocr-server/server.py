from http.server import BaseHTTPRequestHandler, HTTPServer
import base64
import json
import os
import re
import time
import cv2
import fitz
import numpy as np
from rapidocr_onnxruntime import RapidOCR

HOST = os.environ.get("CYNTHIA_OCR_HOST", "127.0.0.1")
PORT = int(os.environ.get("CYNTHIA_OCR_PORT", "8795"))
MAX_BYTES = 20 * 1024 * 1024

ocr_engine = RapidOCR()

def allowed_origin(origin):
    allowed = {
        "http://127.0.0.1:8792",
        "http://localhost:8792",
        "https://memora-space.web.app",
        "https://cynthia-space.web.app",
    }
    return origin if origin in allowed else "http://127.0.0.1:8792"

def preprocess_variants(img_bgr):
    h, w = img_bgr.shape[:2]
    scale = 1.0
    if max(h, w) < 900:
        scale = min(2.6, 1200.0 / max(1, max(h, w)))
    base = cv2.resize(img_bgr, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC) if scale > 1.05 else img_bgr

    # Variante 2: mejora de contraste local (CLAHE) y enfoque para fotos borrosas o con poca luz
    lab = cv2.cvtColor(base, cv2.COLOR_BGR2LAB)
    l, a, b = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=2.4, tileGridSize=(8, 8))
    l_clahe = clahe.apply(l)
    enhanced = cv2.cvtColor(cv2.merge((l_clahe, a, b)), cv2.COLOR_LAB2BGR)
    blur = cv2.GaussianBlur(enhanced, (0, 0), 1.4)
    sharpened = cv2.addWeighted(enhanced, 1.75, blur, -0.75, 0)

    # Variante 3: blanco y negro adaptativo para carteles muy movidos o sobreexpuestos
    gray = cv2.cvtColor(sharpened, cv2.COLOR_BGR2GRAY)
    denoised = cv2.bilateralFilter(gray, 7, 45, 45)
    bw = cv2.cvtColor(denoised, cv2.COLOR_GRAY2BGR)
    return [("original", base), ("sharpened_clahe", sharpened), ("denoised_gray", bw)]

def run_best_ocr(img_bgr):
    best_lines = []
    best_score = -1.0
    best_variant = "original"
    for name, variant in preprocess_variants(img_bgr):
        result, _ = ocr_engine(variant)
        if not result:
            continue
        lines = []
        conf_sum = 0.0
        for box, txt, score in result:
            t = str(txt or "").strip()
            s = float(score or 0.0)
            if not t:
                continue
            conf_sum += s
            lines.append({"text": t, "score": round(s, 4), "box": [[round(float(x), 1), round(float(y), 1)] for x, y in box]})
        if not lines:
            continue
        avg_conf = conf_sum / len(lines)
        char_bonus = min(0.35, sum(len(l["text"]) for l in lines) / 140.0)
        rank = avg_conf + char_bonus
        if rank > best_score:
            best_score = rank
            best_lines = lines
            best_variant = name
    full_text = "\n".join(l["text"] for l in best_lines)
    return {
        "text": full_text,
        "lines": best_lines,
        "variant": best_variant,
        "avgConfidence": round(sum(l["score"] for l in best_lines) / len(best_lines), 4) if best_lines else 0.0,
    }

def process_pdf(raw_bytes):
    doc = fitz.open(stream=raw_bytes, filetype="pdf")
    pages = []
    all_text = []
    try:
        limit = min(len(doc), 25)
        for idx in range(limit):
            page = doc[idx]
            native = (page.get_text("text") or "").strip()
            if len(native) >= 24:
                pages.append({"page": idx + 1, "mode": "native", "text": native, "avgConfidence": 1.0})
                all_text.append(native)
            else:
                pix = page.get_pixmap(dpi=200, alpha=False)
                arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)
                bgr = cv2.cvtColor(arr, cv2.COLOR_RGB2BGR)
                res = run_best_ocr(bgr)
                pages.append({"page": idx + 1, "mode": f"ocr:{res['variant']}", "text": res["text"], "avgConfidence": res["avgConfidence"]})
                if res["text"]:
                    all_text.append(res["text"])
        return {
            "kind": "pdf",
            "pageCount": len(doc),
            "processedPages": limit,
            "text": "\n\n".join(all_text),
            "pages": pages,
            "avgConfidence": round(sum(p["avgConfidence"] for p in pages) / len(pages), 4) if pages else 0.0,
        }
    finally:
        doc.close()

def decode_payload(body):
    data_url = str(body.get("dataUrl") or "")
    mime = str(body.get("mime") or "")
    m = re.match(r"^data:([^;]+);base64,(.+)$", data_url, flags=re.DOTALL)
    if m:
        mime = m.group(1).lower()
        raw = base64.b64decode(m.group(2))
    elif body.get("base64"):
        raw = base64.b64decode(body["base64"])
    else:
        raise ValueError("Falta imagen o PDF en base64")
    if len(raw) > MAX_BYTES:
        raise ValueError("Archivo supera el límite de 20 MB")
    return mime, raw

class OCRHandler(BaseHTTPRequestHandler):
    def _send(self, status, payload):
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        origin = self.headers.get("Origin", "")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Access-Control-Allow-Origin", allowed_origin(origin))
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Vary", "Origin")
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self):
        self._send(204, {})

    def do_GET(self):
        if self.path == "/health":
            self._send(200, {"ok": True, "engine": "rapidocr_onnxruntime (PP-OCR)", "pdf": "pymupdf", "preprocessing": "clahe+unsharp+bilateral"})
        else:
            self._send(404, {"error": "No encontrado"})

    def do_POST(self):
        if self.path != "/ocr":
            self._send(404, {"error": "No encontrado"})
            return
        t0 = time.time()
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > MAX_BYTES * 2:
                self._send(413, {"error": "Tamaño inválido"})
                return
            body = json.loads(self.rfile.read(length).decode("utf-8"))
            mime, raw = decode_payload(body)
            if mime == "application/pdf" or raw[:4] == b"%PDF":
                out = process_pdf(raw)
            else:
                arr = np.frombuffer(raw, dtype=np.uint8)
                img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
                if img is None:
                    self._send(400, {"error": "No se pudo decodificar la imagen"})
                    return
                res = run_best_ocr(img)
                out = {"kind": "image", **res}
            out["elapsedMs"] = int((time.time() - t0) * 1000)
            self._send(200, out)
        except Exception as exc:
            self._send(400, {"error": str(exc)})

    def log_message(self, fmt, *args):
        return

if __name__ == "__main__":
    print(f"Cynthia OCR server listo en http://{HOST}:{PORT}/ (RapidOCR PP-OCR ONNX + OpenCV + PyMuPDF)")
    HTTPServer((HOST, PORT), OCRHandler).serve_forever()
