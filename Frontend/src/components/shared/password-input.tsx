import * as React from "react"
import { EyeIcon, EyeOffIcon, KeyRoundIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

// Without look-alikes (0 O 1 l I), since these get read out and retyped. 64 characters,
// so every random byte maps evenly.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789-_!@#$%"

function generatePassword(length = 16) {
  return Array.from(crypto.getRandomValues(new Uint8Array(length)), (n) => ALPHABET[n % ALPHABET.length]).join("")
}

/** Sets a new password: type one, or generate a strong one and show it. */
export function NewPasswordInput({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
  const [visible, setVisible] = React.useState(false)
  return (
    <div className="relative">
      <Input
        id={id}
        type={visible ? "text" : "password"}
        autoComplete="new-password"
        spellCheck={false}
        className="pr-18 font-mono"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <div className="absolute inset-y-0 right-1 flex items-center">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Generate a password"
          title="Generate"
          onClick={() => {
            onChange(generatePassword())
            setVisible(true)
          }}
        >
          <KeyRoundIcon />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={visible ? "Hide password" : "Show password"}
          title={visible ? "Hide" : "Show"}
          onClick={() => setVisible((v) => !v)}
        >
          {visible ? <EyeOffIcon /> : <EyeIcon />}
        </Button>
      </div>
    </div>
  )
}
