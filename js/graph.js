export class NotesGraph {
  constructor(canvasElement, onSelectNote, options = {}) {
    this.canvas = canvasElement;
    this.ctx = canvasElement.getContext('2d');
    this.onSelectNote = onSelectNote;
    this.mini = !!options.mini;
    this.focusId = null;

    this.nodes = [];
    this.links = [];
    this.width = canvasElement.clientWidth || (this.mini ? 236 : 600);
    this.height = canvasElement.clientHeight || (this.mini ? 142 : 400);

    this.panX = 0;
    this.panY = 0;
    this.zoom = 1;
    this.isDragging = false;
    this.dragNode = null;
    this.dragMoved = false;
    this.pointerDownX = 0;
    this.pointerDownY = 0;
    this.startX = 0;
    this.startY = 0;
    this.activePointers = new Map();
    this.pinchDist = 0;
    this.pinchZoomStart = 1;

    this.active = false;
    this.animId = null;
    this.alpha = 1;

    this.initEvents();
  }

  resize() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    this.width = Math.max(1, parent.clientWidth);
    this.height = Math.max(1, parent.clientHeight);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = this.width * dpr;
    this.canvas.height = this.height * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  wake(amount = 0.8) {
    this.alpha = Math.max(this.alpha, amount);
    if (this.active && !this.animId) {
      this.loop();
    }
  }

  setData(notes, focusId = null) {
    this.focusId = focusId;
    const safeNotes = Array.isArray(notes) ? notes.filter(n => !n.isDeleted && !n.isArchived && !n.isTemplate) : [];
    const nodeMap = new Map();
    const titleToId = new Map();
    const others = safeNotes.filter(n => n.id !== focusId);
    const count = safeNotes.length;

    // Distribución en espiral phyllotaxis para evitar solapamientos con 150+ notas
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    this.nodes = safeNotes.map((n, rawIdx) => {
      const isFocus = this.mini && n.id === focusId;
      let x = 0;
      let y = 0;
      if (!isFocus) {
        if (this.mini) {
          const idx = Math.max(0, others.findIndex(o => o.id === n.id));
          const denom = Math.max(1, others.length);
          const angle = (idx / denom) * Math.PI * 2 - Math.PI / 2;
          const dist = others.length === 0 ? 0 : Math.min(this.height * 0.34, 46);
          x = Math.cos(angle) * (others.length === 1 ? 0 : Math.min(this.width * 0.26, 62));
          y = Math.sin(angle) * dist;
        } else if (count > 24) {
          const r = 34 * Math.sqrt(rawIdx + 1);
          const theta = rawIdx * goldenAngle;
          x = Math.cos(theta) * r;
          y = Math.sin(theta) * r;
        } else {
          const angle = (rawIdx / Math.max(1, count)) * Math.PI * 2 - Math.PI / 2;
          const dist = count <= 1 ? 0 : Math.min(200, 72 + count * 14);
          x = Math.cos(angle) * dist;
          y = Math.sin(angle) * dist;
        }
      }

      const node = {
        id: n.id,
        title: n.title || 'Sin título',
        tags: Array.isArray(n.tags) ? n.tags.map(t => String(t).toLowerCase()) : [],
        x,
        y,
        vx: 0,
        vy: 0,
        degree: 0,
        isFocus,
        radius: this.mini
          ? (isFocus ? 7 : 5)
          : Math.max(5, Math.min(14, (count > 60 ? 5.5 : 8) + (n.content?.length || 0) / 260)),
        isHovered: false
      };
      nodeMap.set(n.id, node);
      if (n.title) {
        titleToId.set(n.title.trim().toLowerCase(), n.id);
      }
      return node;
    });

    this.links = [];
    const linkSet = new Set();

    // Enlaces por menciones [[Nota]]
    safeNotes.forEach(note => {
      const sourceNode = nodeMap.get(note.id);
      if (!sourceNode || !note.content) return;
      for (const match of String(note.content).matchAll(/\[\[(.*?)\]\]/g)) {
        const targetId = titleToId.get((match[1] || '').trim().toLowerCase());
        if (targetId && targetId !== note.id) {
          const targetNode = nodeMap.get(targetId);
          if (targetNode) {
            const pairKey = note.id < targetId ? `${note.id}--${targetId}` : `${targetId}--${note.id}`;
            if (!linkSet.has(pairKey)) {
              linkSet.add(pairKey);
              sourceNode.degree += 1;
              targetNode.degree += 1;
              this.links.push({ source: sourceNode, target: targetNode, strength: 0.05, isMention: true });
            }
          }
        }
      }
    });

    // Agrupación por etiqueta compartida usando índice invertido O(k) en vez de explosión cuadrática
    const tagBuckets = new Map();
    this.nodes.forEach(node => {
      node.tags.forEach(tag => {
        if (!tagBuckets.has(tag)) tagBuckets.set(tag, []);
        tagBuckets.get(tag).push(node);
      });
    });

    const maxEdgesPerBucket = count > 80 ? 18 : 60;
    tagBuckets.forEach(group => {
      const limit = Math.min(group.length, maxEdgesPerBucket);
      for (let i = 0; i < limit; i++) {
        const a = group[i];
        const b = group[(i + 1) % limit];
        if (!a || !b || a.id === b.id) continue;
        const pairKey = a.id < b.id ? `${a.id}--${b.id}` : `${b.id}--${a.id}`;
        if (!linkSet.has(pairKey)) {
          linkSet.add(pairKey);
          a.degree += 1;
          b.degree += 1;
          this.links.push({ source: a, target: b, strength: 0.02, isMention: false });
        }
      }
    });

    if (this.mini) {
      this.resize();
      this.panX = this.width / 2;
      this.panY = this.height / 2;
      this.zoom = 1;
      this.render();
    } else {
      this.alpha = count > 100 ? 0.55 : 0.9;
      if (this.active) this.wake(this.alpha);
    }
  }

  start() {
    this.active = true;
    this.resize();
    this.panX = this.width / 2;
    this.panY = this.height / 2;
    if (this.nodes.length > 60) {
      this.zoom = Math.max(0.45, Math.min(0.85, 50 / this.nodes.length));
    }
    this.alpha = 0.85;
    if (this.animId) cancelAnimationFrame(this.animId);
    this.loop();
  }

  stop() {
    this.active = false;
    if (this.animId) {
      cancelAnimationFrame(this.animId);
      this.animId = null;
    }
  }

  exportPNG(filename = 'cynthia-red.png') {
    const styles = getComputedStyle(document.documentElement);
    const bg = styles.getPropertyValue('--bg-canvas').trim() || '#0e1013';
    const tmp = document.createElement('canvas');
    tmp.width = this.canvas.width;
    tmp.height = this.canvas.height;
    const tctx = tmp.getContext('2d');
    tctx.fillStyle = bg;
    tctx.fillRect(0, 0, tmp.width, tmp.height);
    tctx.drawImage(this.canvas, 0, 0);
    const dataUrl = tmp.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = filename;
    a.click();
    return dataUrl;
  }

  getWorldCoords(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left - this.panX) / this.zoom,
      y: (clientY - rect.top - this.panY) / this.zoom,
      rect
    };
  }

  initEvents() {
    this.canvas.style.touchAction = 'none';

    window.addEventListener('resize', () => {
      if (this.active || this.mini) {
        this.resize();
        if (this.mini) {
          this.panX = this.width / 2;
          this.panY = this.height / 2;
        }
        this.render();
      }
    });

    this.canvas.addEventListener('pointerdown', (e) => {
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (!this.mini && this.activePointers.size === 2) {
        const pts = Array.from(this.activePointers.values());
        this.pinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
        this.pinchZoomStart = this.zoom;
        this.dragNode = null;
        this.isDragging = false;
        return;
      }

      const { x: mx, y: my } = this.getWorldCoords(e.clientX, e.clientY);
      this.pointerDownX = e.clientX;
      this.pointerDownY = e.clientY;
      this.dragMoved = false;

      const hit = this.nodes.find(n => Math.hypot(n.x - mx, n.y - my) <= n.radius + 9);
      if (hit) {
        this.dragNode = hit;
      } else if (!this.mini) {
        this.isDragging = true;
        this.startX = e.clientX - this.panX;
        this.startY = e.clientY - this.panY;
      }
      if (this.canvas.setPointerCapture) {
        try { this.canvas.setPointerCapture(e.pointerId); } catch (err) {}
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (this.activePointers.has(e.pointerId)) {
        this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      if (!this.mini && this.activePointers.size === 2) {
        const pts = Array.from(this.activePointers.values());
        const d = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
        this.zoom = Math.max(0.28, Math.min(2.6, this.pinchZoomStart * (d / this.pinchDist)));
        this.render();
        return;
      }

      if (!this.active && !this.mini) return;
      const { x: mx, y: my } = this.getWorldCoords(e.clientX, e.clientY);

      if (this.dragNode || this.isDragging) {
        if (Math.hypot(e.clientX - this.pointerDownX, e.clientY - this.pointerDownY) > 6) {
          this.dragMoved = true;
        }
      }

      if (this.dragNode && !this.mini) {
        this.dragNode.x = mx;
        this.dragNode.y = my;
        this.dragNode.vx = 0;
        this.dragNode.vy = 0;
        this.wake(0.45);
        this.render();
      } else if (this.isDragging && !this.mini) {
        this.panX = e.clientX - this.startX;
        this.panY = e.clientY - this.startY;
        this.render();
      } else {
        let hoveredAny = false;
        let changed = false;
        this.nodes.forEach(n => {
          const hit = Math.hypot(n.x - mx, n.y - my) <= n.radius + 9;
          if (hit !== n.isHovered) changed = true;
          n.isHovered = hit;
          if (hit) hoveredAny = true;
        });
        this.canvas.style.cursor = hoveredAny ? 'pointer' : (this.mini ? 'default' : 'grab');
        if (changed) this.render();
      }
    });

    const release = (e) => {
      this.activePointers.delete(e.pointerId);
      if (this.dragNode) {
        if (!this.dragMoved && this.onSelectNote) {
          this.onSelectNote(this.dragNode.id);
        }
        this.dragNode = null;
      }
      this.isDragging = false;
    };
    this.canvas.addEventListener('pointerup', release);
    this.canvas.addEventListener('pointercancel', release);

    if (!this.mini) {
      this.canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        const zoomFactor = e.deltaY < 0 ? 1.09 : 0.91;
        this.zoom = Math.max(0.28, Math.min(2.6, this.zoom * zoomFactor));
        this.render();
      }, { passive: false });
    }
  }

  zoomIn() {
    this.zoom = Math.min(2.6, this.zoom * 1.2);
    this.render();
  }

  zoomOut() {
    this.zoom = Math.max(0.28, this.zoom / 1.2);
    this.render();
  }

  resetView() {
    this.zoom = this.nodes.length > 60 ? Math.max(0.45, Math.min(0.85, 50 / this.nodes.length)) : 1;
    this.panX = this.width / 2;
    this.panY = this.height / 2;
    this.render();
  }

  // Enfriamiento progresivo y recorte espacial para fluidez con 150+ nodos
  updatePhysics() {
    if (this.mini || this.alpha <= 0.015) return;
    const count = this.nodes.length;
    const repulsion = count > 80 ? 1100 : 3200;
    const maxDist = count > 80 ? 180 : 380;
    const centerStrength = count > 80 ? 0.002 : 0.004;
    const maxDistSq = maxDist * maxDist;

    for (let i = 0; i < count; i++) {
      const n1 = this.nodes[i];
      for (let j = i + 1; j < count; j++) {
        const n2 = this.nodes[j];
        const dx = n2.x - n1.x;
        if (dx > maxDist || dx < -maxDist) continue;
        const dy = n2.y - n1.y;
        if (dy > maxDist || dy < -maxDist) continue;
        const distSq = Math.max(64, dx * dx + dy * dy);
        if (distSq < maxDistSq) {
          const dist = Math.sqrt(distSq);
          const force = Math.min(10, (repulsion / distSq) * this.alpha);
          const fx = (dx / dist) * force;
          const fy = (dy / dist) * force;
          n1.vx -= fx;
          n1.vy -= fy;
          n2.vx += fx;
          n2.vy += fy;
        }
      }
    }

    const baseRest = count > 80 ? 90 : 145;
    for (let i = 0; i < this.links.length; i++) {
      const l = this.links[i];
      const dx = l.target.x - l.source.x;
      const dy = l.target.y - l.source.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const restLen = l.isMention ? baseRest * 0.9 : baseRest;
      const pull = (dist - restLen) * l.strength * 0.85 * this.alpha;
      const fx = (dx / dist) * pull;
      const fy = (dy / dist) * pull;
      l.source.vx += fx;
      l.source.vy += fy;
      l.target.vx -= fx;
      l.target.vy -= fy;
    }

    for (let i = 0; i < count; i++) {
      const n = this.nodes[i];
      if (n !== this.dragNode) {
        n.vx += -n.x * centerStrength * this.alpha;
        n.vy += -n.y * centerStrength * this.alpha;
        n.vx = Math.max(-16, Math.min(16, n.vx * 0.82));
        n.vy = Math.max(-16, Math.min(16, n.vy * 0.82));
        n.x += n.vx;
        n.y += n.vy;
      }
    }

    this.alpha *= count > 80 ? 0.94 : 0.97;
  }

  render() {
    this.ctx.clearRect(0, 0, this.width, this.height);

    const styles = getComputedStyle(document.documentElement);
    const textPrimary = styles.getPropertyValue('--text-primary').trim() || '#eceef1';
    const textSecondary = styles.getPropertyValue('--text-secondary').trim() || '#a3aab5';
    const borderStrong = styles.getPropertyValue('--border-strong').trim() || 'rgba(255,255,255,0.2)';
    const bgCanvas = styles.getPropertyValue('--bg-canvas').trim() || '#0e1013';
    const accentSlate = styles.getPropertyValue('--swatch-slate').trim() || '#4d698c';

    if (this.nodes.length === 0) {
      this.ctx.font = '500 12px "Inter", "Plus Jakarta Sans", sans-serif';
      this.ctx.fillStyle = textSecondary;
      this.ctx.textAlign = 'center';
      this.ctx.fillText('Sin conexiones aún', this.width / 2, this.height / 2);
      return;
    }

    const crowded = !this.mini && this.nodes.length > 55 && this.zoom < 0.95;

    this.ctx.save();
    this.ctx.translate(this.panX, this.panY);
    this.ctx.scale(this.zoom, this.zoom);

    this.ctx.lineWidth = this.mini ? 1.25 : 1;
    this.ctx.setLineDash([]);
    this.ctx.strokeStyle = borderStrong;
    this.ctx.globalAlpha = this.nodes.length > 80 ? 0.55 : 0.85;
    this.ctx.beginPath();
    this.links.forEach(l => {
      if (l.isMention) return;
      this.ctx.moveTo(l.source.x, l.source.y);
      this.ctx.lineTo(l.target.x, l.target.y);
    });
    this.ctx.stroke();

    this.ctx.strokeStyle = textSecondary;
    this.ctx.globalAlpha = 0.85;
    this.ctx.lineWidth = this.mini ? 1.25 : 1.5;
    this.ctx.setLineDash([3, 3]);
    this.ctx.beginPath();
    this.links.forEach(l => {
      if (!l.isMention) return;
      this.ctx.moveTo(l.source.x, l.source.y);
      this.ctx.lineTo(l.target.x, l.target.y);
    });
    this.ctx.stroke();
    this.ctx.globalAlpha = 1;
    this.ctx.setLineDash([]);

    this.ctx.textAlign = 'center';
    this.nodes.forEach(n => {
      this.ctx.beginPath();
      this.ctx.arc(n.x, n.y, n.radius, 0, Math.PI * 2);
      this.ctx.fillStyle = n.isFocus || n.isHovered ? textPrimary : accentSlate;
      this.ctx.fill();
      this.ctx.strokeStyle = bgCanvas;
      this.ctx.lineWidth = 1.6;
      this.ctx.stroke();

      const showLabel = this.mini || n.isHovered || n.isFocus || !crowded || n.degree >= 4;
      if (showLabel) {
        const maxLen = this.mini ? 12 : 22;
        const label = n.title.length > maxLen ? `${n.title.slice(0, maxLen - 1)}…` : n.title;
        this.ctx.font = n.isFocus || n.isHovered
          ? '600 12px "Inter", "Plus Jakarta Sans", sans-serif'
          : '500 12px "Inter", "Plus Jakarta Sans", sans-serif';
        this.ctx.fillStyle = n.isFocus || n.isHovered ? textPrimary : textSecondary;
        this.ctx.fillText(label, n.x, n.y + n.radius + 14);
      }
    });

    this.ctx.restore();
  }

  loop() {
    if (!this.active) return;
    this.updatePhysics();
    this.render();
    if (this.alpha > 0.015 || this.dragNode) {
      this.animId = requestAnimationFrame(() => this.loop());
    } else {
      this.animId = null;
    }
  }
}
