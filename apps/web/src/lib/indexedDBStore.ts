/**
 * Client-Side IndexedDB Persistence Store for PulseCut AI.
 * Runs 100% in the user's browser.
 * Persists project metadata, generated clip boundaries, subtitle edits,
 * custom filenames, and export histories across sessions with zero server database.
 */

export interface StoredClip {
  id: string;
  index: number;
  startTime: number;
  endTime: number;
  duration: number;
  filename: string;
  topic: string;
  hookText: string;
  score: number;
  scoreBreakdown?: {
    hook: number;
    story: number;
    audio: number;
    visual: number;
    context: number;
  };
  customPanOffset?: number;
  subtitleThemeId?: string;
  aspectRatio?: string;
  exportedAt?: string;
}

export interface ClientProject {
  id: string;
  title: string;
  sourceFilename: string;
  sourceDuration: number;
  sourceWidth: number;
  sourceHeight: number;
  sourceFps: number;
  fileSizeBytes?: number;
  createdAt: string;
  updatedAt: string;
  selectedPlatform: string;
  targetAspectRatio: string;
  reframeStrategy: string;
  selectedDuration: number;
  clippingMode: 'ai-clipping' | 'gaming-clipping' | 'find-moments';
  clips: StoredClip[];
  subtitlesCount?: number;
}

const DB_NAME = 'PulseCutAI_Studio';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_SETTINGS = 'settings';

class IndexedDBStore {
  private dbPromise: Promise<IDBDatabase> | null = null;

  private getDB(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;

    if (typeof window === 'undefined' || !window.indexedDB) {
      return Promise.reject(new Error('IndexedDB not supported in this environment.'));
    }

    this.dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;
        if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
          const store = db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
          store.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
          db.createObjectStore(STORE_SETTINGS, { keyPath: 'key' });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

    return this.dbPromise;
  }

  async getAllProjects(): Promise<ClientProject[]> {
    try {
      const db = await this.getDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_PROJECTS, 'readonly');
        const store = tx.objectStore(STORE_PROJECTS);
        const index = store.index('updatedAt');
        const req = index.openCursor(null, 'prev'); // Most recent first
        const projects: ClientProject[] = [];

        req.onsuccess = (e) => {
          const cursor = (e.target as IDBRequest<IDBCursorWithValue>).result;
          if (cursor) {
            projects.push(cursor.value);
            cursor.continue();
          } else {
            resolve(projects);
          }
        };

        req.onerror = () => reject(req.error);
      });
    } catch {
      return [];
    }
  }

  async getProject(id: string): Promise<ClientProject | undefined> {
    try {
      const db = await this.getDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_PROJECTS, 'readonly');
        const store = tx.objectStore(STORE_PROJECTS);
        const req = store.get(id);

        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return undefined;
    }
  }

  async saveProject(project: ClientProject): Promise<void> {
    try {
      const db = await this.getDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_PROJECTS, 'readwrite');
        const store = tx.objectStore(STORE_PROJECTS);
        project.updatedAt = new Date().toISOString();
        const req = store.put(project);

        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } catch (e) {
      console.warn('Failed to save project to IndexedDB:', e);
    }
  }

  async deleteProject(id: string): Promise<void> {
    try {
      const db = await this.getDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_PROJECTS, 'readwrite');
        const store = tx.objectStore(STORE_PROJECTS);
        const req = store.delete(id);

        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } catch (e) {
      console.warn('Failed to delete project from IndexedDB:', e);
    }
  }

  async saveSetting<T>(key: string, value: T): Promise<void> {
    try {
      const db = await this.getDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_SETTINGS, 'readwrite');
        const store = tx.objectStore(STORE_SETTINGS);
        const req = store.put({ key, value, updatedAt: new Date().toISOString() });
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } catch (e) {
      console.warn('Failed to save setting to IndexedDB:', e);
    }
  }

  async getSetting<T>(key: string): Promise<T | undefined> {
    try {
      const db = await this.getDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_SETTINGS, 'readonly');
        const store = tx.objectStore(STORE_SETTINGS);
        const req = store.get(key);
        req.onsuccess = () => resolve(req.result?.value as T | undefined);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return undefined;
    }
  }

  async saveYouTubeEdl(record: SavedYouTubeEdlRecord): Promise<void> {
    await this.saveSetting<SavedYouTubeEdlRecord>(getEdlStorageKey(record.videoId), {
      ...record,
      updatedAt: new Date().toISOString(),
    });
  }

  async getYouTubeEdl(videoId: string): Promise<SavedYouTubeEdlRecord | undefined> {
    if (!videoId) return undefined;
    const current = await this.getSetting<SavedYouTubeEdlRecord>(getEdlStorageKey(videoId));
    if (current) return current;

    // Migrate legacy yt_edl:<videoId> keys transparently.
    const legacy = await this.getSetting<SavedYouTubeEdlRecord>(getLegacyEdlStorageKey(videoId));
    if (legacy && Array.isArray(legacy.clips)) {
      const migrated: SavedYouTubeEdlRecord = {
        ...legacy,
        videoId,
        videoUrl: legacy.videoUrl || `https://www.youtube.com/watch?v=${videoId}`,
        updatedAt: legacy.updatedAt || new Date().toISOString(),
      };
      await this.saveSetting<SavedYouTubeEdlRecord>(getEdlStorageKey(videoId), migrated);
      await this.deleteSetting(getLegacyEdlStorageKey(videoId));
      return migrated;
    }
    return undefined;
  }

  async deleteYouTubeEdl(videoId: string): Promise<void> {
    await this.deleteSetting(getEdlStorageKey(videoId));
    await this.deleteSetting(getLegacyEdlStorageKey(videoId));
  }

  private async deleteSetting(key: string): Promise<void> {
    try {
      const db = await this.getDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_SETTINGS, 'readwrite');
        const store = tx.objectStore(STORE_SETTINGS);
        const req = store.delete(key);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } catch {
      // ignore
    }
  }

  /** Exports a persisted EDL as a portable JSON string (for file download/backup). */
  async exportYouTubeEdl(videoId: string): Promise<string | undefined> {
    const record = await this.getYouTubeEdl(videoId);
    if (!record) return undefined;
    const payload: YouTubeEdlExportFile = {
      format: 'pulsecut-edl',
      version: 1,
      exportedAt: new Date().toISOString(),
      record,
    };
    return JSON.stringify(payload, null, 2);
  }

  /** Imports a previously exported EDL JSON string (or legacy timestamp JSON) and persists it. */
  async importYouTubeEdl(rawJson: string, fallbackVideoId?: string): Promise<SavedYouTubeEdlRecord> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      throw new Error('Invalid EDL JSON: the file is not valid JSON.');
    }
    const record = normalizeEdlImport(parsed, fallbackVideoId);
    await this.saveSetting<SavedYouTubeEdlRecord>(getEdlStorageKey(record.videoId), record);
    return record;
  }
}

export interface SavedYouTubeEdlClip {
  id: string;
  index: number;
  title: string;
  startTime: number;
  endTime: number;
  duration: number;
  notes?: string;
}

export interface SavedYouTubeEdlRecord {
  videoId: string;
  videoUrl: string;
  title?: string;
  author?: string;
  updatedAt: string;
  clips: SavedYouTubeEdlClip[];
}

export interface YouTubeEdlExportFile {
  format: 'pulsecut-edl';
  version: 1;
  exportedAt: string;
  record: SavedYouTubeEdlRecord;
}

export const EDL_KEY_PREFIX = 'pulsecut:';
export const LEGACY_EDL_KEY_PREFIX = 'yt_edl:';

export function getEdlStorageKey(videoId: string): string {
  return `${EDL_KEY_PREFIX}${videoId}:edl`;
}

function getLegacyEdlStorageKey(videoId: string): string {
  return `${LEGACY_EDL_KEY_PREFIX}${videoId}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeEdlClip(raw: unknown, index: number, videoId: string): SavedYouTubeEdlClip | null {
  if (!isRecord(raw)) return null;
  const startTime = Number(raw.startTime);
  const endTime = Number(raw.endTime);
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime)) return null;
  if (startTime < 0 || endTime <= startTime) return null;
  const duration =
    Number.isFinite(Number(raw.duration)) && Number(raw.duration) > 0
      ? Number(raw.duration)
      : Math.round((endTime - startTime) * 100) / 100;
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : `clip-${videoId}-${index}`,
    index,
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : `Clip #${index}`,
    startTime,
    endTime,
    duration,
    notes: typeof raw.notes === 'string' && raw.notes.trim() ? raw.notes.trim() : undefined,
  };
}

function extractVideoIdFromUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const match = /(?:v=|youtu\.be\/|shorts\/|live\/|embed\/)([a-zA-Z0-9_-]{11})/.exec(value);
  return match ? match[1] : undefined;
}

function normalizeEdlImport(input: unknown, fallbackVideoId?: string): SavedYouTubeEdlRecord {
  if (!isRecord(input)) {
    throw new Error('Invalid EDL JSON: expected an object.');
  }

  const recordCandidate = isRecord(input.record) ? input.record : input;
  const rawClips = Array.isArray(recordCandidate.clips)
    ? recordCandidate.clips
    : Array.isArray(input.clips)
      ? input.clips
      : Array.isArray(input.timestampClips)
        ? input.timestampClips
        : null;

  if (!rawClips) {
    throw new Error('Invalid EDL JSON: no clips array was found.');
  }

  const videoIdCandidate =
    (typeof recordCandidate.videoId === 'string' && recordCandidate.videoId.trim()) ||
    (typeof input.videoId === 'string' && input.videoId.trim()) ||
    extractVideoIdFromUrl(recordCandidate.videoUrl) ||
    extractVideoIdFromUrl(input.videoUrl) ||
    (fallbackVideoId && fallbackVideoId.trim()) ||
    'imported';

  const videoId = /^[a-zA-Z0-9_-]{11}$/.test(videoIdCandidate) ? videoIdCandidate : videoIdCandidate;
  const clips = rawClips
    .map((clip, idx) => normalizeEdlClip(clip, idx + 1, videoId))
    .filter((clip): clip is SavedYouTubeEdlClip => clip !== null);

  if (clips.length === 0) {
    throw new Error(
      'Invalid EDL JSON: none of the clips have valid start/end times (end must be greater than start).'
    );
  }

  return {
    videoId,
    videoUrl:
      (typeof recordCandidate.videoUrl === 'string' && recordCandidate.videoUrl) ||
      (typeof input.videoUrl === 'string' && input.videoUrl) ||
      `https://www.youtube.com/watch?v=${videoId}`,
    title:
      (typeof recordCandidate.title === 'string' && recordCandidate.title) ||
      (typeof input.title === 'string' && input.title) ||
      undefined,
    author:
      (typeof recordCandidate.author === 'string' && recordCandidate.author) ||
      (typeof input.author === 'string' && input.author) ||
      undefined,
    updatedAt: new Date().toISOString(),
    clips: clips.map((clip, idx) => ({
      ...clip,
      id: `clip-${videoId}-${idx + 1}-${clip.startTime}`,
      index: idx + 1,
    })),
  };
}

export const clientProjectStore = new IndexedDBStore();
