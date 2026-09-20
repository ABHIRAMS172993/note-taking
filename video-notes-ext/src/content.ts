function getVideoBoundingRect(): {
  x: number;
  y: number;
  width: number;
  height: number;
  devicePixelRatio: number;
} | null {
  const video = document.querySelector("video");
  if (!video) return null;

  const rect = video.getBoundingClientRect();
  return {
    x: rect.left,
    y: rect.top,
    width: rect.width,
    height: rect.height,
    devicePixelRatio: window.devicePixelRatio || 1,
  };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const video = document.querySelector("video");

  if (message.action === "GET_VIDEO_FRAME") {
    if (!video) {
      sendResponse({ error: "No video found" });
      return;
    }

    const timestamp = Math.floor(video.currentTime);

    // 1. Try direct canvas capture first (Fast, works on YouTube)
    try {
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth || video.clientWidth;
      canvas.height = video.videoHeight || video.clientHeight;
      const ctx = canvas.getContext("2d");
      ctx?.drawImage(video, 0, 0, canvas.width, canvas.height);

      const dataUrl = canvas.toDataURL("image/png");
      sendResponse({ dataUrl, timestamp });
    } catch {
      // 2. Fallback to background visible-tab capture (Udemy / DRM)
      const rect = getVideoBoundingRect();
      sendResponse({
        fallback: true,
        rect,
        timestamp,
      });
    }
    return true;
  }
});