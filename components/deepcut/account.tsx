"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { browserSupportsWebAuthn, startAuthentication, startRegistration } from "@simplewebauthn/browser";
import type { PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/browser";
import { api, ApiError, errorMessage } from "./api";
import { browserSeats, inviteLink } from "./session";
import { BackLink, Busy, Notice } from "./ui";

export type Account = { id: string; name: string; email?: string; username?: string };
export type AccountResponse = { account: Account | null };
export type AccountStatusResponse = AccountResponse & { emailSignIn: boolean; passwordSignIn: boolean };
type SignedInResponse = { account: Account };
type SavedGame = { id: string; title: string; status: "lobby" | "playing" | "finished"; updatedAt: string };
type GamesResponse = { games: SavedGame[]; nextOffset: number | null };

export const myGamesLink = "/?view=my-games";

async function addPasskey(input: { name: string } | { accountId: string }) {
  const accountId = "accountId" in input ? input.accountId : undefined;
  const { options } = await api<{ options: PublicKeyCredentialCreationOptionsJSON }>("/api/account/register/options", {
    body: "name" in input ? { name: input.name } : {},
    accountId,
  });
  const credential = await startRegistration({ optionsJSON: options });
  return api<SignedInResponse>("/api/account/register/verify", { body: { credential }, accountId });
}

async function signIn() {
  const { options } = await api<{ options: PublicKeyCredentialRequestOptionsJSON }>("/api/account/login/options", { body: {} });
  const credential = await startAuthentication({ optionsJSON: options });
  return api<SignedInResponse>("/api/account/login/verify", { body: { credential } });
}

function passkeyError(error: unknown) {
  if (error instanceof Error && error.name === "NotAllowedError") return "No passkey was used. Try again.";
  return errorMessage(error, "The browser could not use this passkey. Try again or use another device.");
}

function reloadChangedAccount(error: unknown) {
  if (!(error instanceof ApiError) || error.code !== "account_changed") return false;
  window.location.reload();
  return true;
}

function EmailCodeForm({ accountId, pending, blocked, onPending, onVerified, onCancel }: {
  accountId?: string;
  pending: boolean;
  blocked?: boolean;
  onPending: (pending: boolean) => void;
  onVerified: (account: Account) => void;
  onCancel?: () => void;
}) {
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string>();
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const disabled = pending || blocked;

  useEffect(() => { field.current?.focus(); }, [sentTo]);

  async function send(address: string) {
    if (disabled) return;
    setProblem("");
    onPending(true);
    try {
      await api<{ sent: true }>("/api/account/email/request", { body: { email: address }, accountId });
      setSentTo(address);
      setCode("");
    } catch (error) {
      if (!reloadChangedAccount(error)) setProblem(errorMessage(error, "Could not send a code. Try again."));
    } finally {
      onPending(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    if (!sentTo) {
      if (email.trim()) await send(email.trim());
      return;
    }
    if (!/^\d{6}$/.test(code)) return;
    setProblem("");
    onPending(true);
    try {
      const { account } = await api<SignedInResponse>("/api/account/email/verify", { body: { code }, accountId });
      onVerified(account);
    } catch (error) {
      if (!reloadChangedAccount(error)) setProblem(errorMessage(error, "Could not verify your code. Try again."));
    } finally {
      onPending(false);
    }
  }

  return (
    <form className="form-stack account-form" onSubmit={(event) => void submit(event)}>
      {sentTo ? <>
        <p role="status">Check your inbox for a code sent to {sentTo}.</p>
        <label className="field-label">Sign-in code
          <input ref={field} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
            autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" required disabled={disabled} />
        </label>
        <button type="submit" className="button primary" disabled={disabled || code.length !== 6}>Verify code</button>
        <div className="account-buttons">
          <button type="button" className="text-button" onClick={() => void send(sentTo)} disabled={disabled}>Resend code</button>
          <button type="button" className="text-button" onClick={() => { setSentTo(undefined); setProblem(""); }} disabled={disabled}>Change email</button>
        </div>
      </> : <>
        <label className="field-label">Email address
          <input ref={field} type="email" value={email} autoComplete="email" maxLength={254} onChange={(event) => setEmail(event.target.value)} required disabled={disabled} />
        </label>
        <button type="submit" className="button primary" disabled={disabled || !email.trim()}>Send code</button>
      </>}
      {pending && <Busy>Working…</Busy>}
      {problem && <Notice>{problem}</Notice>}
      {onCancel && <button type="button" className="text-button" onClick={onCancel} disabled={disabled}>Cancel</button>}
    </form>
  );
}

function PasswordForm({ mode, accountId, pending, blocked, onPending, onVerified, onCancel }: {
  mode: "login" | "register";
  accountId?: string;
  pending: boolean;
  blocked?: boolean;
  onPending: (pending: boolean) => void;
  onVerified: (account: Account) => void;
  onCancel?: () => void;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState("");
  const hintId = useId();
  const registering = mode === "register";
  const passwordLength = Array.from(password).length;
  const ready = /^[A-Za-z0-9][A-Za-z0-9_-]{2,23}$/.test(username.trim()) &&
    passwordLength >= (registering ? 15 : 1) && passwordLength <= 128;
  const disabled = pending || blocked;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || !ready) return;
    setProblem("");
    onPending(true);
    try {
      const { account } = await api<SignedInResponse>(`/api/account/password/${mode}`, {
        body: { username: username.trim(), password }, accountId,
      });
      onVerified(account);
    } catch (error) {
      if (!reloadChangedAccount(error)) setProblem(errorMessage(error, "Could not complete sign-in. Try again."));
    } finally {
      onPending(false);
    }
  }

  return (
    <form className="form-stack account-form" onSubmit={(event) => void submit(event)}>
      <label className="field-label">Username
        <input name="username" value={username} autoComplete="username" autoCapitalize="none" spellCheck={false}
          onChange={(event) => setUsername(event.target.value)} aria-describedby={registering ? `${hintId}-username` : undefined} required disabled={disabled} />
      </label>
      {registering && <p id={`${hintId}-username`} className="field-hint">Use 3–24 letters, numbers, underscores or hyphens. Start with a letter or number.</p>}
      <label className="field-label">Password
        <input name="password" type="password" value={password} onChange={(event) => setPassword(event.target.value)}
          autoComplete={registering ? "new-password" : "current-password"} aria-describedby={registering ? `${hintId}-password` : undefined} required disabled={disabled} />
      </label>
      {registering && <p id={`${hintId}-password`} className="field-hint">Use 15–128 characters.</p>}
      <button type="submit" className="button primary" disabled={disabled || !ready}>
        {accountId ? "Save username and password" : registering ? "Create account" : "Sign in"}
      </button>
      {pending && <Busy>{registering ? "Saving your sign-in…" : "Signing in…"}</Busy>}
      {problem && <Notice>{problem}</Notice>}
      {onCancel && <button type="button" className="text-button" onClick={onCancel} disabled={disabled}>Cancel</button>}
    </form>
  );
}

type SignInView = "login" | "register" | "email" | "passkey";

export function AccountDialog({ emailSignIn, passwordSignIn, onClose, onSignIn }: {
  emailSignIn: boolean;
  passwordSignIn: boolean;
  onClose: () => void;
  onSignIn: (account: Account) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [view, setView] = useState<SignInView>(passwordSignIn ? "login" : emailSignIn ? "email" : "passkey");
  const [name, setName] = useState("");
  const [problem, setProblem] = useState("");
  const [pending, setPending] = useState<"email" | "passkey" | "password" | null>(null);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function submit(create: boolean) {
    if (pending) return;
    if (!browserSupportsWebAuthn()) {
      setProblem(emailSignIn ? "Use email or try your passkey in another browser." : "This browser does not support passkeys. You can still play as a guest.");
      return;
    }
    setProblem("");
    setPending("passkey");
    try {
      const { account } = await (create ? addPasskey({ name: name.trim() }) : signIn());
      onSignIn(account);
    } catch (error) {
      if (!reloadChangedAccount(error)) setProblem(passkeyError(error));
    } finally {
      setPending(null);
    }
  }

  function register(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (name.trim()) void submit(true);
  }

  function selectView(next: SignInView) {
    setProblem("");
    setView(next);
  }

  return (
    <dialog className="panel account-dialog" ref={dialog} aria-labelledby="sign-in-title" onCancel={(event) => {
      event.preventDefault();
      if (!pending) onClose();
    }}>
      <h2 id="sign-in-title">{view === "register" ? "Create account" : "Sign in"}</h2>
      {(view === "login" || view === "register") && <>
        <PasswordForm key={view} mode={view} pending={pending === "password"}
          onPending={(active) => setPending(active ? "password" : null)} onVerified={onSignIn} />
        {view === "login" && <>
          <div className="account-buttons">
            <button type="button" className="text-button" onClick={() => selectView("register")} disabled={Boolean(pending)}>Create account</button>
            <button type="button" className="text-button" onClick={() => selectView("passkey")} disabled={Boolean(pending)}>Use a passkey</button>
            {emailSignIn && <button type="button" className="text-button" onClick={() => selectView("email")} disabled={Boolean(pending)}>Use an email code</button>}
          </div>
          <p className="field-hint">Already saved games with a passkey? Use it first, then add a username and password in My Games.</p>
        </>}
      </>}
      {view === "email" && <>
        <p>Already saved games with a passkey? Use it first, then add your email in My Games.</p>
        <EmailCodeForm pending={pending === "email"} blocked={pending === "passkey"}
          onPending={(active) => { setProblem(""); setPending(active ? "email" : null); }} onVerified={onSignIn} />
        <button type="button" className="button secondary" onClick={() => void submit(false)} disabled={Boolean(pending)}>Use an existing passkey</button>
      </>}
      {view === "passkey" && <>
        <p>Use a passkey to resume your games on another device.</p>
        <button type="button" className="button primary" onClick={() => void submit(false)} disabled={Boolean(pending)}>Sign in with a passkey</button>
        {!emailSignIn && <form className="form-stack" onSubmit={register}>
          <label className="field-label">Account name
            <input autoComplete="nickname" value={name} maxLength={24} onChange={(event) => setName(event.target.value)} required disabled={Boolean(pending)} />
          </label>
          <button type="submit" className="button secondary" disabled={Boolean(pending) || !name.trim()}>Create account</button>
        </form>}
      </>}
      {passwordSignIn && view !== "login" && <button type="button" className="text-button" onClick={() => selectView("login")} disabled={Boolean(pending)}>Back to username sign-in</button>}
      {pending === "passkey" && <Busy>Waiting for your passkey…</Busy>}
      {problem && <Notice>{problem}</Notice>}
      <button type="button" className="text-button" onClick={onClose} disabled={Boolean(pending)}>Close</button>
    </dialog>
  );
}

const statusText: Record<SavedGame["status"], string> = {
  lobby: "Waiting to start",
  playing: "In progress",
  finished: "Complete",
};

type AccountAction = "claim" | "passkey" | "logout" | "more";

export function MyGames({ account, emailSignIn, passwordSignIn, onHome, onAccountUpdated, onSignOut }: {
  account: Account;
  emailSignIn: boolean;
  passwordSignIn: boolean;
  onHome: () => void;
  onAccountUpdated: (account: Account) => void;
  onSignOut: () => void;
}) {
  const [list, setList] = useState<GamesResponse>();
  const [reload, setReload] = useState(0);
  const [listProblem, setListProblem] = useState("");
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState<AccountAction | "email" | "password" | null>(null);
  const [settingsForm, setSettingsForm] = useState<"email" | "password" | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    api<GamesResponse>("/api/account/games?offset=0", { accountId: account.id, signal: controller.signal }).then((response) => {
      if (!controller.signal.aborted) setList(response);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted && !reloadChangedAccount(error)) setListProblem(errorMessage(error, "Could not load your games."));
    });
    return () => controller.abort();
  }, [account.id, reload]);

  function retryList() {
    setListProblem("");
    setReload((value) => value + 1);
  }

  async function run(action: AccountAction) {
    if (pending) return;
    setPending(action);
    setNotice("");
    setProblem("");
    try {
      if (action === "logout") {
        await api<AccountResponse>("/api/account/logout", { body: {}, accountId: account.id });
        onSignOut();
      } else if (action === "passkey") {
        await addPasskey({ accountId: account.id });
        setNotice("Passkey added.");
      } else if (action === "more" && list?.nextOffset != null) {
        const page = await api<GamesResponse>(`/api/account/games?offset=${list.nextOffset}`, { accountId: account.id });
        const loaded = new Set(list.games.map((game) => game.id));
        setList({ games: [...list.games, ...page.games.filter((game) => !loaded.has(game.id))], nextOffset: page.nextOffset });
      } else if (action === "claim") {
        const seats = browserSeats();
        let saved = 0;
        try {
          for (let index = 0; index < seats.length; index += 20) {
            const result = await api<{ saved: number }>("/api/account/claim", { body: { seats: seats.slice(index, index + 20) }, accountId: account.id });
            saved += result.saved;
          }
          setNotice(saved ? `Saved ${saved} ${saved === 1 ? "game" : "games"}.` : "No new games to save from this browser.");
        } finally {
          if (seats.length) retryList();
        }
      }
    } catch (error) {
      if (reloadChangedAccount(error)) return;
      if (error instanceof ApiError && error.status === 401) {
        onSignOut();
      } else {
        setProblem(action === "passkey" ? passkeyError(error) : errorMessage(error, "Could not complete this action. Try again."));
      }
    } finally {
      setPending(null);
    }
  }

  function openSettingsForm(form: NonNullable<typeof settingsForm>) {
    setNotice("");
    setProblem("");
    setSettingsForm(form);
  }

  function saveProfile(next: Account, message: string) {
    if (next.id !== account.id) {
      window.location.reload();
      return;
    }
    onAccountUpdated(next);
    setSettingsForm(null);
    setNotice(message);
  }

  return (
    <main id="main-content" className="shell account-screen">
      <BackLink onClick={onHome} />
      <h1>My Games</h1>
      <ul className="saved-games" aria-label="Saved games">
        {list?.games.map((game) => (
          <li key={game.id} className="panel saved-game">
            <div><h2 id={`saved-${game.id}`}>{game.title}</h2><p className="muted">{statusText[game.status]}</p></div>
            <a className="button secondary" aria-describedby={`saved-${game.id}`} href={inviteLink(game.id)}>Resume game</a>
          </li>
        ))}
      </ul>
      {!list && !listProblem && <Busy>Loading your games…</Busy>}
      {listProblem && <Notice>{listProblem}{" "}<button type="button" className="text-button" onClick={retryList}>Try again</button></Notice>}
      {list?.games.length === 0 && <p className="muted">No games saved yet.</p>}
      {list?.nextOffset != null && <button type="button" className="button secondary" disabled={Boolean(pending)} onClick={() => void run("more")}>Show more games</button>}
      <section className="panel account-settings" aria-label="Account settings">
        <h2>{account.name}</h2>
        {account.username && account.username !== account.name && <p className="muted">Username <span>{account.username}</span></p>}
        {account.email && <p className="muted">{account.email}</p>}
        {!emailSignIn && <p className="muted">Add a second passkey so you can sign in if you lose access to the first one.</p>}
        <div className="account-buttons">
          <button type="button" className="button secondary" disabled={Boolean(pending)} onClick={() => void run("claim")}>Save games from this browser</button>
          {passwordSignIn && !account.username && !settingsForm && <button type="button" className="button secondary" disabled={Boolean(pending)}
            onClick={() => openSettingsForm("password")}>Add username and password</button>}
          {!emailSignIn && <button type="button" className="button secondary" disabled={Boolean(pending)} onClick={() => void run("passkey")}>Add a passkey</button>}
          {emailSignIn && !account.email && !settingsForm && <button type="button" className="button secondary" disabled={Boolean(pending)}
            onClick={() => openSettingsForm("email")}>Add email sign-in</button>}
          <button type="button" className="text-button" disabled={Boolean(pending)} onClick={() => void run("logout")}>Sign out</button>
        </div>
        {settingsForm === "password" && <PasswordForm mode="register" accountId={account.id} pending={pending === "password"}
          blocked={Boolean(pending && pending !== "password")} onPending={(active) => setPending(active ? "password" : null)}
          onVerified={(next) => saveProfile(next, "Username and password added.")} onCancel={() => setSettingsForm(null)} />}
        {settingsForm === "email" && <EmailCodeForm accountId={account.id} pending={pending === "email"} blocked={Boolean(pending && pending !== "email")}
          onPending={(active) => setPending(active ? "email" : null)} onVerified={(next) => saveProfile(next, "Email sign-in added.")}
          onCancel={() => setSettingsForm(null)} />}
        {pending && pending !== "email" && pending !== "password" && <Busy>{pending === "passkey" ? "Waiting for your passkey…" : "Working…"}</Busy>}
        {problem && <Notice>{problem}</Notice>}
        {notice && <Notice tone="info">{notice}</Notice>}
      </section>
    </main>
  );
}
