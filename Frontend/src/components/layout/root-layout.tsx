import * as React from "react"
import { Outlet } from "react-router"
import { AuthProvider } from "@/providers/auth-provider"

/** Root route element: auth needs the router's navigation hooks, so it lives inside it. */
export function RootLayout() {
  return (
    <AuthProvider>
      <Outlet />
    </AuthProvider>
  )
}

/** Centred column for the signed-out screens. */
export function AuthLayout() {
  React.useEffect(() => {
    document.title = "Sign in · Threatless Surface"
  }, [])

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <div className="w-full max-w-lg">
        <Outlet />
      </div>
    </div>
  )
}
