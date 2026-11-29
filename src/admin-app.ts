import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  checkIsAdminUser,
  db,
  googleProvider,
  handleFirestoreError,
  testConnection,
} from './firebase';
import {
  DEFAULT_DESIGN_ITEMS,
  DEFAULT_PROJECTS,
  DEFAULT_SERVICES,
  DEFAULT_SITE_SETTINGS,
  getServiceIconSvg,
} from './defaults';
import {
  compressImageFileToDataUrl,
  formatMediaSummary,
  getMediaPreviewThumbnail,
  isSafeExternalVideoUrl,
  isSafeImageOrDataUrl,
  parseVideoEmbed,
} from './media-utils';
import {
  defaultCategoryLabel,
  escapeHtml,
  generateSafeDocId,
  OperationType,
  sanitizeDesignItemInput,
  sanitizeDesignMediaInput,
  sanitizeProjectInput,
  sanitizeReviewInput,
  sanitizeServiceInput,
  sanitizeSiteSettingsInput,
  VALID_GRAPHIC_PRESETS,
  VALID_PHOTO_PRESETS,
  VALID_PROJECT_CATEGORIES,
  VALID_PROJECT_PRESETS,
  VALID_REVIEW_SERVICES,
  VALID_SERVICE_ICONS,
  VALID_VIDEO_PRESETS,
  type DesignItem,
  type DesignMediaItem,
  type DesignMediaType,
  type DesignSection,
  type DesignStylePreset,
  type ProjectCategory,
  type ProjectItem,
  type ProjectStylePreset,
  type ReviewItem,
  type ReviewServiceType,
  type ServiceIcon,
  type ServiceItem,
  type SiteSettings,
} from './types';

type AdminTab = 'projects' | 'design' | 'services' | 'reviews' | 'settings';

type DrawerState =
  | null
  | {
      kind: 'project' | 'service' | 'design' | 'review';
      editingId: string | null;
    }
  | {
      kind: 'design-media';
      designItemId: string;
      mediaTab: DesignMediaType;
      editingMediaId: string | null;
    };

interface AdminState {
  user: User | null;
  authChecked: boolean;
  isAdmin: boolean;
  activeTab: AdminTab;
  projects: ProjectItem[];
  services: ServiceItem[];
  designItems: DesignItem[];
  designMedia: DesignMediaItem[];
  reviews: ReviewItem[];
  settings: Omit<SiteSettings, 'updatedAt'>;
  hasSettingsDoc: boolean;
  loadingData: boolean;
  searchQuery: string;
  projectCategoryFilter: 'all' | ProjectCategory;
  designSectionFilter: 'all' | DesignSection;
  reviewStatusFilter: 'all' | 'published' | 'hidden';
  errorBanner: string | null;
  busy: boolean;
  drawerMode: DrawerState;
  deleteConfirm: null | {
    kind: 'project' | 'service' | 'design' | 'review' | 'design-media';
    id: string;
    label: string;
  };
}

const state: AdminState = {
  user: null,
  authChecked: false,
  isAdmin: false,
  activeTab: 'projects',
  projects: [],
  services: [],
  designItems: [],
  designMedia: [],
  reviews: [],
  settings: { ...DEFAULT_SITE_SETTINGS },
  hasSettingsDoc: false,
  loadingData: true,
  searchQuery: '',
  projectCategoryFilter: 'all',
  designSectionFilter: 'all',
  reviewStatusFilter: 'all',
  errorBanner: null,
  busy: false,
  drawerMode: null,
  deleteConfirm: null,
};

let unsubscribers: Unsubscribe[] = [];
let toastTimer: number | null = null;

function stopListeners() {
  unsubscribers.forEach((fn) => fn());
  unsubscribers = [];
}

function showToast(message: string, kind: 'success' | 'error' = 'success') {
  const el = document.getElementById('admin-toast');
  if (!el) return;
  el.className = `toast toast--${kind} toast--visible`;
  el.innerHTML = `
    <span class="toast-icon" aria-hidden="true">${kind === 'success' ? '✓' : '!'}</span>
    <span>${escapeHtml(message)}</span>
  `;
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    el.classList.remove('toast--visible');
  }, 3400);
}

function formatReadableError(err: unknown): string {
  if (err instanceof Error) {
    try {
      const parsed = JSON.parse(err.message) as { error?: string; path?: string };
      if (parsed && parsed.error) {
        return `${parsed.error}${parsed.path ? ` (${parsed.path})` : ''}`;
      }
    } catch {
      return err.message;
    }
    return err.message;
  }
  return String(err);
}

function startListeners() {
  stopListeners();
  state.loadingData = true;
  state.errorBanner = null;
  renderApp();

  let loadedCount = 0;
  const markLoaded = () => {
    loadedCount++;
    if (loadedCount >= 6) {
      state.loadingData = false;
      renderApp();
    }
  };

  const getTimeMs = (val: unknown): number => {
    if (val && typeof val === 'object' && 'toMillis' in val && typeof (val as Timestamp).toMillis === 'function') {
      return (val as Timestamp).toMillis();
    }
    return 0;
  };

  unsubscribers.push(
    onSnapshot(
      collection(db, 'projects'),
      (snap) => {
        state.projects = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ProjectItem, 'id'>) }))
          .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
        markLoaded();
        if (!state.loadingData) renderMainContent();
        updateSidebarCounts();
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'projects');
        } catch (wrapped) {
          state.errorBanner = formatReadableError(wrapped);
          state.loadingData = false;
          renderApp();
        }
      }
    )
  );

  unsubscribers.push(
    onSnapshot(
      collection(db, 'services'),
      (snap) => {
        state.services = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ServiceItem, 'id'>) }))
          .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
        markLoaded();
        if (!state.loadingData) renderMainContent();
        updateSidebarCounts();
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'services');
        } catch (wrapped) {
          state.errorBanner = formatReadableError(wrapped);
          state.loadingData = false;
          renderApp();
        }
      }
    )
  );

  unsubscribers.push(
    onSnapshot(
      collection(db, 'designItems'),
      (snap) => {
        state.designItems = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<DesignItem, 'id'>) }))
          .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
        markLoaded();
        if (!state.loadingData) renderMainContent();
        updateSidebarCounts();
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'designItems');
        } catch (wrapped) {
          state.errorBanner = formatReadableError(wrapped);
          state.loadingData = false;
          renderApp();
        }
      }
    )
  );

  unsubscribers.push(
    onSnapshot(
      collection(db, 'designMedia'),
      (snap) => {
        state.designMedia = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<DesignMediaItem, 'id'>) }))
          .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
        markLoaded();
        if (!state.loadingData) {
          if (state.activeTab === 'design') renderMainContent();
          if (state.drawerMode?.kind === 'design-media') refreshMediaGridInDrawer();
        }
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'designMedia');
        } catch (wrapped) {
          state.errorBanner = formatReadableError(wrapped);
          state.loadingData = false;
          renderApp();
        }
      }
    )
  );

  unsubscribers.push(
    onSnapshot(
      doc(db, 'siteSettings', 'main'),
      (snap) => {
        if (snap.exists()) {
          state.hasSettingsDoc = true;
          const d = snap.data() as SiteSettings;
          state.settings = {
            ...DEFAULT_SITE_SETTINGS,
            heroTag: d.heroTag ?? DEFAULT_SITE_SETTINGS.heroTag,
            heroRoles: d.heroRoles ?? DEFAULT_SITE_SETTINGS.heroRoles,
            heroDescription: d.heroDescription ?? DEFAULT_SITE_SETTINGS.heroDescription,
            graphicHeading: d.graphicHeading ?? DEFAULT_SITE_SETTINGS.graphicHeading,
            graphicStatement: d.graphicStatement ?? DEFAULT_SITE_SETTINGS.graphicStatement,
            aboutParagraph1: d.aboutParagraph1 ?? DEFAULT_SITE_SETTINGS.aboutParagraph1,
            aboutParagraph2: d.aboutParagraph2 ?? DEFAULT_SITE_SETTINGS.aboutParagraph2,
            aboutMotto: d.aboutMotto ?? DEFAULT_SITE_SETTINGS.aboutMotto,
            ctaHeading: d.ctaHeading ?? DEFAULT_SITE_SETTINGS.ctaHeading,
            ctaSubtext: d.ctaSubtext ?? DEFAULT_SITE_SETTINGS.ctaSubtext,
            businessEmail: d.businessEmail ?? '',
            businessPhone: d.businessPhone ?? '',
            studioLocation: d.studioLocation ?? '',
            availabilityText: d.availabilityText ?? '',
            cvUrl: d.cvUrl ?? '',
            facebookUrl: d.facebookUrl ?? '',
            instagramUrl: d.instagramUrl ?? '',
            youtubeUrl: d.youtubeUrl ?? '',
            tiktokUrl: d.tiktokUrl ?? '',
            behanceUrl: d.behanceUrl ?? '',
          };
        } else {
          state.hasSettingsDoc = false;
        }
        markLoaded();
        if (!state.loadingData && state.activeTab === 'settings') renderMainContent();
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.GET, 'siteSettings/main');
        } catch (wrapped) {
          state.errorBanner = formatReadableError(wrapped);
          state.loadingData = false;
          renderApp();
        }
      }
    )
  );

  unsubscribers.push(
    onSnapshot(
      collection(db, 'reviews'),
      (snap) => {
        state.reviews = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ReviewItem, 'id'>) }))
          .sort((a, b) => getTimeMs(b.createdAt) - getTimeMs(a.createdAt));
        markLoaded();
        if (!state.loadingData && state.activeTab === 'reviews') renderMainContent();
        updateSidebarCounts();
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'reviews');
        } catch (wrapped) {
          state.errorBanner = formatReadableError(wrapped);
          state.loadingData = false;
          renderApp();
        }
      }
    )
  );
}

// ── Seed Initial Portfolio Data ─────────────────────────────────────────────
async function seedInitialPortfolioData() {
  if (state.busy) return;
  state.busy = true;
  renderApp();

  try {
    const batch = writeBatch(db);
    const now = serverTimestamp();

    if (state.projects.length === 0) {
      for (const p of DEFAULT_PROJECTS) {
        const clean = sanitizeProjectInput(p);
        batch.set(doc(db, 'projects', p.id), {
          ...clean,
          createdAt: now,
          updatedAt: now,
        });
      }
    }

    if (state.services.length === 0) {
      for (const s of DEFAULT_SERVICES) {
        const clean = sanitizeServiceInput(s);
        batch.set(doc(db, 'services', s.id), {
          ...clean,
          createdAt: now,
          updatedAt: now,
        });
      }
    }

    if (state.designItems.length === 0) {
      for (const d of DEFAULT_DESIGN_ITEMS) {
        const clean = sanitizeDesignItemInput(d);
        batch.set(doc(db, 'designItems', d.id), {
          ...clean,
          createdAt: now,
          updatedAt: now,
        });
      }
    }

    if (!state.hasSettingsDoc) {
      const cleanSettings = sanitizeSiteSettingsInput(DEFAULT_SITE_SETTINGS);
      batch.set(doc(db, 'siteSettings', 'main'), {
        ...cleanSettings,
        updatedAt: now,
      });
    }

    await batch.commit();
    showToast('Existing portfolio projects & design info imported.');
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.WRITE, 'batch-seed');
    } catch (wrapped) {
      showToast(formatReadableError(wrapped), 'error');
    }
  } finally {
    state.busy = false;
    renderApp();
  }
}

// ── CRUD Operations ─────────────────────────────────────────────────────────
async function saveProject(
  editingId: string | null,
  raw: Omit<ProjectItem, 'id' | 'createdAt' | 'updatedAt'>
) {
  const clean = sanitizeProjectInput(raw);
  const path = editingId ? `projects/${editingId}` : 'projects';
  try {
    if (editingId) {
      const existing = state.projects.find((p) => p.id === editingId);
      if (!existing) throw new Error('Project not found.');
      await updateDoc(doc(db, 'projects', editingId), {
        ...clean,
        updatedAt: serverTimestamp(),
      });
      showToast(`Updated "${clean.title}"`);
    } else {
      const newId = generateSafeDocId('proj');
      await setDoc(doc(db, 'projects', newId), {
        ...clean,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      showToast(`Added "${clean.title}"`);
    }
    state.drawerMode = null;
    renderDrawer();
  } catch (err) {
    handleFirestoreError(err, editingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

async function toggleProjectPublished(item: ProjectItem) {
  const path = `projects/${item.id}`;
  try {
    await updateDoc(doc(db, 'projects', item.id), {
      published: !item.published,
      updatedAt: serverTimestamp(),
    });
    showToast(item.published ? `"${item.title}" moved to Draft` : `"${item.title}" published live`);
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.UPDATE, path);
    } catch (wrapped) {
      showToast(formatReadableError(wrapped), 'error');
    }
  }
}

async function saveService(
  editingId: string | null,
  raw: Omit<ServiceItem, 'id' | 'createdAt' | 'updatedAt'>
) {
  const clean = sanitizeServiceInput(raw);
  const path = editingId ? `services/${editingId}` : 'services';
  try {
    if (editingId) {
      await updateDoc(doc(db, 'services', editingId), {
        ...clean,
        updatedAt: serverTimestamp(),
      });
      showToast(`Updated "${clean.name}"`);
    } else {
      const newId = generateSafeDocId('srv');
      await setDoc(doc(db, 'services', newId), {
        ...clean,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      showToast(`Added "${clean.name}"`);
    }
    state.drawerMode = null;
    renderDrawer();
  } catch (err) {
    handleFirestoreError(err, editingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

async function toggleServicePublished(item: ServiceItem) {
  const path = `services/${item.id}`;
  try {
    await updateDoc(doc(db, 'services', item.id), {
      published: !item.published,
      updatedAt: serverTimestamp(),
    });
    showToast(item.published ? `"${item.name}" hidden from portfolio` : `"${item.name}" published live`);
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.UPDATE, path);
    } catch (wrapped) {
      showToast(formatReadableError(wrapped), 'error');
    }
  }
}

async function saveDesignItem(
  editingId: string | null,
  raw: Omit<DesignItem, 'id' | 'createdAt' | 'updatedAt'>,
  openMediaAfter = false
): Promise<string | null> {
  const clean = sanitizeDesignItemInput(raw);
  const path = editingId ? `designItems/${editingId}` : 'designItems';
  try {
    let targetId = editingId;
    if (editingId) {
      await updateDoc(doc(db, 'designItems', editingId), {
        ...clean,
        updatedAt: serverTimestamp(),
      });
      showToast(`Updated "${clean.title}"`);
    } else {
      targetId = generateSafeDocId('des');
      await setDoc(doc(db, 'designItems', targetId), {
        ...clean,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      showToast(`Added "${clean.title}"`);
    }
    if (openMediaAfter && targetId) {
      state.drawerMode = {
        kind: 'design-media',
        designItemId: targetId,
        mediaTab: clean.section === 'video' ? 'video' : 'photo',
        editingMediaId: null,
      };
    } else {
      state.drawerMode = null;
    }
    renderDrawer();
    return targetId;
  } catch (err) {
    handleFirestoreError(err, editingId ? OperationType.UPDATE : OperationType.CREATE, path);
    return null;
  }
}

async function saveDesignMediaItem(
  editingMediaId: string | null,
  raw: Omit<DesignMediaItem, 'id' | 'createdAt' | 'updatedAt'>
) {
  const clean = sanitizeDesignMediaInput(raw);
  if (clean.mediaType === 'photo' && !isSafeImageOrDataUrl(clean.mediaUrl)) {
    throw new Error('Please upload a valid image or paste an http(s) image URL.');
  }
  if (clean.mediaType === 'video' && !isSafeExternalVideoUrl(clean.mediaUrl)) {
    throw new Error('Please paste a valid YouTube, Vimeo, Google Drive, or MP4 video URL.');
  }
  if (clean.thumbnailUrl && !isSafeImageOrDataUrl(clean.thumbnailUrl)) {
    throw new Error('Thumbnail must be a valid image URL or uploaded image.');
  }

  const path = editingMediaId ? `designMedia/${editingMediaId}` : 'designMedia';
  try {
    if (editingMediaId) {
      await updateDoc(doc(db, 'designMedia', editingMediaId), {
        mediaType: clean.mediaType,
        title: clean.title,
        caption: clean.caption,
        mediaUrl: clean.mediaUrl,
        thumbnailUrl: clean.thumbnailUrl,
        order: clean.order,
        published: clean.published,
        updatedAt: serverTimestamp(),
      });
      showToast(`Updated "${clean.title}"`);
    } else {
      const newId = generateSafeDocId('med');
      await setDoc(doc(db, 'designMedia', newId), {
        ...clean,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      showToast(`Added ${clean.mediaType === 'video' ? 'video' : 'photo'} "${clean.title}"`);
    }
  } catch (err) {
    handleFirestoreError(err, editingMediaId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

async function toggleDesignMediaPublished(item: DesignMediaItem) {
  const path = `designMedia/${item.id}`;
  try {
    await updateDoc(doc(db, 'designMedia', item.id), {
      published: !item.published,
      updatedAt: serverTimestamp(),
    });
    showToast(item.published ? `"${item.title}" hidden` : `"${item.title}" published live`);
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.UPDATE, path);
    } catch (wrapped) {
      showToast(formatReadableError(wrapped), 'error');
    }
  }
}

async function toggleDesignPublished(item: DesignItem) {
  const path = `designItems/${item.id}`;
  try {
    await updateDoc(doc(db, 'designItems', item.id), {
      published: !item.published,
      updatedAt: serverTimestamp(),
    });
    showToast(item.published ? `"${item.title}" hidden from portfolio` : `"${item.title}" published live`);
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.UPDATE, path);
    } catch (wrapped) {
      showToast(formatReadableError(wrapped), 'error');
    }
  }
}

async function saveReview(
  editingId: string | null,
  raw: Omit<ReviewItem, 'id' | 'createdAt' | 'updatedAt'>
) {
  const clean = sanitizeReviewInput(raw);
  const path = editingId ? `reviews/${editingId}` : 'reviews';
  try {
    if (editingId) {
      await updateDoc(doc(db, 'reviews', editingId), {
        ...clean,
        updatedAt: serverTimestamp(),
      });
      showToast(`Updated review by "${clean.authorName}"`);
    } else {
      const newId = generateSafeDocId('rev');
      await setDoc(doc(db, 'reviews', newId), {
        ...clean,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      showToast(`Added review by "${clean.authorName}"`);
    }
    state.drawerMode = null;
    renderDrawer();
  } catch (err) {
    handleFirestoreError(err, editingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

async function toggleReviewPublished(item: ReviewItem) {
  const path = `reviews/${item.id}`;
  try {
    await updateDoc(doc(db, 'reviews', item.id), {
      published: !item.published,
      updatedAt: serverTimestamp(),
    });
    showToast(item.published ? `Review by "${item.authorName}" hidden` : `Review by "${item.authorName}" published live`);
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.UPDATE, path);
    } catch (wrapped) {
      showToast(formatReadableError(wrapped), 'error');
    }
  }
}

async function saveSiteSettings(raw: Omit<SiteSettings, 'updatedAt'>) {
  const clean = sanitizeSiteSettingsInput(raw);
  const path = 'siteSettings/main';
  try {
    await setDoc(doc(db, 'siteSettings', 'main'), {
      ...clean,
      updatedAt: serverTimestamp(),
    });
    showToast('Studio profile & design information saved live.');
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

async function executeDelete() {
  if (!state.deleteConfirm) return;
  const { kind, id, label } = state.deleteConfirm;
  const colName =
    kind === 'project'
      ? 'projects'
      : kind === 'service'
      ? 'services'
      : kind === 'review'
      ? 'reviews'
      : kind === 'design-media'
      ? 'designMedia'
      : 'designItems';
  const path = `${colName}/${id}`;
  state.busy = true;
  renderDeleteModal();

  try {
    if (kind === 'design') {
      const childMedia = state.designMedia.filter((m) => m.designItemId === id);
      if (childMedia.length > 0) {
        const batch = writeBatch(db);
        childMedia.forEach((m) => batch.delete(doc(db, 'designMedia', m.id)));
        batch.delete(doc(db, 'designItems', id));
        await batch.commit();
      } else {
        await deleteDoc(doc(db, 'designItems', id));
      }
      if (state.drawerMode?.kind === 'design-media' && state.drawerMode.designItemId === id) {
        state.drawerMode = null;
        renderDrawer();
      }
    } else {
      await deleteDoc(doc(db, colName, id));
      if (
        kind === 'design-media' &&
        state.drawerMode?.kind === 'design-media' &&
        state.drawerMode.editingMediaId === id
      ) {
        state.drawerMode = {
          ...state.drawerMode,
          editingMediaId: null,
        };
        renderDrawer();
      }
    }
    showToast(`Deleted "${label}"`);
    state.deleteConfirm = null;
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.DELETE, path);
    } catch (wrapped) {
      showToast(formatReadableError(wrapped), 'error');
    }
  } finally {
    state.busy = false;
    renderDeleteModal();
  }
}

// ── Auth Handlers ───────────────────────────────────────────────────────────
async function handleGoogleLogin() {
  try {
    await signInWithPopup(auth, googleProvider);
  } catch (err) {
    showToast(formatReadableError(err), 'error');
  }
}

async function handleSignOut() {
  stopListeners();
  await signOut(auth);
}

// ── Rendering Helpers ───────────────────────────────────────────────────────
function updateSidebarCounts() {
  const map: Record<string, number> = {
    'count-projects': state.projects.length,
    'count-design': state.designItems.length,
    'count-services': state.services.length,
    'count-reviews': state.reviews.length,
  };
  Object.entries(map).forEach(([id, val]) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  });
}

function renderAuthGate(): string {
  if (!state.authChecked) {
    return `
      <div class="auth-screen">
        <div class="auth-card">
          <img src="/assets/aistudio/Gradient_Blue_D-G_Monogram_Logo_493b6e08.png" alt="DGMODIFY Logo" class="auth-logo" />
          <h1 class="auth-title">DGMODIFY Studio Admin</h1>
          <p class="auth-subtitle">Checking admin session…</p>
        </div>
      </div>
    `;
  }

  if (state.user && !state.isAdmin) {
    return `
      <div class="auth-screen">
        <div class="auth-card">
          <img src="/assets/aistudio/Gradient_Blue_D-G_Monogram_Logo_493b6e08.png" alt="DGMODIFY Logo" class="auth-logo" />
          <h1 class="auth-title">Access Denied</h1>
          <p class="auth-subtitle">
            This account does not have administrator permissions for this workspace.
          </p>
          <div class="auth-actions">
            <button type="button" class="btn btn-primary" id="btn-sign-out-gate">Sign Out</button>
            <a href="/" class="btn btn-ghost">Return to Portfolio</a>
          </div>
        </div>
      </div>
    `;
  }

  return `
    <div class="auth-screen">
      <div class="auth-card">
        <img src="/assets/aistudio/Gradient_Blue_D-G_Monogram_Logo_493b6e08.png" alt="DGMODIFY Logo" class="auth-logo" />
        <h1 class="auth-title">DGMODIFY Admin Panel</h1>
        <p class="auth-subtitle">
          Sign in with your authorized Google account to add, edit, or delete portfolio projects, graphic &amp; photo design info, and studio details.
        </p>
        <div class="auth-actions">
          <button type="button" class="btn btn-primary" id="btn-google-login">
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="currentColor" d="M21.35 11.1h-9.18v2.92h5.27c-.23 1.48-1.72 4.35-5.27 4.35-3.17 0-5.76-2.63-5.76-5.87s2.59-5.87 5.76-5.87c1.81 0 3.02.77 3.71 1.43l2.53-2.44C16.79 4.1 14.69 3.2 12.17 3.2 7.21 3.2 3.2 7.21 3.2 12.5s4.01 9.3 8.97 9.3c5.18 0 8.61-3.64 8.61-8.77 0-.59-.06-1.04-.14-1.93z"/>
            </svg>
            Sign in with Google
          </button>
          <a href="/" class="btn btn-ghost">Return to Portfolio</a>
        </div>
      </div>
    </div>
  `;
}

function renderProjectsView(): string {
  const q = state.searchQuery.toLowerCase();
  const filtered = state.projects.filter((p) => {
    const matchesCat = state.projectCategoryFilter === 'all' || p.category === state.projectCategoryFilter;
    const matchesText =
      !q ||
      p.title.toLowerCase().includes(q) ||
      p.categoryLabel.toLowerCase().includes(q) ||
      p.client.toLowerCase().includes(q) ||
      p.toolsUsed.toLowerCase().includes(q) ||
      p.description.toLowerCase().includes(q);
    return matchesCat && matchesText;
  });

  const publishedCount = state.projects.filter((p) => p.published).length;

  return `
    <div class="view-toolbar">
      <div class="toolbar-left">
        <input type="search" id="admin-search" class="search-input" placeholder="Search projects, clients, or tools…" value="${escapeHtml(state.searchQuery)}" />
        <div class="segmented" role="tablist" aria-label="Filter projects by category">
          ${(['all', 'photo', 'graphic', 'video', 'motion'] as const)
            .map(
              (cat) => `
              <button type="button" class="seg-btn ${state.projectCategoryFilter === cat ? 'active' : ''}" data-filter-cat="${cat}">
                ${cat === 'all' ? 'All' : cat.charAt(0).toUpperCase() + cat.slice(1)}
              </button>
            `
            )
            .join('')}
        </div>
      </div>
      <div class="toolbar-summary">
        <span class="mono-num">${state.projects.length}</span> total
        <span aria-hidden="true">·</span>
        <span class="mono-num">${publishedCount}</span> live
      </div>
    </div>

    ${
      state.loadingData
        ? renderSkeletonRows(5)
        : state.projects.length === 0
        ? `
          <div class="empty-state">
            <h2>No Projects in Database Yet</h2>
            <p>Import your existing 5 DGMODIFY portfolio projects or create a brand-new project from scratch.</p>
            <div class="empty-actions">
              <button type="button" class="btn btn-primary" id="btn-seed-empty" ${state.busy ? 'disabled' : ''}>Import Existing Portfolio Data</button>
              <button type="button" class="btn btn-secondary" id="btn-new-empty">Add New Project</button>
            </div>
          </div>
        `
        : filtered.length === 0
        ? `
          <div class="empty-state">
            <h2>No Matching Projects</h2>
            <p>Try clearing your search term or switching category filters.</p>
          </div>
        `
        : `
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th style="width:52px">#</th>
                  <th>Project</th>
                  <th>Category &amp; Tools</th>
                  <th>Visibility</th>
                  <th class="col-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                ${filtered
                  .map((p) => {
                    const safeImg = p.imageUrl && isSafeImageOrDataUrl(p.imageUrl) ? p.imageUrl : '';
                    return `
                      <tr>
                        <td class="mono-num muted">${p.order}</td>
                        <td>
                          <div class="item-cell">
                            <div class="thumb-mini ${escapeHtml(p.stylePreset)}">
                              ${
                                safeImg
                                  ? `<img src="${escapeHtml(safeImg)}" alt="${escapeHtml(p.title)}" referrerpolicy="no-referrer" onerror="this.style.display='none'" />`
                                  : `<span>${escapeHtml((p.cardText || p.title).slice(0, 2).toUpperCase())}</span>`
                              }
                            </div>
                            <div class="item-text">
                              <div class="item-title">${escapeHtml(p.title)}</div>
                              <div class="item-sub">
                                ${escapeHtml(p.client || 'Personal')}
                                ${p.year ? `<span aria-hidden="true"> · </span><span class="mono-num">${escapeHtml(p.year)}</span>` : ''}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td>
                          <div class="meta-line">
                            <span>${escapeHtml(p.categoryLabel)}</span>
                            ${p.toolsUsed ? `<span aria-hidden="true"> · </span><span class="muted">${escapeHtml(p.toolsUsed)}</span>` : ''}
                          </div>
                        </td>
                        <td>
                          <button type="button" class="status-toggle ${p.published ? 'is-live' : 'is-draft'}" data-toggle-project="${escapeHtml(p.id)}">
                            ${p.published ? 'Published' : 'Draft'}
                          </button>
                        </td>
                        <td class="col-right">
                          <div class="row-actions">
                            <button type="button" class="btn-inline" data-edit-project="${escapeHtml(p.id)}">Edit</button>
                            <button type="button" class="btn-inline btn-danger-text" data-delete-project="${escapeHtml(p.id)}" data-delete-label="${escapeHtml(p.title)}">Delete</button>
                          </div>
                        </td>
                      </tr>
                    `;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
        `
    }
  `;
}

function getDesignSectionLabel(sec: DesignSection): string {
  if (sec === 'photo') return 'Photo Editing';
  if (sec === 'video') return 'Video & Motion';
  return 'Graphic Design';
}

function getMediaForDesignItem(designItemId: string): DesignMediaItem[] {
  return state.designMedia
    .filter((m) => m.designItemId === designItemId)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

function renderDesignView(): string {
  const q = state.searchQuery.toLowerCase();
  const filtered = state.designItems.filter((d) => {
    const matchesSec = state.designSectionFilter === 'all' || d.section === state.designSectionFilter;
    const matchesText =
      !q ||
      d.title.toLowerCase().includes(q) ||
      d.code.toLowerCase().includes(q) ||
      d.description.toLowerCase().includes(q);
    return matchesSec && matchesText;
  });

  const totalMedia = state.designMedia.length;

  return `
    <div class="view-toolbar">
      <div class="toolbar-left">
        <input type="search" id="admin-search" class="search-input" placeholder="Search graphic, photo, or video categories…" value="${escapeHtml(state.searchQuery)}" />
        <div class="segmented" role="tablist" aria-label="Filter design info by section">
          <button type="button" class="seg-btn ${state.designSectionFilter === 'all' ? 'active' : ''}" data-filter-section="all">All</button>
          <button type="button" class="seg-btn ${state.designSectionFilter === 'graphic' ? 'active' : ''}" data-filter-section="graphic">Graphic Design</button>
          <button type="button" class="seg-btn ${state.designSectionFilter === 'photo' ? 'active' : ''}" data-filter-section="photo">Photo Editing</button>
          <button type="button" class="seg-btn ${state.designSectionFilter === 'video' ? 'active' : ''}" data-filter-section="video">Video &amp; Motion</button>
        </div>
      </div>
      <div class="toolbar-summary">
        <span class="mono-num">${state.designItems.length}</span> categories
        <span aria-hidden="true">·</span>
        <span class="mono-num">${totalMedia}</span> works
      </div>
    </div>

    ${
      state.loadingData
        ? renderSkeletonRows(5)
        : state.designItems.length === 0
        ? `
          <div class="empty-state">
            <h2>No Design Showcase Categories Yet</h2>
            <p>Import your existing Graphic Design, Photo Editing &amp; Video categories or create a new category to add your photos and videos.</p>
            <div class="empty-actions">
              <button type="button" class="btn btn-primary" id="btn-seed-empty" ${state.busy ? 'disabled' : ''}>Import Existing Portfolio Data</button>
              <button type="button" class="btn btn-secondary" id="btn-new-empty">Add Design Category</button>
            </div>
          </div>
        `
        : filtered.length === 0
        ? `
          <div class="empty-state">
            <h2>No Matching Design Categories</h2>
            <p>Try adjusting your search or section filter.</p>
          </div>
        `
        : `
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th style="width:52px">#</th>
                  <th>Design Category</th>
                  <th>Section &amp; Gallery Media</th>
                  <th>Visibility</th>
                  <th class="col-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                ${filtered
                  .map((d) => {
                    const mediaList = getMediaForDesignItem(d.id);
                    const photoCount = mediaList.filter((m) => m.mediaType === 'photo').length;
                    const videoCount = mediaList.filter((m) => m.mediaType === 'video').length;
                    const mediaSummary = formatMediaSummary(photoCount, videoCount);
                    const firstMediaThumb = mediaList.map((m) => getMediaPreviewThumbnail(m)).find(Boolean) || '';
                    const safeImg =
                      (d.imageUrl && isSafeImageOrDataUrl(d.imageUrl) ? d.imageUrl : '') || firstMediaThumb;

                    return `
                      <tr>
                        <td class="mono-num muted">${d.order}</td>
                        <td>
                          <div class="item-cell">
                            <div class="thumb-mini ${escapeHtml(d.stylePreset)}">
                              ${
                                safeImg
                                  ? `<img src="${escapeHtml(safeImg)}" alt="${escapeHtml(d.title)}" referrerpolicy="no-referrer" onerror="this.style.display='none'" />`
                                  : `<span>${escapeHtml(d.code.slice(0, 3))}</span>`
                              }
                            </div>
                            <div class="item-text">
                              <div class="item-title">${escapeHtml(d.title)}</div>
                              <div class="item-sub mono-num">${escapeHtml(d.code)}</div>
                            </div>
                          </div>
                        </td>
                        <td>
                          <div class="meta-line">
                            <span>${escapeHtml(getDesignSectionLabel(d.section))}</span>
                            <span aria-hidden="true">·</span>
                            <span class="${mediaSummary ? '' : 'muted'}">${escapeHtml(mediaSummary || 'No photos/videos yet')}</span>
                          </div>
                        </td>
                        <td>
                          <button type="button" class="status-toggle ${d.published ? 'is-live' : 'is-draft'}" data-toggle-design="${escapeHtml(d.id)}">
                            ${d.published ? 'Published' : 'Draft'}
                          </button>
                        </td>
                        <td class="col-right">
                          <div class="row-actions">
                            <button type="button" class="btn-inline btn-accent-text" data-manage-media="${escapeHtml(d.id)}">
                              Photos &amp; Videos${mediaList.length > 0 ? ` (${mediaList.length})` : ''}
                            </button>
                            <button type="button" class="btn-inline" data-edit-design="${escapeHtml(d.id)}">Edit</button>
                            <button type="button" class="btn-inline btn-danger-text" data-delete-design="${escapeHtml(d.id)}" data-delete-label="${escapeHtml(d.title)}">Delete</button>
                          </div>
                        </td>
                      </tr>
                    `;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
        `
    }
  `;
}

function renderServicesView(): string {
  const q = state.searchQuery.toLowerCase();
  const filtered = state.services.filter(
    (s) => !q || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q)
  );

  return `
    <div class="view-toolbar">
      <div class="toolbar-left">
        <input type="search" id="admin-search" class="search-input" placeholder="Search services…" value="${escapeHtml(state.searchQuery)}" />
      </div>
      <div class="toolbar-summary">
        <span class="mono-num">${state.services.length}</span> services
      </div>
    </div>

    ${
      state.loadingData
        ? renderSkeletonRows(5)
        : state.services.length === 0
        ? `
          <div class="empty-state">
            <h2>No Services Configured Yet</h2>
            <p>Import your 6 existing DGMODIFY services or create a custom service offering.</p>
            <div class="empty-actions">
              <button type="button" class="btn btn-primary" id="btn-seed-empty" ${state.busy ? 'disabled' : ''}>Import Existing Portfolio Data</button>
              <button type="button" class="btn btn-secondary" id="btn-new-empty">Add Service</button>
            </div>
          </div>
        `
        : `
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th style="width:52px">#</th>
                  <th>Service</th>
                  <th>Description</th>
                  <th>Visibility</th>
                  <th class="col-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                ${filtered
                  .map(
                    (s) => `
                    <tr>
                      <td class="mono-num muted">${s.order}</td>
                      <td>
                        <div class="item-cell">
                          <div class="service-mini-icon">${getServiceIconSvg(s.icon)}</div>
                          <div class="item-title">${escapeHtml(s.name)}</div>
                        </div>
                      </td>
                      <td class="muted">${escapeHtml(s.description)}</td>
                      <td>
                        <button type="button" class="status-toggle ${s.published ? 'is-live' : 'is-draft'}" data-toggle-service="${escapeHtml(s.id)}">
                          ${s.published ? 'Published' : 'Draft'}
                        </button>
                      </td>
                      <td class="col-right">
                        <div class="row-actions">
                          <button type="button" class="btn-inline" data-edit-service="${escapeHtml(s.id)}">Edit</button>
                          <button type="button" class="btn-inline btn-danger-text" data-delete-service="${escapeHtml(s.id)}" data-delete-label="${escapeHtml(s.name)}">Delete</button>
                        </div>
                      </td>
                    </tr>
                  `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        `
    }
  `;
}

function renderReviewsView(): string {
  const q = state.searchQuery.toLowerCase();
  const filtered = state.reviews.filter((r) => {
    const matchesStatus =
      state.reviewStatusFilter === 'all' ||
      (state.reviewStatusFilter === 'published' ? r.published : !r.published);
    const matchesText =
      !q ||
      r.authorName.toLowerCase().includes(q) ||
      r.authorRole.toLowerCase().includes(q) ||
      r.serviceType.toLowerCase().includes(q) ||
      r.message.toLowerCase().includes(q);
    return matchesStatus && matchesText;
  });

  const liveCount = state.reviews.filter((r) => r.published).length;

  return `
    <div class="view-toolbar">
      <div class="toolbar-left">
        <input type="search" id="admin-search" class="search-input" placeholder="Search customer name, service, or feedback…" value="${escapeHtml(state.searchQuery)}" />
        <div class="segmented" role="tablist" aria-label="Filter reviews by visibility">
          <button type="button" class="seg-btn ${state.reviewStatusFilter === 'all' ? 'active' : ''}" data-filter-review="all">All</button>
          <button type="button" class="seg-btn ${state.reviewStatusFilter === 'published' ? 'active' : ''}" data-filter-review="published">Published</button>
          <button type="button" class="seg-btn ${state.reviewStatusFilter === 'hidden' ? 'active' : ''}" data-filter-review="hidden">Hidden</button>
        </div>
      </div>
      <div class="toolbar-summary">
        <span class="mono-num">${state.reviews.length}</span> total
        <span aria-hidden="true">·</span>
        <span class="mono-num">${liveCount}</span> live
      </div>
    </div>

    ${
      state.loadingData
        ? renderSkeletonRows(4)
        : state.reviews.length === 0
        ? `
          <div class="empty-state">
            <h2>No Customer Reviews Yet</h2>
            <p>Reviews submitted by visitors on your portfolio will appear here automatically, or you can add a client testimonial manually.</p>
            <div class="empty-actions">
              <button type="button" class="btn btn-primary" id="btn-new-empty">Add Customer Review</button>
            </div>
          </div>
        `
        : filtered.length === 0
        ? `
          <div class="empty-state">
            <h2>No Matching Reviews</h2>
            <p>Try clearing your search or switching visibility filter.</p>
          </div>
        `
        : `
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Client</th>
                  <th>Rating &amp; Service</th>
                  <th>Feedback</th>
                  <th>Visibility</th>
                  <th class="col-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                ${filtered
                  .map((r) => {
                    const stars = '★'.repeat(Math.min(Math.max(Math.round(r.rating), 1), 5)) + '☆'.repeat(5 - Math.min(Math.max(Math.round(r.rating), 1), 5));
                    return `
                      <tr>
                        <td>
                          <div class="item-text">
                            <div class="item-title">${escapeHtml(r.authorName)}</div>
                            <div class="item-sub">${escapeHtml(r.authorRole || 'Client')}</div>
                          </div>
                        </td>
                        <td>
                          <div class="meta-line">
                            <span class="review-stars-inline" aria-label="${r.rating} stars">${stars}</span>
                            <span aria-hidden="true">·</span>
                            <span class="muted">${escapeHtml(r.serviceType)}</span>
                          </div>
                        </td>
                        <td class="muted"><span class="truncate-inline" title="${escapeHtml(r.message)}">${escapeHtml(r.message)}</span></td>
                        <td>
                          <button type="button" class="status-toggle ${r.published ? 'is-live' : 'is-draft'}" data-toggle-review="${escapeHtml(r.id)}">
                            ${r.published ? 'Published' : 'Hidden'}
                          </button>
                        </td>
                        <td class="col-right">
                          <div class="row-actions">
                            <button type="button" class="btn-inline" data-edit-review="${escapeHtml(r.id)}">Edit</button>
                            <button type="button" class="btn-inline btn-danger-text" data-delete-review="${escapeHtml(r.id)}" data-delete-label="${escapeHtml(r.authorName)}'s review">Delete</button>
                          </div>
                        </td>
                      </tr>
                    `;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
        `
    }
  `;
}

function renderSettingsView(): string {
  const s = state.settings;
  return `
    <form id="settings-form" class="settings-form">
      <div class="settings-group">
        <div class="settings-group-header">
          <h2>Hero &amp; Identity Copy</h2>
          <p>Controls the top hero headline caption, creative roles, and intro statement.</p>
        </div>
        <div class="form-grid-2">
          <label class="field">
            <span>Hero Greeting Tag</span>
            <input type="text" name="heroTag" maxlength="60" required value="${escapeHtml(s.heroTag)}" />
          </label>
          <label class="field">
            <span>Creative Roles (separate with •)</span>
            <input type="text" name="heroRoles" maxlength="200" required value="${escapeHtml(s.heroRoles)}" />
          </label>
        </div>
        <label class="field">
          <span>Hero Tagline Description</span>
          <textarea name="heroDescription" rows="3" maxlength="400" required>${escapeHtml(s.heroDescription)}</textarea>
        </label>
      </div>

      <div class="settings-group">
        <div class="settings-group-header">
          <h2>Graphic Design Statement &amp; About Me</h2>
          <p>Controls your design philosophy, academic background, and studio motto.</p>
        </div>
        <div class="form-grid-2">
          <label class="field">
            <span>Graphic Design Section Heading</span>
            <textarea name="graphicHeading" rows="3" maxlength="120" required>${escapeHtml(s.graphicHeading)}</textarea>
          </label>
          <label class="field">
            <span>Graphic Design Statement</span>
            <textarea name="graphicStatement" rows="3" maxlength="600" required>${escapeHtml(s.graphicStatement)}</textarea>
          </label>
        </div>
        <label class="field">
          <span>About Bio — Paragraph 1</span>
          <textarea name="aboutParagraph1" rows="3" maxlength="800" required>${escapeHtml(s.aboutParagraph1)}</textarea>
        </label>
        <label class="field">
          <span>About Bio — Paragraph 2</span>
          <textarea name="aboutParagraph2" rows="3" maxlength="800" required>${escapeHtml(s.aboutParagraph2)}</textarea>
        </label>
        <label class="field">
          <span>Studio Motto</span>
          <input type="text" name="aboutMotto" maxlength="160" required value="${escapeHtml(s.aboutMotto)}" />
        </label>
      </div>

      <div class="settings-group">
        <div class="settings-group-header">
          <h2>Contact &amp; Social Channels</h2>
          <p>Public studio contact information and social links shown on the portfolio.</p>
        </div>
        <div class="form-grid-2">
          <label class="field">
            <span>CTA Heading</span>
            <textarea name="ctaHeading" rows="2" maxlength="120" required>${escapeHtml(s.ctaHeading)}</textarea>
          </label>
          <label class="field">
            <span>CTA Subtext</span>
            <textarea name="ctaSubtext" rows="2" maxlength="240" required>${escapeHtml(s.ctaSubtext)}</textarea>
          </label>
          <label class="field">
            <span>Studio Email</span>
            <input type="email" name="businessEmail" maxlength="120" value="${escapeHtml(s.businessEmail)}" />
          </label>
          <label class="field">
            <span>Phone Number</span>
            <input type="text" name="businessPhone" maxlength="40" value="${escapeHtml(s.businessPhone)}" />
          </label>
          <label class="field">
            <span>Location</span>
            <input type="text" name="studioLocation" maxlength="120" value="${escapeHtml(s.studioLocation)}" />
          </label>
          <label class="field">
            <span>Availability Status</span>
            <input type="text" name="availabilityText" maxlength="120" value="${escapeHtml(s.availabilityText)}" />
          </label>
          <label class="field">
            <span>CV / Resume URL</span>
            <input type="text" name="cvUrl" maxlength="1000" placeholder="https://..." value="${escapeHtml(s.cvUrl)}" />
          </label>
          <label class="field">
            <span>YouTube Channel URL</span>
            <input type="text" name="youtubeUrl" maxlength="300" value="${escapeHtml(s.youtubeUrl)}" />
          </label>
          <label class="field">
            <span>Facebook URL</span>
            <input type="text" name="facebookUrl" maxlength="300" value="${escapeHtml(s.facebookUrl)}" />
          </label>
          <label class="field">
            <span>Instagram URL</span>
            <input type="text" name="instagramUrl" maxlength="300" value="${escapeHtml(s.instagramUrl)}" />
          </label>
          <label class="field">
            <span>TikTok URL</span>
            <input type="text" name="tiktokUrl" maxlength="300" value="${escapeHtml(s.tiktokUrl)}" />
          </label>
          <label class="field">
            <span>Behance URL</span>
            <input type="text" name="behanceUrl" maxlength="300" value="${escapeHtml(s.behanceUrl)}" />
          </label>
        </div>
      </div>

      <div class="settings-footer">
        <button type="submit" class="btn btn-primary" id="btn-save-settings">Save Profile &amp; Site Info</button>
      </div>
    </form>
  `;
}

function renderSkeletonRows(count: number): string {
  return `
    <div class="skeleton-list">
      ${Array.from({ length: count })
        .map(() => `<div class="skeleton-row"></div>`)
        .join('')}
    </div>
  `;
}

function renderMainContent() {
  const host = document.getElementById('admin-main-content');
  const crumb = document.getElementById('admin-breadcrumb-current');
  const primaryBtn = document.getElementById('btn-top-primary') as HTMLButtonElement | null;
  if (!host) return;

  const titles: Record<AdminTab, string> = {
    projects: 'Projects',
    design: 'Design Info',
    services: 'Services',
    reviews: 'Customer Reviews',
    settings: 'Site & Profile Info',
  };
  if (crumb) crumb.textContent = titles[state.activeTab];

  if (primaryBtn) {
    if (state.activeTab === 'projects') {
      primaryBtn.style.display = 'inline-flex';
      primaryBtn.textContent = 'New Project';
    } else if (state.activeTab === 'design') {
      primaryBtn.style.display = 'inline-flex';
      primaryBtn.textContent = 'New Design Item';
    } else if (state.activeTab === 'services') {
      primaryBtn.style.display = 'inline-flex';
      primaryBtn.textContent = 'New Service';
    } else if (state.activeTab === 'reviews') {
      primaryBtn.style.display = 'inline-flex';
      primaryBtn.textContent = 'New Review';
    } else {
      primaryBtn.style.display = 'none';
    }
  }

  let bodyHtml = '';
  if (state.errorBanner) {
    bodyHtml += `
      <div class="error-banner" role="alert">
        <span>${escapeHtml(state.errorBanner)}</span>
        <button type="button" class="btn-inline" id="btn-dismiss-error">Dismiss</button>
      </div>
    `;
  }

  if (state.activeTab === 'projects') bodyHtml += renderProjectsView();
  else if (state.activeTab === 'design') bodyHtml += renderDesignView();
  else if (state.activeTab === 'services') bodyHtml += renderServicesView();
  else if (state.activeTab === 'reviews') bodyHtml += renderReviewsView();
  else bodyHtml += renderSettingsView();

  host.innerHTML = bodyHtml;
  bindMainContentEvents();
}

function bindMainContentEvents() {
  const dismissErr = document.getElementById('btn-dismiss-error');
  dismissErr?.addEventListener('click', () => {
    state.errorBanner = null;
    renderMainContent();
  });

  const searchInput = document.getElementById('admin-search') as HTMLInputElement | null;
  searchInput?.addEventListener('input', (e) => {
    state.searchQuery = (e.target as HTMLInputElement).value;
    const pos = searchInput.selectionStart;
    renderMainContent();
    const nextInput = document.getElementById('admin-search') as HTMLInputElement | null;
    if (nextInput) {
      nextInput.focus();
      if (pos !== null) nextInput.setSelectionRange(pos, pos);
    }
  });

  document.querySelectorAll<HTMLButtonElement>('[data-filter-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.projectCategoryFilter = btn.dataset.filterCat as 'all' | ProjectCategory;
      renderMainContent();
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-filter-section]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.designSectionFilter = btn.dataset.filterSection as 'all' | DesignSection;
      renderMainContent();
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-filter-review]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.reviewStatusFilter = btn.dataset.filterReview as 'all' | 'published' | 'hidden';
      renderMainContent();
    });
  });

  document.getElementById('btn-seed-empty')?.addEventListener('click', () => {
    void seedInitialPortfolioData();
  });

  document.getElementById('btn-new-empty')?.addEventListener('click', () => {
    openCreateDrawerForActiveTab();
  });

  // Project row actions
  document.querySelectorAll<HTMLButtonElement>('[data-toggle-project]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = state.projects.find((p) => p.id === btn.dataset.toggleProject);
      if (item) void toggleProjectPublished(item);
    });
  });
  document.querySelectorAll<HTMLButtonElement>('[data-edit-project]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.drawerMode = { kind: 'project', editingId: btn.dataset.editProject || null };
      renderDrawer();
    });
  });
  document.querySelectorAll<HTMLButtonElement>('[data-delete-project]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.deleteConfirm = {
        kind: 'project',
        id: btn.dataset.deleteProject || '',
        label: btn.dataset.deleteLabel || 'this project',
      };
      renderDeleteModal();
    });
  });

  // Design row actions
  document.querySelectorAll<HTMLButtonElement>('[data-manage-media]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.manageMedia || '';
      const item = state.designItems.find((d) => d.id === id);
      if (!item) return;
      state.drawerMode = {
        kind: 'design-media',
        designItemId: id,
        mediaTab: item.section === 'video' ? 'video' : 'photo',
        editingMediaId: null,
      };
      renderDrawer();
    });
  });
  document.querySelectorAll<HTMLButtonElement>('[data-toggle-design]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = state.designItems.find((d) => d.id === btn.dataset.toggleDesign);
      if (item) void toggleDesignPublished(item);
    });
  });
  document.querySelectorAll<HTMLButtonElement>('[data-edit-design]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.drawerMode = { kind: 'design', editingId: btn.dataset.editDesign || null };
      renderDrawer();
    });
  });
  document.querySelectorAll<HTMLButtonElement>('[data-delete-design]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.deleteConfirm = {
        kind: 'design',
        id: btn.dataset.deleteDesign || '',
        label: btn.dataset.deleteLabel || 'this design item',
      };
      renderDeleteModal();
    });
  });

  // Service row actions
  document.querySelectorAll<HTMLButtonElement>('[data-toggle-service]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = state.services.find((s) => s.id === btn.dataset.toggleService);
      if (item) void toggleServicePublished(item);
    });
  });
  document.querySelectorAll<HTMLButtonElement>('[data-edit-service]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.drawerMode = { kind: 'service', editingId: btn.dataset.editService || null };
      renderDrawer();
    });
  });
  document.querySelectorAll<HTMLButtonElement>('[data-delete-service]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.deleteConfirm = {
        kind: 'service',
        id: btn.dataset.deleteService || '',
        label: btn.dataset.deleteLabel || 'this service',
      };
      renderDeleteModal();
    });
  });

  // Review row actions
  document.querySelectorAll<HTMLButtonElement>('[data-toggle-review]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = state.reviews.find((r) => r.id === btn.dataset.toggleReview);
      if (item) void toggleReviewPublished(item);
    });
  });
  document.querySelectorAll<HTMLButtonElement>('[data-edit-review]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.drawerMode = { kind: 'review', editingId: btn.dataset.editReview || null };
      renderDrawer();
    });
  });
  document.querySelectorAll<HTMLButtonElement>('[data-delete-review]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.deleteConfirm = {
        kind: 'review',
        id: btn.dataset.deleteReview || '',
        label: btn.dataset.deleteLabel || 'this review',
      };
      renderDeleteModal();
    });
  });

  // Settings form submit
  const settingsForm = document.getElementById('settings-form') as HTMLFormElement | null;
  settingsForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = document.getElementById('btn-save-settings') as HTMLButtonElement | null;
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Saving…';
    }
    const fd = new FormData(settingsForm);
    try {
      await saveSiteSettings({
        heroTag: String(fd.get('heroTag') || ''),
        heroRoles: String(fd.get('heroRoles') || ''),
        heroDescription: String(fd.get('heroDescription') || ''),
        graphicHeading: String(fd.get('graphicHeading') || ''),
        graphicStatement: String(fd.get('graphicStatement') || ''),
        aboutParagraph1: String(fd.get('aboutParagraph1') || ''),
        aboutParagraph2: String(fd.get('aboutParagraph2') || ''),
        aboutMotto: String(fd.get('aboutMotto') || ''),
        ctaHeading: String(fd.get('ctaHeading') || ''),
        ctaSubtext: String(fd.get('ctaSubtext') || ''),
        businessEmail: String(fd.get('businessEmail') || ''),
        businessPhone: String(fd.get('businessPhone') || ''),
        studioLocation: String(fd.get('studioLocation') || ''),
        availabilityText: String(fd.get('availabilityText') || ''),
        cvUrl: String(fd.get('cvUrl') || ''),
        facebookUrl: String(fd.get('facebookUrl') || ''),
        instagramUrl: String(fd.get('instagramUrl') || ''),
        youtubeUrl: String(fd.get('youtubeUrl') || ''),
        tiktokUrl: String(fd.get('tiktokUrl') || ''),
        behanceUrl: String(fd.get('behanceUrl') || ''),
      });
    } catch (err) {
      showToast(formatReadableError(err), 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Save Profile & Site Info';
      }
    }
  });
}

function openCreateDrawerForActiveTab() {
  if (state.activeTab === 'projects') {
    state.drawerMode = { kind: 'project', editingId: null };
  } else if (state.activeTab === 'design') {
    state.drawerMode = { kind: 'design', editingId: null };
  } else if (state.activeTab === 'services') {
    state.drawerMode = { kind: 'service', editingId: null };
  } else if (state.activeTab === 'reviews') {
    state.drawerMode = { kind: 'review', editingId: null };
  }
  renderDrawer();
}

function renderImageFieldWithUpload(opts: {
  label: string;
  inputId: string;
  fileInputId: string;
  previewId: string;
  name: string;
  value: string;
  placeholder: string;
}): string {
  const safeVal = opts.value && isSafeImageOrDataUrl(opts.value) ? opts.value : '';
  const isData = safeVal.startsWith('data:image/');
  return `
    <div class="field">
      <span>${escapeHtml(opts.label)}</span>
      <div class="upload-inline-row">
        <input type="text" name="${escapeHtml(opts.name)}" id="${escapeHtml(opts.inputId)}" maxlength="350000"
          placeholder="${escapeHtml(opts.placeholder)}" value="${escapeHtml(opts.value)}" />
        <label class="file-trigger">
          <span>Upload Photo</span>
          <input type="file" id="${escapeHtml(opts.fileInputId)}" accept="image/jpeg,image/png,image/webp,image/gif" />
        </label>
      </div>
      <div id="${escapeHtml(opts.previewId)}">
        ${
          safeVal
            ? `
              <div class="cover-preview-strip">
                <img src="${escapeHtml(safeVal)}" alt="Preview" referrerpolicy="no-referrer" />
                <div class="cover-preview-meta">${isData ? `Uploaded photo (${Math.round(safeVal.length / 1024)} KB)` : escapeHtml(safeVal)}</div>
                <button type="button" class="btn-inline btn-danger-text" data-clear-img="${escapeHtml(opts.inputId)}">Clear</button>
              </div>
            `
            : ''
        }
      </div>
    </div>
  `;
}

function bindImageUploadControl(inputId: string, fileInputId: string, previewId: string) {
  const textInput = document.getElementById(inputId) as HTMLInputElement | null;
  const fileInput = document.getElementById(fileInputId) as HTMLInputElement | null;
  const previewHost = document.getElementById(previewId);
  if (!textInput || !previewHost) return;

  const updatePreview = () => {
    const val = textInput.value.trim();
    if (val && isSafeImageOrDataUrl(val)) {
      const isData = val.startsWith('data:image/');
      previewHost.innerHTML = `
        <div class="cover-preview-strip">
          <img src="${escapeHtml(val)}" alt="Preview" referrerpolicy="no-referrer" />
          <div class="cover-preview-meta">${isData ? `Uploaded photo (${Math.round(val.length / 1024)} KB)` : escapeHtml(val)}</div>
          <button type="button" class="btn-inline btn-danger-text" data-clear-img="${escapeHtml(inputId)}">Clear</button>
        </div>
      `;
      previewHost.querySelector<HTMLButtonElement>('[data-clear-img]')?.addEventListener('click', () => {
        textInput.value = '';
        updatePreview();
      });
    } else {
      previewHost.innerHTML = '';
    }
  };

  previewHost.querySelector<HTMLButtonElement>('[data-clear-img]')?.addEventListener('click', () => {
    textInput.value = '';
    updatePreview();
  });

  textInput.addEventListener('input', updatePreview);

  fileInput?.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      showToast('Compressing photo…');
      const dataUrl = await compressImageFileToDataUrl(file);
      textInput.value = dataUrl;
      updatePreview();
      showToast('Photo ready — save to publish.');
    } catch (err) {
      showToast(formatReadableError(err), 'error');
    } finally {
      fileInput.value = '';
    }
  });
}

function renderMediaCardsMarkup(designItemId: string): string {
  const items = getMediaForDesignItem(designItemId);
  if (items.length === 0) {
    return `
      <div class="empty-state" style="padding:28px 18px">
        <h2 style="font-size:15px">No Photos or Videos Yet</h2>
        <p style="margin-bottom:0;font-size:13px">Upload photos from your computer/phone or add YouTube, Shorts, Vimeo, Google Drive, or MP4 video links above.</p>
      </div>
    `;
  }

  return `
    <div class="media-grid-admin">
      ${items
        .map((m) => {
          const thumb = getMediaPreviewThumbnail(m);
          const videoInfo = m.mediaType === 'video' ? parseVideoEmbed(m.mediaUrl) : null;
          const kindLabel = m.mediaType === 'video' ? videoInfo?.label || 'Video' : 'Photo';
          return `
            <div class="media-card-admin">
              <div class="media-card-thumb">
                ${
                  thumb
                    ? `<img src="${escapeHtml(thumb)}" alt="${escapeHtml(m.title)}" referrerpolicy="no-referrer" onerror="this.style.display='none'" />`
                    : `<span class="muted" style="font-size:12px">${m.mediaType === 'video' ? 'Video Link' : 'Photo'}</span>`
                }
                ${m.mediaType === 'video' ? `<span class="media-video-indicator" aria-hidden="true">▶</span>` : ''}
              </div>
              <div class="media-card-body">
                <div class="media-card-title" title="${escapeHtml(m.title)}">${escapeHtml(m.title)}</div>
                <div class="media-card-meta">
                  <span>${escapeHtml(kindLabel)}</span>
                  <span aria-hidden="true">·</span>
                  <span class="mono-num">#${m.order}</span>
                </div>
                <div class="media-card-actions">
                  <button type="button" class="status-toggle ${m.published ? 'is-live' : 'is-draft'}" data-toggle-media="${escapeHtml(m.id)}">
                    ${m.published ? 'Published' : 'Hidden'}
                  </button>
                  <div class="row-actions">
                    <button type="button" class="btn-inline" data-edit-media="${escapeHtml(m.id)}">Edit</button>
                    <button type="button" class="btn-inline btn-danger-text" data-delete-media="${escapeHtml(m.id)}" data-delete-label="${escapeHtml(m.title)}">Delete</button>
                  </div>
                </div>
              </div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

function bindMediaGridEvents() {
  document.querySelectorAll<HTMLButtonElement>('[data-toggle-media]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = state.designMedia.find((m) => m.id === btn.dataset.toggleMedia);
      if (item) void toggleDesignMediaPublished(item);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-edit-media]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.drawerMode?.kind !== 'design-media') return;
      const item = state.designMedia.find((m) => m.id === btn.dataset.editMedia);
      if (!item) return;
      state.drawerMode = {
        kind: 'design-media',
        designItemId: state.drawerMode.designItemId,
        mediaTab: item.mediaType,
        editingMediaId: item.id,
      };
      renderDrawer();
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-delete-media]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.deleteConfirm = {
        kind: 'design-media',
        id: btn.dataset.deleteMedia || '',
        label: btn.dataset.deleteLabel || 'this item',
      };
      renderDeleteModal();
    });
  });
}

function refreshMediaGridInDrawer() {
  if (state.drawerMode?.kind !== 'design-media') return;
  const host = document.getElementById('design-media-grid-host');
  const countEl = document.getElementById('design-media-count-summary');
  if (!host) return;
  const list = getMediaForDesignItem(state.drawerMode.designItemId);
  const photos = list.filter((m) => m.mediaType === 'photo').length;
  const videos = list.filter((m) => m.mediaType === 'video').length;
  if (countEl) {
    countEl.textContent = formatMediaSummary(photos, videos) || '0 items';
  }
  host.innerHTML = renderMediaCardsMarkup(state.drawerMode.designItemId);
  bindMediaGridEvents();
}

function renderDesignMediaDrawer(
  host: HTMLElement,
  mode: Extract<DrawerState, { kind: 'design-media' }>
) {
  const category = state.designItems.find((d) => d.id === mode.designItemId);
  if (!category) {
    state.drawerMode = null;
    host.innerHTML = '';
    return;
  }

  const existingList = getMediaForDesignItem(category.id);
  const editingMedia = mode.editingMediaId
    ? existingList.find((m) => m.id === mode.editingMediaId) || null
    : null;
  const activeTab: DesignMediaType = editingMedia ? editingMedia.mediaType : mode.mediaTab;
  const nextOrder = editingMedia ? editingMedia.order : existingList.length + 1;
  const photoCount = existingList.filter((m) => m.mediaType === 'photo').length;
  const videoCount = existingList.filter((m) => m.mediaType === 'video').length;

  host.innerHTML = `
    <div class="drawer-backdrop" id="drawer-backdrop"></div>
    <aside class="drawer drawer--wide" role="dialog" aria-modal="true" aria-label="${escapeHtml(category.title)} Media Gallery">
      <div class="drawer-header">
        <div>
          <h2>${escapeHtml(category.title)} — Photos &amp; Videos</h2>
          <div class="drawer-subtitle">${escapeHtml(getDesignSectionLabel(category.section))} · Works added here display live on your portfolio</div>
        </div>
        <button type="button" class="icon-close" id="btn-drawer-close" aria-label="Close">✕</button>
      </div>

      <div class="drawer-body">
        <div class="media-add-panel">
          <div class="media-mode-row">
            <div class="segmented" role="tablist" aria-label="Choose photo or video">
              <button type="button" class="seg-btn ${activeTab === 'photo' ? 'active' : ''}" data-media-tab="photo">Add Photo</button>
              <button type="button" class="seg-btn ${activeTab === 'video' ? 'active' : ''}" data-media-tab="video">Add Video</button>
            </div>
            ${
              editingMedia
                ? `<button type="button" class="btn-inline" id="btn-cancel-media-edit">Cancel Edit</button>`
                : ''
            }
          </div>

          ${
            activeTab === 'photo' && !editingMedia
              ? `
                <label class="media-dropzone" id="multi-photo-dropzone">
                  <span class="media-dropzone-title">Quick Upload Photos from Computer or Phone</span>
                  <span class="media-dropzone-sub">Select one or multiple JPG, PNG, or WebP images — automatically optimized &amp; published</span>
                  <input type="file" id="multi-photo-input" accept="image/jpeg,image/png,image/webp,image/gif" multiple />
                </label>
              `
              : ''
          }

          <form id="media-item-form" style="display:flex;flex-direction:column;gap:12px">
            <div class="form-grid-2">
              <label class="field">
                <span>${activeTab === 'video' ? 'Video Title *' : 'Photo Title *'}</span>
                <input type="text" name="title" id="media-title-input" required maxlength="120"
                  placeholder="${activeTab === 'video' ? 'e.g. Brand Promo Reel' : 'e.g. Music Concert Poster'}"
                  value="${escapeHtml(editingMedia?.title || '')}" />
              </label>
              <label class="field">
                <span>Display Order</span>
                <input type="number" name="order" min="0" max="9999" value="${nextOrder}" />
              </label>
            </div>

            ${
              activeTab === 'photo'
                ? renderImageFieldWithUpload({
                    label: 'Photo File or Image URL *',
                    inputId: 'media-url-input',
                    fileInputId: 'media-photo-file',
                    previewId: 'media-photo-preview',
                    name: 'mediaUrl',
                    value: editingMedia?.mediaType === 'photo' ? editingMedia.mediaUrl : '',
                    placeholder: 'Upload a photo or paste https://... image URL',
                  })
                : `
                  <label class="field">
                    <span>Video Link (YouTube, Shorts, Vimeo, Google Drive, or Direct MP4) *</span>
                    <input type="text" name="mediaUrl" id="media-video-url-input" required maxlength="1000"
                      placeholder="https://www.youtube.com/watch?v=... or Shorts / Drive / MP4 URL"
                      value="${escapeHtml(editingMedia?.mediaType === 'video' ? editingMedia.mediaUrl : '')}" />
                  </label>
                  <div id="media-video-detect-preview"></div>
                  ${renderImageFieldWithUpload({
                    label: 'Custom Video Thumbnail (optional — YouTube auto-fills thumbnail)',
                    inputId: 'media-thumb-input',
                    fileInputId: 'media-thumb-file',
                    previewId: 'media-thumb-preview',
                    name: 'thumbnailUrl',
                    value: editingMedia?.thumbnailUrl || '',
                    placeholder: 'Leave blank for auto thumbnail, or upload/paste image',
                  })}
                `
            }

            <label class="field">
              <span>Caption / Notes (optional)</span>
              <textarea name="caption" rows="2" maxlength="500" placeholder="Short description, client, or tools used…">${escapeHtml(editingMedia?.caption || '')}</textarea>
            </label>

            <div class="media-mode-row">
              <label class="checkbox-field">
                <input type="checkbox" name="published" ${editingMedia ? (editingMedia.published ? 'checked' : '') : 'checked'} />
                <span>Show on live portfolio</span>
              </label>
              <button type="submit" class="btn btn-primary" id="btn-save-media-item">
                ${editingMedia ? 'Save Media Changes' : activeTab === 'video' ? 'Add Video to Category' : 'Add Photo to Category'}
              </button>
            </div>
          </form>
        </div>

        <div class="media-list-header">
          <h3>Category Gallery</h3>
          <span class="muted" id="design-media-count-summary">${escapeHtml(formatMediaSummary(photoCount, videoCount) || '0 items')}</span>
        </div>
        <div id="design-media-grid-host">
          ${renderMediaCardsMarkup(category.id)}
        </div>
      </div>
    </aside>
  `;

  const close = () => {
    state.drawerMode = null;
    renderDrawer();
  };
  document.getElementById('drawer-backdrop')?.addEventListener('click', close);
  document.getElementById('btn-drawer-close')?.addEventListener('click', close);

  document.querySelectorAll<HTMLButtonElement>('[data-media-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.drawerMode = {
        kind: 'design-media',
        designItemId: category.id,
        mediaTab: btn.dataset.mediaTab === 'video' ? 'video' : 'photo',
        editingMediaId: null,
      };
      renderDrawer();
    });
  });

  document.getElementById('btn-cancel-media-edit')?.addEventListener('click', () => {
    state.drawerMode = {
      kind: 'design-media',
      designItemId: category.id,
      mediaTab: activeTab,
      editingMediaId: null,
    };
    renderDrawer();
  });

  if (activeTab === 'photo') {
    bindImageUploadControl('media-url-input', 'media-photo-file', 'media-photo-preview');
  } else {
    bindImageUploadControl('media-thumb-input', 'media-thumb-file', 'media-thumb-preview');
    const videoUrlInput = document.getElementById('media-video-url-input') as HTMLInputElement | null;
    const detectHost = document.getElementById('media-video-detect-preview');
    const updateVideoPreview = () => {
      if (!videoUrlInput || !detectHost) return;
      const info = parseVideoEmbed(videoUrlInput.value.trim());
      if (!info) {
        detectHost.innerHTML = '';
        return;
      }
      detectHost.innerHTML = `
        <div class="cover-preview-strip">
          ${
            info.thumbnailUrl
              ? `<img src="${escapeHtml(info.thumbnailUrl)}" alt="Video thumbnail" referrerpolicy="no-referrer" onerror="this.style.display='none'" />`
              : ''
          }
          <div class="cover-preview-meta">Detected: ${escapeHtml(info.label)}${info.embedUrl ? ' · Plays inline on portfolio' : ' · Opens external link'}</div>
        </div>
      `;
    };
    videoUrlInput?.addEventListener('input', updateVideoPreview);
    updateVideoPreview();
  }

  // Multi-photo batch upload
  const multiInput = document.getElementById('multi-photo-input') as HTMLInputElement | null;
  multiInput?.addEventListener('change', async () => {
    const files = Array.from(multiInput.files || []);
    if (files.length === 0) return;

    const dropTitle = document.querySelector('#multi-photo-dropzone .media-dropzone-title');
    if (dropTitle) dropTitle.textContent = `Uploading ${files.length} photo${files.length > 1 ? 's' : ''}…`;

    let uploaded = 0;
    let baseOrder = getMediaForDesignItem(category.id).length + 1;
    for (const file of files) {
      try {
        const dataUrl = await compressImageFileToDataUrl(file);
        const cleanTitle =
          file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 120) ||
          `${category.title} #${baseOrder}`;
        await saveDesignMediaItem(null, {
          designItemId: category.id,
          mediaType: 'photo',
          title: cleanTitle,
          caption: '',
          mediaUrl: dataUrl,
          thumbnailUrl: '',
          order: baseOrder++,
          published: true,
        });
        uploaded++;
      } catch (err) {
        showToast(`${file.name}: ${formatReadableError(err)}`, 'error');
      }
    }

    multiInput.value = '';
    if (dropTitle) dropTitle.textContent = 'Quick Upload Photos from Computer or Phone';
    if (uploaded > 1) {
      showToast(`Uploaded ${uploaded} photos to ${category.title}`);
    }
  });

  // Single photo/video form submit
  const mediaForm = document.getElementById('media-item-form') as HTMLFormElement | null;
  mediaForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const saveBtn = document.getElementById('btn-save-media-item') as HTMLButtonElement | null;
    const origText = saveBtn?.textContent || 'Save';
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving…';
    }
    const fd = new FormData(mediaForm);
    try {
      await saveDesignMediaItem(editingMedia ? editingMedia.id : null, {
        designItemId: category.id,
        mediaType: activeTab,
        title: String(fd.get('title') || ''),
        caption: String(fd.get('caption') || ''),
        mediaUrl: String(fd.get('mediaUrl') || ''),
        thumbnailUrl: String(fd.get('thumbnailUrl') || ''),
        order: Number(fd.get('order') || nextOrder),
        published: fd.get('published') === 'on',
      });
      state.drawerMode = {
        kind: 'design-media',
        designItemId: category.id,
        mediaTab: activeTab,
        editingMediaId: null,
      };
      renderDrawer();
    } catch (err) {
      showToast(formatReadableError(err), 'error');
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = origText;
      }
    }
  });

  bindMediaGridEvents();
}

// ── Slide-Over Editor Drawer ────────────────────────────────────────────────
function renderDrawer() {
  const host = document.getElementById('admin-drawer-host');
  if (!host) return;
  if (!state.drawerMode) {
    host.innerHTML = '';
    return;
  }

  if (state.drawerMode.kind === 'design-media') {
    renderDesignMediaDrawer(host, state.drawerMode);
    return;
  }

  const { kind, editingId } = state.drawerMode;
  let title = '';
  let formInner = '';
  let extraFooterHtml = '';

  if (kind === 'project') {
    const existing = editingId ? state.projects.find((p) => p.id === editingId) : null;
    title = existing ? 'Edit Project' : 'Add New Project';
    const nextOrder = existing ? existing.order : state.projects.length + 1;
    const cat = existing?.category || 'graphic';
    const preset = existing?.stylePreset || 'proj-1';

    formInner = `
      <label class="field">
        <span>Project Title *</span>
        <input type="text" name="title" required maxlength="120" placeholder="e.g. Cyberpunk Poster Campaign" value="${escapeHtml(existing?.title || '')}" />
      </label>
      <div class="form-grid-2">
        <label class="field">
          <span>Category *</span>
          <select name="category" id="proj-category-select">
            ${VALID_PROJECT_CATEGORIES.map(
              (c) => `<option value="${c}" ${cat === c ? 'selected' : ''}>${defaultCategoryLabel(c)}</option>`
            ).join('')}
          </select>
        </label>
        <label class="field">
          <span>Discipline Label *</span>
          <input type="text" name="categoryLabel" id="proj-cat-label" required maxlength="60" placeholder="e.g. Graphic Design" value="${escapeHtml(existing?.categoryLabel || defaultCategoryLabel(cat))}" />
        </label>
      </div>
      <div class="form-grid-2">
        <label class="field">
          <span>Card Display Text *</span>
          <input type="text" name="cardText" required maxlength="60" placeholder="e.g. MOVIE POSTER" value="${escapeHtml(existing?.cardText || '')}" />
        </label>
        <label class="field">
          <span>Display Order</span>
          <input type="number" name="order" min="0" max="9999" value="${nextOrder}" />
        </label>
      </div>
      <label class="field">
        <span>Design Information &amp; Description</span>
        <textarea name="description" rows="4" maxlength="1500" placeholder="Describe the creative concept, techniques, and deliverables…">${escapeHtml(existing?.description || '')}</textarea>
      </label>
      <div class="form-grid-2">
        <label class="field">
          <span>Client / Brand</span>
          <input type="text" name="client" maxlength="100" placeholder="e.g. Personal Showcase" value="${escapeHtml(existing?.client || '')}" />
        </label>
        <label class="field">
          <span>Year</span>
          <input type="text" name="year" maxlength="20" placeholder="e.g. 2026" value="${escapeHtml(existing?.year || String(new Date().getFullYear()))}" />
        </label>
      </div>
      <label class="field">
        <span>Tools Used</span>
        <input type="text" name="toolsUsed" maxlength="200" placeholder="e.g. Adobe Photoshop, After Effects" value="${escapeHtml(existing?.toolsUsed || '')}" />
      </label>
      ${renderImageFieldWithUpload({
        label: 'Cover Image (upload photo or paste URL — optional)',
        inputId: 'drawer-image-url',
        fileInputId: 'drawer-image-file',
        previewId: 'drawer-image-preview',
        name: 'imageUrl',
        value: existing?.imageUrl || '',
        placeholder: 'https://... or upload from device',
      })}
      <label class="field">
        <span>Video / External Showcase Link (YouTube, Vimeo, Drive, MP4, Behance)</span>
        <input type="text" name="projectUrl" maxlength="1000" placeholder="https://youtube.com/... or https://behance.net/..." value="${escapeHtml(existing?.projectUrl || '')}" />
      </label>
      <div class="field">
        <span>Card Gradient Theme (used when no cover image is set)</span>
        <div class="preset-picker">
          ${VALID_PROJECT_PRESETS.map(
            (pr) => `
            <label class="preset-option">
              <input type="radio" name="stylePreset" value="${pr}" ${preset === pr ? 'checked' : ''} />
              <span class="preset-swatch ${pr}"></span>
            </label>
          `
          ).join('')}
        </div>
      </div>
      <label class="checkbox-field">
        <input type="checkbox" name="published" ${existing ? (existing.published ? 'checked' : '') : 'checked'} />
        <span>Published on live portfolio</span>
      </label>
    `;
  } else if (kind === 'design') {
    const existing = editingId ? state.designItems.find((d) => d.id === editingId) : null;
    title = existing ? 'Edit Design Category' : 'Add Design Category';
    const section: DesignSection = existing?.section || 'graphic';
    const nextOrder = existing
      ? existing.order
      : state.designItems.filter((d) => d.section === section).length + 1;
    const preset: DesignStylePreset =
      existing?.stylePreset ||
      (section === 'graphic' ? 'gc-1' : section === 'photo' ? 'pt-1' : 'vd-1');

    const presetsForSection =
      section === 'graphic'
        ? VALID_GRAPHIC_PRESETS
        : section === 'photo'
        ? VALID_PHOTO_PRESETS
        : VALID_VIDEO_PRESETS;

    const existingMediaCount = existing ? getMediaForDesignItem(existing.id).length : 0;

    extraFooterHtml = existing
      ? `<button type="button" class="btn btn-secondary" id="btn-drawer-open-media">Photos &amp; Videos (${existingMediaCount})</button>`
      : `<button type="button" class="btn btn-secondary" id="btn-drawer-save-and-media">Save &amp; Add Photos / Videos</button>`;

    formInner = `
      <div class="form-grid-2">
        <label class="field">
          <span>Portfolio Section *</span>
          <select name="section" id="design-section-select">
            <option value="graphic" ${section === 'graphic' ? 'selected' : ''}>Graphic Design</option>
            <option value="photo" ${section === 'photo' ? 'selected' : ''}>Photo Editing</option>
            <option value="video" ${section === 'video' ? 'selected' : ''}>Video &amp; Motion</option>
          </select>
        </label>
        <label class="field">
          <span>Short Code / Monogram *</span>
          <input type="text" name="code" required maxlength="16" placeholder="e.g. PST, BRD, VID" value="${escapeHtml(existing?.code || '')}" />
        </label>
      </div>
      <div class="form-grid-2">
        <label class="field">
          <span>Category Title *</span>
          <input type="text" name="title" required maxlength="80" placeholder="e.g. Poster Design" value="${escapeHtml(existing?.title || '')}" />
        </label>
        <label class="field">
          <span>Display Order</span>
          <input type="number" name="order" min="0" max="9999" value="${nextOrder}" />
        </label>
      </div>
      <label class="field">
        <span>Design Specifications &amp; Information</span>
        <textarea name="description" rows="4" maxlength="1000" placeholder="Describe deliverables, style approach, and technical notes…">${escapeHtml(existing?.description || '')}</textarea>
      </label>
      ${renderImageFieldWithUpload({
        label: 'Category Cover Image (optional — or auto-uses first gallery photo)',
        inputId: 'drawer-image-url',
        fileInputId: 'drawer-image-file',
        previewId: 'drawer-image-preview',
        name: 'imageUrl',
        value: existing?.imageUrl || '',
        placeholder: 'https://... or upload from device',
      })}
      <div class="field">
        <span>Card Accent Style</span>
        <div class="preset-picker" id="design-preset-picker">
          ${presetsForSection
            .map(
              (pr) => `
              <label class="preset-option">
                <input type="radio" name="stylePreset" value="${pr}" ${preset === pr ? 'checked' : ''} />
                <span class="preset-swatch ${pr}"></span>
              </label>
            `
            )
            .join('')}
        </div>
      </div>
      <label class="checkbox-field">
        <input type="checkbox" name="published" ${existing ? (existing.published ? 'checked' : '') : 'checked'} />
        <span>Published on live portfolio</span>
      </label>
    `;
  } else if (kind === 'review') {
    const existing = editingId ? state.reviews.find((r) => r.id === editingId) : null;
    title = existing ? 'Edit Customer Review' : 'Add Customer Review';
    const serviceType: ReviewServiceType = existing?.serviceType || 'Graphic Design';
    const rating = existing?.rating ?? 5;

    formInner = `
      <div class="form-grid-2">
        <label class="field">
          <span>Client Name *</span>
          <input type="text" name="authorName" required minlength="2" maxlength="80" placeholder="e.g. Kasun Perera" value="${escapeHtml(existing?.authorName || '')}" />
        </label>
        <label class="field">
          <span>Role / Business (optional)</span>
          <input type="text" name="authorRole" maxlength="80" placeholder="e.g. YouTuber, Brand Owner" value="${escapeHtml(existing?.authorRole || '')}" />
        </label>
      </div>
      <div class="form-grid-2">
        <label class="field">
          <span>Service Received *</span>
          <select name="serviceType">
            ${VALID_REVIEW_SERVICES.map(
              (srv) => `<option value="${escapeHtml(srv)}" ${serviceType === srv ? 'selected' : ''}>${escapeHtml(srv)}</option>`
            ).join('')}
          </select>
        </label>
        <label class="field">
          <span>Rating (1–5 Stars) *</span>
          <select name="rating">
            ${[5, 4, 3, 2, 1]
              .map((n) => `<option value="${n}" ${rating === n ? 'selected' : ''}>${'★'.repeat(n)} (${n} / 5)</option>`)
              .join('')}
          </select>
        </label>
      </div>
      <label class="field">
        <span>Review Message *</span>
        <textarea name="message" rows="4" required minlength="5" maxlength="600" placeholder="Client feedback…">${escapeHtml(existing?.message || '')}</textarea>
      </label>
      <label class="checkbox-field">
        <input type="checkbox" name="published" ${existing ? (existing.published ? 'checked' : '') : 'checked'} />
        <span>Visible on live portfolio</span>
      </label>
    `;
  } else {
    const existing = editingId ? state.services.find((s) => s.id === editingId) : null;
    title = existing ? 'Edit Service' : 'Add New Service';
    const nextOrder = existing ? existing.order : state.services.length + 1;
    const icon: ServiceIcon = existing?.icon || 'graphic';

    formInner = `
      <div class="form-grid-2">
        <label class="field">
          <span>Service Name *</span>
          <input type="text" name="name" required maxlength="80" placeholder="e.g. Brand Identity" value="${escapeHtml(existing?.name || '')}" />
        </label>
        <label class="field">
          <span>Display Order</span>
          <input type="number" name="order" min="0" max="9999" value="${nextOrder}" />
        </label>
      </div>
      <label class="field">
        <span>Service Description *</span>
        <textarea name="description" rows="3" required maxlength="400" placeholder="Concise summary of what you deliver…">${escapeHtml(existing?.description || '')}</textarea>
      </label>
      <div class="field">
        <span>Icon</span>
        <div class="icon-picker">
          ${VALID_SERVICE_ICONS.map(
            (ic) => `
            <label class="icon-option">
              <input type="radio" name="icon" value="${ic}" ${icon === ic ? 'checked' : ''} />
              <span class="icon-box" title="${ic}">${getServiceIconSvg(ic)}</span>
            </label>
          `
          ).join('')}
        </div>
      </div>
      <label class="checkbox-field">
        <input type="checkbox" name="published" ${existing ? (existing.published ? 'checked' : '') : 'checked'} />
        <span>Published on live portfolio</span>
      </label>
    `;
  }

  host.innerHTML = `
    <div class="drawer-backdrop" id="drawer-backdrop"></div>
    <aside class="drawer" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
      <div class="drawer-header">
        <h2>${escapeHtml(title)}</h2>
        <button type="button" class="icon-close" id="btn-drawer-close" aria-label="Close">✕</button>
      </div>
      <form id="drawer-form" class="drawer-body">
        ${formInner}
        <div class="drawer-footer">
          <button type="button" class="btn btn-ghost" id="btn-drawer-cancel">Cancel</button>
          ${extraFooterHtml}
          <button type="submit" class="btn btn-primary" id="btn-drawer-save">${editingId ? 'Save Changes' : 'Create Entry'}</button>
        </div>
      </form>
    </aside>
  `;

  const close = () => {
    state.drawerMode = null;
    renderDrawer();
  };
  document.getElementById('drawer-backdrop')?.addEventListener('click', close);
  document.getElementById('btn-drawer-close')?.addEventListener('click', close);
  document.getElementById('btn-drawer-cancel')?.addEventListener('click', close);

  if (kind === 'project' || kind === 'design') {
    bindImageUploadControl('drawer-image-url', 'drawer-image-file', 'drawer-image-preview');
  }

  // Sync category default label when creating a new project
  const catSel = document.getElementById('proj-category-select') as HTMLSelectElement | null;
  const catLabelInput = document.getElementById('proj-cat-label') as HTMLInputElement | null;
  if (catSel && catLabelInput && !editingId) {
    catSel.addEventListener('change', () => {
      catLabelInput.value = defaultCategoryLabel(catSel.value as ProjectCategory);
    });
  }

  // Sync style presets when switching Graphic/Photo/Video section in Design form
  const designSecSel = document.getElementById('design-section-select') as HTMLSelectElement | null;
  const designPresetHost = document.getElementById('design-preset-picker');
  if (designSecSel && designPresetHost) {
    designSecSel.addEventListener('change', () => {
      const sec = designSecSel.value as DesignSection;
      const presets =
        sec === 'graphic'
          ? VALID_GRAPHIC_PRESETS
          : sec === 'photo'
          ? VALID_PHOTO_PRESETS
          : VALID_VIDEO_PRESETS;
      designPresetHost.innerHTML = presets
        .map(
          (pr, idx) => `
          <label class="preset-option">
            <input type="radio" name="stylePreset" value="${pr}" ${idx === 0 ? 'checked' : ''} />
            <span class="preset-swatch ${pr}"></span>
          </label>
        `
        )
        .join('');
    });
  }

  const form = document.getElementById('drawer-form') as HTMLFormElement | null;

  document.getElementById('btn-drawer-open-media')?.addEventListener('click', () => {
    if (!editingId) return;
    const item = state.designItems.find((d) => d.id === editingId);
    state.drawerMode = {
      kind: 'design-media',
      designItemId: editingId,
      mediaTab: item?.section === 'video' ? 'video' : 'photo',
      editingMediaId: null,
    };
    renderDrawer();
  });

  let openMediaOnSubmit = false;
  document.getElementById('btn-drawer-save-and-media')?.addEventListener('click', () => {
    openMediaOnSubmit = true;
    form?.requestSubmit();
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const shouldOpenMedia = openMediaOnSubmit;
    openMediaOnSubmit = false;

    const saveBtn = document.getElementById('btn-drawer-save') as HTMLButtonElement | null;
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving…';
    }
    const fd = new FormData(form);
    try {
      if (kind === 'project') {
        await saveProject(editingId, {
          title: String(fd.get('title') || ''),
          category: String(fd.get('category') || 'graphic') as ProjectCategory,
          categoryLabel: String(fd.get('categoryLabel') || ''),
          cardText: String(fd.get('cardText') || ''),
          description: String(fd.get('description') || ''),
          client: String(fd.get('client') || ''),
          year: String(fd.get('year') || ''),
          toolsUsed: String(fd.get('toolsUsed') || ''),
          imageUrl: String(fd.get('imageUrl') || ''),
          projectUrl: String(fd.get('projectUrl') || ''),
          stylePreset: String(fd.get('stylePreset') || 'proj-1') as ProjectStylePreset,
          order: Number(fd.get('order') || 0),
          published: fd.get('published') === 'on',
        });
      } else if (kind === 'design') {
        await saveDesignItem(
          editingId,
          {
            section: String(fd.get('section') || 'graphic') as DesignSection,
            code: String(fd.get('code') || ''),
            title: String(fd.get('title') || ''),
            description: String(fd.get('description') || ''),
            imageUrl: String(fd.get('imageUrl') || ''),
            stylePreset: String(fd.get('stylePreset') || 'gc-1') as DesignStylePreset,
            order: Number(fd.get('order') || 0),
            published: fd.get('published') === 'on',
          },
          shouldOpenMedia
        );
      } else if (kind === 'review') {
        await saveReview(editingId, {
          authorName: String(fd.get('authorName') || ''),
          authorRole: String(fd.get('authorRole') || ''),
          serviceType: String(fd.get('serviceType') || 'Graphic Design') as ReviewServiceType,
          rating: Number(fd.get('rating') || 5),
          message: String(fd.get('message') || ''),
          published: fd.get('published') === 'on',
        });
      } else {
        await saveService(editingId, {
          name: String(fd.get('name') || ''),
          description: String(fd.get('description') || ''),
          icon: String(fd.get('icon') || 'graphic') as ServiceIcon,
          order: Number(fd.get('order') || 0),
          published: fd.get('published') === 'on',
        });
      }
    } catch (err) {
      showToast(formatReadableError(err), 'error');
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = editingId ? 'Save Changes' : 'Create Entry';
      }
    }
  });
}

function renderDeleteModal() {
  const host = document.getElementById('admin-modal-host');
  if (!host) return;
  if (!state.deleteConfirm) {
    host.innerHTML = '';
    return;
  }

  host.innerHTML = `
    <div class="modal-backdrop" id="delete-backdrop"></div>
    <div class="confirm-modal" role="alertdialog" aria-modal="true" aria-label="Confirm delete">
      <h3>Delete "${escapeHtml(state.deleteConfirm.label)}"?</h3>
      <p>This permanently removes the entry from your live portfolio and database.</p>
      <div class="confirm-actions">
        <button type="button" class="btn btn-ghost" id="btn-delete-cancel" ${state.busy ? 'disabled' : ''}>Cancel</button>
        <button type="button" class="btn btn-danger" id="btn-delete-confirm" ${state.busy ? 'disabled' : ''}>
          ${state.busy ? 'Deleting…' : 'Delete Permanently'}
        </button>
      </div>
    </div>
  `;

  const close = () => {
    if (state.busy) return;
    state.deleteConfirm = null;
    renderDeleteModal();
  };
  document.getElementById('delete-backdrop')?.addEventListener('click', close);
  document.getElementById('btn-delete-cancel')?.addEventListener('click', close);
  document.getElementById('btn-delete-confirm')?.addEventListener('click', () => {
    void executeDelete();
  });
}

// ── Root App Shell ──────────────────────────────────────────────────────────
function renderApp() {
  const root = document.getElementById('admin-root');
  if (!root) return;

  if (!state.authChecked || !state.user || !state.isAdmin) {
    root.innerHTML = renderAuthGate();
    document.getElementById('btn-google-login')?.addEventListener('click', () => {
      void handleGoogleLogin();
    });
    document.getElementById('btn-sign-out-gate')?.addEventListener('click', () => {
      void handleSignOut();
    });
    return;
  }

  const canSeed =
    !state.loadingData &&
    (state.projects.length === 0 ||
      state.services.length === 0 ||
      state.designItems.length === 0 ||
      !state.hasSettingsDoc);

  root.innerHTML = `
    <div class="admin-shell">
      <div class="sidebar-backdrop" id="admin-sidebar-backdrop" aria-hidden="true"></div>
      <aside class="sidebar" id="admin-sidebar">
        <div class="sidebar-brand">
          <img src="/assets/aistudio/Gradient_Blue_D-G_Monogram_Logo_493b6e08.png" alt="DGMODIFY" class="brand-img" />
          <div>
            <div class="brand-name">DGMODIFY</div>
            <div class="brand-sub">Studio Admin</div>
          </div>
        </div>

        <nav class="sidebar-nav" aria-label="Admin sections">
          <button type="button" class="nav-item ${state.activeTab === 'projects' ? 'active' : ''}" data-tab="projects">
            <span>Projects</span>
            <span class="nav-count mono-num" id="count-projects">${state.projects.length}</span>
          </button>
          <button type="button" class="nav-item ${state.activeTab === 'design' ? 'active' : ''}" data-tab="design">
            <span>Design Info</span>
            <span class="nav-count mono-num" id="count-design">${state.designItems.length}</span>
          </button>
          <button type="button" class="nav-item ${state.activeTab === 'services' ? 'active' : ''}" data-tab="services">
            <span>Services</span>
            <span class="nav-count mono-num" id="count-services">${state.services.length}</span>
          </button>
          <button type="button" class="nav-item ${state.activeTab === 'reviews' ? 'active' : ''}" data-tab="reviews">
            <span>Reviews</span>
            <span class="nav-count mono-num" id="count-reviews">${state.reviews.length}</span>
          </button>
          <button type="button" class="nav-item ${state.activeTab === 'settings' ? 'active' : ''}" data-tab="settings">
            <span>Site &amp; Profile Info</span>
          </button>
        </nav>

        <div class="sidebar-footer">
          <a href="/" class="sidebar-link">View Live Portfolio ↗</a>
          <div class="admin-user">
            <div class="admin-user-email" title="${escapeHtml(state.user.email || '')}">${escapeHtml(state.user.email || '')}</div>
            <button type="button" class="btn-inline" id="btn-sign-out">Sign Out</button>
          </div>
        </div>
      </aside>

      <div class="workspace">
        <header class="topbar">
          <div class="topbar-left">
            <button type="button" class="mobile-menu-btn" id="btn-mobile-menu" aria-label="Toggle menu">☰</button>
            <div class="breadcrumbs">
              <span class="muted crumb-root">DGMODIFY Admin</span>
              <span class="muted crumb-root" aria-hidden="true">/</span>
              <span id="admin-breadcrumb-current">Projects</span>
            </div>
          </div>
          <div class="topbar-actions">
            ${
              canSeed
                ? `<button type="button" class="btn btn-secondary" id="btn-top-seed" ${state.busy ? 'disabled' : ''}>Import Portfolio Defaults</button>`
                : ''
            }
            <button type="button" class="btn btn-primary" id="btn-top-primary">New Project</button>
          </div>
        </header>

        <main class="main-viewport" id="admin-main-content"></main>
      </div>
    </div>
    <div id="admin-drawer-host"></div>
    <div id="admin-modal-host"></div>
  `;

  const setSidebarOpen = (open: boolean) => {
    document.getElementById('admin-sidebar')?.classList.toggle('open', open);
    document.getElementById('admin-sidebar-backdrop')?.classList.toggle('open', open);
  };

  document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.dataset.tab as AdminTab;
      state.searchQuery = '';
      setSidebarOpen(false);
      document.querySelectorAll('[data-tab]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      renderMainContent();
    });
  });

  document.getElementById('btn-top-primary')?.addEventListener('click', openCreateDrawerForActiveTab);
  document.getElementById('btn-top-seed')?.addEventListener('click', () => {
    void seedInitialPortfolioData();
  });
  document.getElementById('btn-sign-out')?.addEventListener('click', () => {
    void handleSignOut();
  });
  document.getElementById('btn-mobile-menu')?.addEventListener('click', () => {
    const isOpen = document.getElementById('admin-sidebar')?.classList.contains('open') ?? false;
    setSidebarOpen(!isOpen);
  });
  document.getElementById('admin-sidebar-backdrop')?.addEventListener('click', () => {
    setSidebarOpen(false);
  });

  renderMainContent();
  renderDrawer();
  renderDeleteModal();
}

// ── Boot ────────────────────────────────────────────────────────────────────
function initAdminPanel() {
  void testConnection();
  renderApp();

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (state.deleteConfirm && !state.busy) {
        state.deleteConfirm = null;
        renderDeleteModal();
      } else if (state.drawerMode) {
        state.drawerMode = null;
        renderDrawer();
      } else {
        document.getElementById('admin-sidebar')?.classList.remove('open');
        document.getElementById('admin-sidebar-backdrop')?.classList.remove('open');
      }
    }
  });

  onAuthStateChanged(auth, async (user) => {
    state.user = user;
    state.authChecked = true;
    if (user) {
      state.isAdmin = await checkIsAdminUser(user);
      if (state.isAdmin) {
        startListeners();
      } else {
        stopListeners();
        renderApp();
      }
    } else {
      state.isAdmin = false;
      stopListeners();
      renderApp();
    }
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initAdminPanel);
} else {
  initAdminPanel();
}
