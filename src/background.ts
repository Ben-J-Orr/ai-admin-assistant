// Background service worker for the Chrome extension

// Listen for extension icon click
chrome.action.onClicked.addListener((tab) => {
  if (tab.id) {
    chrome.tabs.sendMessage(tab.id, { action: "toggleOverlay" })
  }
})

// Handle installation
chrome.runtime.onInstalled.addListener(() => {
  console.log("[AI Admin Assistant] Extension installed")
})

// Listen for messages from content scripts
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === "getSettings") {
    chrome.storage.sync.get(["settings"], (result) => {
      sendResponse(result.settings || null)
    })
    return true // Indicates async response
  }
})
