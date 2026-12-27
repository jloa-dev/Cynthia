import { createEmptyCanvas, validateCanvasData } from './fase2_logic.js?v=3.7.2';

const CANVAS_KEY = 'cynthia_canvas_v1';
const COLOR_MAP = {
  graphite: '1',
  burgundy: '1',
  ochre: '2',
  slate: '5',
  forest: '4',
  plum: '6'
};
const REV_COLOR = { '1': 'burgundy', '2': 'ochre', '3': 'ochre', '4': 'forest', '5': 'slate', '6': 'plum' };

export class InfiniteCanvasBoard {
  constructor(container, callbacks = {}) {
    this.container = container;
    this.onOpenNote = callbacks.onOpenNote || (() => {});
    this.getNotes = callbacks.getNotes || (() => []);
    this.onToast = callbacks.onToast || (() => {});

    this.data = this.load();
    this.strokes = this.loadStrokes();
    this.panX = 80;
    this.panY = 80;
    this.zoom = 1;
    this.tool = 'select'; // select | connect | draw | erase
    this.selectedId = null;
    this.connectFromId = null;
    this.dragging = null;
    this.drawing = null;
    this.built = false;
  }

  load() {
    try {
      const parsed = JSON.parse(localStorage.getItem(CANVAS_KEY) || 'null');
      return parsed ? validateCanvasData(parsed) : createEmptyCanvas();
    } catch {
      return createEmptyCanvas();
    }
  }

  loadStrokes() {
    try {
      const parsed = JSON.parse(localStorage.getItem(`${CANVAS_KEY}_strokes`) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  save() {
    try {
      localStorage.setItem(CANVAS_KEY, JSON.stringify(this.data));
      localStorage.setItem(`${CANVAS_KEY}_strokes`, JSON.stringify(this.strokes.slice(-300)));
    } catch {}
  }

  mount() {
    if (this.built) {
      this.syncNoteTitles();
      this.render();
      return;
    }
    this.built = true;
    this.container.innerHTML = '';

    const wrap = document.createElement('div');
    wrap.className = 'canvas-board-shell';

    const bar = document.createElement('div');
    bar.className = 'canvas-toolbar';
    bar.innerHTML = `
      <div class="canvas-tool-group" role="group" aria-label="Herramientas de pizarra">
        <button type="button" class="view-chip active" data-tool="select">Mover</button>
        <button type="button" class="view-chip" data-tool="connect">Flecha</button>
        <button type="button" class="view-chip" data-tool="draw">Dibujar</button>
        <button type="button" class="view-chip" data-tool="erase">Borrar</button>
      </div>
      <div class="canvas-tool-group">
        <button type="button" class="btn-outline btn-sm" id="cvAddText">+ Tarjeta</button>
        <button type="button" class="btn-outline btn-sm" id="cvAddGroup">+ Grupo</button>
        <select class="sort-select" id="cvAddNoteSel" aria-label="Insertar nota en pizarra">
          <option value="">+ Insertar nota…</option>
        </select>
        <button type="button" class="btn-outline btn-sm" id="cvDeleteSel" disabled>Eliminar</button>
      </div>
      <div class="canvas-tool-group canvas-tool-right">
        <button type="button" class="btn-outline btn-sm" id="cvZoomOut">−</button>
        <span class="canvas-zoom-lbl" id="cvZoomLbl">100%</span>
        <button type="button" class="btn-outline btn-sm" id="cvZoomIn">+</button>
        <button type="button" class="btn-outline btn-sm" id="cvReset">Centrar</button>
        <button type="button" class="btn-outline btn-sm" id="cvExportJson">.canvas</button>
        <button type="button" class="btn-outline btn-sm" id="cvImportJson">Importar</button>
        <button type="button" class="btn-outline btn-sm" id="cvExportPng">PNG</button>
        <input type="file" id="cvImportFile" accept=".canvas,.json" hidden>
      </div>
    `;

    const viewport = document.createElement('div');
    viewport.className = 'canvas-viewport';
    viewport.tabIndex = 0;

    const stage = document.createElement('div');
    stage.className = 'canvas-stage';

    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'canvas-edges-svg');
    svg.setAttribute('width', '6000');
    svg.setAttribute('height', '6000');
    svg.style.left = '-3000px';
    svg.style.top = '-3000px';

    const nodesLayer = document.createElement('div');
    nodesLayer.className = 'canvas-nodes-layer';

    stage.append(svg, nodesLayer);
    viewport.appendChild(stage);
    wrap.append(bar, viewport);
    this.container.appendChild(wrap);

    this.el = {
      viewport, stage, svg, nodesLayer,
      noteSel: bar.querySelector('#cvAddNoteSel'),
      delBtn: bar.querySelector('#cvDeleteSel'),
      zoomLbl: bar.querySelector('#cvZoomLbl'),
      importFile: bar.querySelector('#cvImportFile'),
      toolBtns: bar.querySelectorAll('[data-tool]')
    };

    bar.querySelectorAll('[data-tool]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.tool = btn.dataset.tool;
        this.connectFromId = null;
        this.el.toolBtns.forEach(b => b.classList.toggle('active', b === btn));
        viewport.dataset.tool = this.tool;
        this.render();
      });
    });

    bar.querySelector('#cvAddText').addEventListener('click', () => this.addTextNode());
    bar.querySelector('#cvAddGroup').addEventListener('click', () => this.addGroupNode());
    this.el.noteSel.addEventListener('change', () => {
      const id = this.el.noteSel.value;
      if (id) {
        this.addNoteNode(id);
        this.el.noteSel.value = '';
      }
    });
    this.el.delBtn.addEventListener('click', () => this.deleteSelected());
    bar.querySelector('#cvZoomIn').addEventListener('click', () => this.setZoom(this.zoom * 1.18));
    bar.querySelector('#cvZoomOut').addEventListener('click', () => this.setZoom(this.zoom / 1.18));
    bar.querySelector('#cvReset').addEventListener('click', () => {
      this.panX = 80; this.panY = 80; this.zoom = 1; this.applyTransform();
    });
    bar.querySelector('#cvExportJson').addEventListener('click', () => this.exportCanvasJSON());
    bar.querySelector('#cvImportJson').addEventListener('click', () => this.el.importFile.click());
    bar.querySelector('#cvExportPng').addEventListener('click', () => this.exportPNG());
    this.el.importFile.addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      if (f) this.importCanvasJSON(f);
      e.target.value = '';
    });

    viewport.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = viewport.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const wx = (mx - this.panX) / this.zoom;
      const wy = (my - this.panY) / this.zoom;
      const nextZ = Math.max(0.25, Math.min(2.5, this.zoom * (e.deltaY < 0 ? 1.1 : 0.91)));
      this.zoom = nextZ;
      this.panX = mx - wx * nextZ;
      this.panY = my - wy * nextZ;
      this.applyTransform();
    }, { passive: false });

    viewport.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.cv-node, button, select, textarea, input')) return;
      if (this.tool === 'draw') {
        const pt = this.clientToWorld(e.clientX, e.clientY);
        this.drawing = { id: `s_${Date.now()}`, points: [pt], color: '#8ab4f8' };
        this.strokes.push(this.drawing);
        viewport.setPointerCapture?.(e.pointerId);
        this.renderEdgesAndStrokes();
        return;
      }
      if (this.tool === 'erase') {
        this.eraseNear(e.clientX, e.clientY);
        return;
      }
      this.selectedId = null;
      this.connectFromId = null;
      this.el.delBtn.disabled = true;
      this.dragging = { mode: 'pan', startX: e.clientX - this.panX, startY: e.clientY - this.panY };
      viewport.setPointerCapture?.(e.pointerId);
      this.render();
    });

    viewport.addEventListener('pointermove', (e) => {
      if (this.drawing) {
        this.drawing.points.push(this.clientToWorld(e.clientX, e.clientY));
        this.renderEdgesAndStrokes();
        return;
      }
      if (!this.dragging) return;
      if (this.dragging.mode === 'pan') {
        this.panX = e.clientX - this.dragging.startX;
        this.panY = e.clientY - this.dragging.startY;
        this.applyTransform();
      } else if (this.dragging.mode === 'node') {
        const n = this.data.nodes.find(x => x.id === this.dragging.id);
        if (n) {
          n.x = Math.round(this.dragging.origX + (e.clientX - this.dragging.startX) / this.zoom);
          n.y = Math.round(this.dragging.origY + (e.clientY - this.dragging.startY) / this.zoom);
          this.render();
        }
      }
    });

    const stopPtr = () => {
      if (this.drawing) { this.drawing = null; this.save(); }
      if (this.dragging) {
        if (this.dragging.mode === 'node') this.save();
        this.dragging = null;
      }
    };
    viewport.addEventListener('pointerup', stopPtr);
    viewport.addEventListener('pointercancel', stopPtr);

    viewport.addEventListener('keydown', (e) => {
      if ((e.key === 'Delete' || e.key === 'Backspace') && this.selectedId && !e.target.closest('textarea, input')) {
        e.preventDefault();
        this.deleteSelected();
      }
    });

    this.seedIfEmpty();
    this.syncNoteTitles();
    this.render();
  }

  seedIfEmpty() {
    if (this.data.nodes.length > 0) return;
    const notes = this.getNotes().slice(0, 3);
    notes.forEach((n, idx) => {
      this.data.nodes.push({
        id: `n_${n.id}`,
        type: 'file',
        file: n.id,
        text: n.title || 'Sin título',
        x: 60 + idx * 280,
        y: 80 + (idx % 2) * 140,
        width: 220,
        height: 110,
        color: COLOR_MAP[n.color] || '5'
      });
    });
    if (this.data.nodes.length >= 2) {
      this.data.edges.push({
        id: `e_${Date.now()}`,
        fromNode: this.data.nodes[0].id,
        toNode: this.data.nodes[1].id,
        label: 'relacionado'
      });
    }
    this.save();
  }

  syncNoteTitles() {
    if (!this.el) return;
    const notes = this.getNotes();
    const sel = this.el.noteSel;
    const prev = sel.value;
    sel.innerHTML = '<option value="">+ Insertar nota…</option>';
    notes.forEach(n => {
      const o = document.createElement('option');
      o.value = n.id;
      o.textContent = n.title || 'Sin título';
      sel.appendChild(o);
    });
    sel.value = prev;
  }

  clientToWorld(cx, cy) {
    const r = this.el.viewport.getBoundingClientRect();
    return {
      x: Math.round((cx - r.left - this.panX) / this.zoom),
      y: Math.round((cy - r.top - this.panY) / this.zoom)
    };
  }

  setZoom(val) {
    this.zoom = Math.max(0.25, Math.min(2.5, val));
    this.applyTransform();
  }

  applyTransform() {
    if (!this.el) return;
    this.el.stage.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.zoom})`;
    this.el.zoomLbl.textContent = `${Math.round(this.zoom * 100)}%`;
  }

  nextCenter() {
    const r = this.el.viewport.getBoundingClientRect();
    return {
      x: Math.round((r.width / 2 - this.panX) / this.zoom - 110),
      y: Math.round((r.height / 2 - this.panY) / this.zoom - 55)
    };
  }

  addTextNode() {
    const c = this.nextCenter();
    const node = { id: `t_${Date.now()}`, type: 'text', text: 'Nueva tarjeta', x: c.x, y: c.y, width: 220, height: 110, color: '5' };
    this.data.nodes.push(node);
    this.selectedId = node.id;
    this.save();
    this.render();
  }

  addGroupNode() {
    const c = this.nextCenter();
    const node = { id: `g_${Date.now()}`, type: 'group', label: 'Grupo', x: c.x - 100, y: c.y - 70, width: 420, height: 260, color: '4' };
    this.data.nodes.unshift(node);
    this.selectedId = node.id;
    this.save();
    this.render();
  }

  addNoteNode(noteId) {
    const note = this.getNotes().find(n => n.id === noteId);
    if (!note) return;
    const c = this.nextCenter();
    const node = {
      id: `fn_${Date.now()}`, type: 'file', file: note.id, text: note.title || 'Sin título',
      x: c.x, y: c.y, width: 230, height: 116, color: COLOR_MAP[note.color] || '5'
    };
    this.data.nodes.push(node);
    this.selectedId = node.id;
    this.save();
    this.render();
  }

  deleteSelected() {
    if (!this.selectedId) return;
    const id = this.selectedId;
    this.data.nodes = this.data.nodes.filter(n => n.id !== id);
    this.data.edges = this.data.edges.filter(e => e.fromNode !== id && e.toNode !== id && e.id !== id);
    this.selectedId = null;
    this.el.delBtn.disabled = true;
    this.save();
    this.render();
  }

  eraseNear(cx, cy) {
    const p = this.clientToWorld(cx, cy);
    const before = this.strokes.length;
    this.strokes = this.strokes.filter(s => !s.points.some(pt => Math.hypot(pt.x - p.x, pt.y - p.y) < 22));
    if (this.strokes.length !== before) {
      this.save();
      this.renderEdgesAndStrokes();
    }
  }

  render() {
    if (!this.el) return;
    this.applyTransform();
    this.el.delBtn.disabled = !this.selectedId;
    this.renderEdgesAndStrokes();

    const layer = this.el.nodesLayer;
    layer.innerHTML = '';
    const notesMap = new Map(this.getNotes().map(n => [n.id, n]));

    this.data.nodes.forEach(node => {
      const box = document.createElement('div');
      const tone = REV_COLOR[node.color] || 'slate';
      box.className = `cv-node cv-${node.type} ${this.selectedId === node.id ? 'selected' : ''} ${this.connectFromId === node.id ? 'connecting' : ''}`;
      box.dataset.color = tone;
      box.style.left = `${node.x}px`;
      box.style.top = `${node.y}px`;
      box.style.width = `${node.width || 220}px`;
      box.style.height = `${node.height || 110}px`;

      if (node.type === 'group') {
        const lbl = document.createElement('input');
        lbl.className = 'cv-group-label';
        lbl.value = node.label || 'Grupo';
        lbl.addEventListener('input', () => { node.label = lbl.value; this.save(); });
        box.appendChild(lbl);
      } else if (node.type === 'file') {
        const live = notesMap.get(node.file);
        const h = document.createElement('div');
        h.className = 'cv-node-title';
        h.textContent = live?.title || node.text || 'Nota';
        const sub = document.createElement('p');
        sub.className = 'cv-node-snippet';
        sub.textContent = live ? String(live.content || '').replace(/\s+/g, ' ').trim().slice(0, 95) : 'Nota vinculada';
        const openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'cv-open-link';
        openBtn.textContent = 'Abrir nota';
        openBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (live) this.onOpenNote(live.id);
          else this.onToast('Nota no encontrada');
        });
        box.append(h, sub, openBtn);
      } else {
        const ta = document.createElement('textarea');
        ta.className = 'cv-node-textarea';
        ta.value = node.text || '';
        ta.placeholder = 'Escribe aquí…';
        ta.addEventListener('input', () => { node.text = ta.value; this.save(); });
        box.appendChild(ta);
      }

      box.addEventListener('pointerdown', (e) => {
        if (e.target.closest('button, input, textarea')) return;
        e.stopPropagation();
        if (this.tool === 'connect') {
          if (!this.connectFromId) {
            this.connectFromId = node.id;
            this.render();
          } else if (this.connectFromId !== node.id) {
            this.data.edges.push({
              id: `e_${Date.now()}`,
              fromNode: this.connectFromId,
              toNode: node.id,
              label: ''
            });
            this.connectFromId = null;
            this.save();
            this.render();
          }
          return;
        }
        if (this.tool === 'erase') {
          this.selectedId = node.id;
          this.deleteSelected();
          return;
        }
        this.selectedId = node.id;
        this.el.delBtn.disabled = false;
        this.dragging = { mode: 'node', id: node.id, startX: e.clientX, startY: e.clientY, origX: node.x, origY: node.y };
        this.el.viewport.setPointerCapture?.(e.pointerId);
        this.render();
      });

      layer.appendChild(box);
    });
  }

  renderEdgesAndStrokes() {
    const svg = this.el.svg;
    const nodeMap = new Map(this.data.nodes.map(n => [n.id, n]));
    const off = 3000;
    let html = `<defs><marker id="cvArrow" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto"><polygon points="0 0, 10 3.5, 0 7" fill="#7f8ea3"/></marker></defs>`;

    this.data.edges.forEach(edge => {
      const a = nodeMap.get(edge.fromNode);
      const b = nodeMap.get(edge.toNode);
      if (!a || !b) return;
      const x1 = a.x + (a.width || 220) / 2 + off;
      const y1 = a.y + (a.height || 110) / 2 + off;
      const x2 = b.x + (b.width || 220) / 2 + off;
      const y2 = b.y + (b.height || 110) / 2 + off;
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      html += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#7f8ea3" stroke-width="2" marker-end="url(#cvArrow)"/>`;
      if (edge.label) {
        html += `<text x="${mx}" y="${my - 6}" text-anchor="middle" font-size="12" fill="#c7d0dc">${edge.label.replace(/[<>&]/g, '')}</text>`;
      }
    });

    this.strokes.forEach(s => {
      if (!s.points || s.points.length < 2) return;
      const d = s.points.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x + off} ${pt.y + off}`).join(' ');
      html += `<path d="${d}" fill="none" stroke="${s.color || '#8ab4f8'}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>`;
    });

    svg.innerHTML = html;
  }

  exportCanvasJSON() {
    const blob = new Blob([JSON.stringify(this.data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'cynthia-pizarra.canvas';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    this.onToast('Archivo .canvas exportado');
  }

  async importCanvasJSON(file) {
    try {
      const txt = await file.text();
      this.data = validateCanvasData(JSON.parse(txt));
      this.save();
      this.render();
      this.onToast('Pizarra importada');
    } catch {
      this.onToast('Archivo .canvas inválido');
    }
  }

  exportPNG() {
    const cvs = document.createElement('canvas');
    cvs.width = 1400;
    cvs.height = 900;
    const ctx = cvs.getContext('2d');
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg-canvas').trim() || '#0e1013';
    const fg = getComputedStyle(document.documentElement).getPropertyValue('--text-primary').trim() || '#eceef1';
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, cvs.width, cvs.height);

    const nodes = this.data.nodes;
    const minX = nodes.length ? Math.min(...nodes.map(n => n.x)) - 60 : 0;
    const minY = nodes.length ? Math.min(...nodes.map(n => n.y)) - 60 : 0;
    const nodeMap = new Map(nodes.map(n => [n.id, n]));

    ctx.strokeStyle = '#7f8ea3';
    ctx.lineWidth = 2;
    this.data.edges.forEach(e => {
      const a = nodeMap.get(e.fromNode);
      const b = nodeMap.get(e.toNode);
      if (!a || !b) return;
      ctx.beginPath();
      ctx.moveTo(a.x - minX + (a.width || 220) / 2, a.y - minY + (a.height || 110) / 2);
      ctx.lineTo(b.x - minX + (b.width || 220) / 2, b.y - minY + (b.height || 110) / 2);
      ctx.stroke();
    });

    ctx.font = '600 15px Inter, Segoe UI, sans-serif';
    nodes.forEach(n => {
      const x = n.x - minX;
      const y = n.y - minY;
      ctx.fillStyle = n.type === 'group' ? 'rgba(70,110,92,0.12)' : '#1c2430';
      ctx.strokeStyle = '#3d4c63';
      ctx.fillRect(x, y, n.width || 220, n.height || 110);
      ctx.strokeRect(x, y, n.width || 220, n.height || 110);
      ctx.fillStyle = fg;
      const lbl = String(n.type === 'group' ? n.label : n.text || 'Tarjeta').slice(0, 26);
      ctx.fillText(lbl, x + 12, y + 28);
    });

    const a = document.createElement('a');
    a.href = cvs.toDataURL('image/png');
    a.download = 'cynthia-pizarra.png';
    a.click();
    this.onToast('Imagen PNG exportada');
  }
}
