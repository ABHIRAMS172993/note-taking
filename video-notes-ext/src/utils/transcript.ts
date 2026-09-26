/**
 * Subtitle and Transcript fetching utility
 * Supports direct YouTube timedtext extraction by Video ID
 * as well as communicating with active browser tabs for HTML5 / proprietary players.
 */

export interface TranscriptSegment {
  start: number;
  formattedTime: string;
  text: string;
}

function formatDuration(seconds: number): string {
  if (isNaN(seconds) || seconds < 0) return "00:00";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);

  if (h > 0) {
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

function decodeHtml(html: string): string {
  const txt = document.createElement("textarea");
  txt.innerHTML = html;
  return txt.value;
}

/**
 * Parse YouTube TimedText XML (<text start="X"> or <p t="Ms">)
 */
export function parseTimedTextXml(xmlString: string): TranscriptSegment[] {
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlString, "text/xml");
  const segments: TranscriptSegment[] = [];

  // Check for standard <text start="X" dur="Y">
  const textNodes = xmlDoc.getElementsByTagName("text");
  if (textNodes.length > 0) {
    for (let i = 0; i < textNodes.length; i++) {
      const node = textNodes[i];
      const start = parseFloat(node.getAttribute("start") || "0");
      const rawText = node.textContent || "";
      const cleanText = decodeHtml(rawText.replace(/<[^>]+>/g, '')).trim();

      if (cleanText) {
        segments.push({
          start,
          formattedTime: formatDuration(start),
          text: cleanText,
        });
      }
    }
    if (segments.length > 0) return segments;
  }

  // Check for modern YouTube srv3 format: <p t="12340" d="4500">
  const pNodes = xmlDoc.getElementsByTagName("p");
  if (pNodes.length > 0) {
    for (let i = 0; i < pNodes.length; i++) {
      const node = pNodes[i];
      const tAttr = node.getAttribute("t") || node.getAttribute("start") || "0";
      const startMs = parseFloat(tAttr);
      const startSec = startMs > 1000 ? startMs / 1000 : startMs;
      const rawText = node.textContent || "";
      const cleanText = decodeHtml(rawText.replace(/<[^>]+>/g, '')).trim();

      if (cleanText && cleanText !== '\n') {
        segments.push({
          start: startSec,
          formattedTime: formatDuration(startSec),
          text: cleanText,
        });
      }
    }
  }

  return segments;
}

/**
 * Parse YouTube Json3 format if returned
 */
export function parseTimedTextJson3(jsonObj: any): TranscriptSegment[] {
  const segments: TranscriptSegment[] = [];
  if (!jsonObj || !Array.isArray(jsonObj.events)) return segments;

  for (const event of jsonObj.events) {
    if (!event.segs || !Array.isArray(event.segs)) continue;
    const startSec = (event.tStartMs || 0) / 1000;
    const text = event.segs.map((s: any) => s.utf8 || '').join('').trim();
    const cleanText = decodeHtml(text.replace(/<[^>]+>/g, '')).trim();

    if (cleanText && cleanText !== '\n') {
      segments.push({
        start: startSec,
        formattedTime: formatDuration(startSec),
        text: cleanText,
      });
    }
  }

  return segments;
}

/**
 * Fetch YouTube subtitles directly by YouTube Video ID
 */
export async function fetchYouTubeSubtitlesDirectly(videoId: string): Promise<TranscriptSegment[]> {
  if (!videoId || videoId.length < 5 || videoId.startsWith('/') || videoId === 'unknown') {
    return [];
  }

  try {
    // 1. Fetch YouTube watch page HTML
    const pageUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
    const pageRes = await fetch(pageUrl, {
      headers: {
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });

    if (!pageRes.ok) {
      console.warn(`YouTube page fetch returned status ${pageRes.status}`);
    }

    const html = await pageRes.text();

    // 2. Search for captionTracks JSON in page
    let captionTracks: any[] = [];
    const match = html.match(/"captionTracks":\s*(\[.*?\])/);
    if (match && match[1]) {
      try {
        const parsed = JSON.parse(match[1]);
        if (Array.isArray(parsed)) {
          captionTracks = parsed;
        }
      } catch {
        // ignore parse error
      }
    }

    // Also look for ytInitialPlayerResponse
    if (captionTracks.length === 0) {
      const playerMatch = html.match(/ytInitialPlayerResponse\s*=\s*({.+?});/);
      if (playerMatch && playerMatch[1]) {
        try {
          const playerJson = JSON.parse(playerMatch[1]);
          const tracks = playerJson?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
          if (Array.isArray(tracks)) {
            captionTracks = tracks;
          }
        } catch {
          // ignore
        }
      }
    }

    // 3. If caption tracks found, fetch preferred track
    if (captionTracks.length > 0) {
      const selectedTrack =
        captionTracks.find((t) => t.languageCode === 'en' || t.vssId?.includes('.en')) ||
        captionTracks.find((t) => !t.kind) ||
        captionTracks[0];

      if (selectedTrack && selectedTrack.baseUrl) {
        const trackRes = await fetch(selectedTrack.baseUrl);
        const trackText = await trackRes.text();

        // Check if XML or JSON3
        if (trackText.trim().startsWith('{')) {
          try {
            const parsedJson = JSON.parse(trackText);
            const segs = parseTimedTextJson3(parsedJson);
            if (segs.length > 0) return segs;
          } catch {
            // ignore
          }
        }

        const segments = parseTimedTextXml(trackText);
        if (segments.length > 0) {
          return segments;
        }
      }
    }

    // 4. Fallback: try timedtext direct endpoint
    const fallbackUrls = [
      `https://www.youtube.com/api/timedtext?v=${encodeURIComponent(videoId)}&lang=en`,
      `https://www.youtube.com/api/timedtext?v=${encodeURIComponent(videoId)}&lang=en&fmt=srv3`,
      `https://www.youtube.com/api/timedtext?v=${encodeURIComponent(videoId)}&lang=en-US`,
    ];

    for (const url of fallbackUrls) {
      try {
        const res = await fetch(url);
        if (res.ok) {
          const text = await res.text();
          if (text && text.includes('<text')) {
            const segs = parseTimedTextXml(text);
            if (segs.length > 0) return segs;
          }
        }
      } catch {
        // ignore
      }
    }
  } catch (err) {
    console.warn("Direct YouTube subtitle fetch failed:", err);
  }

  return [];
}

/**
 * Find the most relevant browser tab for a video and query its content script
 */
export async function fetchSubtitlesFromBrowserTab(videoId?: string): Promise<{ segments: TranscriptSegment[]; error?: string }> {
  if (typeof chrome === "undefined" || !chrome.tabs) {
    return { segments: [], error: "Chrome tabs API not available." };
  }

  // 1. Query all tabs to find one matching this video or any open video tab
  const allTabs = await chrome.tabs.query({});
  
  // Filter candidate tabs
  let targetTab: chrome.tabs.Tab | undefined;

  // A. Try finding tab whose URL contains the specific videoId
  if (videoId && videoId !== 'unknown') {
    targetTab = allTabs.find((t) => t.url && t.url.includes(videoId));
  }

  // B. Try finding an active tab in any window that is NOT the extension itself
  if (!targetTab) {
    targetTab = allTabs.find(
      (t) => t.active && t.url && !t.url.startsWith('chrome-extension://') && !t.url.startsWith('chrome://')
    );
  }

  // C. Try finding any open YouTube / video streaming tab
  if (!targetTab) {
    targetTab = allTabs.find(
      (t) => t.url && (t.url.includes('youtube.com/watch') || t.url.includes('coursera.org') || t.url.includes('udemy.com'))
    );
  }

  // D. Fallback to any non-extension tab
  if (!targetTab) {
    targetTab = allTabs.find(
      (t) => t.url && !t.url.startsWith('chrome-extension://') && !t.url.startsWith('chrome://')
    );
  }

  if (!targetTab || !targetTab.id) {
    return { segments: [], error: "No active video tab found in browser." };
  }

  // Send message to content script in the target tab
  let response: any = await new Promise((resolve) => {
    chrome.tabs.sendMessage(targetTab!.id!, { action: "GET_TRANSCRIPT" }, (res) => {
      const err = chrome.runtime.lastError;
      if (err || !res) {
        resolve({ segments: [], error: err?.message });
      } else {
        resolve(res);
      }
    });
  });

  // If content script was disconnected or not loaded, inject and retry
  if ((!response || response.error || !response.segments || response.segments.length === 0) && chrome.scripting) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: targetTab.id },
        files: ['content.js'],
      });

      response = await new Promise((resolve) => {
        chrome.tabs.sendMessage(targetTab!.id!, { action: "GET_TRANSCRIPT" }, (res) => {
          const retryErr = chrome.runtime.lastError;
          if (retryErr || !res) {
            resolve({ segments: [] });
          } else {
            resolve(res);
          }
        });
      });
    } catch {
      // ignore
    }
  }

  return response || { segments: [] };
}
