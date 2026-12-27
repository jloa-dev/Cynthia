export const LOCAL_WORKSPACE_ID = 'local';
export const MAX_NOTE_BYTES = 850000;
export const MAX_HISTORY_SNAPSHOTS = 12;
export const MAX_UNDO_STATES = 60;

export class BlockUndoStack {
  constructor(limit = MAX_UNDO_STATES) {
    this.limit = Math.max(2, limit);
    this.stacks = new Map();
  }

  _get(noteId) {
    if (!this.stacks.has(noteId)) {
      this.stacks.set(noteId, { undo: [], redo: [] });
    }
    return this.stacks.get(noteId);
  }

  seed(noteId, state) {
    if (!noteId) return;
    const s = this._get(noteId);
    s.undo = [{ title: String(state?.title || ''), content: String(state?.content || '') }];
    s.redo = [];
  }

  push(noteId, state) {
    if (!noteId) return;
    const s = this._get(noteId);
    const next = { title: String(state?.title || ''), content: String(state?.content || '') };
    const top = s.undo[s.undo.length - 1];
    if (top && top.title === next.title && top.content === next.content) return;
    s.undo.push(next);
    if (s.undo.length > this.limit) s.undo.shift();
    s.redo = [];
  }

  undo(noteId) {
    const s = this._get(noteId);
    if (s.undo.length <= 1) return null;
    const cur = s.undo.pop();
    s.redo.push(cur);
    return { ...s.undo[s.undo.length - 1] };
  }

  redo(noteId) {
    const s = this._get(noteId);
    if (s.redo.length === 0) return null;
    const next = s.redo.pop();
    s.undo.push(next);
    return { ...next };
  }

  canUndo(noteId) {
    return this._get(noteId).undo.length > 1;
  }

  canRedo(noteId) {
    return this._get(noteId).redo.length > 0;
  }
}

export function sortNotes(notes = [], mode = 'updated') {
  const arr = [...notes];
  if (mode === 'title') {
    return arr.sort((a, b) => String(a?.title || '').localeCompare(String(b?.title || ''), 'es', { sensitivity: 'base' }));
  }
  if (mode === 'oldest') {
    return arr.sort((a, b) => (Date.parse(a?.updatedAt || 0) || 0) - (Date.parse(b?.updatedAt || 0) || 0));
  }
  return sortNotesByUpdated(arr);
}

export function escapeHtmlBasic(str = '') {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function highlightMatchesHtml(text = '', query = '') {
  const safe = escapeHtmlBasic(text);
  const q = String(query || '').trim();
  if (!q) return safe;
  const escapedQ = escapeHtmlBasic(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return safe.replace(new RegExp(`(${escapedQ})`, 'gi'), '<mark class="search-hit">$1</mark>');
}

export const NOTE_STATUSES = ['todo', 'in_progress', 'done'];
export const STATUS_LABELS = {
  todo: 'Por hacer',
  in_progress: 'En curso',
  done: 'Completada'
};

export const NOTE_PRIORITIES = ['low', 'medium', 'high'];
export const PRIORITY_LABELS = {
  low: 'Baja',
  medium: 'Media',
  high: 'Alta'
};

export function normalizeStatus(raw = '') {
  const val = String(raw || '').trim().toLowerCase();
  if (NOTE_STATUSES.includes(val)) return val;
  if (val === 'por hacer' || val === 'pending' || val === 'pendiente') return 'todo';
  if (val === 'en curso' || val === 'doing' || val === 'en progreso' || val === 'progress') return 'in_progress';
  if (val === 'hecho' || val === 'completada' || val === 'completado' || val === 'completed') return 'done';
  return 'todo';
}

export function normalizePriority(raw = '') {
  const val = String(raw || '').trim().toLowerCase();
  if (NOTE_PRIORITIES.includes(val)) return val;
  if (val === 'baja') return 'low';
  if (val === 'alta' || val === 'urgente') return 'high';
  return 'medium';
}

export function normalizeDueDate(raw = '') {
  if (!raw) return null;
  const s = String(raw).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const dt = new Date(`${s}T12:00:00Z`);
  if (Number.isNaN(dt.getTime()) || dt.toISOString().slice(0, 10) !== s) return null;
  return s;
}

export function getLocalDateISO(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getNoteTaskProgress(markdown = '') {
  let total = 0;
  let done = 0;
  const lines = String(markdown || '').split('\n');
  for (const line of lines) {
    const m = line.match(/^- \[([ xX])\] /);
    if (m) {
      total += 1;
      if (m[1].toLowerCase() === 'x') done += 1;
    }
  }
  return { done, total, pct: total > 0 ? Math.round((done / total) * 100) : 0 };
}

export const DEFAULT_TEMPLATES = [
  {
    id: 'tpl_meeting',
    title: 'Reunión',
    type: 'meeting',
    color: 'slate',
    tags: ['reuniones'],
    status: 'in_progress',
    priority: 'medium',
    content: 'Fecha: {{fecha}} · {{hora}}\nAsistentes: \n\n## Agenda\n- \n\n## Acuerdos\n- \n\n## Próximos pasos\n- [ ] Definir responsable y fecha',
    builtin: true
  },
  {
    id: 'tpl_project',
    title: 'Proyecto',
    type: 'project',
    color: 'burgundy',
    tags: ['proyectos'],
    status: 'todo',
    priority: 'high',
    content: 'Inicio: {{fecha}}\n\n## Objetivo\nDescribe el resultado esperado en una o dos líneas.\n\n## Alcance\n- \n\n## Entregables\n- [ ] Definir estructura base\n- [ ] Primera revisión\n- [ ] Entrega final',
    builtin: true
  },
  {
    id: 'tpl_study',
    title: 'Apunte de estudio',
    type: 'research',
    color: 'forest',
    tags: ['estudio'],
    status: 'todo',
    priority: 'medium',
    content: 'Tema: {{titulo}}\nFecha: {{fecha}}\n\n## Idea principal\n\n## Puntos clave\n- \n\n<details>\n<summary>Preguntas de repaso</summary>\n- ¿Qué problema resuelve?\n- Ejemplo práctico:\n</details>\n\n## Pendientes\n- [ ] Resumir con mis palabras',
    builtin: true
  },
  {
    id: 'tpl_weekly',
    title: 'Checklist semanal',
    type: 'journal',
    color: 'ochre',
    tags: ['diario'],
    status: 'in_progress',
    priority: 'medium',
    content: 'Semana del {{fecha}} ({{diaSemana}})\n\n## Prioridades\n- [ ] Prioridad 1\n- [ ] Prioridad 2\n- [ ] Prioridad 3\n\n## Seguimiento\n- [ ] Revisar tareas vencidas\n- [ ] Limpiar notas sueltas\n\n## Balance\nLogros y ajustes para la siguiente semana:',
    builtin: true
  }
];

export function applyTemplateVariables(text = '', title = '', date = new Date()) {
  const iso = getLocalDateISO(date);
  const hora = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  const diaSemana = date.toLocaleDateString('es-ES', { weekday: 'long' });
  const mes = date.toLocaleDateString('es-ES', { month: 'long' });
  const fechaTexto = date.toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });
  return String(text || '')
    .replaceAll('{{titulo}}', String(title || 'Sin título'))
    .replaceAll('{{fecha}}', iso)
    .replaceAll('{{fechaTexto}}', fechaTexto)
    .replaceAll('{{hora}}', hora)
    .replaceAll('{{diaSemana}}', diaSemana)
    .replaceAll('{{mes}}', mes);
}

export function filterTableNotes(notes = [], filters = {}) {
  const statusFilter = filters.status || 'all';
  const priorityFilter = filters.priority || 'all';
  const tagFilter = filters.tag || '';
  const dueFilter = filters.due || 'all';
  const query = String(filters.query || '').trim().toLowerCase();
  const todayIso = filters.todayIso || getLocalDateISO();
  const plus7 = new Date(`${todayIso}T12:00:00Z`);
  plus7.setUTCDate(plus7.getUTCDate() + 7);
  const weekIso = plus7.toISOString().slice(0, 10);

  return notes.filter(n => {
    if (!n || n.isDeleted || n.isArchived || n.isTemplate) return false;
    const st = normalizeStatus(n.status);
    const pr = normalizePriority(n.priority);
    const due = normalizeDueDate(n.dueDate);
    if (statusFilter !== 'all' && st !== statusFilter) return false;
    if (priorityFilter !== 'all' && pr !== priorityFilter) return false;
    if (tagFilter && !noteMatchesTag(n, tagFilter)) return false;
    if (dueFilter === 'overdue' && (!due || due >= todayIso || st === 'done')) return false;
    if (dueFilter === 'today' && due !== todayIso) return false;
    if (dueFilter === 'week' && (!due || due < todayIso || due > weekIso)) return false;
    if (dueFilter === 'scheduled' && !due) return false;
    if (dueFilter === 'unscheduled' && due) return false;
    if (query) {
      const hay = `${n.title || ''} ${n.content || ''} ${(n.tags || []).join(' ')}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });
}

const PRIORITY_RANK = { low: 1, medium: 2, high: 3 };
const STATUS_RANK = { todo: 1, in_progress: 2, done: 3 };

export function sortTableNotes(notes = [], col = 'updatedAt', dir = 'desc') {
  const factor = dir === 'asc' ? 1 : -1;
  return [...notes].sort((a, b) => {
    let cmp = 0;
    if (col === 'title') {
      cmp = String(a?.title || '').localeCompare(String(b?.title || ''), 'es', { sensitivity: 'base' });
    } else if (col === 'status') {
      cmp = STATUS_RANK[normalizeStatus(a?.status)] - STATUS_RANK[normalizeStatus(b?.status)];
    } else if (col === 'priority') {
      cmp = PRIORITY_RANK[normalizePriority(a?.priority)] - PRIORITY_RANK[normalizePriority(b?.priority)];
    } else if (col === 'dueDate') {
      const dA = normalizeDueDate(a?.dueDate) || '9999-12-31';
      const dB = normalizeDueDate(b?.dueDate) || '9999-12-31';
      cmp = dA.localeCompare(dB);
    } else if (col === 'progress') {
      cmp = getNoteTaskProgress(a?.content).pct - getNoteTaskProgress(b?.content).pct;
    } else {
      cmp = (Date.parse(a?.updatedAt || 0) || 0) - (Date.parse(b?.updatedAt || 0) || 0);
    }
    return cmp * factor;
  });
}

function escapeICS(str = '') {
  return String(str || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

export function buildICSExport(notes = []) {
  const scheduled = notes.filter(n => n && !n.isDeleted && !n.isArchived && !n.isTemplate && normalizeDueDate(n.dueDate));
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Cynthia//Notas y Tareas//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH'
  ];
  for (const n of scheduled) {
    const due = normalizeDueDate(n.dueDate);
    const startCompact = due.replace(/-/g, '');
    const endDate = new Date(`${due}T12:00:00Z`);
    endDate.setUTCDate(endDate.getUTCDate() + 1);
    const endCompact = endDate.toISOString().slice(0, 10).replace(/-/g, '');
    const desc = String(n.content || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${escapeICS(n.id)}@cynthia-space`);
    lines.push(`DTSTAMP:${stamp}`);
    lines.push(`DTSTART;VALUE=DATE:${startCompact}`);
    lines.push(`DTEND;VALUE=DATE:${endCompact}`);
    lines.push(`SUMMARY:${escapeICS(n.title || 'Sin título')}`);
    if (desc) lines.push(`DESCRIPTION:${escapeICS(desc)}`);
    lines.push(`STATUS:${normalizeStatus(n.status) === 'done' ? 'COMPLETED' : 'CONFIRMED'}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

export function computeProgressMetrics(notes = [], todayDate = new Date()) {
  const active = notes.filter(n => n && !n.isDeleted && !n.isArchived && !n.isTemplate);
  const todayIso = getLocalDateISO(todayDate);
  let tasksDone = 0;
  let tasksTotal = 0;
  let overdueCount = 0;
  const statusCounts = { todo: 0, in_progress: 0, done: 0 };
  const tagMap = new Map();
  const activeDaySet = new Set();
  const dailyNotesCount = new Map();
  const dailyDoneNotes = new Map();

  for (const n of active) {
    const st = normalizeStatus(n.status);
    statusCounts[st] += 1;
    const due = normalizeDueDate(n.dueDate);
    if (due && due < todayIso && st !== 'done') overdueCount += 1;
    const prog = getNoteTaskProgress(n.content);
    tasksDone += prog.done;
    tasksTotal += prog.total;

    for (const rawT of n.tags || []) {
      const t = normalizeTag(rawT);
      if (t) tagMap.set(t, (tagMap.get(t) || 0) + 1);
    }

    const updatedIso = n.updatedAt ? getLocalDateISO(new Date(n.updatedAt)) : '';
    const noteDateIso = /^daily_(\d{4}-\d{2}-\d{2})$/.test(n.id || '')
      ? n.id.slice(6)
      : updatedIso;
    if (noteDateIso) {
      activeDaySet.add(noteDateIso);
      dailyNotesCount.set(noteDateIso, (dailyNotesCount.get(noteDateIso) || 0) + 1);
      if (st === 'done') {
        dailyDoneNotes.set(noteDateIso, (dailyDoneNotes.get(noteDateIso) || 0) + 1);
      }
    }
  }

  let streakDays = 0;
  const cursor = new Date(todayDate);
  for (let i = 0; i < 365; i++) {
    const iso = getLocalDateISO(cursor);
    if (activeDaySet.has(iso)) {
      streakDays += 1;
    } else if (i > 0) {
      break;
    }
    cursor.setDate(cursor.getDate() - 1);
  }

  const buildSeries = (days) => {
    const out = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(todayDate);
      d.setDate(d.getDate() - i);
      const iso = getLocalDateISO(d);
      out.push({
        iso,
        label: d.toLocaleDateString('es-ES', { day: 'numeric', month: days <= 7 ? 'short' : undefined }).replace('.', ''),
        updated: dailyNotesCount.get(iso) || 0,
        done: dailyDoneNotes.get(iso) || 0
      });
    }
    return out;
  };

  const tagCounts = Array.from(tagMap.entries())
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  return {
    totalNotes: active.length,
    tasksDone,
    tasksTotal,
    tasksPct: tasksTotal > 0 ? Math.round((tasksDone / tasksTotal) * 100) : 0,
    overdueCount,
    streakDays,
    statusCounts,
    tagCounts,
    dailyActivity7: buildSeries(7),
    dailyActivity30: buildSeries(30)
  };
}

export function buildMarkdownBundle(notes = []) {
  const active = sortNotesByUpdated(notes.filter(n => n && !n.isDeleted && !n.isTemplate));
  return active.map(n => {
    const tags = Array.isArray(n.tags) && n.tags.length ? `\ntags: [${n.tags.join(', ')}]` : '';
    const state = n.isArchived ? '\narchived: true' : (n.isPinned ? '\npinned: true' : '');
    const st = normalizeStatus(n.status);
    const pr = normalizePriority(n.priority);
    const due = normalizeDueDate(n.dueDate);
    const meta = `\nstatus: ${st}\npriority: ${pr}${due ? `\ndue: ${due}` : ''}`;
    return `---\ntitle: ${String(n.title || 'Sin título').replace(/\r?\n/g, ' ')}\nupdated: ${n.updatedAt || ''}${tags}${state}${meta}\n---\n\n# ${n.title || 'Sin título'}\n\n${n.content || ''}`;
  }).join('\n\n---\n\n');
}

export const NOTE_COLORS = ['graphite', 'slate', 'forest', 'burgundy', 'ochre', 'plum'];

export const COLOR_LABELS = {
  graphite: 'Neutro',
  slate: 'Pizarra',
  forest: 'Bosque',
  burgundy: 'Burdeos',
  ochre: 'Ocre',
  plum: 'Ciruela'
};

export function normalizeNoteColor(raw = '') {
  const val = String(raw || '').trim().toLowerCase();
  if (NOTE_COLORS.includes(val)) return val;
  if (val === 'amber' || val === 'yellow' || val === 'gold') return 'ochre';
  if (val === 'blue' || val === 'cyan' || val === 'indigo') return 'slate';
  if (val === 'green' || val === 'emerald' || val === 'teal') return 'forest';
  if (val === 'red' || val === 'rose' || val === 'pink') return 'burgundy';
  if (val === 'purple' || val === 'violet') return 'plum';
  return 'graphite';
}

export function sanitizeUrl(raw = '') {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.href;
  } catch (e) {}
  return '';
}

export function estimateNoteBytes(note) {
  if (!note) return 0;
  try {
    const str = JSON.stringify({
      id: String(note.id || ''),
      title: String(note.title || ''),
      content: String(note.content || ''),
      tags: Array.isArray(note.tags) ? note.tags : [],
      cover: note.cover || null,
      type: note.type || 'idea',
      color: normalizeNoteColor(note.color),
      status: normalizeStatus(note.status),
      priority: normalizePriority(note.priority),
      dueDate: normalizeDueDate(note.dueDate),
      isTemplate: !!note.isTemplate,
      updatedAt: note.updatedAt || ''
    });
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str).length;
    return unescape(encodeURIComponent(str)).length;
  } catch (e) {
    return String(note.content || '').length;
  }
}

export function getLastSyncKey(workspaceId) {
  return workspaceId && workspaceId !== LOCAL_WORKSPACE_ID
    ? `memora_user_${workspaceId}_last_sync`
    : 'memora_guest_last_sync';
}

export function computeSyncCursor(notes = []) {
  let maxIso = '';
  for (const n of notes) {
    const iso = String(n?.updatedAt || '');
    if (iso && iso > maxIso) maxIso = iso;
  }
  return maxIso;
}

export function getHistoryStorageKey(workspaceId, noteId) {
  const scope = workspaceId && workspaceId !== LOCAL_WORKSPACE_ID ? `user_${workspaceId}` : 'guest';
  return `memora_hist_${scope}_${noteId}`;
}

export function pushHistorySnapshot(existing = [], note, limit = MAX_HISTORY_SNAPSHOTS) {
  if (!note) return Array.isArray(existing) ? existing : [];
  const list = Array.isArray(existing) ? [...existing] : [];
  const content = String(note.content || '');
  const title = String(note.title || 'Sin título');
  const prev = list[0];
  if (prev && prev.content === content && prev.title === title) return list;
  list.unshift({
    ts: new Date().toISOString(),
    title,
    content
  });
  return list.slice(0, Math.max(1, limit));
}

export function sortNotesByUpdated(notes = []) {
  return [...notes].sort((a, b) => {
    const tA = Date.parse(a?.updatedAt || 0) || 0;
    const tB = Date.parse(b?.updatedAt || 0) || 0;
    return tB - tA;
  });
}

export function mergeNotesLWW(localNotes = [], remoteNotes = []) {
  const byId = new Map();
  for (const n of remoteNotes) {
    if (n && n.id) byId.set(String(n.id), n);
  }
  for (const n of localNotes) {
    if (!n || !n.id) continue;
    const id = String(n.id);
    const existing = byId.get(id);
    if (!existing) {
      byId.set(id, n);
      continue;
    }
    const localTime = Date.parse(n.updatedAt || 0) || 0;
    const remoteTime = Date.parse(existing.updatedAt || 0) || 0;
    if (localTime > remoteTime) {
      byId.set(id, n);
    }
  }
  return sortNotesByUpdated(Array.from(byId.values()));
}

export class SyncGuard {
  constructor() {
    this.seq = 0;
    this.activeWorkspace = null;
  }

  begin(workspaceId) {
    this.seq += 1;
    this.activeWorkspace = workspaceId;
    return { token: this.seq, workspaceId };
  }

  isCurrent(ctx) {
    return !!ctx && ctx.token === this.seq && ctx.workspaceId === this.activeWorkspace;
  }
}

export function buildStorageKey(workspaceId) {
  if (workspaceId && workspaceId !== LOCAL_WORKSPACE_ID) {
    return `memora_user_${workspaceId}_notes`;
  }
  return 'memora_guest_notes';
}

export function getTodayNoteMeta(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const iso = `${y}-${m}-${d}`;
  const label = date.toLocaleDateString('es-ES', {
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });
  return {
    id: `daily_${iso}`,
    title: label.charAt(0).toUpperCase() + label.slice(1),
    tag: 'diario'
  };
}

export function normalizeTag(raw = '') {
  return String(raw)
    .trim()
    .replace(/^#+/, '')
    .replace(/\s+/g, '-')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\/{2,}/g, '/')
    .toLowerCase();
}

export function buildNestedTagTree(notes = []) {
  const countMap = new Map();
  const active = notes.filter(n => n && !n.isDeleted && !n.isArchived && !n.isTemplate);

  for (const note of active) {
    const seenInNote = new Set();
    for (const rawTag of note.tags || []) {
      const tag = normalizeTag(rawTag);
      if (!tag) continue;
      const parts = tag.split('/');
      let prefix = '';
      for (const part of parts) {
        prefix = prefix ? `${prefix}/${part}` : part;
        if (!seenInNote.has(prefix)) {
          seenInNote.add(prefix);
          countMap.set(prefix, (countMap.get(prefix) || 0) + 1);
        }
      }
    }
  }

  const allPaths = Array.from(countMap.keys());
  return Array.from(countMap.entries())
    .map(([path, count]) => {
      const segments = path.split('/');
      const parentPath = segments.length > 1 ? segments.slice(0, -1).join('/') : null;
      const hasChildren = allPaths.some(p => p.startsWith(`${path}/`));
      return {
        path,
        parentPath,
        hasChildren,
        name: segments[segments.length - 1],
        depth: segments.length - 1,
        count
      };
    })
    .sort((a, b) => a.path.localeCompare(b.path, 'es'));
}

export function noteMatchesTag(note, selectedTag) {
  if (!selectedTag) return true;
  const target = normalizeTag(selectedTag);
  return (note.tags || []).some(t => {
    const norm = normalizeTag(t);
    return norm === target || norm.startsWith(`${target}/`);
  });
}

export function extractTasksAcrossNotes(notes = []) {
  const tasks = [];
  const active = sortNotesByUpdated(notes.filter(n => n && !n.isDeleted && !n.isArchived && !n.isTemplate));

  for (const note of active) {
    const lines = String(note.content || '').split('\n');
    let taskIdx = 0;
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^- \[([ xX])\] (.*)$/);
      if (m) {
        tasks.push({
          noteId: note.id,
          noteTitle: note.title || 'Sin título',
          taskIndex: taskIdx,
          checked: m[1].toLowerCase() === 'x',
          text: m[2].trim()
        });
        taskIdx += 1;
      }
    }
  }

  return tasks;
}

export function toggleTaskAtIndex(markdown = '', targetIndex) {
  let seen = -1;
  return String(markdown).replace(/^- \[([ xX])\] (.*)$/gm, (full, mark, text) => {
    seen += 1;
    if (seen !== targetIndex) return full;
    const next = mark.toLowerCase() === 'x' ? ' ' : 'x';
    return `- [${next}] ${text}`;
  });
}

export function findBacklinks(targetNote, notes = []) {
  if (!targetNote || !targetNote.title) return [];
  const needle = targetNote.title.trim().toLowerCase();
  if (!needle) return [];

  return sortNotesByUpdated(
    notes.filter(n => n && !n.isDeleted && !n.isArchived && !n.isTemplate && n.id !== targetNote.id)
  ).filter(n => {
    const matches = String(n.content || '').matchAll(/\[\[(.*?)\]\]/g);
    for (const m of matches) {
      if ((m[1] || '').trim().toLowerCase() === needle) return true;
    }
    return false;
  });
}

export function getLocalGraphSubset(targetId, notes = []) {
  const active = notes.filter(n => n && !n.isDeleted && !n.isArchived && !n.isTemplate);
  const target = active.find(n => n.id === targetId);
  if (!target) return [];

  const titleToId = new Map();
  active.forEach(n => {
    if (n.title) titleToId.set(n.title.trim().toLowerCase(), n.id);
  });

  const keep = new Set([target.id]);
  const targetTitle = (target.title || '').trim().toLowerCase();
  const targetTags = new Set((target.tags || []).map(t => normalizeTag(t)));

  for (const m of String(target.content || '').matchAll(/\[\[(.*?)\]\]/g)) {
    const id = titleToId.get((m[1] || '').trim().toLowerCase());
    if (id) keep.add(id);
  }

  for (const n of active) {
    if (n.id === target.id) continue;
    for (const m of String(n.content || '').matchAll(/\[\[(.*?)\]\]/g)) {
      if ((m[1] || '').trim().toLowerCase() === targetTitle) {
        keep.add(n.id);
        break;
      }
    }
    if ((n.tags || []).some(t => targetTags.has(normalizeTag(t)))) {
      keep.add(n.id);
    }
  }

  return active.filter(n => keep.has(n.id)).slice(0, 7);
}
