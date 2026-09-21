import { type VideoNote } from "../db";

export function exportNotesToMarkdown(notes: VideoNote[], videoUrl: string) {
  if (notes.length === 0) {
    alert("No notes to export!");
    return;
  }

  const hostname = new URL(videoUrl).hostname;
  let markdown = `# Video Notes & Snapshots\n`;
  markdown += `* **Source:** [${videoUrl}](${videoUrl})\n`;
  markdown += `* **Exported on:** ${new Date().toLocaleString()}\n\n`;
  markdown += `---\n\n`;

  notes.forEach((note, index) => {
    const mins = Math.floor(note.timestamp / 60);
    const secs = note.timestamp % 60;
    const timeFormatted = `${mins}:${secs < 10 ? "0" : ""}${secs}`;

    markdown += `### Note ${index + 1} — ⏱ \`${timeFormatted}\`\n\n`;
    
    if (note.text) {
      markdown += `${note.text}\n\n`;
    }

    if (note.image) {
      // Embed base64 image or markdown image link
      markdown += `![Screenshot at ${timeFormatted}](${note.image})\n\n`;
    }

    markdown += `---\n\n`;
  });

  // Create a downloadable blob and trigger click
  const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  
  link.href = url;
  link.download = `video-notes-${hostname}-${Date.now()}.md`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}