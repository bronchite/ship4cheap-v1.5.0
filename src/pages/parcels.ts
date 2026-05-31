// ─── Parcels page (main app view) ───────────────────────────────────────────
import { supabase } from '../../lib/supabase';
import type { Parcel, ParcelInsert } from '../../lib/types';
import {
  app, FOOTER_HTML, GUEST_STORAGE_KEY,
  currentUser, setCurrentUser,
  globalListenersAttached, markGlobalListenersAttached,
} from '../modules/state';
import { getThemeButtonsHtml, attachThemeListeners } from '../modules/theme';
import { calculateVolumetricWeight, calculateBilledWeight, generateId } from '../modules/utils';
import { getGuestParcels, saveGuestParcels, type GuestParcel } from '../modules/guest';
import { getCurrentUser } from '../modules/api/auth';
import {
  fetchParcels, updateParcelDb, emptyTrashDb, deleteParcelDb, insertParcelAfterIndex,
} from '../modules/api/parcels';
import { showRenameModal, showAddToListModal } from '../modules/modals';

import { renderAuth } from './auth';

// ── Render ───────────────────────────────────────────────────────────────────

export async function renderApp() {
  let user;
  try { user = await getCurrentUser(); } catch { user = null; }
  setCurrentUser(user?.id || null);

  const parcels = currentUser ? await fetchParcels('active') : getGuestParcels();

  const headerNav = currentUser ? `
    <nav>
      <a href="#" data-view="home">Accueil</a>
      <a href="#" data-view="active">Colis actifs</a>
      <a href="#" data-view="archived">Colis archivés</a>
      <a href="#" data-view="deleted">Colis supprimés</a>
      <a href="#" data-view="lists">Mes listes</a>
      <a href="#" data-view="contact">Contact</a>
    </nav>
    <div class="header-right">${getThemeButtonsHtml()}<button id="logoutBtn" class="btn btn-danger btn-logout">Déconnexion</button></div>`
  : `
    <nav>
      <a href="#" data-view="home">Accueil</a>
      <a href="#" data-view="active">Colis actifs</a>
      <span class="nav-disabled" title="Indisponible">Colis archivés</span>
      <span class="nav-disabled" title="Indisponible">Colis supprimés</span>
      <span class="nav-disabled" title="Indisponible">Mes listes</span>
      <a href="#" data-view="contact">Contact</a>
    </nav>
    <div class="header-right">${getThemeButtonsHtml()}<button id="loginBtn" class="btn btn-primary btn-logout btn-login">Connexion</button></div>`;

  app.innerHTML = `
    <header>
      <div class="header-content">
        <span class="header-brand">Ship4Cheap</span>
        ${headerNav}
      </div>
    </header>
    <main class="container">
      <div class="page-title"><h1>Calculateur de poids volumétrique</h1></div>
      ${!currentUser ? `<p class="guest-notice">Mode invité - Connectez-vous pour profiter de toutes les fonctionnalités</p>` : ''}
      <div class="parcels-grid-toolbar">
        <button id="recapBtn" class="btn btn-recap" style="display:none;">Récap' générale</button>
      </div>
      <div id="parcelsGrid" class="parcels-grid"></div>
      <div id="emptyState" class="empty-state" style="display:none;">
        <div class="empty-icon">📦</div>
        <p>Aucun colis pour le moment</p>
      </div>
      <div class="add-parcel-wrapper">
        <button id="addParcelBtn" class="btn btn-primary">+ Ajouter un colis</button>
      </div>
      <div id="recapReport"></div>
    </main>
    ${currentUser ? `
      <div id="archivedPanel" class="side-panel">
        <div class="side-panel-header">
          <h2>Colis archivés</h2>
          <button class="close-btn" data-panel="archived">&times;</button>
        </div>
        <div id="archivedContent" class="side-panel-content"></div>
      </div>
      <div id="deletedPanel" class="side-panel">
        <div class="side-panel-header">
          <div style="display:flex;align-items:center;gap:0;flex:1;">
            <h2>Corbeille</h2>
            <button class="btn btn-small btn-danger" id="emptyTrashBtn" style="margin-left:10px;">Vider</button>
          </div>
          <button class="close-btn" data-panel="deleted">&times;</button>
        </div>
        <div id="deletedContent" class="side-panel-content"></div>
      </div>` : ''}
    ${FOOTER_HTML}`;

  setupEventListeners();
  renderParcelsGrid(parcels);
  attachThemeListeners();
  if (currentUser) loadSidePanels();
}

// ── Grid ─────────────────────────────────────────────────────────────────────

export function renderParcelsGrid(parcels: GuestParcel[] | Parcel[]) {
  const grid      = document.getElementById('parcelsGrid')!;
  const emptyState = document.getElementById('emptyState')!;
  const recapBtn  = document.getElementById('recapBtn') as HTMLButtonElement | null;
  if (parcels.length === 0) {
    grid.innerHTML = '';
    emptyState.style.display = 'block';
    if (recapBtn) recapBtn.style.display = 'none';
    return;
  }
  emptyState.style.display = 'none';
  if (recapBtn) recapBtn.style.display = '';
  grid.innerHTML = parcels.map((p, i) => createParcelCard(p as GuestParcel, i)).join('');
}

function createParcelCard(parcel: GuestParcel, index: number): string {
  const hasResult = parcel.real_weight !== null && parcel.length !== null;
  let resultHtml  = '';
  if (hasResult) {
    const vw = parcel.volumetric_weight || calculateVolumetricWeight(parcel.length!, parcel.width!, parcel.height!);
    const bw = calculateBilledWeight(parcel.real_weight!, vw);
    const sv = bw - parcel.real_weight!;
    resultHtml = `
      <div class="parcel-result">
        <div class="result-row result-row--split">
          <div class="result-half"><span class="result-label">Dimensions:</span>
            <span>${parcel.length!.toFixed(1)} cm × ${parcel.width!.toFixed(1)} cm × ${parcel.height!.toFixed(1)} cm</span></div>
          <div class="result-half"><span class="result-label">Poids réel:</span>
            <span>${parcel.real_weight!.toFixed(2)} kg</span></div>
        </div>
        <div class="result-row result-row--split">
          <div class="result-half"><span class="result-label">Poids volumétrique:</span>
            <span>${vw.toFixed(2)} kg</span></div>
          <div class="result-half"><span class="result-label">Poids facturé:</span>
            <span style="color:#7c3aed;font-weight:600;">${bw.toFixed(2)} kg</span></div>
        </div>
        ${sv > 0 ? `<div class="suggestion">Économies possibles: ${sv.toFixed(2)} kg facturables - <span class="suggestion-hint">réduisez la taille de vos colis pour faire des économies</span></div>` : ''}
      </div>`;
  }
  const showArchive   = currentUser && hasResult;
  const showDuplicate = currentUser && hasResult;
  const displayName   = (parcel as Parcel).name || `Colis #${index + 1}`;
  const SVG_EDIT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`;
  return `
    <div class="parcel-card" data-id="${parcel.id}">
      <div class="parcel-card-header">
        <div class="parcel-card-title-group">
          <h3>${displayName}</h3>
          <button class="btn-rename" data-action="rename" title="Renommer">${SVG_EDIT}</button>
        </div>
        <button class="btn btn-small btn-danger" data-action="delete" title="Supprimer">&times;</button>
      </div>
      <div class="parcel-fields">
        <div class="field-group"><label>Longueur (cm)</label>
          <input type="number" step="0.1" min="0" data-field="length" value="${parcel.length ?? ''}" /></div>
        <span class="dim-separator">×</span>
        <div class="field-group"><label>Largeur (cm)</label>
          <input type="number" step="0.1" min="0" data-field="width" value="${parcel.width ?? ''}" /></div>
        <span class="dim-separator">×</span>
        <div class="field-group"><label>Hauteur (cm)</label>
          <input type="number" step="0.1" min="0" data-field="height" value="${parcel.height ?? ''}" /></div>
        <div class="parcel-fields-separator"></div>
        <div class="field-group"><label>Poids réel (kg)</label>
          <input type="number" step="0.01" min="0" data-field="real_weight" value="${parcel.real_weight ?? ''}" /></div>
        <div class="calculate-inline-wrapper">
          <img src="/icon_parcel_1.png" class="calculate-icon" alt="" />
          <button class="btn btn-secondary btn-small calculate-inline" data-action="calculate">Calculer ce colis</button>
        </div>
      </div>
      <div class="parcel-actions">
        ${showArchive   ? `<button class="btn btn-primary btn-small" data-action="archive">Archiver</button>` : ''}
        ${showDuplicate ? `<button class="btn btn-secondary btn-small btn-duplicate" data-action="duplicate">Dupliquer</button>` : ''}
      </div>
      ${resultHtml}
    </div>`;
}

// ── Side panels ──────────────────────────────────────────────────────────────

export async function loadSidePanels() {
  if (!currentUser) return;
  const [archived, deleted] = await Promise.all([fetchParcels('archived'), fetchParcels('deleted')]);
  renderPanel('archivedContent', archived);
  renderPanel('deletedContent', deleted);
}

function renderPanel(containerId: string, parcels: Parcel[]) {
  const container = document.getElementById(containerId);
  if (!container) return;
  if (parcels.length === 0) {
    container.innerHTML = '<p style="text-align:center;color:#888;">Aucun colis</p>'; return;
  }
  const SVG_EDIT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`;
  container.innerHTML = parcels.map((parcel, index) => {
    const vw  = parcel.volumetric_weight;
    const bw  = parcel.real_weight && vw ? calculateBilledWeight(parcel.real_weight, vw) : '-';
    const sv  = typeof bw === 'number' && parcel.real_weight ? bw - parcel.real_weight : 0;
    const nm  = parcel.name || `Colis #${index + 1}`;
    return `
      <div class="panel-item" data-id="${parcel.id}">
        <div class="panel-item-header">
          <span class="panel-item-name">${nm}</span>
          <button class="btn-rename btn-rename--panel" data-action="rename" title="Renommer">${SVG_EDIT}</button>
        </div>
        <div class="panel-item-row"><span>Dimensions:</span>
          <span>${parcel.length?.toFixed(1) ?? '-'} cm × ${parcel.width?.toFixed(1) ?? '-'} cm × ${parcel.height?.toFixed(1) ?? '-'} cm</span></div>
        <div class="panel-item-row"><span>Poids réel:</span>
          <span>${parcel.real_weight?.toFixed(2) ?? '-'} kg</span></div>
        <div class="panel-item-row"><span>Poids facturé:</span>
          <span style="color:#7c3aed;">${typeof bw === 'number' ? bw.toFixed(2) : bw} kg</span></div>
        ${containerId === 'archivedContent' && sv > 0 ? `
        <div class="panel-item-row" style="color:var(--ups-green);font-weight:600;">
          <span>Économies possibles:</span><span>${sv.toFixed(2)} kg</span>
        </div>` : ''}
        <div class="panel-item-actions">
          <button class="btn btn-small btn-secondary" data-action="restore">Restaurer</button>
          ${containerId === 'archivedContent' ? `
            <button class="btn btn-small btn-add-list" data-action="add-to-list">+ Liste</button>
            <button class="btn btn-small btn-danger" data-action="archive-delete">Supprimer</button>` : ''}
          ${containerId === 'deletedContent' ?
            `<button class="btn btn-small btn-danger" data-action="permanent-delete">Supprimer</button>` : ''}
        </div>
      </div>`;
  }).join('');
}

// ── Duplicate (uses Supabase directly here to avoid circular dep) ────────────

async function duplicateParcel(sourceId: string, sourceName: string | null) {
  const parcels     = await fetchParcels('active');
  const sourceIndex = parcels.findIndex(p => p.id === sourceId);
  if (sourceIndex === -1) return;
  const newParcel = await insertParcelAfterIndex(parcels, sourceIndex);
  if (!newParcel) return;
  const baseName    = sourceName || `Colis #${sourceId.slice(0, 4)}`;
  const refreshed   = await fetchParcels('active');
  renderParcelsGrid(refreshed);
  loadSidePanels();
  showRenameModal(newParcel.id, `${baseName} (copie)`, async () => {
    const ps = await fetchParcels('active'); renderParcelsGrid(ps); loadSidePanels();
  });
}

// ── Recap report ─────────────────────────────────────────────────────────────

function renderRecapReport() {
  const grid    = document.getElementById('parcelsGrid');
  const recapEl = document.getElementById('recapReport');
  if (!grid || !recapEl) return;
  const cards   = grid.querySelectorAll<HTMLElement>('.parcel-card');
  if (cards.length === 0) { recapEl.innerHTML = ''; return; }

  type PS = { name: string; length: number|null; width: number|null; height: number|null;
               realWeight: number|null; volWeight: number|null; billedWeight: number|null;
               invalid: boolean; invalidFields: string[] };

  const summaries: PS[] = [];
  cards.forEach((card, idx) => {
    const name = card.querySelector('.parcel-card-title-group h3')?.textContent?.trim() || `Colis #${idx + 1}`;
    const rv   = (f: string) => {
      const el = card.querySelector<HTMLInputElement>(`input[data-field="${f}"]`);
      if (!el) return null; const v = parseFloat(el.value); return isNaN(v) || v <= 0 ? null : v;
    };
    const length = rv('length'); const width = rv('width');
    const height = rv('height'); const realWeight = rv('real_weight');
    const invalidFields: string[] = [];
    if (!length) invalidFields.push('length'); if (!width)  invalidFields.push('width');
    if (!height) invalidFields.push('height'); if (!realWeight) invalidFields.push('real_weight');
    const invalid = invalidFields.length > 0;
    (['length','width','height','real_weight'] as const).forEach(f => {
      card.querySelector<HTMLInputElement>(`input[data-field="${f}"]`)
        ?.classList.toggle('error', invalidFields.includes(f));
    });
    card.classList.toggle('recap-invalid', invalid);
    const volWeight   = (!invalid) ? calculateVolumetricWeight(length!, width!, height!) : null;
    const billedWeight = (!invalid) ? calculateBilledWeight(realWeight!, volWeight!) : null;
    summaries.push({ name, length, width, height, realWeight, volWeight, billedWeight, invalid, invalidFields });
  });

  const valid   = summaries.filter(s => !s.invalid);
  const invalid = summaries.filter(s => s.invalid);
  const tPr = valid.reduce((a, s) => a + s.realWeight!, 0);
  const tPv = valid.reduce((a, s) => a + s.volWeight!, 0);
  const tPf = valid.reduce((a, s) => a + s.billedWeight!, 0);
  const labels: Record<string,string> = { length:'Longueur', width:'Largeur', height:'Hauteur', real_weight:'Poids réel' };

  const rowsHtml = summaries.map(s => s.invalid
    ? `<tr class="recap-row recap-row--invalid"><td class="recap-cell recap-cell--name">${s.name}</td>
       <td class="recap-cell" colspan="5"><span class="recap-error-tag">Saisies manquantes ou invalides : ${s.invalidFields.map(f => labels[f]).join(', ')}</span></td></tr>`
    : `<tr class="recap-row">
       <td class="recap-cell recap-cell--name">${s.name}</td>
       <td class="recap-cell">${s.length!.toFixed(1)} × ${s.width!.toFixed(1)} × ${s.height!.toFixed(1)} cm</td>
       <td class="recap-cell">${s.realWeight!.toFixed(2)} kg</td>
       <td class="recap-cell">${s.volWeight!.toFixed(2)} kg</td>
       <td class="recap-cell recap-cell--billed">${s.billedWeight!.toFixed(2)} kg</td></tr>`
  ).join('');

  recapEl.innerHTML = `
    <div class="recap-report">
      <div class="recap-header">
        <h2 class="recap-title">Récapitulatif général</h2>
        <span class="recap-count">${summaries.length} colis</span>
        <button class="recap-close" id="recapCloseBtn">&times;</button>
      </div>
      ${invalid.length > 0 ? `<div class="recap-warning">${invalid.length} colis non inclus dans les totaux (données invalides ou manquantes).</div>` : ''}
      <div class="recap-table-wrapper">
        <table class="recap-table">
          <thead><tr><th>Colis</th><th>Dimensions</th><th>Poids réel</th><th>Poids volumétrique</th><th>Poids facturé</th></tr></thead>
          <tbody>${rowsHtml}</tbody>
          <tfoot>
            <tr class="recap-total">
              <td class="recap-cell recap-cell--name"><strong>TOTAL</strong> <span class="recap-total-note">(${valid.length} colis valides)</span></td>
              <td class="recap-cell">—</td>
              <td class="recap-cell"><strong>${tPr.toFixed(2)} kg</strong></td>
              <td class="recap-cell"><strong>${tPv.toFixed(2)} kg</strong></td>
              <td class="recap-cell recap-cell--billed"><strong>${tPf.toFixed(2)} kg</strong></td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>`;

  document.getElementById('recapCloseBtn')?.addEventListener('click', () => {
    recapEl.innerHTML = '';
    grid.querySelectorAll<HTMLElement>('.parcel-card').forEach(c => c.classList.remove('recap-invalid'));
    grid.querySelectorAll<HTMLInputElement>('input[data-field]').forEach(i => i.classList.remove('error'));
  });
  recapEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ── Guest actions ────────────────────────────────────────────────────────────

function handleGuestAction(id: string, action: string, card: HTMLElement | null) {
  const guestParcels = getGuestParcels();
  if (action === 'delete') {
    const filtered = guestParcels.filter(p => p.id !== id);
    saveGuestParcels(filtered);
    renderParcelsGrid(filtered);
    return;
  }
  if (action === 'calculate' && card) {
    const inputs = card.querySelectorAll<HTMLInputElement>('input[data-field]');
    const idx    = guestParcels.findIndex(p => p.id === id);
    if (idx === -1) return;
    let hasInvalid = false;
    inputs.forEach(inp => {
      const v = parseFloat(inp.value); const bad = isNaN(v) || v <= 0;
      if (bad) {
        hasInvalid = true;
        inp.classList.remove('flash-error'); void inp.offsetWidth; inp.classList.add('flash-error');
        inp.addEventListener('animationend', () => inp.classList.remove('flash-error'), { once: true });
      }
    });
    if (hasInvalid) { card.classList.add('invalid'); return; }
    inputs.forEach(inp => {
      const f = inp.dataset.field as keyof GuestParcel; const v = parseFloat(inp.value);
      if (f === 'length' || f === 'width' || f === 'height' || f === 'real_weight')
        guestParcels[idx][f] = v;
    });
    const p = guestParcels[idx];
    if (p.length && p.width && p.height)
      p.volumetric_weight = calculateVolumetricWeight(p.length, p.width, p.height);
    saveGuestParcels(guestParcels);
    renderParcelsGrid(guestParcels);
  }
}

// ── Event listeners ──────────────────────────────────────────────────────────

function setupEventListeners() {
  document.getElementById('logoutBtn')?.addEventListener('click', async () => {
    await supabase.auth.signOut();
    localStorage.removeItem(GUEST_STORAGE_KEY);
    renderApp();
  });
  document.getElementById('loginBtn')?.addEventListener('click', e => {
    e.preventDefault(); renderAuth('login');
  });

  document.getElementById('addParcelBtn')?.addEventListener('click', async () => {
    if (currentUser) {
      const existing = await fetchParcels('active');
      const lastPos  = existing.length > 0 ? ((existing[existing.length - 1] as any).position ?? existing.length * 10) : 0;
      const insertData: ParcelInsert = { user_id: currentUser, status: 'active' };
      const { data, error } = await supabase
        .from('parcels')
        .insert({ ...insertData, position: lastPos + 10 } as unknown as Record<string, unknown>)
        .select().single();
      if (!error && data) {
        const ps = await fetchParcels('active'); renderParcelsGrid(ps);
      }
    } else {
      const guestParcels = getGuestParcels();
      if (guestParcels.length >= 3) {
        const notice = document.querySelector<HTMLElement>('.guest-notice');
        if (notice) {
          notice.textContent = 'En mode invité la création de colis est limité à 3 - Connectez-vous pour créer plus de colis';
          notice.classList.add('guest-notice--limit');
          setTimeout(() => {
            notice.textContent = 'Mode invité - Connectez-vous pour profiter de toutes les fonctionnalités';
            notice.classList.remove('guest-notice--limit');
          }, 3000);
        }
        return;
      }
      guestParcels.push({ id: generateId(), length: null, width: null, height: null, real_weight: null, volumetric_weight: null });
      saveGuestParcels(guestParcels);
      renderParcelsGrid(guestParcels);
    }
  });

  const syncNavActive = () => {
    const arOpen = document.getElementById('archivedPanel')?.classList.contains('open');
    const dlOpen = document.getElementById('deletedPanel')?.classList.contains('open');
    const none   = !arOpen && !dlOpen;
    document.querySelector('a[data-view="active"]')?.classList.toggle('nav-active', none);
    document.querySelector('a[data-view="active"]')?.classList.toggle('nav-active--active', none);
    document.querySelector('a[data-view="archived"]')?.classList.toggle('nav-active', !!arOpen);
    document.querySelector('a[data-view="archived"]')?.classList.toggle('nav-active--archived', !!arOpen);
    document.querySelector('a[data-view="deleted"]')?.classList.toggle('nav-active', !!dlOpen);
    document.querySelector('a[data-view="deleted"]')?.classList.toggle('nav-active--deleted', !!dlOpen);
  };
  (document as any).__syncNavActive = syncNavActive;

  const toggleArchived = () => { document.getElementById('archivedPanel')?.classList.toggle('open'); syncNavActive(); };
  const toggleDeleted  = () => { document.getElementById('deletedPanel')?.classList.toggle('open');  syncNavActive(); };

  document.getElementById('archivedToggle')?.addEventListener('click', toggleArchived);
  document.getElementById('deletedToggle')?.addEventListener('click', toggleDeleted);

  // Nav links — use router for other pages, inline for panels
  document.querySelector('a[data-view="home"]')?.addEventListener('click', e => {
    e.preventDefault(); import('./router').then(r => r.navigateTo('home'));
  });
  document.querySelector('a[data-view="active"]')?.addEventListener('click', e => {
    e.preventDefault();
    document.getElementById('archivedPanel')?.classList.remove('open');
    document.getElementById('deletedPanel')?.classList.remove('open');
    syncNavActive();
  });
  document.querySelector('a[data-view="archived"]')?.addEventListener('click', e => { e.preventDefault(); toggleArchived(); });
  document.querySelector('a[data-view="deleted"]')?.addEventListener('click',  e => { e.preventDefault(); toggleDeleted();  });
  document.querySelector('a[data-view="lists"]')?.addEventListener('click',    e => { e.preventDefault(); import('./router').then(r => r.navigateTo('lists'));   });
  document.querySelector('a[data-view="contact"]')?.addEventListener('click',  e => { e.preventDefault(); import('./router').then(r => r.navigateTo('contact')); });

  document.querySelectorAll('.close-btn').forEach(btn => {
    btn.addEventListener('click', e => {
      const panel = (e.target as HTMLElement).dataset.panel;
      document.getElementById(`${panel}Panel`)?.classList.remove('open');
      syncNavActive();
    });
  });

  document.getElementById('emptyTrashBtn')?.addEventListener('click', () => {
    const overlay = document.createElement('div');
    overlay.className = 'confirm-overlay';
    overlay.innerHTML = `
      <div class="confirm-dialog">
        <p class="confirm-text">Voulez-vous vraiment supprimer cette liste ?<br>Elle sera perdue à jamais.</p>
        <div class="confirm-actions">
          <button class="btn btn-danger" id="confirmYes">Oui</button>
          <button class="btn btn-secondary" id="confirmNo">Non</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    document.getElementById('confirmNo')?.addEventListener('click', () => overlay.remove());
    document.getElementById('confirmYes')?.addEventListener('click', async () => {
      overlay.remove(); await emptyTrashDb(); await loadSidePanels();
    });
  });

  syncNavActive();
  document.getElementById('recapBtn')?.addEventListener('click', () => renderRecapReport());

  if (!globalListenersAttached) {
    markGlobalListenersAttached();

    document.addEventListener('input', e => {
      const input = e.target as HTMLInputElement;
      if (!input.matches('input[data-field]')) return;
      const v   = parseFloat(input.value);
      const bad = isNaN(v) || v <= 0;
      input.classList.toggle('error', bad);
      if (!bad) {
        const card = input.closest<HTMLElement>('.parcel-card');
        if (card) {
          const still = Array.from(card.querySelectorAll<HTMLInputElement>('input[data-field]'))
            .some(i => { const x = parseFloat(i.value); return isNaN(x) || x <= 0; });
          if (!still) card.classList.remove('flash-invalid');
        }
      }
    });

    document.addEventListener('click', async e => {
      const target    = e.target as HTMLElement;
      const card      = target.closest<HTMLElement>('.parcel-card');
      const panelItem = target.closest<HTMLElement>('.panel-item');
      if (!card && !panelItem) return;
      const id       = card?.dataset.id || panelItem?.dataset.id;
      const actionEl = (target.closest<HTMLElement>('[data-action]')) || target;
      const action   = actionEl.dataset.action;
      if (!id || !action) return;

      if (!currentUser) { handleGuestAction(id, action, card); return; }

      switch (action) {
        case 'delete':           await updateParcelDb(id, { status: 'deleted' });  break;
        case 'archive':          await updateParcelDb(id, { status: 'archived' }); break;
        case 'restore':          await updateParcelDb(id, { status: 'active' });   break;
        case 'archive-delete':   await updateParcelDb(id, { status: 'deleted' });  break;
        case 'permanent-delete': await deleteParcelDb(id);                         break;
        case 'rename': {
          const titleEl = card?.querySelector('.parcel-card-title-group h3') || panelItem?.querySelector('.panel-item-name');
          const current = (titleEl as HTMLElement)?.textContent?.trim() || '';
          showRenameModal(id, current.startsWith('Colis #') ? '' : current, async () => {
            const ps = await fetchParcels('active'); renderParcelsGrid(ps); loadSidePanels();
          });
          return;
        }
        case 'duplicate': {
          const titleEl = card?.querySelector('.parcel-card-title-group h3');
          const current = (titleEl as HTMLElement)?.textContent?.trim() || '';
          await duplicateParcel(id, current.startsWith('Colis #') ? null : current);
          return;
        }
        case 'add-to-list':
          showAddToListModal(id, () => loadSidePanels());
          return;
        case 'calculate': {
          if (card) {
            const inputs  = card.querySelectorAll<HTMLInputElement>('input[data-field]');
            const data: Record<string, number | null> = {};
            let hasInvalid = false;
            inputs.forEach(inp => {
              const v = parseFloat(inp.value); const bad = isNaN(v) || v <= 0;
              if (bad) {
                hasInvalid = true;
                inp.classList.remove('flash-error'); void inp.offsetWidth; inp.classList.add('flash-error');
                inp.addEventListener('animationend', () => inp.classList.remove('flash-error'), { once: true });
              } else { data[inp.dataset.field!] = v; }
            });
            if (hasInvalid) {
              card.classList.remove('flash-invalid'); void card.offsetWidth; card.classList.add('flash-invalid');
              card.addEventListener('animationend', () => card.classList.remove('flash-invalid'), { once: true });
              return;
            }
            await updateParcelDb(id, data);
          }
          break;
        }
      }
      const ps = await fetchParcels('active'); renderParcelsGrid(ps); loadSidePanels();
    });
  }
}
