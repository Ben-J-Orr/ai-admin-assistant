import React, { useState, useEffect } from "react"
import ReactDOM from "react-dom/client"
import { Overlay } from "./components/overlay"
import "./globals.css"

function OverlayFrame() {
  const [isOpen, setIsOpen] = useState(false)

  useEffect(() => {
    // Listen for toggle messages from parent frame
    const handleMessage = (event: MessageEvent) => {
      if (event.data.type === "toggleOverlay") {
        setIsOpen((prev) => !prev)
      }
    }
    window.addEventListener("message", handleMessage)

    return () => window.removeEventListener("message", handleMessage)
  }, [])

  // Notify parent frame about overlay state for pointer-events
  useEffect(() => {
    window.parent.postMessage({ type: "smart-assistant-overlay-state", isOpen }, "*")
  }, [isOpen])

  const handleToggle = () => {
    setIsOpen((prev) => !prev)
  }

  const handleClose = () => {
    setIsOpen(false)
  }

  return (
    <Overlay
      isOpen={isOpen}
      onToggle={handleToggle}
      onClose={handleClose}
      hideFloatingButton={true}
    />
  )
}

// Render the overlay
const container = document.getElementById("overlay-root")
if (container) {
  const root = ReactDOM.createRoot(container)
  root.render(
    <React.StrictMode>
      <OverlayFrame />
    </React.StrictMode>
  )
}
