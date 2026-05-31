// ─── Shared application state ──────────────────────────────────────────────
// Only setCurrentUser() may mutate currentUser; all other modules read it as a
// live ES-module binding.

export const FOOTER_HTML = `<footer class="site-footer">Ship4Cheap.fr &copy; 2026 - Tous droits réservés</footer>`;
export const GUEST_STORAGE_KEY = 'guest_parcels';

export const app = document.getElementById('app')!;

export let currentUser: string | null = null;
export function setCurrentUser(id: string | null) {
  currentUser = id;
}

// Guard: global document listeners must be added only once across re-renders.
export let globalListenersAttached = false;
export function markGlobalListenersAttached() {
  globalListenersAttached = true;
}
