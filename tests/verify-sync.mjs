import assert from 'node:assert/strict';
import {
  SyncGuard,
  BlockUndoStack,
  sortNotes,
  highlightMatchesHtml,
  buildMarkdownBundle,
  buildStorageKey,
  mergeNotesLWW,
  getTodayNoteMeta,
  normalizeTag,
  normalizeNoteColor,
  sanitizeUrl,
  estimateNoteBytes,
  computeSyncCursor,
  pushHistorySnapshot,
  buildNestedTagTree,
  noteMatchesTag,
  extractTasksAcrossNotes,
  toggleTaskAtIndex,
  findBacklinks,
  getLocalGraphSubset,
  LOCAL_WORKSPACE_ID,
  normalizeStatus,
  normalizePriority,
  normalizeDueDate,
  getNoteTaskProgress,
  filterTableNotes,
  sortTableNotes,
  applyTemplateVariables,
  buildICSExport,
  computeProgressMetrics,
  DEFAULT_TEMPLATES
} from '../js/core.js';

const guard = new SyncGuard();
const c1 = guard.begin('user_a');
const c2 = guard.begin('user_b');
assert.equal(guard.isCurrent(c1), false, 'Respuesta obsoleta de user_a debe descartarse');
assert.equal(guard.isCurrent(c2), true, 'Respuesta actual de user_b debe aceptarse');

assert.equal(buildStorageKey(LOCAL_WORKSPACE_ID), 'memora_guest_notes');
assert.equal(buildStorageKey('uid123'), 'memora_user_uid123_notes');

assert.equal(normalizeNoteColor('burgundy'), 'burgundy');
assert.equal(normalizeNoteColor('amber'), 'ochre');
assert.equal(normalizeNoteColor('blue'), 'slate');
assert.equal(normalizeNoteColor('unknown'), 'graphite');
assert.equal(normalizeNoteColor(''), 'graphite');

const local = [
  { id: '1', title: 'Local newer', updatedAt: '2026-12-26T12:00:00Z' },
  { id: '2', title: 'Remote newer local copy', updatedAt: '2026-12-26T08:00:00Z' },
  { id: '3', title: 'Only local', updatedAt: '2026-12-26T09:00:00Z' }
];
const remote = [
  { id: '1', title: 'Remote older', updatedAt: '2026-12-26T10:00:00Z' },
  { id: '2', title: 'Remote newer', updatedAt: '2026-12-26T11:00:00Z' },
  { id: '4', title: 'Only remote', updatedAt: '2026-12-26T07:00:00Z' }
];
const merged = mergeNotesLWW(local, remote);
assert.equal(merged.length, 4);
assert.equal(merged.find(n => n.id === '1').title, 'Local newer');
assert.equal(merged.find(n => n.id === '2').title, 'Remote newer');
assert.equal(merged[0].id, '1');

const today = getTodayNoteMeta(new Date('2026-12-26T15:00:00Z'));
assert.match(today.id, /^daily_2026-12-\d{2}$/);
assert.equal(today.tag, 'diario');

assert.equal(normalizeTag('  #Trabajo / Backend  '.replace(/\s+/g, '')), 'trabajo/backend');
const tagged = [
  { id: 'a', title: 'A', tags: ['trabajo/backend', 'trabajo/api'], content: '', updatedAt: '2026-12-26T12:00:00Z' },
  { id: 'b', title: 'B', tags: ['estudio'], content: '', updatedAt: '2026-12-26T11:00:00Z' },
  { id: 'c', title: 'C', tags: ['trabajo/backend'], isDeleted: true, content: '', updatedAt: '2026-12-26T13:00:00Z' },
  { id: 'd', title: 'D', tags: ['archivo-tag'], isArchived: true, content: '', updatedAt: '2026-12-26T14:00:00Z' }
];
const tree = buildNestedTagTree(tagged);
assert.deepEqual(tree, [
  { path: 'estudio', parentPath: null, hasChildren: false, name: 'estudio', depth: 0, count: 1 },
  { path: 'trabajo', parentPath: null, hasChildren: true, name: 'trabajo', depth: 0, count: 1 },
  { path: 'trabajo/api', parentPath: 'trabajo', hasChildren: false, name: 'api', depth: 1, count: 1 },
  { path: 'trabajo/backend', parentPath: 'trabajo', hasChildren: false, name: 'backend', depth: 1, count: 1 }
]);
assert.equal(noteMatchesTag(tagged[0], 'trabajo'), true);
assert.equal(noteMatchesTag(tagged[1], 'trabajo'), false);

const notesWithTasks = [
  { id: 'n1', title: 'Plan', content: 'Intro\n- [ ] Hacer A\n- [x] Hecho B\n- [ ] Hacer C', updatedAt: '2026-12-26T12:00:00Z' },
  { id: 'n2', title: 'Old', isArchived: true, content: '- [ ] Archivada', updatedAt: '2026-12-26T12:00:00Z' }
];
const tasks = extractTasksAcrossNotes(notesWithTasks);
assert.equal(tasks.length, 3);
assert.equal(tasks[0].checked, false);
assert.equal(tasks[1].checked, true);
const toggled = toggleTaskAtIndex(notesWithTasks[0].content, 0);
assert.match(toggled, /- \[x\] Hacer A/);
assert.match(toggled, /- \[ \] Hacer C/);

const linked = [
  { id: 'x', title: 'Arquitectura', tags: ['trabajo'], content: '', updatedAt: '2026-12-26T10:00:00Z' },
  { id: 'y', title: 'Resumen', tags: [], content: 'Ver [[Arquitectura]] hoy', updatedAt: '2026-12-26T12:00:00Z' },
  { id: 'z', title: 'Borrador', tags: ['trabajo'], content: '[[Arquitectura]]', isDeleted: true, updatedAt: '2026-12-26T13:00:00Z' },
  { id: 'w', title: 'Guardada', tags: ['trabajo'], content: '[[Arquitectura]]', isArchived: true, updatedAt: '2026-12-26T14:00:00Z' },
  { id: 'q', title: 'Otra', tags: ['ocio'], content: '', updatedAt: '2026-12-26T09:00:00Z' }
];
const backlinks = findBacklinks(linked[0], linked);
assert.equal(backlinks.length, 1);
assert.equal(backlinks[0].id, 'y');

const subset = getLocalGraphSubset('x', linked);
assert.deepEqual(subset.map(n => n.id).sort(), ['x', 'y']);

assert.equal(sanitizeUrl('https://ejemplo.com/a'), 'https://ejemplo.com/a');
assert.equal(sanitizeUrl('javascript:alert(1)'), '');
assert.equal(sanitizeUrl('data:text/html,<script>alert(1)</script>'), '');
assert.match(sanitizeUrl('data:image/webp;base64,AAAA'), /^data:image\/webp/);
assert.ok(estimateNoteBytes({ id: '1', title: 'A', content: 'Hola mundo' }) > 20);
assert.equal(computeSyncCursor([
  { updatedAt: '2026-12-20T10:00:00.000Z' },
  { updatedAt: '2026-12-26T18:00:00.000Z' }
]), '2026-12-26T18:00:00.000Z');
const h1 = pushHistorySnapshot([], { title: 'V1', content: 'uno' }, 2);
const h2 = pushHistorySnapshot(h1, { title: 'V1', content: 'uno' }, 2);
assert.equal(h2.length, 1);
const h3 = pushHistorySnapshot(h2, { title: 'V2', content: 'dos' }, 2);
const h4 = pushHistorySnapshot(h3, { title: 'V3', content: 'tres' }, 2);
assert.equal(h4.length, 2);
assert.equal(h4[0].title, 'V3');

const undo = new BlockUndoStack(5);
undo.seed('n1', { title: 'A', content: 'uno' });
undo.push('n1', { title: 'A', content: 'dos' });
undo.push('n1', { title: 'A', content: 'dos' });
undo.push('n1', { title: 'A', content: 'tres' });
assert.equal(undo.canUndo('n1'), true);
assert.equal(undo.undo('n1').content, 'dos');
assert.equal(undo.undo('n1').content, 'uno');
assert.equal(undo.canRedo('n1'), true);
assert.equal(undo.redo('n1').content, 'dos');

const unsorted = [
  { id: '1', title: 'Zorro', updatedAt: '2026-12-20T10:00:00Z' },
  { id: '2', title: 'Árbol', updatedAt: '2026-12-26T10:00:00Z' },
  { id: '3', title: 'Barco', updatedAt: '2026-12-22T10:00:00Z' }
];
assert.deepEqual(sortNotes(unsorted, 'title').map(n => n.id), ['2', '3', '1']);
assert.deepEqual(sortNotes(unsorted, 'oldest').map(n => n.id), ['1', '3', '2']);
assert.equal(
  highlightMatchesHtml('<script>Sprint</script> Q1', 'sprint'),
  '&lt;script&gt;<mark class="search-hit">Sprint</mark>&lt;/script&gt; Q1'
);
const bundle = buildMarkdownBundle([{ id: '1', title: 'Nota 1', content: 'Hola', tags: ['a'], updatedAt: '2026-12-26T00:00:00Z' }]);
assert.match(bundle, /title: Nota 1/);
assert.match(bundle, /# Nota 1/);
assert.match(bundle, /status: todo/);

assert.equal(normalizeStatus('En progreso'), 'in_progress');
assert.equal(normalizeStatus('completada'), 'done');
assert.equal(normalizeStatus('otro'), 'todo');
assert.equal(normalizePriority('Alta'), 'high');
assert.equal(normalizePriority('baja'), 'low');
assert.equal(normalizePriority('nada'), 'medium');
assert.equal(normalizeDueDate('2026-12-31'), '2026-12-31');
assert.equal(normalizeDueDate('2026-02-31'), null);
assert.equal(normalizeDueDate('invalido'), null);

const prog = getNoteTaskProgress('- [x] A\n- [ ] B\n- [x] C\n- [ ] D');
assert.deepEqual(prog, { done: 2, total: 4, pct: 50 });

const fNotes = [
  { id: 't1', title: 'Alpha', status: 'in_progress', priority: 'high', dueDate: '2026-12-25', tags: ['trabajo'], content: '- [x] Uno\n- [ ] Dos', updatedAt: '2026-12-26T10:00:00Z' },
  { id: 't2', title: 'Beta', status: 'done', priority: 'low', dueDate: '2026-12-25', tags: ['ocio'], content: '- [x] Todo', updatedAt: '2026-12-26T11:00:00Z' },
  { id: 't3', title: 'Tpl', isTemplate: true, status: 'in_progress', priority: 'high', dueDate: '2026-12-25', tags: ['trabajo'], content: '- [ ] No contar', updatedAt: '2026-12-26T12:00:00Z' }
];
assert.deepEqual(filterTableNotes(fNotes, { status: 'in_progress', todayIso: '2026-12-26' }).map(n => n.id), ['t1']);
assert.deepEqual(filterTableNotes(fNotes, { due: 'overdue', todayIso: '2026-12-26' }).map(n => n.id), ['t1']);
assert.deepEqual(sortTableNotes(fNotes.slice(0, 2), 'progress', 'desc').map(n => n.id), ['t2', 't1']);
assert.equal(buildNestedTagTree(fNotes).some(t => t.path === 'trabajo'), true);
assert.equal(extractTasksAcrossNotes(fNotes).length, 3);

assert.ok(DEFAULT_TEMPLATES.length >= 4);
const renderedTpl = applyTemplateVariables('Hola {{titulo}} el {{fecha}} ({{hora}})', 'Demo', new Date('2026-12-26T15:30:00Z'));
assert.match(renderedTpl, /Hola Demo el 2026-12-26/);

const ics = buildICSExport(fNotes);
assert.match(ics, /BEGIN:VCALENDAR/);
assert.match(ics, /SUMMARY:Alpha/);
assert.doesNotMatch(ics, /SUMMARY:Tpl/);

const metrics = computeProgressMetrics(fNotes, new Date('2026-12-26T15:00:00Z'));
assert.equal(metrics.totalNotes, 2);
assert.equal(metrics.tasksDone, 2);
assert.equal(metrics.tasksTotal, 3);
assert.equal(metrics.overdueCount, 1);
assert.equal(metrics.dailyActivity7.length, 7);
assert.equal(metrics.dailyActivity30.length, 30);

const {
  evaluateFormula,
  executeQuery,
  evaluateAutomations,
  DEFAULT_AUTOMATIONS,
  validateCanvasData,
  applyVoiceCommands,
  buildWeeklySummaryContent
} = await import('../js/fase2_logic.js');

assert.equal(evaluateFormula('SUMA(10, 20, 5)'), 35);
assert.equal(evaluateFormula('PROMEDIO(10, 20, 30)'), 20);
assert.equal(evaluateFormula('PORCENTAJE(3, 6)'), 50);
assert.equal(evaluateFormula('PORCENTAJE(1, 0)'), 0);
assert.equal(evaluateFormula('DIASRESTANTES("2026-12-30")', { todayIso: '2026-12-26' }), 4);
assert.equal(evaluateFormula('SI(5 > 3, "si", "no")'), 'si');

const qRes = executeQuery('MOSTRAR titulo, estado, diasRestantes(fecha) DONDE #trabajo Y estado != "done" ORDENAR fecha ASC', fNotes, '2026-12-26');
assert.equal(qRes.totalMatched, 1);
assert.equal(qRes.rows[0].title, 'Alpha');
assert.equal(qRes.rows[0].values[2], -1);

const autoRes = evaluateAutomations('all_tasks_done', { id: 'a1', title: 'DoneTest', status: 'in_progress', content: '- [x] Listo' }, DEFAULT_AUTOMATIONS);
assert.equal(autoRes.patch.status, 'done');
assert.equal(autoRes.logs.length, 1);

const validCvs = validateCanvasData({
  nodes: [{ id: 'n1', x: 0, y: 0, type: 'text', text: 'A' }, { id: 'bad', x: 'x' }],
  edges: [{ id: 'e1', fromNode: 'n1', toNode: 'n1' }, { id: 'e2', fromNode: 'n1', toNode: 'missing' }]
});
assert.equal(validCvs.nodes.length, 1);
assert.equal(validCvs.edges.length, 1);

assert.match(applyVoiceCommands('revisar informe nueva tarea enviar correo punto'), /- \[ \] enviar correo\./);
assert.match(buildWeeklySummaryContent(fNotes, new Date('2026-12-26T15:00:00Z')), /Completadas: 2 \/ 3/);

const e2ee = await import('../js/e2ee.js');
const { dek, recoveryCode, meta } = await e2ee.createVaultBundle('clave-segura-2026');
const encNote = await e2ee.encryptNoteForStorage({ id: 's1', title: 'Secreto', content: 'Dato privado', tags: ['privado'], status: 'in_progress', priority: 'high' }, dek);
assert.equal(encNote.enc, true);
assert.equal(encNote.title, undefined);
assert.ok(!JSON.stringify(encNote).includes('Dato privado'));
const unlockedPass = await e2ee.unlockVaultWithPassphrase(meta, 'clave-segura-2026');
const dec1 = await e2ee.decryptNoteFromStorage(encNote, unlockedPass);
assert.equal(dec1.title, 'Secreto');
assert.equal(dec1.content, 'Dato privado');
await assert.rejects(() => e2ee.unlockVaultWithPassphrase(meta, 'otra-clave-mala'));
const unlockedRec = await e2ee.unlockVaultWithRecovery(meta, recoveryCode);
const dec2 = await e2ee.decryptNoteFromStorage(encNote, unlockedRec);
assert.equal(dec2.title, 'Secreto');

console.log('verify-sync: OK (all assertions passed)');
