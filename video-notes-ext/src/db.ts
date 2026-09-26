import Dexie, { Table } from 'dexie';

export interface VideoNote {
  id?: number;
  videoId: string;
  videoTitle: string;
  channelTitle: string;
  timestamp: number;
  formattedTime: string;
  noteText: string;
  screenshotUrl: string;
  videoUrl?: string;
  createdAt: number;
}

export interface SubtitleSegment {
  start: number;
  formattedTime: string;
  text: string;
}

export interface VideoMeta {
  videoId: string;
  videoTitle: string;
  channelTitle: string;
  videoUrl?: string;
  isFavorite?: boolean;
  summary?: string;
  transcript?: SubtitleSegment[];
  transcriptText?: string;
  updatedAt?: number;
}

export class NotesDatabase extends Dexie {
  notes!: Table<VideoNote, number>;
  videoMeta!: Table<VideoMeta, string>;

  constructor() {
    super('VideoNotesDB');
    this.version(1).stores({
      notes: '++id, videoId, channelTitle, createdAt'
    });
    this.version(2).stores({
      notes: '++id, videoId, channelTitle, createdAt',
      videoMeta: 'videoId, isFavorite, updatedAt'
    });
  }
}

export const db = new NotesDatabase();