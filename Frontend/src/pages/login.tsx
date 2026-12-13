import * as React from "react"
import { useNavigate } from "react-router"
import { ArrowRightIcon, CircleAlertIcon, EyeIcon, EyeOffIcon } from "lucide-react"
import { LensHeadline } from "@/components/auth/lens-headline"
import { ThemeToggle } from "@/components/layout/theme-toggle"
import { Wordmark } from "@/components/layout/wordmark"
import { Message } from "@/components/modals/launch-parts"
import { LoadingLine } from "@/components/shared/page-load"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { readableError } from "@/lib/api/errors"
import { useAuth } from "@/providers/auth-provider"

const LINKS = [
  { label: "Docs", href: "https://docs.tango.org/" },
  { label: "GitHub", href: "https://github.com/ThreatlessHQ/tango" },
  { label: "By @0xAb1d", href: "https://twitter.com/0xAb1d" },
]

const INPUT = "h-13 px-4 text-base md:text-base"

/** A label with its problem beside it, so a message never moves the form. */
function FieldLabel({ id, problem, children }: { id: string; problem?: string; children: string }) {
  return (
    <div className="mb-2 flex h-5 items-center justify-between gap-4">
      <Label htmlFor={id} className="shrink-0 text-[13px]">
        {children}
      </Label>
      {problem && (
        <Message id={`${id}-problem`} icon={CircleAlertIcon} tone="text-negative" alert>
          {problem}
        </Message>
      )}
    </div>
  )
}

export default function LoginPage() {
  const navigate = useNavigate()
  const { login, isLoading, isAuthenticated } = useAuth()
  const [email, setEmail] = React.useState("")
  const [password, setPassword] = React.useState("")
  const [visible, setVisible] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [problem, setProblem] = React.useState<{ email?: string; password?: string; server?: string }>({})
  const emailField = React.useRef<HTMLInputElement>(null)
  const passwordField = React.useRef<HTMLInputElement>(null)

  React.useEffect(() => {
    if (!isLoading && isAuthenticated) navigate("/", { replace: true })
  }, [isLoading, isAuthenticated, navigate])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    const missing = {
      ...(email.trim() ? {} : { email: "Enter your email" }),
      ...(password.trim() ? {} : { password: "Enter your password" }),
    }
    setProblem(missing)
    if (missing.email) return emailField.current?.focus()
    if (missing.password) return passwordField.current?.focus()
    setBusy(true)
    try {
      await login(email, password)
    } catch (err) {
      setProblem({ server: (err instanceof Error && readableError(err.message)) || "Could not sign you in" })
    } finally {
      setBusy(false)
    }
  }

  // While a saved session is checked.
  if (!busy && (isLoading || isAuthenticated)) return <LoadingLine />

  return (
    <div className="grid min-h-dvh grid-rows-[auto_1fr] bg-background lg:grid-cols-[minmax(0,1.35fr)_minmax(27rem,1fr)] lg:grid-rows-1">
      <div className="relative">
        <LensHeadline state={busy ? "busy" : Object.keys(problem).length ? "wrong" : "idle"} className="h-64 sm:h-96 lg:h-full" />
        <Wordmark onDark className="pointer-events-none absolute mix-blend-lighten top-6 left-6 w-36 lg:top-10 lg:left-10 lg:w-44" />
      </div>

      <main className="flex flex-col px-6 py-8 sm:px-12 lg:py-10">
        <ThemeToggle className="self-end" />
        <form onSubmit={submit} noValidate className="mx-auto my-auto w-full max-w-sm py-8">
          <h1 className="text-4xl font-bold tracking-tight text-foreground">Sign in</h1>
          <div className="mt-9">
            <FieldLabel id="email" problem={problem.email}>
              Email
            </FieldLabel>
            <Input
              ref={emailField}
              id="email"
              type="email"
              autoFocus
              autoComplete="email"
              placeholder="you@company.com"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value)
                setProblem({})
              }}
              disabled={busy}
              aria-invalid={!!problem.email || !!problem.server}
              aria-describedby={problem.email ? "email-problem" : undefined}
              className={INPUT}
            />
          </div>
          <div className="mt-5">
            <FieldLabel id="password" problem={problem.password}>
              Password
            </FieldLabel>
            <div className="relative">
              <Input
                ref={passwordField}
                id="password"
                type={visible ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value)
                  setProblem({})
                }}
                disabled={busy}
                aria-invalid={!!problem.password || !!problem.server}
                aria-describedby={problem.password ? "password-problem" : undefined}
                className={`${INPUT} pr-13`}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground"
                aria-label={visible ? "Hide password" : "Show password"}
                onClick={() => setVisible((v) => !v)}
              >
                {visible ? <EyeOffIcon /> : <EyeIcon />}
              </Button>
            </div>
          </div>
          {/* Room for what the server says, kept so the button never moves. */}
          <div className="flex h-10 items-center">
            {problem.server && (
              <Message icon={CircleAlertIcon} tone="text-negative" alert>
                {problem.server}
              </Message>
            )}
          </div>
          <Button type="submit" disabled={busy} className="h-13 w-full text-base font-semibold">
            {busy ? "Signing in..." : <>Sign in <ArrowRightIcon /></>}
          </Button>
        </form>
        <nav aria-label="More" className="mx-auto flex w-full max-w-sm gap-6 text-xs text-muted-foreground">
          {LINKS.map((l) => (
            <a key={l.label} href={l.href} target="_blank" rel="noopener noreferrer" className="transition-colors hover:text-foreground">
              {l.label}
            </a>
          ))}
        </nav>
      </main>
    </div>
  )
}
