// The sign-in headline, filling its panel. A solid disc drifts over it, or follows the pointer,
// and the letters under it change colour.

import * as React from "react"
import { animate, motion, useAnimationFrame, useMotionTemplate, useMotionValue, useReducedMotion, useSpring } from "motion/react"
import { cn } from "@/lib/utils"

const LINES = ["See what", "attackers", "see."]
/** Where the disc rests, as parts of the panel. */
const REST = { x: 0.72, y: 0.52 }

export type LensState = "idle" | "wrong" | "busy"

function Headline() {
  return (
    <span className="absolute bottom-[5cqw] left-[5cqw] block text-[min(21cqw,25cqh)] leading-[0.92] font-extrabold tracking-[-0.055em]">
      {LINES.map((line) => (
        <span key={line} className="block whitespace-nowrap">
          {line}
        </span>
      ))}
    </span>
  )
}

export function LensHeadline({ state, className }: { state: LensState; className?: string }) {
  const still = useReducedMotion()
  const panel = React.useRef<HTMLDivElement>(null)
  const pointed = React.useRef(false)
  const x = useSpring(0, { stiffness: 90, damping: 20 })
  const y = useSpring(0, { stiffness: 90, damping: 20 })
  const r = useMotionValue(0)
  const clip = useMotionTemplate`circle(${r}px at ${x}px ${y}px)`

  React.useLayoutEffect(() => {
    const el = panel.current
    if (!el) return
    const place = () => {
      x.jump(el.clientWidth * REST.x)
      y.jump(el.clientHeight * REST.y)
    }
    place()
    const watch = new ResizeObserver(place)
    watch.observe(el)
    return () => watch.disconnect()
  }, [x, y])

  // Signing in fills the panel; otherwise it is a disc in proportion to the panel.
  React.useEffect(() => {
    const el = panel.current
    if (!el) return
    const size = state === "busy" ? Math.hypot(el.clientWidth, el.clientHeight) : Math.min(el.clientWidth * 0.19, el.clientHeight * 0.34)
    if (still) {
      r.set(size)
      return
    }
    const run = animate(r, size, { type: "spring", duration: state === "busy" ? 1.1 : 0.9, bounce: state === "busy" ? 0 : 0.25 })
    return () => run.stop()
  }, [state, still, r])

  // A slow wander across the words while nobody points at it.
  useAnimationFrame((t) => {
    const el = panel.current
    if (!el || still || pointed.current) return
    x.set(el.clientWidth * (0.5 + 0.33 * Math.cos(t / 3100)))
    y.set(el.clientHeight * (0.6 + 0.2 * Math.sin(t / 2300)))
  })

  return (
    <div
      ref={panel}
      onPointerMove={(e) => {
        if (e.pointerType !== "mouse") return
        const box = e.currentTarget.getBoundingClientRect()
        pointed.current = true
        x.set(e.clientX - box.left)
        y.set(e.clientY - box.top)
      }}
      onPointerLeave={() => (pointed.current = false)}
      className={cn("dark relative overflow-hidden bg-card text-[color-mix(in_oklab,var(--foreground)_13%,var(--card))] select-none [container-type:size]", className)}
    >
      <p className="sr-only">{LINES.join(" ")}</p>
      <div aria-hidden>
        <Headline />
        <motion.div
          style={{ clipPath: clip }}
          className={cn("absolute inset-0 transition-colors duration-300", state === "wrong" ? "bg-(--vivid-red) text-white" : "bg-primary text-primary-foreground")}
        >
          <Headline />
        </motion.div>
      </div>
    </div>
  )
}
