import React, { useState } from "react";

interface NoteFormProps {
  onSaveNote: (note: {
    text: string;
    image?: string;
    timestamp?: number;
  }) => void;
}

export const NoteForm: React.FC<NoteFormProps> = ({ onSaveNote }) => {
  const [text, setText] = useState("");
  const [imageData, setImageData] = useState<string | null>(null);
  const [timestamp, setTimestamp] = useState<number | undefined>(undefined);
  const [capturing, setCapturing] = useState(false);

  // 1. Capture snapshot from video (Direct or via Background Worker for DRM)
  const handleCaptureVideo = async () => {
    setCapturing(true);
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) {
        alert("No active tab found");
        setCapturing(false);
        return;
      }

      chrome.tabs.sendMessage(tab.id, { action: "GET_VIDEO_FRAME" }, async (response) => {
        const lastErr = chrome.runtime.lastError;
        if (lastErr) {
          console.warn("Tab message notice:", lastErr.message);
        }

        if (!response) {
          alert("Could not communicate with the video player. Try refreshing the video page.");
          setCapturing(false);
          return;
        }

        if (response.error) {
          alert(response.error);
          setCapturing(false);
          return;
        }

        // Direct capture succeeded (YouTube, HTML5)
        if (response.dataUrl) {
          setImageData(response.dataUrl);
          setTimestamp(response.timestamp);
          setCapturing(false);
          return;
        }

        // DRM / CORS Fallback (Udemy, Coursera, etc.)
        if (response.fallback && response.rect) {
          chrome.runtime.sendMessage(
            { action: "CAPTURE_AND_CROP", rect: response.rect },
            (cropRes) => {
              const bgErr = chrome.runtime.lastError;
              if (bgErr) {
                console.warn("Background crop notice:", bgErr.message);
              }
              if (cropRes?.dataUrl) {
                setImageData(cropRes.dataUrl);
                setTimestamp(response.timestamp);
              } else if (cropRes?.error) {
                alert(`Screen capture failed: ${cropRes.error}`);
              }
              setCapturing(false);
            }
          );
        }
      });
    } catch (err) {
      console.error(err);
      setCapturing(false);
    }
  };

  // 2. Upload an image from local disk
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      setImageData(reader.result as string);
    };
    reader.readAsDataURL(file);

    // Reset input value so the same file can be uploaded again if cleared
    e.target.value = "";
  };

  // 3. Save Note submission
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() && !imageData) return;

    onSaveNote({
      text: text.trim(),
      image: imageData || undefined,
      timestamp,
    });

    // Reset inputs
    setText("");
    setImageData(null);
    setTimestamp(undefined);
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3 p-3 border-b bg-white">
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Type your notes here..."
        className="w-full p-2 border border-gray-300 rounded text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 resize-none h-20"
      />

      {/* Preview captured / uploaded image */}
      {imageData && (
        <div className="relative w-full max-h-40 bg-gray-100 rounded border overflow-hidden flex items-center justify-center">
          <img
            src={imageData}
            alt="Preview"
            className="w-full h-auto max-h-40 object-contain"
          />
          <button
            type="button"
            onClick={() => {
              setImageData(null);
              setTimestamp(undefined);
            }}
            className="absolute top-1 right-1 bg-black/70 hover:bg-black text-white rounded-full w-5 h-5 flex items-center justify-center text-[10px]"
            title="Remove image"
          >
            ✕
          </button>
        </div>
      )}

      {/* Action Buttons */}
      <div className="flex items-center justify-between gap-2 pt-1">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleCaptureVideo}
            disabled={capturing}
            className="px-2.5 py-1 text-xs border border-gray-300 rounded hover:bg-gray-50 text-gray-700 disabled:opacity-50"
          >
            {capturing ? "Capturing..." : "📷 Capture Video"}
          </button>

          <label className="cursor-pointer px-2.5 py-1 text-xs border border-gray-300 rounded hover:bg-gray-50 text-gray-700">
            📁 Upload
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handleFileUpload}
            />
          </label>
        </div>

        <button
          type="submit"
          disabled={!text.trim() && !imageData}
          className="px-3 py-1 text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white rounded disabled:opacity-50 transition-colors"
        >
          Save
        </button>
      </div>
    </form>
  );
};