import type { Timestamp, FieldValue } from 'firebase/firestore';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export type ProjectCategory = 'photo' | 'graphic' | 'video' | 'motion';
export type ProjectStylePreset = 'proj-1' | 'proj-2' | 'proj-3' | 'proj-4' | 'proj-5';
export type ServiceIcon = 'photo' | 'graphic' | 'video' | 'motion' | 'logo' | 'social' | 'web' | 'palette';
export type DesignSection = 'graphic' | 'photo' | 'video';
export type GraphicStylePreset = 'gc-1' | 'gc-2' | 'gc-3' | 'gc-4' | 'gc-5';
export type PhotoStylePreset = 'pt-1' | 'pt-2' | 'pt-3' | 'pt-4';
export type VideoStylePreset = 'vd-1' | 'vd-2' | 'vd-3';
export type DesignStylePreset = GraphicStylePreset | PhotoStylePreset | VideoStylePreset;
export type DesignMediaType = 'photo' | 'video';

export interface ProjectItem {
  id: string;
  title: string;
  category: ProjectCategory;
  categoryLabel: string;
  cardText: string;
  description: string;
  client: string;
  year: string;
  toolsUsed: string;
  imageUrl: string;
  projectUrl: string;
  stylePreset: ProjectStylePreset;
  order: number;
  published: boolean;
  createdAt?: Timestamp | FieldValue;
  updatedAt?: Timestamp | FieldValue;
}

export interface ServiceItem {
  id: string;
  name: string;
  description: string;
  icon: ServiceIcon;
  order: number;
  published: boolean;
  createdAt?: Timestamp | FieldValue;
  updatedAt?: Timestamp | FieldValue;
}

export interface DesignItem {
  id: string;
  section: DesignSection;
  code: string;
  title: string;
  description: string;
  imageUrl: string;
  stylePreset: DesignStylePreset;
  order: number;
  published: boolean;
  createdAt?: Timestamp | FieldValue;
  updatedAt?: Timestamp | FieldValue;
}

export interface DesignMediaItem {
  id: string;
  designItemId: string;
  mediaType: DesignMediaType;
  title: string;
  caption: string;
  mediaUrl: string;
  thumbnailUrl: string;
  order: number;
  published: boolean;
  createdAt?: Timestamp | FieldValue;
  updatedAt?: Timestamp | FieldValue;
}

export interface SiteSettings {
  heroTag: string;
  heroRoles: string;
  heroDescription: string;
  graphicHeading: string;
  graphicStatement: string;
  aboutParagraph1: string;
  aboutParagraph2: string;
  aboutMotto: string;
  ctaHeading: string;
  ctaSubtext: string;
  businessEmail: string;
  businessPhone: string;
  studioLocation: string;
  availabilityText: string;
  cvUrl: string;
  facebookUrl: string;
  instagramUrl: string;
  youtubeUrl: string;
  tiktokUrl: string;
  behanceUrl: string;
  updatedAt?: Timestamp | FieldValue;
}

export type ReviewServiceType =
  | 'Photo Editing'
  | 'Graphic Design'
  | 'Video Editing'
  | 'Motion Graphics'
  | 'Logo Animation'
  | 'Social Media Design'
  | 'Web Design';

export interface ReviewItem {
  id: string;
  authorName: string;
  authorRole: string;
  serviceType: ReviewServiceType;
  rating: number;
  message: string;
  published: boolean;
  createdAt?: Timestamp | FieldValue;
  updatedAt?: Timestamp | FieldValue;
}

// Validation constants synchronized verbatim with firebase-blueprint.json & firestore.rules
export const VALID_PROJECT_CATEGORIES: readonly ProjectCategory[] = ['photo', 'graphic', 'video', 'motion'];
export const VALID_PROJECT_PRESETS: readonly ProjectStylePreset[] = ['proj-1', 'proj-2', 'proj-3', 'proj-4', 'proj-5'];
export const VALID_SERVICE_ICONS: readonly ServiceIcon[] = ['photo', 'graphic', 'video', 'motion', 'logo', 'social', 'web', 'palette'];
export const VALID_GRAPHIC_PRESETS: readonly GraphicStylePreset[] = ['gc-1', 'gc-2', 'gc-3', 'gc-4', 'gc-5'];
export const VALID_PHOTO_PRESETS: readonly PhotoStylePreset[] = ['pt-1', 'pt-2', 'pt-3', 'pt-4'];
export const VALID_VIDEO_PRESETS: readonly VideoStylePreset[] = ['vd-1', 'vd-2', 'vd-3'];
export const VALID_DESIGN_SECTIONS: readonly DesignSection[] = ['graphic', 'photo', 'video'];
export const VALID_DESIGN_MEDIA_TYPES: readonly DesignMediaType[] = ['photo', 'video'];
export const VALID_REVIEW_SERVICES: readonly ReviewServiceType[] = [
  'Photo Editing',
  'Graphic Design',
  'Video Editing',
  'Motion Graphics',
  'Logo Animation',
  'Social Media Design',
  'Web Design',
];

function clampString(val: unknown, maxLen: number): string {
  return String(val ?? '').trim().slice(0, maxLen);
}

function clampOrder(val: unknown): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return 0;
  if (n > 9999) return 9999;
  return Math.round(n);
}

export function sanitizeProjectInput(input: Omit<ProjectItem, 'id' | 'createdAt' | 'updatedAt'>) {
  const title = clampString(input.title, 120);
  if (!title) throw new Error('Project title is required.');

  const category: ProjectCategory = VALID_PROJECT_CATEGORIES.includes(input.category)
    ? input.category
    : 'graphic';

  const categoryLabel = clampString(input.categoryLabel, 60) || defaultCategoryLabel(category);
  const cardText = clampString(input.cardText, 60) || title.toUpperCase().slice(0, 60);
  const stylePreset: ProjectStylePreset = VALID_PROJECT_PRESETS.includes(input.stylePreset)
    ? input.stylePreset
    : 'proj-1';

  return {
    title,
    category,
    categoryLabel,
    cardText,
    description: clampString(input.description, 1500),
    client: clampString(input.client, 100),
    year: clampString(input.year, 20),
    toolsUsed: clampString(input.toolsUsed, 200),
    imageUrl: clampString(input.imageUrl, 350000),
    projectUrl: clampString(input.projectUrl, 1000),
    stylePreset,
    order: clampOrder(input.order),
    published: Boolean(input.published),
  };
}

export function sanitizeServiceInput(input: Omit<ServiceItem, 'id' | 'createdAt' | 'updatedAt'>) {
  const name = clampString(input.name, 80);
  const description = clampString(input.description, 400);
  if (!name) throw new Error('Service name is required.');
  if (!description) throw new Error('Service description is required.');

  const icon: ServiceIcon = VALID_SERVICE_ICONS.includes(input.icon) ? input.icon : 'graphic';

  return {
    name,
    description,
    icon,
    order: clampOrder(input.order),
    published: Boolean(input.published),
  };
}

export function sanitizeDesignItemInput(input: Omit<DesignItem, 'id' | 'createdAt' | 'updatedAt'>) {
  const title = clampString(input.title, 80);
  if (!title) throw new Error('Design item title is required.');

  const section: DesignSection =
    input.section === 'photo' ? 'photo' : input.section === 'video' ? 'video' : 'graphic';
  const code = clampString(input.code, 16) || title.slice(0, 3).toUpperCase();

  let stylePreset: DesignStylePreset;
  if (section === 'graphic') {
    stylePreset = (VALID_GRAPHIC_PRESETS as readonly string[]).includes(input.stylePreset)
      ? (input.stylePreset as GraphicStylePreset)
      : 'gc-1';
  } else if (section === 'photo') {
    stylePreset = (VALID_PHOTO_PRESETS as readonly string[]).includes(input.stylePreset)
      ? (input.stylePreset as PhotoStylePreset)
      : 'pt-1';
  } else {
    stylePreset = (VALID_VIDEO_PRESETS as readonly string[]).includes(input.stylePreset)
      ? (input.stylePreset as VideoStylePreset)
      : 'vd-1';
  }

  return {
    section,
    code,
    title,
    description: clampString(input.description, 1000),
    imageUrl: clampString(input.imageUrl, 350000),
    stylePreset,
    order: clampOrder(input.order),
    published: Boolean(input.published),
  };
}

export function sanitizeDesignMediaInput(
  input: Omit<DesignMediaItem, 'id' | 'createdAt' | 'updatedAt'>
) {
  const designItemId = clampString(input.designItemId, 128);
  if (!designItemId || !/^[a-zA-Z0-9_-]+$/.test(designItemId)) {
    throw new Error('Please choose a valid design category.');
  }

  const mediaType: DesignMediaType = input.mediaType === 'video' ? 'video' : 'photo';
  const title = clampString(input.title, 120);
  if (!title) throw new Error('Please enter a title for this photo or video.');

  const mediaUrl = clampString(input.mediaUrl, 350000);
  if (!mediaUrl) {
    throw new Error(
      mediaType === 'photo'
        ? 'Please upload a photo or paste an image URL.'
        : 'Please paste a YouTube, Vimeo, Google Drive, or MP4 video URL.'
    );
  }

  return {
    designItemId,
    mediaType,
    title,
    caption: clampString(input.caption, 500),
    mediaUrl,
    thumbnailUrl: clampString(input.thumbnailUrl, 350000),
    order: clampOrder(input.order),
    published: Boolean(input.published),
  };
}

export function sanitizeSiteSettingsInput(input: Omit<SiteSettings, 'updatedAt'>) {
  const heroTag = clampString(input.heroTag, 60);
  const heroRoles = clampString(input.heroRoles, 200);
  const heroDescription = clampString(input.heroDescription, 400);
  const graphicHeading = clampString(input.graphicHeading, 120);
  const graphicStatement = clampString(input.graphicStatement, 600);
  const aboutParagraph1 = clampString(input.aboutParagraph1, 800);
  const aboutParagraph2 = clampString(input.aboutParagraph2, 800);
  const aboutMotto = clampString(input.aboutMotto, 160);
  const ctaHeading = clampString(input.ctaHeading, 120);
  const ctaSubtext = clampString(input.ctaSubtext, 240);

  if (!heroTag || !heroRoles || !heroDescription) {
    throw new Error('Hero tag, roles, and description are required.');
  }
  if (!graphicHeading || !graphicStatement) {
    throw new Error('Graphic design heading and statement are required.');
  }
  if (!aboutParagraph1 || !aboutParagraph2 || !aboutMotto) {
    throw new Error('About section paragraphs and motto are required.');
  }
  if (!ctaHeading || !ctaSubtext) {
    throw new Error('Contact CTA heading and subtext are required.');
  }

  return {
    heroTag,
    heroRoles,
    heroDescription,
    graphicHeading,
    graphicStatement,
    aboutParagraph1,
    aboutParagraph2,
    aboutMotto,
    ctaHeading,
    ctaSubtext,
    businessEmail: clampString(input.businessEmail, 120),
    businessPhone: clampString(input.businessPhone, 40),
    studioLocation: clampString(input.studioLocation, 120),
    availabilityText: clampString(input.availabilityText, 120),
    cvUrl: clampString(input.cvUrl, 1000),
    facebookUrl: clampString(input.facebookUrl, 300),
    instagramUrl: clampString(input.instagramUrl, 300),
    youtubeUrl: clampString(input.youtubeUrl, 300),
    tiktokUrl: clampString(input.tiktokUrl, 300),
    behanceUrl: clampString(input.behanceUrl, 300),
  };
}

export function sanitizeReviewInput(input: Omit<ReviewItem, 'id' | 'createdAt' | 'updatedAt'>) {
  const authorName = clampString(input.authorName, 80);
  if (authorName.length < 2) {
    throw new Error('Please enter your name (at least 2 characters).');
  }

  const authorRole = clampString(input.authorRole, 80);
  const serviceType: ReviewServiceType = (VALID_REVIEW_SERVICES as readonly string[]).includes(
    input.serviceType
  )
    ? input.serviceType
    : 'Graphic Design';

  const rawRating = Math.round(Number(input.rating));
  const rating = Number.isFinite(rawRating) ? Math.min(Math.max(rawRating, 1), 5) : 5;

  const message = clampString(input.message, 600);
  if (message.length < 5) {
    throw new Error('Please write a short review (at least 5 characters).');
  }

  return {
    authorName,
    authorRole,
    serviceType,
    rating,
    message,
    published: Boolean(input.published),
  };
}

export function defaultCategoryLabel(cat: ProjectCategory): string {
  switch (cat) {
    case 'photo': return 'Photo Editing';
    case 'graphic': return 'Graphic Design';
    case 'video': return 'Video Editing';
    case 'motion': return 'Motion Design';
  }
}

export function generateSafeDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  const stamp = Date.now().toString(36);
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'item';
  return `${cleanPrefix}-${stamp}-${rand}`;
}

export function escapeHtml(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function isSafeHttpOrLocalUrl(url: string): boolean {
  if (!url) return false;
  if (url.startsWith('/') || url.startsWith('./')) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}
