export interface ExtensionSettings {
  darkMode: boolean
  autoProcess: boolean
  keywordHighlighting: boolean
  notifications: boolean
  buttonPosition: "top-left" | "top-right" | "bottom-left" | "bottom-right"
  perPageSettings: boolean
  showParticles: boolean
  showBlur: boolean
}

export type SiteType = "reputation" | "bookings" | "messages" | "propcom" | "atreemo" | "wpevents" | "propellerevents" | "unknown"

export interface SiteConfig {
  type: SiteType
  name: string
  features: string[]
}
