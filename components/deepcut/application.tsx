"use client";

import { useEffect, useState } from "react";
import type { CategoryMeta, GameResponse } from "@/lib/types";
import { AccountDialog, MyGames, myGamesLink } from "@/components/deepcut/account";
import type { Account, AccountStatusResponse } from "@/components/deepcut/account";
import { api } from "@/components/deepcut/api";
import { inviteLink, saveToken } from "@/components/deepcut/session";
import { HomeScreen } from "@/components/deepcut/home";
import { RoomPlaceholder, RoomScreen } from "@/components/deepcut/room";
import { BackLink, Brand, Busy, Notice } from "@/components/deepcut/ui";

function classifyRoom(code?: string | string[]): string | null {
  if (code === undefined) return null;
  return typeof code === "string" && /^[a-zA-Z0-9-]{1,64}$/.test(code) ? code : "";
}

function currentRoom() {
  const codes = new URLSearchParams(window.location.search).getAll("game");
  return classifyRoom(codes.length > 1 ? codes : codes[0]);
}

export function GameApplication({ initialGameCode, initialMyGames }: { initialGameCode?: string | string[]; initialMyGames: boolean }) {
  const [roomId, setRoomId] = useState(() => classifyRoom(initialGameCode));
  const [myGames, setMyGames] = useState(initialMyGames);
  const [rematch, setRematch] = useState<CategoryMeta | null>(null);
  const [created, setCreated] = useState<{ response: GameResponse; saved: boolean } | null>(null);
  const [account, setAccount] = useState<Account | null>();
  const [emailSignIn, setEmailSignIn] = useState(false);
  const [passwordSignIn, setPasswordSignIn] = useState(false);
  const [accountVersion, setAccountVersion] = useState(0);
  const [signInOpen, setSignInOpen] = useState(false);

  useEffect(() => {
    function readLocation() {
      setRoomId(currentRoom());
      const views = new URLSearchParams(window.location.search).getAll("view");
      setMyGames(views.length === 1 && views[0] === "my-games");
      setRematch(null);
    }
    readLocation();
    window.addEventListener("popstate", readLocation);
    return () => window.removeEventListener("popstate", readLocation);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let disposed = false;
    const timeout = window.setTimeout(() => controller.abort(), 5000);
    api<AccountStatusResponse>("/api/account", { signal: controller.signal }).then(({ account, emailSignIn, passwordSignIn }) => {
      if (!disposed) {
        setAccount(account);
        setEmailSignIn(emailSignIn === true);
        setPasswordSignIn(passwordSignIn === true);
      }
    }).catch(() => {
      if (!disposed) setAccount(null);
    }).finally(() => window.clearTimeout(timeout));
    return () => {
      disposed = true;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, []);

  function navigate(id: string | null) {
    const href = id ? inviteLink(id) : "/";
    if (window.location.pathname + window.location.search !== href) {
      window.history.pushState(null, "", href);
    }
    setRoomId(id);
    setMyGames(false);
    window.scrollTo({ top: 0 });
  }

  function goHome(category?: CategoryMeta) {
    setRematch(category ?? null);
    navigate(null);
  }

  function enterCreatedGame(response: GameResponse) {
    const saved = !response.token || saveToken(response.game.id, response.token);
    setCreated({ response, saved });
    navigate(response.game.id);
  }

  function changeAccount(next: Account | null) {
    setAccount(next);
    setCreated(null);
    setAccountVersion((version) => version + 1);
    setSignInOpen(false);
  }

  return (
    <>
      <a className="skip-link" href="#main-content">Skip to content</a>
      <Brand onHome={() => goHome()} accountControl={account
        ? <a className="button secondary account-link" href={myGamesLink} aria-current={roomId === null && myGames ? "page" : undefined}>My Games</a>
        : <button className="button secondary account-link" disabled={account === undefined} type="button" onClick={() => setSignInOpen(true)}>Sign in</button>}
      />
      {roomId === "" ? <RoomPlaceholder onHome={() => goHome()}><Notice>This game link is invalid. Check the room link and try again.</Notice></RoomPlaceholder>
        : roomId ? <RoomScreen key={`${roomId}:${accountVersion}`} roomId={roomId} initial={created?.response.game.id === roomId ? created : null}
          signedIn={account === undefined ? undefined : account !== null} onHome={goHome} />
        : !myGames ? <HomeScreen initial={rematch} onCreated={enterCreatedGame} />
        : account ? <MyGames account={account} emailSignIn={emailSignIn} passwordSignIn={passwordSignIn} onHome={() => goHome()}
          onAccountUpdated={setAccount} onSignOut={() => changeAccount(null)} />
        : <main id="main-content" className="shell account-screen"><BackLink onClick={() => goHome()} /><h1>My Games</h1>
          {account === undefined ? <Busy>Loading account…</Busy> : <p className="muted">Sign in to see your saved games.</p>}
        </main>}
      {signInOpen && <AccountDialog emailSignIn={emailSignIn} passwordSignIn={passwordSignIn} onClose={() => setSignInOpen(false)} onSignIn={changeAccount} />}
    </>
  );
}
