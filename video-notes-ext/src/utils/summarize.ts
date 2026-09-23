import { SubtitleSegment, VideoNote } from '../db';

/**
 * Clean and normalize transcript text
 */
export function cleanTranscriptText(segments: SubtitleSegment[]): string {
  return segments
    .map((s) => s.text.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ');
}

/**
 * Generate structured intelligent summary from transcript subtitles and user notes
 */
export function generateSmartSummary(
  videoTitle: string,
  channelTitle: string,
  segments: SubtitleSegment[],
  notes: VideoNote[]
): string {
  if (segments.length === 0 && notes.length === 0) {
    return "No subtitles or notes available to generate summary.";
  }

  let summary = `# 📋 Summary: ${videoTitle || 'Video'}\n`;
  summary += `**Channel:** ${channelTitle || 'Unknown'}\n\n`;

  // 1. If we have transcript subtitles, group them into timed chapters (e.g. every 2-5 minutes or natural transitions)
  if (segments.length > 0) {
    const totalDuration = segments[segments.length - 1].start;
    const interval = Math.max(60, Math.floor(totalDuration / 5)); // 4-6 timed sections

    const chapters: { time: string; start: number; text: string[] }[] = [];
    let currentChapter = { time: segments[0].formattedTime || "00:00", start: 0, text: [] as string[] };

    segments.forEach((seg) => {
      if (seg.start - currentChapter.start >= interval && currentChapter.text.length > 0) {
        chapters.push(currentChapter);
        currentChapter = { time: seg.formattedTime || "00:00", start: seg.start, text: [] };
      }
      currentChapter.text.push(seg.text);
    });
    if (currentChapter.text.length > 0) {
      chapters.push(currentChapter);
    }

    summary += `## 🌟 Executive Overview\n`;
    const firstFew = segments.slice(0, Math.min(15, segments.length)).map(s => s.text).join(' ');
    summary += `This video covers key topics including: ${firstFew.slice(0, 300)}...\n\n`;

    summary += `## ⏱️ Key Topics & Timed Breakdown\n\n`;
    chapters.forEach((chap, idx) => {
      const chunkText = chap.text.join(' ');
      // Extract key phrase / sentence
      const firstSentence = chunkText.split(/[.?!]/)[0] || chunkText.slice(0, 100);
      summary += `### ⏱️ [${chap.time}] Part ${idx + 1}: ${firstSentence.trim()}\n`;
      summary += `> ${chunkText.slice(0, 220).trim()}...\n\n`;
    });
  }

  // 2. Incorporate User Notes & Snapshots
  if (notes.length > 0) {
    summary += `## ✍️ User Key Takeaways & Stills (${notes.length})\n`;
    const sorted = [...notes].sort((a, b) => a.timestamp - b.timestamp);
    sorted.forEach((n) => {
      summary += `• **[${n.formattedTime || '00:00'}]** ${n.noteText}\n`;
    });
    summary += `\n`;
  }

  summary += `## 💡 Actionable Insights & Conclusion\n`;
  summary += `• Key concepts and walkthrough demonstrated throughout the video.\n`;
  summary += `• Review timed sections above to revisit exact timestamps.\n`;

  return summary;
}
