// Shows the report file itself, as tall as it needs to be.

import * as React from "react"

export function ReportDocument({ html, title }: { html: string; title: string }) {
  const frame = React.useRef<HTMLIFrameElement>(null)
  const observer = React.useRef<ResizeObserver>(null)
  const [height, setHeight] = React.useState(900)

  const onLoad = () => {
    const body = frame.current?.contentDocument?.body
    if (!body) return
    observer.current?.disconnect()
    observer.current = new ResizeObserver(() => setHeight(body.offsetHeight))
    observer.current.observe(body)
  }
  React.useEffect(() => () => observer.current?.disconnect(), [])

  return (
    // Same origin so it can be measured. No scripts run inside it.
    <iframe
      ref={frame}
      title={title}
      // Links inside the report point at its own sections, not at this page.
      srcDoc={html.replace("<head>", '<head><base href="about:srcdoc">')}
      sandbox="allow-same-origin"
      scrolling="no"
      onLoad={onLoad}
      style={{ height }}
      className="block w-full rounded-xl border bg-background"
    />
  )
}
