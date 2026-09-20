import React, { useEffect, useState } from "react";
import { db, type VideoNote } from "./db";
import { NoteForm } from "./components/NoteForm";

export const App: React.FC = () => {
  const [currentUrl, setCurrentUrl] = useState<string>("");
  const [notes, setNotes] = useState<VideoNote[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  // 1. Fetch current tab URL safely
  const loadTabAndNotes = async () => {
    try {
      // Check if running inside Chrome Extension environment
      if (typeof chrome !== "undefined" && chrome.tabs?.query) {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab?.url) {
          const cleanUrl = tab.url.split("&t=")[0];
          setCurrentUrl(cleanUrl);
          await loadNotes(cleanUrl);
        }
      } else {
        // Fallback for local development (http://localhost:5173)
        const mockUrl = "https://www.youtube.com/watch?v=mock_video_id";
        setCurrentUrl(mockUrl);
        await loadNotes(mockUrl);
      }
    } catch (err) {
      console.error("Error loading notes:", err);
    } finally {
      setLoading(false);
    }
  };

  const loadNotes = async (url: string) => {
    const videoNotes = await db.notes
      .where("url")
      .equals(url)
      .sortBy("timestamp");
    setNotes(videoNotes);
  };

  useEffect(() => {
    loadTabAndNotes();

    // Guard the listener: only run if chrome.tabs.onUpdated exists
    if (typeof chrome !== "undefined" && chrome.tabs?.onUpdated) {
      const handleTabUpdate = (
        _tabId: number,
        changeInfo: chrome.tabs.TabChangeInfo,
        tab: chrome.tabs.Tab
      ) => {
        if (changeInfo.url && tab.active) {
          const cleanUrl = changeInfo.url.split("&t=")[0];
          setCurrentUrl(cleanUrl);
          db.notes.where("url").equals(cleanUrl).sortBy("timestamp").then(setNotes);
        }
      };

      chrome.tabs.onUpdated.addListener(handleTabUpdate);
      return () => chrome.tabs.onUpdated.removeListener(handleTabUpdate);
    }
  }, []);

  // 2. Add new note
  const handleSaveNote = async (data: {
    text: string;
    image?: string;
    timestamp?: number;
  }) => {
    if (!currentUrl) return;

    await db.notes.add({
      url: currentUrl,
      text: data.text,
      image: data.image,
      timestamp: data.timestamp ?? 0,
      createdAt: Date.now(),
    });

    await loadNotes(currentUrl);
  };

  // 3. Delete note
  const handleDeleteNote = async (id?: number) => {
    if (!id) return;
    await db.notes.delete(id);
    setNotes((prev) => prev.filter((n) => n.id !== id));
  };

  // 4. Seek video safely
  const handleSeek = async (seconds: number) => {
    if (typeof chrome !== "undefined" && chrome.tabs?.query) {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id) {
        chrome.tabs.sendMessage(tab.id, { action: "SEEK_TO", time: seconds });
      }
    } else {
      console.log(`[Dev Mode] Seeking to: ${seconds}s`);
    }
  };

  const formatTime = (totalSeconds: number) => {
    const hrs = Math.floor(totalSeconds / 3600);
    const mins = Math.floor((totalSeconds % 3600) / 60);
    const secs = totalSeconds % 60;
    const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
    if (hrs > 0) return `${hrs}:${pad(mins)}:${pad(secs)}`;
    return `${mins}:${pad(secs)}`;
  };

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center text-xs text-gray-500">
        Loading...
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen bg-white text-gray-800 antialiased">
      <header className="p-3 border-b bg-gray-50 flex items-center justify-between sticky top-0 z-10">
        <div>
          <h1 className="font-semibold text-sm">Video Notes</h1>
          <p className="text-[11px] text-gray-500 truncate max-w-[200px]">
            {currentUrl ? new URL(currentUrl).hostname : "No active video"}
          </p>
        </div>
        <span className="text-xs px-2 py-0.5 bg-gray-200 text-gray-700 rounded-full font-medium">
          {notes.length}
        </span>
      </header>

      <NoteForm onSaveNote={handleSaveNote} />

      <main className="flex-1 overflow-y-auto p-4 space-y-3">
        {notes.length === 0 ? (
          <div className="text-center py-10 text-gray-400 text-xs">
            No notes taken for this video yet. Take a snapshot or write a note above.
          </div>
        ) : (
          notes.map((note) => (
            <article
              key={note.id}
              className="p-3 border rounded-lg bg-gray-50/50 hover:bg-gray-50 transition-colors flex flex-col gap-2"
            >
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => handleSeek(note.timestamp)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-mono font-medium bg-blue-50 text-blue-700 hover:bg-blue-100 rounded border border-blue-200"
                >
                  ▶ {formatTime(note.timestamp)}
                </button>

                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-gray-400">
                    {new Date(note.createdAt).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleDeleteNote(note.id)}
                    className="text-gray-400 hover:text-red-600 text-xs"
                  >
                    ✕
                  </button>
                </div>
              </div>

              {note.text && (
                <p className="text-xs text-gray-700 whitespace-pre-wrap leading-relaxed">
                  {note.text}
                </p>
              )}

              {note.image && (
                <div className="relative group rounded border overflow-hidden bg-black/5">
                  <img
                    src={note.image}
                    alt={`Screenshot at ${formatTime(note.timestamp)}`}
                    className="w-full max-h-48 object-contain cursor-pointer"
                    onClick={() => handleSeek(note.timestamp)}
                  />
                </div>
              )}
            </article>
          ))
        )}
      </main>
    </div>
  );
};

export default App;