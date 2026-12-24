"use client";

import { useEffect, useState } from "react";
import type { CategoryMeta, GameResponse } from "@/lib/types";
import { saveToken } from "@/components/deepcut/session";
import { HomeScreen } from "@/components/deepcut/home";
import { RoomPlaceholder, RoomScreen } from "@/components/deepcut/room";
import { Brand, Notice } from "@/components/deepcut/ui";

function classifyRoom(code?: string | string[]): string | null {
  if (code === undefined) return null;
  return typeof code === "string" && /^[a-zA-Z0-9-]{1,64}$/.test(code) ? code : "";
}

function currentRoom() {
  const codes = new URLSearchParams(window.location.search).getAll("game");
  return classifyRoom(codes.length > 1 ? codes : codes[0]);
}

export function GameApplication({ initialGameCode }: { initialGameCode?: string | string[] }) {
  const [roomId, setRoomId] = useState(() => classifyRoom(initialGameCode));
  const [rematch, setRematch] = useState<CategoryMeta | null>(null);
  const [created, setCreated] = useState<{ response: GameResponse; saved: boolean } | null>(null);

  useEffect(() => {
    function readLocation() {
      setRoomId(currentRoom());
      setRematch(null);
    }
    readLocation();
    window.addEventListener("popstate", readLocation);
    return () => window.removeEventListener("popstate", readLocation);
  }, []);

  function navigate(id: string | null) {
    const url = new URL(window.location.pathname, window.location.origin);
    if (id) url.searchParams.set("game", id);
    if (window.location.pathname + window.location.search !== url.pathname + url.search) {
      window.history.pushState(null, "", url);
    }
    setRoomId(id);
    window.scrollTo({ top: 0 });
  }

  function goHome(category?: CategoryMeta) {
    setRematch(category ?? null);
    navigate(null);
  }

  function enterCreatedGame(response: GameResponse) {
    const saved = Boolean(response.token && saveToken(response.game.id, response.token));
    setCreated({ response, saved });
    navigate(response.game.id);
  }

  return (
    <>
      <a className="skip-link" href="#main-content">Skip to content</a>
      <Brand onHome={() => goHome()} />
      {roomId === null ? <HomeScreen initial={rematch} onCreated={enterCreatedGame} />
        : roomId === "" ? <RoomPlaceholder onHome={() => goHome()}><Notice>This game link is invalid. Check the room link and try again.</Notice></RoomPlaceholder>
        : <RoomScreen key={roomId} roomId={roomId} initial={created?.response.game.id === roomId ? created : null} onHome={goHome} />}
    </>
  );
}
