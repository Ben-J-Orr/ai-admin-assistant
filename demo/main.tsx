// Demo entry: the real overlay UI over a fictional host page, with mocked Chrome APIs and AI.
import "./mock-chrome"
import "./mock-host"
import { useState } from "react"
import ReactDOM from "react-dom/client"
import { Overlay } from "@/src/components/overlay"
import "@/src/globals.css"
import { HostPage } from "./host-page"
import { demoSite } from "./mock-host"

function Demo() {
  const [open, setOpen] = useState(new URLSearchParams(location.search).get("open") === "1")
  return (
    <>
      <HostPage site={demoSite} />
      <Overlay isOpen={open} onToggle={() => setOpen(true)} onClose={() => setOpen(false)} />
    </>
  )
}

ReactDOM.createRoot(document.getElementById("root")!).render(<Demo />)
