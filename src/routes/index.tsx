import { createFileRoute } from "@tanstack/react-router";
import { ClientOnly } from "@tanstack/react-router";
import * as React from "react";

const GameUI = React.lazy(() =>
  import("@/components/game/GameUI").then((m) => ({ default: m.GameUI })),
);

const title = "Foundry Yard — Multiplayer Arena FPS";
const description =
  "Foundry Yard is a browser-based multiplayer arena FPS: server-authoritative gunplay, five weapons, team deathmatch and free-for-all rooms.";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Boot() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background">
      <p className="font-display tracking-widest text-muted-foreground">LOADING FOUNDRY YARD…</p>
    </div>
  );
}

function Index() {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <h1 className="sr-only">Foundry Yard — multiplayer arena FPS</h1>
      <ClientOnly fallback={<Boot />}>
        <React.Suspense fallback={<Boot />}>
          <GameUI />
        </React.Suspense>
      </ClientOnly>
    </main>
  );
}
