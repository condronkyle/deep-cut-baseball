"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  Activity, ArrowDownRight, ArrowRight, Check, ChevronDown, FileUp, Flame, ListPlus,
  Search, Shuffle, UsersRound,
} from "lucide-react";
import type { CategoryMeta, GameResponse } from "@/lib/types";
import { api, errorMessage } from "./api";
import { Busy, isImported, Notice, SourceDetails, StadiumArt } from "./ui";

type Catalog = { categories: CategoryMeta[]; examples: string[] };
type ListResponse = { category: CategoryMeta };
const limits = [10, 25, 50, 100, 250, 500];

export function HomeScreen({ initial, onCreated }: {
  initial: CategoryMeta | null;
  onCreated: (response: GameResponse) => void;
}) {
  const initialId = initial?.id;
  const initialCustomList = initial && /^(retrosheet|import)-/.test(initial.id) ? initial : null;
  const [catalog, setCatalog] = useState<Catalog>();
  const [catalogError, setCatalogError] = useState("");
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const [customLists, setCustomLists] = useState<CategoryMeta[]>(initialCustomList ? [initialCustomList] : []);
  const [selected, setSelected] = useState<CategoryMeta | null>(initialCustomList);
  const [name, setName] = useState("");
  const [capacity, setCapacity] = useState(2);
  const [cutoff, setCutoff] = useState(100);
  const [createdError, setCreatedError] = useState("");
  const [creating, setCreating] = useState(false);
  const [ready, setReady] = useState(false);
  const creatingRef = useRef(false);

  useEffect(() => {
    setReady(true);
    const controller = new AbortController();
    api<Catalog>("/api/catalog", { signal: controller.signal }).then((response) => {
      if (controller.signal.aborted) return;
      setCatalog(response);
      setSelected((current) => current ?? response.categories.find((category) => category.id === initialId) ?? response.categories[0] ?? null);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setCatalogError(errorMessage(error, "Could not load categories. Check your connection and try again."));
    });
    return () => controller.abort();
  }, [catalogAttempt, initialId]);

  const readyLists = catalog?.categories ?? [];
  const allLists = [...customLists.filter((list) => !readyLists.some((ready) => ready.id === list.id)), ...readyLists];
  const featured = allLists.slice(0, 6);
  const featuredIds = new Set(featured.map((category) => category.id));
  if (selected && !featuredIds.has(selected.id)) featured[featured.length - 1] = selected;
  const visibleLists = showAll ? allLists : featured;
  const validCutoffs = limits.filter((limit) => limit <= (selected?.count ?? 0));
  const scoringLimit = validCutoffs.includes(cutoff) ? cutoff : validCutoffs[validCutoffs.length - 1];

  function selectList(category: CategoryMeta) {
    setSelected(category);
    setCreatedError("");
  }

  function addList(category: CategoryMeta) {
    setCustomLists((existing) => [category, ...existing.filter((list) => list.id !== category.id)]);
    selectList(category);
  }

  function randomPick() {
    const alternatives = allLists.filter((list) => list.id !== selected?.id);
    const choices = alternatives.length ? alternatives : allLists;
    if (choices.length) selectList(choices[Math.floor(Math.random() * choices.length)]);
  }

  async function createGame(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creatingRef.current || !selected || !name.trim() || !scoringLimit) return;
    creatingRef.current = true;
    setCreatedError("");
    setCreating(true);
    try {
      onCreated(await api<GameResponse>("/api/games", {
        body: { categoryId: selected.id, name: name.trim(), capacity, scoringLimit },
      }));
    } catch (error) {
      setCreatedError(errorMessage(error, "Could not create the room. Check your connection and try again."));
    } finally {
      setCreating(false);
      creatingRef.current = false;
    }
  }

  return (
    <main id="main-content" className="shell home-screen">
      <section className="home-hero" aria-labelledby="home-title">
        <StadiumArt />
        <div className="hero-copy">
          <h1 id="home-title">Find the <em>deep cut.</em></h1>
          <p>An MLB guessing game</p>
        </div>
      </section>

      <div className="home-grid" id="categories">
        <section aria-labelledby="category-title" className="category-section">
          <div className="section-heading">
            <h2 id="category-title">Pick a category</h2>
            <button type="button" className="button secondary random-button" onClick={randomPick} disabled={!ready || !allLists.length}>
              <Shuffle size={17} /> Random pick
            </button>
          </div>

          {catalogError && (
            <Notice>
              {catalogError}{" "}
              <button type="button" className="text-button" onClick={() => { setCatalogError(""); setCatalogAttempt((attempt) => attempt + 1); }}>Try again</button>
            </Notice>
          )}
          {!catalog && !catalogError && <Busy>Loading leaderboards…</Busy>}
          {allLists.length > 0 && (
            <div className="category-grid" role="group" aria-label="Leaderboards">
              {visibleLists.map((category) => <CategoryCard key={category.id} category={category} active={selected?.id === category.id} onSelect={selectList} />)}
            </div>
          )}
          <div className="category-tools">
            {allLists.length > 6 && <button type="button" className="text-button" aria-expanded={showAll} onClick={() => setShowAll((visible) => !visible)}>
              {showAll ? "Show fewer categories" : `Show all ${allLists.length} categories`}
            </button>}
            <a className="builder-jump" href="#build-category">Build a category <ArrowDownRight size={15} /></a>
          </div>
          {catalog && allLists.length === 0 && <p className="muted">Build a leaderboard below to get started.</p>}
        </section>

        <aside className="setup-card panel" id="game-setup" aria-labelledby="setup-title">
          <div className="panel-heading">
            <span className="panel-icon"><UsersRound size={20} /></span>
            <h2 id="setup-title">Set up a game</h2>
          </div>
          {selected && (
            <div className="selected-list">
              <strong>{selected.title}</strong>
            </div>
          )}
          <form className="form-stack" onSubmit={createGame}>
            <label className="field-label">Your name
              <input value={name} onChange={(event) => setName(event.target.value)} disabled={!ready} required maxLength={24} autoComplete="nickname" />
            </label>
            <fieldset className="choice-field" disabled={!ready}>
              <legend>Players</legend>
              <div className="seat-options">
                {[2, 3, 4].map((seats) => (
                  <label key={seats} className={capacity === seats ? "selected" : ""}>
                    <input type="radio" name="capacity" value={seats} aria-label={`${seats} players`} checked={capacity === seats} onChange={() => setCapacity(seats)} />
                    {seats}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="field-label">Scoring limit
              <select value={scoringLimit ?? ""} disabled={!ready || !validCutoffs.length} onChange={(event) => setCutoff(Number(event.target.value))}>
                {!validCutoffs.length && <option value="">Choose a category</option>}
                {validCutoffs.map((limit) => <option key={limit} value={limit}>Top {limit} score</option>)}
              </select>
            </label>
            {createdError && <Notice>{createdError}</Notice>}
            <button type="submit" className="button primary create-button" disabled={!ready || creating || !selected || !scoringLimit || !name.trim()}>
              {creating ? <Busy>Creating game…</Busy> : <>Create game <ArrowRight size={19} /></>}
            </button>
          </form>
          {selected && <SourceDetails key={selected.id} category={selected} />}
        </aside>
        <ListBuilder examples={catalog?.examples ?? []} onBuilt={addList} ready={ready} />
      </div>
    </main>
  );
}

function CategoryCard({ category, active, onSelect }: {
  category: CategoryMeta;
  active: boolean;
  onSelect: (category: CategoryMeta) => void;
}) {
  const imported = isImported(category);
  const pitching = /pitch|strikeout|wins|era /i.test(category.title);
  const Icon = imported ? FileUp : pitching ? Activity : Flame;
  return (
    <button type="button" className={`category-card ${active ? "active" : ""}`} aria-pressed={active} onClick={() => onSelect(category)}>
      <span className="category-top">
        <span className={`category-icon ${imported ? "blue" : pitching ? "green" : "orange"}`}><Icon size={19} /></span>
        <span className="category-check">{active ? <Check size={16} /> : <ArrowRight size={17} />}</span>
      </span>
      <span className="category-title">{category.title}</span>
      {imported && <span className="category-meta">Imported CSV</span>}
    </button>
  );
}

function ListBuilder({ examples, onBuilt, ready }: { examples: string[]; onBuilt: (category: CategoryMeta) => void; ready: boolean }) {
  const [prompt, setPrompt] = useState("");
  const [title, setTitle] = useState("");
  const [csv, setCsv] = useState("");
  const [active, setActive] = useState<"generate" | "import" | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [generationError, setGenerationError] = useState("");
  const [importError, setImportError] = useState("");
  const [built, setBuilt] = useState<"generate" | "import" | null>(null);
  const action = useRef(false);
  const promptInput = useRef<HTMLTextAreaElement>(null);

  async function listRequest(kind: "generate" | "import") {
    if (action.current) return;
    action.current = true;
    setActive(kind);
    setBuilt(null);
    const setError = kind === "generate" ? setGenerationError : setImportError;
    setError("");
    try {
      const body = kind === "generate" ? { prompt: prompt.trim() } : { title: title.trim(), csv };
      const response = await api<ListResponse>(`/api/lists/${kind}`, { body, signal: AbortSignal.timeout(kind === "generate" ? 65_000 : 15_000) });
      onBuilt(response.category);
      setBuilt(kind);
    } catch (error) {
      setError(errorMessage(error, "Could not build the leaderboard. Check your connection and try again."));
    } finally {
      setActive(null);
      action.current = false;
    }
  }

  async function loadFile(file?: File) {
    if (!file) return;
    setImportError("");
    setLoadingFile(true);
    try {
      if (file.size > 180_000) {
        setImportError("Choose a CSV file of 180 KB or less.");
        return;
      }
      setCsv(await file.text());
      if (!title.trim()) setTitle(file.name.replace(/\.csv$/i, "").replace(/[_-]/g, " ").slice(0, 120));
    } catch {
      setImportError("Could not read that file. You can paste the CSV below.");
    } finally {
      setLoadingFile(false);
    }
  }

  return (
    <section className="list-builder panel" id="build-category" aria-labelledby="builder-title">
      <div className="panel-heading">
        <span className="panel-icon"><ListPlus size={21} /></span>
        <h2 id="builder-title">Build a category</h2>
      </div>
      <form className="form-stack" onSubmit={(event) => { event.preventDefault(); if (prompt.trim()) void listRequest("generate"); }}>
        <label className="field-label">Category request
          <textarea ref={promptInput} value={prompt} onChange={(event) => setPrompt(event.target.value)} disabled={!ready} maxLength={600} required rows={2} placeholder="Most home runs from 2000 to 2026" />
        </label>
        {generationError && <Notice>{generationError}</Notice>}
        {built === "generate" && <Notice tone="info">Category ready. <a href="#game-setup">Go to setup</a></Notice>}
        <div className="builder-action">
          <button type="submit" className="button secondary" disabled={!ready || Boolean(active) || !prompt.trim()}>
            {active === "generate" ? <Busy>Building category…</Busy> : <><Search size={17} /> Build category</>}
          </button>
          {examples.length > 0 && <details className="builder-help">
            <summary>Examples &amp; help <ChevronDown size={15} className="disclosure-arrow" /></summary>
            <p className="field-hint">Build from completed Retrosheet seasons, 2000–2026. Add a team or playing-time minimum, or combine counting stats with plus, minus, and decimal multipliers.</p>
            <div className="example-row" aria-label="Example requests">
              {examples.map((example) => <button type="button" key={example} className="example-chip" onClick={() => { setPrompt(example); promptInput.current?.focus(); }}>{example}</button>)}
            </div>
          </details>}
        </div>
      </form>
      <details className="import-details">
        <summary><FileUp size={17} /> Import a CSV <ChevronDown size={16} className="disclosure-arrow" /></summary>
        <form className="form-stack import-form" onSubmit={(event) => { event.preventDefault(); if (title.trim() && csv.trim()) void listRequest("import"); }}>
          <details className="builder-help">
            <summary>CSV format <ChevronDown size={15} className="disclosure-arrow" /></summary>
            <p className="field-hint">List 10–500 players in rank order. Include <code>name</code> and either <code>value</code> or <code>rank</code>. Use <code>mlb_player_id</code> if two players have the same name.</p>
          </details>
          <label className="field-label">List title
            <input value={title} onChange={(event) => setTitle(event.target.value)} disabled={!ready} maxLength={120} placeholder="My baseball leaderboard" required />
          </label>
          <label className="field-label">Upload a CSV file
            <input type="file" accept=".csv,text/csv" disabled={!ready} onChange={(event) => void loadFile(event.currentTarget.files?.[0])} />
          </label>
          <label className="field-label">CSV text
            <textarea value={csv} onChange={(event) => setCsv(event.target.value)} disabled={!ready} rows={4} placeholder={"name,value\nHank Aaron,755\nBabe Ruth,714"} required spellCheck={false} />
          </label>
          {importError && <Notice>{importError}</Notice>}
          {built === "import" && <Notice tone="info">Category ready. <a href="#game-setup">Go to setup</a></Notice>}
          <div><button type="submit" className="button secondary" disabled={!ready || Boolean(active) || loadingFile || !title.trim() || !csv.trim()}>
            {active === "import" ? <Busy>Checking CSV…</Busy> : <><FileUp size={17} /> Import list</>}
          </button></div>
        </form>
      </details>
    </section>
  );
}
