import React from "react"
import ReactDOM from "react-dom/client"
import { Sparkles } from "lucide-react"
import "./globals.css"

function Popup() {
  const toggleOverlay = () => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]?.id) {
        chrome.tabs.sendMessage(tabs[0].id, { action: "toggleOverlay" })
        window.close()
      }
    })
  }

  return (
    <div className="w-64 bg-background p-4">
      <div className="mb-4 flex items-center gap-2">
        <Sparkles className="h-5 w-5 text-primary" />
        <h1 className="text-lg font-semibold text-foreground">AI Admin Assistant</h1>
      </div>
      <button
        onClick={toggleOverlay}
        className="w-full rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
      >
        Toggle Overlay
      </button>
    </div>
  )
}

const root = ReactDOM.createRoot(document.getElementById("root")!)
root.render(
  <React.StrictMode>
    <Popup />
  </React.StrictMode>,
)
