"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  Activity, ArrowDownRight, ArrowRight, Check, ChevronDown, FileUp, Flame, ListPlus,
  Radio, Search, Shuffle, UsersRound,
} from "lucide-react";
import type { CategoryMeta, GameResponse } from "@/lib/types";
import { api, errorMessage } from "./api";
import { Busy, isImported, Notice, number, SourceDetails, StadiumArt } from "./ui";

type Catalog = { categories: CategoryMeta[]; examples: string[] };
type ListResponse = { category: CategoryMeta };
const limits = [10, 25, 50, 100, 250, 500];

export function HomeScreen({ initial, onCreated }: {
  initial: CategoryMeta | null;
  onCreated: (response: GameResponse) => void;
}) {
  const [catalog, setCatalog] = useState<Catalog>();
  const [catalogError, setCatalogError] = useState("");
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const [customLists, setCustomLists] = useState<CategoryMeta[]>(initial ? [initial] : []);
  const [selected, setSelected] = useState<CategoryMeta | null>(initial);
  const [name, setName] = useState("");
  const [capacity, setCapacity] = useState(2);
  const [cutoff, setCutoff] = useState(100);
  const [createdError, setCreatedError] = useState("");
  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    api<Catalog>("/api/catalog", { signal: controller.signal }).then((response) => {
      if (controller.signal.aborted) return;
      setCatalog(response);
      setSelected((current) => current ?? response.categories[0] ?? null);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setCatalogError(errorMessage(error, "Could not load categories. Check your connection and try again."));
    });
    return () => controller.abort();
  }, [catalogAttempt]);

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
          <p className="eyebrow hero-eyebrow"><span className="status-dot" /> MLB leaderboard game</p>
          <h1 id="home-title">Find the <em>deep cut.</em></h1>
          <p>Pick a stat. Name an MLB player. The deeper the rank, the bigger the score.</p>
        </div>
        <a className="hero-down" href="#categories" aria-label="Choose a category"><ArrowDownRight size={24} /></a>
      </section>

      <div className="home-grid" id="categories">
        <section aria-labelledby="category-title" className="category-section">
          <div className="section-heading">
            <div>
              <h2 id="category-title">Pick a category</h2>
              <p>Choose a leaderboard to play.</p>
            </div>
            <button type="button" className="button secondary random-button" onClick={randomPick} disabled={!allLists.length}>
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
              {visibleLists.map((category) => <CategoryCard key={category.id} category={category} active={selected?.id === category.id} onSelect={selectList} custom={customLists.some((list) => list.id === category.id) && !readyLists.some((list) => list.id === category.id)} />)}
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
            <div><h2 id="setup-title">Set up a game</h2><p>Play with 2–4 people.</p></div>
          </div>
          {selected && (
            <div className="selected-list">
              <span className="eyebrow">Selected category</span>
              <strong>{selected.title}</strong>
            </div>
          )}
          <form className="form-stack" onSubmit={createGame}>
            <label className="field-label">Your name
              <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Enter your name" required maxLength={24} autoComplete="nickname" />
            </label>
            <fieldset className="choice-field">
              <legend>Players</legend>
              <div className="seat-options">
                {[2, 3, 4].map((seats) => (
                  <label key={seats} className={capacity === seats ? "selected" : ""}>
                    <input type="radio" name="capacity" value={seats} checked={capacity === seats} onChange={() => setCapacity(seats)} />
                    {seats} players
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="field-label">Scoring limit
              <select value={scoringLimit ?? ""} disabled={!validCutoffs.length} onChange={(event) => setCutoff(Number(event.target.value))}>
                {!validCutoffs.length && <option value="">Choose a category</option>}
                {validCutoffs.map((limit) => <option key={limit} value={limit}>Top {limit} score</option>)}
              </select>
            </label>
            {scoringLimit && <p className="field-hint">Ranks 1–{scoringLimit} earn points. Guesses outside those ranks cost a strike.</p>}
            {createdError && <Notice>{createdError}</Notice>}
            <button type="submit" className="button primary create-button" disabled={creating || !selected || !scoringLimit || !name.trim()}>
              {creating ? <Busy>Creating game…</Busy> : <>Create game <ArrowRight size={19} /></>}
            </button>
          </form>
          {selected && <SourceDetails key={selected.id} category={selected} open={customLists.some((category) => category.id === selected.id) && !readyLists.some((category) => category.id === selected.id) ? true : undefined} />}
        </aside>
        <ListBuilder examples={catalog?.examples ?? []} onBuilt={addList} />
      </div>
    </main>
  );
}

function CategoryCard({ category, active, onSelect, custom }: {
  category: CategoryMeta;
  active: boolean;
  onSelect: (category: CategoryMeta) => void;
  custom: boolean;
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
      {custom && <span className="category-description">{category.description}</span>}
      <span className="category-meta">{number(category.count)} players {imported && "· Imported CSV"}</span>
    </button>
  );
}

function ListBuilder({ examples, onBuilt }: { examples: string[]; onBuilt: (category: CategoryMeta) => void }) {
  const [prompt, setPrompt] = useState("");
  const [title, setTitle] = useState("");
  const [csv, setCsv] = useState("");
  const [fileName, setFileName] = useState("");
  const [active, setActive] = useState<"generate" | "import" | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [generationError, setGenerationError] = useState("");
  const [importError, setImportError] = useState("");
  const [built, setBuilt] = useState<{ category: CategoryMeta; kind: "generate" | "import" } | null>(null);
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
      setBuilt({ category: response.category, kind });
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
      setFileName(file.name);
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
        <div><h2 id="builder-title">Build a category</h2><p>Describe a leaderboard using MLB batting or pitching stats.</p></div>
      </div>
      <form className="form-stack" onSubmit={(event) => { event.preventDefault(); if (prompt.trim()) void listRequest("generate"); }}>
        <label className="field-label">Category request
          <textarea ref={promptInput} value={prompt} onChange={(event) => setPrompt(event.target.value)} maxLength={600} required rows={2} placeholder="Top 500 home run hitters from 2000 to 2026" />
        </label>
        {examples.length > 0 && <div className="example-row" aria-label="Example requests">
          <span className="field-hint">Try an example</span>
          {examples.map((example) => <button type="button" key={example} className="example-chip" onClick={() => { setPrompt(example); promptInput.current?.focus(); }}>{example}</button>)}
        </div>}
        <p className="field-hint">You can specify seasons, stats earned for a team, and minimum playing time for rate stats. New research can take up to a minute.</p>
        {generationError && <Notice>{generationError}</Notice>}
        {built?.kind === "generate" && <Notice tone="info"><strong>{built.category.title}</strong> is selected for your game. <a href="#game-setup">Go to setup</a></Notice>}
        <div className="builder-action">
          <button type="submit" className="button secondary" disabled={Boolean(active) || !prompt.trim()}>
            {active === "generate" ? <Busy>Building category…</Busy> : <><Search size={17} /> Build category</>}
          </button>
          {active === "generate" && <span className="fetching"><Radio size={15} /> Fetching and checking official MLB data…</span>}
        </div>
      </form>
      <details className="import-details">
        <summary><FileUp size={17} /> Import a CSV <ChevronDown size={16} className="disclosure-arrow" /></summary>
        <form className="form-stack import-form" onSubmit={(event) => { event.preventDefault(); if (title.trim() && csv.trim()) void listRequest("import"); }}>
          <p className="field-hint">Provide 10–500 players in rank order. Include <code>name</code> and at least one of <code>value</code> or <code>rank</code>. You can add <code>mlb_player_id</code> to distinguish players with the same name.</p>
          <label className="field-label">List title
            <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} placeholder="My baseball leaderboard" required />
          </label>
          <label className="field-label">Upload a CSV file
            <input type="file" accept=".csv,text/csv" onChange={(event) => void loadFile(event.currentTarget.files?.[0])} />
          </label>
          {fileName && <span className="field-hint" role="status">Loaded {fileName}</span>}
          <label className="field-label">CSV text
            <textarea value={csv} onChange={(event) => setCsv(event.target.value)} rows={4} placeholder={"name,value\nHank Aaron,755\nBabe Ruth,714"} required spellCheck={false} />
          </label>
          {importError && <Notice>{importError}</Notice>}
          {built?.kind === "import" && <Notice tone="info"><strong>{built.category.title}</strong> is selected for your game. <a href="#game-setup">Go to setup</a></Notice>}
          <div><button type="submit" className="button secondary" disabled={Boolean(active) || loadingFile || !title.trim() || !csv.trim()}>
            {active === "import" ? <Busy>Checking CSV…</Busy> : <><FileUp size={17} /> Import list</>}
          </button></div>
        </form>
      </details>
    </section>
  );
}
