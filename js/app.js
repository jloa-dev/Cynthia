import { NotesGraph } from './graph.js?v=3.7.0';
import { firebaseSync, DEFAULT_WORKSPACE_ID } from './firebase.js?v=3.8.0';
import {
  createVaultBundle,
  unlockVaultWithPassphrase,
  unlockVaultWithRecovery,
  encryptNoteForStorage,
  decryptNoteFromStorage
} from './e2ee.js?v=3.8.0';
import {
  createEncryptedShare,
  listSharesForNote,
  revokeShareById,
  buildShareUrl
} from './collab.js?v=3.8.0';
import {
  renderTableView,
  renderKanbanView,
  renderCalendarView,
  renderProgressView,
  renderTemplatesDialog,
  renderTasksProgressStrip
} from './fase1.js?v=3.7.0';
import {
  DEFAULT_AUTOMATIONS,
  evaluateAutomations,
  buildWeeklySummaryContent
} from './fase2_logic.js?v=3.7.2';
import {
  renderQueriesView,
  renderAutomationsView,
  buildEditorialPrintWindow
} from './fase2_views.js?v=3.7.2';
import { InfiniteCanvasBoard } from './canvas.js?v=3.7.2';
import {
  saveAttachmentRecord,
  listAllAttachments,
  listNoteAttachments,
  deleteAttachmentRecord,
  searchAttachmentsByQuery,
  readFileAsDataURL,
  runOCR,
  uploadToR2IfConfigured,
  VoiceDictator,
  getOcrEndpoint,
  setOcrEndpoint,
  getR2Endpoint,
  setR2Endpoint,
  getSttEngine,
  setSttEngine
} from './attachments.js?v=3.7.2';
import {
  NOTE_COLORS,
  COLOR_LABELS,
  MAX_NOTE_BYTES,
  BlockUndoStack,
  sortNotes,
  highlightMatchesHtml,
  buildMarkdownBundle,
  buildICSExport,
  applyTemplateVariables,
  normalizeStatus,
  normalizePriority,
  normalizeDueDate,
  getLocalDateISO,
  normalizeNoteColor,
  sanitizeUrl,
  estimateNoteBytes,
  getLastSyncKey,
  computeSyncCursor,
  getHistoryStorageKey,
  pushHistorySnapshot,
  SyncGuard,
  buildStorageKey,
  sortNotesByUpdated,
  mergeNotesLWW,
  getTodayNoteMeta,
  normalizeTag,
  buildNestedTagTree,
  noteMatchesTag,
  extractTasksAcrossNotes,
  toggleTaskAtIndex,
  findBacklinks,
  getLocalGraphSubset
} from './core.js?v=3.7.0';

const THEME_KEY = 'memora_theme';
const FONT_KEY = 'memora_font';
const SIZE_KEY = 'memora_font_size';
const SIDEBAR_W_KEY = 'memora_sidebar_width';
const SIDEBAR_COLLAPSED_KEY = 'memora_sidebar_collapsed';
const INSPECTOR_OPEN_KEY = 'memora_inspector_open';
const COLLAPSED_TAGS_KEY = 'memora_collapsed_tags';

const TYPE_LABELS = {
  idea: 'Idea',
  project: 'Proyecto',
  research: 'Doc',
  meeting: 'Reunión',
  journal: 'Diario'
};

const COVERS = [
  'linear-gradient(135deg, #16191e 0%, #373e48 100%)',
  'linear-gradient(135deg, #1f2733 0%, #4d698c 100%)',
  'linear-gradient(135deg, #1c2b24 0%, #466e5c 100%)',
  'linear-gradient(135deg, #2f1e22 0%, #7a4751 100%)',
  'linear-gradient(135deg, #262130 0%, #665880 100%)'
];

export class MemoraApp {
  constructor() {
    this.notes = [];
    this.activeNoteId = null;
    this.currentUser = undefined;
    this.currentView = 'cards';
    this.sidebarScope = 'all';
    this.selectedTag = null;
    this.searchQuery = '';
    this.showCompletedTasks = false;
    this.isZenMode = false;
    this.inspectorOpen = false;
    this.captureColor = 'graphite';
    this.captureMode = 'note';
    this.colorTargetNoteId = null;
    this.activeColorAnchorBtn = null;
    this.contextNoteId = null;
    this.slashOpen = false;
    this.slashIndex = 0;
    this.wikiOpen = false;
    this.wikiIndex = 0;
    this.collapsedTags = new Set();

    this.syncGuard = new SyncGuard();
    this.unsubscribeLive = null;
    this.hasInitialSync = false;
    this.graph = null;
    this.miniGraph = null;
    this.lastStatusText = new Map();
    this.historyTimer = null;
    this.sortMode = 'updated';
    this.graphTagFilter = null;
    this.undoStack = new BlockUndoStack();
    this.undoDebounce = null;
    this.tableState = {
      activeViewId: 'all',
      status: 'all',
      priority: 'all',
      tag: '',
      due: 'all',
      sortCol: 'updatedAt',
      sortDir: 'desc',
      savedViews: this.loadSavedViews()
    };
    this.kanbanState = { priority: 'all', tag: '' };
    this.calendarState = {
      mode: 'month',
      year: new Date().getFullYear(),
      month: new Date().getMonth(),
      timelineStart: getLocalDateISO()
    };
    this.progressState = { range: 7 };
    this.queriesState = { queryText: '', formulaExpr: 'PORCENTAJE(3, 7)' };
    this.canvasBoard = null;
    this.attachmentsCache = [];
    this.ocrMatchMap = new Map();
    this.automations = this.loadAutomations();
    this.automationLogs = this.loadAutomationLogs();
    this.pluginsState = this.loadPluginsState();
    this.voiceDictator = null;
    this.voiceTarget = 'editor';
    this.vaultDek = null;
    this.vaultMeta = null;

    this.init();
  }

  async init() {
    this.bindDOM();
    this.loadCollapsedTags();
    this.setupDialogFallbacks();
    this.renderSwatchGroup(this.dom.captureSwatches, () => this.captureColor, (color) => {
      this.captureColor = color;
      this.dom.captureForm.setAttribute('data-color', color);
      this.syncSwatchGroup(this.dom.captureSwatches, color);
    });
    this.renderSwatchGroup(this.dom.inspectorSwatches, () => this.getActiveColor(), (color) => {
      if (this.activeNoteId) this.setNoteColor(this.activeNoteId, color);
    });
    this.renderSwatchGroup(this.dom.popoverSwatches, () => {
      const n = this.notes.find(x => x.id === this.colorTargetNoteId);
      return normalizeNoteColor(n?.color);
    }, (color) => {
      if (this.colorTargetNoteId) this.setNoteColor(this.colorTargetNoteId, color);
      this.hidePopover(this.dom.colorPopover);
    });

    this.loadPreferences();
    this.restoreSidebar();
    this.restoreInspector();

    this.graph = new NotesGraph(this.dom.graphCanvas, (id) => {
      this.openNoteInEditor(id);
    });
    this.miniGraph = new NotesGraph(this.dom.miniGraphCanvas, (id) => {
      this.openNoteInEditor(id);
    }, { mini: true });

    this.setupSelectionBar();
    this.setupContextMenu();
    this.setupSlashMenu();
    this.setupWikiMenu();
    this.setupMarkdownShortcuts();
    this.syncViewUI();

    this.setAuthLoading(true);
    this.setWorkspaceLoading(true);
    await this.initAuthAndSync();
  }

  loadCollapsedTags() {
    try {
      const raw = JSON.parse(localStorage.getItem(COLLAPSED_TAGS_KEY) || '[]');
      if (Array.isArray(raw)) this.collapsedTags = new Set(raw);
    } catch (e) {}
  }

  saveCollapsedTags() {
    try {
      localStorage.setItem(COLLAPSED_TAGS_KEY, JSON.stringify(Array.from(this.collapsedTags)));
    } catch (e) {}
  }

  getActiveColor() {
    const n = this.notes.find(x => x.id === this.activeNoteId);
    return normalizeNoteColor(n?.color);
  }

  renderSwatchGroup(container, getCurrent, onPick) {
    if (!container) return;
    container.innerHTML = '';
    NOTE_COLORS.forEach(color => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'swatch-dot';
      btn.setAttribute('data-swatch', color);
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-label', COLOR_LABELS[color] || color);
      btn.setAttribute('title', COLOR_LABELS[color] || color);
      btn.setAttribute('aria-checked', String(getCurrent() === color));
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        onPick(color);
      });
      container.appendChild(btn);
    });
  }

  syncSwatchGroup(container, selected) {
    if (!container) return;
    const norm = normalizeNoteColor(selected);
    container.querySelectorAll('.swatch-dot').forEach(btn => {
      btn.setAttribute('aria-checked', String(btn.getAttribute('data-swatch') === norm));
    });
  }

  announce(el, text) {
    if (!el) return;
    setTimeout(() => {
      const prev = this.lastStatusText.get(el) || '';
      const next = text === prev ? `${text}\u00A0` : text;
      this.lastStatusText.set(el, text);
      el.textContent = next;
    }, 80);
  }

  setAuthLoading(loading) {
    const slot = this.dom.authSlot;
    if (!slot) return;
    slot.setAttribute('aria-busy', loading ? 'true' : 'false');
    slot.toggleAttribute('inert', loading);
    slot.setAttribute('aria-hidden', loading ? 'true' : 'false');
    this.dom.authSkeleton.hidden = !loading;
    if (loading) {
      this.dom.btnGoogleSignIn.hidden = true;
      this.dom.authUserRow.hidden = true;
      this.dom.settingsLoggedOut.hidden = true;
      this.dom.settingsLoggedIn.hidden = true;
      this.announce(this.dom.authLoadingStatus, 'Verificando sesión');
    } else {
      this.dom.authLoadingStatus.textContent = '';
    }
  }

  setWorkspaceLoading(loading) {
    if (this.dom.notesList) {
      this.dom.notesList.setAttribute('aria-busy', loading ? 'true' : 'false');
      this.dom.notesList.toggleAttribute('inert', loading);
      this.dom.notesList.setAttribute('aria-hidden', loading ? 'true' : 'false');
      if (loading) {
        this.dom.notesList.innerHTML = '<div class="note-row-skel"></div><div class="note-row-skel"></div><div class="note-row-skel"></div>';
      }
    }
    this.dom.cardsSkeleton.hidden = !loading;
    this.dom.cardsSkeleton.setAttribute('aria-busy', loading ? 'true' : 'false');
    this.dom.editorSkeleton.hidden = !loading;
    this.dom.editorSkeleton.setAttribute('aria-busy', loading ? 'true' : 'false');

    if (loading) {
      this.dom.pinnedGroup.hidden = true;
      this.dom.regularGroup.hidden = true;
      this.dom.cardsEmpty.hidden = true;
      this.dom.docContainer.hidden = true;
      this.dom.emptyStage.hidden = true;
      this.announce(this.dom.notesLoadingStatus, 'Cargando notas');
      this.announce(this.dom.editorLoadingStatus, 'Cargando editor');
    } else {
      this.dom.notesLoadingStatus.textContent = '';
      this.dom.editorLoadingStatus.textContent = '';
    }
  }

  async initAuthAndSync() {
    firebaseSync.onStatusChange((status, text) => {
      this.dom.syncLabel.setAttribute('data-state', status || 'synced');
      this.dom.syncLabel.textContent = text || 'Guardado';
    });

    const user = await firebaseSync.waitForAuthReady();
    await this.handleAuthState(user);

    firebaseSync.onAuthStateChange(async (nextUser) => {
      const curUid = this.currentUser?.uid || null;
      const nextUid = nextUser?.uid || null;
      if (this.hasInitialSync && curUid === nextUid) return;
      await this.handleAuthState(nextUser);
    });
  }

  async handleAuthState(user) {
    this.currentUser = user || null;
    this.notes = [];
    this.activeNoteId = null;
    this.selectedTag = null;

    this.setWorkspaceLoading(true);
    this.updateAuthUI(this.currentUser);
    this.setAuthLoading(false);

    await this.syncWorkspace(this.currentUser);
  }

  updateAuthUI(user) {
    const logged = !!user;
    this.dom.btnGoogleSignIn.hidden = logged;
    this.dom.authUserRow.hidden = !logged;
    this.dom.settingsLoggedOut.hidden = logged;
    this.dom.settingsLoggedIn.hidden = !logged;

    if (!user) return;
    const name = user.displayName || user.email?.split('@')[0] || 'Usuario';
    const email = user.email || '';
    const initial = (name[0] || 'U').toUpperCase();

    this.dom.userDisplayName.textContent = name;
    this.dom.settingsUserName.textContent = name;
    this.dom.settingsUserEmail.textContent = email;

    if (user.photoURL) {
      this.dom.userAvatarImg.src = user.photoURL;
      this.dom.userAvatarImg.hidden = false;
      this.dom.userAvatarFallback.hidden = true;
    } else {
      this.dom.userAvatarImg.hidden = true;
      this.dom.userAvatarFallback.textContent = initial;
      this.dom.userAvatarFallback.hidden = false;
    }
  }

  getWorkspaceId() {
    return this.currentUser?.uid || DEFAULT_WORKSPACE_ID;
  }

  readLocalCache(ws) {
    try {
      const raw = localStorage.getItem(buildStorageKey(ws));
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? sortNotesByUpdated(parsed.map(n => ({ ...n, color: normalizeNoteColor(n.color), isArchived: !!n.isArchived })))
        : [];
    } catch (e) {
      return [];
    }
  }

  saveLocalCache(ws = null) {
    if (this.vaultDek) {
      this.saveLocalCacheEncrypted();
      return;
    }
    try {
      localStorage.setItem(buildStorageKey(ws || this.getWorkspaceId()), JSON.stringify(this.notes));
    } catch (e) {}
  }

  async syncWorkspace(user) {
    const ws = user?.uid || DEFAULT_WORKSPACE_ID;
    const ctx = this.syncGuard.begin(ws);

    if (this.unsubscribeLive) {
      this.unsubscribeLive();
      this.unsubscribeLive = null;
    }

    if (!user) {
      this.notes = this.readLocalCache(DEFAULT_WORKSPACE_ID);
      this.dom.syncLabel.setAttribute('data-state', 'local');
      this.dom.syncLabel.textContent = 'Local';
      this.setWorkspaceLoading(false);
      this.renderAll();
      await this.checkVaultLockState();
      this.hasInitialSync = true;
      return;
    }

    const cached = this.readLocalCache(ws);
    const syncKey = getLastSyncKey(ws);
    const storedCursor = cached.length > 0 ? (localStorage.getItem(syncKey) || '') : '';

    // Delta sync: si ya hay caché local y cursor previo, solo lee cambios posteriores
    const res = await firebaseSync.loadNotes(ws, storedCursor);
    if (!this.syncGuard.isCurrent(ctx)) return;

    if (res && Array.isArray(res.notes)) {
      if (!res.incremental && res.empty && !res.fromCache && cached.length > 0) {
        this.notes = cached;
        await firebaseSync.uploadNotesBatch(this.notes, ws);
      } else {
        this.notes = mergeNotesLWW(cached, res.notes);
      }
      const nextCursor = computeSyncCursor(this.notes) || res.cursor || storedCursor;
      if (nextCursor) {
        try { localStorage.setItem(syncKey, nextCursor); } catch (e) {}
      }
    this.saveLocalCache(ws);
    } else {
      this.notes = cached;
    }
    await this.checkVaultLockState();

    this.setWorkspaceLoading(false);
    this.renderAll();
    this.hasInitialSync = true;

    const liveCursor = computeSyncCursor(this.notes);
    this.unsubscribeLive = firebaseSync.listenLiveUpdates(ws, (changedNotes, metadata, isDelta) => {
      if (!this.syncGuard.isCurrent(ctx)) return;
      if (metadata?.hasPendingWrites) return;
      if (isDelta && (!changedNotes || changedNotes.length === 0)) return;

      const isTyping =
        document.activeElement === this.dom.titleInput ||
        document.activeElement === this.dom.editorBody ||
        this.dom.editorBody.contains(document.activeElement);

      let next = isDelta ? mergeNotesLWW(this.notes, changedNotes) : sortNotesByUpdated(changedNotes);
      if (isTyping && this.activeNoteId) {
        const localCurrent = this.notes.find(n => n.id === this.activeNoteId);
        if (localCurrent) {
          const i = next.findIndex(n => n.id === this.activeNoteId);
          if (i >= 0) next[i] = localCurrent;
          else next.unshift(localCurrent);
        }
      }

      this.notes = next;
      const nextCursor = computeSyncCursor(this.notes);
      if (nextCursor) {
        try { localStorage.setItem(syncKey, nextCursor); } catch (e) {}
      }
      this.saveLocalCache(ws);
      this.renderSidebar();
      if (this.currentView === 'cards') this.renderCards();
      if (this.currentView === 'tasks') this.renderTasksView();
      if (this.currentView === 'graph' && this.graph) this.graph.setData(this.getLiveNotes());
      if (this.currentView === 'editor') {
        this.updateBacklinks();
        this.updateMiniGraph();
      }
    }, liveCursor);
  }

  getLiveNotes() {
    return this.notes.filter(n => !n.isDeleted && !n.isArchived && !n.isTemplate);
  }

  getArchivedNotes() {
    return this.notes.filter(n => !n.isDeleted && !!n.isArchived && !n.isTemplate);
  }

  getCustomTemplates() {
    return sortNotesByUpdated(this.notes.filter(n => !n.isDeleted && !!n.isTemplate));
  }

  loadSavedViews() {
    try {
      const parsed = JSON.parse(localStorage.getItem('memora_saved_views') || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  persistSavedViews() {
    try {
      localStorage.setItem('memora_saved_views', JSON.stringify(this.tableState.savedViews || []));
    } catch (e) {}
  }

  patchNoteMeta(id, patch = {}) {
    const note = this.notes.find(n => n.id === id && !n.isDeleted);
    if (!note) return;
    if ('status' in patch) note.status = normalizeStatus(patch.status);
    if ('priority' in patch) note.priority = normalizePriority(patch.priority);
    if ('dueDate' in patch) note.dueDate = normalizeDueDate(patch.dueDate);
    note.updatedAt = new Date().toISOString();
    this.saveLocalCache();
    firebaseSync.saveNote(note, this.getWorkspaceId());
    if (this.activeNoteId === id) this.syncInspectorState(note);
    this.renderSidebar();
    if (this.currentView === 'table') this.renderTableViewHost();
    else if (this.currentView === 'kanban') this.renderKanbanViewHost();
    else if (this.currentView === 'calendar') this.renderCalendarViewHost();
    else if (this.currentView === 'progress') this.renderProgressViewHost();
    else if (this.currentView === 'cards') this.renderCards();
    else if (this.currentView === 'tasks') this.renderTasksView();
  }

  createNoteWithMeta(meta = {}) {
    const cleanTag = normalizeTag((meta.tags && meta.tags[0]) || this.selectedTag || '');
    const note = {
      id: `note_${Date.now()}`,
      title: (meta.title || 'Sin título').trim() || 'Sin título',
      type: meta.type || 'idea',
      color: normalizeNoteColor(meta.color || 'graphite'),
      cover: null,
      isPinned: false,
      isArchived: false,
      isTemplate: !!meta.isTemplate,
      status: normalizeStatus(meta.status || 'todo'),
      priority: normalizePriority(meta.priority || 'medium'),
      dueDate: normalizeDueDate(meta.dueDate || null),
      tags: Array.isArray(meta.tags) && meta.tags.length ? meta.tags.map(normalizeTag).filter(Boolean) : (cleanTag ? [cleanTag] : []),
      content: meta.content || '',
      updatedAt: new Date().toISOString()
    };
    this.notes.unshift(note);
    this.runRulesForNote('note_created', note);
    this.saveLocalCache();
    firebaseSync.saveNote(note, this.getWorkspaceId());
    this.activeNoteId = note.id;
    this.renderSidebar();
    this.switchView('editor');
    if (note.title === 'Sin título') this.dom.titleInput.focus();
    else this.dom.editorBody.focus();
  }

  openTemplatesDialog() {
    renderTemplatesDialog(this.dom.templatesList, {
      customTemplates: this.getCustomTemplates(),
      onUseTemplate: (tpl) => this.useTemplate(tpl),
      onEditTemplate: (id) => {
        this.dom.templatesDialog.close();
        this.openNoteInEditor(id);
      },
      onDeleteTemplate: async (id) => {
        const ok = await this.showConfirm('Eliminar plantilla', '¿Eliminar esta plantilla guardada?', 'Eliminar');
        if (!ok) return;
        this.notes = this.notes.filter(n => n.id !== id);
        this.saveLocalCache();
        firebaseSync.deleteNote(id, this.getWorkspaceId());
        this.openTemplatesDialog();
        this.showToast('Plantilla eliminada');
      }
    });
    if (!this.dom.templatesDialog.open) this.dom.templatesDialog.showModal();
  }

  async useTemplate(tpl) {
    this.dom.templatesDialog.close();
    const rawTitle = await this.showInputDialog('Nueva nota desde plantilla', tpl.title || 'Título', tpl.title || '', 'Crear');
    if (rawTitle === null) return;
    const finalTitle = rawTitle.trim() || tpl.title || 'Sin título';
    const content = applyTemplateVariables(tpl.content || '', finalTitle, new Date());
    this.createNoteWithMeta({
      title: finalTitle,
      type: tpl.type || 'idea',
      color: tpl.color || 'graphite',
      tags: Array.isArray(tpl.tags) ? tpl.tags : [],
      status: tpl.status || 'todo',
      priority: tpl.priority || 'medium',
      content
    });
    this.showToast('Nota creada desde plantilla');
  }

  async saveNoteAsTemplate(noteId) {
    const src = this.notes.find(n => n.id === noteId && !n.isDeleted);
    if (!src) return;
    const name = await this.showInputDialog('Guardar como plantilla', 'Nombre de la plantilla', src.title || 'Mi plantilla', 'Guardar');
    if (!name || !name.trim()) return;
    const tpl = {
      id: `tpl_${Date.now()}`,
      title: name.trim().slice(0, 120),
      type: src.type || 'idea',
      color: normalizeNoteColor(src.color),
      cover: null,
      isPinned: false,
      isArchived: false,
      isDeleted: false,
      isTemplate: true,
      status: normalizeStatus(src.status),
      priority: normalizePriority(src.priority),
      dueDate: null,
      tags: Array.isArray(src.tags) ? [...src.tags] : [],
      content: String(src.content || ''),
      updatedAt: new Date().toISOString()
    };
    this.notes.unshift(tpl);
    this.saveLocalCache();
    firebaseSync.saveNote(tpl, this.getWorkspaceId());
    this.showToast('Plantilla guardada');
  }

  renderTableViewHost() {
    renderTableView(this.dom.tableView, {
      notes: this.notes,
      tags: buildNestedTagTree(this.getLiveNotes()),
      state: { ...this.tableState, query: this.searchQuery },
      onOpenNote: (id) => this.openNoteInEditor(id),
      onPatchNote: (id, patch) => this.patchNoteMeta(id, patch),
      onCreateNote: (meta) => this.createNoteWithMeta(meta),
      onStateChange: (next) => {
        Object.assign(this.tableState, next);
        this.renderTableViewHost();
      },
      onSaveView: async () => {
        const name = await this.showInputDialog('Guardar vista de tabla', 'Ej: Urgentes', '', 'Guardar');
        if (!name || !name.trim()) return;
        const id = `view_${Date.now()}`;
        this.tableState.savedViews.push({
          id,
          name: name.trim().slice(0, 32),
          custom: true,
          filters: {
            status: this.tableState.status,
            priority: this.tableState.priority,
            tag: this.tableState.tag,
            due: this.tableState.due
          }
        });
        this.tableState.activeViewId = id;
        this.persistSavedViews();
        this.renderTableViewHost();
        this.showToast('Vista guardada');
      },
      onDeleteView: (id) => {
        this.tableState.savedViews = this.tableState.savedViews.filter(v => v.id !== id);
        if (this.tableState.activeViewId === id) this.tableState.activeViewId = 'all';
        this.persistSavedViews();
        this.renderTableViewHost();
      }
    });
  }

  renderKanbanViewHost() {
    renderKanbanView(this.dom.kanbanView, {
      notes: this.notes,
      tags: buildNestedTagTree(this.getLiveNotes()),
      state: { ...this.kanbanState, query: this.searchQuery },
      onOpenNote: (id) => this.openNoteInEditor(id),
      onPatchNote: (id, patch) => this.patchNoteMeta(id, patch),
      onCreateNote: (meta) => this.createNoteWithMeta(meta),
      onStateChange: (next) => {
        Object.assign(this.kanbanState, next);
        this.renderKanbanViewHost();
      }
    });
  }

  renderCalendarViewHost() {
    renderCalendarView(this.dom.calendarView, {
      notes: this.notes,
      state: this.calendarState,
      onOpenNote: (id) => this.openNoteInEditor(id),
      onPatchNote: (id, patch) => this.patchNoteMeta(id, patch),
      onStateChange: (next) => {
        Object.assign(this.calendarState, next);
        this.renderCalendarViewHost();
      },
      onCreateNoteForDate: (iso) => this.createNoteWithMeta({
        title: `Nota ${iso}`,
        dueDate: iso,
        status: 'todo'
      }),
      onExportICS: () => {
        const ics = buildICSExport(this.notes);
        this.downloadBlob(ics, 'text/calendar;charset=utf-8', 'cynthia-calendario.ics');
        this.showToast('Calendario .ics exportado');
      }
    });
  }

  loadAutomations() {
    try {
      const saved = JSON.parse(localStorage.getItem('cynthia_automations') || 'null');
      return Array.isArray(saved) ? saved : DEFAULT_AUTOMATIONS.map(r => ({ ...r }));
    } catch {
      return DEFAULT_AUTOMATIONS.map(r => ({ ...r }));
    }
  }

  saveAutomations() {
    try { localStorage.setItem('cynthia_automations', JSON.stringify(this.automations)); } catch {}
  }

  loadAutomationLogs() {
    try {
      const saved = JSON.parse(localStorage.getItem('cynthia_automation_logs') || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  }

  loadPluginsState() {
    try {
      const saved = JSON.parse(localStorage.getItem('cynthia_plugins') || 'null');
      return saved && typeof saved === 'object' ? saved : { pdf: true, ics: true, weekly: true };
    } catch {
      return { pdf: true, ics: true, weekly: true };
    }
  }

  runRulesForNote(eventType, note, payload = {}) {
    if (!note || note.isTemplate || note.isDeleted) return false;
    const { patch, logs } = evaluateAutomations(eventType, note, this.automations, payload);
    let changed = false;
    if (patch.status && note.status !== patch.status) { note.status = patch.status; changed = true; }
    if (patch.priority && note.priority !== patch.priority) { note.priority = patch.priority; changed = true; }
    if (patch.color && note.color !== patch.color) { note.color = patch.color; changed = true; }
    if (patch.addTag) {
      note.tags = Array.isArray(note.tags) ? note.tags : [];
      if (!note.tags.includes(patch.addTag)) { note.tags.push(patch.addTag); changed = true; }
    }
    if (logs.length > 0) {
      this.automationLogs = [...logs, ...this.automationLogs].slice(0, 30);
      try { localStorage.setItem('cynthia_automation_logs', JSON.stringify(this.automationLogs)); } catch {}
    }
    return changed;
  }

  async refreshAttachmentsIndex() {
    this.attachmentsCache = await listAllAttachments();
    this.rebuildOcrMatchMap();
  }

  rebuildOcrMatchMap() {
    this.ocrMatchMap.clear();
    if (!this.searchQuery) return;
    const hits = searchAttachmentsByQuery(this.attachmentsCache, this.searchQuery);
    hits.forEach(h => {
      if (!this.ocrMatchMap.has(h.noteId)) this.ocrMatchMap.set(h.noteId, h);
    });
  }

  async renderNoteAttachments(noteId) {
    if (!this.dom.attachmentsSection || !this.dom.attachmentsList) return;
    const items = await listNoteAttachments(noteId);
    this.dom.attachmentsList.innerHTML = '';
    if (!items.length) {
      this.dom.attachmentsSection.hidden = true;
      return;
    }
    this.dom.attachmentsSection.hidden = false;
    items.forEach(rec => {
      const card = document.createElement('div');
      card.className = 'attach-card';

      const head = document.createElement('div');
      head.className = 'attach-head';
      const title = document.createElement('span');
      title.className = 'attach-name';
      title.textContent = rec.filename || 'Adjunto';
      const engine = document.createElement('span');
      engine.className = 'attach-engine';
      engine.textContent = `${rec.engine || 'Local'}${rec.storage === 'r2' ? ' · R2' : ''}`;
      head.append(title, engine);

      if (rec.mime?.startsWith('image/') && rec.dataUrl) {
        const img = document.createElement('img');
        img.src = rec.dataUrl;
        img.alt = rec.filename || 'Imagen adjunta';
        img.className = 'attach-thumb';
        card.appendChild(img);
      }

      const ta = document.createElement('textarea');
      ta.className = 'attach-ocr-text';
      ta.rows = 3;
      ta.value = rec.ocrText || '';
      ta.placeholder = 'Texto extraído por OCR (editable)…';
      ta.addEventListener('change', async () => {
        rec.ocrText = ta.value;
        await saveAttachmentRecord(rec);
        await this.refreshAttachmentsIndex();
        this.showToast('Texto OCR guardado');
      });

      const actions = document.createElement('div');
      actions.className = 'tpl-actions';
      const rerun = document.createElement('button');
      rerun.type = 'button';
      rerun.className = 'btn-outline btn-sm';
      rerun.textContent = 'Ejecutar OCR';
      rerun.addEventListener('click', async () => {
        rerun.disabled = true;
        rerun.textContent = 'Leyendo…';
        const out = await runOCR(rec.dataUrl, rec.mime || '');
        rec.ocrText = out.text || rec.ocrText;
        rec.engine = out.engine;
        rec.confidence = out.confidence;
        await saveAttachmentRecord(rec);
        await this.refreshAttachmentsIndex();
        this.renderNoteAttachments(noteId);
        this.showToast(out.offline ? 'Servidor OCR local apagado' : `OCR listo (${Math.round((out.confidence || 0) * 100)}%)`);
      });
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn-outline btn-danger-text btn-sm';
      del.textContent = 'Eliminar';
      del.addEventListener('click', async () => {
        await deleteAttachmentRecord(rec.id);
        await this.refreshAttachmentsIndex();
        this.renderNoteAttachments(noteId);
      });
      actions.append(rerun, del);

      card.append(head, ta, actions);
      this.dom.attachmentsList.appendChild(card);
    });
  }

  async handleAttachOcrFile(file) {
    if (!file || !this.activeNoteId) return;
    const noteId = this.activeNoteId;
    const attId = `att_${Date.now()}`;
    const dataUrl = await readFileAsDataURL(file);
    let storage = 'indexeddb';
    try {
      const r2 = await uploadToR2IfConfigured(attId, file, () => firebaseSync.auth?.currentUser?.getIdToken());
      if (r2.uploaded) storage = 'r2';
    } catch {
      this.showToast('R2 no disponible; guardado en caché local');
    }

    const rec = {
      id: attId,
      noteId,
      filename: file.name || 'archivo',
      mime: file.type || 'application/octet-stream',
      size: file.size || 0,
      storage,
      dataUrl: file.size <= 3 * 1024 * 1024 ? dataUrl : '',
      ocrText: '',
      engine: 'Analizando…',
      confidence: 0,
      createdAt: new Date().toISOString()
    };
    await saveAttachmentRecord(rec);
    await this.renderNoteAttachments(noteId);

    const out = await runOCR(dataUrl, rec.mime);
    rec.ocrText = out.text || '';
    rec.engine = out.engine;
    rec.confidence = out.confidence || 0;
    await saveAttachmentRecord(rec);
    await this.refreshAttachmentsIndex();
    await this.renderNoteAttachments(noteId);
    this.showToast(out.offline ? 'Adjunto guardado (inicia ocr-server para OCR avanzado)' : `OCR completado: ${rec.engine}`);
  }

  toggleVoiceDictation(target = 'editor') {
    if (!this.voiceDictator) {
      this.voiceDictator = new VoiceDictator({
        onPartial: (txt) => {
          if (this.voiceTarget === 'editor' && this.dom.voiceLiveStatus) {
            this.dom.voiceLiveStatus.hidden = !txt;
            this.dom.voiceLiveStatus.textContent = txt ? `Escuchando: ${txt}` : '';
          }
        },
        onFinal: (txt) => {
          if (!txt) return;
          if (this.voiceTarget === 'capture') {
            this.openCapture(this.captureMode);
            const cur = this.dom.captureBody.value;
            this.dom.captureBody.value = cur ? `${cur} ${txt}` : txt;
          } else if (this.activeNoteId) {
            const p = document.createElement('p');
            p.textContent = txt;
            this.dom.editorBody.appendChild(p);
            this.onNoteChanged();
          }
        },
        onStatus: (msg) => {
          if (msg) this.showToast(msg);
          const isAct = !!this.voiceDictator?.active;
          this.dom.btnVoiceDictate?.setAttribute('aria-pressed', String(isAct));
          if (this.dom.btnVoiceDictate) this.dom.btnVoiceDictate.textContent = isAct ? 'Detener' : 'Dictar';
        }
      });
    }

    if (this.voiceDictator.active) {
      this.voiceDictator.stop();
      this.dom.voiceLiveStatus.hidden = true;
      this.dom.btnVoiceDictate.setAttribute('aria-pressed', 'false');
      this.dom.btnVoiceDictate.textContent = 'Dictar';
      return;
    }
    this.voiceTarget = target;
    const ok = this.voiceDictator.start();
    if (ok && target === 'editor') {
      this.dom.btnVoiceDictate.setAttribute('aria-pressed', 'true');
      this.dom.btnVoiceDictate.textContent = 'Detener';
    }
  }

  getVaultMetaKey(ws = null) {
    const id = ws || this.getWorkspaceId();
    return `cynthia_e2ee_meta_${id}`;
  }

  loadVaultMetaLocal(ws = null) {
    try {
      return JSON.parse(localStorage.getItem(this.getVaultMetaKey(ws)) || 'null');
    } catch {
      return null;
    }
  }

  syncE2EEUI() {
    if (!this.dom.e2eeStatusText) return;
    const meta = this.vaultMeta || this.loadVaultMetaLocal();
    if (meta && this.vaultDek) {
      this.dom.e2eeStatusText.textContent = 'Activo y desbloqueado (AES-256-GCM en memoria).';
      this.dom.btnEnableE2EE.hidden = true;
      this.dom.btnLockVault.hidden = false;
      this.dom.btnDisableE2EE.hidden = false;
    } else if (meta && !this.vaultDek) {
      this.dom.e2eeStatusText.textContent = 'Activo y bloqueado.';
      this.dom.btnEnableE2EE.hidden = true;
      this.dom.btnLockVault.hidden = true;
      this.dom.btnDisableE2EE.hidden = false;
    } else {
      this.dom.e2eeStatusText.textContent = 'Desactivado. Actívalo para que nadie en el servidor pueda leer tus notas.';
      this.dom.btnEnableE2EE.hidden = false;
      this.dom.btnLockVault.hidden = true;
      this.dom.btnDisableE2EE.hidden = true;
    }
  }

  async persistEncryptedNoteIfNeeded(note) {
    if (!this.vaultDek || !note) return note;
    return encryptNoteForStorage(note, this.vaultDek);
  }

  async saveLocalCacheEncrypted() {
    const ws = this.getWorkspaceId();
    if (this.vaultDek) {
      const encList = await Promise.all(this.notes.map(n => encryptNoteForStorage(n, this.vaultDek)));
      try { localStorage.setItem(buildStorageKey(ws), JSON.stringify(encList)); } catch {}
    } else {
      this.saveLocalCache(ws);
    }
  }

  async openShareDialog(noteId = this.activeNoteId) {
    const note = this.notes.find(n => n.id === noteId && !n.isDeleted);
    if (!note) {
      this.showToast('Abre una nota para compartir');
      return;
    }
    this.shareTargetNoteId = note.id;
    this.dom.shareCreatedBox.hidden = true;
    this.renderActiveSharesList(note.id);
    this.syncE2EEUI();
    if (!this.dom.shareDialog.open) this.dom.shareDialog.showModal();
  }

  renderActiveSharesList(noteId) {
    const host = this.dom.activeSharesList;
    host.innerHTML = '';
    const items = listSharesForNote(noteId).filter(s => !s.revoked);
    if (!items.length) {
      const p = document.createElement('p');
      p.className = 'account-note';
      p.textContent = 'Sin enlaces activos para esta nota.';
      host.appendChild(p);
      return;
    }
    items.forEach(s => {
      const row = document.createElement('div');
      row.className = 'trash-row';
      const info = document.createElement('div');
      info.className = 'share-row-info';
      const t = document.createElement('span');
      t.className = 'trash-row-title';
      t.textContent = s.role === 'editor' ? 'Editor en vivo' : 'Solo lectura';
      const sub = document.createElement('span');
      sub.className = 'trash-row-date';
      sub.textContent = s.expiresAt ? `Caduca ${new Date(s.expiresAt).toLocaleDateString('es-ES')}` : 'Sin caducidad';
      info.append(t, sub);

      const acts = document.createElement('div');
      acts.className = 'trash-row-actions';
      if (s.localKeyHint) {
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'btn-outline btn-sm';
        copyBtn.textContent = 'Copiar';
        copyBtn.addEventListener('click', () => {
          const url = buildShareUrl(s.id, s.localKeyHint);
          navigator.clipboard?.writeText(url).catch(() => {});
          this.showToast('Enlace copiado');
        });
        acts.appendChild(copyBtn);
      }
      const revBtn = document.createElement('button');
      revBtn.type = 'button';
      revBtn.className = 'btn-outline btn-danger-text btn-sm';
      revBtn.textContent = 'Revocar';
      revBtn.addEventListener('click', async () => {
        await revokeShareById(s.id, (id) => firebaseSync.revokeShareDoc(id));
        this.renderActiveSharesList(noteId);
        this.showToast('Enlace revocado');
      });
      acts.appendChild(revBtn);

      row.append(info, acts);
      host.appendChild(row);
    });
  }

  async checkVaultLockState() {
    let meta = this.loadVaultMetaLocal();
    if (!meta && this.currentUser) {
      try { meta = await firebaseSync.getVaultMeta(this.getWorkspaceId()); } catch {}
      if (meta) localStorage.setItem(this.getVaultMetaKey(), JSON.stringify(meta));
    }
    this.vaultMeta = meta || null;
    this.syncE2EEUI();
    const hasEnc = this.notes.some(n => n && n.enc && n.ciphertext);
    if (this.vaultMeta && hasEnc && !this.vaultDek && !this.dom.vaultUnlockDialog.open) {
      this.dom.unlockErrorMsg.hidden = true;
      this.dom.unlockSecretInput.value = '';
      this.dom.vaultUnlockDialog.showModal();
    }
  }

  renderQueriesViewHost() {
    renderQueriesView(this.dom.queriesView, {
      notes: this.notes,
      state: this.queriesState,
      onOpenNote: (id) => this.openNoteInEditor(id),
      onStateChange: (next) => {
        Object.assign(this.queriesState, next);
        this.renderQueriesViewHost();
      }
    });
  }

  renderCanvasViewHost() {
    if (!this.canvasBoard) {
      this.canvasBoard = new InfiniteCanvasBoard(this.dom.canvasView, {
        getNotes: () => this.getLiveNotes(),
        onOpenNote: (id) => this.openNoteInEditor(id),
        onToast: (m) => this.showToast(m)
      });
    }
    this.canvasBoard.mount();
  }

  renderAutomationsViewHost() {
    renderAutomationsView(this.dom.automationsView, {
      rules: this.automations,
      logs: this.automationLogs,
      notes: this.notes,
      plugins: this.pluginsState,
      onToggleRule: (id, enabled) => {
        const r = this.automations.find(x => x.id === id);
        if (r) r.enabled = enabled;
        this.saveAutomations();
        this.renderAutomationsViewHost();
      },
      onDeleteRule: (id) => {
        this.automations = this.automations.filter(x => x.id !== id);
        this.saveAutomations();
        this.renderAutomationsViewHost();
      },
      onAddRule: (rule) => {
        this.automations.unshift(rule);
        this.saveAutomations();
        this.renderAutomationsViewHost();
        this.showToast('Regla añadida');
      },
      onTogglePlugin: (key, enabled) => {
        this.pluginsState[key] = enabled;
        try { localStorage.setItem('cynthia_plugins', JSON.stringify(this.pluginsState)); } catch {}
        this.renderAutomationsViewHost();
      },
      onRunWeeklySummary: () => {
        const content = buildWeeklySummaryContent(this.notes, new Date());
        this.createNoteWithMeta({
          title: `Resumen semanal ${getLocalDateISO()}`,
          type: 'journal',
          tags: ['diario'],
          color: 'slate',
          content
        });
        this.showToast('Resumen semanal creado');
      },
      onExportICS: () => {
        const ics = buildICSExport(this.notes);
        this.downloadBlob(ics, 'text/calendar;charset=utf-8', 'cynthia-calendario.ics');
        this.showToast('Calendario .ics exportado');
      },
      onExportEditorialPDF: () => {
        const ok = buildEditorialPrintWindow(this.notes);
        if (!ok) this.showToast('Permite ventanas emergentes para generar el PDF');
      }
    });
  }

  renderProgressViewHost() {
    renderProgressView(this.dom.progressView, {
      notes: this.notes,
      state: this.progressState,
      onStateChange: (next) => {
        Object.assign(this.progressState, next);
        this.renderProgressViewHost();
      }
    });
  }

  getDeletedNotes() {
    return this.notes.filter(n => !!n.isDeleted);
  }

  renderAll() {
    this.renderSidebar();
    const live = this.getLiveNotes();
    if (this.activeNoteId && !this.notes.some(n => n.id === this.activeNoteId && !n.isDeleted)) {
      this.activeNoteId = null;
    }
    if (!this.activeNoteId && live.length > 0) {
      this.activeNoteId = live[0].id;
    }
    if (this.currentView === 'cards') {
      this.renderCards();
    } else if (this.currentView === 'tasks') {
      this.renderTasksView();
    } else if (this.currentView === 'table') {
      this.renderTableViewHost();
    } else if (this.currentView === 'kanban') {
      this.renderKanbanViewHost();
    } else if (this.currentView === 'calendar') {
      this.renderCalendarViewHost();
    } else if (this.currentView === 'progress') {
      this.renderProgressViewHost();
    } else if (this.currentView === 'queries') {
      this.renderQueriesViewHost();
    } else if (this.currentView === 'canvas') {
      this.renderCanvasViewHost();
    } else if (this.currentView === 'automations') {
      this.renderAutomationsViewHost();
    } else if (this.currentView === 'graph') {
      this.graph?.setData(live);
    } else {
      if (this.activeNoteId) this.selectNote(this.activeNoteId);
      else this.showEmptyEditor();
    }
  }

  showEmptyEditor() {
    this.activeNoteId = null;
    this.dom.docContainer.hidden = true;
    this.dom.emptyStage.hidden = false;
    this.dom.breadcrumbActive.textContent = '';
    this.updateMiniGraph();
  }

  renderSidebar() {
    const live = this.getLiveNotes();
    const archived = this.getArchivedNotes();
    this.dom.countAll.textContent = live.length ? String(live.length) : '';
    const openTasks = extractTasksAcrossNotes(live).filter(t => !t.checked).length;
    this.dom.countTasks.textContent = openTasks ? String(openTasks) : '';
    this.dom.countArchive.textContent = archived.length ? String(archived.length) : '';
    this.updateTrashBadge();
    this.renderTagTree(live);
    this.renderNotesList(live);
  }

  renderTagTree(liveNotes) {
    const tree = buildNestedTagTree(liveNotes);
    this.dom.tagTree.innerHTML = '';

    if (tree.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'insp-empty';
      empty.style.padding = '2px 10px';
      empty.textContent = 'Sin etiquetas';
      this.dom.tagTree.appendChild(empty);
      return;
    }

    tree.forEach(item => {
      if (item.parentPath) {
        const parts = item.path.split('/');
        let ancestor = '';
        for (let i = 0; i < parts.length - 1; i++) {
          ancestor = ancestor ? `${ancestor}/${parts[i]}` : parts[i];
          if (this.collapsedTags.has(ancestor)) return;
        }
      }

      const wrap = document.createElement('div');
      wrap.className = 'tag-tree-row';
      wrap.style.paddingLeft = `${item.depth * 14}px`;

      if (item.hasChildren) {
        const caret = document.createElement('button');
        caret.type = 'button';
        caret.className = 'tag-caret';
        const isClosed = this.collapsedTags.has(item.path);
        caret.setAttribute('aria-label', isClosed ? `Expandir ${item.name}` : `Contraer ${item.name}`);
        caret.textContent = isClosed ? '▸' : '▾';
        caret.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.collapsedTags.has(item.path)) this.collapsedTags.delete(item.path);
          else this.collapsedTags.add(item.path);
          this.saveCollapsedTags();
          this.renderTagTree(this.getLiveNotes());
        });
        wrap.appendChild(caret);
      } else {
        const sp = document.createElement('span');
        sp.className = 'tag-caret-spacer';
        wrap.appendChild(sp);
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `tag-row ${this.selectedTag === item.path ? 'active' : ''}`;
      btn.innerHTML = `<span class="tag-row-name">#${this.escapeHtml(item.name)}</span><span class="tag-row-count">${item.count}</span>`;
      btn.addEventListener('click', () => {
        this.selectedTag = this.selectedTag === item.path ? null : item.path;
        this.sidebarScope = 'all';
        this.updateNavActive();
        this.renderSidebar();
        if (this.currentView === 'tasks' || this.currentView === 'graph') this.switchView('cards');
        else if (this.currentView === 'cards') this.renderCards();
      });

      wrap.appendChild(btn);
      this.dom.tagTree.appendChild(wrap);
    });
  }

  filterNotes(baseList) {
    let list = baseList;
    if (this.selectedTag && this.sidebarScope !== 'archive') {
      list = list.filter(n => noteMatchesTag(n, this.selectedTag));
    }
    if (this.searchQuery) {
      this.rebuildOcrMatchMap();
      const q = this.searchQuery.toLowerCase();
      list = list.filter(n => {
        const t = (n.title || '').toLowerCase().includes(q);
        const c = (n.content || '').toLowerCase().includes(q);
        const g = (n.tags || []).some(tag => tag.toLowerCase().includes(q));
        const ocr = this.ocrMatchMap.has(n.id);
        return t || c || g || ocr;
      });
    } else {
      this.ocrMatchMap.clear();
    }
    return sortNotes(list, this.sortMode);
  }

  renderNotesList(liveNotes) {
    const list = this.filterNotes(liveNotes);
    this.dom.notesSectionLabel.textContent = this.selectedTag ? `#${this.selectedTag}` : 'Recientes';
    this.dom.notesList.innerHTML = '';

    if (list.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'insp-empty';
      empty.style.padding = '8px 10px';
      empty.textContent = this.searchQuery ? 'Sin resultados.' : 'Sin notas.';
      this.dom.notesList.appendChild(empty);
      return;
    }

    list.forEach(note => {
      const row = document.createElement('div');
      row.className = `note-row ${note.id === this.activeNoteId ? 'selected' : ''}`;
      row.setAttribute('data-id', note.id);
      row.setAttribute('data-color', normalizeNoteColor(note.color));
      row.setAttribute('role', 'listitem');
      row.innerHTML = `
        <span class="note-dot" aria-hidden="true"></span>
        <div class="note-row-body">
          <div class="note-row-title">${this.escapeHtml(note.title || 'Sin título')}</div>
        </div>
      `;
      row.addEventListener('click', () => {
        this.openNoteInEditor(note.id);
        if (window.innerWidth <= 860) this.closeMobileSidebar();
      });
      row.addEventListener('contextmenu', (e) => this.openContextMenu(e, note.id));
      this.dom.notesList.appendChild(row);
    });
  }

  updateNavActive() {
    const v = this.currentView;
    this.dom.navAll.classList.toggle('active', this.sidebarScope === 'all' && !this.selectedTag && v === 'cards');
    this.dom.navToday.classList.toggle('active', this.sidebarScope === 'today' && v === 'editor');
    this.dom.navTasks.classList.toggle('active', v === 'tasks');
    this.dom.navArchive.classList.toggle('active', this.sidebarScope === 'archive' && v === 'cards');
    this.dom.navTable.classList.toggle('active', v === 'table');
    this.dom.navKanban.classList.toggle('active', v === 'kanban');
    this.dom.navCalendar.classList.toggle('active', v === 'calendar');
    this.dom.navProgress.classList.toggle('active', v === 'progress');
    this.dom.navQueries.classList.toggle('active', v === 'queries');
    this.dom.navCanvas.classList.toggle('active', v === 'canvas');
    this.dom.navAutomations.classList.toggle('active', v === 'automations');
  }

  syncViewUI() {
    const view = this.currentView;
    this.dom.appShell.setAttribute('data-view', view);
    this.dom.cardsView.hidden = view !== 'cards';
    this.dom.writeView.hidden = view !== 'editor';
    this.dom.tasksView.hidden = view !== 'tasks';
    this.dom.tableView.hidden = view !== 'table';
    this.dom.kanbanView.hidden = view !== 'kanban';
    this.dom.calendarView.hidden = view !== 'calendar';
    this.dom.progressView.hidden = view !== 'progress';
    this.dom.queriesView.hidden = view !== 'queries';
    this.dom.canvasView.hidden = view !== 'canvas';
    this.dom.automationsView.hidden = view !== 'automations';
    this.dom.graphView.hidden = view !== 'graph';

    this.dom.tabCards.setAttribute('aria-selected', String(view === 'cards'));
    this.dom.tabEditor.setAttribute('aria-selected', String(view === 'editor'));
    this.dom.btnOpenGraph.setAttribute('aria-pressed', String(view === 'graph'));

    const isEditor = view === 'editor';
    this.dom.topbarSearchWrap.hidden = isEditor;
    this.dom.breadcrumbWrap.hidden = !isEditor;
    this.dom.btnToggleInspector.hidden = !isEditor;
    this.dom.btnTopNewNote.hidden = !isEditor;
    this.dom.btnOpenShare.hidden = !isEditor;

    this.dom.captureShell.hidden = this.sidebarScope === 'archive';
    this.updateInspectorVisibility();
  }

  switchView(view) {
    this.currentView = view;
    this.syncViewUI();
    this.updateNavActive();

    if (view === 'cards') {
      this.graph?.stop();
      this.renderCards();
    } else if (view === 'editor') {
      this.graph?.stop();
      const target = this.notes.find(n => n.id === this.activeNoteId && !n.isDeleted) || this.getLiveNotes()[0];
      if (target) this.selectNote(target.id);
      else this.showEmptyEditor();
    } else if (view === 'tasks') {
      this.graph?.stop();
      this.renderTasksView();
    } else if (view === 'table') {
      this.graph?.stop();
      this.renderTableViewHost();
    } else if (view === 'kanban') {
      this.graph?.stop();
      this.renderKanbanViewHost();
    } else if (view === 'calendar') {
      this.graph?.stop();
      this.renderCalendarViewHost();
    } else if (view === 'progress') {
      this.graph?.stop();
      this.renderProgressViewHost();
    } else if (view === 'queries') {
      this.graph?.stop();
      this.renderQueriesViewHost();
    } else if (view === 'canvas') {
      this.graph?.stop();
      this.renderCanvasViewHost();
    } else if (view === 'automations') {
      this.graph?.stop();
      this.renderAutomationsViewHost();
    } else if (view === 'graph') {
      this.renderGraphFilters();
      this.applyGraphFilter();
      this.graph?.start();
    }
  }

  openNoteInEditor(id) {
    const note = this.notes.find(n => n.id === id && !n.isDeleted);
    if (!note) return;
    this.activeNoteId = id;
    if (note.isArchived) this.sidebarScope = 'archive';
    this.switchView('editor');
    this.selectNote(id);
  }

  /* Vista Tarjetas (Imagen 1) */
  openCapture(mode = 'note') {
    this.captureMode = mode;
    this.dom.captureCollapsed.hidden = true;
    this.dom.captureForm.hidden = false;
    this.dom.captureForm.setAttribute('data-color', this.captureColor);
    this.syncSwatchGroup(this.dom.captureSwatches, this.captureColor);
    this.dom.captureBody.placeholder = mode === 'checklist'
      ? 'Una tarea por línea...'
      : 'Escribe una nota...';
    if (this.selectedTag && !this.dom.captureTag.value) {
      this.dom.captureTag.value = `#${this.selectedTag}`;
    }
    this.dom.captureTitle.focus();
  }

  closeCapture() {
    this.dom.captureForm.hidden = true;
    this.dom.captureCollapsed.hidden = false;
    this.dom.captureTitle.value = '';
    this.dom.captureBody.value = '';
    this.dom.captureTag.value = '';
    this.captureColor = 'graphite';
    this.captureMode = 'note';
    this.dom.captureForm.setAttribute('data-color', 'graphite');
  }

  submitCapture() {
    const rawTitle = this.dom.captureTitle.value.trim();
    const rawBody = this.dom.captureBody.value.trim();
    if (!rawTitle && !rawBody) {
      this.closeCapture();
      return;
    }

    let content = rawBody;
    if (this.captureMode === 'checklist' && rawBody) {
      content = rawBody
        .split('\n')
        .map(l => l.trim())
        .filter(Boolean)
        .map(l => (l.startsWith('- [') ? l : `- [ ] ${l}`))
        .join('\n');
    }

    const tagVal = normalizeTag(this.dom.captureTag.value || this.selectedTag || '');
    const note = {
      id: `note_${Date.now()}`,
      title: rawTitle || content.split('\n')[0].replace(/^[#*>\-\[\]x\s]+/, '').slice(0, 60) || 'Sin título',
      type: this.captureMode === 'checklist' ? 'project' : 'idea',
      color: this.captureColor,
      cover: null,
      isPinned: false,
      isArchived: false,
      tags: tagVal ? [tagVal] : [],
      content,
      updatedAt: new Date().toISOString()
    };

    this.notes.unshift(note);
    this.activeNoteId = note.id;
    this.saveLocalCache();
    firebaseSync.saveNote(note, this.getWorkspaceId());
    this.closeCapture();
    this.sidebarScope = 'all';
    this.renderSidebar();
    this.renderCards();
    this.showToast('Nota creada');
  }

  renderCards() {
    const isArchive = this.sidebarScope === 'archive';
    const base = isArchive ? this.getArchivedNotes() : this.getLiveNotes();
    const list = this.filterNotes(base);

    this.dom.pinnedGrid.innerHTML = '';
    this.dom.regularGrid.innerHTML = '';

    if (list.length === 0) {
      this.dom.pinnedGroup.hidden = true;
      this.dom.regularGroup.hidden = true;
      this.dom.cardsEmpty.hidden = false;
      this.dom.cardsEmptyText.textContent = isArchive
        ? 'No hay notas archivadas.'
        : (this.searchQuery || this.selectedTag ? 'Sin resultados.' : 'Sin notas aún.');
      return;
    }

    if (this.dom.cardsCountLabel) {
      const lbl = isArchive
        ? `${list.length} archivada${list.length === 1 ? '' : 's'}`
        : `${list.length} nota${list.length === 1 ? '' : 's'}`;
      this.dom.cardsCountLabel.textContent = this.searchQuery ? `${lbl} para "${this.searchQuery}"` : lbl;
    }

    this.dom.cardsEmpty.hidden = true;
    const pinned = isArchive ? [] : list.filter(n => !!n.isPinned);
    const regular = isArchive ? list : list.filter(n => !n.isPinned);

    if (pinned.length > 0) {
      this.dom.pinnedGroup.hidden = false;
      pinned.forEach(n => this.dom.pinnedGrid.appendChild(this.buildNoteCard(n)));
    } else {
      this.dom.pinnedGroup.hidden = true;
    }

    if (regular.length > 0) {
      this.dom.regularGroup.hidden = false;
      this.dom.regularGroupLabel.textContent = isArchive ? 'Archivadas' : (pinned.length > 0 ? 'Otras' : 'Notas');
      regular.forEach(n => this.dom.regularGrid.appendChild(this.buildNoteCard(n)));
    } else {
      this.dom.regularGroup.hidden = true;
    }
  }

  buildNoteCard(note) {
    const card = document.createElement('article');
    card.className = 'note-card';
    card.setAttribute('data-color', normalizeNoteColor(note.color));
    card.setAttribute('data-id', note.id);

    const h3 = document.createElement('h3');
    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'card-open';
    openBtn.innerHTML = highlightMatchesHtml(note.title || 'Sin título', this.searchQuery);
    openBtn.addEventListener('click', () => this.openNoteInEditor(note.id));
    h3.appendChild(openBtn);
    card.appendChild(h3);

    const taskLines = [];
    String(note.content || '').split('\n').forEach((line, idx) => {
      const m = line.match(/^- \[([ xX])\] (.*)$/);
      if (m) taskLines.push({ idx: taskLines.length, checked: m[1].toLowerCase() === 'x', text: m[2].trim() });
    });

    const content = document.createElement('div');
    content.className = 'card-content';
    if (taskLines.length > 0) {
      const list = document.createElement('div');
      list.className = 'card-checklist';
      taskLines.slice(0, 4).forEach(t => {
        const row = document.createElement('div');
        row.className = 'card-task-row';
        const chk = document.createElement('button');
        chk.type = 'button';
        chk.className = `task-check ${t.checked ? 'checked' : ''}`;
        chk.setAttribute('role', 'checkbox');
        chk.setAttribute('aria-checked', String(t.checked));
        chk.setAttribute('aria-label', t.text || 'Tarea');
        chk.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"></polyline></svg>';
        chk.addEventListener('click', (e) => {
          e.stopPropagation();
          note.content = toggleTaskAtIndex(note.content, t.idx);
          note.updatedAt = new Date().toISOString();
          this.saveLocalCache();
          firebaseSync.saveNote(note, this.getWorkspaceId());
          this.renderSidebar();
          this.renderCards();
        });
        const lbl = document.createElement('span');
        lbl.className = `card-task-text ${t.checked ? 'checked' : ''}`;
        lbl.innerHTML = highlightMatchesHtml(t.text, this.searchQuery);
        row.appendChild(chk);
        row.appendChild(lbl);
        list.appendChild(row);
      });
      content.appendChild(list);
      if (taskLines.length > 4) {
        const more = document.createElement('span');
        more.className = 'card-more';
        more.textContent = `+${taskLines.length - 4} más`;
        content.appendChild(more);
      }
    } else {
      const p = document.createElement('p');
      p.className = 'card-snippet';
      p.innerHTML = highlightMatchesHtml(this.extractPlainSnippet(note.content) || 'Sin texto', this.searchQuery);
      content.appendChild(p);
    }
    card.appendChild(content);

    const footer = document.createElement('footer');
    footer.className = 'card-footer';

    if (note.tags && note.tags[0]) {
      const tag = document.createElement('span');
      tag.className = 'card-tag-pill';
      tag.textContent = `#${note.tags[0]}`;
      footer.appendChild(tag);
    }

    const actions = document.createElement('div');
    actions.className = 'card-actions';

    const colorBtn = document.createElement('button');
    colorBtn.type = 'button';
    colorBtn.className = 'card-icon-btn';
    colorBtn.setAttribute('aria-label', 'Cambiar color');
    colorBtn.setAttribute('title', 'Color');
    colorBtn.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="1.65" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/></svg>';
    colorBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.openColorPopover(colorBtn, note.id);
    });

    const archBtn = document.createElement('button');
    archBtn.type = 'button';
    archBtn.className = 'card-icon-btn';
    archBtn.setAttribute('aria-label', note.isArchived ? 'Desarchivar' : 'Archivar');
    archBtn.setAttribute('title', note.isArchived ? 'Desarchivar' : 'Archivar');
    archBtn.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="1.65" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="21 8 21 21 3 21 3 8"></polyline><rect x="1" y="3" width="22" height="5"></rect><line x1="10" y1="12" x2="14" y2="12"></line></svg>';
    archBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleArchive(note.id);
    });

    if (!note.isArchived) {
      const pinBtn = document.createElement('button');
      pinBtn.type = 'button';
      pinBtn.className = 'card-icon-btn';
      pinBtn.setAttribute('aria-label', note.isPinned ? 'Desfijar' : 'Fijar');
      pinBtn.setAttribute('title', note.isPinned ? 'Desfijar' : 'Fijar');
      pinBtn.innerHTML = `<svg viewBox="0 0 24 24" width="13" height="13" stroke="currentColor" stroke-width="1.7" fill="${note.isPinned ? 'currentColor' : 'none'}" aria-hidden="true"><line x1="12" y1="17" x2="12" y2="22"></line><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a1 1 0 0 0 0-2H8a1 1 0 0 0 0 2h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V17z"></path></svg>`;
      pinBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.togglePin(note.id);
      });
      actions.appendChild(pinBtn);
    }

    actions.appendChild(colorBtn);
    actions.appendChild(archBtn);
    footer.appendChild(actions);
    card.appendChild(footer);

    card.addEventListener('contextmenu', (e) => this.openContextMenu(e, note.id));
    return card;
  }

  extractPlainSnippet(markdown = '') {
    return String(markdown || '')
      .replace(/```[\s\S]*?```/g, '')
      .replace(/<details>\s*<summary>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/gi, '$1 — $2')
      .replace(/<\/?[a-z][^>]*>/gi, '')
      .replace(/!\[.*?\]\(.*?\)/g, '')
      .replace(/^-\s*\[[ xX]\]\s*/gm, '')
      .replace(/[#*`>\[\]]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 180);
  }

  openColorPopover(triggerBtn, noteId) {
    const pop = this.dom.colorPopover;
    this.colorTargetNoteId = noteId;
    const note = this.notes.find(n => n.id === noteId);
    this.syncSwatchGroup(this.dom.popoverSwatches, note?.color || 'graphite');

    if (this.activeColorAnchorBtn && this.activeColorAnchorBtn !== triggerBtn) {
      this.activeColorAnchorBtn.style.removeProperty('anchor-name');
    }
    this.activeColorAnchorBtn = triggerBtn;

    const supportsAnchor = CSS.supports && CSS.supports('position-area: block-end');
    if (supportsAnchor) {
      triggerBtn.style.anchorName = '--color-anchor';
    }

    this.showPopover(pop);

    if (!supportsAnchor) {
      const r = triggerBtn.getBoundingClientRect();
      const pw = pop.offsetWidth || 184;
      const ph = pop.offsetHeight || 38;
      const left = Math.max(8, Math.min(window.innerWidth - pw - 8, r.right - pw));
      const top = r.bottom + ph + 8 <= window.innerHeight ? r.bottom + 8 : Math.max(8, r.top - ph - 8);
      pop.style.left = `${left}px`;
      pop.style.top = `${top}px`;
    }
  }

  showPopover(el) {
    if (!el) return;
    if (typeof el.showPopover === 'function') {
      try {
        if (!el.matches(':popover-open')) el.showPopover();
      } catch (e) {}
    } else {
      el.classList.add(':popover-open');
    }
  }

  hidePopover(el) {
    if (!el) return;
    if (typeof el.hidePopover === 'function') {
      try {
        if (el.matches(':popover-open')) el.hidePopover();
      } catch (e) {}
    } else {
      el.classList.remove(':popover-open');
    }
  }

  setNoteColor(id, color) {
    const note = this.notes.find(n => n.id === id);
    if (!note) return;
    const norm = normalizeNoteColor(color);
    note.color = norm;
    note.updatedAt = new Date().toISOString();
    this.saveLocalCache();
    firebaseSync.saveNote(note, this.getWorkspaceId());

    if (this.activeNoteId === id) {
      this.dom.docContainer.setAttribute('data-color', norm);
      this.syncSwatchGroup(this.dom.inspectorSwatches, norm);
    }
    this.renderSidebar();
    if (this.currentView === 'cards') this.renderCards();
  }

  toggleArchive(id) {
    const note = this.notes.find(n => n.id === id);
    if (!note) return;
    note.isArchived = !note.isArchived;
    if (note.isArchived) {
      note.isPinned = false;
      note.pinned = false;
    }
    note.updatedAt = new Date().toISOString();
    this.saveLocalCache();
    firebaseSync.saveNote(note, this.getWorkspaceId());
    this.renderSidebar();
    if (this.currentView === 'cards') this.renderCards();
    if (this.currentView === 'editor' && this.activeNoteId === id) {
      this.syncInspectorState(note);
    }
    this.showToast(note.isArchived ? 'Nota archivada' : 'Nota restaurada');
  }

  togglePin(id) {
    const note = this.notes.find(n => n.id === id);
    if (!note) return;
    note.isPinned = !note.isPinned;
    note.pinned = note.isPinned;
    note.updatedAt = new Date().toISOString();
    this.saveLocalCache();
    firebaseSync.saveNote(note, this.getWorkspaceId());
    this.renderSidebar();
    if (this.currentView === 'cards') this.renderCards();
    if (this.currentView === 'editor' && this.activeNoteId === id) {
      this.syncInspectorState(note);
    }
    this.showToast(note.isPinned ? 'Nota fijada' : 'Nota desfijada');
  }

  duplicateNote(id) {
    const orig = this.notes.find(n => n.id === id);
    if (!orig) return;
    const dup = {
      ...orig,
      tags: Array.isArray(orig.tags) ? [...orig.tags] : [],
      id: `note_${Date.now()}`,
      title: `${orig.title || 'Sin título'} (copia)`,
      isPinned: false,
      pinned: false,
      updatedAt: new Date().toISOString()
    };
    this.notes.unshift(dup);
    this.saveLocalCache();
    firebaseSync.saveNote(dup, this.getWorkspaceId());
    this.renderSidebar();
    if (this.currentView === 'cards') this.renderCards();
    else this.openNoteInEditor(dup.id);
    this.showToast('Nota duplicada');
  }

  openTodayNote() {
    const meta = getTodayNoteMeta(new Date());
    let note = this.notes.find(n => n.id === meta.id && !n.isDeleted);
    if (!note) {
      note = this.notes.find(n => n.id === meta.id);
      if (note) {
        note.isDeleted = false;
        note.isArchived = false;
        note.deletedAt = null;
      } else {
        note = {
          id: meta.id,
          title: meta.title,
          type: 'journal',
          color: 'graphite',
          cover: null,
          isPinned: false,
          isArchived: false,
          tags: [meta.tag],
          content: '',
          updatedAt: new Date().toISOString()
        };
        this.notes.unshift(note);
      }
      this.saveLocalCache();
      firebaseSync.saveNote(note, this.getWorkspaceId());
    } else if (note.isArchived) {
      note.isArchived = false;
      this.saveLocalCache();
      firebaseSync.saveNote(note, this.getWorkspaceId());
    }
    this.sidebarScope = 'today';
    this.selectedTag = null;
    this.activeNoteId = note.id;
    this.renderSidebar();
    this.switchView('editor');
    if (window.innerWidth <= 860) this.closeMobileSidebar();
    this.dom.editorBody.focus();
  }

  createNewNote(initialTitle = 'Sin título', initialTag = null) {
    const cleanTag = normalizeTag(initialTag || this.selectedTag || '');
    const note = {
      id: `note_${Date.now()}`,
      title: initialTitle.trim() || 'Sin título',
      type: 'idea',
      color: 'graphite',
      cover: null,
      isPinned: false,
      isArchived: false,
      tags: cleanTag ? [cleanTag] : [],
      content: '',
      updatedAt: new Date().toISOString()
    };
    this.notes.unshift(note);
    this.runRulesForNote('note_created', note);
    this.saveLocalCache();
    firebaseSync.saveNote(note, this.getWorkspaceId());
    this.sidebarScope = 'all';
    this.activeNoteId = note.id;
    this.renderSidebar();
    this.switchView('editor');
    if (window.innerWidth <= 860) this.closeMobileSidebar();

    if (note.title === 'Sin título') {
      this.dom.titleInput.focus();
      const range = document.createRange();
      range.selectNodeContents(this.dom.titleInput);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    } else {
      this.dom.editorBody.focus();
    }
  }

  selectNote(id) {
    const note = this.notes.find(n => n.id === id && !n.isDeleted);
    if (!note) return;

    this.activeNoteId = id;
    this.dom.emptyStage.hidden = true;
    this.dom.docContainer.hidden = false;

    const color = normalizeNoteColor(note.color);
    this.dom.docContainer.setAttribute('data-color', color);

    const title = note.title || 'Sin título';
    this.dom.breadcrumbRoot.textContent = note.isArchived ? 'Archivo' : 'Notas';
    this.dom.breadcrumbActive.textContent = title;
    this.dom.titleInput.textContent = title;
    this.dom.docUpdatedLine.textContent = `Modificado ${new Date(note.updatedAt || Date.now()).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' })}`;

    this.renderCover(note.cover);
    this.renderTags(note.tags || []);
    this.setEditorContent(note.content || '');
    this.undoStack.seed(note.id, { title: note.title, content: note.content });
    this.syncUndoButtons();
    this.syncInspectorState(note);
    this.updateBacklinks();
    this.renderNoteAttachments(id);
    this.updateMiniGraph();
    this.updateStats();

    this.dom.notesList.querySelectorAll('.note-row').forEach(r => {
      r.classList.toggle('selected', r.getAttribute('data-id') === id);
    });
  }

  syncInspectorState(note) {
    if (!note) return;
    this.syncSwatchGroup(this.dom.inspectorSwatches, note.color);
    this.syncDrawerType(note.type || 'idea');
    this.dom.inspStateLabel.textContent = note.isTemplate ? 'Plantilla' : (note.isArchived ? 'Archivada' : (note.isPinned ? 'Fijada' : 'Activa'));
    this.dom.btnInspPin.textContent = note.isPinned ? 'Desfijar' : 'Fijar';
    this.dom.btnInspArchive.textContent = note.isArchived ? 'Restaurar' : 'Archivar';
    this.dom.inspStatusSelect.value = normalizeStatus(note.status);
    this.dom.inspPrioritySelect.value = normalizePriority(note.priority);
    this.dom.inspDueDateInput.value = normalizeDueDate(note.dueDate) || '';
  }

  onNoteChanged() {
    const note = this.notes.find(n => n.id === this.activeNoteId);
    if (!note) return;

    note.content = this.getEditorContent();
    let rawTitle = (this.dom.titleInput.innerText || '').replace(/\r?\n/g, ' ').trim();
    if (!rawTitle && note.content) {
      const firstLine = note.content
        .split('\n')
        .map(l => l.replace(/^[#*>\-\s]+/, '').trim())
        .find(l => l.length > 0 && !l.startsWith('![') && !l.startsWith('```'));
      if (firstLine) rawTitle = firstLine.slice(0, 65);
    }
    note.title = rawTitle || 'Sin título';
    note.updatedAt = new Date().toISOString();

    if (estimateNoteBytes(note) > MAX_NOTE_BYTES) {
      this.showToast('Nota cerca del límite de 850 KB');
    }

    this.scheduleHistorySnapshot(note);
    this.scheduleUndoPush(note);
    this.dom.breadcrumbActive.textContent = note.title;
    this.dom.docUpdatedLine.textContent = `Modificado hoy, ${new Date(note.updatedAt).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}`;
    this.saveLocalCache();
    firebaseSync.saveNoteLive(note, this.getWorkspaceId());

    const row = this.dom.notesList.querySelector(`.note-row[data-id="${CSS.escape(note.id)}"] .note-row-title`);
    if (row) row.textContent = note.title;
    this.updateStats();
    this.updateBacklinks();
    this.updateMiniGraph();

    const openTasks = extractTasksAcrossNotes(this.getLiveNotes()).filter(t => !t.checked).length;
    this.dom.countTasks.textContent = openTasks ? String(openTasks) : '';
  }

  scheduleUndoPush(note) {
    if (!note) return;
    if (this.undoDebounce) clearTimeout(this.undoDebounce);
    const snap = { id: note.id, title: note.title, content: note.content };
    this.undoDebounce = setTimeout(() => {
      this.undoStack.push(snap.id, snap);
      this.syncUndoButtons();
    }, 320);
  }

  syncUndoButtons() {
    if (this.dom.btnUndo) this.dom.btnUndo.disabled = !this.activeNoteId || !this.undoStack.canUndo(this.activeNoteId);
    if (this.dom.btnRedo) this.dom.btnRedo.disabled = !this.activeNoteId || !this.undoStack.canRedo(this.activeNoteId);
  }

  performUndo() {
    if (!this.activeNoteId) return;
    const cur = this.notes.find(n => n.id === this.activeNoteId);
    if (!cur) return;
    this.undoStack.push(cur.id, { title: cur.title, content: cur.content });
    const prev = this.undoStack.undo(cur.id);
    if (!prev) return;
    this.applyRestoredState(cur, prev);
  }

  performRedo() {
    if (!this.activeNoteId) return;
    const cur = this.notes.find(n => n.id === this.activeNoteId);
    if (!cur) return;
    const next = this.undoStack.redo(cur.id);
    if (!next) return;
    this.applyRestoredState(cur, next);
  }

  applyRestoredState(note, state) {
    note.title = state.title || 'Sin título';
    note.content = state.content || '';
    note.updatedAt = new Date().toISOString();
    this.dom.titleInput.textContent = note.title;
    this.dom.breadcrumbActive.textContent = note.title;
    this.setEditorContent(note.content);
    this.saveLocalCache();
    firebaseSync.saveNoteLive(note, this.getWorkspaceId());
    this.renderSidebar();
    this.updateStats();
    this.updateBacklinks();
    this.updateMiniGraph();
    this.syncUndoButtons();
  }

  renderGraphFilters() {
    if (!this.dom.graphFilters) return;
    const tree = buildNestedTagTree(this.getLiveNotes());
    this.dom.graphFilters.innerHTML = '';

    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.className = `graph-filter-chip ${!this.graphTagFilter ? 'active' : ''}`;
    allBtn.textContent = 'Todas';
    allBtn.addEventListener('click', () => {
      this.graphTagFilter = null;
      this.renderGraphFilters();
      this.applyGraphFilter();
    });
    this.dom.graphFilters.appendChild(allBtn);

    tree.slice(0, 12).forEach(item => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `graph-filter-chip ${this.graphTagFilter === item.path ? 'active' : ''}`;
      b.textContent = `#${item.path}`;
      b.addEventListener('click', () => {
        this.graphTagFilter = this.graphTagFilter === item.path ? null : item.path;
        this.renderGraphFilters();
        this.applyGraphFilter();
      });
      this.dom.graphFilters.appendChild(b);
    });
  }

  applyGraphFilter() {
    if (!this.graph) return;
    let list = this.getLiveNotes();
    if (this.graphTagFilter) list = list.filter(n => noteMatchesTag(n, this.graphTagFilter));
    this.graph.setData(list);
  }

  exportAllMarkdown() {
    const md = buildMarkdownBundle(this.notes);
    this.downloadBlob(md, 'text/markdown;charset=utf-8', `memora_${new Date().toISOString().slice(0, 10)}.md`);
  }

  scheduleHistorySnapshot(note) {
    if (!note) return;
    if (this.historyTimer) clearTimeout(this.historyTimer);
    const snapCopy = { id: note.id, title: note.title, content: note.content };
    const ws = this.getWorkspaceId();
    this.historyTimer = setTimeout(() => {
      try {
        const key = getHistoryStorageKey(ws, snapCopy.id);
        const existing = JSON.parse(localStorage.getItem(key) || '[]');
        const next = pushHistorySnapshot(existing, snapCopy);
        localStorage.setItem(key, JSON.stringify(next));
      } catch (e) {}
    }, 1500);
  }

  openHistoryDialog() {
    const note = this.notes.find(n => n.id === this.activeNoteId);
    if (!note) return;
    let snaps = [];
    try {
      snaps = JSON.parse(localStorage.getItem(getHistoryStorageKey(this.getWorkspaceId(), note.id)) || '[]');
    } catch (e) {}

    this.dom.historyList.innerHTML = '';
    if (!Array.isArray(snaps) || snaps.length === 0) {
      this.dom.historyEmpty.hidden = false;
      this.dom.historyList.hidden = true;
    } else {
      this.dom.historyEmpty.hidden = true;
      this.dom.historyList.hidden = false;
      snaps.forEach(sn => {
        const row = document.createElement('div');
        row.className = 'trash-row';
        const d = sn.ts
          ? new Date(sn.ts).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
          : '';
        const preview = this.extractPlainSnippet(sn.content) || 'Sin texto';
        row.innerHTML = `
          <div class="trash-info">
            <div class="trash-title">${this.escapeHtml(sn.title || 'Sin título')}</div>
            <div class="trash-date">${this.escapeHtml(d)}</div>
            <div class="history-snippet">${this.escapeHtml(preview)}</div>
          </div>
          <button type="button" class="btn-outline" data-act="restore-ver">Restaurar</button>
        `;
        row.querySelector('[data-act="restore-ver"]').addEventListener('click', async () => {
          const ok = await this.showConfirm('Restaurar versión', `Se reemplazará el contenido actual por la copia del ${d}.`, 'Restaurar');
          if (!ok) return;
          note.title = sn.title || note.title;
          note.content = sn.content || '';
          note.updatedAt = new Date().toISOString();
          this.saveLocalCache();
          firebaseSync.saveNote(note, this.getWorkspaceId());
          this.dom.historyDialog.close();
          this.selectNote(note.id);
          this.renderSidebar();
          this.showToast('Versión restaurada');
        });
        this.dom.historyList.appendChild(row);
      });
    }
    if (!this.dom.historyDialog.open) this.dom.historyDialog.showModal();
  }

  async deleteAccountAndData() {
    const label = this.currentUser
      ? 'Se eliminarán todas tus notas sincronizadas, copias locales y tu cuenta de acceso.'
      : 'Se borrarán todas tus notas e historial guardados en este navegador.';
    const ok = await this.showConfirm('Eliminar cuenta y datos', label, 'Eliminar todo');
    if (!ok) return;

    const ws = this.getWorkspaceId();
    const res = await firebaseSync.deleteAllUserData(ws);

    try {
      const prefixes = [
        buildStorageKey(ws),
        getLastSyncKey(ws),
        ws !== DEFAULT_WORKSPACE_ID ? `memora_hist_user_${ws}_` : 'memora_hist_guest_'
      ];
      Object.keys(localStorage).forEach(k => {
        if (k === prefixes[0] || k === prefixes[1] || k.startsWith(prefixes[2])) {
          localStorage.removeItem(k);
        }
      });
    } catch (e) {}

    this.dom.settingsDialog.close();
    this.notes = [];
    this.activeNoteId = null;
    this.currentUser = null;
    this.updateAuthUI(null);
    this.renderAll();

    if (res?.needsReauth) {
      this.showToast('Notas borradas. Inicia sesión de nuevo para borrar la cuenta.');
    } else {
      this.showToast('Datos eliminados');
    }
  }

  renderCover(cover) {
    if (!cover) {
      this.dom.coverBanner.hidden = true;
      this.dom.coverBanner.style.backgroundImage = '';
      return;
    }
    const safeCover = sanitizeUrl(cover);
    this.dom.coverBanner.hidden = false;
    this.dom.coverBanner.style.backgroundImage = safeCover
      ? `url('${safeCover.replace(/'/g, '%27')}')`
      : cover;
  }

  toggleCover() {
    const note = this.notes.find(n => n.id === this.activeNoteId);
    if (!note) return;
    note.cover = note.cover ? null : COVERS[Math.floor(Math.random() * COVERS.length)];
    this.renderCover(note.cover);
    this.onNoteChanged();
  }

  async changeCover() {
    const note = this.notes.find(n => n.id === this.activeNoteId);
    if (!note) return;
    const url = await this.showInputDialog('Portada', 'https://... (vacío para tono neutro)', '');
    if (url === null) return;
    note.cover = /^https?:\/\//i.test(url) ? url : COVERS[Math.floor(Math.random() * COVERS.length)];
    this.renderCover(note.cover);
    this.onNoteChanged();
  }

  renderTags(tags = []) {
    this.dom.tagsContainer.innerHTML = '';
    tags.forEach((tag, idx) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'tag-chip';
      chip.setAttribute('aria-label', `Quitar etiqueta ${tag}`);
      chip.textContent = `#${tag} ×`;
      chip.addEventListener('click', () => {
        const note = this.notes.find(n => n.id === this.activeNoteId);
        if (!note) return;
        note.tags.splice(idx, 1);
        this.renderTags(note.tags);
        this.onNoteChanged();
        this.renderSidebar();
      });
      this.dom.tagsContainer.appendChild(chip);
    });
  }

  async promptAddTag() {
    const note = this.notes.find(n => n.id === this.activeNoteId);
    if (!note) return;
    const raw = await this.showInputDialog('Etiqueta', 'trabajo/backend', '', 'Agregar');
    const tag = normalizeTag(raw || '');
    if (!tag) return;
    if (!Array.isArray(note.tags)) note.tags = [];
    if (!note.tags.includes(tag)) {
      note.tags.push(tag);
      this.renderTags(note.tags);
      this.onNoteChanged();
      this.renderSidebar();
    }
  }

  setNoteType(type) {
    const note = this.notes.find(n => n.id === this.activeNoteId);
    if (!note || !TYPE_LABELS[type]) return;
    note.type = type;
    this.syncDrawerType(type);
    this.onNoteChanged();
  }

  syncDrawerType(type) {
    this.dom.drawerTypeRow?.querySelectorAll('.seg-btn').forEach(b => {
      b.classList.toggle('active', b.getAttribute('data-type') === type);
    });
  }

  updateBacklinks() {
    const active = this.notes.find(n => n.id === this.activeNoteId);
    const links = findBacklinks(active, this.notes);

    this.dom.backlinksList.innerHTML = '';
    this.dom.backlinksSection.hidden = links.length === 0;
    this.dom.inspBacklinks.innerHTML = '';

    if (links.length === 0) {
      const p = document.createElement('p');
      p.className = 'insp-empty';
      p.textContent = 'Sin menciones';
      this.dom.inspBacklinks.appendChild(p);
      return;
    }

    links.forEach(src => {
      const dateStr = new Date(src.updatedAt || Date.now()).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
      const b1 = document.createElement('button');
      b1.type = 'button';
      b1.className = 'backlink-item';
      b1.innerHTML = `<span>${this.escapeHtml(src.title || 'Sin título')}</span><span class="menu-hint">${this.escapeHtml(dateStr)}</span>`;
      b1.addEventListener('click', () => this.openNoteInEditor(src.id));
      this.dom.backlinksList.appendChild(b1);

      const b2 = document.createElement('button');
      b2.type = 'button';
      b2.className = 'insp-link-row';
      b2.textContent = src.title || 'Sin título';
      b2.addEventListener('click', () => this.openNoteInEditor(src.id));
      this.dom.inspBacklinks.appendChild(b2);
    });
  }

  updateMiniGraph() {
    if (!this.miniGraph || !this.inspectorOpen || this.currentView !== 'editor') return;
    if (!this.activeNoteId) {
      this.miniGraph.setData([], null);
      return;
    }
    const subset = getLocalGraphSubset(this.activeNoteId, this.notes);
    this.miniGraph.setData(subset, this.activeNoteId);
  }

  updateStats() {
    const note = this.notes.find(n => n.id === this.activeNoteId);
    const text = note ? String(note.content || '') : '';
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    this.dom.statWords.textContent = String(words);
    this.dom.statRead.textContent = `${Math.max(1, Math.ceil(words / 200))} min`;
  }

  /* Inspector derecho plegable (cerrado por defecto) */
  restoreInspector() {
    const saved = localStorage.getItem(INSPECTOR_OPEN_KEY) === 'true';
    this.inspectorOpen = window.innerWidth > 1080 ? saved : false;
    this.updateInspectorVisibility();
  }

  toggleInspector() {
    this.inspectorOpen = !this.inspectorOpen;
    if (window.innerWidth > 1080) {
      localStorage.setItem(INSPECTOR_OPEN_KEY, String(this.inspectorOpen));
    }
    this.updateInspectorVisibility();
    if (this.inspectorOpen) {
      setTimeout(() => this.updateMiniGraph(), 200);
    }
  }

  updateInspectorVisibility() {
    const show = this.inspectorOpen && this.currentView === 'editor';
    this.dom.appShell.classList.toggle('inspector-open', show);
    this.dom.btnToggleInspector.setAttribute('aria-expanded', String(show));
    this.dom.inspectorPanel.setAttribute('aria-hidden', String(!show));
    this.dom.inspectorPanel.toggleAttribute('inert', !show);
    this.dom.inspectorBackdrop.hidden = !(show && window.innerWidth <= 1080);
  }

  /* Vista Tareas */
  renderTasksView() {
    const live = this.getLiveNotes();
    renderTasksProgressStrip(this.dom.tasksProgressStrip, live, () => this.switchView('progress'));
    const allTasks = extractTasksAcrossNotes(live);
    const visible = this.showCompletedTasks ? allTasks : allTasks.filter(t => !t.checked);
    this.dom.tasksList.innerHTML = '';

    if (visible.length === 0) {
      const p = document.createElement('p');
      p.className = 'empty-label';
      p.textContent = 'Sin tareas pendientes.';
      this.dom.tasksList.appendChild(p);
      return;
    }

    visible.forEach(task => {
      const row = document.createElement('div');
      row.className = 'global-task-row';
      row.innerHTML = `
        <button type="button" class="task-check ${task.checked ? 'checked' : ''}" role="checkbox" aria-checked="${task.checked}" aria-label="${this.escapeHtml(task.text)}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"></polyline></svg>
        </button>
        <div class="global-task-body">
          <div class="global-task-text ${task.checked ? 'checked' : ''}">${this.escapeHtml(task.text)}</div>
          <button type="button" class="global-task-source">${this.escapeHtml(task.noteTitle)}</button>
        </div>
      `;

      row.querySelector('.task-check').addEventListener('click', () => {
        const note = this.notes.find(n => n.id === task.noteId);
        if (!note) return;
        note.content = toggleTaskAtIndex(note.content, task.taskIndex);
        this.runRulesForNote('all_tasks_done', note);
        note.updatedAt = new Date().toISOString();
        this.saveLocalCache();
        firebaseSync.saveNote(note, this.getWorkspaceId());
        if (this.activeNoteId === note.id) this.setEditorContent(note.content);
        this.renderSidebar();
        this.renderTasksView();
      });

      row.querySelector('.global-task-source').addEventListener('click', () => {
        this.sidebarScope = 'all';
        this.openNoteInEditor(task.noteId);
      });

      this.dom.tasksList.appendChild(row);
    });
  }

  /* Editor y serialización Markdown */
  createCodeBlock(codeText = '', lang = '') {
    const box = document.createElement('div');
    box.className = 'code-block';
    if (lang) box.setAttribute('data-lang', lang);
    const head = document.createElement('div');
    head.className = 'code-head';
    head.contentEditable = 'false';
    head.textContent = lang || 'Código';
    const pre = document.createElement('pre');
    const code = document.createElement('code');
    code.textContent = codeText;
    pre.appendChild(code);
    box.appendChild(head);
    box.appendChild(pre);
    return box;
  }

  createToggleBlock(title = '', body = '') {
    const details = document.createElement('details');
    details.className = 'toggle-block';
    details.open = true;
    const summary = document.createElement('summary');
    summary.innerHTML = `<span class="toggle-caret" contenteditable="false">▸</span><span class="toggle-title" data-placeholder="Desplegable...">${this.escapeHtml(title)}</span>`;
    const bodyEl = document.createElement('div');
    bodyEl.className = 'toggle-body';
    bodyEl.innerHTML = body ? this.inlineToHTML(body) : '<br>';
    details.appendChild(summary);
    details.appendChild(bodyEl);
    return details;
  }

  createImageFigure(src, alt = 'Imagen') {
    const safeSrc = sanitizeUrl(src);
    const fig = document.createElement('figure');
    fig.className = 'note-image';
    fig.contentEditable = 'false';
    const img = document.createElement('img');
    img.src = safeSrc;
    img.alt = alt;
    img.loading = 'lazy';
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'img-remove';
    rm.setAttribute('aria-label', 'Quitar imagen');
    rm.textContent = '×';
    rm.addEventListener('click', (e) => {
      e.stopPropagation();
      fig.remove();
      this.onNoteChanged();
    });
    fig.appendChild(img);
    fig.appendChild(rm);
    return fig;
  }

  createTaskItem(text = '', checked = false) {
    const row = document.createElement('div');
    row.className = 'task-item';
    row.innerHTML = `
      <span class="task-check ${checked ? 'checked' : ''}" contenteditable="false" role="checkbox" aria-checked="${checked}" tabindex="0">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"></polyline></svg>
      </span>
      <span class="task-text ${checked ? 'checked' : ''}" data-placeholder="Tarea...">${text ? this.inlineToHTML(text) : ''}</span>
    `;
    return row;
  }

  setEditorContent(markdown = '') {
    this.dom.editorBody.innerHTML = '';
    if (!markdown) {
      const p = document.createElement('p');
      p.innerHTML = '<br>';
      this.dom.editorBody.appendChild(p);
      return;
    }

    const parts = String(markdown).split(/(```[^\n]*\n[\s\S]*?```|<details>[\s\S]*?<\/details>)/g);
    parts.forEach(chunk => {
      if (!chunk) return;
      const codeMatch = chunk.match(/^```([^\n]*)\n([\s\S]*?)```$/);
      if (codeMatch) {
        this.dom.editorBody.appendChild(this.createCodeBlock(codeMatch[2].replace(/\n$/, ''), codeMatch[1].trim()));
        return;
      }
      const toggleMatch = chunk.match(/^<details>\s*<summary>([\s\S]*?)<\/summary>\s*([\s\S]*?)<\/details>$/);
      if (toggleMatch) {
        this.dom.editorBody.appendChild(this.createToggleBlock(toggleMatch[1].trim(), toggleMatch[2].trim()));
        return;
      }

      const imgSplit = chunk.split(/(!\[.*?\]\((?:data:image\/[^\)]+|https?:\/\/[^\s\)]+)\))/g);
      imgSplit.forEach(part => {
        if (!part) return;
        const im = part.match(/^!\[(.*?)\]\((.*?)\)$/);
        if (im) {
          this.dom.editorBody.appendChild(this.createImageFigure(im[2], im[1] || 'Imagen'));
          return;
        }
        const lines = part.split('\n');
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          const hm = line.match(/^(#{1,3})\s+(.*)$/);
          if (hm) {
            const h = document.createElement(`h${hm[1].length}`);
            h.innerHTML = this.inlineToHTML(hm[2]);
            this.dom.editorBody.appendChild(h);
          } else if (line.trim() === '---') {
            this.dom.editorBody.appendChild(document.createElement('hr'));
          } else if (/^-\s\[([ xX])\]\s(.*)$/.test(line)) {
            const m = line.match(/^-\s\[([ xX])\]\s(.*)$/);
            this.dom.editorBody.appendChild(this.createTaskItem(m[2], m[1].toLowerCase() === 'x'));
          } else if (line.startsWith('> ')) {
            let label = 'NOTA';
            let txt = line.replace(/^>\s?/, '');
            const lh = txt.match(/^\[!(.*?)\]\s?(.*)$/);
            if (lh) { label = lh[1]; txt = lh[2]; }
            while (i + 1 < lines.length && lines[i + 1].startsWith('> ')) {
              i += 1;
              txt += (txt ? ' ' : '') + lines[i].replace(/^>\s?/, '');
            }
            const c = document.createElement('div');
            c.className = 'callout-block';
            c.innerHTML = `<div class="callout-label" contenteditable="false">${this.escapeHtml(label)}</div><p>${this.inlineToHTML(txt)}</p>`;
            this.dom.editorBody.appendChild(c);
          } else if (line.trim()) {
            const p = document.createElement('p');
            p.innerHTML = this.inlineToHTML(line);
            this.dom.editorBody.appendChild(p);
          } else {
            const p = document.createElement('p');
            p.innerHTML = '<br>';
            this.dom.editorBody.appendChild(p);
          }
        }
      });
    });

    this.attachTaskListeners();
  }

  inlineToHTML(text = '') {
    let safe = this.escapeHtml(text);
    safe = safe
      .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.*?)\*/g, '<em>$1</em>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\[\[(.*?)\]\]/g, (m, t) => `<a class="wiki-link" data-title="${t.trim()}" contenteditable="false">${t.trim()}</a>`);

    const tokens = [];
    safe = safe.replace(/\[([^\]]+)\]\((https?:\/\/[^\s\)]+)\)/g, (m, lbl, url) => {
      const clean = sanitizeUrl(url);
      if (!clean) return lbl;
      const i = tokens.length;
      tokens.push(`<a class="editor-link" href="${clean}" target="_blank" rel="noopener noreferrer" contenteditable="false">${lbl}</a>`);
      return `___L${i}___`;
    });
    safe = safe.replace(/(https?:\/\/[^\s<>"'\(\)]+)/gi, (raw) => {
      const i = tokens.length;
      tokens.push(`<a class="editor-link" href="${raw}" target="_blank" rel="noopener noreferrer" contenteditable="false">${raw}</a>`);
      return `___L${i}___`;
    });
    tokens.forEach((html, i) => { safe = safe.replace(`___L${i}___`, html); });
    return safe;
  }

  getEditorContent() {
    let out = '';
    const walk = (node) => {
      if (node.nodeType === Node.TEXT_NODE) { out += node.textContent; return; }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const tag = node.tagName.toLowerCase();

      if (node.classList.contains('note-image')) {
        const img = node.querySelector('img');
        if (img) out += `\n![${img.alt || 'Imagen'}](${img.getAttribute('src') || ''})\n`;
        return;
      }
      if (node.classList.contains('code-block')) {
        const lang = node.getAttribute('data-lang') || '';
        const code = node.querySelector('code')?.textContent || '';
        out += `\n\`\`\`${lang}\n${code}\n\`\`\`\n`;
        return;
      }
      if (node.classList.contains('toggle-block')) {
        const t = node.querySelector('.toggle-title')?.textContent?.trim() || 'Desplegable';
        const b = node.querySelector('.toggle-body')?.innerText?.trim() || '';
        out += `\n<details>\n<summary>${t}</summary>\n${b}\n</details>\n`;
        return;
      }
      if (node.classList.contains('callout-block')) {
        const lbl = node.querySelector('.callout-label')?.textContent || 'NOTA';
        const body = node.querySelector('p')?.textContent || '';
        out += `\n> [!${lbl}] ${body.trim()}\n`;
        return;
      }
      if (node.classList.contains('task-item')) {
        const checked = node.querySelector('.task-check')?.classList.contains('checked');
        const txt = node.querySelector('.task-text')?.textContent || '';
        out += `\n- [${checked ? 'x' : ' '}] ${txt.trim()}\n`;
        return;
      }
      if (tag === 'a') {
        if (node.classList.contains('wiki-link')) {
          out += `[[${node.getAttribute('data-title') || node.textContent.trim()}]]`;
        } else {
          const href = node.getAttribute('href') || '';
          const txt = node.textContent.trim();
          out += !href ? txt : (txt === href ? href : `[${txt}](${href})`);
        }
        return;
      }
      if (tag === 'h1' || tag === 'h2' || tag === 'h3') {
        out += `\n${'#'.repeat(Number(tag[1]))} `;
        node.childNodes.forEach(walk);
        out += '\n';
        return;
      }
      if (tag === 'hr') { out += '\n---\n'; return; }
      if (tag === 'strong' || tag === 'b') { out += `**${node.textContent}**`; return; }
      if (tag === 'em' || tag === 'i') { out += `*${node.textContent}*`; return; }
      if (tag === 'code') { out += `\`${node.textContent}\``; return; }
      if (tag === 'br') { out += '\n'; return; }
      if (tag === 'p' || tag === 'div') {
        if (out && !out.endsWith('\n')) out += '\n';
        node.childNodes.forEach(walk);
        if (!out.endsWith('\n')) out += '\n';
        return;
      }
      node.childNodes.forEach(walk);
    };
    this.dom.editorBody.childNodes.forEach(walk);
    return out.replace(/\n{3,}/g, '\n\n').trim();
  }

  attachTaskListeners() {
    this.dom.editorBody.querySelectorAll('.task-check').forEach(box => {
      if (box._bound) return;
      box._bound = true;
      const flip = (e) => {
        e.stopPropagation();
        const checked = box.classList.toggle('checked');
        box.setAttribute('aria-checked', String(checked));
        box.parentElement?.querySelector('.task-text')?.classList.toggle('checked', checked);
        this.onNoteChanged();
      };
      box.addEventListener('click', flip);
      box.addEventListener('keydown', (e) => {
        if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); flip(e); }
      });
    });
  }

  applyFormat(format) {
    this.dom.editorBody.focus();
    const sel = window.getSelection();
    const range = sel && sel.rangeCount > 0 && this.dom.editorBody.contains(sel.getRangeAt(0).commonAncestorContainer)
      ? sel.getRangeAt(0)
      : null;
    const selected = range ? sel.toString() : '';

    if (format === 'bold' || format === 'italic') {
      document.execCommand(format, false, null);
      this.onNoteChanged();
      return;
    }

    let el = null;
    if (format === 'h1') { el = document.createElement('h1'); el.innerHTML = selected ? this.escapeHtml(selected) : '<br>'; }
    else if (format === 'h2') { el = document.createElement('h2'); el.innerHTML = selected ? this.escapeHtml(selected) : '<br>'; }
    else if (format === 'task') el = this.createTaskItem(selected || '', false);
    else if (format === 'callout') {
      el = document.createElement('div');
      el.className = 'callout-block';
      el.innerHTML = `<div class="callout-label" contenteditable="false">NOTA</div><p>${selected ? this.escapeHtml(selected) : '<br>'}</p>`;
    } else if (format === 'code') el = this.createCodeBlock(selected || '', '');
    else if (format === 'toggle') el = this.createToggleBlock(selected || '', '');
    else if (format === 'divider') el = document.createElement('hr');
    if (!el) return;

    let anchor = null;
    if (range) {
      let cur = range.startContainer;
      if (cur.nodeType === Node.TEXT_NODE) cur = cur.parentNode;
      while (cur && cur !== this.dom.editorBody && cur.parentNode !== this.dom.editorBody) cur = cur.parentNode;
      if (cur && cur.parentNode === this.dom.editorBody) anchor = cur;
    }

    const nextP = document.createElement('p');
    nextP.innerHTML = '<br>';
    if (anchor) {
      const emptyP = anchor.tagName === 'P' && !(anchor.textContent || '').trim() && !anchor.querySelector('img');
      if (emptyP) anchor.replaceWith(el);
      else anchor.insertAdjacentElement('afterend', el);
    } else {
      this.dom.editorBody.appendChild(el);
    }
    el.insertAdjacentElement('afterend', nextP);

    if (sel) {
      const r = document.createRange();
      const target = format === 'divider' ? nextP
        : format === 'code' ? el.querySelector('code')
        : format === 'task' ? el.querySelector('.task-text')
        : format === 'callout' ? el.querySelector('p')
        : format === 'toggle' ? el.querySelector('.toggle-title')
        : el;
      r.selectNodeContents(target || el);
      r.collapse(format === 'divider');
      sel.removeAllRanges();
      sel.addRange(r);
    }

    this.attachTaskListeners();
    this.onNoteChanged();
  }

  setupMarkdownShortcuts() {
    this.dom.editorBody.addEventListener('keydown', (e) => {
      if (e.key !== ' ') return;
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      const r = sel.getRangeAt(0);
      const node = r.startContainer;
      if (node.nodeType !== Node.TEXT_NODE) return;
      const before = node.textContent.slice(0, r.startOffset).trim();

      if (/^#{1,3}$/.test(before)) {
        e.preventDefault();
        const h = document.createElement(`h${before.length}`);
        h.textContent = node.textContent.slice(r.startOffset) || '';
        if (!h.textContent) h.innerHTML = '<br>';
        this.replaceTopBlock(node, h);
        this.placeCaretStart(h);
        this.onNoteChanged();
      } else if (before === '[]' || before === '-' || before === '- [ ]') {
        e.preventDefault();
        const t = this.createTaskItem(node.textContent.slice(r.startOffset), false);
        this.replaceTopBlock(node, t);
        this.attachTaskListeners();
        this.placeCaretStart(t.querySelector('.task-text'));
        this.onNoteChanged();
      } else if (before === '>') {
        e.preventDefault();
        const c = document.createElement('div');
        c.className = 'callout-block';
        c.innerHTML = `<div class="callout-label" contenteditable="false">NOTA</div><p>${this.escapeHtml(node.textContent.slice(r.startOffset)) || '<br>'}</p>`;
        this.replaceTopBlock(node, c);
        this.placeCaretStart(c.querySelector('p'));
        this.onNoteChanged();
      }
    });
  }

  replaceTopBlock(node, newEl) {
    let block = node.parentNode;
    while (block && block !== this.dom.editorBody && block.parentNode !== this.dom.editorBody) block = block.parentNode;
    if (block && block.parentNode === this.dom.editorBody) block.replaceWith(newEl);
    else this.dom.editorBody.appendChild(newEl);
  }

  placeCaretStart(el) {
    const sel = window.getSelection();
    if (!sel || !el) return;
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
  }

  // Comprime a WebP/JPEG para respetar el límite gratuito de Firestore (1 MiB)
  processImageFile(file) {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const maxW = 1024;
        let { width: w, height: h } = img;
        if (w > maxW) { h = Math.round((h * maxW) / w); w = maxW; }
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);

        let dataUrl = canvas.toDataURL('image/webp', 0.78);
        if (!dataUrl.startsWith('data:image/webp')) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.75);
        }
        if (dataUrl.length > 260000) {
          dataUrl = canvas.toDataURL('image/webp', 0.56);
          if (!dataUrl.startsWith('data:image/webp')) {
            dataUrl = canvas.toDataURL('image/jpeg', 0.55);
          }
        }

        const currentNote = this.notes.find(n => n.id === this.activeNoteId);
        if (currentNote && estimateNoteBytes(currentNote) + dataUrl.length > MAX_NOTE_BYTES) {
          this.showToast('Sin espacio en esta nota (máx. 850 KB)');
          return;
        }

        this.dom.editorBody.appendChild(this.createImageFigure(dataUrl, 'Imagen'));
        const nextP = document.createElement('p');
        nextP.innerHTML = '<br>';
        this.dom.editorBody.appendChild(nextP);
        this.onNoteChanged();
        this.showToast('Imagen optimizada');
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  }

  /* Menús flotantes */
  setupSelectionBar() {
    const bar = this.dom.selectionBar;
    document.addEventListener('selectionchange', () => {
      if (this.currentView !== 'editor') { bar.classList.remove('visible'); return; }
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) { bar.classList.remove('visible'); return; }
      const r = sel.getRangeAt(0);
      if (!this.dom.editorBody.contains(r.commonAncestorContainer) || !sel.toString().trim()) {
        bar.classList.remove('visible');
        return;
      }
      const rect = r.getBoundingClientRect();
      bar.classList.add('visible');
      bar.style.top = `${Math.max(8, rect.top - 42)}px`;
      bar.style.left = `${Math.max(8, Math.min(window.innerWidth - 200, rect.left + rect.width / 2 - 90))}px`;
    });
    bar.querySelectorAll('.sel-btn').forEach(btn => {
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        this.applyFormat(btn.getAttribute('data-format'));
        bar.classList.remove('visible');
      });
    });
  }

  setupSlashMenu() {
    const items = [
      { id: 'h1', label: 'Título 1' },
      { id: 'h2', label: 'Título 2' },
      { id: 'task', label: 'Tarea' },
      { id: 'toggle', label: 'Desplegable' },
      { id: 'callout', label: 'Destacado' },
      { id: 'code', label: 'Código' },
      { id: 'divider', label: 'Divisor' },
      { id: 'image', label: 'Imagen' }
    ];
    const render = () => {
      this.dom.slashMenu.innerHTML = '';
      items.forEach((it, idx) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `menu-item ${idx === this.slashIndex ? 'selected' : ''}`;
        b.textContent = it.label;
        b.addEventListener('click', () => run(it));
        this.dom.slashMenu.appendChild(b);
      });
    };
    const run = (it) => {
      this.slashOpen = false;
      this.dom.slashMenu.classList.remove('open');
      this.stripTriggerChar('/');
      if (it.id === 'image') this.dom.fileInputImage.click();
      else this.applyFormat(it.id);
    };

    this.dom.editorBody.addEventListener('keydown', (e) => {
      if (this.slashOpen) {
        if (e.key === 'ArrowDown') { e.preventDefault(); this.slashIndex = (this.slashIndex + 1) % items.length; render(); return; }
        if (e.key === 'ArrowUp') { e.preventDefault(); this.slashIndex = (this.slashIndex - 1 + items.length) % items.length; render(); return; }
        if (e.key === 'Enter') { e.preventDefault(); run(items[this.slashIndex]); return; }
        if (e.key === 'Escape' || e.key === 'Backspace' || e.key === ' ') {
          this.slashOpen = false;
          this.dom.slashMenu.classList.remove('open');
          if (e.key === 'Escape') { e.preventDefault(); return; }
        }
      }
      if (e.key === '/' && !this.slashOpen && !this.wikiOpen) {
        const sel = window.getSelection();
        if (!sel || !sel.rangeCount) return;
        const r = sel.getRangeAt(0);
        const node = r.startContainer;
        const prev = node.nodeType === Node.TEXT_NODE && r.startOffset > 0 ? node.textContent[r.startOffset - 1] : '';
        if (prev === '' || /\s/.test(prev)) {
          setTimeout(() => {
            const rect = sel.getRangeAt(0).getBoundingClientRect();
            this.slashOpen = true;
            this.slashIndex = 0;
            render();
            this.dom.slashMenu.classList.add('open');
            this.dom.slashMenu.style.top = `${Math.min(window.innerHeight - 280, Math.max(8, rect.bottom + 6))}px`;
            this.dom.slashMenu.style.left = `${Math.min(window.innerWidth - 200, Math.max(8, rect.left))}px`;
          }, 15);
        }
      }
    });

    document.addEventListener('click', (e) => {
      if (!this.dom.slashMenu.contains(e.target)) {
        this.slashOpen = false;
        this.dom.slashMenu.classList.remove('open');
      }
    });
  }

  setupWikiMenu() {
    let query = '';
    const render = () => {
      const list = this.getLiveNotes().filter(n => n.id !== this.activeNoteId && (!query || (n.title || '').toLowerCase().includes(query.toLowerCase())));
      this.dom.wikiMenu.innerHTML = '';
      if (list.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'menu-item menu-hint';
        empty.textContent = query ? `Crear "${query}"` : 'Sin otras notas';
        this.dom.wikiMenu.appendChild(empty);
        return list;
      }
      list.forEach((n, idx) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `menu-item ${idx === this.wikiIndex ? 'selected' : ''}`;
        b.textContent = n.title || 'Sin título';
        b.addEventListener('click', () => this.insertWiki(n.title));
        this.dom.wikiMenu.appendChild(b);
      });
      return list;
    };

    this.dom.editorBody.addEventListener('keyup', () => {
      if (this.slashOpen) return;
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      const r = sel.getRangeAt(0);
      const node = r.startContainer;
      if (node.nodeType === Node.TEXT_NODE) {
        const before = node.textContent.slice(0, r.startOffset);
        const idx = before.lastIndexOf('[[');
        if (idx !== -1 && !before.slice(idx).includes(']]')) {
          query = before.slice(idx + 2);
          this.wikiOpen = true;
          this.wikiIndex = 0;
          render();
          const rect = r.getBoundingClientRect();
          this.dom.wikiMenu.classList.add('open');
          this.dom.wikiMenu.style.top = `${Math.min(window.innerHeight - 240, Math.max(8, rect.bottom + 6))}px`;
          this.dom.wikiMenu.style.left = `${Math.min(window.innerWidth - 210, Math.max(8, rect.left))}px`;
          return;
        }
      }
      this.wikiOpen = false;
      this.dom.wikiMenu.classList.remove('open');
    });

    this.dom.editorBody.addEventListener('keydown', (e) => {
      if (!this.wikiOpen) return;
      const list = render();
      if (e.key === 'ArrowDown') { e.preventDefault(); this.wikiIndex = (this.wikiIndex + 1) % Math.max(1, list.length); render(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); this.wikiIndex = (this.wikiIndex - 1 + Math.max(1, list.length)) % Math.max(1, list.length); render(); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        if (list.length > 0) this.insertWiki((list[this.wikiIndex] || list[0]).title);
        else if (query.trim()) this.insertWiki(query.trim());
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.wikiOpen = false;
        this.dom.wikiMenu.classList.remove('open');
      }
    });
  }

  insertWiki(title) {
    this.wikiOpen = false;
    this.dom.wikiMenu.classList.remove('open');
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const r = sel.getRangeAt(0);
    const node = r.startContainer;
    if (node.nodeType === Node.TEXT_NODE) {
      const idx = node.textContent.slice(0, r.startOffset).lastIndexOf('[[');
      if (idx !== -1) {
        const rep = `[[${title}]] `;
        node.textContent = node.textContent.slice(0, idx) + rep + node.textContent.slice(r.startOffset);
        r.setStart(node, idx + rep.length);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
      }
    }
    this.onNoteChanged();
  }

  stripTriggerChar(ch) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const r = sel.getRangeAt(0);
    const node = r.startContainer;
    if (node.nodeType === Node.TEXT_NODE && r.startOffset > 0 && node.textContent[r.startOffset - 1] === ch) {
      const pos = r.startOffset;
      node.textContent = node.textContent.slice(0, pos - 1) + node.textContent.slice(pos);
      r.setStart(node, pos - 1);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
    }
  }

  setupContextMenu() {
    document.addEventListener('click', (e) => {
      if (!this.dom.contextMenu.contains(e.target)) this.dom.contextMenu.classList.remove('open');
    });
    document.getElementById('ctxPin').addEventListener('click', () => {
      if (this.contextNoteId) this.togglePin(this.contextNoteId);
      this.dom.contextMenu.classList.remove('open');
    });
    document.getElementById('ctxArchive').addEventListener('click', () => {
      if (this.contextNoteId) this.toggleArchive(this.contextNoteId);
      this.dom.contextMenu.classList.remove('open');
    });
    document.getElementById('ctxDuplicate').addEventListener('click', () => {
      if (this.contextNoteId) this.duplicateNote(this.contextNoteId);
      this.dom.contextMenu.classList.remove('open');
    });
    document.getElementById('ctxExport').addEventListener('click', () => {
      if (this.contextNoteId) this.exportNote(this.contextNoteId, 'md');
      this.dom.contextMenu.classList.remove('open');
    });
    document.getElementById('ctxDelete').addEventListener('click', () => {
      if (this.contextNoteId) this.moveToTrash(this.contextNoteId);
      this.dom.contextMenu.classList.remove('open');
    });
  }

  openContextMenu(e, id) {
    e.preventDefault();
    this.contextNoteId = id;
    const note = this.notes.find(n => n.id === id);
    document.getElementById('ctxPin').textContent = note?.isPinned ? 'Desfijar' : 'Fijar';
    document.getElementById('ctxArchive').textContent = note?.isArchived ? 'Restaurar' : 'Archivar';
    this.dom.contextMenu.classList.add('open');
    this.dom.contextMenu.style.left = `${Math.min(window.innerWidth - 190, e.clientX)}px`;
    this.dom.contextMenu.style.top = `${Math.min(window.innerHeight - 190, e.clientY)}px`;
  }

  /* Papelera */
  updateTrashBadge() {
    const count = this.getDeletedNotes().length;
    this.dom.trashBadgeCount.textContent = String(count);
    this.dom.trashBadgeCount.hidden = count === 0;
    this.dom.btnEmptyTrash.hidden = count === 0;
  }

  moveToTrash(id) {
    const note = this.notes.find(n => n.id === id);
    if (!note) return;
    note.isDeleted = true;
    note.deletedAt = new Date().toISOString();
    note.isPinned = false;
    note.pinned = false;
    this.saveLocalCache();
    firebaseSync.saveNote(note, this.getWorkspaceId());
    this.renderSidebar();
    if (this.currentView === 'cards') this.renderCards();
    if (this.activeNoteId === id) {
      const next = this.getLiveNotes()[0];
      this.activeNoteId = next ? next.id : null;
      if (this.currentView === 'editor') {
        if (next) this.selectNote(next.id);
        else this.showEmptyEditor();
      }
    }
    this.showToast('Movida a papelera');
  }

  openTrash() {
    const deleted = sortNotesByUpdated(this.getDeletedNotes());
    this.updateTrashBadge();
    this.dom.trashList.innerHTML = '';
    if (deleted.length === 0) {
      this.dom.trashEmpty.hidden = false;
      this.dom.trashList.hidden = true;
    } else {
      this.dom.trashEmpty.hidden = true;
      this.dom.trashList.hidden = false;
      deleted.forEach(note => {
        const row = document.createElement('div');
        row.className = 'trash-row';
        const d = note.deletedAt ? new Date(note.deletedAt).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }) : '';
        row.innerHTML = `
          <div class="trash-info">
            <div class="trash-title">${this.escapeHtml(note.title || 'Sin título')}</div>
            <div class="trash-date">${this.escapeHtml(d)}</div>
          </div>
          <div class="trash-btns">
            <button type="button" class="btn-outline" data-act="restore">Restaurar</button>
            <button type="button" class="btn-outline btn-danger-text" data-act="purge">Eliminar</button>
          </div>
        `;
        row.querySelector('[data-act="restore"]').addEventListener('click', () => {
          note.isDeleted = false;
          note.isArchived = false;
          note.deletedAt = null;
          note.updatedAt = new Date().toISOString();
          this.saveLocalCache();
          firebaseSync.saveNote(note, this.getWorkspaceId());
          this.renderSidebar();
          if (this.currentView === 'cards') this.renderCards();
          this.openTrash();
        });
        row.querySelector('[data-act="purge"]').addEventListener('click', async () => {
          const ok = await this.showConfirm('Eliminar nota', 'No se puede deshacer.', 'Eliminar');
          if (!ok) return;
          this.notes = this.notes.filter(n => n.id !== note.id);
          this.saveLocalCache();
          firebaseSync.deleteNote(note.id, this.getWorkspaceId());
          this.renderSidebar();
          this.openTrash();
        });
        this.dom.trashList.appendChild(row);
      });
    }
    if (!this.dom.trashDialog.open) this.dom.trashDialog.showModal();
  }

  async emptyTrash() {
    const deleted = this.getDeletedNotes();
    if (deleted.length === 0) return;
    const ok = await this.showConfirm('Vaciar papelera', `Se eliminarán ${deleted.length} nota(s).`, 'Vaciar');
    if (!ok) return;
    const ws = this.getWorkspaceId();
    deleted.forEach(n => firebaseSync.deleteNote(n.id, ws));
    this.notes = this.notes.filter(n => !n.isDeleted);
    this.saveLocalCache();
    this.renderSidebar();
    this.openTrash();
  }

  /* Exportación / Importación */
  exportNote(id, fmt) {
    const note = this.notes.find(n => n.id === id);
    if (!note) return;
    const slug = (note.title || 'nota').toLowerCase().replace(/[^a-z0-9áéíóúñ_-]+/gi, '_') || 'nota';
    let data = '';
    let mime = 'text/plain;charset=utf-8';
    let ext = 'md';
    if (fmt === 'md') {
      data = `# ${note.title}\n\n${note.content || ''}`;
    } else {
      ext = 'html';
      mime = 'text/html;charset=utf-8';
      const safeT = this.escapeHtml(note.title || 'Nota');
      data = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${safeT}</title><style>body{font-family:system-ui,sans-serif;max-width:720px;margin:40px auto;padding:0 20px;line-height:1.7;color:#111827;background:#fff}img{max-width:100%}pre{background:#f3f4f6;padding:12px;border-radius:6px}</style></head><body><h1>${safeT}</h1><pre style="white-space:pre-wrap;background:none;padding:0;font-family:inherit">${this.escapeHtml(note.content || '')}</pre></body></html>`;
    }
    this.downloadBlob(data, mime, `${slug}.${ext}`);
  }

  exportJSON() {
    this.downloadBlob(JSON.stringify(this.notes, null, 2), 'application/json', `memora_${new Date().toISOString().slice(0, 10)}.json`);
  }

  downloadBlob(data, mime, filename) {
    const url = URL.createObjectURL(new Blob([data], { type: mime }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    this.showToast(`Descargado: ${filename}`);
  }

  async importMarkdownFiles(fileList) {
    if (!fileList || fileList.length === 0) return;
    let imported = 0;
    for (const file of fileList) {
      const text = await file.text();
      const firstH1 = text.match(/^#\s+(.+)$/m);
      const title = firstH1 ? firstH1[1].trim() : file.name.replace(/\.(md|markdown|txt)$/i, '');
      const content = firstH1 ? text.replace(/^#\s+.+\r?\n?/, '').trim() : text.trim();
      const note = {
        id: `note_${Date.now()}_${imported}`,
        title: title || 'Sin título',
        type: 'research',
        color: 'graphite',
        cover: null,
        isPinned: false,
        isArchived: false,
        tags: [],
        content,
        updatedAt: new Date().toISOString()
      };
      this.notes.unshift(note);
      firebaseSync.saveNote(note, this.getWorkspaceId());
      imported += 1;
    }
    this.saveLocalCache();
    this.renderSidebar();
    if (imported > 0) {
      this.activeNoteId = this.notes[0].id;
      if (this.currentView === 'cards') this.renderCards();
      else this.openNoteInEditor(this.notes[0].id);
      this.showToast(`${imported} nota(s) importada(s)`);
    }
  }

  /* Preferencias y paneles */
  loadPreferences() {
    const savedTheme = localStorage.getItem(THEME_KEY) || 'dark';
    this.setTheme(savedTheme === 'paper' ? 'light' : (['dark', 'light', 'sepia'].includes(savedTheme) ? savedTheme : 'dark'), false);
    this.setFont(localStorage.getItem(FONT_KEY) || 'sans');
    this.setSize(localStorage.getItem(SIZE_KEY) || 'normal');
  }

  setTheme(theme, notify = true) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(THEME_KEY, theme);
    document.querySelectorAll('[data-theme].seg-btn').forEach(b => {
      b.classList.toggle('active', b.getAttribute('data-theme') === theme);
    });
    if (this.currentView === 'graph' && this.graph) this.graph.render();
    if (this.inspectorOpen && this.miniGraph) this.miniGraph.render();
    if (notify) this.showToast('Tema actualizado');
  }

  setFont(font) {
    document.documentElement.setAttribute('data-font', font);
    localStorage.setItem(FONT_KEY, font);
    document.querySelectorAll('[data-font].seg-btn').forEach(b => {
      b.classList.toggle('active', b.getAttribute('data-font') === font);
    });
  }

  setSize(size) {
    const map = { small: '0.9rem', normal: '0.96rem', large: '1.1rem' };
    document.documentElement.style.setProperty('--doc-size', map[size] || '0.96rem');
    localStorage.setItem(SIZE_KEY, size);
    document.querySelectorAll('[data-size].seg-btn').forEach(b => {
      b.classList.toggle('active', b.getAttribute('data-size') === size);
    });
  }

  restoreSidebar() {
    const w = parseInt(localStorage.getItem(SIDEBAR_W_KEY) || '', 10);
    if (w >= 210 && w <= 420) this.dom.sidebar.style.width = `${w}px`;
    if (localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true' && window.innerWidth > 860) {
      this.dom.appShell.classList.add('sidebar-collapsed');
      this.dom.btnToggleSidebar.setAttribute('aria-expanded', 'false');
    }
  }

  toggleSidebar() {
    if (window.innerWidth <= 860) {
      const open = this.dom.sidebar.classList.toggle('open');
      this.dom.mobileBackdrop.hidden = !open;
      this.dom.btnToggleSidebar.setAttribute('aria-expanded', String(open));
      return;
    }
    const collapsed = this.dom.appShell.classList.toggle('sidebar-collapsed');
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(collapsed));
    this.dom.btnToggleSidebar.setAttribute('aria-expanded', String(!collapsed));
  }

  closeMobileSidebar() {
    this.dom.sidebar.classList.remove('open');
    this.dom.mobileBackdrop.hidden = true;
    if (window.innerWidth <= 860) this.dom.btnToggleSidebar.setAttribute('aria-expanded', 'false');
  }

  setupDialogFallbacks() {
    if ('closedBy' in HTMLDialogElement.prototype) return;
    const outside = (e, d) => {
      const r = d.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    document.querySelectorAll('dialog[closedby="any"]').forEach(d => {
      let downOut = false;
      d.addEventListener('pointerdown', (e) => { downOut = outside(e, d); });
      d.addEventListener('pointerup', (e) => { if (downOut && outside(e, d)) d.close(); });
    });
  }

  showConfirm(title, message, label = 'Confirmar') {
    const d = this.dom.confirmDialog;
    this.dom.confirmTitle.textContent = title;
    this.dom.confirmMsg.textContent = message;
    this.dom.confirmOk.textContent = label;
    d.returnValue = '';
    return new Promise((resolve) => {
      d.addEventListener('close', () => {
        const ok = d.returnValue === 'ok';
        d.returnValue = '';
        resolve(ok);
      }, { once: true });
      d.showModal();
    });
  }

  showInputDialog(title, placeholder = '', value = '', okLabel = 'Guardar') {
    const d = this.dom.inputDialog;
    this.dom.inputTitle.textContent = title;
    this.dom.inputField.placeholder = placeholder;
    this.dom.inputField.value = value;
    this.dom.inputOk.textContent = okLabel;
    d.returnValue = '';
    return new Promise((resolve) => {
      d.addEventListener('close', () => {
        const res = d.returnValue === 'ok' ? this.dom.inputField.value.trim() : null;
        d.returnValue = '';
        resolve(res);
      }, { once: true });
      d.showModal();
      setTimeout(() => this.dom.inputField.focus(), 20);
    });
  }

  showToast(msg) {
    this.dom.toastHost.innerHTML = '';
    const el = document.createElement('div');
    el.className = 'toast-msg';
    el.textContent = String(msg);
    this.dom.toastHost.appendChild(el);
    setTimeout(() => {
      if (!el.isConnected) return;
      el.style.opacity = '0';
      el.style.transition = 'opacity 160ms ease';
      setTimeout(() => el.remove(), 160);
    }, 2000);
  }

  escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = String(str ?? '');
    return div.innerHTML;
  }

  bindDOM() {
    this.dom = {
      appShell: document.getElementById('appShell'),
      sidebar: document.getElementById('sidebar'),
      sidebarResizer: document.getElementById('sidebarResizer'),
      mobileBackdrop: document.getElementById('mobileBackdrop'),
      btnCollapseSidebar: document.getElementById('btnCollapseSidebar'),
      btnToggleSidebar: document.getElementById('btnToggleSidebar'),
      topbarSearchWrap: document.getElementById('topbarSearchWrap'),
      globalSearch: document.getElementById('globalSearch'),
      btnClearSearch: document.getElementById('btnClearSearch'),
      breadcrumbWrap: document.getElementById('breadcrumbWrap'),
      breadcrumbRoot: document.getElementById('breadcrumbRoot'),
      breadcrumbActive: document.getElementById('breadcrumbActive'),
      navAll: document.getElementById('navAll'),
      navToday: document.getElementById('navToday'),
      navTasks: document.getElementById('navTasks'),
      navTable: document.getElementById('navTable'),
      navKanban: document.getElementById('navKanban'),
      navCalendar: document.getElementById('navCalendar'),
      navProgress: document.getElementById('navProgress'),
      navQueries: document.getElementById('navQueries'),
      navCanvas: document.getElementById('navCanvas'),
      navAutomations: document.getElementById('navAutomations'),
      navArchive: document.getElementById('navArchive'),
      btnOpenTemplates: document.getElementById('btnOpenTemplates'),
      btnCaptureTemplate: document.getElementById('btnCaptureTemplate'),
      btnCaptureVoice: document.getElementById('btnCaptureVoice'),
      btnAttachOcr: document.getElementById('btnAttachOcr'),
      btnVoiceDictate: document.getElementById('btnVoiceDictate'),
      voiceLiveStatus: document.getElementById('voiceLiveStatus'),
      fileInputAttachOcr: document.getElementById('fileInputAttachOcr'),
      attachmentsSection: document.getElementById('attachmentsSection'),
      attachmentsList: document.getElementById('attachmentsList'),
      tableView: document.getElementById('tableView'),
      kanbanView: document.getElementById('kanbanView'),
      calendarView: document.getElementById('calendarView'),
      progressView: document.getElementById('progressView'),
      queriesView: document.getElementById('queriesView'),
      canvasView: document.getElementById('canvasView'),
      automationsView: document.getElementById('automationsView'),
      setSttEngine: document.getElementById('setSttEngine'),
      setOcrEndpoint: document.getElementById('setOcrEndpoint'),
      setR2Endpoint: document.getElementById('setR2Endpoint'),
      tasksProgressStrip: document.getElementById('tasksProgressStrip'),
      inspStatusSelect: document.getElementById('inspStatusSelect'),
      inspPrioritySelect: document.getElementById('inspPrioritySelect'),
      inspDueDateInput: document.getElementById('inspDueDateInput'),
      btnSaveAsTemplate: document.getElementById('btnSaveAsTemplate'),
      templatesDialog: document.getElementById('templatesDialog'),
      templatesList: document.getElementById('templatesList'),
      btnNewTemplate: document.getElementById('btnNewTemplate'),
      btnCloseTemplates: document.getElementById('btnCloseTemplates'),
      countAll: document.getElementById('countAll'),
      countTasks: document.getElementById('countTasks'),
      countArchive: document.getElementById('countArchive'),
      tagTree: document.getElementById('tagTree'),
      btnAddTagSidebar: document.getElementById('btnAddTagSidebar'),
      btnNewNoteSidebar: document.getElementById('btnNewNoteSidebar'),
      notesSectionLabel: document.getElementById('notesSectionLabel'),
      notesLoadingStatus: document.getElementById('notesLoadingStatus'),
      notesList: document.getElementById('notesList'),
      authLoadingStatus: document.getElementById('authLoadingStatus'),
      authSlot: document.getElementById('authSlot'),
      authSkeleton: document.getElementById('authSkeleton'),
      btnGoogleSignIn: document.getElementById('btnGoogleSignIn'),
      authUserRow: document.getElementById('authUserRow'),
      userAvatarImg: document.getElementById('userAvatarImg'),
      userAvatarFallback: document.getElementById('userAvatarFallback'),
      userDisplayName: document.getElementById('userDisplayName'),
      btnSignOut: document.getElementById('btnSignOut'),
      btnOpenTrash: document.getElementById('btnOpenTrash'),
      trashBadgeCount: document.getElementById('trashBadgeCount'),
      btnOpenSettings: document.getElementById('btnOpenSettings'),
      tabCards: document.getElementById('tabCards'),
      tabEditor: document.getElementById('tabEditor'),
      btnOpenGraph: document.getElementById('btnOpenGraph'),
      btnOpenShare: document.getElementById('btnOpenShare'),
      shareDialog: document.getElementById('shareDialog'),
      btnCloseShare: document.getElementById('btnCloseShare'),
      shareRoleSel: document.getElementById('shareRoleSel'),
      shareExpirySel: document.getElementById('shareExpirySel'),
      btnCreateShareLink: document.getElementById('btnCreateShareLink'),
      shareCreatedBox: document.getElementById('shareCreatedBox'),
      shareCreatedUrl: document.getElementById('shareCreatedUrl'),
      btnCopyShareUrl: document.getElementById('btnCopyShareUrl'),
      shareOpenPreview: document.getElementById('shareOpenPreview'),
      activeSharesList: document.getElementById('activeSharesList'),
      e2eeStatusText: document.getElementById('e2eeStatusText'),
      btnEnableE2EE: document.getElementById('btnEnableE2EE'),
      btnLockVault: document.getElementById('btnLockVault'),
      btnDisableE2EE: document.getElementById('btnDisableE2EE'),
      e2eeSetupDialog: document.getElementById('e2eeSetupDialog'),
      e2eeSetupForm: document.getElementById('e2eeSetupForm'),
      e2eePassInput: document.getElementById('e2eePassInput'),
      e2eePassConfirm: document.getElementById('e2eePassConfirm'),
      e2eeRecoveryBox: document.getElementById('e2eeRecoveryBox'),
      e2eeRecoveryCode: document.getElementById('e2eeRecoveryCode'),
      btnDownloadRecovery: document.getElementById('btnDownloadRecovery'),
      btnCancelE2EE: document.getElementById('btnCancelE2EE'),
      vaultUnlockDialog: document.getElementById('vaultUnlockDialog'),
      vaultUnlockForm: document.getElementById('vaultUnlockForm'),
      unlockSecretInput: document.getElementById('unlockSecretInput'),
      unlockErrorMsg: document.getElementById('unlockErrorMsg'),
      btnToggleInspector: document.getElementById('btnToggleInspector'),
      btnTopNewNote: document.getElementById('btnTopNewNote'),
      btnOverflow: document.getElementById('btnOverflow'),
      overflowPopover: document.getElementById('overflowPopover'),
      colorPopover: document.getElementById('colorPopover'),
      popoverSwatches: document.getElementById('popoverSwatches'),
      syncLabel: document.getElementById('syncLabel'),
      cardsView: document.getElementById('cardsView'),
      captureShell: document.getElementById('captureShell'),
      captureCollapsed: document.getElementById('captureCollapsed'),
      btnOpenCapture: document.getElementById('btnOpenCapture'),
      btnCaptureChecklist: document.getElementById('btnCaptureChecklist'),
      btnCaptureNote: document.getElementById('btnCaptureNote'),
      captureForm: document.getElementById('captureForm'),
      captureTitle: document.getElementById('captureTitle'),
      captureBody: document.getElementById('captureBody'),
      captureTag: document.getElementById('captureTag'),
      captureSwatches: document.getElementById('captureSwatches'),
      btnCaptureCancel: document.getElementById('btnCaptureCancel'),
      cardsSkeleton: document.getElementById('cardsSkeleton'),
      cardsEmpty: document.getElementById('cardsEmpty'),
      cardsEmptyText: document.getElementById('cardsEmptyText'),
      pinnedGroup: document.getElementById('pinnedGroup'),
      pinnedGrid: document.getElementById('pinnedGrid'),
      regularGroup: document.getElementById('regularGroup'),
      regularGroupLabel: document.getElementById('regularGroupLabel'),
      regularGrid: document.getElementById('regularGrid'),
      writeView: document.getElementById('writeView'),
      editorQuickForm: document.getElementById('editorQuickForm'),
      editorQuickInput: document.getElementById('editorQuickInput'),
      editorLoadingStatus: document.getElementById('editorLoadingStatus'),
      editorSkeleton: document.getElementById('editorSkeleton'),
      emptyStage: document.getElementById('emptyStage'),
      btnEmptyNew: document.getElementById('btnEmptyNew'),
      docContainer: document.getElementById('docContainer'),
      coverBanner: document.getElementById('coverBanner'),
      btnChangeCover: document.getElementById('btnChangeCover'),
      btnRemoveCover: document.getElementById('btnRemoveCover'),
      btnToggleCover: document.getElementById('btnToggleCover'),
      btnAddTagTrigger: document.getElementById('btnAddTagTrigger'),
      titleInput: document.getElementById('editorTitle'),
      tagsContainer: document.getElementById('tagsContainer'),
      docUpdatedLine: document.getElementById('docUpdatedLine'),
      editorBody: document.getElementById('editorBody'),
      backlinksSection: document.getElementById('backlinksSection'),
      backlinksList: document.getElementById('backlinksList'),
      inspectorBackdrop: document.getElementById('inspectorBackdrop'),
      inspectorPanel: document.getElementById('inspectorPanel'),
      btnCloseInspector: document.getElementById('btnCloseInspector'),
      inspectorSwatches: document.getElementById('inspectorSwatches'),
      inspStateLabel: document.getElementById('inspStateLabel'),
      btnInspPin: document.getElementById('btnInspPin'),
      btnInspArchive: document.getElementById('btnInspArchive'),
      inspBacklinks: document.getElementById('inspBacklinks'),
      miniGraphCanvas: document.getElementById('miniGraphCanvas'),
      btnInspOpenGraph: document.getElementById('btnInspOpenGraph'),
      drawerTypeRow: document.getElementById('drawerTypeRow'),
      statWords: document.getElementById('statWords'),
      statRead: document.getElementById('statRead'),
      tasksView: document.getElementById('tasksView'),
      btnToggleDoneTasks: document.getElementById('btnToggleDoneTasks'),
      tasksList: document.getElementById('tasksList'),
      graphView: document.getElementById('graphView'),
      graphCanvas: document.getElementById('graphCanvas'),
      fileInputImage: document.getElementById('fileInputImage'),
      fileImportMD: document.getElementById('fileImportMD'),
      selectionBar: document.getElementById('selectionBar'),
      contextMenu: document.getElementById('contextMenu'),
      slashMenu: document.getElementById('slashMenu'),
      wikiMenu: document.getElementById('wikiMenu'),
      btnExitZen: document.getElementById('btnExitZen'),
      toastHost: document.getElementById('toastHost'),
      settingsDialog: document.getElementById('settingsDialog'),
      btnCloseSettings: document.getElementById('btnCloseSettings'),
      settingsLoggedOut: document.getElementById('settingsLoggedOut'),
      settingsLoggedIn: document.getElementById('settingsLoggedIn'),
      btnSettingsSignIn: document.getElementById('btnSettingsSignIn'),
      btnSettingsSignOut: document.getElementById('btnSettingsSignOut'),
      btnForceSync: document.getElementById('btnForceSync'),
      settingsUserName: document.getElementById('settingsUserName'),
      settingsUserEmail: document.getElementById('settingsUserEmail'),
      trashDialog: document.getElementById('trashDialog'),
      btnCloseTrash: document.getElementById('btnCloseTrash'),
      btnEmptyTrash: document.getElementById('btnEmptyTrash'),
      trashEmpty: document.getElementById('trashEmpty'),
      trashList: document.getElementById('trashList'),
      confirmDialog: document.getElementById('confirmDialog'),
      confirmTitle: document.getElementById('confirmTitle'),
      confirmMsg: document.getElementById('confirmMsg'),
      confirmOk: document.getElementById('confirmOk'),
      inputDialog: document.getElementById('inputDialog'),
      inputTitle: document.getElementById('inputTitle'),
      inputField: document.getElementById('inputField'),
      inputOk: document.getElementById('inputOk'),
      btnOpenHistory: document.getElementById('btnOpenHistory'),
      historyDialog: document.getElementById('historyDialog'),
      btnCloseHistory: document.getElementById('btnCloseHistory'),
      historyEmpty: document.getElementById('historyEmpty'),
      historyList: document.getElementById('historyList'),
      btnDeleteAccount: document.getElementById('btnDeleteAccount'),
      cardsSort: document.getElementById('cardsSort'),
      cardsCountLabel: document.getElementById('cardsCountLabel'),
      btnUndo: document.getElementById('btnUndo'),
      btnRedo: document.getElementById('btnRedo'),
      graphFilters: document.getElementById('graphFilters')
    };

    this.dom.btnCollapseSidebar.addEventListener('click', () => this.toggleSidebar());
    this.dom.btnToggleSidebar.addEventListener('click', () => this.toggleSidebar());
    this.dom.mobileBackdrop.addEventListener('click', () => this.closeMobileSidebar());

    this.dom.globalSearch.addEventListener('input', () => {
      this.searchQuery = this.dom.globalSearch.value.trim();
      this.dom.btnClearSearch.hidden = !this.searchQuery;
      this.renderNotesList(this.getLiveNotes());
      if (this.currentView === 'cards') this.renderCards();
      else if (this.currentView === 'table') this.renderTableViewHost();
      else if (this.currentView === 'kanban') this.renderKanbanViewHost();
    });
    this.dom.btnClearSearch.addEventListener('click', () => {
      this.dom.globalSearch.value = '';
      this.searchQuery = '';
      this.dom.btnClearSearch.hidden = true;
      this.renderNotesList(this.getLiveNotes());
      if (this.currentView === 'cards') this.renderCards();
      else if (this.currentView === 'table') this.renderTableViewHost();
      else if (this.currentView === 'kanban') this.renderKanbanViewHost();
      this.dom.globalSearch.focus();
    });

    this.dom.breadcrumbRoot.addEventListener('click', () => this.switchView('cards'));

    this.dom.navAll.addEventListener('click', () => {
      this.sidebarScope = 'all';
      this.selectedTag = null;
      this.renderSidebar();
      this.switchView('cards');
      if (window.innerWidth <= 860) this.closeMobileSidebar();
    });
    this.dom.navToday.addEventListener('click', () => this.openTodayNote());
    this.dom.navTasks.addEventListener('click', () => {
      this.sidebarScope = 'tasks';
      this.switchView('tasks');
      if (window.innerWidth <= 860) this.closeMobileSidebar();
    });
    const navViewClick = (el, viewName) => {
      el.addEventListener('click', () => {
        this.sidebarScope = 'all';
        this.switchView(viewName);
        if (window.innerWidth <= 860) this.closeMobileSidebar();
      });
    };
    navViewClick(this.dom.navTable, 'table');
    navViewClick(this.dom.navKanban, 'kanban');
    navViewClick(this.dom.navCalendar, 'calendar');
    navViewClick(this.dom.navProgress, 'progress');
    navViewClick(this.dom.navQueries, 'queries');
    navViewClick(this.dom.navCanvas, 'canvas');
    navViewClick(this.dom.navAutomations, 'automations');
    this.dom.btnCaptureVoice.addEventListener('click', () => this.toggleVoiceDictation('capture'));
    this.dom.btnVoiceDictate.addEventListener('click', () => this.toggleVoiceDictation('editor'));
    this.dom.btnAttachOcr.addEventListener('click', () => this.dom.fileInputAttachOcr.click());
    this.dom.fileInputAttachOcr.addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      if (f) this.handleAttachOcrFile(f);
      e.target.value = '';
    });
    this.dom.setSttEngine.value = getSttEngine();
    this.dom.setOcrEndpoint.value = getOcrEndpoint();
    this.dom.setR2Endpoint.value = getR2Endpoint();
    this.dom.setSttEngine.addEventListener('change', () => setSttEngine(this.dom.setSttEngine.value));
    this.dom.setOcrEndpoint.addEventListener('change', () => setOcrEndpoint(this.dom.setOcrEndpoint.value));
    this.dom.setR2Endpoint.addEventListener('change', () => setR2Endpoint(this.dom.setR2Endpoint.value));
    this.refreshAttachmentsIndex();
    this.dom.btnOpenTemplates.addEventListener('click', () => {
      if (window.innerWidth <= 860) this.closeMobileSidebar();
      this.openTemplatesDialog();
    });
    this.dom.btnCaptureTemplate.addEventListener('click', () => this.openTemplatesDialog());
    this.dom.btnCloseTemplates.addEventListener('click', () => this.dom.templatesDialog.close());
    this.dom.btnNewTemplate.addEventListener('click', () => {
      this.dom.templatesDialog.close();
      this.createNoteWithMeta({ title: 'Nueva plantilla', isTemplate: true, content: '## Sección\n- [ ] Tarea' });
      this.showToast('Editando plantilla');
    });
    this.dom.btnSaveAsTemplate.addEventListener('click', () => {
      if (this.activeNoteId) this.saveNoteAsTemplate(this.activeNoteId);
    });
    this.dom.inspStatusSelect.addEventListener('change', () => {
      if (this.activeNoteId) this.patchNoteMeta(this.activeNoteId, { status: this.dom.inspStatusSelect.value });
    });
    this.dom.inspPrioritySelect.addEventListener('change', () => {
      if (this.activeNoteId) this.patchNoteMeta(this.activeNoteId, { priority: this.dom.inspPrioritySelect.value });
    });
    this.dom.inspDueDateInput.addEventListener('change', () => {
      if (this.activeNoteId) this.patchNoteMeta(this.activeNoteId, { dueDate: this.dom.inspDueDateInput.value || null });
    });
    this.dom.navArchive.addEventListener('click', () => {
      this.sidebarScope = 'archive';
      this.selectedTag = null;
      this.renderSidebar();
      this.switchView('cards');
      if (window.innerWidth <= 860) this.closeMobileSidebar();
    });

    this.dom.btnAddTagSidebar.addEventListener('click', async () => {
      const raw = await this.showInputDialog('Nueva etiqueta', 'trabajo/backend', '', 'Crear');
      const tag = normalizeTag(raw || '');
      if (!tag) return;
      this.createNewNote('Sin título', tag);
    });
    this.dom.btnNewNoteSidebar.addEventListener('click', () => this.createNewNote());
    this.dom.btnTopNewNote.addEventListener('click', () => this.createNewNote());
    this.dom.btnEmptyNew.addEventListener('click', () => this.createNewNote());

    this.dom.btnOpenCapture.addEventListener('click', () => this.openCapture('note'));
    this.dom.btnCaptureNote.addEventListener('click', () => this.openCapture('note'));
    this.dom.btnCaptureChecklist.addEventListener('click', () => this.openCapture('checklist'));
    this.dom.btnCaptureCancel.addEventListener('click', () => this.closeCapture());
    this.dom.captureForm.addEventListener('submit', (e) => {
      e.preventDefault();
      this.submitCapture();
    });
    this.dom.captureForm.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); this.closeCapture(); }
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); this.submitCapture(); }
    });

    this.dom.editorQuickForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = this.dom.editorQuickInput.value.trim();
      if (!val) return;
      this.dom.editorQuickInput.value = '';
      this.createNewNote(val);
    });

    this.dom.tabCards.addEventListener('click', () => {
      if (this.sidebarScope === 'tasks') this.sidebarScope = 'all';
      this.switchView('cards');
    });
    this.dom.tabEditor.addEventListener('click', () => {
      if (this.sidebarScope === 'tasks') this.sidebarScope = 'all';
      this.switchView('editor');
    });
    this.dom.btnOpenGraph.addEventListener('click', () => {
      this.switchView(this.currentView === 'graph' ? 'cards' : 'graph');
    });

    this.dom.btnToggleInspector.addEventListener('click', () => this.toggleInspector());
    this.dom.btnCloseInspector.addEventListener('click', () => this.toggleInspector());
    this.dom.inspectorBackdrop.addEventListener('click', () => {
      this.inspectorOpen = false;
      this.updateInspectorVisibility();
    });
    this.dom.btnInspPin.addEventListener('click', () => {
      if (this.activeNoteId) this.togglePin(this.activeNoteId);
    });
    this.dom.btnInspArchive.addEventListener('click', () => {
      if (this.activeNoteId) this.toggleArchive(this.activeNoteId);
    });
    this.dom.btnInspOpenGraph.addEventListener('click', () => this.switchView('graph'));
    document.getElementById('btnDeleteCurrent').addEventListener('click', () => {
      if (this.activeNoteId) this.moveToTrash(this.activeNoteId);
    });
    this.dom.btnOpenHistory.addEventListener('click', () => this.openHistoryDialog());
    this.dom.btnCloseHistory.addEventListener('click', () => this.dom.historyDialog.close());
    this.dom.btnDeleteAccount.addEventListener('click', () => this.deleteAccountAndData());
    this.dom.cardsSort.addEventListener('change', () => {
      this.sortMode = this.dom.cardsSort.value || 'updated';
      if (this.currentView === 'cards') this.renderCards();
      this.renderNotesList(this.getLiveNotes());
    });
    this.dom.btnUndo.addEventListener('click', () => this.performUndo());
    this.dom.btnRedo.addEventListener('click', () => this.performRedo());
    this.dom.editorBody.addEventListener('keydown', (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey && this.undoStack.canUndo(this.activeNoteId)) {
        e.preventDefault();
        this.performUndo();
      } else if ((k === 'y' || (k === 'z' && e.shiftKey)) && this.undoStack.canRedo(this.activeNoteId)) {
        e.preventDefault();
        this.performRedo();
      }
    });

    this.dom.drawerTypeRow.querySelectorAll('.seg-btn').forEach(b => {
      b.addEventListener('click', () => this.setNoteType(b.getAttribute('data-type')));
    });

    this.dom.btnToggleDoneTasks.addEventListener('click', () => {
      this.showCompletedTasks = !this.showCompletedTasks;
      this.dom.btnToggleDoneTasks.setAttribute('aria-pressed', String(this.showCompletedTasks));
      this.dom.btnToggleDoneTasks.textContent = this.showCompletedTasks ? 'Ocultar completadas' : 'Mostrar completadas';
      this.renderTasksView();
    });

    this.dom.btnToggleCover.addEventListener('click', () => this.toggleCover());
    this.dom.btnChangeCover.addEventListener('click', () => this.changeCover());
    this.dom.btnRemoveCover.addEventListener('click', () => this.toggleCover());
    this.dom.btnAddTagTrigger.addEventListener('click', () => this.promptAddTag());

    document.getElementById('mobNewNote').addEventListener('click', () => this.createNewNote());
    document.getElementById('mobInsertImage').addEventListener('click', () => this.dom.fileInputImage.click());
    document.querySelectorAll('.mob-btn[data-format]').forEach(b => {
      b.addEventListener('click', () => {
        if (this.currentView !== 'editor') this.switchView('editor');
        this.applyFormat(b.getAttribute('data-format'));
      });
    });

    this.dom.titleInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); this.dom.editorBody.focus(); }
    });
    this.dom.titleInput.addEventListener('paste', (e) => {
      e.preventDefault();
      document.execCommand('insertText', false, (e.clipboardData?.getData('text/plain') || '').replace(/\r?\n/g, ' '));
    });
    this.dom.titleInput.addEventListener('input', () => this.onNoteChanged());
    this.dom.editorBody.addEventListener('input', () => {
      this.attachTaskListeners();
      this.onNoteChanged();
    });
    this.dom.editorBody.addEventListener('click', (e) => {
      const wl = e.target.closest('a.wiki-link');
      if (wl) {
        e.preventDefault();
        const t = wl.getAttribute('data-title');
        const found = this.getLiveNotes().find(n => (n.title || '').trim().toLowerCase() === (t || '').trim().toLowerCase());
        if (found) { this.openNoteInEditor(found.id); return; }
        this.showConfirm('Nota nueva', `¿Crear "${t}"?`, 'Crear').then(ok => {
          if (!ok) return;
          const src = this.notes.find(n => n.id === this.activeNoteId)?.title || '';
          const n = { id: `note_${Date.now()}`, title: t, type: 'idea', color: 'graphite', cover: null, isPinned: false, isArchived: false, tags: [], content: src ? `Vinculada desde [[${src}]]` : '', updatedAt: new Date().toISOString() };
          this.notes.unshift(n);
          this.saveLocalCache();
          firebaseSync.saveNote(n, this.getWorkspaceId());
          this.renderSidebar();
          this.openNoteInEditor(n.id);
        });
        return;
      }
      const ext = e.target.closest('a.editor-link');
      if (ext && ext.href) {
        e.preventDefault();
        window.open(ext.href, '_blank', 'noopener,noreferrer');
      }
    });
    this.dom.editorBody.addEventListener('paste', (e) => {
      for (const item of e.clipboardData?.items || []) {
        if (item.type?.startsWith('image/')) {
          e.preventDefault();
          const f = item.getAsFile();
          if (f) this.processImageFile(f);
          return;
        }
      }
      // Pegar solo texto plano evita inyección de HTML/scripts externos
      e.preventDefault();
      const plain = e.clipboardData?.getData('text/plain') || '';
      document.execCommand('insertText', false, plain);
    });

    this.dom.fileInputImage.addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      if (f) this.processImageFile(f);
      e.target.value = '';
    });
    this.dom.fileImportMD.addEventListener('change', (e) => {
      this.importMarkdownFiles(e.target.files);
      e.target.value = '';
    });

    // Overflow popover actions
    const closeOv = () => this.hidePopover(this.dom.overflowPopover);
    document.getElementById('btnOvSettings').addEventListener('click', () => { closeOv(); this.dom.settingsDialog.showModal(); });
    document.getElementById('btnOvSaveTemplate').addEventListener('click', () => { closeOv(); if (this.activeNoteId) this.saveNoteAsTemplate(this.activeNoteId); });
    document.getElementById('btnOvShare').addEventListener('click', () => { closeOv(); this.openShareDialog(); });
    document.getElementById('btnOvZen').addEventListener('click', () => {
      closeOv();
      this.isZenMode = true;
      document.body.classList.add('zen-mode');
      this.switchView('editor');
      this.dom.editorBody.focus();
    });
    document.getElementById('btnOvExportMD').addEventListener('click', () => { closeOv(); if (this.activeNoteId) this.exportNote(this.activeNoteId, 'md'); });
    document.getElementById('btnOvExportAllMD').addEventListener('click', () => { closeOv(); this.exportAllMarkdown(); });
    document.getElementById('btnOvExportHTML').addEventListener('click', () => { closeOv(); if (this.activeNoteId) this.exportNote(this.activeNoteId, 'html'); });
    document.getElementById('btnOvExportJSON').addEventListener('click', () => { closeOv(); this.exportJSON(); });
    document.getElementById('btnOvImportMD').addEventListener('click', () => { closeOv(); this.dom.fileImportMD.click(); });
    document.getElementById('btnOvPrint').addEventListener('click', () => {
      closeOv();
      if (this.currentView !== 'editor') this.switchView('editor');
      setTimeout(() => window.print(), 60);
    });

    // Fallback para popover si el navegador no implementa popovertarget
    if (!Object.hasOwn(HTMLElement.prototype, 'popover')) {
      this.dom.btnOverflow.addEventListener('click', (e) => {
        e.stopPropagation();
        this.dom.overflowPopover.classList.toggle(':popover-open');
        const r = this.dom.btnOverflow.getBoundingClientRect();
        this.dom.overflowPopover.style.top = `${r.bottom + 6}px`;
        this.dom.overflowPopover.style.right = `${Math.max(8, window.innerWidth - r.right)}px`;
      });
    }

    this.dom.btnOpenShare.addEventListener('click', () => this.openShareDialog());
    this.dom.btnCloseShare.addEventListener('click', () => this.dom.shareDialog.close());
    this.dom.btnCreateShareLink.addEventListener('click', async () => {
      const note = this.notes.find(n => n.id === this.shareTargetNoteId && !n.isDeleted);
      if (!note) return;
      const role = this.dom.shareRoleSel.value;
      const days = Number(this.dom.shareExpirySel.value || 0);
      const res = await createEncryptedShare({
        note,
        role,
        expiresDays: days,
        ownerId: this.getWorkspaceId(),
        saveRemote: (rec) => firebaseSync.saveShareDoc(rec)
      });
      this.dom.shareCreatedUrl.value = res.url;
      this.dom.shareOpenPreview.href = res.url;
      this.dom.shareCreatedBox.hidden = false;
      this.renderActiveSharesList(note.id);
      this.showToast(role === 'editor' ? 'Enlace de editor cifrado creado' : 'Enlace de solo lectura creado');
    });
    this.dom.btnCopyShareUrl.addEventListener('click', () => {
      navigator.clipboard?.writeText(this.dom.shareCreatedUrl.value).catch(() => {});
      this.showToast('Enlace copiado');
    });

    this.dom.btnEnableE2EE.addEventListener('click', () => {
      this.dom.e2eeSetupForm.reset();
      this.dom.e2eeRecoveryBox.hidden = true;
      this.dom.e2eeSetupDialog.showModal();
    });
    this.dom.btnCancelE2EE.addEventListener('click', () => this.dom.e2eeSetupDialog.close());
    this.dom.btnDownloadRecovery.addEventListener('click', () => {
      this.downloadBlob(`Clave de recuperación Cynthia E2EE:\n${this.dom.e2eeRecoveryCode.value}\n`, 'text/plain;charset=utf-8', 'cynthia-recuperacion-e2ee.txt');
    });
    this.dom.e2eeSetupForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const p1 = this.dom.e2eePassInput.value;
      const p2 = this.dom.e2eePassConfirm.value;
      if (p1 !== p2) {
        this.showToast('Las frases no coinciden');
        return;
      }
      const { dek, recoveryCode, meta } = await createVaultBundle(p1);
      this.vaultDek = dek;
      this.vaultMeta = meta;
      firebaseSync.setNoteEncryptor((n) => encryptNoteForStorage(n, this.vaultDek));
      localStorage.setItem(this.getVaultMetaKey(), JSON.stringify(meta));
      if (this.currentUser) firebaseSync.saveVaultMeta(this.getWorkspaceId(), meta).catch(() => {});
      await this.saveLocalCacheEncrypted();
      if (this.currentUser) {
        const encNotes = await Promise.all(this.notes.map(n => encryptNoteForStorage(n, dek)));
        firebaseSync.uploadNotesBatch(encNotes, this.getWorkspaceId()).catch(() => {});
      }
      this.dom.e2eeRecoveryCode.value = recoveryCode;
      this.dom.e2eeRecoveryBox.hidden = false;
      this.syncE2EEUI();
      this.showToast('Bóveda cifrada activada (guarda tu clave de recuperación)');
    });
    this.dom.btnLockVault.addEventListener('click', () => {
      this.vaultDek = null;
      firebaseSync.setNoteEncryptor(null);
      this.syncE2EEUI();
      this.dom.settingsDialog.close();
      this.dom.unlockErrorMsg.hidden = true;
      this.dom.unlockSecretInput.value = '';
      this.dom.vaultUnlockDialog.showModal();
    });
    this.dom.btnDisableE2EE.addEventListener('click', async () => {
      const ok = await this.showConfirm('Desactivar cifrado', 'Las notas volverán a guardarse sin cifrado E2EE en este espacio.', 'Desactivar');
      if (!ok) return;
      this.vaultDek = null;
      this.vaultMeta = null;
      localStorage.removeItem(this.getVaultMetaKey());
      this.saveLocalCache();
      this.syncE2EEUI();
      this.showToast('Cifrado desactivado');
    });
    this.dom.vaultUnlockForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const secret = this.dom.unlockSecretInput.value.trim();
      const meta = this.vaultMeta || this.loadVaultMetaLocal();
      let dek = null;
      try {
        dek = await unlockVaultWithPassphrase(meta, secret);
      } catch {
        try {
          dek = await unlockVaultWithRecovery(meta, secret);
        } catch {
          this.dom.unlockErrorMsg.textContent = 'Frase o clave de recuperación incorrecta.';
          this.dom.unlockErrorMsg.hidden = false;
          return;
        }
      }
      this.vaultDek = dek;
      firebaseSync.setNoteEncryptor((n) => encryptNoteForStorage(n, this.vaultDek));
      this.notes = await Promise.all(this.notes.map(n => n.enc ? decryptNoteFromStorage(n, dek) : n));
      this.dom.vaultUnlockDialog.close();
      this.syncE2EEUI();
      this.renderAll();
      this.showToast('Bóveda desbloqueada');
    });

    this.dom.btnOpenSettings.addEventListener('click', () => { this.syncE2EEUI(); this.dom.settingsDialog.showModal(); });
    this.dom.btnCloseSettings.addEventListener('click', () => this.dom.settingsDialog.close());
    document.querySelectorAll('[data-theme].seg-btn').forEach(b => b.addEventListener('click', () => this.setTheme(b.getAttribute('data-theme'))));
    document.querySelectorAll('[data-font].seg-btn').forEach(b => b.addEventListener('click', () => this.setFont(b.getAttribute('data-font'))));
    document.querySelectorAll('[data-size].seg-btn').forEach(b => b.addEventListener('click', () => this.setSize(b.getAttribute('data-size'))));

    const signIn = async () => {
      try {
        await firebaseSync.signInWithGoogle();
        this.showToast('Sesión iniciada');
      } catch (err) {
        this.showToast(err.code === 'auth/popup-blocked' ? 'Ventana emergente bloqueada' : err.code === 'auth/popup-closed-by-user' ? 'Cancelado' : 'Error al iniciar sesión');
      }
    };
    const signOut = async () => {
      this.setWorkspaceLoading(true);
      await firebaseSync.signOutUser();
      this.showToast('Sesión cerrada');
    };
    this.dom.btnGoogleSignIn.addEventListener('click', signIn);
    this.dom.btnSettingsSignIn.addEventListener('click', signIn);
    this.dom.btnSignOut.addEventListener('click', signOut);
    this.dom.btnSettingsSignOut.addEventListener('click', signOut);
    this.dom.btnForceSync.addEventListener('click', async () => {
      if (!this.currentUser) return;
      await firebaseSync.flushPendingSaves();
      const res = await firebaseSync.uploadNotesBatch(this.notes, this.getWorkspaceId());
      this.showToast(res?.success ? 'Sincronizado' : 'Sin conexión');
    });

    this.dom.btnOpenTrash.addEventListener('click', () => this.openTrash());
    this.dom.btnCloseTrash.addEventListener('click', () => this.dom.trashDialog.close());
    this.dom.btnEmptyTrash.addEventListener('click', () => this.emptyTrash());

    this.dom.btnExitZen.addEventListener('click', () => {
      this.isZenMode = false;
      document.body.classList.remove('zen-mode');
    });

    document.getElementById('btnGraphZoomIn').addEventListener('click', () => this.graph?.zoomIn());
    document.getElementById('btnGraphZoomOut').addEventListener('click', () => this.graph?.zoomOut());
    document.getElementById('btnGraphReset').addEventListener('click', () => this.graph?.resetView());
    document.getElementById('btnGraphExportPNG').addEventListener('click', () => {
      if (this.graph) {
        this.graph.exportPNG();
        this.showToast('Imagen PNG exportada');
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (this.isZenMode) { this.isZenMode = false; document.body.classList.remove('zen-mode'); }
        if (this.inspectorOpen && window.innerWidth <= 1080) { this.inspectorOpen = false; this.updateInspectorVisibility(); }
        if (this.dom.sidebar.classList.contains('open')) this.closeMobileSidebar();
      }
    });

    let prevWide = window.innerWidth > 1080;
    window.addEventListener('resize', () => {
      const nowWide = window.innerWidth > 1080;
      if (prevWide && !nowWide && this.inspectorOpen) {
        this.inspectorOpen = false;
      }
      prevWide = nowWide;
      this.updateInspectorVisibility();
    });

    let resizing = false;
    this.dom.sidebarResizer.addEventListener('mousedown', (e) => {
      if (window.innerWidth <= 860) return;
      e.preventDefault();
      resizing = true;
      this.dom.sidebarResizer.classList.add('dragging');
      document.body.classList.add('resizing-sidebar');
    });
    window.addEventListener('mousemove', (e) => {
      if (!resizing) return;
      this.dom.sidebar.style.width = `${Math.max(210, Math.min(420, e.clientX))}px`;
    });
    window.addEventListener('mouseup', () => {
      if (!resizing) return;
      resizing = false;
      this.dom.sidebarResizer.classList.remove('dragging');
      document.body.classList.remove('resizing-sidebar');
      localStorage.setItem(SIDEBAR_W_KEY, String(parseInt(this.dom.sidebar.style.width, 10)));
    });
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.app = new MemoraApp();
});

window.addEventListener('error', () => {
  if (window.app) window.app.showToast('Ocurrió un error inesperado');
});

window.addEventListener('unhandledrejection', () => {
  if (window.app) window.app.showToast('Error de conexión o proceso');
});
