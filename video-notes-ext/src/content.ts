function findMainVideo(): HTMLVideoElement | null {
  // YouTube main video
  const ytVideo = document.querySelector("video.html5-main-video, .html5-video-player video") as HTMLVideoElement;
  if (ytVideo) return ytVideo;

  // General video elements - pick one that is currently playing or loaded
  const videos = Array.from(document.querySelectorAll("video")) as HTMLVideoElement[];
  if (videos.length === 0) return null;

  const playingVideo = videos.find((v) => !v.paused && v.currentTime > 0);
  if (playingVideo) return playingVideo;

  const loadedVideo = videos.find((v) => v.readyState >= 1 && (v.videoWidth > 0 || v.duration > 0));
  if (loadedVideo) return loadedVideo;

  return videos[0];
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

// Extract subtitles/captions from YouTube or HTML5 video
async function extractSubtitles(): Promise<{ segments: { start: number; formattedTime: string; text: string }[]; error?: string }> {
  try {
    // 1. Check YouTube caption tracks via ytInitialPlayerResponse or page scripts
    const ytTracks: any[] = [];
    
    // Check if player or global ytInitialPlayerResponse has captions
    const scripts = document.querySelectorAll('script');
    for (const script of Array.from(scripts)) {
      if (script.textContent && script.textContent.includes('captionTracks')) {
        try {
          const match = script.textContent.match(/"captionTracks":\s*(\[.*?\])/);
          if (match && match[1]) {
            const parsed = JSON.parse(match[1]);
            if (Array.isArray(parsed)) {
              ytTracks.push(...parsed);
            }
          }
        } catch {
          // ignore json parse error
        }
      }
    }

    // Pick preferred English track or first available track
    if (ytTracks.length > 0) {
      const selectedTrack = ytTracks.find((t) => t.languageCode === 'en' || t.vssId?.includes('.en')) || ytTracks[0];
      if (selectedTrack && selectedTrack.baseUrl) {
        try {
          const res = await fetch(selectedTrack.baseUrl);
          const text = await res.text();

          // Parse XML format: <text start="1.2"> or <p t="1200">
          const parser = new DOMParser();
          const xmlDoc = parser.parseFromString(text, "text/xml");
          const textNodes = xmlDoc.getElementsByTagName("text");
          const pNodes = xmlDoc.getElementsByTagName("p");
          
          if (textNodes.length > 0) {
            const segments: { start: number; formattedTime: string; text: string }[] = [];
            for (let i = 0; i < textNodes.length; i++) {
              const node = textNodes[i];
              const start = parseFloat(node.getAttribute("start") || "0");
              const content = decodeHtml(node.textContent || "").trim();
              if (content) {
                segments.push({
                  start,
                  formattedTime: formatDuration(start),
                  text: content
                });
              }
            }
            if (segments.length > 0) {
              return { segments };
            }
          }

          if (pNodes.length > 0) {
            const segments: { start: number; formattedTime: string; text: string }[] = [];
            for (let i = 0; i < pNodes.length; i++) {
              const node = pNodes[i];
              const tAttr = node.getAttribute("t") || node.getAttribute("start") || "0";
              const startMs = parseFloat(tAttr);
              const startSec = startMs > 1000 ? startMs / 1000 : startMs;
              const content = decodeHtml(node.textContent || "").trim();
              if (content) {
                segments.push({
                  start: startSec,
                  formattedTime: formatDuration(startSec),
                  text: content
                });
              }
            }
            if (segments.length > 0) {
              return { segments };
            }
          }
        } catch (fetchErr) {
          console.warn("YouTube caption fetch error:", fetchErr);
        }
      }
    }

    // 2. Check open YouTube transcript panel in the DOM
    const ytSegmentEls = document.querySelectorAll('ytd-transcript-segment-renderer');
    if (ytSegmentEls.length > 0) {
      const segments: { start: number; formattedTime: string; text: string }[] = [];
      ytSegmentEls.forEach((el) => {
        const timeEl = el.querySelector('.segment-timestamp') as HTMLElement;
        const textEl = el.querySelector('.segment-text') as HTMLElement;
        const timeStr = timeEl ? timeEl.innerText.trim() : "00:00";
        const content = textEl ? textEl.innerText.trim() : "";

        // Parse timeStr MM:SS or HH:MM:SS to seconds
        const parts = timeStr.split(':').map(Number);
        let secs = 0;
        if (parts.length === 2) secs = parts[0] * 60 + parts[1];
        else if (parts.length === 3) secs = parts[0] * 3600 + parts[1] * 60 + parts[2];

        if (content) {
          segments.push({
            start: secs,
            formattedTime: timeStr,
            text: content
          });
        }
      });
      if (segments.length > 0) {
        return { segments };
      }
    }

    // 3. Check HTML5 video text tracks
    const video = findMainVideo();
    if (video && video.textTracks && video.textTracks.length > 0) {
      const segments: { start: number; formattedTime: string; text: string }[] = [];
      for (let i = 0; i < video.textTracks.length; i++) {
        const track = video.textTracks[i];
        if (track.cues && track.cues.length > 0) {
          for (let j = 0; j < track.cues.length; j++) {
            const cue = track.cues[j] as VTTCue;
            if (cue && cue.text) {
              segments.push({
                start: cue.startTime,
                formattedTime: formatDuration(cue.startTime),
                text: decodeHtml(cue.text.replace(/<[^>]+>/g, '')).trim()
              });
            }
          }
          if (segments.length > 0) break;
        }
      }
      if (segments.length > 0) {
        return { segments };
      }
    }

    return {
      segments: [],
      error: "No closed captions or subtitles found for this video. Enable CC on the video player if available."
    };
  } catch (err: any) {
    return { segments: [], error: err?.message || "Failed to extract subtitles" };
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.action === "GET_VIDEO_INFO") {
    const video = findMainVideo();
    const currentTime = video ? video.currentTime : 0;
    const formattedTime = formatDuration(currentTime);

    // Robust selectors for YouTube / standard video platforms
    const channelEl = document.querySelector(
      'ytd-channel-name yt-formatted-string a, #channel-name yt-formatted-string, ytd-video-owner-renderer #upload-info #channel-name a, [class*="instructor-name"], [class*="channel"]'
    ) as HTMLElement;
    const titleEl = document.querySelector(
      'h1.ytd-watch-metadata yt-formatted-string, h1.title.ytd-video-primary-info-renderer, [class*="video-title"], [data-purpose="lead-title"]'
    ) as HTMLElement;

    let channelTitle = channelEl ? channelEl.innerText.trim() : "";
    let videoTitle = titleEl ? titleEl.innerText.trim() : "";

    if (!videoTitle) {
      videoTitle = document.title.replace(' - YouTube', '').replace(' | Coursera', '').replace(' | Udemy', '').trim() || "Video";
    }
    if (!channelTitle) {
      const url = window.location.hostname;
      if (url.includes('youtube')) channelTitle = "YouTube";
      else if (url.includes('udemy')) channelTitle = "Udemy";
      else if (url.includes('coursera')) channelTitle = "Coursera";
      else channelTitle = window.location.hostname.replace('www.', '');
    }

    const videoId = new URLSearchParams(window.location.search).get('v') || window.location.pathname;

    // Capture direct video frame via HTML5 Canvas
    let screenshotUrl = "";
    let rect = null;

    if (video) {
      try {
        const clientRect = video.getBoundingClientRect();
        rect = {
          x: clientRect.x,
          y: clientRect.y,
          width: clientRect.width,
          height: clientRect.height,
          devicePixelRatio: window.devicePixelRatio || 1
        };

        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth || (clientRect.width > 0 ? clientRect.width : 1280);
        canvas.height = video.videoHeight || (clientRect.height > 0 ? clientRect.height : 720);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          screenshotUrl = canvas.toDataURL('image/jpeg', 0.85);
        }
      } catch (err) {
        console.warn("Direct canvas capture failed (likely CORS/tainted canvas), will use visibleTab fallback:", err);
      }
    }

    sendResponse({
      currentTime,
      formattedTime,
      videoTitle,
      channelTitle,
      videoId,
      videoUrl: window.location.href,
      screenshotUrl,
      rect,
      hasVideo: !!video
    });
    return true;
  }

  if (message.action === "GET_TRANSCRIPT") {
    extractSubtitles().then((res) => {
      sendResponse(res);
    });
    return true;
  }

  if (message.action === "SEEK_TO_TIME") {
    const video = findMainVideo();
    if (video && typeof message.time === "number") {
      video.currentTime = message.time;
      video.play().catch(() => {});
      sendResponse({ success: true });
    } else {
      sendResponse({ success: false, error: "No video found" });
    }
    return true;
  }
});