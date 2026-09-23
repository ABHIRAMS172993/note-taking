import React, { useState, useEffect, useRef } from 'react';
import { VideoNote, VideoMeta, SubtitleSegment, db } from '../db';
import { downloadVideoMarkdown } from '../utils/export';
import { generateSmartSummary } from '../utils/summarize';
import { fetchYouTubeSubtitlesDirectly, fetchSubtitlesFromBrowserTab } from '../utils/transcript';

interface VideoDetailPageProps {
  videoId: string;
  videoTitle: string;
  channelTitle: string;
  notes: VideoNote[];
  isFavorite: boolean;
  onToggleFavorite: (videoId: string, isFav: boolean) => void;
  onBack: () => void;
  onSeek: (timestamp: number) => void;
  onOpenImageModal: (note: VideoNote) => void;
  onEditNote: (note: VideoNote) => void;
  onDeleteNote: (id?: number) => void;
  onDeleteAllNotesForVideo: (videoId: string) => void;
  onOpenInNewTab: (videoId: string) => void;
  onShowToast: (msg: string) => void;
}

export const VideoDetailPage: React.FC<VideoDetailPageProps> = ({
  videoId,
  videoTitle,
  channelTitle,
  notes,
  isFavorite,
  onToggleFavorite,
  onBack,
  onSeek,
  onOpenImageModal,
  onEditNote,
  onDeleteNote,
  onDeleteAllNotesForVideo,
  onOpenInNewTab,
  onShowToast,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<'summary' | 'transcript'>('summary');
  const [summaryText, setSummaryText] = useState('');
  const [isEditingSummary, setIsEditingSummary] = useState(false);
  const [viewMode, setViewMode] = useState<'timeline' | 'grid'>('timeline');
  const [searchFilter, setSearchFilter] = useState('');
  const [isSavingSummary, setIsSavingSummary] = useState(false);

  // Subtitle / Transcript State
  const [transcriptSegments, setTranscriptSegments] = useState<SubtitleSegment[]>([]);
  const [isFetchingTranscript, setIsFetchingTranscript] = useState(false);
  const [transcriptSearch, setTranscriptSearch] = useState('');
  const [transcriptError, setTranscriptError] = useState<string | null>(null);

  // Scroll container reference
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  // Load saved video meta summary and transcript from Dexie
  useEffect(() => {
    loadVideoMeta();
  }, [videoId]);

  const loadVideoMeta = async () => {
    try {
      const meta = await db.videoMeta.get(videoId);
      if (meta) {
        if (meta.summary) {
          setSummaryText(meta.summary);
        } else {
          const autoSummary = generateInitialSummary(notes);
          setSummaryText(autoSummary);
        }

        if (meta.transcript && meta.transcript.length > 0) {
          setTranscriptSegments(meta.transcript);
        }
      } else {
        const autoSummary = generateInitialSummary(notes);
        setSummaryText(autoSummary);
      }
    } catch (err) {
      console.error("Error loading video meta:", err);
    }
  };

  const generateInitialSummary = (videoNotes: VideoNote[]): string => {
    if (videoNotes.length === 0) return "";
    const sorted = [...videoNotes].sort((a, b) => a.timestamp - b.timestamp);
    const bullets = sorted.map((n) => `• [${n.formattedTime || '00:00'}] ${n.noteText}`);
    return `### Key Takeaways:\n${bullets.join('\n')}`;
  };

  const handleFetchTranscript = async () => {
    setIsFetchingTranscript(true);
    setTranscriptError(null);
    try {
      let segments: SubtitleSegment[] = [];

      // 1. First, attempt direct YouTube subtitle extraction by video ID
      if (videoId && videoId !== 'unknown' && !videoId.startsWith('/')) {
        try {
          segments = await fetchYouTubeSubtitlesDirectly(videoId);
        } catch (e) {
          console.warn("Direct YouTube fetch attempt error:", e);
        }
      }

      // 2. If not found directly, attempt fetching from matching or active browser tab via content script
      if (!segments || segments.length === 0) {
        const tabRes = await fetchSubtitlesFromBrowserTab(videoId);
        if (tabRes.segments && tabRes.segments.length > 0) {
          segments = tabRes.segments;
        } else if (tabRes.error && segments.length === 0) {
          setTranscriptError(tabRes.error);
        }
      }

      if (segments && segments.length > 0) {
        setTranscriptSegments(segments);
        setActiveSubTab('transcript');

        // Save transcript in database
        const existingMeta = await db.videoMeta.get(videoId);
        await db.videoMeta.put({
          videoId,
          videoTitle: existingMeta?.videoTitle || videoTitle,
          channelTitle: existingMeta?.channelTitle || channelTitle,
          isFavorite,
          summary: summaryText,
          transcript: segments,
          updatedAt: Date.now()
        });

        onShowToast(`Loaded ${segments.length} subtitle lines!`);
      } else {
        const errMsg = "No closed captions or subtitles found for this video. Make sure the video has CC enabled.";
        setTranscriptError(errMsg);
        onShowToast("Could not find subtitles");
      }
    } catch (err: any) {
      console.error("Transcript fetch error:", err);
      setTranscriptError(err?.message || "Failed to load subtitles.");
      onShowToast("Failed to fetch subtitles");
    } finally {
      setIsFetchingTranscript(false);
    }
  };

  const handleGenerateSmartSummary = async () => {
    const generated = generateSmartSummary(
      videoTitle,
      channelTitle,
      transcriptSegments,
      notes
    );
    setSummaryText(generated);
    setIsEditingSummary(true);
    setActiveSubTab('summary');

    // Auto-save generated summary
    try {
      await db.videoMeta.put({
        videoId,
        videoTitle,
        channelTitle,
        isFavorite,
        summary: generated,
        transcript: transcriptSegments,
        updatedAt: Date.now(),
      });
      onShowToast("Smart summary generated & saved!");
    } catch {
      onShowToast("Summary generated!");
    }
  };

  const handleSaveSummary = async () => {
    setIsSavingSummary(true);
    try {
      await db.videoMeta.put({
        videoId,
        videoTitle,
        channelTitle,
        isFavorite,
        summary: summaryText,
        transcript: transcriptSegments,
        updatedAt: Date.now(),
      });
      setIsEditingSummary(false);
      onShowToast("Summary saved!");
    } catch (err) {
      console.error("Failed to save summary:", err);
      onShowToast("Failed to save summary");
    } finally {
      setIsSavingSummary(false);
    }
  };

  const handleCopySummary = async () => {
    try {
      await navigator.clipboard.writeText(summaryText);
      onShowToast("Summary copied to clipboard!");
    } catch (err) {
      console.error("Failed to copy summary:", err);
    }
  };

  const handleCopyTranscript = async () => {
    try {
      const fullText = transcriptSegments
        .map((s) => `[${s.formattedTime}] ${s.text}`)
        .join('\n');
      await navigator.clipboard.writeText(fullText);
      onShowToast("Full transcript copied to clipboard!");
    } catch (err) {
      console.error("Failed to copy transcript:", err);
    }
  };

  const handleDownloadTranscript = () => {
    const fullText = transcriptSegments
      .map((s) => `[${s.formattedTime}] ${s.text}`)
      .join('\n');
    const blob = new Blob([fullText], { type: 'text/plain;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `${videoTitle.replace(/[^a-zA-Z0-9_-]/g, '_')}-subtitles.txt`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const scrollToTop = () => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const scrollToBottom = () => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTo({
        top: scrollContainerRef.current.scrollHeight,
        behavior: 'smooth'
      });
    }
  };

  // Sort notes chronologically
  const sortedNotes = [...notes].sort((a, b) => a.timestamp - b.timestamp);

  const filteredNotes = sortedNotes.filter((n) => {
    if (!searchFilter.trim()) return true;
    return n.noteText.toLowerCase().includes(searchFilter.toLowerCase());
  });

  const filteredTranscript = transcriptSegments.filter((s) => {
    if (!transcriptSearch.trim()) return true;
    return s.text.toLowerCase().includes(transcriptSearch.toLowerCase());
  });

  return (
    <div className="h-screen w-full flex flex-col bg-slate-50 text-slate-800 overflow-hidden relative font-sans">
      {/* Detail Page Sticky Header */}
      <header className="bg-indigo-600 text-white px-3.5 py-2.5 shadow-md shrink-0 z-30 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <button
            onClick={onBack}
            className="text-xs bg-indigo-700 hover:bg-indigo-800 px-2.5 py-1 rounded-lg border border-indigo-500/80 flex items-center gap-1 transition cursor-pointer font-medium"
          >
            <span>←</span> Back
          </button>

          <div className="flex items-center gap-1.5">
            {/* Open in New Tab Button */}
            <button
              onClick={() => onOpenInNewTab(videoId)}
              className="text-xs bg-indigo-700 hover:bg-indigo-800 text-white px-2.5 py-1 rounded-lg border border-indigo-500 shadow-xs flex items-center gap-1 transition cursor-pointer font-medium"
              title="Open this notebook in a full browser tab"
            >
              <span>↗</span> Tab
            </button>

            {/* Favorite Button */}
            <button
              onClick={() => onToggleFavorite(videoId, !isFavorite)}
              className={`text-xs px-2.5 py-1 rounded-lg border transition cursor-pointer flex items-center gap-1 font-medium ${
                isFavorite
                  ? 'bg-amber-500 text-white border-amber-600 shadow-xs'
                  : 'bg-indigo-700 hover:bg-indigo-800 text-indigo-100 border-indigo-500'
              }`}
              title={isFavorite ? "Remove from Favorites" : "Add to Favorites"}
            >
              <span>{isFavorite ? '⭐' : '☆'}</span>
              <span>{isFavorite ? 'Favorited' : 'Favorite'}</span>
            </button>

            {/* Export Button */}
            <button
              onClick={() => downloadVideoMarkdown(videoTitle, channelTitle, notes, summaryText)}
              className="text-xs bg-indigo-700 hover:bg-indigo-800 text-white px-2.5 py-1 rounded-lg border border-indigo-500 shadow-xs flex items-center gap-1 transition cursor-pointer font-medium"
              title="Export this video's notes to Markdown"
            >
              <span>📝</span> Export
            </button>
          </div>
        </div>

        {/* Video Information Header */}
        <div className="pt-0.5">
          <span className="text-[10px] uppercase font-bold tracking-wider bg-indigo-800/80 px-1.5 py-0.5 rounded text-indigo-200">
            📺 {channelTitle}
          </span>
          <h1 className="font-bold text-sm text-white mt-1 leading-snug break-words">
            🎬 {videoTitle}
          </h1>
          <p className="text-[11px] text-indigo-100 mt-0.5 flex items-center gap-2">
            <span>{notes.length} saved snapshot{notes.length === 1 ? '' : 's'}</span>
            {transcriptSegments.length > 0 && (
              <span>• 💬 {transcriptSegments.length} subtitle lines</span>
            )}
          </p>
        </div>
      </header>

      {/* Main Scrollable Content */}
      <div
        ref={scrollContainerRef}
        className="flex-1 p-3 space-y-4 overflow-y-auto overscroll-contain scroll-smooth pb-24"
      >
        {/* Navigation Tabs: Summary vs Subtitles */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="flex border-b border-slate-200 bg-slate-50/70 p-1 gap-1">
            <button
              onClick={() => setActiveSubTab('summary')}
              className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition cursor-pointer flex items-center justify-center gap-1.5 ${
                activeSubTab === 'summary'
                  ? 'bg-white text-indigo-700 shadow-xs border border-slate-200/80'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span>📋</span> Video Summary
            </button>
            <button
              onClick={() => setActiveSubTab('transcript')}
              className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition cursor-pointer flex items-center justify-center gap-1.5 ${
                activeSubTab === 'transcript'
                  ? 'bg-white text-indigo-700 shadow-xs border border-slate-200/80'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span>💬</span> Subtitles / Transcript {transcriptSegments.length > 0 && `(${transcriptSegments.length})`}
            </button>
          </div>

          <div className="p-3.5 space-y-3">
            {/* SUB-TAB 1: Summary */}
            {activeSubTab === 'summary' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={handleGenerateSmartSummary}
                      className="text-xs bg-indigo-600 hover:bg-indigo-700 text-white px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer shadow-xs flex items-center gap-1"
                      title="Generate or refresh smart structured summary from subtitles and notes"
                    >
                      <span>⚡</span> Generate Summary
                    </button>
                    {transcriptSegments.length === 0 && (
                      <button
                        onClick={handleFetchTranscript}
                        disabled={isFetchingTranscript}
                        className="text-xs text-indigo-600 hover:text-indigo-800 hover:bg-indigo-50 px-2 py-1 rounded-lg transition cursor-pointer font-medium"
                      >
                        {isFetchingTranscript ? "Fetching..." : "💬 Load Subtitles"}
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      onClick={handleCopySummary}
                      className="text-[11px] text-slate-500 hover:text-slate-800 hover:bg-slate-100 px-2 py-0.5 rounded transition cursor-pointer"
                      title="Copy summary"
                    >
                      📋 Copy
                    </button>
                  </div>
                </div>

                {isEditingSummary ? (
                  <div className="space-y-2">
                    <textarea
                      value={summaryText}
                      onChange={(e) => setSummaryText(e.target.value)}
                      placeholder="Synthesize overall video concepts, key takeaways, and conclusions..."
                      className="w-full border border-slate-300 rounded-lg p-2.5 text-xs h-48 focus:outline-none focus:ring-2 focus:ring-indigo-500 bg-slate-50/60 font-sans leading-relaxed resize-y"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        onClick={() => setIsEditingSummary(false)}
                        className="px-3 py-1 text-slate-600 text-xs hover:bg-slate-100 rounded-lg cursor-pointer transition font-medium"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={handleSaveSummary}
                        disabled={isSavingSummary}
                        className="px-3.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold shadow-xs cursor-pointer transition disabled:opacity-50"
                      >
                        {isSavingSummary ? "Saving..." : "Save Summary"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div
                    onClick={() => setIsEditingSummary(true)}
                    className="bg-slate-50 hover:bg-slate-100/70 border border-slate-200/80 rounded-lg p-3 text-xs text-slate-700 leading-relaxed whitespace-pre-wrap font-sans transition cursor-pointer group"
                    title="Click to edit summary"
                  >
                    {summaryText.trim() ? (
                      summaryText
                    ) : (
                      <span className="text-slate-400 italic">
                        No summary written yet. Click "⚡ Generate Summary" to automatically summarize from subtitles and notes!
                      </span>
                    )}
                    <div className="mt-2 text-right">
                      <span className="text-[10px] text-indigo-600 font-medium group-hover:underline">
                        ✏️ Click to edit summary
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* SUB-TAB 2: Subtitles / Transcript */}
            {activeSubTab === 'transcript' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={handleFetchTranscript}
                      disabled={isFetchingTranscript}
                      className="text-xs bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-1 rounded-lg font-semibold transition cursor-pointer shadow-xs flex items-center gap-1 disabled:opacity-50"
                    >
                      {isFetchingTranscript ? "Extracting Subtitles..." : "🔄 Extract Subtitles"}
                    </button>

                    {transcriptSegments.length > 0 && (
                      <button
                        onClick={handleGenerateSmartSummary}
                        className="text-xs bg-amber-500 hover:bg-amber-600 text-white px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer shadow-xs flex items-center gap-1"
                        title="Generate summary from these subtitles"
                      >
                        <span>⚡</span> Summarize Video
                      </button>
                    )}
                  </div>

                  {transcriptSegments.length > 0 && (
                    <div className="flex items-center gap-1">
                      <button
                        onClick={handleCopyTranscript}
                        className="text-[11px] text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 px-2 py-1 rounded transition cursor-pointer font-medium"
                        title="Copy full transcript"
                      >
                        📋 Copy All
                      </button>
                      <button
                        onClick={handleDownloadTranscript}
                        className="text-[11px] text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 px-2 py-1 rounded transition cursor-pointer font-medium"
                        title="Download as text file"
                      >
                        💾 Download
                      </button>
                    </div>
                  )}
                </div>

                {/* Subtitle Search */}
                {transcriptSegments.length > 0 && (
                  <div className="relative">
                    <input
                      type="text"
                      value={transcriptSearch}
                      onChange={(e) => setTranscriptSearch(e.target.value)}
                      placeholder="Search keywords in subtitles..."
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg pl-7 pr-3 py-1.5 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                    <span className="absolute left-2 top-2 text-slate-400 text-xs">🔍</span>
                    {transcriptSearch && (
                      <button
                        onClick={() => setTranscriptSearch('')}
                        className="absolute right-2 top-1.5 text-slate-400 text-xs hover:text-slate-600"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                )}

                {/* Subtitles Segment List */}
                {transcriptSegments.length > 0 ? (
                  <div className="max-h-80 overflow-y-auto space-y-1.5 pr-1 border rounded-lg p-2 bg-slate-50/50">
                    {filteredTranscript.map((seg, idx) => (
                      <div
                        key={idx}
                        className="flex items-start gap-2 p-1.5 hover:bg-white rounded transition group text-xs"
                      >
                        <button
                          onClick={() => onSeek(seg.start)}
                          className="text-[11px] font-mono text-indigo-600 hover:text-indigo-800 font-bold bg-indigo-50 hover:bg-indigo-100 px-1.5 py-0.5 rounded shrink-0 transition cursor-pointer"
                          title="Jump video to this subtitle"
                        >
                          ⏱️ {seg.formattedTime}
                        </button>
                        <p className="text-slate-700 leading-relaxed break-words flex-1">
                          {seg.text}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-center py-8 bg-slate-50 rounded-lg border border-dashed border-slate-200 p-4 space-y-2">
                    <span className="text-2xl">💬</span>
                    <p className="font-semibold text-xs text-slate-700">No subtitles loaded yet</p>
                    <p className="text-[11px] text-slate-500 max-w-xs mx-auto">
                      Click <strong>"Extract Subtitles"</strong> above while on the video tab to fetch captions and generate instant summaries!
                    </p>
                    {transcriptError && (
                      <p className="text-[11px] text-amber-600 bg-amber-50 p-2 rounded border border-amber-200">
                        ⚠️ {transcriptError}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Snapshots Controls & View Switcher */}
        <div className="flex items-center justify-between gap-2 pt-1">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600">
            Snapshots & Stills ({filteredNotes.length})
          </h2>

          <div className="flex items-center gap-1 bg-slate-200/80 p-0.5 rounded-lg border border-slate-300 text-[11px]">
            <button
              onClick={() => setViewMode('timeline')}
              className={`px-2 py-0.5 rounded-md font-medium transition cursor-pointer ${
                viewMode === 'timeline'
                  ? 'bg-white text-indigo-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              ⏱️ Timeline
            </button>
            <button
              onClick={() => setViewMode('grid')}
              className={`px-2 py-0.5 rounded-md font-medium transition cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-white text-indigo-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              🖼️ Gallery
            </button>
          </div>
        </div>

        {/* Search within video notes */}
        {notes.length > 3 && (
          <div className="relative">
            <input
              type="text"
              value={searchFilter}
              onChange={(e) => setSearchFilter(e.target.value)}
              placeholder="Search snapshots in this video..."
              className="w-full bg-white border border-slate-200 rounded-lg pl-7 pr-3 py-1.5 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <span className="absolute left-2 top-2 text-slate-400 text-xs">🔍</span>
          </div>
        )}

        {/* Snapshots Render: Timeline View */}
        {viewMode === 'timeline' ? (
          <div className="space-y-3 relative before:absolute before:left-3.5 before:top-2 before:bottom-2 before:w-0.5 before:bg-indigo-100">
            {filteredNotes.map((note) => (
              <div
                key={note.id}
                className="relative pl-8 group"
              >
                {/* Timeline Dot */}
                <div className="absolute left-2 top-3 w-3.5 h-3.5 rounded-full bg-indigo-600 border-2 border-white shadow-xs z-10" />

                <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden transition hover:shadow-md">
                  {/* Snapshot Media Preview */}
                  {note.screenshotUrl ? (
                    <div
                      onClick={() => onOpenImageModal(note)}
                      className="relative w-full h-48 bg-slate-900 cursor-pointer overflow-hidden group/img"
                    >
                      <img
                        src={note.screenshotUrl}
                        alt="Snapshot"
                        className="w-full h-full object-cover transition duration-300 group-hover/img:scale-103"
                      />
                      <div className="absolute inset-0 bg-black/40 opacity-0 group-hover/img:opacity-100 transition flex items-center justify-center gap-1.5 text-white">
                        <span className="text-sm">🔍</span>
                        <span className="text-xs font-semibold">View Full Screen</span>
                      </div>
                    </div>
                  ) : (
                    <div className="w-full h-20 bg-slate-100 flex items-center justify-center text-xs text-slate-400">
                      No Screenshot Captured
                    </div>
                  )}

                  {/* Card Content */}
                  <div className="p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <button
                        onClick={() => onSeek(note.timestamp)}
                        className="text-xs bg-indigo-100 hover:bg-indigo-200 text-indigo-800 px-2 py-0.5 rounded font-mono font-bold transition cursor-pointer flex items-center gap-1"
                        title="Click to jump to this timestamp in video"
                      >
                        <span>⏱️</span> {note.formattedTime || '00:00'}
                      </button>

                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => onEditNote(note)}
                          className="text-slate-400 hover:text-blue-600 p-1 text-xs transition cursor-pointer"
                          title="Edit note"
                        >
                          ✏️
                        </button>
                        <button
                          onClick={() => onDeleteNote(note.id)}
                          className="text-slate-400 hover:text-red-600 p-1 text-xs transition cursor-pointer"
                          title="Delete note"
                        >
                          🗑️
                        </button>
                      </div>
                    </div>

                    <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap break-words">
                      {note.noteText}
                    </p>

                    <div className="text-[10px] text-slate-400 pt-1 border-t border-slate-100">
                      Captured: {new Date(note.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          /* Snapshots Render: Gallery Grid View */
          <div className="grid grid-cols-2 gap-2.5">
            {filteredNotes.map((note) => (
              <div
                key={note.id}
                className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden flex flex-col justify-between group hover:shadow-md transition"
              >
                {note.screenshotUrl ? (
                  <div
                    onClick={() => onOpenImageModal(note)}
                    className="relative w-full h-32 bg-slate-900 cursor-pointer overflow-hidden group/thumb"
                  >
                    <img
                      src={note.screenshotUrl}
                      alt="Thumbnail"
                      className="w-full h-full object-cover group-hover/thumb:scale-105 transition"
                    />
                    <div className="absolute top-1.5 left-1.5 bg-black/70 text-white px-1.5 py-0.5 rounded text-[10px] font-mono">
                      {note.formattedTime}
                    </div>
                  </div>
                ) : (
                  <div className="w-full h-32 bg-slate-100 flex items-center justify-center text-xs text-slate-400">
                    No Still
                  </div>
                )}

                <div className="p-2 space-y-1.5 flex-1 flex flex-col justify-between">
                  <p className="text-[11px] text-slate-700 line-clamp-2 leading-tight">
                    {note.noteText}
                  </p>
                  <div className="flex items-center justify-between pt-1 border-t border-slate-100">
                    <button
                      onClick={() => onSeek(note.timestamp)}
                      className="text-[10px] text-indigo-600 hover:underline font-mono font-medium cursor-pointer"
                    >
                      ⏱️ Jump
                    </button>
                    <div className="flex gap-1">
                      <button onClick={() => onEditNote(note)} className="text-[10px] text-slate-400 hover:text-blue-600">✏️</button>
                      <button onClick={() => onDeleteNote(note.id)} className="text-[10px] text-slate-400 hover:text-red-600">🗑️</button>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Delete All Notes For This Video Button */}
        <div className="pt-4 border-t border-slate-200 flex justify-center pb-4">
          <button
            onClick={() => onDeleteAllNotesForVideo(videoId)}
            className="text-xs text-red-500 hover:text-red-700 hover:bg-red-50 px-3 py-1.5 rounded-lg border border-red-200 transition cursor-pointer font-medium flex items-center gap-1"
          >
            <span>🗑️</span> Delete all snapshots for this video
          </button>
        </div>
      </div>

      {/* Floating Quick Scroll Controls */}
      {filteredNotes.length > 2 && (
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
    </div>
  );
};


