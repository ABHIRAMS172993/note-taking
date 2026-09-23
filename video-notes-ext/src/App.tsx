import React, { useState, useEffect, useRef } from 'react';
import { db, VideoNote, VideoMeta } from './db';
import { downloadMarkdown, downloadVideoMarkdown } from './utils/export';
import { copyImageToClipboard } from './utils/image';
import { VideoDetailPage } from './components/VideoDetailPage';

interface VideoRect {
  x: number;
  y: number;
  width: number;
  height: number;
  devicePixelRatio: number;
}

interface VideoInfoResponse {
  currentTime: number;
  formattedTime: string;
  videoTitle: string;
  channelTitle: string;
  videoId: string;
  screenshotUrl: string;
  rect?: VideoRect | null;
  hasVideo?: boolean;
}

// Helper to crop visible tab screenshot to video element bounding box
async function cropImage(dataUrl: string, rect: VideoRect): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const dpr = rect.devicePixelRatio || 1;
        const canvas = document.createElement('canvas');
        const cropX = Math.max(0, Math.round(rect.x * dpr));
        const cropY = Math.max(0, Math.round(rect.y * dpr));
        const cropWidth = Math.min(img.width - cropX, Math.round(rect.width * dpr));
        const cropHeight = Math.min(img.height - cropY, Math.round(rect.height * dpr));

        if (cropWidth <= 10 || cropHeight <= 10) {
          resolve(dataUrl);
          return;
        }

        canvas.width = cropWidth;
        canvas.height = cropHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, cropX, cropY, cropWidth, cropHeight, 0, 0, cropWidth, cropHeight);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      } catch (err) {
        console.warn("Crop failed, fallback to full tab:", err);
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

// Fallback to capture tab via chrome.tabs.captureVisibleTab
async function captureTabFallback(windowId?: number): Promise<string> {
  return new Promise((resolve) => {
    if (typeof chrome === "undefined" || !chrome.tabs?.captureVisibleTab) {
      resolve("");
      return;
    }
    const callback = (dataUrl?: string) => {
      if (chrome.runtime.lastError || !dataUrl) {
        console.warn("captureVisibleTab error:", chrome.runtime.lastError?.message);
        resolve("");
      } else {
        resolve(dataUrl);
      }
    };

    if (typeof windowId === "number") {
      chrome.tabs.captureVisibleTab(windowId, { format: "jpeg", quality: 85 }, callback);
    } else {
      chrome.tabs.captureVisibleTab({ format: "jpeg", quality: 85 }, callback);
    }
  });
}

export function App() {
  const [notes, setNotes] = useState<VideoNote[]>([]);
  const [favoritesMap, setFavoritesMap] = useState<Record<string, boolean>>({});
  const [activeTab, setActiveTab] = useState<'all' | 'favorites'>('all');
  
  // Navigation: null = Home/Compartments, string = Video Detail Page
  const [selectedVideoId, setSelectedVideoId] = useState<string | null>(null);

  const [noteText, setNoteText] = useState('');
  const [includeScreenshot, setIncludeScreenshot] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Edit Note Modal State
  const [editingNote, setEditingNote] = useState<VideoNote | null>(null);
  const [editText, setEditText] = useState('');

  // Lightbox / Image Viewer Modal State
  const [activeImageNote, setActiveImageNote] = useState<VideoNote | null>(null);

  // Scroll reference for main feed
  const mainScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Check URL parameters for direct video routing (e.g. opened in full tab)
    const urlParams = new URLSearchParams(window.location.search);
    const videoIdParam = urlParams.get('videoId');
    if (videoIdParam) {
      setSelectedVideoId(videoIdParam);
    }

    loadData();
  }, []);

  const showToast = (msg: string) => {
    setStatusMessage(msg);
    setTimeout(() => setStatusMessage(null), 3000);
  };

  const loadData = async () => {
    try {
      const allNotes = await db.notes.orderBy('createdAt').reverse().toArray();
      setNotes(allNotes);

      const allMeta = await db.videoMeta.toArray();
      const favMap: Record<string, boolean> = {};
      allMeta.forEach((meta) => {
        if (meta.isFavorite) favMap[meta.videoId] = true;
      });
      setFavoritesMap(favMap);
    } catch (err) {
      console.error("Error loading notes and favorites:", err);
    }
  };

  // Open in a new Chrome browser tab
  const handleOpenInNewTab = (videoId?: string) => {
    if (typeof chrome !== "undefined" && chrome.tabs?.create) {
      const targetUrl = videoId
        ? chrome.runtime.getURL(`index.html?videoId=${encodeURIComponent(videoId)}`)
        : chrome.runtime.getURL('index.html');
      chrome.tabs.create({ url: targetUrl });
    } else {
      // Fallback for dev / browser environment
      const targetUrl = videoId ? `?videoId=${encodeURIComponent(videoId)}` : window.location.pathname;
      window.open(targetUrl, '_blank');
    }
  };

  // Toggle Favorite for a video
  const handleToggleFavorite = async (videoId: string, isFav: boolean) => {
    try {
      const existing = await db.videoMeta.get(videoId);
      const matchingNote = notes.find((n) => n.videoId === videoId);
      
      await db.videoMeta.put({
        videoId,
        videoTitle: existing?.videoTitle || matchingNote?.videoTitle || "Video",
        channelTitle: existing?.channelTitle || matchingNote?.channelTitle || "Channel",
        isFavorite: isFav,
        summary: existing?.summary || "",
        updatedAt: Date.now(),
      });

      setFavoritesMap((prev) => ({
        ...prev,
        [videoId]: isFav,
      }));

      showToast(isFav ? "Added to Favorites ⭐" : "Removed from Favorites");
    } catch (err) {
      console.error("Failed to toggle favorite:", err);
    }
  };

  // Seek video in matching or active video tab
  const handleSeek = async (timestamp: number, targetVideoId?: string) => {
    if (typeof chrome === "undefined" || !chrome.tabs) return;
    try {
      const allTabs = await chrome.tabs.query({});
      let targetTab: chrome.tabs.Tab | undefined;

      const vid = targetVideoId || selectedVideoId;
      if (vid && vid !== 'unknown') {
        targetTab = allTabs.find((t) => t.url && t.url.includes(vid));
      }
      if (!targetTab) {
        targetTab = allTabs.find(
          (t) => t.active && t.url && !t.url.startsWith('chrome-extension://') && !t.url.startsWith('chrome://')
        );
      }
      if (!targetTab) {
        targetTab = allTabs.find(
          (t) => t.url && (t.url.includes('youtube.com') || t.url.includes('coursera.org') || t.url.includes('udemy.com'))
        );
      }

      if (targetTab?.id) {
        chrome.tabs.sendMessage(targetTab.id, { action: "SEEK_TO_TIME", time: timestamp });
        if (targetTab.windowId) {
          chrome.windows.update(targetTab.windowId, { focused: true }).catch(() => {});
        }
        chrome.tabs.update(targetTab.id, { active: true }).catch(() => {});
      }
    } catch (err) {
      console.error("Seek error:", err);
    }
  };

  const handleSaveNote = async () => {
    if (typeof chrome === "undefined" || !chrome.tabs) {
      alert("Please run this inside the Chrome Extension side panel.");
      return;
    }

    setIsSaving(true);
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab || !tab.id) {
        throw new Error("No active tab found.");
      }

      // 1. Try sending message to content script
      let videoInfo: VideoInfoResponse = await new Promise((resolve) => {
        chrome.tabs.sendMessage(tab.id!, { action: "GET_VIDEO_INFO" }, (response) => {
          if (chrome.runtime.lastError || !response) {
            resolve({
              currentTime: 0,
              formattedTime: "00:00",
              videoTitle: tab.title || "Video",
              channelTitle: "Unknown",
              videoId: "unknown",
              screenshotUrl: "",
              rect: null,
              hasVideo: false
            });
          } else {
            resolve(response);
          }
        });
      });

      // 2. If content script wasn't reachable, try injecting it dynamically and retrying
      if (!videoInfo.hasVideo && !videoInfo.screenshotUrl && chrome.scripting) {
        try {
          await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: ['content.js']
          });
          videoInfo = await new Promise((resolve) => {
            chrome.tabs.sendMessage(tab.id!, { action: "GET_VIDEO_INFO" }, (response) => {
              if (chrome.runtime.lastError || !response) {
                resolve(videoInfo);
              } else {
                resolve(response);
              }
            });
          });
        } catch {
          // Scripting injection error or restricted URL (e.g. chrome://)
        }
      }

      let finalScreenshotUrl = includeScreenshot ? (videoInfo.screenshotUrl || "") : "";

      // 3. Fallback: If screenshot requested but direct canvas was empty/blocked, capture visible tab
      if (includeScreenshot && !finalScreenshotUrl) {
        const tabScreenshot = await captureTabFallback(tab.windowId);
        if (tabScreenshot) {
          if (videoInfo.rect && videoInfo.rect.width > 20 && videoInfo.rect.height > 20) {
            finalScreenshotUrl = await cropImage(tabScreenshot, videoInfo.rect);
          } else {
            finalScreenshotUrl = tabScreenshot;
          }
        }
      }

      const newNote: VideoNote = {
        videoId: videoInfo.videoId || "unknown",
        videoTitle: videoInfo.videoTitle || tab.title || "Video",
        channelTitle: videoInfo.channelTitle || "Unknown",
        timestamp: videoInfo.currentTime || 0,
        formattedTime: videoInfo.formattedTime || "00:00",
        noteText: noteText.trim() || `Snapshot at ${videoInfo.formattedTime || "00:00"}`,
        screenshotUrl: finalScreenshotUrl,
        createdAt: Date.now(),
      };

      await db.notes.add(newNote);
      setNoteText("");
      await loadData();
      showToast("Note & Snapshot saved!");
    } catch (err) {
      console.error("Failed to save note/snapshot:", err);
      alert("Could not capture. If on YouTube or a video page, try refreshing the tab.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleUpdate = async () => {
    if (!editingNote || editingNote.id === undefined) return;
    await db.notes.update(editingNote.id, { noteText: editText });
    setEditingNote(null);
    loadData();
    showToast("Note updated!");
  };

  const handleDelete = async (id?: number) => {
    if (id === undefined) return;
    if (confirm("Delete this note/snapshot?")) {
      await db.notes.delete(id);
      loadData();
      showToast("Note deleted");
    }
  };

  const handleDeleteAllNotesForVideo = async (videoId: string) => {
    if (confirm("Are you sure you want to delete ALL notes and snapshots for this video?")) {
      await db.notes.where('videoId').equals(videoId).delete();
      await db.videoMeta.delete(videoId);
      setSelectedVideoId(null);
      loadData();
      showToast("All notes for this video deleted");
    }
  };

  const handleDownloadImage = (url: string, filename: string) => {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleCopyImage = async (url: string) => {
    try {
      await copyImageToClipboard(url);
      showToast("Screenshot copied to clipboard!");
    } catch (err) {
      console.error("Failed to copy image:", err);
      showToast("Failed to copy image (browser clipboard restriction)");
    }
  };

  const scrollToTop = () => {
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const scrollToBottom = () => {
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTo({
        top: mainScrollRef.current.scrollHeight,
        behavior: 'smooth'
      });
    }
  };

  // Filter notes based on active tab and search query
  const filteredNotes = notes.filter((n) => {
    if (activeTab === 'favorites' && !favoritesMap[n.videoId]) {
      return false;
    }
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      (n.noteText && n.noteText.toLowerCase().includes(q)) ||
      (n.videoTitle && n.videoTitle.toLowerCase().includes(q)) ||
      (n.channelTitle && n.channelTitle.toLowerCase().includes(q))
    );
  });

  // Group notes by Channel -> Video
  interface VideoGroup {
    videoId: string;
    videoTitle: string;
    channelTitle: string;
    notes: VideoNote[];
  }

  const groupedByChannel = filteredNotes.reduce((acc, note) => {
    const channel = note.channelTitle || 'Other Channels';
    const videoId = note.videoId || 'unknown';
    const videoTitle = note.videoTitle || 'Untitled Video';

    if (!acc[channel]) acc[channel] = {};
    if (!acc[channel][videoId]) {
      acc[channel][videoId] = {
        videoId,
        videoTitle,
        channelTitle: channel,
        notes: []
      };
    }

    acc[channel][videoId].notes.push(note);
    return acc;
  }, {} as Record<string, Record<string, VideoGroup>>);

  // If viewing a specific video detail page
  if (selectedVideoId) {
    const videoNotes = notes.filter((n) => n.videoId === selectedVideoId);
    const videoTitle = videoNotes[0]?.videoTitle || "Video Snapshots";
    const channelTitle = videoNotes[0]?.channelTitle || "Channel";

    return (
      <>
        <VideoDetailPage
          videoId={selectedVideoId}
          videoTitle={videoTitle}
          channelTitle={channelTitle}
          notes={videoNotes}
          isFavorite={!!favoritesMap[selectedVideoId]}
          onToggleFavorite={handleToggleFavorite}
          onBack={() => setSelectedVideoId(null)}
          onSeek={handleSeek}
          onOpenImageModal={(note) => setActiveImageNote(note)}
          onEditNote={(note) => {
            setEditingNote(note);
            setEditText(note.noteText);
          }}
          onDeleteNote={handleDelete}
          onDeleteAllNotesForVideo={handleDeleteAllNotesForVideo}
          onOpenInNewTab={handleOpenInNewTab}
          onShowToast={showToast}
        />

        {/* Global Lightbox Modal */}
        {activeImageNote && (
          <div
            className="fixed inset-0 bg-black/85 backdrop-blur-xs flex flex-col items-center justify-center p-3 z-50 animate-fade-in"
            onClick={() => setActiveImageNote(null)}
          >
            <div
              className="bg-slate-900 border border-slate-700 rounded-xl overflow-hidden max-w-full w-full max-h-[90vh] flex flex-col shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="bg-slate-800 px-3 py-2 flex justify-between items-center text-white border-b border-slate-700">
                <div className="flex items-center gap-2 truncate pr-2">
                  <span className="text-xs bg-indigo-600 px-2 py-0.5 rounded font-mono">
                    {activeImageNote.formattedTime}
                  </span>
                  <span className="text-xs font-semibold truncate text-slate-200">
                    {activeImageNote.videoTitle}
                  </span>
                </div>
                <button
                  onClick={() => setActiveImageNote(null)}
                  className="text-slate-400 hover:text-white text-base px-1.5 py-0.5 rounded cursor-pointer transition"
                >
                  ✕
                </button>
              </div>

              <div className="flex-1 bg-black flex items-center justify-center overflow-auto p-2 min-h-48 max-h-[65vh]">
                <img
                  src={activeImageNote.screenshotUrl}
                  alt="Full Snapshot"
                  className="max-w-full max-h-full object-contain rounded shadow-md select-none"
                />
              </div>

              <div className="bg-slate-800 px-3 py-2.5 flex flex-wrap justify-between items-center gap-2 text-xs border-t border-slate-700">
                <p className="text-slate-300 text-xs italic truncate flex-1 min-w-[150px]">
                  "{activeImageNote.noteText}"
                </p>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleSeek(activeImageNote.timestamp)}
                    className="bg-indigo-600 hover:bg-indigo-700 text-white px-2.5 py-1 rounded text-xs transition cursor-pointer flex items-center gap-1 font-medium"
                  >
                    <span>⏱️</span> Jump in Video
                  </button>
                  <button
                    onClick={() => handleCopyImage(activeImageNote.screenshotUrl)}
                    className="bg-slate-700 hover:bg-slate-600 text-white px-2.5 py-1 rounded text-xs transition cursor-pointer flex items-center gap-1"
                  >
                    <span>📋</span> Copy
                  </button>
                  <button
                    onClick={() => handleDownloadImage(activeImageNote.screenshotUrl, `snapshot-${activeImageNote.formattedTime}.jpg`)}
                    className="bg-slate-700 hover:bg-slate-600 text-white px-2.5 py-1 rounded text-xs transition cursor-pointer flex items-center gap-1"
                  >
                    <span>💾</span> Download
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Global Edit Modal */}
        {editingNote && (
          <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 z-50">
            <div className="bg-white p-4 rounded-xl w-full max-w-sm space-y-3 shadow-2xl border border-slate-200">
              <h3 className="font-bold text-xs uppercase tracking-wide text-slate-800 flex items-center gap-1.5">
                <span>✏️</span> Edit Note
              </h3>
              <textarea
                value={editText}
                onChange={(e) => setEditText(e.target.value)}
                className="w-full border border-slate-300 rounded-lg p-2.5 text-xs h-28 focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
              />
              <div className="flex justify-end gap-2 pt-1">
                <button
                  onClick={() => setEditingNote(null)}
                  className="px-3 py-1.5 text-slate-600 text-xs hover:bg-slate-100 rounded-lg cursor-pointer transition font-medium"
                >
                  Cancel
                </button>
                <button
                  onClick={handleUpdate}
                  className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold shadow-sm cursor-pointer transition"
                >
                  Save Changes
                </button>
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  // Main Compartments List (Home View)
  return (
    <div className="h-screen w-full flex flex-col bg-slate-50 text-sm text-slate-800 antialiased font-sans overflow-hidden relative">
      {/* Top Header */}
      <header className="bg-indigo-600 text-white px-4 py-3 shadow-md flex justify-between items-center shrink-0 z-30">
        <div className="flex items-center gap-2">
          <span className="text-xl">📸</span>
          <div>
            <h1 className="font-bold text-sm leading-tight tracking-wide">Video Notes & Stills</h1>
            <p className="text-[11px] text-indigo-100 opacity-90">
              {notes.length} saved snapshot{notes.length === 1 ? '' : 's'}
            </p>
          </div>
        </div>
        
        <div className="flex items-center gap-1.5">
          {/* Open in Full Browser Tab */}
          <button
            onClick={() => handleOpenInNewTab()}
            className="text-xs bg-indigo-700 hover:bg-indigo-800 text-white px-2.5 py-1 rounded-lg border border-indigo-500/80 shadow-xs flex items-center gap-1 transition cursor-pointer font-medium"
            title="Open in full browser tab"
          >
            <span>↗</span> Full Tab
          </button>

          {notes.length > 0 && (
            <button
              onClick={() => downloadMarkdown(notes)}
              className="text-xs bg-indigo-700 hover:bg-indigo-800 text-white px-2.5 py-1 rounded-lg border border-indigo-500 shadow-xs flex items-center gap-1 transition cursor-pointer font-medium"
              title="Export all notes to Markdown"
            >
              <span>📝</span> Export All
            </button>
          )}
        </div>
      </header>

      {/* Toast Notification */}
      {statusMessage && (
        <div className="bg-indigo-900 text-white text-xs px-3 py-1.5 text-center transition-all animate-fade-in shadow-inner shrink-0">
          {statusMessage}
        </div>
      )}

      {/* Scrollable Feed Container */}
      <main
        ref={mainScrollRef}
        className="flex-1 p-3 space-y-4 overflow-y-auto overscroll-contain scroll-smooth pb-24"
      >
        {/* Quick Capture Card */}
        <div className="bg-white p-3.5 rounded-xl shadow-xs border border-slate-200 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-slate-800 text-xs tracking-wide uppercase flex items-center gap-1.5">
              <span>✍️</span> Take Note & Capture Frame
            </h2>
          </div>

          <textarea
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            placeholder="Type your notes or key takeaways here..."
            className="w-full border border-slate-300 rounded-lg p-2.5 text-xs h-20 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent bg-slate-50/50 resize-none"
          />

          <div className="flex justify-between items-center pt-0.5">
            <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none font-medium">
              <input
                type="checkbox"
                checked={includeScreenshot}
                onChange={(e) => setIncludeScreenshot(e.target.checked)}
                className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer border-slate-300"
              />
              Capture Screenshot
            </label>

            <button
              onClick={handleSaveNote}
              disabled={isSaving}
              className="bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white px-3.5 py-1.5 rounded-lg text-xs font-semibold shadow-sm transition flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {isSaving ? (
                <>
                  <svg className="animate-spin h-3.5 w-3.5 text-white" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                  </svg>
                  <span>Capturing...</span>
                </>
              ) : (
                <>
                  <span>📸</span> Save Snapshot
                </>
              )}
            </button>
          </div>
        </div>

        {/* Filter Navigation Tabs: All vs Favorites */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-2">
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setActiveTab('all')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition cursor-pointer ${
                activeTab === 'all'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-200/70'
              }`}
            >
              All Compartments ({notes.length})
            </button>
            <button
              onClick={() => setActiveTab('favorites')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition cursor-pointer flex items-center gap-1 ${
                activeTab === 'favorites'
                  ? 'bg-amber-500 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-200/70'
              }`}
            >
              <span>⭐</span> Favorites ({Object.values(favoritesMap).filter(Boolean).length})
            </button>
          </div>
        </div>

        {/* Search Bar */}
        <div className="relative">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search notes, videos, or channels..."
            className="w-full bg-white border border-slate-200 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <span className="absolute left-2.5 top-2 text-slate-400 text-xs">🔍</span>
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1.5 text-slate-400 hover:text-slate-600 text-xs cursor-pointer"
            >
              ✕
            </button>
          )}
        </div>

        {/* Compartments Video List */}
        <div className="space-y-4">
          {Object.keys(groupedByChannel).length === 0 ? (
            <div className="text-center py-8 bg-white rounded-xl border border-dashed border-slate-300 p-6 space-y-2">
              <span className="text-3xl">
                {activeTab === 'favorites' ? '⭐' : '📹'}
              </span>
              <p className="font-semibold text-xs text-slate-700">
                {activeTab === 'favorites' ? 'No favorite videos yet' : 'No saved notes found'}
              </p>
              <p className="text-[11px] text-slate-500 max-w-xs mx-auto">
                {activeTab === 'favorites'
                  ? 'Click the star icon (☆) on any video compartment to add it to your favorites!'
                  : 'Play any video on YouTube or other sites, write a note, and hit Save Snapshot!'}
              </p>
            </div>
          ) : (
            Object.entries(groupedByChannel).map(([channel, videos]) => (
              <div key={channel} className="border border-slate-200 rounded-xl p-3 bg-white shadow-xs space-y-3">
                {/* Channel Header */}
                <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                  <h3 className="font-bold text-xs text-indigo-700 flex items-center gap-1.5 truncate">
                    <span>📺</span> {channel}
                  </h3>
                </div>

                {/* Videos for this channel */}
                <div className="space-y-3">
                  {Object.values(videos).map((videoGroup) => {
                    const isFav = !!favoritesMap[videoGroup.videoId];
                    return (
                      <div
                        key={videoGroup.videoId}
                        className="bg-slate-50 hover:bg-slate-100/70 border border-slate-200/90 rounded-xl p-3 space-y-2.5 transition shadow-xs"
                      >
                        {/* Video Card Header & Actions */}
                        <div className="flex items-start justify-between gap-2">
                          <div
                            onClick={() => setSelectedVideoId(videoGroup.videoId)}
                            className="cursor-pointer group flex-1 min-w-0"
                          >
                            <h4 className="font-bold text-xs text-slate-800 group-hover:text-indigo-600 transition line-clamp-1 leading-snug">
                              🎬 {videoGroup.videoTitle}
                            </h4>
                            <p className="text-[11px] text-indigo-600 font-medium mt-0.5">
                              {videoGroup.notes.length} snapshot{videoGroup.notes.length === 1 ? '' : 's'} • <span className="underline">View dedicated page & summary →</span>
                            </p>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {/* Favorite Button */}
                            <button
                              onClick={() => handleToggleFavorite(videoGroup.videoId, !isFav)}
                              className={`p-1 text-sm rounded transition cursor-pointer ${
                                isFav ? 'text-amber-500 hover:scale-110' : 'text-slate-400 hover:text-amber-500'
                              }`}
                              title={isFav ? "Favorited" : "Mark as Favorite"}
                            >
                              {isFav ? '⭐' : '☆'}
                            </button>

                            {/* Open in Full New Tab */}
                            <button
                              onClick={() => handleOpenInNewTab(videoGroup.videoId)}
                              className="bg-slate-200 hover:bg-slate-300 text-slate-700 text-[11px] font-semibold px-2 py-1 rounded-lg transition cursor-pointer shadow-xs flex items-center gap-0.5"
                              title="Open notebook in new tab"
                            >
                              <span>↗</span> Tab
                            </button>

                            {/* Open Dedicated Page in Side Panel */}
                            <button
                              onClick={() => setSelectedVideoId(videoGroup.videoId)}
                              className="bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold px-2.5 py-1 rounded-lg transition cursor-pointer shadow-xs"
                              title="Open dedicated page for this video"
                            >
                              Open Page
                            </button>
                          </div>
                        </div>

                        {/* Recent Snapshots Preview Carousel/Thumbnails */}
                        <div className="flex gap-2 overflow-x-auto pb-1 pt-0.5">
                          {videoGroup.notes.slice(0, 4).map((note) => (
                            <div
                              key={note.id}
                              onClick={() => setSelectedVideoId(videoGroup.videoId)}
                              className="relative w-24 h-16 bg-slate-900 rounded-lg overflow-hidden shrink-0 border border-slate-300 cursor-pointer group/thumb shadow-xs"
                              title={`Snapshot at ${note.formattedTime}`}
                            >
                              {note.screenshotUrl ? (
                                <img
                                  src={note.screenshotUrl}
                                  alt="Thumb"
                                  className="w-full h-full object-cover group-hover/thumb:scale-105 transition"
                                />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center text-[10px] text-slate-400">
                                  No Image
                                </div>
                              )}
                              <span className="absolute bottom-1 right-1 bg-black/75 text-white text-[9px] font-mono px-1 rounded">
                                {note.formattedTime}
                              </span>
                            </div>
                          ))}
                          {videoGroup.notes.length > 4 && (
                            <div
                              onClick={() => setSelectedVideoId(videoGroup.videoId)}
                              className="w-16 h-16 bg-indigo-50 border border-dashed border-indigo-300 rounded-lg shrink-0 flex flex-col items-center justify-center text-[11px] font-bold text-indigo-600 cursor-pointer hover:bg-indigo-100 transition"
                            >
                              +{videoGroup.notes.length - 4}
                              <span className="text-[9px] font-normal">more</span>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      </main>

      {/* Floating Quick Scroll Controls for Main Feed */}
      {filteredNotes.length > 3 && (
        <div className="absolute bottom-4 right-4 flex flex-col gap-1.5 z-40">
          <button
            onClick={scrollToTop}
            className="w-8 h-8 rounded-full bg-white/90 hover:bg-white text-indigo-600 border border-slate-300 shadow-md flex items-center justify-center text-xs transition hover:scale-110 cursor-pointer"
            title="Scroll to Top"
          >
            ▲
          </button>
          <button
            onClick={scrollToBottom}
            className="w-8 h-8 rounded-full bg-indigo-600 hover:bg-indigo-700 text-white shadow-md flex items-center justify-center text-xs transition hover:scale-110 cursor-pointer"
            title="Scroll to Downward Snapshots"
          >
            ▼
          </button>
        </div>
      )}

      {/* Global Lightbox / Screenshot Modal */}
      {activeImageNote && (
        <div
          className="fixed inset-0 bg-black/85 backdrop-blur-xs flex flex-col items-center justify-center p-3 z-50 animate-fade-in"
          onClick={() => setActiveImageNote(null)}
        >
          <div
            className="bg-slate-900 border border-slate-700 rounded-xl overflow-hidden max-w-full w-full max-h-[90vh] flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-slate-800 px-3 py-2 flex justify-between items-center text-white border-b border-slate-700">
              <div className="flex items-center gap-2 truncate pr-2">
                <span className="text-xs bg-indigo-600 px-2 py-0.5 rounded font-mono">
                  {activeImageNote.formattedTime}
                </span>
                <span className="text-xs font-semibold truncate text-slate-200">
                  {activeImageNote.videoTitle}
                </span>
              </div>
              <button
                onClick={() => setActiveImageNote(null)}
                className="text-slate-400 hover:text-white text-base px-1.5 py-0.5 rounded cursor-pointer transition"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 bg-black flex items-center justify-center overflow-auto p-2 min-h-48 max-h-[65vh]">
              <img
                src={activeImageNote.screenshotUrl}
                alt="Full Snapshot"
                className="max-w-full max-h-full object-contain rounded shadow-md select-none"
              />
            </div>

            <div className="bg-slate-800 px-3 py-2.5 flex flex-wrap justify-between items-center gap-2 text-xs border-t border-slate-700">
              <p className="text-slate-300 text-xs italic truncate flex-1 min-w-[150px]">
                "{activeImageNote.noteText}"
              </p>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => handleSeek(activeImageNote.timestamp)}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white px-2.5 py-1 rounded text-xs transition cursor-pointer flex items-center gap-1 font-medium"
                >
                  <span>⏱️</span> Jump in Video
                </button>
                <button
                  onClick={() => handleCopyImage(activeImageNote.screenshotUrl)}
                  className="bg-slate-700 hover:bg-slate-600 text-white px-2.5 py-1 rounded text-xs transition cursor-pointer flex items-center gap-1"
                >
                  <span>📋</span> Copy
                </button>
                <button
                  onClick={() => handleDownloadImage(activeImageNote.screenshotUrl, `snapshot-${activeImageNote.formattedTime}.jpg`)}
                  className="bg-slate-700 hover:bg-slate-600 text-white px-2.5 py-1 rounded text-xs transition cursor-pointer flex items-center gap-1"
                >
                  <span>💾</span> Download
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Global Edit Note Modal */}
      {editingNote && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white p-4 rounded-xl w-full max-w-sm space-y-3 shadow-2xl border border-slate-200">
            <h3 className="font-bold text-xs uppercase tracking-wide text-slate-800 flex items-center gap-1.5">
              <span>✏️</span> Edit Note
            </h3>
            <textarea
              value={editText}
              onChange={(e) => setEditText(e.target.value)}
              className="w-full border border-slate-300 rounded-lg p-2.5 text-xs h-28 focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button
                onClick={() => setEditingNote(null)}
                className="px-3 py-1.5 text-slate-600 text-xs hover:bg-slate-100 rounded-lg cursor-pointer transition font-medium"
              >
                Cancel
              </button>
              <button
                onClick={handleUpdate}
                className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold shadow-sm cursor-pointer transition"
              >
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;