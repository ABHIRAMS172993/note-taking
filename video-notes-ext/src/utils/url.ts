/**
 * URL Utilities for generating video timestamp links
 */

export function getVideoTimestampUrl(videoId?: string, timestamp: number = 0, videoUrl?: string): string {
  const roundedSec = Math.max(0, Math.floor(timestamp));

  // If a direct URL is stored
  if (videoUrl && videoUrl.startsWith('http')) {
    try {
      const urlObj = new URL(videoUrl);
      if (urlObj.hostname.includes('youtube.com') || urlObj.hostname.includes('youtu.be')) {
        urlObj.searchParams.set('t', `${roundedSec}s`);
        return urlObj.toString();
      }
      urlObj.searchParams.set('t', `${roundedSec}`);
      return urlObj.toString();
    } catch {
      // Fallback
    }
  }

  // If videoId is a YouTube ID (typically 11 chars or alphanumeric)
  if (videoId && videoId !== 'unknown' && !videoId.startsWith('/')) {
    return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&t=${roundedSec}s`;
  }

  if (videoUrl) return videoUrl;
  return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId || '')}`;
}
