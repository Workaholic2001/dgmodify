import { onAuthStateChanged } from 'firebase/auth';
import {
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import { auth, checkIsAdminUser, db, handleFirestoreError, testConnection } from './firebase';
import { getServiceIconSvg } from './defaults';
import {
  formatMediaSummary,
  getMediaPreviewThumbnail,
  isSafeImageOrDataUrl,
  parseVideoEmbed,
} from './media-utils';
import {
  escapeHtml,
  generateSafeDocId,
  isSafeHttpOrLocalUrl,
  OperationType,
  sanitizeReviewInput,
  type DesignItem,
  type DesignMediaItem,
  type ProjectItem,
  type ReviewItem,
  type ReviewServiceType,
  type ServiceItem,
  type SiteSettings,
} from './types';

interface GallerySlide {
  mediaType: 'photo' | 'video';
  title: string;
  caption: string;
  mediaUrl: string;
  thumbnailUrl?: string;
}

let activeProjectFilter = 'all';
let latestProjects: ProjectItem[] = [];
let latestDesignItems: DesignItem[] = [];
let latestDesignMedia: DesignMediaItem[] = [];
let activeGallerySlides: GallerySlide[] = [];
let activeGalleryIndex = 0;
let activeGalleryPreset = 'proj-1';
let activeGalleryFallback = '';

function getActiveFilter(): string {
  const activeTab = document.querySelector<HTMLButtonElement>('#work .filter-tab.active');
  if (!activeTab) return activeProjectFilter;
  const id = activeTab.id || '';
  if (id.startsWith('tab-')) {
    return id.replace('tab-', '');
  }
  return activeProjectFilter;
}

function formatMultilineHtml(text: string): string {
  return escapeHtml(text).replace(/\n/g, '<br>');
}

function renderActiveGallerySlide() {
  const mediaEl = document.getElementById('dg-detail-media');
  const barEl = document.getElementById('dg-detail-gallery-bar');
  if (!mediaEl) return;

  if (activeGallerySlides.length === 0) {
    mediaEl.innerHTML = `
      <div class="dg-detail-img-wrap ${escapeHtml(activeGalleryPreset)}">
        <div class="dg-detail-fallback">${formatMultilineHtml(activeGalleryFallback)}</div>
      </div>
    `;
    if (barEl) {
      barEl.style.display = 'none';
      barEl.innerHTML = '';
    }
    return;
  }

  const idx = Math.min(Math.max(activeGalleryIndex, 0), activeGallerySlides.length - 1);
  activeGalleryIndex = idx;
  const slide = activeGallerySlides[idx];
  const hasMultiple = activeGallerySlides.length > 1;

  let stageContent = '';
  if (slide.mediaType === 'video') {
    const info = parseVideoEmbed(slide.mediaUrl);
    const thumb = getMediaPreviewThumbnail(slide);
    if (info && (info.kind === 'youtube' || info.kind === 'vimeo' || info.kind === 'gdrive')) {
      stageContent = `
        <iframe
          src="${escapeHtml(info.embedUrl)}"
          title="${escapeHtml(slide.title)}"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
          allowfullscreen
          referrerpolicy="strict-origin-when-cross-origin"></iframe>
      `;
    } else if (info && info.kind === 'direct') {
      stageContent = `
        <video controls playsinline preload="metadata" ${thumb ? `poster="${escapeHtml(thumb)}"` : ''}>
          <source src="${escapeHtml(info.embedUrl)}" />
          Your browser does not support embedded video playback.
        </video>
      `;
    } else {
      const safeWatch = slide.mediaUrl && isSafeHttpOrLocalUrl(slide.mediaUrl) ? slide.mediaUrl : '';
      stageContent = `
        <div class="dg-stage-ext-video">
          ${thumb ? `<img src="${escapeHtml(thumb)}" alt="${escapeHtml(slide.title)}" referrerpolicy="no-referrer" />` : ''}
          <div style="font-size:18px;font-weight:700">${escapeHtml(slide.title)}</div>
          ${
            safeWatch
              ? `<a href="${escapeHtml(safeWatch)}" target="_blank" rel="noopener noreferrer" class="btn-primary">Watch Video ↗</a>`
              : ''
          }
        </div>
      `;
    }
  } else {
    const safeImg = isSafeImageOrDataUrl(slide.mediaUrl) ? slide.mediaUrl : '';
    stageContent = safeImg
      ? `<img class="dg-stage-photo" src="${escapeHtml(safeImg)}" alt="${escapeHtml(slide.title)}" referrerpolicy="no-referrer"
           onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';" />
         <div class="dg-detail-fallback" style="display:none">${formatMultilineHtml(slide.title || activeGalleryFallback)}</div>`
      : `<div class="dg-detail-fallback">${formatMultilineHtml(slide.title || activeGalleryFallback)}</div>`;
  }

  mediaEl.innerHTML = `
    <div class="dg-detail-img-wrap ${escapeHtml(activeGalleryPreset)}">
      ${stageContent}
      ${
        hasMultiple
          ? `
            <button type="button" class="dg-gallery-nav dg-gallery-prev" id="dg-gal-prev" aria-label="Previous item">‹</button>
            <button type="button" class="dg-gallery-nav dg-gallery-next" id="dg-gal-next" aria-label="Next item">›</button>
            <div class="dg-gallery-counter">${idx + 1} / ${activeGallerySlides.length}</div>
          `
          : ''
      }
    </div>
  `;

  document.getElementById('dg-gal-prev')?.addEventListener('click', () => {
    activeGalleryIndex = (activeGalleryIndex - 1 + activeGallerySlides.length) % activeGallerySlides.length;
    renderActiveGallerySlide();
  });
  document.getElementById('dg-gal-next')?.addEventListener('click', () => {
    activeGalleryIndex = (activeGalleryIndex + 1) % activeGallerySlides.length;
    renderActiveGallerySlide();
  });

  if (barEl) {
    const showBar = hasMultiple || Boolean(slide.title) || Boolean(slide.caption);
    if (!showBar) {
      barEl.style.display = 'none';
      barEl.innerHTML = '';
    } else {
      barEl.style.display = 'flex';
      barEl.innerHTML = `
        <div class="dg-gallery-active-info">
          <div>
            <div class="dg-gallery-active-title">${escapeHtml(slide.title)}</div>
            ${slide.caption ? `<div class="dg-gallery-active-caption">${escapeHtml(slide.caption)}</div>` : ''}
          </div>
          <span style="font-size:11px;color:var(--accent);font-weight:600;text-transform:uppercase;letter-spacing:0.06em">
            ${slide.mediaType === 'video' ? 'Video' : 'Photo'}
          </span>
        </div>
        ${
          hasMultiple
            ? `
              <div class="dg-gallery-thumbs" role="list" aria-label="Category works">
                ${activeGallerySlides
                  .map((s, sIdx) => {
                    const thumb = getMediaPreviewThumbnail(s);
                    return `
                      <button type="button" class="dg-thumb-btn ${sIdx === idx ? 'active' : ''}" data-gal-idx="${sIdx}" title="${escapeHtml(s.title)}">
                        ${
                          thumb
                            ? `<img src="${escapeHtml(thumb)}" alt="${escapeHtml(s.title)}" referrerpolicy="no-referrer" />`
                            : `<span style="font-size:10px;color:var(--muted)">${s.mediaType === 'video' ? 'VID' : 'IMG'}</span>`
                        }
                        ${s.mediaType === 'video' ? `<span class="dg-thumb-play" aria-hidden="true">▶</span>` : ''}
                      </button>
                    `;
                  })
                  .join('')}
              </div>
            `
            : ''
        }
      `;

      barEl.querySelectorAll<HTMLButtonElement>('[data-gal-idx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          activeGalleryIndex = Number(btn.dataset.galIdx || 0);
          renderActiveGallerySlide();
        });
      });
    }
  }
}

function openPortfolioDetailModal(payload: {
  kicker: string;
  title: string;
  description: string;
  meta: string[];
  imageUrl?: string;
  presetClass?: string;
  fallbackText?: string;
  externalUrl?: string;
  gallery?: GallerySlide[];
  startIndex?: number;
}) {
  const modal = document.getElementById('dg-detail-modal');
  const kickerEl = document.getElementById('dg-detail-kicker');
  const titleEl = document.getElementById('dg-detail-title');
  const descEl = document.getElementById('dg-detail-desc');
  const metaEl = document.getElementById('dg-detail-meta');
  const linkEl = document.getElementById('dg-detail-link') as HTMLAnchorElement | null;

  if (!modal || !titleEl || !descEl || !metaEl) return;

  if (kickerEl) kickerEl.textContent = payload.kicker;
  titleEl.textContent = payload.title;
  descEl.innerHTML = payload.description
    ? formatMultilineHtml(payload.description)
    : 'Crafted by DGMODIFY Visual Creative.';

  const metaClean = payload.meta.filter(Boolean);
  metaEl.innerHTML = metaClean
    .map((m) => `<span>${escapeHtml(m)}</span>`)
    .join('<span class="dg-meta-sep" aria-hidden="true">·</span>');
  metaEl.style.display = metaClean.length > 0 ? 'flex' : 'none';

  activeGalleryPreset = payload.presetClass || 'proj-1';
  activeGalleryFallback = payload.fallbackText || payload.title;

  if (payload.gallery && payload.gallery.length > 0) {
    activeGallerySlides = payload.gallery;
    activeGalleryIndex = payload.startIndex ?? 0;
  } else {
    const slides: GallerySlide[] = [];
    const playableProjectVideo = payload.externalUrl ? parseVideoEmbed(payload.externalUrl) : null;
    if (
      playableProjectVideo &&
      (playableProjectVideo.kind === 'youtube' ||
        playableProjectVideo.kind === 'vimeo' ||
        playableProjectVideo.kind === 'gdrive' ||
        playableProjectVideo.kind === 'direct')
    ) {
      slides.push({
        mediaType: 'video',
        title: payload.title,
        caption: '',
        mediaUrl: payload.externalUrl!,
        thumbnailUrl: payload.imageUrl || playableProjectVideo.thumbnailUrl,
      });
    }
    if (payload.imageUrl && isSafeImageOrDataUrl(payload.imageUrl)) {
      slides.push({
        mediaType: 'photo',
        title: payload.title,
        caption: '',
        mediaUrl: payload.imageUrl,
      });
    }
    activeGallerySlides = slides;
    activeGalleryIndex = 0;
  }

  renderActiveGallerySlide();

  if (linkEl) {
    if (payload.externalUrl && isSafeHttpOrLocalUrl(payload.externalUrl)) {
      linkEl.href = payload.externalUrl;
      linkEl.style.display = 'inline-flex';
    } else {
      linkEl.style.display = 'none';
    }
  }

  modal.classList.add('active');
  modal.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
}

function closePortfolioDetailModal() {
  const modal = document.getElementById('dg-detail-modal');
  const mediaEl = document.getElementById('dg-detail-media');
  if (!modal) return;
  modal.classList.remove('active');
  modal.setAttribute('aria-hidden', 'true');
  document.body.style.overflow = '';
  // Unmount any playing video/iframe immediately
  if (mediaEl) mediaEl.innerHTML = '';
  activeGallerySlides = [];
  activeGalleryIndex = 0;
}

function wireDetailModal() {
  const closeBtn = document.getElementById('dg-detail-close');
  const backdrop = document.getElementById('dg-detail-backdrop');
  closeBtn?.addEventListener('click', closePortfolioDetailModal);
  backdrop?.addEventListener('click', closePortfolioDetailModal);
  window.addEventListener('keydown', (e) => {
    const modal = document.getElementById('dg-detail-modal');
    if (!modal?.classList.contains('active')) return;
    if (e.key === 'Escape') {
      closePortfolioDetailModal();
    } else if (e.key === 'ArrowLeft' && activeGallerySlides.length > 1) {
      activeGalleryIndex = (activeGalleryIndex - 1 + activeGallerySlides.length) % activeGallerySlides.length;
      renderActiveGallerySlide();
    } else if (e.key === 'ArrowRight' && activeGallerySlides.length > 1) {
      activeGalleryIndex = (activeGalleryIndex + 1) % activeGallerySlides.length;
      renderActiveGallerySlide();
    }
  });
}

function renderProjects(items: ProjectItem[]) {
  latestProjects = items;
  const grid = document.getElementById('projects-grid');
  if (!grid || items.length === 0) return;

  const sorted = [...items].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  activeProjectFilter = getActiveFilter();

  grid.innerHTML = sorted
    .map((p, idx) => {
      const safeImg = p.imageUrl && isSafeImageOrDataUrl(p.imageUrl) ? p.imageUrl : '';
      const isVisible = activeProjectFilter === 'all' || p.category === activeProjectFilter;
      const preset = escapeHtml(p.stylePreset || 'proj-1');
      const cardTextHtml = formatMultilineHtml(p.cardText || p.title);
      const isAccentLabel = p.stylePreset === 'proj-4';

      const mediaHtml = safeImg
        ? `<div class="proj-content ${preset}" style="position:relative;overflow:hidden">
             <img src="${escapeHtml(safeImg)}" alt="${escapeHtml(p.title)}" referrerpolicy="no-referrer"
               style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;transition:transform 0.45s ease"
               onerror="this.style.display='none';" />
             <span class="proj-label ${isAccentLabel ? 'accent' : ''}" style="position:relative;z-index:0;opacity:0.22">${cardTextHtml}</span>
           </div>`
        : `<div class="proj-content ${preset}">
             <span class="proj-label ${isAccentLabel ? 'accent' : ''}">${cardTextHtml}</span>
           </div>`;

      return `
        <div class="project-card" data-type="${escapeHtml(p.category)}" data-project-id="${escapeHtml(p.id)}"
          style="${isVisible ? '' : 'display:none;'}transition-delay:${(idx % 5) * 0.06}s">
          ${mediaHtml}
          <div class="project-overlay">
            <div class="project-type">${escapeHtml(p.categoryLabel)}</div>
            <div class="project-title">${escapeHtml(p.title)}</div>
          </div>
          <div class="project-arrow">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
              <path d="M5 12h14M12 5l7 7-7 7" />
            </svg>
          </div>
        </div>
      `;
    })
    .join('');

  grid.querySelectorAll<HTMLElement>('.project-card').forEach((card) => {
    card.addEventListener('click', () => {
      const id = card.dataset.projectId;
      const proj = latestProjects.find((x) => x.id === id);
      if (!proj) return;
      openPortfolioDetailModal({
        kicker: proj.categoryLabel,
        title: proj.title,
        description: proj.description,
        meta: [proj.client, proj.year, proj.toolsUsed],
        imageUrl: proj.imageUrl,
        presetClass: proj.stylePreset,
        fallbackText: proj.cardText || proj.title,
        externalUrl: proj.projectUrl,
      });
    });
  });
}

function renderServices(items: ServiceItem[]) {
  const grid = document.querySelector('#services .services-grid');
  if (!grid || items.length === 0) return;

  const sorted = [...items].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  grid.innerHTML = sorted
    .map(
      (s, idx) => `
      <div class="service-card" style="transition-delay:${(idx % 6) * 0.06}s">
        <div class="service-icon">${getServiceIconSvg(s.icon)}</div>
        <div class="service-name">${escapeHtml(s.name)}</div>
        <div class="service-desc">${escapeHtml(s.description)}</div>
      </div>
    `
    )
    .join('');
}

function getPublishedMediaForDesignItem(designItemId: string): DesignMediaItem[] {
  return latestDesignMedia
    .filter((m) => m.designItemId === designItemId)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

function buildSlidesForDesignItem(item: DesignItem): GallerySlide[] {
  const mediaList = getPublishedMediaForDesignItem(item.id);
  const slides: GallerySlide[] = mediaList.map((m) => ({
    mediaType: m.mediaType,
    title: m.title,
    caption: m.caption,
    mediaUrl: m.mediaUrl,
    thumbnailUrl: m.thumbnailUrl,
  }));

  if (slides.length === 0 && item.imageUrl && isSafeImageOrDataUrl(item.imageUrl)) {
    slides.push({
      mediaType: 'photo',
      title: item.title,
      caption: '',
      mediaUrl: item.imageUrl,
    });
  }
  return slides;
}

function openDesignCategoryModal(item: DesignItem) {
  const mediaList = getPublishedMediaForDesignItem(item.id);
  const photos = mediaList.filter((m) => m.mediaType === 'photo').length;
  const videos = mediaList.filter((m) => m.mediaType === 'video').length;
  const summary = formatMediaSummary(photos, videos);

  const sectionLabel =
    item.section === 'photo'
      ? 'Photo Editing'
      : item.section === 'video'
      ? 'Video & Motion'
      : 'Graphic Design';

  openPortfolioDetailModal({
    kicker: `${sectionLabel} · ${item.code}`,
    title: item.title,
    description: item.description,
    meta: [summary || `${sectionLabel} Showcase`],
    imageUrl: item.imageUrl,
    presetClass: item.stylePreset,
    fallbackText: item.code || item.title,
    gallery: buildSlidesForDesignItem(item),
  });
}

function renderAdminVideosInVideoSection() {
  const host = document.getElementById('admin-video-showcase');
  if (!host) return;

  const videoDesignIds = new Set(
    latestDesignItems.filter((d) => d.section === 'video').map((d) => d.id)
  );

  // Surface all admin-added videos and any works added under Video & Motion categories
  const videoWorks = latestDesignMedia
    .filter((m) => m.mediaType === 'video' || videoDesignIds.has(m.designItemId))
    .sort((a, b) => {
      const aInVid = videoDesignIds.has(a.designItemId) ? 0 : 1;
      const bInVid = videoDesignIds.has(b.designItemId) ? 0 : 1;
      if (aInVid !== bInVid) return aInVid - bInVid;
      return (a.order ?? 0) - (b.order ?? 0);
    });

  if (videoWorks.length === 0) {
    host.style.display = 'none';
    host.innerHTML = '';
    return;
  }

  host.style.display = 'grid';
  host.innerHTML = '';

  const frag = document.createDocumentFragment();
  videoWorks.forEach((m) => {
    const parentCat = latestDesignItems.find((d) => d.id === m.designItemId);
    const thumb = getMediaPreviewThumbnail(m);
    const parsed = m.mediaType === 'video' ? parseVideoEmbed(m.mediaUrl) : null;
    const badgeText =
      m.mediaType === 'video'
        ? parsed?.isShort
          ? 'SHORTS'
          : parsed?.label?.toUpperCase() || 'VIDEO'
        : 'PHOTO';

    const card = document.createElement('div');
    card.className = 'video-card';
    card.dataset.adminMediaCard = 'true';
    card.innerHTML = `
      <div class="video-thumb">
        ${
          thumb
            ? `<img src="${escapeHtml(thumb)}" alt="${escapeHtml(m.title)}" class="video-thumb-img" loading="lazy" referrerpolicy="no-referrer" />`
            : `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#0b1e2e,#1e3a5f);font-weight:800;letter-spacing:0.08em;color:rgba(255,255,255,0.65)">${escapeHtml(parentCat?.code || 'DG')}</div>`
        }
        <div class="video-thumb-overlay"></div>
        ${
          m.mediaType === 'video'
            ? `<div class="play-btn"><svg viewBox="0 0 24 24" fill="currentColor"><polygon points="5,3 19,12 5,21 5,3" /></svg></div>`
            : ''
        }
        <span class="video-badge">${escapeHtml(badgeText)}</span>
      </div>
      <div class="video-info">
        <div class="video-type">${escapeHtml(parentCat?.title || 'DGMODIFY Studio')}</div>
        <div class="video-title" title="${escapeHtml(m.title)}">${escapeHtml(m.title)}</div>
        <div class="video-meta">
          <span>DGMODIFY</span>
          <span class="video-watch-link">${m.mediaType === 'video' ? 'Watch Video →' : 'View Work →'}</span>
        </div>
      </div>
    `;

    card.addEventListener('click', () => {
      if (parentCat) {
        const slides = buildSlidesForDesignItem(parentCat);
        const startIdx = Math.max(
          0,
          getPublishedMediaForDesignItem(parentCat.id).findIndex((x) => x.id === m.id)
        );
        openPortfolioDetailModal({
          kicker: `${parentCat.section === 'video' ? 'Video & Motion' : parentCat.section === 'photo' ? 'Photo Editing' : 'Graphic Design'} · ${parentCat.code}`,
          title: parentCat.title,
          description: parentCat.description,
          meta: [m.title],
          presetClass: parentCat.stylePreset,
          fallbackText: parentCat.code,
          gallery: slides,
          startIndex: startIdx,
        });
      } else {
        openPortfolioDetailModal({
          kicker: 'Video & Motion',
          title: m.title,
          description: m.caption,
          meta: ['DGMODIFY Studio'],
          gallery: [
            {
              mediaType: m.mediaType,
              title: m.title,
              caption: m.caption,
              mediaUrl: m.mediaUrl,
              thumbnailUrl: m.thumbnailUrl,
            },
          ],
        });
      }
    });

    frag.appendChild(card);
  });

  host.appendChild(frag);
}

function renderDesignItems(items: DesignItem[]) {
  latestDesignItems = items;
  const graphicItems = items
    .filter((d) => d.section === 'graphic')
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const photoItems = items
    .filter((d) => d.section === 'photo')
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  const graphicGrid = document.querySelector('#graphic-design .graphic-grid');
  if (graphicGrid && graphicItems.length > 0) {
    graphicGrid.innerHTML = graphicItems
      .map((item, idx) => {
        const mediaList = getPublishedMediaForDesignItem(item.id);
        const photos = mediaList.filter((m) => m.mediaType === 'photo').length;
        const videos = mediaList.filter((m) => m.mediaType === 'video').length;
        const summary = formatMediaSummary(photos, videos);
        const firstThumb = mediaList.map((m) => getMediaPreviewThumbnail(m)).find(Boolean) || '';
        const safeImg =
          (item.imageUrl && isSafeImageOrDataUrl(item.imageUrl) ? item.imageUrl : '') || firstThumb;

        return `
          <div class="gcard ${escapeHtml(item.stylePreset || 'gc-1')}" data-design-id="${escapeHtml(item.id)}"
            style="position:relative;overflow:hidden;transition-delay:${(idx % 5) * 0.06}s">
            ${
              safeImg
                ? `<img src="${escapeHtml(safeImg)}" alt="${escapeHtml(item.title)}" referrerpolicy="no-referrer"
                     style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0.65;pointer-events:none"
                     onerror="this.style.display='none';" />
                   <div class="gcard-scrim"></div>`
                : ''
            }
            <div class="gcard-icon" style="position:relative;z-index:1;${safeImg ? 'opacity:0.18' : ''}">${escapeHtml(item.code)}</div>
            <span style="position:relative;z-index:1;color:#fff">${escapeHtml(item.title)}</span>
            ${summary ? `<span class="gcard-media-meta">${escapeHtml(summary)}</span>` : ''}
          </div>
        `;
      })
      .join('');

    graphicGrid.querySelectorAll<HTMLElement>('.gcard').forEach((card) => {
      card.addEventListener('click', () => {
        const id = card.dataset.designId;
        const item = latestDesignItems.find((x) => x.id === id);
        if (!item) return;
        openDesignCategoryModal(item);
      });
    });
  }

  const photoGrid = document.querySelector('#photo-editing .photo-right');
  if (photoGrid && photoItems.length > 0) {
    photoGrid.innerHTML = photoItems
      .map((item) => {
        const mediaList = getPublishedMediaForDesignItem(item.id);
        const photos = mediaList.filter((m) => m.mediaType === 'photo').length;
        const videos = mediaList.filter((m) => m.mediaType === 'video').length;
        const summary = formatMediaSummary(photos, videos);
        const firstThumb = mediaList.map((m) => getMediaPreviewThumbnail(m)).find(Boolean) || '';
        const safeImg =
          (item.imageUrl && isSafeImageOrDataUrl(item.imageUrl) ? item.imageUrl : '') || firstThumb;

        return `
          <div class="photo-thumb ${escapeHtml(item.stylePreset || 'pt-1')}" data-design-id="${escapeHtml(item.id)}" style="position:relative;overflow:hidden">
            ${
              safeImg
                ? `<img src="${escapeHtml(safeImg)}" alt="${escapeHtml(item.title)}" referrerpolicy="no-referrer"
                     style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0.86;pointer-events:none"
                     onerror="this.style.display='none';" />
                   <div class="photo-thumb-scrim"></div>`
                : ''
            }
            <span class="photo-thumb-label" style="position:relative;z-index:1;${safeImg ? 'color:rgba(255,255,255,0.22)' : ''}">${escapeHtml(item.title)}</span>
            ${summary ? `<span class="photo-thumb-meta">${escapeHtml(item.title)} · ${escapeHtml(summary)}</span>` : ''}
          </div>
        `;
      })
      .join('');

    photoGrid.querySelectorAll<HTMLElement>('.photo-thumb').forEach((card) => {
      card.addEventListener('click', () => {
        const id = card.dataset.designId;
        const item = latestDesignItems.find((x) => x.id === id);
        if (!item) return;
        openDesignCategoryModal(item);
      });
    });
  }

  renderAdminVideosInVideoSection();
}

function wireSectionShowcaseButtons() {
  const openSectionGallery = (section: 'graphic' | 'photo', title: string, desc: string) => {
    const sectionItems = latestDesignItems
      .filter((d) => d.section === section)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

    const slides: GallerySlide[] = [];
    sectionItems.forEach((cat) => {
      const catSlides = buildSlidesForDesignItem(cat);
      catSlides.forEach((s) => {
        slides.push({
          ...s,
          caption: s.caption ? `${cat.title} — ${s.caption}` : cat.title,
        });
      });
    });

    if (slides.length === 0) {
      document.getElementById('work')?.scrollIntoView({ behavior: 'smooth' });
      return;
    }

    const photos = slides.filter((s) => s.mediaType === 'photo').length;
    const videos = slides.filter((s) => s.mediaType === 'video').length;

    openPortfolioDetailModal({
      kicker: 'DGMODIFY Showcase',
      title,
      description: desc,
      meta: [formatMediaSummary(photos, videos)],
      gallery: slides,
      startIndex: 0,
    });
  };

  document.getElementById('view-graphic-work')?.addEventListener('click', (e) => {
    e.preventDefault();
    openSectionGallery(
      'graphic',
      'Graphic Design Showcase',
      'All posters, social media visuals, branding, and graphic works created at DGMODIFY.'
    );
  });

  document.getElementById('view-photo-edits')?.addEventListener('click', (e) => {
    e.preventDefault();
    openSectionGallery(
      'photo',
      'Photo Editing Showcase',
      'Retouching, cinematic color grading, product polish, and creative photo manipulations.'
    );
  });
}

function applySiteSettings(settings: SiteSettings) {
  const heroTag = document.querySelector('#home .hero-tag');
  if (heroTag && settings.heroTag) heroTag.textContent = settings.heroTag;

  const heroRoles = document.querySelector('#home .hero-roles');
  if (heroRoles && settings.heroRoles) {
    const parts = settings.heroRoles
      .split(/[•,|]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 0) {
      heroRoles.innerHTML = parts
        .map((role, i) => `${i > 0 ? '<span class="dot">•</span>' : ''}<span>${escapeHtml(role)}</span>`)
        .join('');
    }
  }

  const heroDesc = document.querySelector('#home .hero-desc');
  if (heroDesc && settings.heroDescription) {
    heroDesc.innerHTML = formatMultilineHtml(settings.heroDescription);
  }

  const graphicHeading = document.querySelector('#graphic-design .section-heading');
  if (graphicHeading && settings.graphicHeading) {
    graphicHeading.innerHTML = formatMultilineHtml(settings.graphicHeading);
  }

  const graphicStmt = document.querySelector('#graphic-design .graphic-layout > div:last-child p');
  if (graphicStmt && settings.graphicStatement) {
    graphicStmt.textContent = settings.graphicStatement;
  }

  const aboutPs = document.querySelectorAll('#about .about-bio p');
  if (aboutPs[0] && settings.aboutParagraph1) aboutPs[0].textContent = settings.aboutParagraph1;
  if (aboutPs[1] && settings.aboutParagraph2) aboutPs[1].textContent = settings.aboutParagraph2;
  if (aboutPs[2] && settings.aboutMotto) {
    aboutPs[2].innerHTML = `<strong>${escapeHtml(settings.aboutMotto)}</strong>`;
  }

  const ctaHeading = document.querySelector('#about .cta-heading');
  if (ctaHeading && settings.ctaHeading) {
    ctaHeading.innerHTML = formatMultilineHtml(settings.ctaHeading);
  }

  const ctaSub = document.querySelector('#about .cta-sub');
  if (ctaSub && settings.ctaSubtext) {
    ctaSub.textContent = settings.ctaSubtext;
  }

  const contactItems = document.querySelectorAll('#about .contact-item');
  const setContactItemText = (el: Element | undefined, val: string) => {
    if (!el || !val) return;
    const svg = el.querySelector('svg');
    el.innerHTML = '';
    if (svg) el.appendChild(svg);
    el.appendChild(document.createTextNode(' ' + val));
  };
  setContactItemText(contactItems[0], settings.businessEmail);
  setContactItemText(contactItems[1], settings.businessPhone);
  setContactItemText(contactItems[2], settings.studioLocation);
  setContactItemText(contactItems[3], settings.availabilityText);

  const getInTouchBtn = document.getElementById('btn-get-in-touch') as HTMLAnchorElement | null;
  if (getInTouchBtn && settings.businessEmail) {
    getInTouchBtn.href = `mailto:${settings.businessEmail}`;
  }

  const cvBtn = document.getElementById('btn-download-cv') as HTMLAnchorElement | null;
  if (cvBtn && settings.cvUrl && isSafeHttpOrLocalUrl(settings.cvUrl)) {
    cvBtn.href = settings.cvUrl;
    cvBtn.target = '_blank';
    cvBtn.rel = 'noopener noreferrer';
  }

  const setLink = (id: string, url: string) => {
    const el = document.getElementById(id) as HTMLAnchorElement | null;
    if (el && url && isSafeHttpOrLocalUrl(url)) {
      el.href = url;
    }
  };
  setLink('social-facebook', settings.facebookUrl);
  setLink('social-instagram', settings.instagramUrl);
  setLink('social-youtube', settings.youtubeUrl);
  setLink('social-tiktok', settings.tiktokUrl);
  setLink('footer-instagram', settings.instagramUrl);
  setLink('footer-behance', settings.behanceUrl);
  setLink('footer-youtube', settings.youtubeUrl);
}

function getTimestampMillis(val: unknown): number {
  if (val && typeof val === 'object' && 'toMillis' in val && typeof (val as Timestamp).toMillis === 'function') {
    return (val as Timestamp).toMillis();
  }
  return 0;
}

function renderStarsSvg(rating: number): string {
  const clamped = Math.min(Math.max(Math.round(rating), 1), 5);
  return Array.from({ length: 5 }, (_, i) => {
    const filled = i < clamped;
    return `<svg viewBox="0 0 24 24" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><polygon points="12,2 15.09,8.26 22,9.27 17,14.14 18.18,21.02 12,17.77 5.82,21.02 7,14.14 2,9.27 8.91,8.26"/></svg>`;
  }).join('');
}

function renderReviews(items: ReviewItem[]) {
  const listEl = document.getElementById('reviews-list');
  const avgEl = document.getElementById('reviews-avg-score');
  const countEl = document.getElementById('reviews-total-count');
  if (!listEl) return;

  const sorted = [...items].sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt));

  if (countEl) {
    countEl.textContent = sorted.length === 1 ? '1 Review' : `${sorted.length} Reviews`;
  }
  if (avgEl) {
    if (sorted.length === 0) {
      avgEl.textContent = '5.0';
    } else {
      const sum = sorted.reduce((acc, r) => acc + (Number(r.rating) || 5), 0);
      avgEl.textContent = (sum / sorted.length).toFixed(1);
    }
  }

  if (sorted.length === 0) {
    listEl.innerHTML = `
      <div class="reviews-empty">
        <h3>Share Your Experience</h3>
        <p>Worked with DGMODIFY on a poster, edit, or animation? Leave the first review using the form.</p>
      </div>
    `;
    return;
  }

  listEl.innerHTML = sorted
    .map((r) => {
      const safeRating = Math.min(Math.max(Math.round(Number(r.rating) || 5), 1), 5);
      return `
        <article class="review-card">
          <div class="review-card-top">
            <div class="review-stars" aria-label="${safeRating} out of 5 stars">${renderStarsSvg(safeRating)}</div>
            <span class="review-service">${escapeHtml(r.serviceType)}</span>
          </div>
          <p class="review-text">${formatMultilineHtml(r.message)}</p>
          <div class="review-author">
            <span class="review-author-name">${escapeHtml(r.authorName)}</span>
            ${r.authorRole ? `<span class="review-author-role">${escapeHtml(r.authorRole)}</span>` : ''}
          </div>
        </article>
      `;
    })
    .join('');
}

function wireReviewForm() {
  const form = document.getElementById('customer-review-form') as HTMLFormElement | null;
  if (!form) return;

  const starButtons = Array.from(form.querySelectorAll<HTMLButtonElement>('#rf-star-picker [data-star]'));
  const ratingInput = document.getElementById('rf-rating-input') as HTMLInputElement | null;
  const ratingText = document.getElementById('rf-rating-text');
  const messageInput = document.getElementById('rf-message') as HTMLTextAreaElement | null;
  const charCount = document.getElementById('rf-char-count');
  const statusEl = document.getElementById('rf-status');
  const submitBtn = document.getElementById('rf-submit') as HTMLButtonElement | null;

  let currentRating = 5;

  const updateStars = (val: number) => {
    currentRating = Math.min(Math.max(Math.round(val), 1), 5);
    if (ratingInput) ratingInput.value = String(currentRating);
    if (ratingText) ratingText.textContent = `${currentRating} / 5`;
    starButtons.forEach((btn) => {
      const starVal = Number(btn.dataset.star || 0);
      btn.classList.toggle('active', starVal <= currentRating);
      btn.setAttribute('aria-pressed', starVal <= currentRating ? 'true' : 'false');
    });
  };

  starButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      updateStars(Number(btn.dataset.star || 5));
    });
  });

  if (messageInput && charCount) {
    const syncCount = () => {
      charCount.textContent = `${messageInput.value.length} / 600`;
    };
    messageInput.addEventListener('input', syncCount);
    syncCount();
  }

  const setStatus = (msg: string, kind: 'ok' | 'err' | '') => {
    if (!statusEl) return;
    statusEl.textContent = msg;
    statusEl.className = kind ? `rf-status ${kind}` : 'rf-status';
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    setStatus('', '');

    const fd = new FormData(form);
    let clean: ReturnType<typeof sanitizeReviewInput>;
    try {
      clean = sanitizeReviewInput({
        authorName: String(fd.get('authorName') || ''),
        authorRole: String(fd.get('authorRole') || ''),
        serviceType: String(fd.get('serviceType') || 'Graphic Design') as ReviewServiceType,
        rating: Number(fd.get('rating') || currentRating),
        message: String(fd.get('message') || ''),
        published: true,
      });
    } catch (validationErr) {
      setStatus(validationErr instanceof Error ? validationErr.message : 'Please check your review details.', 'err');
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Submitting…';
    }

    const docId = generateSafeDocId('rev');
    const path = `reviews/${docId}`;
    try {
      await setDoc(doc(db, 'reviews', docId), {
        ...clean,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      form.reset();
      updateStars(5);
      if (charCount) charCount.textContent = '0 / 600';
      setStatus('Thank you! Your review has been published.', 'ok');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, path);
      } catch {
        setStatus('Could not submit your review right now. Please try again shortly.', 'err');
      }
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Submit Review';
      }
    }
  });
}

function wireHiddenOwnerAccess() {
  const PORTAL_PATH = '/dg-studio-portal';
  const ownerFab = document.getElementById('owner-admin-fab');

  // Reveal floating Admin Panel shortcut ONLY when the verified owner is signed in
  onAuthStateChanged(auth, async (user) => {
    if (!ownerFab) return;
    if (!user) {
      ownerFab.style.display = 'none';
      return;
    }
    const isAdmin = await checkIsAdminUser(user);
    ownerFab.style.display = isAdmin ? 'inline-flex' : 'none';
  });

  // Private keyboard shortcuts: Shift + Alt + A or Ctrl + Alt + D
  window.addEventListener('keydown', (e) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const isShiftAltA = e.shiftKey && e.altKey && (e.key === 'a' || e.key === 'A');
    const isCtrlAltD = e.ctrlKey && e.altKey && (e.key === 'd' || e.key === 'D');
    if (isShiftAltA || isCtrlAltD) {
      e.preventDefault();
      window.location.href = PORTAL_PATH;
    }
  });

  // Easy 3-click hidden trigger on the footer copyright text OR footer logo
  const attachTripleClick = (el: HTMLElement | null) => {
    if (!el) return;
    let clicks = 0;
    let resetTimer: number | null = null;
    el.addEventListener('click', (e) => {
      clicks++;
      if (resetTimer !== null) window.clearTimeout(resetTimer);
      if (clicks >= 3) {
        e.preventDefault();
        clicks = 0;
        window.location.href = PORTAL_PATH;
        return;
      }
      resetTimer = window.setTimeout(() => {
        clicks = 0;
      }, 2000);
    });
  };

  attachTripleClick(document.getElementById('footer-copy-trigger'));
  attachTripleClick(document.getElementById('footer-brand-logo'));
}

function initPortfolioLiveSync() {
  wireDetailModal();
  wireSectionShowcaseButtons();
  wireReviewForm();
  wireHiddenOwnerAccess();
  void testConnection();

  const projectsQ = query(collection(db, 'projects'), where('published', '==', true));
  onSnapshot(
    projectsQ,
    (snap) => {
      if (snap.empty) return;
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProjectItem, 'id'>) }));
      renderProjects(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'projects');
      } catch {
        // Keep static portfolio fallback visible
      }
    }
  );

  const servicesQ = query(collection(db, 'services'), where('published', '==', true));
  onSnapshot(
    servicesQ,
    (snap) => {
      if (snap.empty) return;
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ServiceItem, 'id'>) }));
      renderServices(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'services');
      } catch {
        // Keep static fallback
      }
    }
  );

  const designQ = query(collection(db, 'designItems'), where('published', '==', true));
  onSnapshot(
    designQ,
    (snap) => {
      if (snap.empty) return;
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DesignItem, 'id'>) }));
      renderDesignItems(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'designItems');
      } catch {
        // Keep static fallback
      }
    }
  );

  const designMediaQ = query(collection(db, 'designMedia'), where('published', '==', true));
  onSnapshot(
    designMediaQ,
    (snap) => {
      latestDesignMedia = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<DesignMediaItem, 'id'>),
      }));
      if (latestDesignItems.length > 0) {
        renderDesignItems(latestDesignItems);
      } else {
        renderAdminVideosInVideoSection();
      }
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'designMedia');
      } catch {
        // Keep static fallback
      }
    }
  );

  const reviewsQ = query(collection(db, 'reviews'), where('published', '==', true));
  onSnapshot(
    reviewsQ,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ReviewItem, 'id'>) }));
      renderReviews(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'reviews');
      } catch {
        // Keep empty fallback
      }
    }
  );

  onSnapshot(
    doc(db, 'siteSettings', 'main'),
    (snap) => {
      if (!snap.exists()) return;
      applySiteSettings(snap.data() as SiteSettings);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, 'siteSettings/main');
      } catch {
        // Keep static fallback
      }
    }
  );
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initPortfolioLiveSync);
} else {
  initPortfolioLiveSync();
}
