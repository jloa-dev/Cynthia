import {
  NOTE_STATUSES,
  STATUS_LABELS,
  NOTE_PRIORITIES,
  PRIORITY_LABELS,
  DEFAULT_TEMPLATES,
  normalizeStatus,
  normalizePriority,
  normalizeDueDate,
  getLocalDateISO,
  getNoteTaskProgress,
  filterTableNotes,
  sortTableNotes,
  computeProgressMetrics,
  escapeHtmlBasic,
  normalizeTag
} from './core.js?v=3.7.0';

function makeEl(tag, cls = '', text = '') {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
}

function formatShortDate(iso) {
  if (!iso) return 'Sin fecha';
  const dt = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }).replace('.', '');
}

function formatUpdatedShort(iso) {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }).replace('.', '');
}

function addDaysISO(iso, delta) {
  const dt = new Date(`${iso}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().slice(0, 10);
}

function formatTemplatePreview(content = '') {
  const headings = [];
  for (const line of String(content || '').split('\n')) {
    const h = line.match(/^#{1,3}\s+(.+)/);
    if (h) headings.push(h[1].trim());
  }
  const clean = String(content || '')
    .replace(/<\/?(?:details|summary)>/gi, ' ')
    .replace(/^#{1,3}\s+/gm, '')
    .replace(/^- \[[ xX]\]\s+/gm, '')
    .replace(/^- /gm, '')
    .replace(/\{\{[^}]+\}\}/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (headings.length >= 2) {
    return `Secciones: ${headings.slice(0, 4).join(' · ')}`;
  }
  return clean.slice(0, 110) || 'Plantilla vacía';
}

export function renderTasksProgressStrip(host, notes, onOpenProgress) {
  if (!host) return;
  const m = computeProgressMetrics(notes);
  host.innerHTML = '';
  if (m.tasksTotal === 0) {
    host.hidden = true;
    return;
  }
  host.hidden = false;

  const info = makeEl('div', 'tasks-prog-info');
  info.appendChild(makeEl('span', 'tasks-prog-text', `${m.tasksDone} / ${m.tasksTotal} tareas completadas (${m.tasksPct}%)`));
  if (m.overdueCount > 0) {
    info.appendChild(makeEl('span', 'tasks-prog-overdue', `${m.overdueCount} vencida${m.overdueCount === 1 ? '' : 's'}`));
  }

  const bar = makeEl('div', 'prog-track');
  const fill = makeEl('div', 'prog-fill');
  fill.style.width = `${m.tasksPct}%`;
  bar.appendChild(fill);

  const btn = makeEl('button', 'ghost-action', 'Ver gráficos');
  btn.type = 'button';
  btn.addEventListener('click', onOpenProgress);

  const top = makeEl('div', 'tasks-prog-top');
  top.append(info, btn);
  host.append(top, bar);
}

export function renderTableView(container, ctx) {
  const {
    notes, tags, state, onOpenNote, onPatchNote,
    onStateChange, onSaveView, onDeleteView, onCreateNote
  } = ctx;

  container.innerHTML = '';
  const inner = makeEl('div', 'data-view-inner');

  const head = makeEl('div', 'data-view-head');
  const titleWrap = makeEl('div', 'data-head-titles');
  titleWrap.appendChild(makeEl('h1', 'data-view-title', 'Tabla'));
  const headActions = makeEl('div', 'data-head-actions');
  const newBtn = makeEl('button', 'btn-solid', 'Nueva nota');
  newBtn.type = 'button';
  newBtn.addEventListener('click', () => onCreateNote({
    status: state.status !== 'all' ? state.status : 'todo',
    priority: state.priority !== 'all' ? state.priority : 'medium',
    tags: state.tag ? [state.tag] : []
  }));
  headActions.appendChild(newBtn);
  head.append(titleWrap, headActions);

  // Vistas guardadas
  const tabsRow = makeEl('div', 'view-tabs-row');
  const builtInViews = [
    { id: 'all', name: 'Todas', filters: { status: 'all', priority: 'all', tag: '', due: 'all' } },
    { id: 'in_progress', name: 'En curso', filters: { status: 'in_progress', priority: 'all', tag: '', due: 'all' } },
    { id: 'week', name: 'Próximos 7 días', filters: { status: 'all', priority: 'all', tag: '', due: 'week' } },
    { id: 'overdue', name: 'Vencidas', filters: { status: 'all', priority: 'all', tag: '', due: 'overdue' } }
  ];

  const allViews = [...builtInViews, ...(state.savedViews || [])];
  allViews.forEach(v => {
    const wrap = makeEl('div', 'saved-view-chip-wrap');
    const chip = makeEl('button', `view-chip ${state.activeViewId === v.id ? 'active' : ''}`, v.name);
    chip.type = 'button';
    chip.addEventListener('click', () => {
      onStateChange({
        activeViewId: v.id,
        status: v.filters.status || 'all',
        priority: v.filters.priority || 'all',
        tag: v.filters.tag || '',
        due: v.filters.due || 'all'
      });
    });
    wrap.appendChild(chip);
    if (v.custom) {
      const del = makeEl('button', 'saved-view-del', '×');
      del.type = 'button';
      del.setAttribute('aria-label', `Eliminar vista ${v.name}`);
      del.addEventListener('click', (e) => {
        e.stopPropagation();
        onDeleteView(v.id);
      });
      wrap.appendChild(del);
    }
    tabsRow.appendChild(wrap);
  });

  const saveViewBtn = makeEl('button', 'view-chip view-chip-add', '+ Guardar vista');
  saveViewBtn.type = 'button';
  saveViewBtn.addEventListener('click', onSaveView);
  tabsRow.appendChild(saveViewBtn);

  // Barra de filtros combinables
  const filterBar = makeEl('div', 'data-filter-bar');

  const mkSelect = (label, value, options, onChange) => {
    const wrap = makeEl('label', 'filter-field');
    wrap.appendChild(makeEl('span', 'sr-only', label));
    const sel = makeEl('select', 'sort-select');
    sel.setAttribute('aria-label', label);
    options.forEach(([val, txt]) => {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = txt;
      if (val === value) opt.selected = true;
      sel.appendChild(opt);
    });
    sel.addEventListener('change', () => onChange(sel.value));
    wrap.appendChild(sel);
    return wrap;
  };

  filterBar.appendChild(mkSelect('Filtrar por estado', state.status, [
    ['all', 'Estado: Todos'],
    ['todo', 'Por hacer'],
    ['in_progress', 'En curso'],
    ['done', 'Completada']
  ], (v) => onStateChange({ activeViewId: '', status: v })));

  filterBar.appendChild(mkSelect('Filtrar por prioridad', state.priority, [
    ['all', 'Prioridad: Todas'],
    ['high', 'Alta'],
    ['medium', 'Media'],
    ['low', 'Baja']
  ], (v) => onStateChange({ activeViewId: '', priority: v })));

  filterBar.appendChild(mkSelect('Filtrar por fecha', state.due, [
    ['all', 'Fecha: Todas'],
    ['overdue', 'Vencidas'],
    ['today', 'Hoy'],
    ['week', 'Próximos 7 días'],
    ['scheduled', 'Con fecha'],
    ['unscheduled', 'Sin fecha']
  ], (v) => onStateChange({ activeViewId: '', due: v })));

  const tagOptions = [['', 'Etiqueta: Todas'], ...tags.map(t => [t.path, `#${t.path}`])];
  filterBar.appendChild(mkSelect('Filtrar por etiqueta', state.tag || '', tagOptions, (v) => onStateChange({ activeViewId: '', tag: v })));

  const filtered = filterTableNotes(notes, {
    status: state.status,
    priority: state.priority,
    tag: state.tag,
    due: state.due,
    query: state.query
  });
  const sorted = sortTableNotes(filtered, state.sortCol || 'updatedAt', state.sortDir || 'desc');

  const tableScroll = makeEl('div', 'table-scroll');
  const table = makeEl('table', 'memora-table');
  const thead = document.createElement('thead');
  const hrow = document.createElement('tr');
  const cols = [
    ['title', 'Título'],
    ['status', 'Estado'],
    ['priority', 'Prioridad'],
    ['dueDate', 'Fecha límite'],
    ['progress', 'Progreso'],
    ['tags', 'Etiquetas'],
    ['updatedAt', 'Actualizada']
  ];

  cols.forEach(([key, label]) => {
    const th = document.createElement('th');
    th.scope = 'col';
    if (key === 'tags') {
      th.textContent = label;
    } else {
      const btn = makeEl('button', 'th-sort-btn', label);
      btn.type = 'button';
      if (state.sortCol === key) {
        const arrow = makeEl('span', 'th-sort-arrow', state.sortDir === 'asc' ? '↑' : '↓');
        arrow.setAttribute('aria-hidden', 'true');
        btn.appendChild(arrow);
      }
      btn.addEventListener('click', () => {
        const nextDir = state.sortCol === key && state.sortDir === 'asc' ? 'desc' : 'asc';
        onStateChange({ sortCol: key, sortDir: nextDir });
      });
      th.appendChild(btn);
    }
    hrow.appendChild(th);
  });
  thead.appendChild(hrow);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  let sumDone = 0;
  let sumTotal = 0;
  const todayIso = getLocalDateISO();

  if (sorted.length === 0) {
    const tr = document.createElement('tr');
    const td = makeEl('td', 'table-empty-cell', 'No hay notas que coincidan con estos filtros.');
    td.colSpan = 7;
    tr.appendChild(td);
    tbody.appendChild(tr);
  } else {
    sorted.forEach(note => {
      const tr = document.createElement('tr');
      const st = normalizeStatus(note.status);
      const pr = normalizePriority(note.priority);
      const due = normalizeDueDate(note.dueDate);
      const prog = getNoteTaskProgress(note.content);
      sumDone += prog.done;
      sumTotal += prog.total;

      const tdTitle = document.createElement('td');
      tdTitle.className = 'td-title';
      const titleBtn = makeEl('button', 'table-note-link', note.title || 'Sin título');
      titleBtn.type = 'button';
      titleBtn.addEventListener('click', () => onOpenNote(note.id));
      tdTitle.appendChild(titleBtn);
      tr.appendChild(tdTitle);

      const tdStatus = document.createElement('td');
      const selSt = makeEl('select', `cell-select status-pill status-${st}`);
      selSt.setAttribute('aria-label', `Estado de ${note.title || 'nota'}`);
      NOTE_STATUSES.forEach(optVal => {
        const o = document.createElement('option');
        o.value = optVal;
        o.textContent = STATUS_LABELS[optVal];
        if (optVal === st) o.selected = true;
        selSt.appendChild(o);
      });
      selSt.addEventListener('change', () => onPatchNote(note.id, { status: selSt.value }));
      tdStatus.appendChild(selSt);
      tr.appendChild(tdStatus);

      const tdPrio = document.createElement('td');
      const selPr = makeEl('select', `cell-select prio-pill prio-${pr}`);
      selPr.setAttribute('aria-label', `Prioridad de ${note.title || 'nota'}`);
      NOTE_PRIORITIES.forEach(optVal => {
        const o = document.createElement('option');
        o.value = optVal;
        o.textContent = PRIORITY_LABELS[optVal];
        if (optVal === pr) o.selected = true;
        selPr.appendChild(o);
      });
      selPr.addEventListener('change', () => onPatchNote(note.id, { priority: selPr.value }));
      tdPrio.appendChild(selPr);
      tr.appendChild(tdPrio);

      const tdDue = document.createElement('td');
      const dateIn = document.createElement('input');
      dateIn.type = 'date';
      dateIn.className = `cell-date ${due && due < todayIso && st !== 'done' ? 'is-overdue' : ''}`;
      dateIn.value = due || '';
      dateIn.setAttribute('aria-label', `Fecha límite de ${note.title || 'nota'}`);
      dateIn.addEventListener('change', () => onPatchNote(note.id, { dueDate: dateIn.value || null }));
      tdDue.appendChild(dateIn);
      tr.appendChild(tdDue);

      const tdProg = document.createElement('td');
      tdProg.className = 'td-progress';
      if (prog.total > 0) {
        const pWrap = makeEl('div', 'cell-prog');
        pWrap.appendChild(makeEl('span', 'cell-prog-num', `${prog.done}/${prog.total}`));
        const mini = makeEl('div', 'prog-track prog-track-xs');
        const fill = makeEl('div', 'prog-fill');
        fill.style.width = `${prog.pct}%`;
        mini.appendChild(fill);
        pWrap.appendChild(mini);
        tdProg.appendChild(pWrap);
      } else {
        tdProg.textContent = '—';
      }
      tr.appendChild(tdProg);

      const tdTags = document.createElement('td');
      tdTags.className = 'td-tags';
      const noteTags = Array.isArray(note.tags) ? note.tags.slice(0, 2) : [];
      if (noteTags.length) {
        noteTags.forEach(t => tdTags.appendChild(makeEl('span', 'card-tag', `#${normalizeTag(t)}`)));
      } else {
        tdTags.textContent = '—';
      }
      tr.appendChild(tdTags);

      const tdUpd = makeEl('td', 'td-muted', formatUpdatedShort(note.updatedAt));
      tr.appendChild(tdUpd);
      tbody.appendChild(tr);
    });
  }

  table.appendChild(tbody);
  tableScroll.appendChild(table);

  const foot = makeEl('div', 'table-footer-summary');
  foot.textContent = `${sorted.length} nota${sorted.length === 1 ? '' : 's'} · ${sumDone} / ${sumTotal} tareas completadas`;

  inner.append(head, tabsRow, filterBar, tableScroll, foot);
  container.appendChild(inner);
}

export function renderKanbanView(container, ctx) {
  const { notes, tags, state, onOpenNote, onPatchNote, onStateChange, onCreateNote } = ctx;
  container.innerHTML = '';
  const inner = makeEl('div', 'data-view-inner');

  const head = makeEl('div', 'data-view-head');
  head.appendChild(makeEl('h1', 'data-view-title', 'Kanban'));
  const controls = makeEl('div', 'data-filter-bar');

  const mkSel = (aria, val, opts, cb) => {
    const sel = makeEl('select', 'sort-select');
    sel.setAttribute('aria-label', aria);
    opts.forEach(([v, txt]) => {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = txt;
      if (v === val) o.selected = true;
      sel.appendChild(o);
    });
    sel.addEventListener('change', () => cb(sel.value));
    return sel;
  };

  controls.appendChild(mkSel('Filtrar por prioridad', state.priority || 'all', [
    ['all', 'Prioridad: Todas'],
    ['high', 'Alta'],
    ['medium', 'Media'],
    ['low', 'Baja']
  ], (v) => onStateChange({ priority: v })));

  controls.appendChild(mkSel('Filtrar por etiqueta', state.tag || '', [
    ['', 'Etiqueta: Todas'],
    ...tags.map(t => [t.path, `#${t.path}`])
  ], (v) => onStateChange({ tag: v })));

  head.appendChild(controls);

  const filtered = filterTableNotes(notes, {
    status: 'all',
    priority: state.priority || 'all',
    tag: state.tag || '',
    query: state.query || ''
  });
  const todayIso = getLocalDateISO();
  const board = makeEl('div', 'kanban-board');
  const colEls = new Map();

  let activeDrag = null;

  NOTE_STATUSES.forEach(statusKey => {
    const colNotes = filtered.filter(n => normalizeStatus(n.status) === statusKey);
    const col = makeEl('section', 'kanban-col');
    col.dataset.status = statusKey;
    col.setAttribute('aria-label', STATUS_LABELS[statusKey]);

    const colHead = makeEl('div', 'kanban-col-head');
    const colTitle = makeEl('div', 'kanban-col-title');
    colTitle.appendChild(makeEl('span', `status-dot status-${statusKey}`));
    colTitle.appendChild(makeEl('span', '', STATUS_LABELS[statusKey]));
    colTitle.appendChild(makeEl('span', 'kanban-count', String(colNotes.length)));

    const addBtn = makeEl('button', 'icon-btn icon-btn-xs', '+');
    addBtn.type = 'button';
    addBtn.setAttribute('aria-label', `Añadir en ${STATUS_LABELS[statusKey]}`);
    addBtn.addEventListener('click', () => onCreateNote({
      status: statusKey,
      priority: state.priority && state.priority !== 'all' ? state.priority : 'medium',
      tags: state.tag ? [state.tag] : []
    }));

    colHead.append(colTitle, addBtn);
    const colList = makeEl('div', 'kanban-col-list');

    if (colNotes.length === 0) {
      colList.appendChild(makeEl('p', 'kanban-empty', 'Sin notas'));
    }

    colNotes.forEach(note => {
      const card = makeEl('article', 'kanban-card');
      card.dataset.id = note.id;
      card.setAttribute('data-color', note.color || 'graphite');
      const prog = getNoteTaskProgress(note.content);
      const pr = normalizePriority(note.priority);
      const due = normalizeDueDate(note.dueDate);

      const titleBtn = makeEl('button', 'kanban-card-title', note.title || 'Sin título');
      titleBtn.type = 'button';
      titleBtn.addEventListener('click', (e) => {
        if (activeDrag && activeDrag.moved) {
          e.preventDefault();
          return;
        }
        onOpenNote(note.id);
      });

      const meta = makeEl('div', 'kanban-card-meta');
      meta.appendChild(makeEl('span', `prio-tag prio-${pr}`, PRIORITY_LABELS[pr]));
      if (due) {
        meta.appendChild(makeEl('span', `due-tag ${due < todayIso && statusKey !== 'done' ? 'is-overdue' : ''}`, formatShortDate(due)));
      }
      if (prog.total > 0) {
        meta.appendChild(makeEl('span', 'prog-tag', `${prog.done}/${prog.total}`));
      }

      const foot = makeEl('div', 'kanban-card-foot');
      const firstTag = Array.isArray(note.tags) && note.tags[0] ? `#${normalizeTag(note.tags[0])}` : '';
      foot.appendChild(makeEl('span', 'card-tag-inline', firstTag));

      const moveSel = makeEl('select', 'kanban-move-select');
      moveSel.setAttribute('aria-label', `Mover ${note.title || 'nota'} a columna`);
      NOTE_STATUSES.forEach(optVal => {
        const o = document.createElement('option');
        o.value = optVal;
        o.textContent = STATUS_LABELS[optVal];
        if (optVal === statusKey) o.selected = true;
        moveSel.appendChild(o);
      });
      moveSel.addEventListener('change', () => onPatchNote(note.id, { status: moveSel.value }));
      foot.appendChild(moveSel);

      card.append(titleBtn, meta, foot);

      // Arrastre unificado para mouse y pantalla táctil
      card.addEventListener('pointerdown', (e) => {
        if (e.target.closest('select, button.kanban-card-title')) return;
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        activeDrag = {
          noteId: note.id,
          fromStatus: statusKey,
          card,
          startX: e.clientX,
          startY: e.clientY,
          moved: false
        };
        card.setPointerCapture?.(e.pointerId);
      });

      card.addEventListener('pointermove', (e) => {
        if (!activeDrag || activeDrag.noteId !== note.id) return;
        const dist = Math.hypot(e.clientX - activeDrag.startX, e.clientY - activeDrag.startY);
        if (dist > 6) {
          activeDrag.moved = true;
          card.classList.add('is-dragging');
          colEls.forEach(el => el.classList.remove('drop-target'));
          const hit = document.elementsFromPoint(e.clientX, e.clientY).find(el => el.classList?.contains('kanban-col'));
          if (hit) hit.classList.add('drop-target');
        }
      });

      const endDrag = (e) => {
        if (!activeDrag || activeDrag.noteId !== note.id) return;
        const drag = activeDrag;
        activeDrag = null;
        card.classList.remove('is-dragging');
        colEls.forEach(el => el.classList.remove('drop-target'));
        if (drag.moved) {
          const hit = document.elementsFromPoint(e.clientX, e.clientY).find(el => el.classList?.contains('kanban-col'));
          const targetStatus = hit?.dataset?.status;
          if (targetStatus && targetStatus !== drag.fromStatus) {
            onPatchNote(drag.noteId, { status: targetStatus });
          }
        }
      };

      card.addEventListener('pointerup', endDrag);
      card.addEventListener('pointercancel', endDrag);

      colList.appendChild(card);
    });

    col.append(colHead, colList);
    colEls.set(statusKey, col);
    board.appendChild(col);
  });

  inner.append(head, board);
  container.appendChild(inner);
}

export function renderCalendarView(container, ctx) {
  const { notes, state, onOpenNote, onPatchNote, onStateChange, onCreateNoteForDate, onExportICS } = ctx;
  container.innerHTML = '';
  const inner = makeEl('div', 'data-view-inner');

  const todayIso = getLocalDateISO();
  const mode = state.mode === 'timeline' ? 'timeline' : 'month';
  const curYear = Number(state.year) || new Date().getFullYear();
  const curMonth = Number.isInteger(state.month) ? state.month : new Date().getMonth();

  const activeNotes = notes.filter(n => n && !n.isDeleted && !n.isArchived && !n.isTemplate);

  const head = makeEl('div', 'data-view-head');
  const nav = makeEl('div', 'cal-nav');
  const prevBtn = makeEl('button', 'icon-btn', '‹');
  prevBtn.type = 'button';
  prevBtn.setAttribute('aria-label', mode === 'month' ? 'Mes anterior' : 'Semana anterior');
  const nextBtn = makeEl('button', 'icon-btn', '›');
  nextBtn.type = 'button';
  nextBtn.setAttribute('aria-label', mode === 'month' ? 'Mes siguiente' : 'Semana siguiente');
  const todayBtn = makeEl('button', 'btn-outline btn-sm', 'Hoy');
  todayBtn.type = 'button';

  const headingDate = new Date(curYear, curMonth, 1);
  const headingLabel = mode === 'month'
    ? headingDate.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' })
    : `Línea de tiempo · ${formatShortDate(state.timelineStart || todayIso)}`;
  const titleEl = makeEl('h1', 'data-view-title cal-title', headingLabel.charAt(0).toUpperCase() + headingLabel.slice(1));

  prevBtn.addEventListener('click', () => {
    if (mode === 'month') {
      const d = new Date(curYear, curMonth - 1, 1);
      onStateChange({ year: d.getFullYear(), month: d.getMonth() });
    } else {
      onStateChange({ timelineStart: addDaysISO(state.timelineStart || todayIso, -7) });
    }
  });

  nextBtn.addEventListener('click', () => {
    if (mode === 'month') {
      const d = new Date(curYear, curMonth + 1, 1);
      onStateChange({ year: d.getFullYear(), month: d.getMonth() });
    } else {
      onStateChange({ timelineStart: addDaysISO(state.timelineStart || todayIso, 7) });
    }
  });

  todayBtn.addEventListener('click', () => {
    const now = new Date();
    onStateChange({ year: now.getFullYear(), month: now.getMonth(), timelineStart: todayIso });
  });

  nav.append(prevBtn, nextBtn, todayBtn, titleEl);

  const rightBar = makeEl('div', 'cal-right-controls');
  const switcher = makeEl('div', 'view-switch');
  const mBtn = makeEl('button', 'view-tab', 'Mensual');
  mBtn.type = 'button';
  mBtn.setAttribute('aria-selected', String(mode === 'month'));
  mBtn.addEventListener('click', () => onStateChange({ mode: 'month' }));
  const tBtn = makeEl('button', 'view-tab', 'Línea de tiempo');
  tBtn.type = 'button';
  tBtn.setAttribute('aria-selected', String(mode === 'timeline'));
  tBtn.addEventListener('click', () => onStateChange({ mode: 'timeline', timelineStart: state.timelineStart || todayIso }));
  switcher.append(mBtn, tBtn);

  const icsBtn = makeEl('button', 'btn-outline btn-sm', 'Exportar .ics');
  icsBtn.type = 'button';
  icsBtn.addEventListener('click', onExportICS);

  rightBar.append(switcher, icsBtn);
  head.append(nav, rightBar);
  inner.appendChild(head);

  const byDate = new Map();
  activeNotes.forEach(n => {
    const due = normalizeDueDate(n.dueDate);
    const dailyMatch = /^daily_(\d{4}-\d{2}-\d{2})$/.exec(n.id || '');
    const key = due || (dailyMatch ? dailyMatch[1] : null);
    if (!key) return;
    if (!byDate.has(key)) byDate.set(key, []);
    byDate.get(key).push(n);
  });

  if (mode === 'month') {
    const weekdays = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
    const calScroll = makeEl('div', 'cal-scroll');
    const grid = makeEl('div', 'cal-grid');
    weekdays.forEach(w => grid.appendChild(makeEl('div', 'cal-weekday', w)));

    const first = new Date(curYear, curMonth, 1);
    const offset = (first.getDay() + 6) % 7;
    const daysInMonth = new Date(curYear, curMonth + 1, 0).getDate();
    const totalCells = Math.ceil((offset + daysInMonth) / 7) * 7;

    let dragNoteId = null;

    for (let i = 0; i < totalCells; i++) {
      const dayNum = i - offset + 1;
      const d = new Date(curYear, curMonth, dayNum);
      const iso = getLocalDateISO(d);
      const inMonth = d.getMonth() === curMonth;
      const cell = makeEl('div', `cal-cell ${inMonth ? '' : 'is-other'} ${iso === todayIso ? 'is-today' : ''}`);
      cell.dataset.date = iso;

      const cellHead = makeEl('div', 'cal-cell-head');
      cellHead.appendChild(makeEl('span', 'cal-day-num', String(d.getDate())));
      const addDay = makeEl('button', 'cal-day-add', '+');
      addDay.type = 'button';
      addDay.setAttribute('aria-label', `Crear nota para ${iso}`);
      addDay.addEventListener('click', () => onCreateNoteForDate(iso));
      cellHead.appendChild(addDay);
      cell.appendChild(cellHead);

      const items = byDate.get(iso) || [];
      const list = makeEl('div', 'cal-day-items');
      items.slice(0, 4).forEach(n => {
        const st = normalizeStatus(n.status);
        const pill = makeEl('button', `cal-event status-${st}`, n.title || 'Sin título');
        pill.type = 'button';
        pill.draggable = true;
        pill.title = `${n.title || 'Sin título'} (${STATUS_LABELS[st]})`;
        pill.addEventListener('click', () => onOpenNote(n.id));
        pill.addEventListener('dragstart', () => { dragNoteId = n.id; });
        list.appendChild(pill);
      });
      if (items.length > 4) {
        list.appendChild(makeEl('span', 'cal-more', `+${items.length - 4} más`));
      }

      cell.addEventListener('dragover', (e) => {
        e.preventDefault();
        cell.classList.add('drop-target');
      });
      cell.addEventListener('dragleave', () => cell.classList.remove('drop-target'));
      cell.addEventListener('drop', (e) => {
        e.preventDefault();
        cell.classList.remove('drop-target');
        if (dragNoteId) {
          onPatchNote(dragNoteId, { dueDate: iso });
          dragNoteId = null;
        }
      });

      cell.appendChild(list);
      grid.appendChild(cell);
    }

    calScroll.appendChild(grid);
    inner.appendChild(calScroll);

    const unscheduled = activeNotes.filter(n => !normalizeDueDate(n.dueDate) && !/^daily_\d{4}-\d{2}-\d{2}$/.test(n.id || ''));
    if (unscheduled.length > 0) {
      const strip = makeEl('div', 'cal-unscheduled');
      strip.appendChild(makeEl('span', 'cal-unsched-label', `Sin fecha programada (${unscheduled.length}):`));
      unscheduled.slice(0, 6).forEach(n => {
        const btn = makeEl('button', 'cal-unsched-chip', n.title || 'Sin título');
        btn.type = 'button';
        btn.addEventListener('click', () => onPatchNote(n.id, { dueDate: todayIso }));
        btn.title = 'Clic para programar hoy';
        strip.appendChild(btn);
      });
      inner.appendChild(strip);
    }
  } else {
    const startIso = state.timelineStart || todayIso;
    const days = Array.from({ length: 14 }, (_, idx) => addDaysISO(startIso, idx));
    const wrap = makeEl('div', 'timeline-scroll');
    const grid = makeEl('div', 'timeline-table');

    const hdr = makeEl('div', 'tl-row tl-head');
    hdr.appendChild(makeEl('div', 'tl-label-cell', 'Estado / Nota'));
    days.forEach(dIso => {
      const d = new Date(`${dIso}T12:00:00Z`);
      const c = makeEl('div', `tl-day-cell ${dIso === todayIso ? 'is-today' : ''}`);
      c.appendChild(makeEl('span', 'tl-wd', d.toLocaleDateString('es-ES', { weekday: 'narrow' })));
      c.appendChild(makeEl('span', 'tl-dn', String(d.getUTCDate())));
      hdr.appendChild(c);
    });
    grid.appendChild(hdr);

    const scheduled = activeNotes.filter(n => normalizeDueDate(n.dueDate));
    if (scheduled.length === 0) {
      grid.appendChild(makeEl('p', 'timeline-empty', 'No hay notas con fecha límite. Asigna una fecha en Tabla o Detalles para verlas en la línea de tiempo.'));
    } else {
      NOTE_STATUSES.forEach(statusKey => {
        const group = scheduled.filter(n => normalizeStatus(n.status) === statusKey);
        if (group.length === 0) return;
        const gRow = makeEl('div', 'tl-group-head');
        gRow.appendChild(makeEl('span', `status-dot status-${statusKey}`));
        gRow.appendChild(makeEl('span', '', `${STATUS_LABELS[statusKey]} (${group.length})`));
        grid.appendChild(gRow);

        group.forEach(n => {
          const due = normalizeDueDate(n.dueDate);
          const row = makeEl('div', 'tl-row');
          const lbl = makeEl('div', 'tl-label-cell');
          const nBtn = makeEl('button', 'tl-note-btn', n.title || 'Sin título');
          nBtn.type = 'button';
          nBtn.addEventListener('click', () => onOpenNote(n.id));
          lbl.appendChild(nBtn);

          const endIso = days[days.length - 1];
          if (due < startIso) {
            lbl.appendChild(makeEl('span', `tl-offwindow ${statusKey === 'done' ? '' : 'is-overdue'}`, `← ${formatShortDate(due)}`));
          } else if (due > endIso) {
            lbl.appendChild(makeEl('span', 'tl-offwindow', `${formatShortDate(due)} →`));
          }

          const shiftWrap = makeEl('div', 'tl-shift');
          const back = makeEl('button', 'tl-shift-btn', '‹');
          back.type = 'button';
          back.setAttribute('aria-label', 'Mover un día antes');
          back.addEventListener('click', () => onPatchNote(n.id, { dueDate: addDaysISO(due, -1) }));
          const fwd = makeEl('button', 'tl-shift-btn', '›');
          fwd.type = 'button';
          fwd.setAttribute('aria-label', 'Mover un día después');
          fwd.addEventListener('click', () => onPatchNote(n.id, { dueDate: addDaysISO(due, 1) }));
          shiftWrap.append(back, fwd);
          lbl.appendChild(shiftWrap);
          row.appendChild(lbl);

          days.forEach(dIso => {
            const cell = makeEl('div', `tl-slot ${dIso === todayIso ? 'is-today' : ''}`);
            if (due === dIso) {
              const bar = makeEl('button', `tl-bar status-${statusKey}`, formatShortDate(due));
              bar.type = 'button';
              bar.addEventListener('click', () => onOpenNote(n.id));
              cell.appendChild(bar);
            }
            row.appendChild(cell);
          });
          grid.appendChild(row);
        });
      });
    }

    wrap.appendChild(grid);
    inner.appendChild(wrap);
  }

  container.appendChild(inner);
}

export function renderProgressView(container, ctx) {
  const { notes, state, onStateChange } = ctx;
  container.innerHTML = '';
  const inner = makeEl('div', 'data-view-inner');
  const m = computeProgressMetrics(notes);
  const range = state.range === 30 ? 30 : 7;

  const head = makeEl('div', 'data-view-head');
  head.appendChild(makeEl('h1', 'data-view-title', 'Progreso'));
  const switcher = makeEl('div', 'view-switch');
  [7, 30].forEach(d => {
    const b = makeEl('button', 'view-tab', `${d} días`);
    b.type = 'button';
    b.setAttribute('aria-selected', String(range === d));
    b.addEventListener('click', () => onStateChange({ range: d }));
    switcher.appendChild(b);
  });
  head.appendChild(switcher);
  inner.appendChild(head);

  const kpis = makeEl('div', 'kpi-grid');
  const mkKpi = (label, value, sub = '') => {
    const card = makeEl('div', 'kpi-card');
    card.appendChild(makeEl('span', 'kpi-label', label));
    card.appendChild(makeEl('span', 'kpi-value', value));
    if (sub) card.appendChild(makeEl('span', 'kpi-sub', sub));
    return card;
  };
  kpis.appendChild(mkKpi('Tareas completadas', `${m.tasksDone} / ${m.tasksTotal}`, `${m.tasksPct}%`));
  kpis.appendChild(mkKpi('Notas activas', String(m.totalNotes), `${m.statusCounts.in_progress} en curso`));
  kpis.appendChild(mkKpi('Vencidas', String(m.overdueCount), m.overdueCount === 0 ? 'Al día' : 'Requieren atención'));
  kpis.appendChild(mkKpi('Racha activa', `${m.streakDays} día${m.streakDays === 1 ? '' : 's'}`, 'Con notas registradas'));
  inner.appendChild(kpis);

  // Gráfico de barras SVG minimalista
  const series = range === 30 ? m.dailyActivity30 : m.dailyActivity7;
  const maxVal = Math.max(1, ...series.map(s => s.updated));
  const chartCard = makeEl('section', 'chart-card');
  chartCard.appendChild(makeEl('h2', 'chart-title', `Actividad de notas (últimos ${range} días)`));
  const svgW = 680;
  const svgH = 190;
  const padL = 28;
  const padB = 26;
  const padT = 14;
  const innerW = svgW - padL - 12;
  const innerH = svgH - padT - padB;
  const slot = innerW / series.length;
  const barW = Math.max(6, Math.min(34, slot * 0.62));

  let bars = '';
  const tickStep = maxVal <= 4 ? 1 : Math.ceil(maxVal / 4);
  const yMax = Math.ceil(maxVal / tickStep) * tickStep;
  for (let val = 0; val <= yMax; val += tickStep) {
    const y = padT + innerH - (val / Math.max(1, yMax)) * innerH;
    bars += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${svgW - 8}" y2="${y.toFixed(1)}" stroke="var(--border)" stroke-width="1"/>`;
    bars += `<text x="${padL - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--text-muted)">${val}</text>`;
  }

  series.forEach((pt, idx) => {
    const h = pt.updated > 0 ? Math.max(4, (pt.updated / Math.max(1, yMax)) * innerH) : 0;
    const x = padL + idx * slot + (slot - barW) / 2;
    const y = padT + innerH - h;
    bars += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="var(--swatch-slate)"><title>${escapeHtmlBasic(pt.iso)}: ${pt.updated} nota(s)</title></rect>`;
    const showLbl = range === 7 || idx % 5 === 0 || idx === series.length - 1;
    if (showLbl) {
      bars += `<text x="${(x + barW / 2).toFixed(1)}" y="${svgH - 8}" text-anchor="middle" font-size="10" fill="var(--text-muted)">${escapeHtmlBasic(pt.label)}</text>`;
    }
  });

  const svgHost = makeEl('div', 'chart-svg-wrap');
  svgHost.innerHTML = `<svg viewBox="0 0 ${svgW} ${svgH}" width="100%" height="190" role="img" aria-label="Actividad de notas">${bars}</svg>`;
  chartCard.appendChild(svgHost);
  inner.appendChild(chartCard);

  const distGrid = makeEl('div', 'chart-two-col');

  const statusCard = makeEl('section', 'chart-card');
  statusCard.appendChild(makeEl('h2', 'chart-title', 'Por estado'));
  const totalSafe = Math.max(1, m.totalNotes);
  const statusPalette = {
    todo: 'var(--swatch-ochre)',
    in_progress: 'var(--swatch-slate)',
    done: 'var(--swatch-forest)'
  };
  NOTE_STATUSES.forEach(st => {
    const cnt = m.statusCounts[st];
    const pct = Math.round((cnt / totalSafe) * 100);
    const row = makeEl('div', 'dist-row');
    const lbl = makeEl('div', 'dist-labels');
    lbl.append(makeEl('span', '', STATUS_LABELS[st]), makeEl('span', 'dist-num', `${cnt} (${pct}%)`));
    const track = makeEl('div', 'prog-track');
    const fill = makeEl('div', 'prog-fill');
    fill.style.width = `${pct}%`;
    fill.style.background = statusPalette[st];
    track.appendChild(fill);
    row.append(lbl, track);
    statusCard.appendChild(row);
  });

  const tagCard = makeEl('section', 'chart-card');
  tagCard.appendChild(makeEl('h2', 'chart-title', 'Etiquetas principales'));
  if (m.tagCounts.length === 0) {
    tagCard.appendChild(makeEl('p', 'empty-label', 'Sin etiquetas registradas aún.'));
  } else {
    const maxTag = Math.max(1, m.tagCounts[0].count);
    m.tagCounts.forEach(t => {
      const pct = Math.round((t.count / maxTag) * 100);
      const row = makeEl('div', 'dist-row');
      const lbl = makeEl('div', 'dist-labels');
      lbl.append(makeEl('span', '', `#${t.tag}`), makeEl('span', 'dist-num', String(t.count)));
      const track = makeEl('div', 'prog-track');
      const fill = makeEl('div', 'prog-fill');
      fill.style.width = `${pct}%`;
      fill.style.background = 'var(--swatch-plum)';
      track.appendChild(fill);
      row.append(lbl, track);
      tagCard.appendChild(row);
    });
  }

  distGrid.append(statusCard, tagCard);
  inner.appendChild(distGrid);
  container.appendChild(inner);
}

export function renderTemplatesDialog(listEl, ctx) {
  const { customTemplates, onUseTemplate, onEditTemplate, onDeleteTemplate } = ctx;
  listEl.innerHTML = '';
  const all = [
    ...DEFAULT_TEMPLATES,
    ...customTemplates.map(n => ({ ...n, builtin: false }))
  ];

  all.forEach(tpl => {
    const card = makeEl('article', 'tpl-card');
    card.setAttribute('data-color', tpl.color || 'graphite');

    const head = makeEl('div', 'tpl-card-head');
    head.appendChild(makeEl('h2', 'tpl-card-title', tpl.title || 'Plantilla'));
    head.appendChild(makeEl('span', 'tpl-badge', tpl.builtin ? 'Base' : 'Propia'));

    const preview = makeEl('p', 'tpl-preview', formatTemplatePreview(tpl.content || ''));
    const actions = makeEl('div', 'tpl-actions');
    const useBtn = makeEl('button', 'btn-solid btn-sm', 'Usar');
    useBtn.type = 'button';
    useBtn.addEventListener('click', () => onUseTemplate(tpl));
    actions.appendChild(useBtn);

    if (!tpl.builtin) {
      const editBtn = makeEl('button', 'btn-outline btn-sm', 'Editar');
      editBtn.type = 'button';
      editBtn.addEventListener('click', () => onEditTemplate(tpl.id));
      const delBtn = makeEl('button', 'btn-outline btn-danger-text btn-sm', 'Eliminar');
      delBtn.type = 'button';
      delBtn.addEventListener('click', () => onDeleteTemplate(tpl.id));
      actions.append(editBtn, delBtn);
    }

    card.append(head, preview, actions);
    listEl.appendChild(card);
  });
}
