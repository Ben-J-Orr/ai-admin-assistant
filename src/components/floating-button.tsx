"use client"

import { Sparkles, X } from "lucide-react"

interface FloatingButtonProps {
  onClick: () => void
  position: "top-left" | "top-right" | "bottom-left" | "bottom-right"
  isOverlayOpen?: boolean
}

export function FloatingButton({ onClick, position, isOverlayOpen = false }: FloatingButtonProps) {
  const positionClasses = {
    "top-left": "top-4 left-4",
    "top-right": "top-4 right-4",
    "bottom-left": "bottom-4 left-4",
    "bottom-right": "bottom-4 right-4",
  }

  return (
    <button
      onClick={onClick}
      style={{ pointerEvents: "auto" }}
      className={`fixed ${positionClasses[position]} z-[9999] h-12 w-12 rounded-full bg-primary text-primary-foreground shadow-lg hover:shadow-xl transition-all duration-200 hover:scale-110 flex items-center justify-center cursor-pointer animate-in fade-in duration-300`}
      title={isOverlayOpen ? "Close Extension Assistant" : "Open Extension Assistant"}
    >
      {isOverlayOpen ? (
        <X className="h-5 w-5" />
      ) : (
        <Sparkles className="h-5 w-5" />
      )}
    </button>
  )
}
