import { ArrowLeft, ChevronDown, CircleAlert, CircleHelp, Database, LoaderCircle } from "lucide-react";
import type { CategoryMeta } from "@/lib/types";

export function Brand({ onHome, accountControl }: { onHome: () => void; accountControl: React.ReactNode }) {
  return (
    <header className="site-header">
      <div className="shell header-inner">
        <a className="brand" href="/" onClick={(event) => { event.preventDefault(); onHome(); }}>
          <span className="brand-mark" aria-hidden="true"><i /></span>
          <span className="brand-text">Deep Cut <span>Baseball</span></span>
        </a>
        <div className="header-actions">
          <details className="rules-disclosure">
            <summary><CircleHelp size={17} /> How to play <ChevronDown size={15} className="disclosure-arrow" /></summary>
            <div className="rules-popover">
              <ol>
                <li>Take turns naming MLB players.</li>
                <li>Within the scoring limit, a guess earns its rank in points.</li>
                <li>Outside the scoring ranks, a guess costs a strike. Three strikes put you out. A repeat guess keeps the turn.</li>
                <li>With two strikes, ranks 101–110 are foul tips. Your turn ends with no points or strike.</li>
                <li>Play until everyone is out or all scoring answers are named. Highest score wins. Ties share the win.</li>
              </ol>
            </div>
          </details>
          {accountControl}
        </div>
      </div>
    </header>
  );
}

export function BackLink({ onClick }: { onClick: () => void }) {
  return <a className="back-link" href="/" onClick={(event) => { event.preventDefault(); onClick(); }}><ArrowLeft size={17} /> Back to categories</a>;
}

export function Notice({ children, tone = "error" }: { children: React.ReactNode; tone?: "error" | "info" }) {
  return <div className={`notice ${tone}`} role={tone === "error" ? "alert" : "status"}><CircleAlert size={18} /><div>{children}</div></div>;
}

export function Busy({ children }: { children: React.ReactNode }) {
  return <span className="busy" role="status"><LoaderCircle size={18} className="spinner" />{children}</span>;
}

const numberFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 });

export function number(value: number) {
  return numberFormat.format(value);
}

export function isImported(category: CategoryMeta) {
  return /csv|user.supplied|import/i.test(category.source.label) || /^(?:import|csv)[-_]/i.test(category.id);
}

function queryValue(value: unknown): string {
  if (value === null || value === undefined) return "None";
  if (Array.isArray(value)) return value.map(queryValue).join(", ");
  if (typeof value === "object") return Object.entries(value).map(([key, item]) => `${queryLabel(key)} ${queryValue(item)}`).join(", ");
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return String(value);
}

function queryLabel(key: string) {
  const spaced = key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function SourceDetails({ category, allowRevealDetails = true }: { category: CategoryMeta; allowRevealDetails?: boolean }) {
  const imported = isImported(category);
  const links = [...new Set(category.source.urls.filter((url) => /^https?:\/\//i.test(url)))];
  const queryFields = Object.entries(category.query ?? {}).filter(([key]) => key !== "title" && key !== "description");
  return (
    <details className="source-details">
      <summary><Database size={16} /> List details <ChevronDown size={16} className="disclosure-arrow" /></summary>
      <div className="source-content">
        <dl>
          <div><dt>Scope</dt><dd>{category.description}</dd></div>
          <div><dt>{category.guessFormat === "player-season" ? "Seasons" : "Players"}</dt><dd>{number(category.count)}</dd></div>
          <div><dt>Source</dt><dd>{category.source.label}</dd></div>
          <div><dt>Snapshot</dt><dd>{category.source.asOf ? category.source.asOf.split("T")[0] : "Date unavailable"}</dd></div>
          <div><dt>Validation</dt><dd>{queryLabel(category.validation.status)}</dd></div>
          <div><dt>Players checked</dt><dd>{number(category.validation.checkedPlayers)}</dd></div>
        </dl>
        {imported && <p>CSV structure and ranks checked. Statistics unverified.</p>}
        {queryFields.length > 0 ? (
          <div className="query-details">
            <h3>Parsed request</h3>
            <dl>{queryFields.map(([key, value]) => <div key={key}><dt>{queryLabel(key)}</dt><dd>{queryValue(value)}</dd></div>)}</dl>
          </div>
        ) : null}
        {allowRevealDetails && category.validation.notes.length > 0 && <ul>{category.validation.notes.map((note, index) => <li key={index}>{note}</li>)}</ul>}
        {allowRevealDetails && links.length > 0 && <ul className="source-links">{links.map((url, index) => <li key={url}><a href={url} target="_blank" rel="noreferrer">{links.length === 1 ? "View source" : `View source ${index + 1}`} ↗</a></li>)}</ul>}
      </div>
    </details>
  );
}

export function StadiumArt() {
  return (
    <div className="stadium-art" aria-hidden="true">
      <div className="field-grid" />
      <div className="field-outline" />
      <div className="field-diamond">
        <i className="base one" /><i className="base two" /><i className="base three" /><i className="base home-base" />
        <i className="pitch-circle" />
      </div>
      <div className="field-arc" />
    </div>
  );
}
