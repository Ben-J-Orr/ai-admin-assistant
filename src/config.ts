// Organisation-specific settings.
// Everything brand- or tenant-specific lives here so the rest of the code stays generic.
// Edit these values to point the extension at your own group's sites.

export const SITE_CONFIG = {
  /** Brand name used in AI prompts, e.g. "Example Pub Co." */
  groupName: "Example Pub Co.",
  /** Default link used for email buttons */
  websiteUrl: "https://www.example.com/",
  /** Hostname of your Atreemo campaign editor */
  atreemoEditorHost: "atreemo.example.com",
  /** Fallback venue name when one can't be read from the page */
  defaultVenueName: "The Old Crown",
  /**
   * Standard confirmation text your booking system appends to guest messages.
   * It is stripped before messages are summarised. Leave empty to disable.
   */
  bookingBoilerplate: "",
} as const
