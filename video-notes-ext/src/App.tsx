import React, { useState, useEffect, useRef } from 'react';
import { db, VideoNote, VideoMeta } from './db';
import { downloadMarkdown } from './utils/export';
import { copyImageToClipboard } from './utils/image';
import { getVideoTimestampUrl } from './utils/url';
import { VideoDetailPage } from './components/VideoDetailPage';
import {
  Camera,
  Sparkles,
  Play,
  Clock,
  Star,
  Search,
  X,
  ExternalLink,
  Download,
  Copy,
  Edit3,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  Layers,
  Tv,
  Film,
  CornerDownLeft,
  Calendar,
  Link2
} from 'lucide-react';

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
  videoUrl?: string;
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
  const [videoMetaMap, setVideoMetaMap] = useState<Record<string, VideoMeta>>({});
  const [activeTab, setActiveTab] = useState<'all' | 'favorites'>('all');
  
  // Navigation: null = Home/Compartments, string = Video Detail Page
  const [selectedVideoId, setSelectedVideoId] = useState<string | null>(null);

  const [noteText, setNoteText] = useState('');
  const [includeScreenshot, setIncludeScreenshot] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusMessage, setStatusMessage] = useState<{ text: string; type?: 'info' | 'success' | 'warning' } | null>(null);

  // Active detected video tab hint
  const [activeTabTitle, setActiveTabTitle] = useState<string | null>(null);

  // Edit Note Modal State
  const [editingNote, setEditingNote] = useState<VideoNote | null>(null);
  const [editText, setEditText] = useState('');

  // Lightbox / Image Viewer Modal State
  const [activeImageNote, setActiveImageNote] = useState<VideoNote | null>(null);

  // Scroll reference for main feed
  const mainScrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    // Check URL parameters for direct video routing (e.g. opened in full tab)
    const urlParams = new URLSearchParams(window.location.search);
    const videoIdParam = urlParams.get('videoId');
    if (videoIdParam) {
      setSelectedVideoId(videoIdParam);
    }

    loadData();
    checkActiveTab();

    // Key listener for global shortcuts
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveImageNote(null);
        setEditingNote(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const checkActiveTab = async () => {
    if (typeof chrome !== 'undefined' && chrome.tabs?.query) {
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab?.title && tab.url && !tab.url.startsWith('chrome-extension://') && !tab.url.startsWith('chrome://')) {
          const cleanTitle = tab.title.replace(/ - YouTube$/, '').trim();
          setActiveTabTitle(cleanTitle);
        } else {
          // Check other tabs for an active video
          const allTabs = await chrome.tabs.query({});
          const videoTab = allTabs.find((t) => t.url && (t.url.includes('youtube.com/watch') || t.url.includes('coursera.org') || t.url.includes('udemy.com')));
          if (videoTab?.title) {
            setActiveTabTitle(videoTab.title.replace(/ - YouTube$/, '').trim());
          }
        }
      } catch {
        // Ignore
      }
    }
  };

  const showToast = (text: string, type: 'info' | 'success' | 'warning' = 'info') => {
    setStatusMessage({ text, type });
    setTimeout(() => setStatusMessage(null), 3200);
  };

  const loadData = async () => {
    try {
      const allNotes = await db.notes.orderBy('createdAt').reverse().toArray();
      setNotes(allNotes);

      const allMeta = await db.videoMeta.toArray();
      const favMap: Record<string, boolean> = {};
      const metaMap: Record<string, VideoMeta> = {};
      allMeta.forEach((meta) => {
        if (meta.isFavorite) favMap[meta.videoId] = true;
        metaMap[meta.videoId] = meta;
      });
      setFavoritesMap(favMap);
      setVideoMetaMap(metaMap);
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

      showToast(isFav ? "Added to Starred Videos ⭐" : "Removed from Starred", "success");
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
        chrome.tabs.sendMessage(targetTab.id, { action: "SEEK_TO_TIME", time: timestamp }, () => {
          const seekErr = chrome.runtime.lastError;
          if (seekErr) {
            console.warn("Seek communication note:", seekErr.message);
          }
        });
        if (targetTab.windowId) {
          chrome.windows.update(targetTab.windowId, { focused: true }).catch(() => {});
        }
        chrome.tabs.update(targetTab.id, { active: true }).catch(() => {});
        showToast("Jumped to timestamp in video player ⏱️", "info");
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
          const lastErr = chrome.runtime.lastError;
          if (lastErr) {
            console.warn("Capture info notice:", lastErr.message);
          }
          if (!response) {
            resolve({
              currentTime: 0,
              formattedTime: "00:00",
              videoTitle: tab.title || "Video",
              channelTitle: "Unknown",
              videoId: "unknown",
              videoUrl: tab.url || "",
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
              const retryErr = chrome.runtime.lastError;
              if (retryErr) {
                console.warn("Retry capture notice:", retryErr.message);
              }
              if (!response) {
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
        videoUrl: videoInfo.videoUrl || tab.url || "",
        timestamp: videoInfo.currentTime || 0,
        formattedTime: videoInfo.formattedTime || "00:00",
        noteText: noteText.trim() || `Snapshot at ${videoInfo.formattedTime || "00:00"}`,
        screenshotUrl: finalScreenshotUrl,
        createdAt: Date.now(),
      };

      await db.notes.add(newNote);
      setNoteText("");
      await loadData();
      showToast("Snapshot & Note captured successfully! ✨", "success");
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
    showToast("Note updated successfully", "success");
  };

  const handleDelete = async (id?: number) => {
    if (id === undefined) return;
    if (confirm("Delete this snapshot and note?")) {
      await db.notes.delete(id);
      loadData();
      showToast("Note deleted", "info");
    }
  };

  const handleDeleteAllNotesForVideo = async (videoId: string) => {
    if (confirm("Are you sure you want to delete ALL notes and snapshots for this video?")) {
      await db.notes.where('videoId').equals(videoId).delete();
      await db.videoMeta.delete(videoId);
      setSelectedVideoId(null);
      loadData();
      showToast("All snapshots deleted for this video", "info");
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
      showToast("Screenshot copied to clipboard!", "success");
    } catch (err) {
      console.error("Failed to copy image:", err);
      showToast("Failed to copy image (browser clipboard restriction)", "warning");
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
    lastUpdated: number;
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
        notes: [],
        lastUpdated: note.createdAt,
      };
    }

    acc[channel][videoId].notes.push(note);
    if (note.createdAt > acc[channel][videoId].lastUpdated) {
      acc[channel][videoId].lastUpdated = note.createdAt;
    }
    return acc;
  }, {} as Record<string, Record<string, VideoGroup>>);

  const totalVideosCount = Object.values(groupedByChannel).reduce(
    (acc, vids) => acc + Object.keys(vids).length,
    0
  );

  // If viewing a specific video detail page
  if (selectedVideoId) {
    const videoNotes = notes.filter((n) => n.videoId === selectedVideoId);
    const meta = videoMetaMap[selectedVideoId];
    const videoTitle = videoNotes[0]?.videoTitle || meta?.videoTitle || "Video Snapshots";
    const channelTitle = videoNotes[0]?.channelTitle || meta?.channelTitle || "Channel";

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
          onShowToast={(msg) => showToast(msg, 'info')}
        />

        {/* Global Lightbox Modal */}
        {activeImageNote && (
          <div
            className="fixed inset-0 bg-black/90 backdrop-blur-md flex flex-col items-center justify-center p-4 z-50 animate-fade-in"
            onClick={() => setActiveImageNote(null)}
          >
            <div
              className="bg-slate-900/95 border border-slate-700/80 rounded-2xl overflow-hidden max-w-2xl w-full max-h-[92vh] flex flex-col shadow-2xl animate-scale-in"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="bg-slate-900/90 px-4 py-3 flex justify-between items-center text-white border-b border-slate-800">
                <div className="flex items-center gap-2.5 truncate pr-2">
                  <span className="text-xs bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 px-2 py-0.5 rounded-md font-mono font-semibold flex items-center gap-1">
                    <Clock className="w-3 h-3 text-indigo-400" />
                    {activeImageNote.formattedTime}
                  </span>
                  <span className="text-xs font-semibold truncate text-slate-200">
                    {activeImageNote.videoTitle}
                  </span>
                </div>
                <button
                  onClick={() => setActiveImageNote(null)}
                  className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 cursor-pointer transition"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 bg-slate-950 flex items-center justify-center overflow-auto p-3 min-h-56 max-h-[62vh]">
                <img
                  src={activeImageNote.screenshotUrl}
                  alt="Full Snapshot"
                  className="max-w-full max-h-full object-contain rounded-lg shadow-2xl select-none"
                />
              </div>

              <div className="bg-slate-900/90 px-4 py-3 flex flex-wrap justify-between items-center gap-2 text-xs border-t border-slate-800">
                <p className="text-slate-300 text-xs italic truncate flex-1 min-w-[160px]">
                  "{activeImageNote.noteText}"
                </p>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => handleSeek(activeImageNote.timestamp)}
                    className="bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1.5 rounded-lg text-xs transition cursor-pointer flex items-center gap-1.5 font-medium shadow-sm active:scale-95"
                  >
                    <Play className="w-3 h-3 fill-white" />
                    Jump to Frame
                  </button>
                  <a
                    href={getVideoTimestampUrl(activeImageNote.videoId, activeImageNote.timestamp, activeImageNote.videoUrl)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="bg-indigo-950/90 hover:bg-indigo-900 text-indigo-300 border border-indigo-700/60 px-2.5 py-1.5 rounded-lg text-xs transition cursor-pointer flex items-center gap-1 font-medium"
                    title="Open video at this exact timestamp in new browser tab"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>Watch</span>
                  </a>
                  <button
                    onClick={() => {
                      const url = getVideoTimestampUrl(activeImageNote.videoId, activeImageNote.timestamp, activeImageNote.videoUrl);
                      navigator.clipboard.writeText(url);
                      showToast("Video timestamp link copied! 🔗", "success");
                    }}
                    className="bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 px-2.5 py-1.5 rounded-lg text-xs transition cursor-pointer flex items-center gap-1"
                    title="Copy video URL with timestamp"
                  >
                    <Link2 className="w-3 h-3" />
                    Link
                  </button>
                  <button
                    onClick={() => handleCopyImage(activeImageNote.screenshotUrl)}
                    className="bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 px-2.5 py-1.5 rounded-lg text-xs transition cursor-pointer flex items-center gap-1"
                  >
                    <Copy className="w-3 h-3" />
                    Copy
                  </button>
                  <button
                    onClick={() => handleDownloadImage(activeImageNote.screenshotUrl, `snapshot-${activeImageNote.formattedTime}.jpg`)}
                    className="bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 px-2.5 py-1.5 rounded-lg text-xs transition cursor-pointer flex items-center gap-1"
                  >
                    <Download className="w-3 h-3" />
                    Download
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Global Edit Modal */}
        {editingNote && (
          <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fade-in">
            <div className="bg-slate-900 border border-slate-700/80 p-4 rounded-2xl w-full max-w-sm space-y-3.5 shadow-2xl animate-scale-in">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <h3 className="font-semibold text-xs tracking-wider uppercase text-indigo-400 flex items-center gap-1.5">
                  <Edit3 className="w-3.5 h-3.5" /> Edit Note Text
                </h3>
                <span className="text-[11px] font-mono text-slate-400 bg-slate-800 px-2 py-0.5 rounded">
                  {editingNote.formattedTime}
                </span>
              </div>
              <textarea
                value={editText}
                onChange={(e) => setEditText(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700/80 rounded-xl p-3 text-xs text-slate-200 h-28 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent resize-none leading-relaxed"
                placeholder="Edit your snapshot notes..."
              />
              <div className="flex justify-end gap-2 pt-1">
                <button
                  onClick={() => setEditingNote(null)}
                  className="px-3 py-1.5 text-slate-400 text-xs hover:bg-slate-800 rounded-lg cursor-pointer transition font-medium"
                >
                  Cancel
                </button>
                <button
                  onClick={handleUpdate}
                  className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-semibold shadow-md cursor-pointer transition active:scale-95"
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
    <div className="h-screen w-full flex flex-col bg-slate-950 text-slate-100 antialiased font-sans overflow-hidden relative selection:bg-indigo-600 selection:text-white">
      {/* Top Header */}
      <header className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 border-b border-indigo-900/40 px-4 py-3 shadow-lg flex justify-between items-center shrink-0 z-30">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-indigo-600 to-violet-500 flex items-center justify-center shadow-md shadow-indigo-500/20 border border-indigo-400/30">
            <Camera className="w-4 h-4 text-white" />
          </div>
          <div>
            <h1 className="font-bold text-sm leading-tight tracking-tight text-white flex items-center gap-1.5">
              Video Notes <span className="text-[10px] uppercase font-bold tracking-widest bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 px-1.5 py-0.2 rounded">PRO</span>
            </h1>
            <p className="text-[11px] text-slate-400 font-medium">
              {notes.length} snapshot{notes.length === 1 ? '' : 's'} across {totalVideosCount} video{totalVideosCount === 1 ? '' : 's'}
            </p>
          </div>
        </div>
        
        <div className="flex items-center gap-1.5">
          {/* Open in Full Browser Tab */}
          <button
            onClick={() => handleOpenInNewTab()}
            className="text-xs bg-slate-800/80 hover:bg-slate-700 text-slate-200 hover:text-white px-2.5 py-1.5 rounded-lg border border-slate-700 shadow-xs flex items-center gap-1.5 transition cursor-pointer font-medium active:scale-95"
            title="Open in full browser tab"
          >
            <ExternalLink className="w-3.5 h-3.5 text-indigo-400" />
            <span>Tab</span>
          </button>

          {notes.length > 0 && (
            <button
              onClick={() => downloadMarkdown(notes)}
              className="text-xs bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1.5 rounded-lg border border-indigo-400/30 shadow-md shadow-indigo-600/20 flex items-center gap-1.5 transition cursor-pointer font-medium active:scale-95"
              title="Export all notes to Markdown"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export</span>
            </button>
          )}
        </div>
      </header>

      {/* Floating Status Notification Toast */}
      {statusMessage && (
        <div className="absolute top-14 left-1/2 -translate-x-1/2 z-50 w-[90%] max-w-sm animate-slide-down pointer-events-none">
          <div className="bg-slate-900/95 border border-indigo-500/40 text-slate-100 text-xs px-3.5 py-2 rounded-xl shadow-xl shadow-black/60 flex items-center justify-between backdrop-blur-md">
            <span className="flex items-center gap-2">
              <Sparkles className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
              {statusMessage.text}
            </span>
          </div>
        </div>
      )}

      {/* Scrollable Feed Container */}
      <main
        ref={mainScrollRef}
        className="flex-1 p-3.5 space-y-4 overflow-y-auto overscroll-contain scroll-smooth pb-24"
      >
        {/* Quick Capture Studio Card */}
        <div className="glass-panel rounded-2xl p-4 space-y-3.5 shadow-xl border border-slate-800 relative overflow-hidden group">
          {/* Subtle Ambient Glow */}
          <div className="absolute -top-12 -right-12 w-36 h-36 bg-indigo-500/10 rounded-full blur-2xl pointer-events-none group-hover:bg-indigo-500/15 transition duration-500" />

          {/* Active Tab Detection Bar */}
          {activeTabTitle && (
            <div className="flex items-center gap-2 text-[11px] text-slate-400 bg-slate-900/80 px-2.5 py-1.5 rounded-lg border border-slate-800/80 truncate">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
              <span className="truncate font-medium text-slate-300">
                Connected: <strong className="text-indigo-300">{activeTabTitle}</strong>
              </span>
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-xs text-indigo-300 tracking-wider uppercase flex items-center gap-1.5">
                <Film className="w-3.5 h-3.5 text-indigo-400" />
                Quick Snapshot & Note
              </h2>
              <span className="text-[10px] text-slate-500 font-mono">
                Ctrl + Enter to Save
              </span>
            </div>

            <textarea
              ref={textareaRef}
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  handleSaveNote();
                }
              }}
              placeholder="Capture key concepts, equations, takeaways, or code snippet..."
              className="w-full bg-slate-900/90 border border-slate-700/80 rounded-xl p-3 text-xs text-slate-100 placeholder:text-slate-500 h-20 focus:outline-none focus:ring-2 focus:ring-indigo-500/60 focus:border-indigo-500 transition resize-none leading-relaxed"
            />
          </div>

          <div className="flex justify-between items-center pt-1">
            <label className="flex items-center gap-2 text-xs text-slate-400 hover:text-slate-200 cursor-pointer select-none transition">
              <input
                type="checkbox"
                checked={includeScreenshot}
                onChange={(e) => setIncludeScreenshot(e.target.checked)}
                className="w-4 h-4 rounded accent-indigo-600 bg-slate-800 border-slate-700 cursor-pointer"
              />
              <span className="font-medium text-xs">Capture Still Frame</span>
            </label>

            <button
              onClick={handleSaveNote}
              disabled={isSaving}
              className="bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 active:scale-95 text-white px-4 py-2 rounded-xl text-xs font-semibold shadow-md shadow-indigo-600/30 transition flex items-center gap-1.5 disabled:opacity-50 cursor-pointer border border-indigo-400/20"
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
                  <Camera className="w-3.5 h-3.5" />
                  <span>Save Snapshot</span>
                  <CornerDownLeft className="w-3 h-3 opacity-70" />
                </>
              )}
            </button>
          </div>
        </div>

        {/* Filter Navigation Tabs: All vs Favorites */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 pb-2">
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setActiveTab('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'all'
                  ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/20 border border-indigo-400/30'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900/60'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>All Notebooks</span>
              <span className="ml-0.5 text-[10px] bg-indigo-950/60 text-indigo-200 px-1.5 py-0.2 rounded-full">
                {notes.length}
              </span>
            </button>
            <button
              onClick={() => setActiveTab('favorites')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'favorites'
                  ? 'bg-amber-500 text-slate-950 font-bold shadow-md shadow-amber-500/20 border border-amber-300/40'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900/60'
              }`}
            >
              <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
              <span>Starred</span>
              <span className="ml-0.5 text-[10px] bg-amber-950/60 text-amber-300 px-1.5 py-0.2 rounded-full">
                {Object.values(favoritesMap).filter(Boolean).length}
              </span>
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
            className="w-full bg-slate-900/90 border border-slate-800 rounded-xl pl-8.5 pr-8 py-2 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition shadow-inner"
          />
          <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-500" />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-2 text-slate-400 hover:text-white p-0.5 rounded cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Compartments Video List */}
        <div className="space-y-3.5">
          {Object.keys(groupedByChannel).length === 0 ? (
            <div className="text-center py-10 bg-slate-900/40 rounded-2xl border border-dashed border-slate-800 p-6 space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-slate-800/80 flex items-center justify-center mx-auto text-indigo-400 shadow-inner">
                {activeTab === 'favorites' ? <Star className="w-6 h-6 fill-amber-400 text-amber-400" /> : <Film className="w-6 h-6" />}
              </div>
              <div className="space-y-1">
                <p className="font-semibold text-xs text-slate-200">
                  {activeTab === 'favorites' ? 'No starred videos yet' : 'No saved snapshots found'}
                </p>
                <p className="text-[11px] text-slate-400 max-w-xs mx-auto leading-relaxed">
                  {activeTab === 'favorites'
                    ? 'Click the star icon (☆) on any video compartment to add it to your favorites!'
                    : 'Play any video on YouTube or other video sites, type a note, and hit Save Snapshot!'}
                </p>
              </div>
            </div>
          ) : (
            Object.entries(groupedByChannel).map(([channel, videos]) => (
              <div key={channel} className="glass-panel rounded-2xl p-3.5 space-y-3 shadow-lg border border-slate-800/90">
                {/* Channel Header */}
                <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
                  <h3 className="font-bold text-xs text-indigo-400 flex items-center gap-1.5 truncate">
                    <Tv className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                    <span className="truncate">{channel}</span>
                  </h3>
                  <span className="text-[10px] font-mono text-slate-500 bg-slate-900 px-2 py-0.5 rounded-full border border-slate-800">
                    {Object.keys(videos).length} video{Object.keys(videos).length === 1 ? '' : 's'}
                  </span>
                </div>

                {/* Videos for this channel */}
                <div className="space-y-2.5">
                  {Object.values(videos).map((videoGroup) => {
                    const isFav = !!favoritesMap[videoGroup.videoId];
                    return (
                      <div
                        key={videoGroup.videoId}
                        className="bg-slate-900/70 hover:bg-slate-900 border border-slate-800 rounded-xl p-3 space-y-3 transition duration-200 shadow-sm glass-card-hover group"
                      >
                        {/* Video Card Header & Actions */}
                        <div className="flex items-start justify-between gap-2.5">
                          <div
                            onClick={() => setSelectedVideoId(videoGroup.videoId)}
                            className="cursor-pointer flex-1 min-w-0"
                          >
                            <h4 className="font-semibold text-xs text-slate-200 group-hover:text-indigo-300 transition line-clamp-1 leading-snug">
                              {videoGroup.videoTitle}
                            </h4>
                            <div className="flex items-center gap-2 mt-1 text-[11px] text-slate-400 font-medium">
                              <span className="text-indigo-400 font-semibold">
                                {videoGroup.notes.length} snapshot{videoGroup.notes.length === 1 ? '' : 's'}
                              </span>
                              <span>•</span>
                              <span className="text-slate-500 flex items-center gap-1">
                                <Calendar className="w-3 h-3" />
                                {new Date(videoGroup.lastUpdated).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {/* Favorite Button */}
                            <button
                              onClick={() => handleToggleFavorite(videoGroup.videoId, !isFav)}
                              className={`p-1.5 rounded-lg transition cursor-pointer active:scale-90 ${
                                isFav
                                  ? 'text-amber-400 bg-amber-500/10 hover:bg-amber-500/20'
                                  : 'text-slate-500 hover:text-amber-400 hover:bg-slate-800'
                              }`}
                              title={isFav ? "Starred" : "Star this video"}
                            >
                              <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-amber-400 text-amber-400' : ''}`} />
                            </button>

                            {/* Open in Full New Tab */}
                            <button
                              onClick={() => handleOpenInNewTab(videoGroup.videoId)}
                              className="bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white p-1.5 rounded-lg transition cursor-pointer border border-slate-700/80 active:scale-95"
                              title="Open notebook in new tab"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </button>

                            {/* Open Dedicated Page in Side Panel */}
                            <button
                              onClick={() => setSelectedVideoId(videoGroup.videoId)}
                              className="bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold px-2.5 py-1 rounded-lg transition cursor-pointer shadow-sm flex items-center gap-1 active:scale-95"
                              title="Open dedicated page for this video"
                            >
                              <span>Open</span>
                              <ChevronRight className="w-3 h-3" />
                            </button>
                          </div>
                        </div>

                        {/* Recent Snapshots Preview Carousel/Thumbnails */}
                        <div className="flex gap-2 overflow-x-auto pb-1 pt-0.5">
                          {videoGroup.notes.slice(0, 4).map((note) => (
                            <div
                              key={note.id}
                              onClick={() => setSelectedVideoId(videoGroup.videoId)}
                              className="relative w-24 h-16 bg-slate-950 rounded-lg overflow-hidden shrink-0 border border-slate-800 cursor-pointer group/thumb shadow-sm hover:border-indigo-500/60 transition"
                              title={`Snapshot at ${note.formattedTime}`}
                            >
                              {note.screenshotUrl ? (
                                <img
                                  src={note.screenshotUrl}
                                  alt="Thumb"
                                  className="w-full h-full object-cover group-hover/thumb:scale-108 transition duration-300"
                                />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center text-[10px] text-slate-500">
                                  No Image
                                </div>
                              )}
                              <span className="absolute bottom-1 right-1 bg-slate-950/80 backdrop-blur-xs text-indigo-300 text-[9px] font-mono font-medium px-1 rounded border border-slate-700/50">
                                {note.formattedTime}
                              </span>
                            </div>
                          ))}
                          {videoGroup.notes.length > 4 && (
                            <div
                              onClick={() => setSelectedVideoId(videoGroup.videoId)}
                              className="w-16 h-16 bg-indigo-950/40 border border-dashed border-indigo-800/80 rounded-lg shrink-0 flex flex-col items-center justify-center text-[11px] font-bold text-indigo-300 cursor-pointer hover:bg-indigo-900/50 transition hover:border-indigo-500"
                            >
                              +{videoGroup.notes.length - 4}
                              <span className="text-[9px] font-normal text-indigo-400">more</span>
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
            className="w-8 h-8 rounded-full bg-slate-800/90 hover:bg-slate-700 text-indigo-400 border border-slate-700 shadow-xl flex items-center justify-center text-xs transition hover:scale-110 active:scale-95 cursor-pointer backdrop-blur-md"
            title="Scroll to Top"
          >
            <ChevronUp className="w-4 h-4" />
          </button>
          <button
            onClick={scrollToBottom}
            className="w-8 h-8 rounded-full bg-indigo-600 hover:bg-indigo-500 text-white shadow-xl shadow-indigo-600/30 flex items-center justify-center text-xs transition hover:scale-110 active:scale-95 cursor-pointer border border-indigo-400/30"
            title="Scroll to Bottom"
          >
            <ChevronDown className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Global Lightbox / Screenshot Modal */}
      {activeImageNote && (
        <div
          className="fixed inset-0 bg-black/90 backdrop-blur-md flex flex-col items-center justify-center p-4 z-50 animate-fade-in"
          onClick={() => setActiveImageNote(null)}
        >
          <div
            className="bg-slate-900/95 border border-slate-700/80 rounded-2xl overflow-hidden max-w-2xl w-full max-h-[92vh] flex flex-col shadow-2xl animate-scale-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-slate-900/90 px-4 py-3 flex justify-between items-center text-white border-b border-slate-800">
              <div className="flex items-center gap-2.5 truncate pr-2">
                <span className="text-xs bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 px-2 py-0.5 rounded-md font-mono font-semibold flex items-center gap-1">
                  <Clock className="w-3 h-3 text-indigo-400" />
                  {activeImageNote.formattedTime}
                </span>
                <span className="text-xs font-semibold truncate text-slate-200">
                  {activeImageNote.videoTitle}
                </span>
              </div>
              <button
                onClick={() => setActiveImageNote(null)}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 cursor-pointer transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 bg-slate-950 flex items-center justify-center overflow-auto p-3 min-h-56 max-h-[62vh]">
              <img
                src={activeImageNote.screenshotUrl}
                alt="Full Snapshot"
                className="max-w-full max-h-full object-contain rounded-lg shadow-2xl select-none"
              />
            </div>

            <div className="bg-slate-900/90 px-4 py-3 flex flex-wrap justify-between items-center gap-2 text-xs border-t border-slate-800">
              <p className="text-slate-300 text-xs italic truncate flex-1 min-w-[160px]">
                "{activeImageNote.noteText}"
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => handleSeek(activeImageNote.timestamp)}
                  className="bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1.5 rounded-lg text-xs transition cursor-pointer flex items-center gap-1.5 font-medium shadow-sm active:scale-95"
                >
                  <Play className="w-3 h-3 fill-white" />
                  Jump to Frame
                </button>
                <a
                  href={getVideoTimestampUrl(activeImageNote.videoId, activeImageNote.timestamp, activeImageNote.videoUrl)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="bg-indigo-950/90 hover:bg-indigo-900 text-indigo-300 border border-indigo-700/60 px-2.5 py-1.5 rounded-lg text-xs transition cursor-pointer flex items-center gap-1 font-medium"
                  title="Open video at this exact timestamp in new browser tab"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Watch</span>
                </a>
                <button
                  onClick={() => {
                    const url = getVideoTimestampUrl(activeImageNote.videoId, activeImageNote.timestamp, activeImageNote.videoUrl);
                    navigator.clipboard.writeText(url);
                    showToast("Video timestamp link copied! 🔗", "success");
                  }}
                  className="bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 px-2.5 py-1.5 rounded-lg text-xs transition cursor-pointer flex items-center gap-1"
                  title="Copy video URL with timestamp"
                >
                  <Link2 className="w-3 h-3" />
                  Link
                </button>
                <button
                  onClick={() => handleCopyImage(activeImageNote.screenshotUrl)}
                  className="bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 px-2.5 py-1.5 rounded-lg text-xs transition cursor-pointer flex items-center gap-1"
                >
                  <Copy className="w-3 h-3" />
                  Copy
                </button>
                <button
                  onClick={() => handleDownloadImage(activeImageNote.screenshotUrl, `snapshot-${activeImageNote.formattedTime}.jpg`)}
                  className="bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 px-2.5 py-1.5 rounded-lg text-xs transition cursor-pointer flex items-center gap-1"
                >
                  <Download className="w-3 h-3" />
                  Download
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Global Edit Note Modal */}
      {editingNote && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fade-in">
          <div className="bg-slate-900 border border-slate-700/80 p-4 rounded-2xl w-full max-w-sm space-y-3.5 shadow-2xl animate-scale-in">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <h3 className="font-semibold text-xs tracking-wider uppercase text-indigo-400 flex items-center gap-1.5">
                <Edit3 className="w-3.5 h-3.5" /> Edit Note Text
              </h3>
              <span className="text-[11px] font-mono text-slate-400 bg-slate-800 px-2 py-0.5 rounded">
                {editingNote.formattedTime}
              </span>
            </div>
            <textarea
              value={editText}
              onChange={(e) => setEditText(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700/80 rounded-xl p-3 text-xs text-slate-200 h-28 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent resize-none leading-relaxed"
              placeholder="Edit your snapshot notes..."
            />
            <div className="flex justify-end gap-2 pt-1">
              <button
                onClick={() => setEditingNote(null)}
                className="px-3 py-1.5 text-slate-400 text-xs hover:bg-slate-800 rounded-lg cursor-pointer transition font-medium"
              >
                Cancel
              </button>
              <button
                onClick={handleUpdate}
                className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-semibold shadow-md cursor-pointer transition active:scale-95"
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