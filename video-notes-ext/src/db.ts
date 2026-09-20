import Dexie, { type Table } from "dexie";

export interface VideoNote {
  id?: number;
  url: string;
  videoTitle?: string;
  text: string;
  image?: string;
  timestamp: number;
  createdAt: number;
}

export class NotesDatabase extends Dexie {
  notes!: Table<VideoNote>;

  constructor() {
    super("VideoNotesDB");
    this.version(1).stores({
      notes: "++id, url, timestamp, createdAt",
    });
  }
}

export const db = new NotesDatabase();