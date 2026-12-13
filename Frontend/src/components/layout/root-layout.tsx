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

/** The signed-out screens fill the window themselves. */
export function AuthLayout() {
  React.useEffect(() => {
    document.title = "Sign in · Threatless Surface"
  }, [])

  return <Outlet />
}
