import { executeQuery, evaluateFormula, buildWeeklySummaryContent } from './fase2_logic.js?v=3.7.2';
import { getLocalDateISO } from './core.js?v=3.7.0';

function el(tag, cls = '', text = '') {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text) n.textContent = text;
  return n;
}

export function renderQueriesView(container, ctx) {
  const { notes, state, onStateChange, onOpenNote } = ctx;
  container.innerHTML = '';
  const inner = el('div', 'data-view-inner');

  const head = el('div', 'data-view-head');
  head.appendChild(el('h1', 'data-view-title', 'Consultas y Fórmulas'));
  inner.appendChild(head);

  const presets = [
    { label: 'Pendientes alta', q: 'MOSTRAR titulo, estado, prioridad, fecha, diasRestantes(fecha) DONDE estado != "done" Y prioridad = "high" ORDENAR fecha ASC' },
    { label: 'Progreso #trabajo', q: 'MOSTRAR titulo, progreso, diasRestantes(fecha) DONDE #trabajo ORDENAR progreso DESC' },
    { label: 'Completadas', q: 'MOSTRAR titulo, fecha, etiquetas DONDE estado = "done" ORDENAR fecha DESC' }
  ];

  const presetRow = el('div', 'view-tabs-row');
  presets.forEach(p => {
    const b = el('button', 'view-chip', p.label);
    b.type = 'button';
    b.addEventListener('click', () => onStateChange({ queryText: p.q }));
    presetRow.appendChild(b);
  });
  inner.appendChild(presetRow);

  const qCard = el('section', 'chart-card');
  qCard.appendChild(el('h2', 'chart-title', 'Consulta de notas'));
  const ta = el('textarea', 'query-editor');
  ta.rows = 3;
  ta.value = state.queryText || presets[0].q;
  ta.setAttribute('aria-label', 'Consulta Dataview');
  const runRow = el('div', 'data-filter-bar');
  const runBtn = el('button', 'btn-solid btn-sm', 'Ejecutar consulta');
  runBtn.type = 'button';
  runBtn.addEventListener('click', () => onStateChange({ queryText: ta.value }));
  runRow.appendChild(runBtn);
  qCard.append(ta, runRow);

  const res = executeQuery(state.queryText || presets[0].q, notes, getLocalDateISO());
  const outWrap = el('div', 'table-scroll');
  const tbl = el('table', 'memora-table');
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  res.columns.forEach(col => {
    const th = el('th', '', col);
    th.scope = 'col';
    hr.appendChild(th);
  });
  thead.appendChild(hr);
  const tbody = document.createElement('tbody');
  if (res.rows.length === 0) {
    const tr = document.createElement('tr');
    const td = el('td', 'table-empty-cell', 'Sin coincidencias para esta consulta.');
    td.colSpan = Math.max(1, res.columns.length);
    tr.appendChild(td);
    tbody.appendChild(tr);
  } else {
    res.rows.forEach(row => {
      const tr = document.createElement('tr');
      row.values.forEach((val, idx) => {
        const td = document.createElement('td');
        if (idx === 0) {
          const btn = el('button', 'table-note-link', String(val));
          btn.type = 'button';
          btn.addEventListener('click', () => onOpenNote(row.noteId));
          td.appendChild(btn);
        } else {
          td.textContent = String(val);
        }
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
  }
  tbl.append(thead, tbody);
  outWrap.appendChild(tbl);
  qCard.appendChild(outWrap);
  qCard.appendChild(el('p', 'table-footer-summary', `${res.totalMatched} resultado(s) · ${res.summary.tasksDone}/${res.summary.tasksTotal} tareas`));
  inner.appendChild(qCard);

  // Calculadora rápida de fórmulas
  const fCard = el('section', 'chart-card');
  fCard.appendChild(el('h2', 'chart-title', 'Evaluador de fórmulas'));
  const fRow = el('div', 'formula-bar');
  const fIn = el('input', 'modal-input');
  fIn.type = 'text';
  fIn.value = state.formulaExpr || 'PORCENTAJE(3, 7)';
  fIn.setAttribute('aria-label', 'Expresión de fórmula');
  const fBtn = el('button', 'btn-outline btn-sm', 'Calcular');
  fBtn.type = 'button';
  const fOut = el('div', 'formula-result');

  const compute = () => {
    try {
      const v = evaluateFormula(fIn.value, { todayIso: getLocalDateISO() });
      fOut.textContent = `Resultado: ${v}`;
      fOut.classList.remove('is-error');
    } catch (err) {
      fOut.textContent = err.message;
      fOut.classList.add('is-error');
    }
  };
  fBtn.addEventListener('click', () => {
    onStateChange({ formulaExpr: fIn.value });
  });
  fIn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') onStateChange({ formulaExpr: fIn.value });
  });
  compute();

  fRow.append(fIn, fBtn);
  fCard.append(fRow, fOut, el('p', 'account-note', 'Funciones: SUMA, PROMEDIO, CONTAR, MIN, MAX, REDONDEAR, PORCENTAJE, DIASRESTANTES("AAAA-MM-DD"), HOY(), SI(cond, a, b).'));
  inner.appendChild(fCard);
  container.appendChild(inner);
}

export function renderAutomationsView(container, ctx) {
  const {
    rules, logs, notes, plugins,
    onToggleRule, onDeleteRule, onAddRule,
    onTogglePlugin, onRunWeeklySummary, onExportICS, onExportEditorialPDF
  } = ctx;

  container.innerHTML = '';
  const inner = el('div', 'data-view-inner');
  const head = el('div', 'data-view-head');
  head.appendChild(el('h1', 'data-view-title', 'Plugins y Automatizaciones'));
  inner.appendChild(head);

  // Extensiones integradas seguras
  const extCard = el('section', 'chart-card');
  extCard.appendChild(el('h2', 'chart-title', 'Extensiones integradas'));
  const extGrid = el('div', 'plugin-grid');
  const defs = [
    { key: 'pdf', title: 'Exportador PDF editorial', desc: 'Genera vista A4 limpia en blanco con índice y notas activas.', action: 'Generar PDF', onClick: onExportEditorialPDF },
    { key: 'ics', title: 'Nota a Calendario (.ics)', desc: 'Exporta todas las fechas límite a Google o Apple Calendar.', action: 'Exportar .ics', onClick: onExportICS },
    { key: 'weekly', title: 'Resumen semanal', desc: 'Crea una nota nueva con balance de los últimos 7 días.', action: 'Crear resumen', onClick: onRunWeeklySummary }
  ];
  defs.forEach(d => {
    const c = el('article', 'tpl-card');
    const h = el('div', 'tpl-card-head');
    h.appendChild(el('h3', 'tpl-card-title', d.title));
    const tog = el('input');
    tog.type = 'checkbox';
    tog.checked = plugins[d.key] !== false;
    tog.setAttribute('aria-label', `Activar ${d.title}`);
    tog.addEventListener('change', () => onTogglePlugin(d.key, tog.checked));
    h.appendChild(tog);
    const act = el('button', 'btn-outline btn-sm', d.action);
    act.type = 'button';
    act.disabled = !tog.checked;
    act.addEventListener('click', d.onClick);
    c.append(h, el('p', 'tpl-preview', d.desc), act);
    extGrid.appendChild(c);
  });
  extCard.appendChild(extGrid);
  inner.appendChild(extCard);

  // Reglas declarativas Cuando -> Si -> Entonces
  const ruleCard = el('section', 'chart-card');
  const rh = el('div', 'data-view-head');
  rh.appendChild(el('h2', 'chart-title', 'Reglas automáticas (Cuando → Si → Entonces)'));
  ruleCard.appendChild(rh);

  const form = el('form', 'rule-form');
  form.innerHTML = `
    <input type="text" class="modal-input" id="rlName" placeholder="Nombre de la regla" required>
    <select class="sort-select" id="rlTrigger" aria-label="Disparador">
      <option value="tag_added">Cuando se añade etiqueta</option>
      <option value="all_tasks_done">Cuando se completan todas las tareas</option>
      <option value="note_created">Al crear nota</option>
    </select>
    <select class="sort-select" id="rlCond" aria-label="Condición">
      <option value="always">Siempre</option>
      <option value="tag_equals">Etiqueta igual a</option>
      <option value="status_not">Estado distinto de</option>
    </select>
    <input type="text" class="modal-input" id="rlCondVal" placeholder="Valor (ej: trabajo)">
    <select class="sort-select" id="rlAction" aria-label="Acción">
      <option value="set_status">Fijar estado</option>
      <option value="set_priority">Fijar prioridad</option>
      <option value="set_color">Fijar color</option>
      <option value="add_tag">Añadir etiqueta</option>
    </select>
    <input type="text" class="modal-input" id="rlActionVal" placeholder="ej: high / slate / done" required>
    <button type="submit" class="btn-solid btn-sm">Añadir regla</button>
  `;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    onAddRule({
      id: `rule_${Date.now()}`,
      name: form.querySelector('#rlName').value.trim(),
      enabled: true,
      trigger: form.querySelector('#rlTrigger').value,
      conditionType: form.querySelector('#rlCond').value,
      conditionValue: form.querySelector('#rlCondVal').value.trim(),
      actionType: form.querySelector('#rlAction').value,
      actionValue: form.querySelector('#rlActionVal').value.trim()
    });
    form.reset();
  });
  ruleCard.appendChild(form);

  const list = el('div', 'rule-list');
  rules.forEach(r => {
    const row = el('div', 'rule-row');
    const left = el('label', 'rule-toggle');
    const chk = el('input');
    chk.type = 'checkbox';
    chk.checked = !!r.enabled;
    chk.addEventListener('change', () => onToggleRule(r.id, chk.checked));
    left.append(chk, el('span', 'rule-name', r.name));
    const meta = el('span', 'td-muted', `${r.trigger} → ${r.actionType}: ${r.actionValue}`);
    const del = el('button', 'btn-outline btn-danger-text btn-sm', 'Eliminar');
    del.type = 'button';
    del.addEventListener('click', () => onDeleteRule(r.id));
    row.append(left, meta, del);
    list.appendChild(row);
  });
  ruleCard.appendChild(list);
  inner.appendChild(ruleCard);

  const logCard = el('section', 'chart-card');
  logCard.appendChild(el('h2', 'chart-title', 'Registro reciente de ejecuciones'));
  if (!logs.length) {
    logCard.appendChild(el('p', 'empty-label', 'Aún no se ha disparado ninguna regla.'));
  } else {
    logs.slice(0, 10).forEach(entry => {
      const row = el('div', 'rule-row');
      row.append(
        el('span', 'rule-name', entry.rule),
        el('span', 'td-muted', `${entry.noteTitle} · ${entry.action}`)
      );
      logCard.appendChild(row);
    });
  }
  inner.appendChild(logCard);
  container.appendChild(inner);
}

export function buildEditorialPrintWindow(notes = []) {
  const active = notes.filter(n => n && !n.isDeleted && !n.isArchived && !n.isTemplate);
  const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const toc = active.map((n, i) => `<li>${i + 1}. ${esc(n.title || 'Sin título')}</li>`).join('');
  const body = active.map(n => `
    <article style="break-inside:avoid;margin-bottom:28px;padding-bottom:18px;border-bottom:1px solid #d1d5db">
      <h2 style="margin:0 0 6px;font-size:18px">${esc(n.title || 'Sin título')}</h2>
      <div style="font-size:12px;color:#4b5563;margin-bottom:8px">${esc((n.tags || []).map(t => '#' + t).join(' '))}</div>
      <pre style="white-space:pre-wrap;font-family:inherit;font-size:13px;line-height:1.55;margin:0">${esc(n.content || '')}</pre>
    </article>
  `).join('');
  const win = window.open('', '_blank');
  if (!win) return false;
  win.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Cynthia — Reporte Editorial</title></head><body style="font-family:Georgia,serif;color:#111827;background:#fff;max-width:740px;margin:0 auto;padding:36px"><header style="margin-bottom:28px;border-bottom:2px solid #111827;padding-bottom:12px"><h1 style="margin:0">Cynthia — Notas</h1><p style="margin:4px 0 0;font-size:13px;color:#4b5563">${getLocalDateISO()} · ${active.length} notas</p></header><section style="margin-bottom:28px"><h2 style="font-size:14px;text-transform:uppercase;letter-spacing:.04em">Índice</h2><ul style="list-style:none;padding:0;font-size:13px;line-height:1.6">${toc}</ul></section>${body}<script>window.onload=()=>window.print()</script></body></html>`);
  win.document.close();
  return true;
}

export { buildWeeklySummaryContent };
