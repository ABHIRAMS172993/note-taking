import { VideoNote } from '../db';
import { getVideoTimestampUrl } from './url';

export function generateMarkdown(notes: VideoNote[]): string {
  let markdown = `# 🎬 Video Notes & Snapshots Collection\n\n`;

  notes.forEach((note) => {
    const timeFormatted = note.formattedTime || '00:00';
    const videoLink = getVideoTimestampUrl(note.videoId, note.timestamp, note.videoUrl);
    
    markdown += `### ⏱️ [${timeFormatted}](${videoLink}) - ${note.videoTitle || 'Video'}\n`;
    markdown += `**Channel:** ${note.channelTitle || 'Unknown'} • **[▶️ Watch at ${timeFormatted}](${videoLink})**\n\n`;

    if (note.noteText) {
      markdown += `${note.noteText}\n\n`;
    }

    if (note.screenshotUrl) {
      markdown += `[![Screenshot at ${timeFormatted}](${note.screenshotUrl})](${videoLink})\n\n`;
    }

    markdown += `---\n\n`;
  });

  return markdown;
}

export function downloadMarkdown(notes: VideoNote[]) {
  const mdContent = generateMarkdown(notes);
  const blob = new Blob([mdContent], { type: 'text/markdown;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', `all-video-notes-${Date.now()}.md`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function generateVideoMarkdown(
  videoTitle: string,
  channelTitle: string,
  notes: VideoNote[],
  summary?: string
): string {
  let markdown = `# 🎬 ${videoTitle || 'Video Notes'}\n`;
  markdown += `**Channel:** ${channelTitle || 'Unknown'}\n`;
  markdown += `**Exported on:** ${new Date().toLocaleDateString()}\n\n`;

  if (summary && summary.trim()) {
    markdown += `## 📋 Whole-Video Summary & Key Takeaways\n\n`;
    markdown += `${summary.trim()}\n\n`;
    markdown += `---\n\n`;
  }

  markdown += `## ⏱️ Timeline Snapshots & Notes (${notes.length})\n\n`;

  // Sort notes chronologically by timestamp
  const sorted = [...notes].sort((a, b) => a.timestamp - b.timestamp);

  sorted.forEach((note) => {
    const timeFormatted = note.formattedTime || '00:00';
    const videoLink = getVideoTimestampUrl(note.videoId, note.timestamp, note.videoUrl);
    markdown += `### ⏱️ [${timeFormatted}](${videoLink}) - [▶️ Watch Video Frame](${videoLink})\n`;
    if (note.noteText) {
      markdown += `${note.noteText}\n\n`;
    }
    if (note.screenshotUrl) {
      markdown += `[![Still at ${timeFormatted}](${note.screenshotUrl})](${videoLink})\n\n`;
    }
    markdown += `\n`;
  });

  return markdown;
}

export function downloadVideoMarkdown(
  videoTitle: string,
  channelTitle: string,
  notes: VideoNote[],
  summary?: string
) {
  const mdContent = generateVideoMarkdown(videoTitle, channelTitle, notes, summary);
  const blob = new Blob([mdContent], { type: 'text/markdown;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  
  const sanitizedTitle = (videoTitle || 'video').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 30);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', `${sanitizedTitle}-notes.md`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}