# Servidor OCR local para Cynthia

Motor de reconocimiento de texto en fotos borrosas e inclinadas (`RapidOCR PP-OCR` sobre ONNX Runtime + preprocesado OpenCV `CLAHE / unsharp / bilateral`) y extracción de PDF nativo o escaneado (`PyMuPDF`).

## Inicio local

```powershell
python ocr-server/server.py
```

Escucha por defecto en `http://127.0.0.1:8795/ocr` (`/health` para verificar estado).

Si aún no tienes dependencias en otra PC:

```powershell
pip install -r ocr-server/requirements.txt
```
