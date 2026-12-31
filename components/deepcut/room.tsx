"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import {
  ArrowRight, Check, Circle, Copy, Flag, Gavel, Link2, Play, Radio, RotateCcw,
  Search, Trophy, UserPlus, UsersRound, X,
} from "lucide-react";
import type { CategoryMeta, DirectoryPlayer, GameAction, GameResponse, Guess, Player, PublicGame, You } from "@/lib/types";
import { api, ApiError, errorMessage, requestId } from "./api";
import { clearPendingJoin, inviteLink, readPendingJoin, readToken, rememberPendingJoin, saveJoinedToken } from "./session";
import type { PendingJoin } from "./session";
import { BackLink, Busy, Notice, number, SourceDetails } from "./ui";

type Connection = "connecting" | "live" | "reconnecting";
type InitialRoom = { response: GameResponse; saved: boolean };
type Pending = GameAction["type"] | "join" | null;
type ActionInput = Omit<GameAction, "expectedRevision" | "requestId">;

export function RoomScreen({ roomId, initial, signedIn, onHome }: {
  roomId: string;
  initial: InitialRoom | null;
  signedIn?: boolean;
  onHome: (category?: CategoryMeta) => void;
}) {
  const [current, setCurrent] = useState<GameResponse | null>(initial?.response ?? null);
  const latest = useRef<GameResponse | null>(initial?.response ?? null);
  const token = useRef<string | null>(initial?.response.token ?? null);
  const [storageSaved, setStorageSaved] = useState(initial?.saved ?? true);
  const [connection, setConnection] = useState<Connection>(initial ? "live" : "connecting");
  const [fatal, setFatal] = useState("");
  const [problem, setProblem] = useState("");
  const [pending, setPending] = useState<Pending>(null);
  const [joinRecovery, setJoinRecovery] = useState<PendingJoin | null>(null);
  const [joinRejected, setJoinRejected] = useState(false);
  const busy = useRef(false);
  const lastRead = useRef(initial ? Date.now() : 0);
  const roomPath = `/api/games/${encodeURIComponent(roomId)}`;

  const accept = useCallback((response: GameResponse) => {
    if (latest.current && latest.current.game.revision > response.game.revision) return;
    latest.current = response;
    setCurrent(response);
  }, []);

  useEffect(() => {
    if (!initial) {
      const storage = readToken(roomId);
      token.current = storage.token;
      setStorageSaved(storage.saved);
      setJoinRecovery(readPendingJoin(roomId));
    }
    let disposed = false;
    let pollTimer: number | undefined;
    let active: AbortController | null = null;

    function schedule() {
      window.clearTimeout(pollTimer);
      if (!disposed && !document.hidden) pollTimer = window.setTimeout(tick, 1000);
    }

    async function tick() {
      if (disposed || document.hidden || active) return;
      const controller = new AbortController();
      active = controller;
      const sentToken = token.current;
      let timedOut = false;
      const deadline = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, 3500);
      try {
        const response = await api<GameResponse>(roomPath, { token: sentToken, signal: controller.signal });
        if (disposed || sentToken !== token.current) return;
        if (response.you && !sentToken) setStorageSaved(true);
        accept(response);
        lastRead.current = Date.now();
        setFatal("");
        setConnection("live");
      } catch (error) {
        if (disposed || sentToken !== token.current || (controller.signal.aborted && !timedOut)) return;
        if (error instanceof ApiError && error.status === 404) {
          setFatal("We couldn’t find this game. Check the invite link.");
          disposed = true;
          return;
        }
        setConnection("reconnecting");
      } finally {
        window.clearTimeout(deadline);
        active = null;
        schedule();
      }
    }

    function visibility() {
      if (disposed) return;
      window.clearTimeout(pollTimer);
      if (document.hidden) {
        active?.abort();
      } else {
        setConnection(latest.current ? "reconnecting" : "connecting");
        if (!active) void tick();
      }
    }

    function offline() {
      if (!disposed) setConnection("reconnecting");
    }

    void tick();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("online", visibility);
    window.addEventListener("offline", offline);
    return () => {
      disposed = true;
      window.clearTimeout(pollTimer);
      active?.abort();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("online", visibility);
      window.removeEventListener("offline", offline);
    };
  }, [accept, initial, roomId, roomPath]);

  function canWrite() {
    if (busy.current) return false;
    if (connection !== "live" || Date.now() - lastRead.current > 4500) {
      setConnection("reconnecting");
      setProblem("The room is reconnecting. Wait for the live status and try again.");
      return false;
    }
    return true;
  }

  function reportFailure(error: unknown, fallback: string) {
    if (error instanceof ApiError && error.game && latest.current) {
      accept({ game: error.game, you: latest.current.you });
    }
    if (!(error instanceof ApiError) || error.status >= 500) setConnection("reconnecting");
    setProblem(errorMessage(error, fallback));
  }

  async function join(name: string) {
    if (signedIn === undefined || !canWrite()) return;
    if (joinRecovery && joinRecovery.name !== name && !joinRejected) return;

    const attempt: PendingJoin = joinRecovery?.name === name ? joinRecovery : {
      name,
      requestId: requestId(),
      ...(signedIn ? { signedIn: true } : {}),
    };
    busy.current = true;
    setPending("join");
    setProblem("");
    setJoinRejected(false);
    setJoinRecovery(attempt);
    if (!rememberPendingJoin(roomId, attempt)) setStorageSaved(false);

    try {
      const response = await api<GameResponse>(`${roomPath}/join`, {
        body: { name: attempt.name, requestId: attempt.requestId },
        credentials: attempt.signedIn ? "same-origin" : "omit",
        signal: AbortSignal.timeout(12_000),
      });
      if (!response.you) throw new Error("Join response did not include a seat.");
      token.current = response.token ?? null;
      const saved = !response.token || saveJoinedToken(roomId, response.token, attempt);
      if (!response.token) clearPendingJoin(roomId, attempt);
      setStorageSaved(saved);
      if (saved) setJoinRecovery(null);
      accept(response);
    } catch (error) {
      const rejectedCodes = ["duplicate_name", "invalid_name", "invalid_input", "game_full", "lobby_closed", "request_conflict"];
      setJoinRejected(error instanceof ApiError && Boolean(error.code && rejectedCodes.includes(error.code)));
      reportFailure(error, "Could not confirm that you joined. Check the lobby and try again.");
    } finally {
      busy.current = false;
      setPending(null);
    }
  }

  async function act(input: ActionInput) {
    if (!current?.you || !canWrite()) return false;
    busy.current = true;
    setPending(input.type);
    setProblem("");
    try {
      const response = await api<GameResponse>(`${roomPath}/actions`, {
        token: token.current,
        signal: AbortSignal.timeout(12_000),
        body: { ...input, expectedRevision: current.game.revision, requestId: requestId() },
      });
      accept(response);
      return true;
    } catch (error) {
      reportFailure(error, "Could not confirm that the change reached the room. Check the game state before trying again.");
      return false;
    } finally {
      busy.current = false;
      setPending(null);
    }
  }

  if (fatal) return <RoomPlaceholder onHome={onHome}><Notice>{fatal}</Notice></RoomPlaceholder>;
  if (!current) return (
    <RoomPlaceholder onHome={onHome}>
      <Busy>{connection === "reconnecting" ? "Couldn’t connect. Trying again…" : "Connecting to the room…"}</Busy>
    </RoomPlaceholder>
  );

  const { game, you } = current;
  const currentPlayer = game.players.find((player) => player.id === game.currentPlayerId);
  const controlsTurn = Boolean(currentPlayer && you?.controlledPlayerIds.includes(currentPlayer.id));
  const disabled = connection !== "live" || Boolean(pending);
  const joinDisabled = disabled || signedIn === undefined;
  const heading = game.status === "lobby" ? "Game lobby" : game.status === "playing" ? "Game in progress" : "Game complete";

  function hostAction(type: "forfeit-turn" | "end") {
    const prompt = type === "forfeit-turn"
      ? `Skip ${currentPlayer?.name ?? "the active player"}’s turn and give them a strike? This will appear in the game log.`
      : "End this game now and reveal all the answers?";
    if (window.confirm(prompt)) void act({ type, playerId: type === "forfeit-turn" ? currentPlayer?.id : undefined });
  }

  return (
    <main id="main-content" className="shell room-screen">
      <div className="room-nav">
        <BackLink onClick={() => onHome()} />
        <div className="room-state">
          <span className={`connection ${connection}`} role="status"><span className="status-dot" />{connection === "live" ? "Live" : connection === "connecting" ? "Connecting" : "Reconnecting"}</span>
        </div>
      </div>

      <section className="room-banner panel" aria-labelledby="room-title">
        <div>
          <p className="eyebrow">{heading}</p>
          <h1 id="room-title">{game.category.title}</h1>
        </div>
        <div className="cutoff-counter"><span className="eyebrow">Scoring ranks</span><strong>1–{game.scoringLimit}</strong></div>
      </section>

      {!storageSaved && you && <Notice tone="info">Keep this tab open. Your seat could not be saved.</Notice>}
      {problem && <Notice>{problem}</Notice>}
      {joinRecovery && !you && !joinRejected && pending !== "join" && <Notice tone="info">
        <button className="text-button" type="button" disabled={joinDisabled} onClick={() => void join(joinRecovery.name)}>Retry joining as {joinRecovery.name}</button>
      </Notice>}

      {game.status === "lobby" ? (
        <Lobby game={game} you={you} pending={pending} disabled={disabled} joinDisabled={joinDisabled}
          pendingJoin={Boolean(joinRecovery) && !joinRejected} onJoin={join} onAction={act} />
      ) : (
        <div className="room-grid">
          <div className="room-stack">
            <Scoreboard game={game} you={you} />
            {game.status === "playing" ? (
              <GuessBox
                playerName={currentPlayer?.name ?? "Player"}
                controlsTurn={controlsTurn}
                hasSeat={Boolean(you)}
                disabled={disabled}
                pending={pending === "guess"}
                playerSeason={game.category.guessFormat === "player-season"}
                onGuess={(guess) => act({ type: "guess", guess, playerId: currentPlayer?.id })}
              />
            ) : (
              <Results game={game} onRematch={() => onHome(game.category)} />
            )}
            {game.status === "playing" && you?.isHost && (
              <details className="host-details panel">
                <summary><Gavel size={16} /> Host controls</summary>
                <div className="host-buttons">
                  <button type="button" className="button secondary" disabled={disabled || !currentPlayer} onClick={() => hostAction("forfeit-turn")}>Skip turn (strike)</button>
                  <button type="button" className="button danger" disabled={disabled} onClick={() => hostAction("end")}>End game</button>
                </div>
              </details>
            )}
            {game.status === "playing" && <RankBoard game={game} />}
          </div>
          <GameLog guesses={game.guesses} />
        </div>
      )}
      <SourceDetails
        category={game.category}
        key={game.category.id}
        allowRevealDetails={game.status === "finished"}
      />
    </main>
  );
}

export function RoomPlaceholder({ onHome, children }: { onHome: () => void; children: React.ReactNode }) {
  return <main id="main-content" className="shell room-screen"><BackLink onClick={onHome} /><div className="room-placeholder panel">{children}</div></main>;
}

function Lobby({ game, you, pending, disabled, joinDisabled, pendingJoin, onJoin, onAction }: {
  game: PublicGame;
  you: You;
  pending: Pending;
  disabled: boolean;
  joinDisabled: boolean;
  pendingJoin: boolean;
  onJoin: (name: string) => Promise<void>;
  onAction: (input: ActionInput) => Promise<boolean>;
}) {
  const [name, setName] = useState("");
  const [localName, setLocalName] = useState("");
  const [addLocal, setAddLocal] = useState(false);
  const openSeats = game.capacity - game.players.length;
  return (
    <div className="room-grid lobby-grid">
      <section className="panel lobby-panel" aria-labelledby="lobby-seats">
        <div className="panel-heading">
          <span className="panel-icon"><UsersRound size={20} /></span>
          <div><h2 id="lobby-seats">Players</h2><p>{game.players.length} of {game.capacity} seats filled</p></div>
        </div>
        <ol className="lobby-seats">
          {game.players.map((player) => (
            <li key={player.id}>
              <span className="seat-avatar">{player.name[0]?.toUpperCase()}</span>
              <strong>{player.name}</strong>
              <span className="seat-role">{player.id === game.hostPlayerId ? "Host" : player.local ? "Local" : "Remote"}{you?.playerId === player.id ? " · You" : ""}</span>
            </li>
          ))}
          {Array.from({ length: openSeats }, (_, index) => <li key={`available-${index}`} className="open-seat"><span className="seat-avatar"><UserPlus size={17} /></span><span>Open seat</span></li>)}
        </ol>
        {you?.isHost ? (
          <div className="lobby-controls">
            {openSeats > 0 && (addLocal ? (
              <form className="lobby-local-form" onSubmit={async (event) => {
                event.preventDefault();
                if (localName.trim() && await onAction({ type: "add-local", name: localName.trim() })) {
                  setLocalName("");
                  setAddLocal(false);
                }
              }}>
                <label className="field-label">Local player name
                  <input value={localName} onChange={(event) => setLocalName(event.target.value)} maxLength={24} required autoFocus />
                </label>
                <button type="submit" className="button secondary" disabled={disabled || !localName.trim()}>
                  {pending === "add-local" ? <Busy>Adding…</Busy> : "Add local player"}
                </button>
              </form>
            ) : <button type="button" className="button secondary" onClick={() => setAddLocal(true)} disabled={disabled}><UserPlus size={17} /> Add local player</button>)}
            <button type="button" className="button primary" onClick={() => void onAction({ type: "start" })} disabled={disabled || openSeats > 0}>
              {pending === "start" ? <Busy>Starting…</Busy> : <><Play size={17} /> Start game</>}
            </button>
          </div>
        ) : you ? (
          <p className="field-hint lobby-status" role="status">Waiting for the host to start.</p>
        ) : openSeats > 0 && !pendingJoin ? (
          <form className="form-stack lobby-join" onSubmit={(event) => { event.preventDefault(); if (name.trim()) void onJoin(name.trim()); }}>
            <label className="field-label">Your name
              <input value={name} onChange={(event) => setName(event.target.value)} maxLength={24} required autoComplete="nickname" />
            </label>
            <button type="submit" className="button primary" disabled={joinDisabled || !name.trim()}>
              {pending === "join" ? <Busy>Joining…</Busy> : <>Join game <ArrowRight size={17} /></>}
            </button>
          </form>
        ) : pending === "join" ? (
          <p className="field-hint lobby-status"><Busy>Joining…</Busy></p>
        ) : openSeats === 0 ? (
          <p className="field-hint lobby-status" role="status">Room full. Spectating.</p>
        ) : null}
      </section>
      <SharePanel gameId={game.id} />
    </div>
  );
}

function SharePanel({ gameId }: { gameId: string }) {
  const [shareUrl, setShareUrl] = useState("");
  const [copyState, setCopyState] = useState<"ready" | "copied" | "manual">("ready");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setShareUrl(new URL(inviteLink(gameId), window.location.origin).toString());
  }, [gameId]);

  async function copyShareLink() {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopyState("copied");
    } catch {
      input.current?.focus();
      input.current?.select();
      setCopyState("manual");
    }
  }

  return (
    <section className="panel share-panel" aria-labelledby="invite-heading">
      <div className="panel-heading">
        <span className="panel-icon"><Link2 size={20} /></span>
        <h2 id="invite-heading">Invite players</h2>
      </div>
      <input ref={input} className="share-input" aria-label="Game link" readOnly value={shareUrl} onFocus={(event) => event.currentTarget.select()} />
      <button type="button" className="button secondary" onClick={() => void copyShareLink()} disabled={!shareUrl}>
        {copyState === "copied" ? <><Check size={17} /> Copied link</> : <><Copy size={17} /> Copy link</>}
      </button>
      {copyState === "manual" && <p className="field-hint" role="status">Copy the selected link.</p>}
    </section>
  );
}

function Scoreboard({ game, you }: { game: PublicGame; you: You }) {
  return (
    <section className="panel scoreboard" aria-labelledby="scoreboard-heading">
      <div className="scoreboard-heading"><h2 id="scoreboard-heading">Scoreboard</h2></div>
      <ul className="score-grid" style={{ "--score-columns": game.players.length } as React.CSSProperties}>
        {game.players.map((player, index) => {
          const batting = game.currentPlayerId === player.id;
          return (
            <li key={player.id} className={`score-item ${batting ? "batting" : ""} ${player.eliminated ? "eliminated" : ""}`}>
              <div className="score-player">
                <SeatMarker seat={index + 1} />
                <strong>{player.name}</strong>
                {player.id === you?.playerId && <span>You</span>}
                {player.local && <span>Local</span>}
              </div>
              <div className="score-total">{number(player.score)} <span>PTS</span></div>
              <div className="score-status">
                <span className="strikes" aria-label={`${player.strikes} of ${game.strikeLimit} strikes`}>
                  {Array.from({ length: game.strikeLimit }, (_, index) => index < player.strikes ? <X size={17} key={index} aria-hidden="true" /> : <Circle size={12} key={index} aria-hidden="true" />)}
                </span>
                <span className={`player-status ${batting ? "up" : ""}`}>{player.eliminated ? "Out" : batting ? "Up now" : game.winnerIds.includes(player.id) ? "Winner" : ""}</span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function guessParts(query: string, playerSeason: boolean) {
  const trimmed = query.trim();
  const match = playerSeason ? /^(.*\S)\s+(\d{1,4})$/u.exec(trimmed) : null;
  return { name: match?.[1] ?? trimmed, season: match?.[2] ?? "" };
}

function optionDetail(player: DirectoryPlayer, options: DirectoryPlayer[]) {
  const nameKey = (name: string) => name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const key = nameKey(player.name);
  if (!player.birthYear && !options.some((other) => other.id !== player.id && nameKey(other.name) === key)) return "";
  const label = player.id.startsWith("retro:") ? "Retrosheet ID " + player.id.slice(6) : "MLB ID " + player.id;
  return [player.birthYear ? "Born " + player.birthYear : "", label].filter(Boolean).join(" · ");
}

function GuessBox({ playerName, controlsTurn, hasSeat, disabled, pending, playerSeason, onGuess }: {
  playerName: string;
  controlsTurn: boolean;
  hasSeat: boolean;
  disabled: boolean;
  pending: boolean;
  playerSeason: boolean;
  onGuess: (guess: string) => Promise<boolean>;
}) {
  const [query, setQuery] = useState("");
  const [pick, setPick] = useState<{ player: DirectoryPlayer; detail: string } | null>(null);
  const [matches, setMatches] = useState<DirectoryPlayer[]>([]);
  const [open, setOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [searchError, setSearchError] = useState(false);
  const suggestionWrap = useRef<HTMLDivElement>(null);
  const { name, season } = guessParts(query, playerSeason);
  const inputLabel = playerSeason ? "MLB player and season" : "MLB player name";
  const panelError = open && searchError && !pick;
  const optionsVisible = controlsTurn && open && matches.length > 0 && !pick;
  const canSubmit = controlsTurn && !disabled && Boolean(name) && (!playerSeason || season.length === 4);

  useEffect(() => {
    if (!controlsTurn || !open) return;

    // A touch can blur the input before the option receives its click.
    function dismissFromOutside(event: Event) {
      if (event.target instanceof Node && suggestionWrap.current?.contains(event.target)) return;
      setOpen(false);
      setSelectedIndex(-1);
    }

    document.addEventListener("pointerdown", dismissFromOutside, true);
    document.addEventListener("focusin", dismissFromOutside, true);
    return () => {
      document.removeEventListener("pointerdown", dismissFromOutside, true);
      document.removeEventListener("focusin", dismissFromOutside, true);
    };
  }, [controlsTurn, open]);

  useEffect(() => {
    if (!controlsTurn || !open || name.length < 2 || pick) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await api<{ players: DirectoryPlayer[] }>(`/api/players?q=${encodeURIComponent(name)}`, { signal: controller.signal });
        if (!controller.signal.aborted) setMatches(response.players);
      } catch {
        if (!controller.signal.aborted) setSearchError(true);
      }
    }, 180);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [controlsTurn, name, open, pick]);

  function select(player: DirectoryPlayer) {
    setQuery(season ? player.name + " " + season : player.name);
    setPick({ player, detail: optionDetail(player, matches) });
    setOpen(false);
    setSelectedIndex(-1);
  }

  function keyboard(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape" && open) {
      setOpen(false);
      setSelectedIndex(-1);
      return;
    }
    if (!optionsVisible) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setSelectedIndex((index) => event.key === "ArrowDown"
        ? (index + 1) % matches.length
        : index <= 0 ? matches.length - 1 : index - 1);
    }
    if (event.key === "Enter" && selectedIndex > -1) {
      event.preventDefault();
      select(matches[selectedIndex]);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;
    const player = pick?.player.id ?? name;
    const guess = playerSeason ? player + " " + season : player;
    setOpen(false);
    if (await onGuess(guess)) {
      setQuery("");
      setPick(null);
      setMatches([]);
      setSelectedIndex(-1);
    }
  }

  return (
    <section className="panel guess-panel" aria-labelledby="guess-title">
      <p className="eyebrow"><Radio size={15} /> {controlsTurn ? "Your turn" : "Now batting"}</p>
      <h2 id="guess-title">{playerName}</h2>
      {!controlsTurn && !hasSeat && <p className="muted" role="status">Spectating</p>}
      {controlsTurn && (
        <form className="guess-form" onSubmit={submit}>
          <div className="guess-input-wrap" ref={suggestionWrap}>
            <label className="sr-only" htmlFor="guess-entry">{inputLabel}</label>
            <Search size={20} className="search-icon" aria-hidden="true" />
            <input
              id="guess-entry"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={optionsVisible}
              aria-controls={optionsVisible ? "player-suggestions" : undefined}
              aria-activedescendant={optionsVisible && selectedIndex > -1 ? `player-suggestion-${selectedIndex}` : undefined}
              autoComplete="off"
              placeholder={playerSeason ? "Player name and year" : inputLabel}
              aria-describedby={pick?.detail ? "guess-selection" : undefined}
              value={query}
              onFocus={() => setOpen(true)}
              onClick={() => setOpen(true)}
              onChange={(event) => {
                const value = event.target.value;
                setQuery(value);
                if (guessParts(value, playerSeason).name === name) return;
                setPick(null);
                setMatches([]);
                setSelectedIndex(-1);
                setOpen(true);
                setSearchError(false);
              }}
              onKeyDown={keyboard}
              disabled={disabled}
              maxLength={160}
            />
            {optionsVisible && <ul id="player-suggestions" role="listbox" className="suggestions" aria-label="MLB player suggestions">
              {matches.map((match, index) => {
                const detail = optionDetail(match, matches);
                return <li key={match.id} role="presentation">
                  <button
                    type="button"
                    id={"player-suggestion-" + index}
                    role="option"
                    aria-selected={selectedIndex === index}
                    tabIndex={-1}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => select(match)}
                  >
                    <span>{match.name}</span>
                    {detail ? <span className="field-hint">{detail}</span> : <ArrowRight size={15} aria-hidden="true" />}
                  </button>
                </li>;
              })}
            </ul>}
          </div>
          <button type="submit" className="button primary" disabled={!canSubmit}>{pending ? <Busy>Submitting…</Busy> : <>Submit guess <ArrowRight size={17} /></>}</button>
          {pick?.detail && <p id="guess-selection" className="field-hint" role="status">Selected: {pick.detail}</p>}
          {panelError && <p className="field-hint" role="status">Enter a full name.</p>}
        </form>
      )}
    </section>
  );
}

function SeatMarker({ seat }: { seat: number }) {
  return <span className="seat-marker" data-seat={seat} aria-hidden="true" />;
}

function GuessOwner({ guess, players }: { guess: Guess; players: Player[] }) {
  return <span className="guess-owner">
    <SeatMarker seat={players.findIndex(player => player.id === guess.playerId) + 1} />
    <span>{guess.playerName}</span>
  </span>;
}

function RankBoard({ game }: { game: PublicGame }) {
  const latestRow = useRef<HTMLTableRowElement>(null);
  const limit = Math.min(100, game.category.count);
  const guessesByRank = new Map<number, Guess[]>();
  let found = 0;
  let latest: { id: string; rank: number } | undefined;

  for (const guess of game.guesses) {
    if (guess.rank === null || guess.rank > limit) continue;
    const tied = guessesByRank.get(guess.rank) ?? [];
    tied.push(guess);
    guessesByRank.set(guess.rank, tied);
    found++;
    latest = { id: guess.id, rank: guess.rank };
  }

  function jumpToLatest() {
    const row = latestRow.current;
    if (!row) return;
    row.scrollIntoView({ block: "center", inline: "nearest" });
    row.focus({ preventScroll: true });
  }

  return (
    <section className="panel rank-board" aria-labelledby="rank-board-title">
      <div className="rank-board-header">
        <h2 id="rank-board-title">Top {number(limit)}</h2>
        <span className="muted" role="status">{number(found)} found</span>
        {latest && <button className="text-button rank-board-jump" type="button" onClick={jumpToLatest}>Jump to rank {number(latest.rank)}</button>}
      </div>
      <div className="table-wrap rank-board-scroll" role="region" aria-label="Ranked guesses" tabIndex={0}>
        <table>
          <thead><tr><th scope="col">Rank</th><th scope="col">Player</th><th scope="col">Guessed by</th></tr></thead>
          <tbody>
            {Array.from({ length: limit }, (_, index) => {
              const rank = index + 1;
              const guesses = guessesByRank.get(rank);
              if (!guesses) return (
                <tr key={rank} className="rank-empty">
                  <th scope="row">{number(rank)}</th>
                  <td colSpan={2}><span aria-hidden="true">—</span><span className="sr-only">No guess at this rank</span></td>
                </tr>
              );
              return guesses.map(guess => (
                <tr key={guess.id} tabIndex={-1} ref={guess.id === latest?.id ? latestRow : undefined}>
                  <th scope="row">{number(rank)}</th>
                  <td className="rank-player">{guess.name}</td>
                  <td><GuessOwner guess={guess} players={game.players} /></td>
                </tr>
              ));
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function GameLog({ guesses }: { guesses: Guess[] }) {
  return (
    <section className="panel game-log" aria-labelledby="log-title">
      <div className="log-header"><h2 id="log-title">Game log</h2></div>
      {guesses.length === 0 ? <p className="muted log-empty">No guesses yet.</p> : (
        <ol className="log-items">
          {[...guesses].reverse().map((guess) => (
            <li key={guess.id}>
              <div className="log-player"><span>{guess.playerName}</span><strong>{guess.kind === "forfeit" ? "Host skipped turn" : guess.name}</strong>
                {guess.kind !== "forfeit" && <span>{guess.rank === null ? "Outside the list" : `Rank ${number(guess.rank)} · Stat ${guess.value === null ? "—" : number(guess.value)}`}</span>}
              </div>
              <span className={`log-result ${guess.strike ? "strike" : ""}`}>{guess.kind === "foul-tip" ? "Foul tip" : guess.strike ? <><X size={15} /> Strike</> : `+${number(guess.points)} pts`}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Results({ game, onRematch }: { game: PublicGame; onRematch: () => void }) {
  const [search, setSearch] = useState("");
  const normalized = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
  const query = normalized(search);
  const winners = game.players.filter((player) => game.winnerIds.includes(player.id));
  const answers = game.answers ?? [];
  const owners = new Map(game.guesses.filter(guess => guess.rank !== null).map(guess => [guess.guessedId, guess]));
  const playerSeason = game.category.guessFormat === "player-season";
  const label = (name: string, season?: number) => season === undefined ? name : name + " " + season;
  const visible = answers.filter((entry) => [entry.name, ...(entry.aliases ?? [])]
    .some((name) => normalized(label(name, entry.season)).includes(query)) || String(entry.rank) === query.replace(/^#/, ""));
  return (
    <>
      <section className="panel results-panel" aria-labelledby="result-title">
        <span className="result-icon"><Trophy size={26} /></span>
        <div>
          <p className="eyebrow">{winners.length > 1 ? "Shared win" : "Final result"}</p>
          <h2 id="result-title">{winners.length ? winners.map((player) => player.name).join(" & ") : "Game over"}</h2>
          {winners[0] && <p>{number(winners[0].score)} {winners[0].score === 1 ? "point" : "points"}</p>}
        </div>
        <button type="button" className="button primary" onClick={onRematch}><RotateCcw size={17} /> Rematch</button>
      </section>
      <section className="panel answers-panel" aria-labelledby="answers-title">
        <div className="section-heading">
          <div><h2 id="answers-title">Full leaderboard</h2><p>{number(answers.length)} {playerSeason ? "seasons" : "players"}</p></div>
          <label className="answer-search"><span className="sr-only">Search answers</span><Search size={18} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={playerSeason ? "Search name, year, or rank" : "Search by name or rank"} /></label>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th scope="col">Rank</th><th scope="col">Player</th><th scope="col">Stat</th><th scope="col">Points</th><th scope="col">Guessed by</th></tr></thead>
            <tbody>{visible.map((entry) => {
              const id = entry.season === undefined ? entry.playerId : `${entry.playerId}:${entry.season}`;
              const guess = owners.get(id);
              return <tr key={id}>
                <td>{number(entry.rank)}</td><td>{label(entry.name, entry.season)}</td><td>{number(entry.value)}</td>
                <td className={entry.rank <= game.scoringLimit ? "positive" : "muted"}>{entry.rank <= game.scoringLimit ? number(entry.rank) : "—"}</td>
                <td>{guess ? <GuessOwner guess={guess} players={game.players} /> : <span className="muted">—</span>}</td>
              </tr>;
            })}</tbody>
          </table>
          {!visible.length && <p className="muted table-empty">No matching answers.</p>}
        </div>
      </section>
    </>
  );
}
