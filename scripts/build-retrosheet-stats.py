#!/usr/bin/env python3
"""Build the compact regular-season Retrosheet dataset for Deep Cut Baseball."""

import argparse
import csv
import hashlib
import http.client
import io
import json
import re
import shutil
import time
import urllib.request
import zipfile
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path


START_YEAR = 2000
END_YEAR = 2026
RELEASE_DATE = "2026-12-11"
RELEASE_URL = "https://www.retrosheet.org/fall2026release.html"
CSV_URL = "https://www.retrosheet.org/downloads/{year}/{year}csvs.zip"
CSV_DOC = "https://www.retrosheet.org/downloads/csvcontents.html"
REGISTER_URL = "https://github.com/chadwickbureau/register"
REGISTER_API = "https://api.github.com/repos/chadwickbureau/register/commits/master"
REGULAR_TYPES = {"regular", "playoff"}

# Retrosheet club codes can change on relocation or rebranding.
FRANCHISES = {
    "ANA": 108, "CAL": 108, "LAA": 108, "ARI": 109, "BAL": 110,
    "BOS": 111, "CHN": 112, "CHC": 112, "CIN": 113, "CLE": 114,
    "COL": 115, "DET": 116, "HOU": 117, "KCA": 118, "KC": 118,
    "LAN": 119, "LAD": 119, "MON": 120, "WAS": 120, "WSN": 120,
    "NYN": 121, "NYM": 121, "OAK": 133, "ATH": 133, "SAC": 133,
    "PIT": 134, "SDN": 135, "SDP": 135, "SEA": 136, "SFN": 137,
    "SFG": 137, "SLN": 138, "STL": 138, "TBA": 139, "TBR": 139,
    "TEX": 140, "TOR": 141, "MIN": 142, "PHI": 143, "ATL": 144,
    "CHA": 145, "CHW": 145, "FLO": 146, "FLA": 146, "MIA": 146,
    "NYA": 147, "NYY": 147, "MIL": 158, "ML4": 158,
}

# The order is the positional data contract consumed by the TypeScript engine.
BATTING = (
    "b_pa", "b_ab", "b_h", "b_d", "b_t", "b_hr", "b_r", "b_rbi",
    "b_w", "b_hbp", "b_sf", "b_k", "b_sb", "b_cs",
)
PITCHING = ("p_ipouts", "p_h", "p_hr", "p_er", "p_w", "p_k", "p_gs", "wp", "save")
# Individual pitcher earned runs need not equal team earned runs.
PITCHING_RECONCILED = ("p_ipouts", "p_h", "p_hr", "p_w", "p_k")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def download(url):
    headers = {"User-Agent": "Deep Cut Baseball offline data import"}
    request = urllib.request.Request(url, headers=headers)
    for attempt in range(3):
        try:
            with urllib.request.urlopen(request, timeout=35) as response:
                return response.read()
        except (OSError, http.client.HTTPException):
            if attempt == 2:
                raise
            time.sleep(1 + attempt)


def archive(url, path):
    if not path.exists():
        content = download(url)
        require(zipfile.is_zipfile(io.BytesIO(content)), f"Invalid ZIP: {url}")
        path.write_bytes(content)
    require(zipfile.is_zipfile(path), f"Invalid cached ZIP: {path}")
    return path


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


@contextmanager
def csv_rows(container, filename):
    matches = [member for member in container.namelist() if Path(member).name == filename]
    require(len(matches) == 1, f"Expected exactly one ZIP member {filename}")
    with container.open(matches[0]) as member:
        with io.TextIOWrapper(member, encoding="utf-8-sig", errors="strict", newline="") as source:
            yield csv.DictReader(source)


def export_rows(container, name):
    matches = [
        member for member in container.namelist()
        if Path(member).name.lower() == name or re.fullmatch(rf"\d{{4}}{name}", Path(member).name.lower())
    ]
    require(len(matches) == 1, f"Expected exactly one season file {name}")
    return csv_rows(container, Path(matches[0]).name)


def number(row, key, context):
    try:
        value = int(row[key])
    except (ValueError, TypeError, KeyError) as error:
        raise ValueError(f"{context}: missing or invalid {key}") from error
    require(value >= 0, f"{context}: negative {key}")
    return value


def flag(row, key, context):
    value = row.get(key)
    require(value in ("", "0", "1"), f"{context}: missing or invalid {key} flag")
    return int(value == "1")


def add(target, values):
    for index, value in enumerate(values):
        target[index] += value


def read_game_info(container, year):
    with export_rows(container, "gameinfo.csv") as rows:
        games = {}
        for row in rows:
            if row["gametype"] not in REGULAR_TYPES:
                continue
            gid = row["gid"]
            require(gid not in games, f"{year}: duplicate regular-season game {gid}")
            require(row["box"] == "y", f"{year}: missing box score for {gid}")
            games[gid] = row
    clubs = {r[field] for r in games.values() for field in ("visteam", "hometeam")}
    unknown = clubs - FRANCHISES.keys()
    require(not unknown, f"{year}: unmapped Retrosheet teams {sorted(unknown)}")
    require(len(clubs) == len({FRANCHISES[t] for t in clubs}) == 30, f"{year}: expected 30 franchises")
    return games


def role_stats(container, name, fields, games):
    batting = name == "batting.csv"
    measure = BATTING if batting else PITCHING_RECONCILED
    indexes = [fields.index(key) for key in measure]
    sums = defaultdict(lambda: [0] * len(fields))
    by_game = defaultdict(lambda: [0] * len(measure))
    appearances = defaultdict(set)
    decisions = defaultdict(lambda: {"wp": [], "save": [], "p_gs": []})
    count = 0
    with export_rows(container, name) as rows:
        for row in rows:
            gid = row["gid"]
            if row.get("stattype") != "value" or gid not in games:
                continue
            require(row["gametype"] in REGULAR_TYPES, f"{gid}: mismatched role game type")
            team = row["team"]
            game = games[gid]
            require(team in (game["visteam"], game["hometeam"]), f"{gid}: unexpected team")
            person = row["id"]
            require(bool(person), f"{gid}: missing player ID")
            game_team = (gid, team)
            combinations = appearances[game_team]
            require(person not in combinations, f"{gid}: duplicate {name} player/team row")
            combinations.add(person)
            values = [
                flag(row, key, gid) if key in ("p_gs", "wp", "save") else number(row, key, gid)
                for key in fields
            ]
            add(by_game[game_team], [values[index] for index in indexes])
            if batting:
                # Defensive-only appearances have all-zero batting lines.
                if any(values):
                    add(sums[(team, person)], values)
            else:
                add(sums[(team, person)], values)
                for key, value in zip(fields, values):
                    if key in decisions[gid] and value == 1:
                        decisions[gid][key].append((team, person))
            count += 1
    expected = {(gid, row[col]) for gid, row in games.items() for col in ("visteam", "hometeam")}
    require(by_game.keys() == expected, f"{name}: incomplete game/team coverage")
    return sums, dict(by_game), decisions, count


def confirm_team_stats(container, games, batting_totals, pitching_totals):
    seen = set()
    with export_rows(container, "teamstats.csv") as rows:
        for row in rows:
            gid = row["gid"]
            if gid not in games or row.get("stattype") != "value":
                continue
            key = (gid, row["team"])
            require(key not in seen, f"{gid}: duplicate team total")
            require(key in batting_totals and key in pitching_totals, f"{gid}: unexpected team total")
            seen.add(key)
            for columns, totals in ((BATTING, batting_totals), (PITCHING_RECONCILED, pitching_totals)):
                for column, player_sum in zip(columns, totals[key]):
                    team_total = number(row, column, gid)
                    require(
                        player_sum == team_total,
                        f"{gid}: {column} player sum {player_sum} differs from team total {team_total}",
                    )
    require(seen == batting_totals.keys() == pitching_totals.keys(), "Missing independent team totals")


def confirm_decisions(games, decisions):
    for gid, row in games.items():
        actual = decisions[gid]
        for key in ("wp", "save"):
            pitchers = {person for _, person in actual[key]}
            expected = {row[key]} if row[key] else set()
            require(len(actual[key]) == len(expected) and pitchers == expected, f"{gid}: {key} mismatch")
        teams = {team for team, _ in actual["p_gs"]}
        require(len(actual["p_gs"]) == 2 and teams == {row["visteam"], row["hometeam"]}, f"{gid}: starting pitchers mismatch")


def read_season(cache_dir, year):
    path = archive(CSV_URL.format(year=year), cache_dir / f"{year}csvs.zip")
    with zipfile.ZipFile(path) as container:
        games = read_game_info(container, year)
        batting, batting_game, _, batting_count = role_stats(container, "batting.csv", BATTING, games)
        pitching, pitching_game, decisions, pitching_count = role_stats(container, "pitching.csv", PITCHING, games)
        confirm_team_stats(container, games, batting_game, pitching_game)
        confirm_decisions(games, decisions)
        wanted = {person for _, person in batting} | {person for _, person in pitching}
        names = defaultdict(set)
        with export_rows(container, "allplayers.csv") as rows:
            for row in rows:
                if row["id"] in wanted:
                    name = " ".join(f'{row["first"]} {row["last"]}'.split())
                    if name:
                        names[row["id"]].add(name)
        require(names.keys() == wanted, f"{year}: missing Retrosheet roster names")
    audit = {
        "year": year, "sha256": sha256(path), "games": len(games),
        "tiebreakers": sum(r["gametype"] == "playoff" for r in games.values()),
        "teamGamesChecked": len(batting_game), "battingGameRows": batting_count,
        "pitchingGameRows": pitching_count, "battingPlayerTeams": len(batting),
        "pitchingPlayerTeams": len(pitching),
        "leagueHomeRuns": sum(values[BATTING.index("b_hr")] for values in batting.values()),
        "leaguePitchingOuts": sum(values[PITCHING.index("p_ipouts")] for values in pitching.values()),
    }
    return year, batting, pitching, names, audit


def register_archive(cache_dir, ref):
    if ref is None:
        path = cache_dir / "register-ref.txt"
        if not path.exists():
            ref = json.loads(download(REGISTER_API))["sha"]
            path.write_text(f"{ref}\n", encoding="utf-8")
        else:
            ref = path.read_text(encoding="utf-8").strip()
    require(bool(re.fullmatch("[0-9a-f]{40}", ref)), "Register ref must be a full Git commit ID")
    bundle = cache_dir / f"register-{ref}.zip"
    if bundle.exists():
        require(zipfile.is_zipfile(bundle), f"Invalid cached Register ZIP: {bundle}")
        return ref, bundle

    # Keep the 16 smaller downloads independently cacheable.
    parts_dir = cache_dir / f"register-csv-{ref}"
    parts_dir.mkdir(exist_ok=True)

    def fetch_part(part):
        path = parts_dir / f"people-{part}.csv"
        if not path.exists():
            url = f"https://raw.githubusercontent.com/chadwickbureau/register/{ref}/data/{path.name}"
            content = download(url)
            require(b"key_retro" in content.split(b"\n", 1)[0], f"Invalid Register CSV: {url}")
            path.write_bytes(content)
        return path

    with ThreadPoolExecutor(max_workers=4) as pool:
        parts = list(pool.map(fetch_part, "0123456789abcdef"))
    pending = bundle.with_suffix(".part")
    with zipfile.ZipFile(pending, "w") as zipped:
        for path in parts:
            entry = zipfile.ZipInfo(f"data/{path.name}")
            entry.compress_type = zipfile.ZIP_DEFLATED
            with path.open("rb") as source, zipped.open(entry, "w") as destination:
                shutil.copyfileobj(source, destination)
    pending.replace(bundle)
    return ref, bundle


def read_register(path, retro_ids):
    candidates = defaultdict(set)
    birth_years = defaultdict(set)
    with zipfile.ZipFile(path) as container:
        for part in "0123456789abcdef":
            with csv_rows(container, f"people-{part}.csv") as rows:
                for row in rows:
                    retro_id = row["key_retro"]
                    if retro_id not in retro_ids:
                        continue
                    mlbam = row["key_mlbam"]
                    if mlbam.isdigit() and int(mlbam) > 0:
                        candidates[retro_id].add(str(int(mlbam)))
                    year = row["birth_year"]
                    if year.isdigit() and 1840 <= int(year) <= END_YEAR:
                        birth_years[retro_id].add(int(year))
    use_counts = Counter(
        identifier for identifiers in candidates.values() for identifier in identifiers
    )
    by_retro = {}
    for retro_id in retro_ids:
        ids = candidates[retro_id]
        unique = next(iter(ids)) if len(ids) == 1 else None
        by_retro[retro_id] = unique if unique and use_counts[unique] == 1 else f"retro:{retro_id}"
    years = {person: next(iter(values)) for person, values in birth_years.items() if len(values) == 1}
    return by_retro, years


def build_output(seasons, identifiers, birthyears):
    hitting = []
    pitching = []
    names = defaultdict(Counter)
    for year, hit, pit, annual_names, _ in seasons:
        for target, totals in ((hitting, hit), (pitching, pit)):
            for (team, player), values in sorted(totals.items(), key=lambda entry: (FRANCHISES[entry[0][0]], identifiers[entry[0][1]])):
                target.append([year, FRANCHISES[team], identifiers[player], *values])
        for player, values in annual_names.items():
            for name in values:
                names[player][name] = max(names[player][name], year)
    directory = []
    for retro_id, valid_names in names.items():
        name = min(valid_names, key=lambda value: (-valid_names[value], value.casefold(), value))
        entry = {"id": identifiers[retro_id], "name": name}
        if retro_id in birthyears:
            entry["birthYear"] = birthyears[retro_id]
        aliases = sorted(set(valid_names) - {name}, key=lambda value: (value.casefold(), value))
        if aliases:
            entry["aliases"] = aliases
        directory.append(entry)
    directory.sort(key=lambda entry: entry["id"])
    require(len({entry["id"] for entry in directory}) == len(directory), "Duplicate directory ID")
    for rows in (hitting, pitching):
        require(len({tuple(row[:3]) for row in rows}) == len(rows), "Duplicate franchise/season/player aggregate")
    return hitting, pitching, directory


def write_json(path, value, compact=True):
    path.parent.mkdir(parents=True, exist_ok=True)
    format_options = {"separators": (",", ":")} if compact else {"indent": 2}
    with path.open("w", encoding="utf-8", newline="\n") as destination:
        json.dump(value, destination, ensure_ascii=False, **format_options)
        destination.write("\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache-dir", required=True, type=Path, help="Local cache for source ZIP archives")
    parser.add_argument("--output-dir", type=Path, default=Path("data"))
    parser.add_argument("--audit-output", type=Path)
    parser.add_argument("--register-ref", help="Optional pinned Chadwick Register commit")
    options = parser.parse_args()
    options.cache_dir.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(max_workers=6) as pool:
        register = pool.submit(register_archive, options.cache_dir, options.register_ref)
        seasons = list(pool.map(lambda year: read_season(options.cache_dir, year), range(START_YEAR, END_YEAR + 1)))
        ref, register_path = register.result()
    retro_ids = {person for _, _, _, season_names, _ in seasons for person in season_names}
    identifiers, birthyears = read_register(register_path, retro_ids)
    hitting, pitching, directory = build_output(seasons, identifiers, birthyears)
    stats = {
        "startYear": START_YEAR, "endYear": END_YEAR, "asOf": RELEASE_DATE,
        "sourceUrls": [RELEASE_URL, CSV_DOC, f"{REGISTER_URL}/tree/{ref}"],
        "hitting": hitting, "pitching": pitching,
    }
    write_json(options.output_dir / "retrosheet-stats.json", stats)
    write_json(options.output_dir / "retrosheet-players.json", directory)
    # Numeric IDs come from the separately licensed Chadwick Register, not a live MLB API.
    audit = {
        "startYear": START_YEAR, "endYear": END_YEAR,
        "battingPlayerTeamSeasons": len(hitting), "pitchingPlayerTeamSeasons": len(pitching),
        "playerCount": len(directory),
        "retrosheetFallbackIds": sum(value.startswith("retro:") for value in identifiers.values()),
        "birthYears": len(birthyears),
        "registerRef": ref, "registerSha256": sha256(register_path),
        "seasonAudit": [record for _, _, _, _, record in seasons],
    }
    if options.audit_output:
        write_json(options.audit_output, audit, compact=False)
    print(json.dumps({key: value for key, value in audit.items() if key != "seasonAudit"}))


if __name__ == "__main__":
    main()
