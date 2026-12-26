import React, { useState, useEffect, useRef } from 'react';
import { VideoNote, SubtitleSegment, db } from '../db';
import { downloadVideoMarkdown } from '../utils/export';
import { generateSmartSummary } from '../utils/summarize';
import { fetchYouTubeSubtitlesDirectly, fetchSubtitlesFromBrowserTab } from '../utils/transcript';
import { getVideoTimestampUrl } from '../utils/url';
import {
  ArrowLeft,
  ExternalLink,
  Star,
  Download,
  Sparkles,
  FileText,
  Copy,
  Edit3,
  X,
  Search,
  RefreshCw,
  Clock,
  Play,
  Trash2,
  Maximize2,
  Tv,
  Film,
  Calendar,
  LayoutGrid,
  ListOrdered,
  ChevronUp,
  ChevronDown,
  Link2
} from 'lucide-react';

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
  }, [videoId, notes.length]);

  const loadVideoMeta = async () => {
    try {
      const meta = await db.videoMeta.get(videoId);
      const currentNotes = notes.length > 0 ? notes : await db.notes.where('videoId').equals(videoId).toArray();

      if (meta) {
        if (meta.summary) {
          setSummaryText(meta.summary);
        } else {
          const autoSummary = generateInitialSummary(currentNotes);
          setSummaryText(autoSummary);
        }

        if (meta.transcript && meta.transcript.length > 0) {
          setTranscriptSegments(meta.transcript);
        }
      } else {
        const autoSummary = generateInitialSummary(currentNotes);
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
        const errMsg = "No closed captions or subtitles found for this video. Make sure CC is available.";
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
      onShowToast("Smart summary generated & saved! ✨");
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
      onShowToast("Summary saved successfully!");
    } catch (err) {
      console.error("Failed to save summary:", err);
      onShowToast("Failed to save summary");
    } finally {
      setIsSavingSummary(false);
    }
  };

  const handleCopyVideoLink = async (timestamp: number, noteVideoUrl?: string) => {
    try {
      const url = getVideoTimestampUrl(videoId, timestamp, noteVideoUrl || notes[0]?.videoUrl);
      await navigator.clipboard.writeText(url);
      onShowToast("Video timestamp link copied! 🔗");
    } catch {
      onShowToast("Copied video link");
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

  // Helper to parse time string like "02:45" to seconds for clicking inside summary
  const parseTimeToSeconds = (timeStr: string): number => {
    const parts = timeStr.split(':').map(Number);
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return 0;
  };

  return (
    <div className="h-screen w-full flex flex-col bg-[#060911] text-slate-100 antialiased overflow-hidden relative font-sans selection:bg-indigo-600 selection:text-white">
      {/* Subtle Ambient Studio Backdrop */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden z-0">
        <div className="absolute inset-0 studio-grid-bg opacity-60" />
        <div className="absolute -top-32 left-1/4 w-[480px] h-[320px] bg-indigo-600/15 rounded-full blur-[120px]" />
        <div className="absolute top-1/3 -right-24 w-[380px] h-[380px] bg-violet-600/10 rounded-full blur-[120px]" />
      </div>

      {/* Detail Page Sticky Header */}
      <header className="bg-slate-950/75 backdrop-blur-xl border-b border-white/[0.06] px-4 sm:px-6 py-3 shrink-0 z-30 relative">
        <div className="max-w-4xl mx-auto w-full space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <button
            onClick={onBack}
            className="text-xs bg-slate-800/80 hover:bg-slate-700 text-slate-200 hover:text-white px-2.5 py-1.5 rounded-lg border border-slate-700/80 flex items-center gap-1.5 transition cursor-pointer font-medium active:scale-95"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-indigo-400" />
            <span>Notebooks</span>
          </button>

          <div className="flex items-center gap-1.5">
            {/* Open in New Tab Button */}
            <button
              onClick={() => onOpenInNewTab(videoId)}
              className="text-xs bg-slate-800/80 hover:bg-slate-700 text-slate-200 hover:text-white px-2.5 py-1.5 rounded-lg border border-slate-700/80 shadow-xs flex items-center gap-1.5 transition cursor-pointer font-medium active:scale-95"
              title="Open this notebook in a full browser tab"
            >
              <ExternalLink className="w-3.5 h-3.5 text-indigo-400" />
              <span>Tab</span>
            </button>

            {/* Favorite Button */}
            <button
              onClick={() => onToggleFavorite(videoId, !isFavorite)}
              className={`text-xs px-2.5 py-1.5 rounded-lg border transition cursor-pointer flex items-center gap-1.5 font-medium active:scale-95 ${
                isFavorite
                  ? 'bg-amber-500 text-slate-950 border-amber-300 shadow-md font-bold'
                  : 'bg-slate-800/80 hover:bg-slate-700 text-slate-200 border-slate-700'
              }`}
              title={isFavorite ? "Remove from Favorites" : "Add to Favorites"}
            >
              <Star className={`w-3.5 h-3.5 ${isFavorite ? 'fill-slate-950 text-slate-950' : 'text-slate-400'}`} />
              <span>{isFavorite ? 'Starred' : 'Star'}</span>
            </button>

            {/* Export Button */}
            <button
              onClick={() => downloadVideoMarkdown(videoTitle, channelTitle, notes, summaryText)}
              className="text-xs bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1.5 rounded-lg border border-indigo-400/30 shadow-md shadow-indigo-600/20 flex items-center gap-1.5 transition cursor-pointer font-medium active:scale-95"
              title="Export this video's notes to Markdown"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export</span>
            </button>
          </div>
        </div>

        {/* Video Information Header */}
        <div className="pt-0.5 space-y-1">
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] uppercase font-bold tracking-wider bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 px-2 py-0.5 rounded-md flex items-center gap-1">
              <Tv className="w-3 h-3 text-indigo-400" />
              {channelTitle}
            </span>
          </div>
          <h1 className="font-bold text-sm text-white leading-snug break-words tracking-tight">
            {videoTitle}
          </h1>
          <div className="flex items-center gap-2 text-[11px] text-slate-400 font-medium">
            <span className="text-indigo-400 font-semibold">{notes.length} snapshot{notes.length === 1 ? '' : 's'}</span>
            {transcriptSegments.length > 0 && (
              <>
                <span>•</span>
                <span className="text-slate-400">💬 {transcriptSegments.length} subtitle lines</span>
              </>
            )}
          </div>
        </div>
        </div>
      </header>

      {/* Main Scrollable Content */}
      <div
        ref={scrollContainerRef}
        className="flex-1 px-4 sm:px-6 py-5 overflow-y-auto overscroll-contain scroll-smooth pb-24 relative z-10"
      >
        <div className="max-w-4xl mx-auto w-full space-y-4">
        {/* Navigation Tabs: Summary vs Subtitles */}
        <div className="glass-panel rounded-2xl border border-slate-800 shadow-xl overflow-hidden">
          <div className="flex border-b border-slate-800/80 bg-slate-900/60 p-1 gap-1">
            <button
              onClick={() => setActiveSubTab('summary')}
              className={`flex-1 py-1.5 text-xs font-semibold rounded-xl transition cursor-pointer flex items-center justify-center gap-1.5 ${
                activeSubTab === 'summary'
                  ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30 border border-indigo-400/30'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Video Summary</span>
            </button>
            <button
              onClick={() => setActiveSubTab('transcript')}
              className={`flex-1 py-1.5 text-xs font-semibold rounded-xl transition cursor-pointer flex items-center justify-center gap-1.5 ${
                activeSubTab === 'transcript'
                  ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30 border border-indigo-400/30'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Subtitles & Transcript</span>
              {transcriptSegments.length > 0 && (
                <span className="text-[10px] bg-indigo-950 px-1.5 py-0.2 rounded-full border border-indigo-700/50">
                  {transcriptSegments.length}
                </span>
              )}
            </button>
          </div>

          <div className="p-3.5 space-y-3">
            {/* SUB-TAB 1: Summary */}
            {activeSubTab === 'summary' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={handleGenerateSmartSummary}
                      className="text-xs bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1.5 rounded-lg font-semibold transition cursor-pointer shadow-md shadow-indigo-600/20 flex items-center gap-1.5 active:scale-95 border border-indigo-400/30"
                      title="Generate or refresh smart structured summary from subtitles and notes"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Smart Summary</span>
                    </button>
                    {transcriptSegments.length === 0 && (
                      <button
                        onClick={handleFetchTranscript}
                        disabled={isFetchingTranscript}
                        className="text-xs text-indigo-400 hover:text-indigo-300 hover:bg-indigo-500/10 px-2.5 py-1.5 rounded-lg transition cursor-pointer font-medium border border-indigo-500/20"
                      >
                        {isFetchingTranscript ? "Loading Subtitles..." : "Load Subtitles"}
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={handleCopySummary}
                      className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white px-2.5 py-1.5 rounded-lg transition cursor-pointer flex items-center gap-1 border border-slate-700"
                      title="Copy summary"
                    >
                      <Copy className="w-3 h-3" />
                      <span>Copy</span>
                    </button>
                  </div>
                </div>

                {isEditingSummary ? (
                  <div className="space-y-2.5 animate-fade-in">
                    <textarea
                      value={summaryText}
                      onChange={(e) => setSummaryText(e.target.value)}
                      placeholder="Synthesize overall video concepts, key takeaways, and conclusions..."
                      className="w-full bg-slate-950 border border-slate-700/80 rounded-xl p-3 text-xs text-slate-200 h-48 focus:outline-none focus:ring-2 focus:ring-indigo-500 font-sans leading-relaxed resize-y"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        onClick={() => setIsEditingSummary(false)}
                        className="px-3 py-1.5 text-slate-400 text-xs hover:bg-slate-800 rounded-lg cursor-pointer transition font-medium"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={handleSaveSummary}
                        disabled={isSavingSummary}
                        className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-semibold shadow-md cursor-pointer transition active:scale-95 disabled:opacity-50"
                      >
                        {isSavingSummary ? "Saving..." : "Save Summary"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div
                    onClick={() => setIsEditingSummary(true)}
                    className="bg-slate-900/80 hover:bg-slate-900 border border-slate-800 rounded-xl p-3.5 text-xs text-slate-200 leading-relaxed font-sans transition cursor-pointer group shadow-inner"
                    title="Click to edit summary"
                  >
                    {summaryText.trim() ? (
                      <div className="space-y-1">
                        {summaryText.split('\n').map((line, idx) => {
                          // Check if line contains a timestamp like [01:23]
                          const timeMatch = line.match(/\[(\d{1,2}:\d{2}(?::\d{2})?)\]/);
                          if (timeMatch) {
                            const timeStr = timeMatch[1];
                            const timeSec = parseTimeToSeconds(timeStr);
                            return (
                              <p key={idx} className="flex items-start gap-1.5 my-0.5">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onSeek(timeSec);
                                  }}
                                  className="text-[11px] font-mono text-indigo-400 hover:text-indigo-300 font-bold bg-indigo-950/80 hover:bg-indigo-900 px-1.5 py-0.2 rounded border border-indigo-700/50 shrink-0 transition"
                                >
                                  ⏱️ {timeStr}
                                </button>
                                <span className="leading-relaxed">
                                  {line.replace(`[${timeStr}]`, '').replace(/^[•\-*]\s*/, '')}
                                </span>
                              </p>
                            );
                          }
                          if (line.startsWith('###')) {
                            return <h4 key={idx} className="font-bold text-xs text-indigo-300 pt-2 pb-1 border-b border-slate-800">{line.replace(/^###\s*/, '')}</h4>;
                          }
                          if (line.startsWith('##')) {
                            return <h3 key={idx} className="font-bold text-xs text-indigo-400 pt-2 pb-1 border-b border-slate-800">{line.replace(/^##\s*/, '')}</h3>;
                          }
                          return <p key={idx} className="leading-relaxed">{line}</p>;
                        })}
                      </div>
                    ) : (
                      <span className="text-slate-500 italic flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-indigo-400" />
                        No summary written yet. Click "Smart Summary" to automatically summarize from subtitles and snapshot notes!
                      </span>
                    )}
                    <div className="mt-3 text-right pt-2 border-t border-slate-800/80 flex items-center justify-between">
                      <span className="text-[10px] text-slate-500">
                        Click anywhere to edit
                      </span>
                      <span className="text-[11px] text-indigo-400 font-medium group-hover:text-indigo-300 flex items-center gap-1">
                        <Edit3 className="w-3 h-3" /> Edit Summary
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* SUB-TAB 2: Subtitles / Transcript */}
            {activeSubTab === 'transcript' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 pb-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={handleFetchTranscript}
                      disabled={isFetchingTranscript}
                      className="text-xs bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1.5 rounded-lg font-semibold transition cursor-pointer shadow-md flex items-center gap-1.5 disabled:opacity-50 active:scale-95 border border-indigo-400/30"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isFetchingTranscript ? 'animate-spin' : ''}`} />
                      <span>{isFetchingTranscript ? "Extracting..." : "Extract Subtitles"}</span>
                    </button>

                    {transcriptSegments.length > 0 && (
                      <button
                        onClick={handleGenerateSmartSummary}
                        className="text-xs bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold px-3 py-1.5 rounded-lg transition cursor-pointer shadow-md flex items-center gap-1.5 active:scale-95"
                        title="Generate summary from these subtitles"
                      >
                        <Sparkles className="w-3.5 h-3.5 fill-slate-950" />
                        <span>Summarize Video</span>
                      </button>
                    )}
                  </div>

                  {transcriptSegments.length > 0 && (
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={handleCopyTranscript}
                        className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white px-2.5 py-1.5 rounded-lg transition cursor-pointer font-medium border border-slate-700 flex items-center gap-1"
                        title="Copy full transcript"
                      >
                        <Copy className="w-3 h-3" />
                        <span>Copy All</span>
                      </button>
                      <button
                        onClick={handleDownloadTranscript}
                        className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white px-2.5 py-1.5 rounded-lg transition cursor-pointer font-medium border border-slate-700 flex items-center gap-1"
                        title="Download as text file"
                      >
                        <Download className="w-3 h-3" />
                        <span>Download</span>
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
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-8.5 pr-8 py-2 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/60"
                    />
                    <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-500" />
                    {transcriptSearch && (
                      <button
                        onClick={() => setTranscriptSearch('')}
                        className="absolute right-2.5 top-2 text-slate-400 hover:text-white p-0.5 rounded"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}

                {/* Subtitles Segment List */}
                {transcriptSegments.length > 0 ? (
                  <div className="max-h-80 overflow-y-auto space-y-1.5 pr-1 border border-slate-800/80 rounded-xl p-2.5 bg-slate-950/70">
                    {filteredTranscript.map((seg, idx) => (
                      <div
                        key={idx}
                        className="flex items-start gap-2.5 p-2 hover:bg-slate-900 rounded-lg transition group text-xs"
                      >
                        <button
                          onClick={() => onSeek(seg.start)}
                          className="text-[11px] font-mono text-indigo-400 hover:text-indigo-300 font-bold bg-indigo-950/80 hover:bg-indigo-900 px-2 py-0.5 rounded-md shrink-0 transition cursor-pointer border border-indigo-700/40 flex items-center gap-1 active:scale-95"
                          title="Jump video to this subtitle timestamp"
                        >
                          <Clock className="w-3 h-3" />
                          {seg.formattedTime}
                        </button>
                        <p className="text-slate-300 leading-relaxed break-words flex-1 selection:bg-indigo-700">
                          {seg.text}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-center py-10 bg-slate-900/40 rounded-xl border border-dashed border-slate-800 p-6 space-y-3">
                    <div className="w-10 h-10 rounded-xl bg-slate-800/80 flex items-center justify-center mx-auto text-indigo-400">
                      <FileText className="w-5 h-5" />
                    </div>
                    <div className="space-y-1">
                      <p className="font-semibold text-xs text-slate-200">No subtitles extracted yet</p>
                      <p className="text-[11px] text-slate-400 max-w-xs mx-auto leading-relaxed">
                        Click <strong>"Extract Subtitles"</strong> above while the video tab is open to fetch captions and generate intelligent summaries!
                      </p>
                    </div>
                    {transcriptError && (
                      <p className="text-[11px] text-amber-300 bg-amber-950/40 p-2.5 rounded-lg border border-amber-800/50 max-w-sm mx-auto">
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
        <div className="flex items-center justify-between gap-2 pt-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-indigo-400 flex items-center gap-1.5">
            <Film className="w-3.5 h-3.5 text-indigo-400" />
            Snapshots & Stills ({filteredNotes.length})
          </h2>

          <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-xl border border-slate-800 text-[11px]">
            <button
              onClick={() => setViewMode('timeline')}
              className={`px-2.5 py-1 rounded-lg font-medium transition cursor-pointer flex items-center gap-1.5 ${
                viewMode === 'timeline'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <ListOrdered className="w-3.5 h-3.5" />
              <span>Timeline</span>
            </button>
            <button
              onClick={() => setViewMode('grid')}
              className={`px-2.5 py-1 rounded-lg font-medium transition cursor-pointer flex items-center gap-1.5 ${
                viewMode === 'grid'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Gallery</span>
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
              className="w-full bg-slate-900/90 border border-slate-800 rounded-xl pl-8.5 pr-8 py-2 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/60"
            />
            <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-500" />
          </div>
        )}

        {/* Snapshots Render: Timeline View */}
        {viewMode === 'timeline' ? (
          <div className="space-y-4 relative before:absolute before:left-3.5 before:top-3 before:bottom-3 before:w-0.5 before:bg-gradient-to-b before:from-indigo-500 before:via-indigo-800 before:to-slate-800">
            {filteredNotes.map((note) => (
              <div
                key={note.id}
                className="relative pl-8 group"
              >
                {/* Timeline Dot with Glow */}
                <div className="absolute left-2 top-3.5 w-3.5 h-3.5 rounded-full bg-indigo-500 border-2 border-slate-950 shadow-md shadow-indigo-500/50 z-10 group-hover:scale-125 transition duration-200" />

                <div className="glass-panel rounded-2xl border border-slate-800 overflow-hidden transition duration-200 hover:border-indigo-500/50 shadow-lg group-hover:shadow-indigo-500/10">
                  {/* Snapshot Media Preview */}
                  {note.screenshotUrl ? (
                    <div
                      onClick={() => onOpenImageModal(note)}
                      className="relative w-full h-48 bg-slate-950 cursor-pointer overflow-hidden group/img"
                    >
                      <img
                        src={note.screenshotUrl}
                        alt="Snapshot"
                        className="w-full h-full object-cover transition duration-300 group-hover/img:scale-105"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-transparent to-transparent opacity-0 group-hover/img:opacity-100 transition flex items-center justify-center gap-1.5 text-white">
                        <span className="bg-slate-900/90 border border-slate-700 px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 shadow-xl backdrop-blur-md">
                          <Maximize2 className="w-3.5 h-3.5 text-indigo-400" />
                          View Full Screen
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="w-full h-16 bg-slate-900 flex items-center justify-center text-xs text-slate-500">
                      No Screenshot Captured
                    </div>
                  )}

                  {/* Card Content */}
                  <div className="p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => onSeek(note.timestamp)}
                          className="text-xs bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-300 border border-indigo-500/30 px-2.5 py-1 rounded-lg font-mono font-bold transition cursor-pointer flex items-center gap-1.5 active:scale-95 shadow-xs"
                          title="Click to jump to this timestamp in video"
                        >
                          <Play className="w-3 h-3 fill-indigo-400 text-indigo-400" />
                          <span>{note.formattedTime || '00:00'}</span>
                        </button>
                        <a
                          href={getVideoTimestampUrl(note.videoId, note.timestamp, note.videoUrl)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs bg-slate-800 hover:bg-slate-700 text-indigo-300 border border-slate-700/80 px-2 py-1 rounded-lg transition cursor-pointer flex items-center gap-1 font-medium"
                          title="Open video at this timestamp in new browser tab"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>Watch</span>
                        </a>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => handleCopyVideoLink(note.timestamp, note.videoUrl)}
                          className="p-1.5 text-slate-400 hover:text-indigo-300 hover:bg-slate-800 rounded-lg transition cursor-pointer"
                          title="Copy video timestamp link"
                        >
                          <Link2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => onEditNote(note)}
                          className="p-1.5 text-slate-400 hover:text-indigo-300 hover:bg-slate-800 rounded-lg transition cursor-pointer"
                          title="Edit note"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => onDeleteNote(note.id)}
                          className="p-1.5 text-slate-400 hover:text-red-400 hover:bg-slate-800 rounded-lg transition cursor-pointer"
                          title="Delete note"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <p className="text-xs text-slate-200 leading-relaxed whitespace-pre-wrap break-words">
                      {note.noteText}
                    </p>

                    <div className="text-[10px] text-slate-500 pt-2 border-t border-slate-800/80 flex items-center justify-between">
                      <span className="flex items-center gap-1">
                        <Calendar className="w-3 h-3" />
                        {new Date(note.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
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
                className="glass-panel rounded-2xl border border-slate-800 overflow-hidden flex flex-col justify-between group hover:border-indigo-500/50 shadow-md transition"
              >
                {note.screenshotUrl ? (
                  <div
                    onClick={() => onOpenImageModal(note)}
                    className="relative w-full h-28 bg-slate-950 cursor-pointer overflow-hidden group/thumb"
                  >
                    <img
                      src={note.screenshotUrl}
                      alt="Thumbnail"
                      className="w-full h-full object-cover group-hover/thumb:scale-108 transition duration-300"
                    />
                    <div className="absolute top-1.5 left-1.5 bg-slate-950/80 backdrop-blur-xs text-indigo-300 border border-slate-700/60 px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold flex items-center gap-1">
                      <Clock className="w-2.5 h-2.5 text-indigo-400" />
                      {note.formattedTime}
                    </div>
                  </div>
                ) : (
                  <div className="w-full h-28 bg-slate-900 flex items-center justify-center text-xs text-slate-500">
                    No Still
                  </div>
                )}

                <div className="p-2.5 space-y-2 flex-1 flex flex-col justify-between">
                  <p className="text-[11px] text-slate-300 line-clamp-2 leading-snug">
                    {note.noteText}
                  </p>
                  <div className="flex items-center justify-between pt-1.5 border-t border-slate-800/80">
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => onSeek(note.timestamp)}
                        className="text-[10px] text-indigo-400 hover:text-indigo-300 font-mono font-medium cursor-pointer flex items-center gap-1 active:scale-95"
                        title="Jump in video player"
                      >
                        <Play className="w-2.5 h-2.5 fill-indigo-400" />
                        <span>Jump</span>
                      </button>
                      <a
                        href={getVideoTimestampUrl(note.videoId, note.timestamp, note.videoUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[10px] text-indigo-400 hover:text-indigo-300 p-0.5"
                        title="Open video at this timestamp in new tab"
                      >
                        <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    </div>
                    <div className="flex gap-1">
                      <button onClick={() => handleCopyVideoLink(note.timestamp, note.videoUrl)} className="text-slate-400 hover:text-indigo-300 p-1" title="Copy video link">
                        <Link2 className="w-3 h-3" />
                      </button>
                      <button onClick={() => onEditNote(note)} className="text-slate-400 hover:text-indigo-300 p-1" title="Edit note">
                        <Edit3 className="w-3 h-3" />
                      </button>
                      <button onClick={() => onDeleteNote(note.id)} className="text-slate-400 hover:text-red-400 p-1" title="Delete note">
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Delete All Notes For This Video Button */}
        <div className="pt-4 border-t border-white/[0.07] flex justify-center pb-4">
          <button
            onClick={() => onDeleteAllNotesForVideo(videoId)}
            className="text-xs text-red-400 hover:text-red-300 hover:bg-red-950/40 px-3.5 py-1.5 rounded-xl border border-red-900/40 transition cursor-pointer font-medium flex items-center gap-1.5"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete all snapshots for this video</span>
          </button>
        </div>
        </div>
      </div>

      {/* Floating Quick Scroll Controls */}
      {filteredNotes.length > 2 && (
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
    </div>
  );
};
