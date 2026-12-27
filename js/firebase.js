import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  signOut,
  deleteUser,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  collection,
  doc,
  query,
  where,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  onSnapshot
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import {
  LOCAL_WORKSPACE_ID,
  MAX_NOTE_BYTES,
  estimateNoteBytes,
  sortNotesByUpdated,
  normalizeNoteColor,
  normalizeStatus,
  normalizePriority,
  normalizeDueDate,
  computeSyncCursor
} from './core.js?v=3.7.0';

export const DEFAULT_WORKSPACE_ID = LOCAL_WORKSPACE_ID;

export const firebaseConfig = {
  apiKey: "AIzaSyAS6PUqQRVvwrYaaVvzOGBgxgUlyFLIbCI",
  authDomain: "cuentas-951a9.firebaseapp.com",
  projectId: "cuentas-951a9",
  storageBucket: "cuentas-951a9.firebasestorage.app",
  messagingSenderId: "567396574781",
  appId: "1:567396574781:web:e994621ee3c9d240baac54"
};

class FirestoreSyncManager {
  constructor() {
    this.app = null;
    this.auth = null;
    this.db = null;
    this.currentUser = undefined;
    this.authResolved = false;
    this.authReadyPromise = new Promise((resolve) => {
      this._resolveAuthReady = resolve;
    });
    this.syncStatusCallback = null;
    this.authStatusCallback = null;
    this.saveTimeouts = new Map();
    this.pendingNotes = new Map();
    this.snapshotUnsub = null;

    this.init();
  }

  init() {
    try {
      this.app = initializeApp(firebaseConfig);
      this.auth = getAuth(this.app);

      try {
        this.db = initializeFirestore(this.app, {
          localCache: persistentLocalCache({
            tabManager: persistentMultipleTabManager()
          })
        });
      } catch (e) {
        this.db = getFirestore(this.app);
      }

      window.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') this.flushPendingSaves();
      });
      window.addEventListener('pagehide', () => this.flushPendingSaves());
      window.addEventListener('beforeunload', () => this.flushPendingSaves());

      window.addEventListener('online', () => {
        if (this.currentUser) {
          this.flushPendingSaves();
          this.updateStatus('synced', 'Guardado');
        } else {
          this.updateStatus('local', 'Local');
        }
      });

      window.addEventListener('offline', () => {
        this.updateStatus('offline', 'Offline');
      });

      onAuthStateChanged(this.auth, (user) => {
        this.currentUser = user || null;
        const firstResolve = !this.authResolved;
        this.authResolved = true;
        if (this._resolveAuthReady) {
          this._resolveAuthReady(this.currentUser);
          this._resolveAuthReady = null;
        }
        if (!firstResolve && this.authStatusCallback) {
          this.authStatusCallback(this.currentUser);
        }
      });
    } catch (e) {
      this.authResolved = true;
      this.currentUser = null;
      if (this._resolveAuthReady) {
        this._resolveAuthReady(null);
        this._resolveAuthReady = null;
      }
      this.updateStatus('local', 'Local');
    }
  }

  waitForAuthReady() {
    if (this.authResolved) return Promise.resolve(this.currentUser);
    return this.authReadyPromise;
  }

  getActiveWorkspaceId() {
    return this.currentUser?.uid || LOCAL_WORKSPACE_ID;
  }

  onStatusChange(cb) {
    this.syncStatusCallback = cb;
  }

  onAuthStateChange(cb, { emitCurrent = false } = {}) {
    this.authStatusCallback = cb;
    if (emitCurrent && this.authResolved && cb) {
      cb(this.currentUser);
    }
  }

  updateStatus(status, text) {
    if (this.syncStatusCallback) {
      this.syncStatusCallback(status, text);
    }
  }

  userNotesCollection(uid) {
    return collection(this.db, 'users', uid, 'notes');
  }

  noteDocRef(uid, noteId) {
    return doc(this.db, 'users', uid, 'notes', String(noteId));
  }

  toFirestoreDoc(note) {
    if (note.enc && note.ciphertext && note.iv) {
      const allowedTypes = ['idea', 'project', 'research', 'meeting', 'journal'];
      return {
        id: String(note.id).slice(0, 128),
        type: allowedTypes.includes(note.type) ? note.type : 'idea',
        color: normalizeNoteColor(note.color),
        cover: note.cover || null,
        isPinned: !!(note.isPinned || note.pinned),
        isArchived: !!note.isArchived,
        isDeleted: !!note.isDeleted,
        isTemplate: !!note.isTemplate,
        deletedAt: note.deletedAt || null,
        updatedAt: note.updatedAt || new Date().toISOString(),
        enc: true,
        iv: String(note.iv),
        ciphertext: String(note.ciphertext),
        v: Number(note.v || 1)
      };
    }
    let cleanTitle = String(note.title || '').trim();
    if (!cleanTitle && note.content) {
      const firstLine = String(note.content)
        .split('\n')
        .map(l => l.replace(/^[#*>\-\s]+/, '').trim())
        .find(l => l.length > 0 && !l.startsWith('![') && !l.startsWith('```'));
      if (firstLine) cleanTitle = firstLine.slice(0, 65);
    }
    const allowedTypes = ['idea', 'project', 'research', 'meeting', 'journal'];
    const safeType = allowedTypes.includes(note.type) ? note.type : 'idea';
    const safeTags = Array.isArray(note.tags)
      ? note.tags.map(t => String(t).trim()).filter(Boolean).slice(0, 20)
      : [];
    return {
      id: String(note.id).slice(0, 128),
      title: (cleanTitle || 'Sin título').slice(0, 200),
      titleColor: String(note.titleColor || '').slice(0, 32),
      content: String(note.content || ''),
      tags: safeTags,
      type: safeType,
      color: normalizeNoteColor(note.color),
      cover: note.cover || null,
      isPinned: !!(note.isPinned || note.pinned),
      isArchived: !!note.isArchived,
      isDeleted: !!note.isDeleted,
      deletedAt: note.deletedAt || null,
      status: normalizeStatus(note.status),
      priority: normalizePriority(note.priority),
      dueDate: normalizeDueDate(note.dueDate),
      isTemplate: !!note.isTemplate,
      updatedAt: note.updatedAt || new Date().toISOString()
    };
  }

  fromFirestoreDoc(id, data = {}) {
    if (data.enc && data.ciphertext && data.iv) {
      return {
        id: data.id || id,
        title: 'Nota cifrada',
        content: '',
        tags: [],
        type: data.type || 'idea',
        color: normalizeNoteColor(data.color),
        cover: data.cover || null,
        isPinned: !!data.isPinned,
        pinned: !!data.isPinned,
        isArchived: !!data.isArchived,
        isDeleted: !!data.isDeleted,
        isTemplate: !!data.isTemplate,
        deletedAt: data.deletedAt || null,
        updatedAt: data.updatedAt || new Date().toISOString(),
        enc: true,
        iv: data.iv,
        ciphertext: data.ciphertext,
        v: data.v || 1
      };
    }
    return {
      id: data.id || id,
      title: data.title || 'Sin título',
      titleColor: data.titleColor || '',
      content: data.content || '',
      tags: Array.isArray(data.tags) ? data.tags : [],
      type: data.type || 'idea',
      color: normalizeNoteColor(data.color),
      cover: data.cover || null,
      isPinned: !!data.isPinned,
      pinned: !!data.isPinned,
      isArchived: !!data.isArchived,
      isDeleted: !!data.isDeleted,
      deletedAt: data.deletedAt || null,
      status: normalizeStatus(data.status),
      priority: normalizePriority(data.priority),
      dueDate: normalizeDueDate(data.dueDate),
      isTemplate: !!data.isTemplate,
      updatedAt: data.updatedAt || new Date().toISOString()
    };
  }

  async signInWithGoogle() {
    if (!this.auth) throw new Error('Autenticación no disponible');
    await this.flushPendingSaves();
    this.updateStatus('syncing', 'Conectando...');
    const provider = new GoogleAuthProvider();
    provider.addScope('profile');
    provider.addScope('email');
    provider.setCustomParameters({ prompt: 'select_account' });
    const result = await signInWithPopup(this.auth, provider);
    this.currentUser = result.user;
    return this.currentUser;
  }

  async signOutUser() {
    if (!this.auth) return;
    await this.flushPendingSaves();
    this.stopLiveUpdates();
    await signOut(this.auth);
    this.currentUser = null;
  }

  stopLiveUpdates() {
    if (this.snapshotUnsub) {
      try { this.snapshotUnsub(); } catch (e) {}
      this.snapshotUnsub = null;
    }
  }

  // Carga incremental por cursor updatedAt para ahorrar lecturas en cuota gratuita
  async loadNotes(workspaceId = null, lastSyncIso = '') {
    const target = workspaceId || this.getActiveWorkspaceId();
    if (!target || target === LOCAL_WORKSPACE_ID || !this.db) {
      this.updateStatus(navigator.onLine ? 'local' : 'offline', navigator.onLine ? 'Local' : 'Offline');
      return { localOnly: true, notes: [], incremental: false };
    }

    try {
      this.updateStatus('syncing', 'Cargando...');
      const col = this.userNotesCollection(target);
      const q = lastSyncIso
        ? query(col, where('updatedAt', '>', lastSyncIso))
        : col;
      const snap = await getDocs(q);
      const notes = sortNotesByUpdated(snap.docs.map(d => this.fromFirestoreDoc(d.id, d.data())));
      const status = snap.metadata.fromCache && !navigator.onLine ? 'offline' : 'synced';
      this.updateStatus(status, status === 'offline' ? 'Offline' : 'Guardado');
      return {
        notes,
        fromCache: snap.metadata.fromCache,
        empty: snap.empty,
        incremental: !!lastSyncIso,
        cursor: computeSyncCursor(notes) || lastSyncIso
      };
    } catch (e) {
      this.updateStatus('offline', 'Offline');
      return null;
    }
  }

  // Escucha solo cambios posteriores al cursor en vez de releer toda la colección
  listenLiveUpdates(workspaceId, onUpdate, sinceIso = '') {
    this.stopLiveUpdates();
    if (!workspaceId || workspaceId === LOCAL_WORKSPACE_ID || !this.db || !onUpdate) {
      return () => {};
    }

    try {
      const col = this.userNotesCollection(workspaceId);
      const targetQuery = sinceIso
        ? query(col, where('updatedAt', '>', sinceIso))
        : col;

      this.snapshotUnsub = onSnapshot(
        targetQuery,
        { includeMetadataChanges: true },
        (snap) => {
          const changed = sortNotesByUpdated(snap.docs.map(d => this.fromFirestoreDoc(d.id, d.data())));
          if (snap.metadata.hasPendingWrites) {
            this.updateStatus('syncing', navigator.onLine ? 'Guardando...' : 'Offline');
          } else if (snap.metadata.fromCache && !navigator.onLine) {
            this.updateStatus('offline', 'Offline');
          } else {
            this.updateStatus('synced', 'Guardado');
          }
          onUpdate(changed, snap.metadata, !!sinceIso);
        },
        () => {
          this.updateStatus('offline', 'Offline');
        }
      );

      const active = this.snapshotUnsub;
      return () => {
        if (this.snapshotUnsub === active) {
          this.stopLiveUpdates();
        }
      };
    } catch (e) {
      return () => {};
    }
  }

  setNoteEncryptor(fn) {
    this.noteEncryptor = typeof fn === 'function' ? fn : null;
  }

  async saveNote(note, workspaceId = null) {
    if (!note || !note.id) return null;
    const target = workspaceId || this.getActiveWorkspaceId();

    const sizeBytes = estimateNoteBytes(note);
    if (sizeBytes > MAX_NOTE_BYTES) {
      this.updateStatus('offline', 'Límite 850 KB');
      return { error: 'too_large', bytes: sizeBytes };
    }

    if (this.saveTimeouts.has(note.id)) {
      clearTimeout(this.saveTimeouts.get(note.id));
      this.saveTimeouts.delete(note.id);
    }
    this.pendingNotes.delete(note.id);

    if (!target || target === LOCAL_WORKSPACE_ID || !this.db) {
      this.updateStatus('local', 'Local');
      return { localOnly: true };
    }

    try {
      this.updateStatus('syncing', navigator.onLine ? 'Guardando...' : 'Offline');
      const ready = this.noteEncryptor && !note.enc ? await this.noteEncryptor(note) : note;
      const payload = this.toFirestoreDoc(ready);
      await setDoc(this.noteDocRef(target, note.id), payload, { merge: true });
      this.updateStatus(navigator.onLine ? 'synced' : 'offline', navigator.onLine ? 'Guardado' : 'Offline');
      return { success: true };
    } catch (e) {
      this.updateStatus('offline', 'Offline');
      return null;
    }
  }

  saveNoteLive(note, workspaceId = null) {
    if (!note || !note.id) return;
    const target = workspaceId || this.getActiveWorkspaceId();
    if (!target || target === LOCAL_WORKSPACE_ID || !this.db) {
      this.updateStatus('local', 'Local');
      return;
    }

    if (estimateNoteBytes(note) > MAX_NOTE_BYTES) {
      this.updateStatus('offline', 'Límite 850 KB');
      return;
    }

    this.updateStatus('syncing', navigator.onLine ? 'Guardando...' : 'Offline');
    this.pendingNotes.set(note.id, { note: { ...note }, workspaceId: target });

    if (this.saveTimeouts.has(note.id)) {
      clearTimeout(this.saveTimeouts.get(note.id));
    }

    const timer = setTimeout(() => {
      this.saveTimeouts.delete(note.id);
      const item = this.pendingNotes.get(note.id);
      this.pendingNotes.delete(note.id);
      if (item) this.saveNote(item.note, item.workspaceId);
    }, 350);

    this.saveTimeouts.set(note.id, timer);
  }

  async flushPendingSaves() {
    if (this.pendingNotes.size === 0) return;
    const entries = Array.from(this.pendingNotes.entries());
    this.pendingNotes.clear();
    for (const timer of this.saveTimeouts.values()) clearTimeout(timer);
    this.saveTimeouts.clear();
    await Promise.all(entries.map(([, item]) => this.saveNote(item.note, item.workspaceId)));
  }

  async deleteNote(noteId, workspaceId = null) {
    if (!noteId) return null;
    const target = workspaceId || this.getActiveWorkspaceId();

    if (this.saveTimeouts.has(noteId)) {
      clearTimeout(this.saveTimeouts.get(noteId));
      this.saveTimeouts.delete(noteId);
    }
    this.pendingNotes.delete(noteId);

    if (!target || target === LOCAL_WORKSPACE_ID || !this.db) {
      this.updateStatus('local', 'Local');
      return { localOnly: true };
    }

    try {
      this.updateStatus('syncing', 'Eliminando...');
      await deleteDoc(this.noteDocRef(target, noteId));
      this.updateStatus(navigator.onLine ? 'synced' : 'offline', navigator.onLine ? 'Guardado' : 'Offline');
      return { success: true };
    } catch (e) {
      this.updateStatus('offline', 'Offline');
      return null;
    }
  }

  async uploadNotesBatch(notes, workspaceId = null) {
    if (!Array.isArray(notes) || notes.length === 0) return { success: true };
    const target = workspaceId || this.getActiveWorkspaceId();
    if (!target || target === LOCAL_WORKSPACE_ID || !this.db) {
      return { localOnly: true };
    }

    try {
      this.updateStatus('syncing', 'Sincronizando...');
      const valid = notes.filter(n => n && n.id && estimateNoteBytes(n) <= MAX_NOTE_BYTES);
      const chunkSize = 400;
      for (let i = 0; i < valid.length; i += chunkSize) {
        const batch = writeBatch(this.db);
        const slice = valid.slice(i, i + chunkSize);
        for (const note of slice) {
          const ready = this.noteEncryptor && !note.enc ? await this.noteEncryptor(note) : note;
          batch.set(this.noteDocRef(target, note.id), this.toFirestoreDoc(ready), { merge: true });
        }
        await batch.commit();
      }
      this.updateStatus(navigator.onLine ? 'synced' : 'offline', navigator.onLine ? 'Guardado' : 'Offline');
      return { success: true, skipped: notes.length - valid.length };
    } catch (e) {
      this.updateStatus('offline', 'Offline');
      return null;
    }
  }

  async deleteAllUserData(workspaceId = null) {
    const target = workspaceId || this.getActiveWorkspaceId();
    this.stopLiveUpdates();
    if (this.pendingNotes.size > 0) this.pendingNotes.clear();
    for (const timer of this.saveTimeouts.values()) clearTimeout(timer);
    this.saveTimeouts.clear();

    if (!target || target === LOCAL_WORKSPACE_ID || !this.db) {
      return { deletedDocs: 0, accountDeleted: false };
    }

    const snap = await getDocs(this.userNotesCollection(target));
    const docs = snap.docs;
    const chunkSize = 400;
    for (let i = 0; i < docs.length; i += chunkSize) {
      const batch = writeBatch(this.db);
      docs.slice(i, i + chunkSize).forEach(d => batch.delete(d.ref));
      await batch.commit();
    }

    let accountDeleted = false;
    let needsReauth = false;
    if (this.auth?.currentUser && this.auth.currentUser.uid === target) {
      try {
        await deleteUser(this.auth.currentUser);
        this.currentUser = null;
        accountDeleted = true;
      } catch (err) {
        if (err.code === 'auth/requires-recent-login') needsReauth = true;
        await signOut(this.auth);
        this.currentUser = null;
      }
    }
    return { deletedDocs: docs.length, accountDeleted, needsReauth };
  }

  async saveShareDoc(record) {
    if (!this.db || !record?.id) return null;
    await setDoc(doc(this.db, 'shares', String(record.id)), {
      ownerId: record.ownerId,
      role: record.role,
      revoked: !!record.revoked,
      expiresAt: record.expiresAt || null,
      iv: record.iv,
      ciphertext: record.ciphertext,
      revision: Number(record.revision || 1),
      updatedAt: record.updatedAt || new Date().toISOString()
    });
    return true;
  }

  async getShareDoc(shareId) {
    if (!this.db || !shareId) return null;
    const snap = await getDoc(doc(this.db, 'shares', String(shareId)));
    return snap.exists() ? { id: snap.id, ...snap.data() } : null;
  }

  async updateShareDoc(shareId, patch) {
    if (!this.db || !shareId) return null;
    await updateDoc(doc(this.db, 'shares', String(shareId)), patch);
    return true;
  }

  async revokeShareDoc(shareId) {
    if (!this.db || !shareId) return null;
    await updateDoc(doc(this.db, 'shares', String(shareId)), {
      revoked: true,
      updatedAt: new Date().toISOString()
    });
    return true;
  }

  listenShareDoc(shareId, cb) {
    if (!this.db || !shareId || !cb) return () => {};
    try {
      return onSnapshot(doc(this.db, 'shares', String(shareId)), (snap) => {
        if (snap.exists()) cb({ id: snap.id, ...snap.data() });
      }, () => {});
    } catch {
      return () => {};
    }
  }

  async saveVaultMeta(workspaceId, meta) {
    if (!this.db || !workspaceId || workspaceId === LOCAL_WORKSPACE_ID) return null;
    await setDoc(doc(this.db, 'users', workspaceId, 'vault', 'meta'), meta);
    return true;
  }

  async getVaultMeta(workspaceId) {
    if (!this.db || !workspaceId || workspaceId === LOCAL_WORKSPACE_ID) return null;
    const snap = await getDoc(doc(this.db, 'users', workspaceId, 'vault', 'meta'));
    return snap.exists() ? snap.data() : null;
  }
}

export const firebaseSync = new FirestoreSyncManager();
