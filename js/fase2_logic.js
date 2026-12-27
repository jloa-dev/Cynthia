import {
  normalizeStatus,
  normalizePriority,
  normalizeDueDate,
  normalizeTag,
  getLocalDateISO,
  getNoteTaskProgress,
  noteMatchesTag,
  STATUS_LABELS,
  PRIORITY_LABELS
} from './core.js?v=3.7.0';

function tokenizeFormula(src) {
  const tokens = [];
  const s = String(src || '');
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) { i += 1; continue; }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      let val = '';
      while (i < s.length && s[i] !== quote) {
        val += s[i++];
      }
      if (s[i] === quote) i += 1;
      tokens.push({ type: 'str', value: val });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(s[i + 1] || ''))) {
      let num = '';
      while (i < s.length && /[0-9.]/.test(s[i])) num += s[i++];
      const n = Number(num);
      if (Number.isNaN(n)) throw new Error(`Número inválido: ${num}`);
      tokens.push({ type: 'num', value: n });
      continue;
    }
    const two = s.slice(i, i + 2);
    if (two === '!=' || two === '<=' || two === '>=' || two === '==') {
      tokens.push({ type: 'op', value: two === '==' ? '=' : two });
      i += 2;
      continue;
    }
    if ('+-*/()=<>.,'.includes(ch) && ch !== '.') {
      tokens.push({ type: ch === ',' ? 'comma' : (ch === '(' ? 'lp' : (ch === ')' ? 'rp' : 'op')), value: ch });
      i += 1;
      continue;
    }
    if (/[a-zA-ZáéíóúÁÉÍÓÚñÑ_#]/.test(ch)) {
      let id = '';
      while (i < s.length && /[a-zA-ZáéíóúÁÉÍÓÚñÑ0-9_/#-]/.test(s[i])) id += s[i++];
      tokens.push({ type: 'id', value: id });
      continue;
    }
    throw new Error(`Carácter no admitido: ${ch}`);
  }
  return tokens;
}

function toNum(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function diffDays(isoTarget, isoBase) {
  const t = normalizeDueDate(isoTarget);
  const b = normalizeDueDate(isoBase) || getLocalDateISO();
  if (!t) return null;
  const d1 = Date.parse(`${t}T12:00:00Z`);
  const d2 = Date.parse(`${b}T12:00:00Z`);
  return Math.round((d1 - d2) / 86400000);
}

// Evaluador recursivo seguro sin eval() ni new Function()
export function evaluateFormula(expr, ctx = {}) {
  const tokens = tokenizeFormula(expr);
  if (tokens.length === 0) return '';
  let pos = 0;
  const todayIso = ctx.todayIso || getLocalDateISO();
  const vars = ctx.vars || {};

  const peek = () => tokens[pos];
  const next = () => tokens[pos++];

  const callFn = (nameRaw, args) => {
    const fn = nameRaw.toUpperCase();
    if (fn === 'SUMA' || fn === 'SUM') return args.flat().reduce((a, b) => a + toNum(b), 0);
    if (fn === 'PROMEDIO' || fn === 'AVG') {
      const flat = args.flat().map(toNum);
      return flat.length ? Number((flat.reduce((a, b) => a + b, 0) / flat.length).toFixed(2)) : 0;
    }
    if (fn === 'CONTAR' || fn === 'COUNT') return args.flat().filter(x => x !== null && x !== undefined && x !== '').length;
    if (fn === 'MIN') return args.length ? Math.min(...args.flat().map(toNum)) : 0;
    if (fn === 'MAX') return args.length ? Math.max(...args.flat().map(toNum)) : 0;
    if (fn === 'REDONDEAR' || fn === 'ROUND') {
      const d = Math.max(0, Math.min(6, Math.floor(toNum(args[1] ?? 0))));
      const f = 10 ** d;
      return Math.round(toNum(args[0]) * f) / f;
    }
    if (fn === 'PORCENTAJE' || fn === 'PCT') {
      const total = toNum(args[1]);
      return total === 0 ? 0 : Math.round((toNum(args[0]) / total) * 100);
    }
    if (fn === 'DIASRESTANTES' || fn === 'DAYSLEFT') {
      return args[0] ? diffDays(args[0], todayIso) : null;
    }
    if (fn === 'HOY' || fn === 'TODAY') return todayIso;
    if (fn === 'SI' || fn === 'IF') return args[0] ? args[1] : args[2];
    throw new Error(`Función desconocida: ${nameRaw}`);
  };

  function parseLogicalOr() {
    let left = parseLogicalAnd();
    while (peek()?.type === 'id' && ['O', 'OR'].includes(peek().value.toUpperCase())) {
      next();
      const right = parseLogicalAnd();
      left = Boolean(left) || Boolean(right);
    }
    return left;
  }

  function parseLogicalAnd() {
    let left = parseComparison();
    while (peek()?.type === 'id' && ['Y', 'AND'].includes(peek().value.toUpperCase())) {
      next();
      const right = parseComparison();
      left = Boolean(left) && Boolean(right);
    }
    return left;
  }

  function parseComparison() {
    let left = parseAdd();
    while (peek()?.type === 'op' && ['=', '!=', '<', '<=', '>', '>='].includes(peek().value)) {
      const op = next().value;
      const right = parseAdd();
      if (op === '=') left = String(left ?? '').toLowerCase() === String(right ?? '').toLowerCase();
      else if (op === '!=') left = String(left ?? '').toLowerCase() !== String(right ?? '').toLowerCase();
      else if (op === '<') left = toNum(left) < toNum(right);
      else if (op === '<=') left = toNum(left) <= toNum(right);
      else if (op === '>') left = toNum(left) > toNum(right);
      else if (op === '>=') left = toNum(left) >= toNum(right);
    }
    return left;
  }

  function parseAdd() {
    let left = parseMul();
    while (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = next().value;
      const right = parseMul();
      left = op === '+' ? toNum(left) + toNum(right) : toNum(left) - toNum(right);
    }
    return left;
  }

  function parseMul() {
    let left = parseUnary();
    while (peek()?.type === 'op' && (peek().value === '*' || peek().value === '/')) {
      const op = next().value;
      const right = parseUnary();
      if (op === '/') left = toNum(right) === 0 ? 0 : toNum(left) / toNum(right);
      else left = toNum(left) * toNum(right);
    }
    return left;
  }

  function parseUnary() {
    if (peek()?.type === 'op' && peek().value === '-') {
      next();
      return -toNum(parseUnary());
    }
    return parsePrimary();
  }

  function parsePrimary() {
    const tk = peek();
    if (!tk) return 0;
    if (tk.type === 'num' || tk.type === 'str') {
      next();
      return tk.value;
    }
    if (tk.type === 'lp') {
      next();
      const val = parseLogicalOr();
      if (peek()?.type === 'rp') next();
      return val;
    }
    if (tk.type === 'id') {
      next();
      if (peek()?.type === 'lp') {
        next();
        const args = [];
        if (peek()?.type !== 'rp') {
          while (true) {
            args.push(parseLogicalOr());
            if (peek()?.type === 'comma') next();
            else break;
          }
        }
        if (peek()?.type === 'rp') next();
        return callFn(tk.value, args);
      }
      const key = tk.value.toLowerCase();
      if (key === 'true' || key === 'verdadero') return true;
      if (key === 'false' || key === 'falso') return false;
      if (Object.prototype.hasOwnProperty.call(vars, key)) return vars[key];
      return tk.value;
    }
    throw new Error(`Expresión inesperada cerca de ${tk.value}`);
  }

  const out = parseLogicalOr();
  if (pos < tokens.length) throw new Error(`Token inesperado: ${tokens[pos].value}`);
  return out;
}

export function buildNoteFormulaVars(note, todayIso = getLocalDateISO()) {
  const prog = getNoteTaskProgress(note?.content || '');
  const due = normalizeDueDate(note?.dueDate);
  return {
    titulo: note?.title || 'Sin título',
    estado: normalizeStatus(note?.status),
    estadolabel: STATUS_LABELS[normalizeStatus(note?.status)],
    prioridad: normalizePriority(note?.priority),
    prioridadlabel: PRIORITY_LABELS[normalizePriority(note?.priority)],
    fecha: due || '',
    hechas: prog.done,
    total: prog.total,
    progreso: prog.pct,
    dias: due ? diffDays(due, todayIso) : '',
    etiquetas: Array.isArray(note?.tags) ? note.tags.map(normalizeTag).join(', ') : '',
    palabras: String(note?.content || '').trim().split(/\s+/).filter(Boolean).length
  };
}

export function parseQueryText(raw = '') {
  const clean = String(raw || '').replace(/\r?\n/g, ' ').trim();
  const res = {
    fields: ['titulo', 'estado', 'prioridad', 'fecha', 'progreso'],
    where: '',
    sortBy: 'fecha',
    sortDir: 'asc',
    format: 'tabla',
    limit: 50
  };
  if (!clean) return res;

  const mFields = clean.match(/MOSTRAR\s+(.+?)(?=\s+(?:DONDE|ORDENAR|FORMATO|LIMITE)\b|$)/i);
  if (mFields) {
    res.fields = mFields[1].split(',').map(s => s.trim()).filter(Boolean);
  }
  const mWhere = clean.match(/DONDE\s+(.+?)(?=\s+(?:ORDENAR|FORMATO|LIMITE)\b|$)/i);
  if (mWhere) res.where = mWhere[1].trim();
  const mSort = clean.match(/ORDENAR\s+([a-zA-Záéíóúñ_()]+)(?:\s+(ASC|DESC))?/i);
  if (mSort) {
    res.sortBy = mSort[1].trim();
    res.sortDir = (mSort[2] || 'asc').toLowerCase();
  }
  const mFmt = clean.match(/FORMATO\s+(tabla|lista|contador)/i);
  if (mFmt) res.format = mFmt[1].toLowerCase();
  const mLim = clean.match(/LIMITE\s+(\d+)/i);
  if (mLim) res.limit = Math.max(1, Math.min(200, Number(mLim[1])));
  return res;
}

export function executeQuery(raw, notes = [], todayIso = getLocalDateISO()) {
  const q = parseQueryText(raw);
  const active = notes.filter(n => n && !n.isDeleted && !n.isArchived && !n.isTemplate);

  const matched = active.filter(note => {
    if (!q.where) return true;
    const tagMatch = [...q.where.matchAll(/#([a-zA-Z0-9_/-]+)/g)];
    let expr = q.where;
    for (const m of tagMatch) {
      const ok = noteMatchesTag(note, m[1]);
      expr = expr.replace(m[0], ok ? 'true' : 'false');
    }
    const vars = buildNoteFormulaVars(note, todayIso);
    try {
      return Boolean(evaluateFormula(expr, { vars, todayIso }));
    } catch {
      return false;
    }
  });

  const rows = matched.map(note => {
    const vars = buildNoteFormulaVars(note, todayIso);
    const values = q.fields.map(field => {
      const f = field.trim();
      const key = f.toLowerCase();
      if (key === 'progreso') return `${vars.hechas}/${vars.total} (${vars.progreso}%)`;
      if (key === 'estado') return vars.estadolabel;
      if (key === 'prioridad') return vars.prioridadlabel;
      if (Object.prototype.hasOwnProperty.call(vars, key)) return vars[key];
      try {
        const val = evaluateFormula(f, { vars, todayIso });
        return val === null || val === undefined ? '—' : val;
      } catch {
        return '—';
      }
    });
    const sortKey = q.sortBy.toLowerCase();
    let sortVal = vars[sortKey] ?? '';
    if (sortKey === 'fecha' && !sortVal) sortVal = '9999-12-31';
    return { noteId: note.id, title: vars.titulo, values, sortVal, vars };
  });

  const factor = q.sortDir === 'desc' ? -1 : 1;
  rows.sort((a, b) => {
    if (typeof a.sortVal === 'number' && typeof b.sortVal === 'number') {
      return (a.sortVal - b.sortVal) * factor;
    }
    return String(a.sortVal).localeCompare(String(b.sortVal), 'es', { sensitivity: 'base' }) * factor;
  });

  const sliced = rows.slice(0, q.limit);
  const doneSum = matched.reduce((s, n) => s + getNoteTaskProgress(n.content).done, 0);
  const totalSum = matched.reduce((s, n) => s + getNoteTaskProgress(n.content).total, 0);
  return {
    query: q,
    columns: q.fields,
    rows: sliced,
    totalMatched: rows.length,
    summary: { tasksDone: doneSum, tasksTotal: totalSum }
  };
}

export const DEFAULT_AUTOMATIONS = [
  {
    id: 'rule_auto_done',
    name: 'Completar nota cuando terminen sus tareas',
    enabled: true,
    trigger: 'all_tasks_done',
    conditionType: 'status_not',
    conditionValue: 'done',
    actionType: 'set_status',
    actionValue: 'done'
  },
  {
    id: 'rule_reunion_slate',
    name: 'Poner color Pizarra al etiquetar #reuniones',
    enabled: true,
    trigger: 'tag_added',
    conditionType: 'tag_equals',
    conditionValue: 'reuniones',
    actionType: 'set_color',
    actionValue: 'slate'
  }
];

export function evaluateAutomations(eventType, note, rules = [], payload = {}) {
  const patch = {};
  const logs = [];
  if (!note || note.isTemplate || note.isDeleted) return { patch, logs };
  const prog = getNoteTaskProgress(note.content || '');
  const addedTag = normalizeTag(payload.tag || '');

  for (const r of rules) {
    if (!r || !r.enabled || r.trigger !== eventType) continue;
    if (eventType === 'all_tasks_done' && !(prog.total > 0 && prog.done === prog.total)) continue;
    let ok = true;
    if (r.conditionType === 'tag_equals') {
      const target = normalizeTag(r.conditionValue);
      ok = eventType === 'tag_added' ? (addedTag === target || addedTag.startsWith(`${target}/`)) : noteMatchesTag(note, target);
    } else if (r.conditionType === 'status_not') {
      ok = normalizeStatus(note.status) !== normalizeStatus(r.conditionValue);
    } else if (r.conditionType === 'priority_is') {
      ok = normalizePriority(note.priority) === normalizePriority(r.conditionValue);
    }
    if (!ok) continue;

    if (r.actionType === 'set_status') patch.status = normalizeStatus(r.actionValue);
    else if (r.actionType === 'set_priority') patch.priority = normalizePriority(r.actionValue);
    else if (r.actionType === 'set_color') patch.color = String(r.actionValue || 'graphite');
    else if (r.actionType === 'add_tag') {
      const nt = normalizeTag(r.actionValue);
      if (nt) patch.addTag = nt;
    }
    logs.push({ ts: new Date().toISOString(), rule: r.name, noteTitle: note.title || 'Sin título', action: `${r.actionType}: ${r.actionValue}` });
  }
  return { patch, logs };
}

export function createEmptyCanvas() {
  return { nodes: [], edges: [] };
}

export function validateCanvasData(raw) {
  const nodes = Array.isArray(raw?.nodes) ? raw.nodes.filter(n => n && typeof n.id === 'string' && Number.isFinite(n.x) && Number.isFinite(n.y)) : [];
  const nodeIds = new Set(nodes.map(n => n.id));
  const edges = Array.isArray(raw?.edges) ? raw.edges.filter(e => e && typeof e.id === 'string' && nodeIds.has(e.fromNode) && nodeIds.has(e.toNode)) : [];
  return { nodes, edges };
}

export function applyVoiceCommands(text = '') {
  return String(text || '')
    .replace(/\s*\b(nueva línea|salto de línea)\b\s*/gi, '\n')
    .replace(/\s*\bnueva tarea\b\s*/gi, '\n- [ ] ')
    .replace(/\s*\bdos puntos\b\s*/gi, ': ')
    .replace(/\s*\bpunto y coma\b\s*/gi, '; ')
    .replace(/\s*\bpunto\b/gi, '.')
    .replace(/\s*\bcoma\b/gi, ',');
}

export function buildWeeklySummaryContent(notes = [], todayDate = new Date()) {
  const todayIso = getLocalDateISO(todayDate);
  const sevenAgo = new Date(todayDate);
  sevenAgo.setDate(sevenAgo.getDate() - 7);
  const sevenIso = getLocalDateISO(sevenAgo);
  const active = notes.filter(n => n && !n.isDeleted && !n.isArchived && !n.isTemplate);
  let done = 0;
  let total = 0;
  const overdue = [];
  const recent = [];

  for (const n of active) {
    const p = getNoteTaskProgress(n.content);
    done += p.done;
    total += p.total;
    const due = normalizeDueDate(n.dueDate);
    if (due && due < todayIso && normalizeStatus(n.status) !== 'done') overdue.push(`- [ ] Revisar [[${n.title || 'Sin título'}]] (venció ${due})`);
    const upd = n.updatedAt ? getLocalDateISO(new Date(n.updatedAt)) : '';
    if (upd >= sevenIso) recent.push(`- [[${n.title || 'Sin título'}]]`);
  }

  return [
    `Periodo: ${sevenIso} al ${todayIso}`,
    '',
    '## Balance de tareas',
    `- Completadas: ${done} / ${total}`,
    `- Notas activas: ${active.length}`,
    '',
    '## Vencidas pendientes',
    overdue.length ? overdue.join('\n') : '- Sin notas vencidas.',
    '',
    '## Actualizadas esta semana',
    recent.length ? recent.slice(0, 12).join('\n') : '- Sin actividad registrada.'
  ].join('\n');
}
