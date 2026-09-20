interface CropRequest {
  action: "CAPTURE_AND_CROP";
  rect: {
    x: number;
    y: number;
    width: number;
    height: number;
    devicePixelRatio: number;
  };
}

chrome.runtime.onMessage.addListener((message: CropRequest, _sender, sendResponse) => {
  if (message.action === "CAPTURE_AND_CROP") {
    captureAndCrop(message.rect).then(sendResponse).catch((err) => {
      console.error(err);
      sendResponse({ error: err.message });
    });
    return true; // Keep channel open for async promise
  }
});

async function captureAndCrop(rect: CropRequest["rect"]): Promise<{ dataUrl: string }> {
  // 1. Capture the entire visible viewport
  const rawDataUrl = await chrome.tabs.captureVisibleTab({ format: "png" });

  // 2. Fetch the raw screenshot as an ImageBitmap
  const response = await fetch(rawDataUrl);
  const blob = await response.blob();
  const bitmap = await createImageBitmap(blob);

  // 3. Adjust for display scaling (Retina / high-DPI screens)
  const dpr = rect.devicePixelRatio || 1;
  const cropX = Math.round(rect.x * dpr);
  const cropY = Math.round(rect.y * dpr);
  const cropWidth = Math.round(rect.width * dpr);
  const cropHeight = Math.round(rect.height * dpr);

  // 4. Create an OffscreenCanvas matched to the cropped dimensions
  const offscreen = new OffscreenCanvas(cropWidth, cropHeight);
  const ctx = offscreen.getContext("2d");

  if (!ctx) throw new Error("Could not initialize 2D context");

  // Draw only the sliced video frame
  ctx.drawImage(
    bitmap,
    cropX,
    cropY,
    cropWidth,
    cropHeight,
    0,
    0,
    cropWidth,
    cropHeight
  );

  // 5. Convert cropped canvas to Data URL
  const croppedBlob = await offscreen.convertToBlob({ type: "image/png" });
  const dataUrl = await blobToDataUrl(croppedBlob);

  return { dataUrl };
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}