import {
  parseShareLocation,
  loadEncryptedShare,
  updateEncryptedShare,
  getShareChannel
} from './collab.js?v=3.8.0';
import { decryptJSON } from './e2ee.js?v=3.8.0';
import { firebaseSync } from './firebase.js?v=3.8.0';

const shareSyncMsg = document.getElementById('shareSyncMsg');
const shareRoleLabel = document.getElementById('shareRoleLabel');
const btnSaveCopy = document.getElementById('btnSaveCopy');
const errorBox = document.getElementById('errorBox');
const errorTitle = document.getElementById('errorTitle');
const errorDesc = document.getElementById('errorDesc');
const shareSheet = document.getElementById('shareSheet');
const titleInput = document.getElementById('shareTitleInput');
const tagsHost = document.getElementById('shareTags');
const bodyReadonly = document.getElementById('shareBodyReadonly');
const bodyEditor = document.getElementById('shareBodyEditor');

let state = {
  shareId: '',
  key: null,
  role: 'viewer',
  revision: 1,
  isRemote: false,
  tags: [],
  saveTimer: null
};

function showError(title, msg) {
  shareSheet.hidden = true;
  shareRoleLabel.hidden = true;
  btnSaveCopy.hidden = true;
  shareSyncMsg.textContent = '';
  errorTitle.textContent = title;
  errorDesc.textContent = msg;
  errorBox.hidden = false;
}

function renderPlain(plain) {
  document.title = `${plain.title || 'Nota compartida'} — Cynthia`;
  titleInput.value = plain.title || 'Sin título';
  state.tags = Array.isArray(plain.tags) ? plain.tags : [];
  tagsHost.innerHTML = '';
  state.tags.forEach(t => {
    const s = document.createElement('span');
    s.className = 'tag-pill';
    s.textContent = `#${t}`;
    tagsHost.appendChild(s);
  });
  if (state.role === 'editor') {
    if (document.activeElement !== bodyEditor) {
      bodyEditor.value = plain.content || '';
    }
  } else {
    bodyReadonly.textContent = plain.content || '';
  }
}

async function persistEdit() {
  if (state.role !== 'editor' || !state.key) return;
  shareSyncMsg.textContent = 'Guardando cifrado…';
  try {
    const res = await updateEncryptedShare({
      shareId: state.shareId,
      key: state.key,
      prevRevision: state.revision,
      plainPayload: {
        title: titleInput.value,
        content: bodyEditor.value,
        tags: state.tags
      },
      updateRemote: state.isRemote ? (id, patch) => firebaseSync.updateShareDoc(id, patch) : null
    });
    state.revision = res.revision;
    shareSyncMsg.textContent = 'Sincronizado (cifrado)';
  } catch (err) {
    shareSyncMsg.textContent = err.message || 'Error al guardar';
  }
}

function scheduleEdit() {
  shareSyncMsg.textContent = 'Editando…';
  if (state.saveTimer) clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(persistEdit, 450);
}

async function init() {
  await firebaseSync.waitForAuthReady();
  const { shareId, keyB64 } = parseShareLocation(window.location);
  state.shareId = shareId;

  try {
    const loaded = await loadEncryptedShare({
      shareId,
      keyB64,
      fetchRemote: (id) => firebaseSync.getShareDoc(id)
    });
    state.key = loaded.key;
    state.role = loaded.record.role === 'editor' ? 'editor' : 'viewer';
    state.revision = Number(loaded.record.revision || 1);
    state.isRemote = !!loaded.record.ownerId && loaded.record.ownerId !== 'local';

    errorBox.hidden = true;
    shareSheet.hidden = false;
    shareRoleLabel.hidden = false;
    btnSaveCopy.hidden = false;

    if (state.role === 'editor') {
      shareRoleLabel.textContent = 'Editor en vivo';
      shareSyncMsg.textContent = 'Cifrado activo';
      titleInput.readOnly = false;
      bodyReadonly.hidden = true;
      bodyEditor.hidden = false;
      titleInput.addEventListener('input', scheduleEdit);
      bodyEditor.addEventListener('input', scheduleEdit);
    } else {
      shareRoleLabel.textContent = 'Solo lectura';
      shareSyncMsg.textContent = 'Cifrado extremo a extremo';
      titleInput.readOnly = true;
      bodyEditor.hidden = true;
      bodyReadonly.hidden = false;
    }

    renderPlain(loaded.plain);

    // Sincronización instantánea entre pestañas locales
    const ch = getShareChannel();
    if (ch) {
      ch.addEventListener('message', async (ev) => {
        const msg = ev.data || {};
        if (msg.shareId !== shareId) return;
        if (msg.type === 'revoked') {
          showError('Enlace revocado', 'El propietario revocó el acceso a esta nota.');
          return;
        }
        if (msg.type === 'updated' && msg.revision > state.revision) {
          try {
            const next = await decryptJSON({ iv: msg.iv, ciphertext: msg.ciphertext }, state.key);
            state.revision = msg.revision;
            renderPlain(next);
            shareSyncMsg.textContent = 'Actualizado en vivo';
          } catch {}
        }
      });
    }

    if (state.isRemote) {
      firebaseSync.listenShareDoc(shareId, async (remoteDoc) => {
        if (!remoteDoc) return;
        if (remoteDoc.revoked) {
          showError('Enlace revocado', 'El propietario revocó el acceso a esta nota.');
          return;
        }
        if (remoteDoc.revision > state.revision && remoteDoc.ciphertext) {
          try {
            const next = await decryptJSON({ iv: remoteDoc.iv, ciphertext: remoteDoc.ciphertext }, state.key);
            state.revision = remoteDoc.revision;
            renderPlain(next);
            shareSyncMsg.textContent = 'Actualizado en vivo';
          } catch {}
        }
      });
    }

    btnSaveCopy.addEventListener('click', () => {
      try {
        const raw = JSON.parse(localStorage.getItem('memora_guest_notes') || '[]');
        const list = Array.isArray(raw) ? raw : [];
        const copy = {
          id: `note_${Date.now()}`,
          title: `${titleInput.value || 'Nota'} (copia)`,
          type: 'idea',
          color: 'graphite',
          cover: null,
          isPinned: false,
          isArchived: false,
          isTemplate: false,
          status: 'todo',
          priority: 'medium',
          dueDate: null,
          tags: state.tags,
          content: state.role === 'editor' ? bodyEditor.value : bodyReadonly.textContent,
          updatedAt: new Date().toISOString()
        };
        list.unshift(copy);
        localStorage.setItem('memora_guest_notes', JSON.stringify(list));
        btnSaveCopy.textContent = 'Guardada';
        setTimeout(() => { btnSaveCopy.textContent = 'Guardar copia'; }, 1800);
      } catch {}
    });
  } catch (err) {
    showError('Enlace no disponible', err.message || 'No se pudo abrir esta nota compartida.');
  }
}

init();
