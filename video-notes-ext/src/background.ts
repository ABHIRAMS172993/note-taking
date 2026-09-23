// Enable side panel on extension icon click
if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((error) => console.error("SidePanel error:", error));
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.action === "CAPTURE_SCREENSHOT") {
    chrome.tabs.captureVisibleTab(
      message.windowId || null,
      { format: "jpeg", quality: 85 },
      (dataUrl) => {
        if (chrome.runtime.lastError) {
          console.error("Capture failed:", chrome.runtime.lastError.message);
          sendResponse({ screenshotUrl: "", error: chrome.runtime.lastError.message });
        } else {
          sendResponse({ screenshotUrl: dataUrl || "" });
        }
      }
    );
    return true; // Required for async sendResponse
  }
});