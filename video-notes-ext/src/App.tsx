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
    <div className="h-screen w-full flex flex-col bg-[#060911] text-slate-100 antialiased font-sans overflow-hidden relative selection:bg-indigo-600 selection:text-white">
      {/* Subtle Ambient Studio Backdrop */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden z-0">
        <div className="absolute inset-0 studio-grid-bg opacity-60" />
        <div className="absolute -top-32 left-1/4 w-[480px] h-[320px] bg-indigo-600/15 rounded-full blur-[120px]" />
        <div className="absolute top-1/3 -right-24 w-[380px] h-[380px] bg-violet-600/10 rounded-full blur-[120px]" />
        <div className="absolute -bottom-32 left-1/3 w-[420px] h-[280px] bg-cyan-500/8 rounded-full blur-[120px]" />
      </div>

      {/* Top Header */}
      <header className="bg-slate-950/75 backdrop-blur-xl border-b border-white/[0.06] px-4 sm:px-6 py-3 shrink-0 z-30 relative">
        <div className="max-w-4xl mx-auto w-full flex justify-between items-center gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 via-indigo-600 to-violet-600 flex items-center justify-center shadow-lg shadow-indigo-500/25 border border-white/15 ring-1 ring-indigo-400/20">
              <Camera className="w-4.5 h-4.5 text-white" />
            </div>
            <div>
              <h1 className="font-bold text-sm sm:text-[15px] leading-tight tracking-tight text-white flex items-center gap-2">
                Video Notes
                <span className="text-[9px] uppercase font-bold tracking-widest bg-gradient-to-r from-indigo-500/25 to-violet-500/25 text-indigo-300 border border-indigo-400/30 px-1.5 py-0.5 rounded-md">
                  PRO
                </span>
              </h1>
              <p className="text-[11px] text-slate-400 font-medium mt-0.5">
                {notes.length} snapshot{notes.length === 1 ? '' : 's'} across {totalVideosCount} video{totalVideosCount === 1 ? '' : 's'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Open in Full Browser Tab */}
            <button
              onClick={() => handleOpenInNewTab()}
              className="text-xs bg-white/[0.04] hover:bg-white/[0.09] text-slate-200 hover:text-white px-3 py-1.5 rounded-xl border border-white/[0.08] flex items-center gap-1.5 transition cursor-pointer font-medium active:scale-95"
              title="Open in full browser tab"
            >
              <ExternalLink className="w-3.5 h-3.5 text-indigo-400" />
              <span>Tab</span>
            </button>

            {notes.length > 0 && (
              <button
                onClick={() => downloadMarkdown(notes)}
                className="text-xs bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 text-white px-3.5 py-1.5 rounded-xl border border-indigo-400/30 shadow-md shadow-indigo-600/25 flex items-center gap-1.5 transition cursor-pointer font-semibold active:scale-95"
                title="Export all notes to Markdown"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Floating Status Notification Toast */}
      {statusMessage && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-50 w-[90%] max-w-sm animate-slide-down pointer-events-none">
          <div className="bg-slate-900/95 border border-indigo-500/40 text-slate-100 text-xs px-3.5 py-2.5 rounded-xl shadow-2xl shadow-black/70 flex items-center justify-between backdrop-blur-xl">
            <span className="flex items-center gap-2 font-medium">
              <Sparkles className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
              {statusMessage.text}
            </span>
          </div>
        </div>
      )}

      {/* Scrollable Feed Container */}
      <main
        ref={mainScrollRef}
        className="flex-1 px-4 sm:px-6 py-5 overflow-y-auto overscroll-contain scroll-smooth pb-24 relative z-10"
      >
        <div className="max-w-4xl mx-auto w-full space-y-5">
          {/* Quick Capture Studio Card */}
          <div className="glass-panel rounded-2xl p-4 sm:p-5 space-y-3.5 relative overflow-hidden group">
            {/* Subtle Ambient Glow */}
            <div className="absolute -top-16 -right-16 w-48 h-48 bg-indigo-500/12 rounded-full blur-3xl pointer-events-none group-hover:bg-indigo-500/18 transition duration-500" />

            {/* Active Tab Detection Bar */}
            {activeTabTitle && (
              <div className="flex items-center gap-2 text-[11px] text-slate-300 bg-emerald-500/[0.07] px-3 py-1.5 rounded-xl border border-emerald-500/20 truncate">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0 shadow-[0_0_8px_rgba(52,211,153,0.8)]" />
                <span className="truncate font-medium">
                  Connected: <strong className="text-emerald-300 font-semibold">{activeTabTitle}</strong>
                </span>
              </div>
            )}

            <div className="space-y-2.5 relative">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-semibold text-xs text-indigo-300 tracking-wider uppercase flex items-center gap-2">
                  <span className="w-5 h-5 rounded-md bg-indigo-500/15 border border-indigo-400/25 flex items-center justify-center">
                    <Film className="w-3 h-3 text-indigo-400" />
                  </span>
                  Quick Snapshot & Note
                </h2>
                <div className="hidden sm:flex items-center gap-1 text-[10px] text-slate-400 font-mono">
                  <kbd className="px-1.5 py-0.5 bg-white/[0.05] border border-white/[0.08] rounded text-slate-300">Ctrl</kbd>
                  <span>+</span>
                  <kbd className="px-1.5 py-0.5 bg-white/[0.05] border border-white/[0.08] rounded text-slate-300">Enter</kbd>
                  <span className="ml-0.5 text-slate-500">to save</span>
                </div>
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
                placeholder="Capture key concepts, equations, takeaways, or code snippets..."
                className="w-full bg-slate-950/75 border border-white/[0.08] rounded-xl p-3.5 text-xs sm:text-[13px] text-slate-100 placeholder:text-slate-500 h-24 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-400/60 transition resize-none leading-relaxed shadow-inner"
              />
            </div>

            <div className="flex flex-wrap justify-between items-center gap-3 pt-0.5">
              <label className="flex items-center gap-2.5 text-xs text-slate-300 hover:text-white cursor-pointer select-none transition">
                <span className="relative inline-flex items-center">
                  <input
                    type="checkbox"
                    checked={includeScreenshot}
                    onChange={(e) => setIncludeScreenshot(e.target.checked)}
                    className="sr-only peer"
                  />
                  <span className="w-8 h-4.5 bg-slate-800 border border-white/10 rounded-full peer peer-checked:bg-indigo-600 peer-checked:border-indigo-400/40 transition-colors" />
                  <span className="absolute left-0.5 top-0.5 w-3.5 h-3.5 bg-slate-300 rounded-full transition-transform peer-checked:translate-x-3.5 peer-checked:bg-white shadow-xs" />
                </span>
                <span className="font-medium text-xs">Capture Still Frame</span>
              </label>

              <button
                onClick={handleSaveNote}
                disabled={isSaving}
                className="bg-gradient-to-r from-indigo-600 via-indigo-500 to-violet-600 hover:from-indigo-500 hover:to-violet-500 active:scale-95 text-white px-4 py-2 rounded-xl text-xs font-semibold shadow-lg shadow-indigo-600/30 transition flex items-center gap-2 disabled:opacity-50 cursor-pointer border border-indigo-300/25"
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
                    <CornerDownLeft className="w-3 h-3 opacity-75" />
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Filter Tabs & Search Toolbar */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-900/75 border border-white/[0.07] self-start">
              <button
                onClick={() => setActiveTab('all')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 ${
                  activeTab === 'all'
                    ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/25 border border-indigo-400/30'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.04]'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>All Notebooks</span>
                <span className={`ml-0.5 text-[10px] px-1.5 py-0.2 rounded-full ${
                  activeTab === 'all'
                    ? 'bg-indigo-950/60 text-indigo-100'
                    : 'bg-slate-800 text-slate-400'
                }`}>
                  {notes.length}
                </span>
              </button>
              <button
                onClick={() => setActiveTab('favorites')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 ${
                  activeTab === 'favorites'
                    ? 'bg-amber-500 text-slate-950 font-bold shadow-md shadow-amber-500/25 border border-amber-300/40'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.04]'
                }`}
              >
                <Star className={`w-3.5 h-3.5 ${activeTab === 'favorites' ? 'fill-slate-950 text-slate-950' : 'fill-amber-400/80 text-amber-400'}`} />
                <span>Starred</span>
                <span className={`ml-0.5 text-[10px] px-1.5 py-0.2 rounded-full ${
                  activeTab === 'favorites'
                    ? 'bg-amber-950/30 text-slate-950'
                    : 'bg-slate-800 text-amber-300/80'
                }`}>
                  {Object.values(favoritesMap).filter(Boolean).length}
                </span>
              </button>
            </div>

            {/* Search Bar */}
            <div className="relative flex-1 sm:max-w-xs">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search notes, videos, or channels..."
                className="w-full bg-slate-900/75 border border-white/[0.08] rounded-xl pl-9 pr-8 py-2 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/45 focus:border-indigo-400/50 transition shadow-inner"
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
          </div>

          {/* Compartments Video List */}
          <div className="space-y-4">
            {Object.keys(groupedByChannel).length === 0 ? (
              <div className="glass-panel rounded-2xl border border-dashed border-white/[0.1] px-6 py-12 text-center space-y-5 relative overflow-hidden">
                <div className="absolute inset-0 bg-gradient-to-b from-indigo-500/[0.03] to-transparent pointer-events-none" />
                <div className="relative w-14 h-14 rounded-2xl bg-gradient-to-br from-indigo-500/20 to-violet-500/10 border border-indigo-400/25 flex items-center justify-center mx-auto text-indigo-300 shadow-lg shadow-indigo-500/10">
                  {activeTab === 'favorites' ? (
                    <Star className="w-6 h-6 fill-amber-400 text-amber-400" />
                  ) : (
                    <Film className="w-6 h-6 text-indigo-400" />
                  )}
                </div>

                <div className="space-y-1.5 relative">
                  <p className="font-semibold text-sm text-slate-100">
                    {activeTab === 'favorites' ? 'No starred notebooks yet' : 'Your video notebook is empty'}
                  </p>
                  <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
                    {activeTab === 'favorites'
                      ? 'Click the star icon on any video card to pin your favorite notebooks here.'
                      : 'Play any video in Chrome, jot down a key takeaway above, and save a timestamped snapshot.'}
                  </p>
                </div>

                {activeTab === 'all' && (
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1 relative">
                    <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 bg-white/[0.04] border border-white/[0.07] px-3 py-1.5 rounded-full">
                      <Play className="w-3 h-3 text-indigo-400 fill-indigo-400" />
                      Play a video
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-600 hidden sm:inline" />
                    <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 bg-white/[0.04] border border-white/[0.07] px-3 py-1.5 rounded-full">
                      <Edit3 className="w-3 h-3 text-violet-400" />
                      Write a note
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-600 hidden sm:inline" />
                    <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 bg-white/[0.04] border border-white/[0.07] px-3 py-1.5 rounded-full">
                      <Camera className="w-3 h-3 text-emerald-400" />
                      Save snapshot
                    </span>
                  </div>
                )}
              </div>
            ) : (
              Object.entries(groupedByChannel).map(([channel, videos]) => (
                <div key={channel} className="glass-panel rounded-2xl p-4 space-y-3">
                  {/* Channel Header */}
                  <div className="flex items-center justify-between border-b border-white/[0.07] pb-2.5">
                    <h3 className="font-bold text-xs text-indigo-300 flex items-center gap-2 truncate">
                      <span className="w-5 h-5 rounded-md bg-indigo-500/15 border border-indigo-400/20 flex items-center justify-center shrink-0">
                        <Tv className="w-3 h-3 text-indigo-400" />
                      </span>
                      <span className="truncate">{channel}</span>
                    </h3>
                    <span className="text-[10px] font-mono text-slate-400 bg-white/[0.04] px-2.5 py-0.5 rounded-full border border-white/[0.07]">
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
                          className="bg-slate-950/60 hover:bg-slate-900/80 border border-white/[0.07] rounded-xl p-3.5 space-y-3 glass-card-hover group"
                        >
                          {/* Video Card Header & Actions */}
                          <div className="flex items-start justify-between gap-2.5">
                            <div
                              onClick={() => setSelectedVideoId(videoGroup.videoId)}
                              className="cursor-pointer flex-1 min-w-0"
                            >
                              <h4 className="font-semibold text-xs sm:text-[13px] text-slate-100 group-hover:text-indigo-300 transition line-clamp-1 leading-snug">
                                {videoGroup.videoTitle}
                              </h4>
                              <div className="flex items-center gap-2 mt-1 text-[11px] text-slate-400 font-medium">
                                <span className="text-indigo-400 font-semibold">
                                  {videoGroup.notes.length} snapshot{videoGroup.notes.length === 1 ? '' : 's'}
                                </span>
                                <span className="text-slate-600">•</span>
                                <span className="text-slate-500 flex items-center gap-1">
                                  <Calendar className="w-3 h-3" />
                                  {new Date(videoGroup.lastUpdated).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {/* Favorite Button */}
                              <button
                                onClick={() => handleToggleFavorite(videoGroup.videoId, !isFav)}
                                className={`p-1.5 rounded-lg transition cursor-pointer active:scale-90 ${
                                  isFav
                                    ? 'text-amber-400 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/20'
                                    : 'text-slate-500 hover:text-amber-400 hover:bg-white/[0.05]'
                                }`}
                                title={isFav ? "Starred" : "Star this video"}
                              >
                                <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-amber-400 text-amber-400' : ''}`} />
                              </button>

                              {/* Open in Full New Tab */}
                              <button
                                onClick={() => handleOpenInNewTab(videoGroup.videoId)}
                                className="bg-white/[0.04] hover:bg-white/[0.09] text-slate-300 hover:text-white p-1.5 rounded-lg transition cursor-pointer border border-white/[0.08] active:scale-95"
                                title="Open notebook in new tab"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </button>

                              {/* Open Dedicated Page in Side Panel */}
                              <button
                                onClick={() => setSelectedVideoId(videoGroup.videoId)}
                                className="bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold px-2.5 py-1.5 rounded-lg transition cursor-pointer shadow-sm shadow-indigo-600/20 flex items-center gap-1 active:scale-95 border border-indigo-400/25"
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
                                className="relative w-26 h-16 bg-slate-950 rounded-lg overflow-hidden shrink-0 border border-white/[0.08] cursor-pointer group/thumb shadow-sm hover:border-indigo-400/60 transition"
                                title={`Snapshot at ${note.formattedTime}`}
                              >
                                {note.screenshotUrl ? (
                                  <img
                                    src={note.screenshotUrl}
                                    alt="Thumb"
                                    className="w-full h-full object-cover group-hover/thumb:scale-105 transition duration-300"
                                  />
                                ) : (
                                  <div className="w-full h-full flex items-center justify-center text-[10px] text-slate-500">
                                    No Image
                                  </div>
                                )}
                                <span className="absolute bottom-1 right-1 bg-slate-950/85 backdrop-blur-xs text-indigo-300 text-[9px] font-mono font-medium px-1.5 py-0.2 rounded border border-white/10">
                                  {note.formattedTime}
                                </span>
                              </div>
                            ))}
                            {videoGroup.notes.length > 4 && (
                              <div
                                onClick={() => setSelectedVideoId(videoGroup.videoId)}
                                className="w-16 h-16 bg-indigo-950/40 border border-dashed border-indigo-500/40 rounded-lg shrink-0 flex flex-col items-center justify-center text-[11px] font-bold text-indigo-300 cursor-pointer hover:bg-indigo-900/40 transition hover:border-indigo-400"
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