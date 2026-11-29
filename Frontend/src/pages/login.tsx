import * as React from "react";
import { useNavigate } from "react-router";
import { Wordmark } from "@/components/layout/wordmark";
import { useAuth } from "@/providers/auth-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { BookOpenIcon } from "lucide-react";
import { GithubIcon } from "@/components/icons/github-icon";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { LoaderIcon, AlertCircleIcon, HeartIcon } from "lucide-react";
import { toast } from "sonner";

export default function LoginPage() {
  const navigate = useNavigate();
  const { login, isLoading: authLoading, isAuthenticated } = useAuth();
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!authLoading && isAuthenticated) {
      navigate("/", { replace: true });
    }
  }, [authLoading, isAuthenticated, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!email.trim()) {
      setError("Email is required");
      return;
    }

    if (!password.trim()) {
      setError("Password is required");
      return;
    }

    setIsSubmitting(true);

    try {
      await login(email, password);
      toast.success("Welcome back!", {
        description: "You have been signed in successfully.",
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setIsSubmitting(false);
    }
  };

  const isLoading = isSubmitting || authLoading;

  if (authLoading || isAuthenticated) {
    return (
      <div className="flex items-center justify-center py-12 text-muted-foreground">
        <LoaderIcon className="mr-2 size-4 animate-spin" />
        <span>Redirecting...</span>
      </div>
    );
  }

  return (
    <>
    <Card className="w-full shadow-lg">
      <CardHeader className="space-y-1 text-center">
        <div className="mx-auto mb-6 flex items-center justify-center">
          <Wordmark className="w-44" />
        </div>
        <CardTitle className="text-2xl">Welcome back</CardTitle>
        <CardDescription>
          Sign in to your Tango Dashboard
        </CardDescription>
      </CardHeader>

      <form onSubmit={handleSubmit}>
        <CardContent className="space-y-4">
          {error && (
            <div className="flex items-center gap-2 rounded-control bg-destructive-soft p-3 text-sm text-destructive">
              <AlertCircleIcon className="size-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              placeholder="you@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={isLoading}
              autoComplete="email"
              autoFocus
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              placeholder="Enter your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={isLoading}
              autoComplete="current-password"
            />
          </div>

        </CardContent>

        <CardFooter className="flex flex-col gap-4 mt-4">
          <Button type="submit" className="w-full" disabled={isLoading}>
            {isLoading ? (
              <>
                <LoaderIcon className="mr-2 size-4 animate-spin" />
                Signing in...
              </>
            ) : (
              "Sign in"
            )}
          </Button>
          <div className="flex items-center justify-center gap-3">
            <ThemeToggle variant="outline" size="sm" className="rounded-full px-3" ariaLabel="Toggle theme" label="Theme" />
            <Button variant="outline" size="sm" className="rounded-full px-3 gap-2" aria-label="Open documentation" asChild>
              <a href="https://docs.tango.org/" target="_blank" rel="noopener noreferrer">
                <BookOpenIcon className="size-4" />
                <span className="text-xs">Docs</span>
              </a>
            </Button>
            <Button variant="outline" size="sm" className="rounded-full px-3 gap-2" aria-label="Open GitHub repository" asChild>
              <a href="https://github.com/ThreatlessHQ/tango" target="_blank" rel="noopener noreferrer">
                <GithubIcon className="size-4" />
                <span className="text-xs">GitHub</span>
              </a>
            </Button>
          </div>
        </CardFooter>
      </form>
    </Card>
    <p className="mt-4 text-center text-xs text-muted-foreground">
      <code className="rounded-control bg-muted px-2 py-1 font-mono">
        Crafted with{" "}
        <HeartIcon className="size-3 text-destructive inline-block align-middle" aria-label="love" />{" "}
        by{" "}
        <a
          href="http://twitter.com/0xAb1d"
          target="_blank"
          rel="noopener noreferrer"
          className="text-primary no-underline hover:underline"
        >
          @0xAb1d
        </a>
      </code>
    </p>
    </>
  );
}
