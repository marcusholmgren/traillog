import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
} from "react-router";

import type { Route } from "./+types/root";
// Self-hosted font: precached by the service worker, never blocks rendering offline.
import "@fontsource-variable/inter";
import "./app.css";
import "./leaflet-styles.css";
import {ApplicationLayout} from "~/application-layout";
import { PwaStatus } from "~/components/pwa-status";

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html
        lang="en"
        className="text-zinc-950 antialiased lg:bg-zinc-100 dark:bg-zinc-900 dark:text-white dark:lg:bg-zinc-950"
    >
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="manifest" href={`${import.meta.env.BASE_URL || "/"}manifest.webmanifest`} />
        <link rel="icon" type="image/png" href={`${import.meta.env.BASE_URL || "/"}traillog_icon.png`} />
        <link rel="apple-touch-icon" href={`${import.meta.env.BASE_URL || "/"}traillog_icon.png`} />
        <Meta />
        <Links />
      </head>
      <body>
        <ApplicationLayout>
          {children}
        </ApplicationLayout>
        <PwaStatus />
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  return <Outlet />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let message = "Oops!";
  let details = "An unexpected error occurred.";
  let stack: string | undefined;

  if (isRouteErrorResponse(error)) {
    message = error.status === 404 ? "404" : "Error";
    details =
      error.status === 404
        ? "The requested page could not be found."
        : error.statusText || details;
  } else if (import.meta.env.DEV && error && error instanceof Error) {
    details = error.message;
    stack = error.stack;
  }

  return (
    <main className="pt-16 p-4 container mx-auto">
      <h1>{message}</h1>
      <p>{details}</p>
      {stack && (
        <pre className="w-full p-4 overflow-x-auto">
          <code>{stack}</code>
        </pre>
      )}
    </main>
  );
}
