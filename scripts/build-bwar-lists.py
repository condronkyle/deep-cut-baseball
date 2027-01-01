#!/usr/bin/env python3
"""Build the ready bWAR rankings from pinned local source downloads."""

import argparse
import csv
import hashlib
import io
import json
import unicodedata
import zipfile
from collections import Counter, defaultdict
from decimal import Decimal
from pathlib import Path


YEAR = 2026
LIMIT = 500
PLAYOFF_LIMIT = 100
TEAM_WINDOWS = [("NYY", "Yankees", 1998, 2009), ("SEA", "Mariners", 2019, 2026)]
BREF = "https://www.baseball-reference.com/"
LAHMAN = "https://sabr.org/lahman-database/"
LAHMAN_LICENSE = "https://creativecommons.org/licenses/by-sa/3.0/"
CHADWICK = "https://github.com/chadwickbureau/register"
RETROSHEET = "https://www.retrosheet.org/downloads/csvdownloads.html"
RETRO_RELEASE = "https://www.retrosheet.org/fall2026release.html"
TEAM_ALIASES = {
    "ANA": "LAA", "CHA": "CHW", "CHN": "CHC", "KCA": "KCR", "LAN": "LAD",
    "NYA": "NYY", "NYN": "NYM", "SDN": "SDP", "SFN": "SFG", "SLN": "STL",
    "TBA": "TBR", "WAS": "WSN",
}
REGULAR_TYPES = {"regular", "playoff"}
POSTSEASON_TYPES = {"wildcard", "divisionseries", "lcs", "worldseries"}


def checked(condition, message):
    if not condition:
        raise ValueError(message)


def rows(path):
    with path.open(encoding="utf-8-sig", newline="") as source:
        yield from csv.DictReader(source)


def archive_rows(path, year, table):
    with zipfile.ZipFile(path) as archive:
        with archive.open(f"{year}{table}.csv") as source:
            yield from csv.DictReader(io.TextIOWrapper(source, encoding="utf-8-sig"))


def fingerprint(path):
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    return {"bytes": path.stat().st_size, "sha256": digest.hexdigest()}


def hundredths(value):
    if value in {"", "NULL"}:
        return None
    scaled = Decimal(value) * 100
    checked(scaled == int(scaled), "Published WAR has more than two decimal places")
    return int(scaled)


def stat(value):
    return 0 if value in {"", "NULL"} else int(value)


def mlb_id(value):
    return str(int(value)) if value.isdecimal() and int(value) else None


def normalized_name(name):
    return "".join(
        char for char in unicodedata.normalize("NFKD", name.casefold())
        if not unicodedata.combining(char)
    )


def current_team(team):
    return TEAM_ALIASES.get(team, team)


def credited_war_sources(roles):
    return [BREF + f"data/war_daily_{role}.txt" for role in roles] + [
        BREF + "about/war_explained.shtml",
        BREF + "about/war_explained_comparison.shtml",
    ]


def category(identifier, title, description, source, urls, as_of, count, notes, entries, **extra):
    return {
        "id": identifier,
        "title": title,
        "description": description,
        "source": {"label": source, "urls": urls, "asOf": as_of},
        "validation": {"status": "verified", "checkedPlayers": count, "notes": notes},
        "entries": entries,
        **extra,
    }


def rank_entries(values, people, seasonal=False, limit=LIMIT):
    def sort_key(item):
        key, score = item
        player, year = key if seasonal else (key, YEAR)
        name, identifier = people[player]["name"], people[player]["id"]
        return (-score, -year, normalized_name(name), name,
                (0, int(identifier)) if identifier.isdecimal() else (1, identifier))

    ranking = sorted(values.items(), key=sort_key)
    if limit is None:
        checked(bool(ranking), "The verified player pool is empty")
        limit = len(ranking)
    else:
        checked(len(ranking) > limit, f"Not enough candidates to prove a top-{limit} cutoff")
    result = []
    previous = None
    for index, (key, score) in enumerate(ranking[:limit], 1):
        player, year = key if seasonal else (key, None)
        if score != previous:
            rank = index
        entry = {"playerId": people[player]["id"], "name": people[player]["name"],
                 "value": score / 100, "rank": rank}
        if seasonal:
            entry["season"] = year
        result.append(entry)
        previous = score
    ids = {(entry["playerId"], entry.get("season")) for entry in result}
    checked(len(ids) == limit, "The selected entries have conflicting player identities")
    cutoff_score = ranking[limit - 1][1]
    cutoff = {
        "scoreCents": cutoff_score,
        "rank": result[-1]["rank"],
        "firstExcludedCents": ranking[limit][1] if limit < len(ranking) else None,
        "tiesAtCutoff": sum(score == cutoff_score for _, score in ranking),
        "selectedTies": sum(score == cutoff_score for _, score in ranking[:limit]),
    }
    return result, cutoff


def load_war(batting, pitching):
    names, direct_ids = {}, defaultdict(set)
    position, combined = Counter(), Counter()
    batting_pa = Counter()
    modern = {"batting": [], "pitching": []}
    counts = {}
    leagues = set()
    for role, path in [("batting", batting), ("pitching", pitching)]:
        stints, years = set(), set()
        missing = 0
        for row in rows(path):
            player = row["player_ID"]
            year = int(row["year_ID"])
            stint = (player, year, row["team_ID"], row["stint_ID"], row["lg_ID"])
            checked(stint not in stints, f"Duplicate {role} WAR stint")
            stints.add(stint)
            years.add(year)
            leagues.add(row["lg_ID"])
            names[player] = row["name_common"]
            if identifier := mlb_id(row["mlb_ID"]):
                direct_ids[player].add(identifier)
            if role == "batting":
                batting_pa[player, year] += stat(row["PA"])
            if year == YEAR:
                modern[role].append(row)
            value = hundredths(row["WAR"])
            if value is None:
                missing += 1
                continue
            combined[player, year] += value
            if role == "batting":
                position[player] += value
        checked(years == set(range(1871, YEAR + 1)), f"Incomplete {role} WAR year coverage")
        counts[role] = {"stints": len(stints), "unpublishedValues": missing}
    checked(all(len(ids) == 1 for ids in direct_ids.values()), "Conflicting MLB IDs in WAR exports")
    return names, direct_ids, position, combined, batting_pa, modern, counts, leagues


def register_rows(path):
    if path.is_dir():
        files = sorted(path.glob("people-?.csv"))
        checked(len(files) == 16, "Expected all 16 Chadwick Register files")
        for file in files:
            yield from rows(file)
        return
    with zipfile.ZipFile(path) as archive:
        members = sorted(member for member in archive.namelist()
                         if member.rsplit("/", 1)[-1] in {f"people-{i:x}.csv" for i in range(16)})
        checked(len(members) == 16, "Expected all 16 Chadwick Register files")
        for member in members:
            with archive.open(member) as source:
                yield from csv.DictReader(io.TextIOWrapper(source, encoding="utf-8-sig"))


def load_people(path, register, names, direct_ids):
    lahman_key, people = {}, {}
    aliases, birth_years, register_ids = defaultdict(set), {}, defaultdict(set)
    lahman_retro, register_retro = defaultdict(set), defaultdict(set)
    direct_by_id = {next(iter(ids)): player for player, ids in direct_ids.items()}
    checked(len(direct_by_id) == len(direct_ids), "A WAR export MLB ID identifies more than one player")

    for row in rows(path):
        bref = row["bbrefID"]
        if not bref:
            continue
        previous = lahman_key.setdefault(row["playerID"], bref)
        checked(previous == bref, "Conflicting Lahman-to-Baseball-Reference identity")
        if row["retroID"] and bref in names:
            lahman_retro[row["retroID"]].add(bref)
        if row["birthYear"].isdecimal():
            birth_years[bref] = int(row["birthYear"])

    for row in register_rows(register):
        retro = row["key_retro"]
        identifier = mlb_id(row["key_mlbam"])
        lahman_options = lahman_retro.get(retro, set())
        bref = direct_by_id.get(identifier) or row["key_bbref"] or (
            next(iter(lahman_options)) if len(lahman_options) == 1 else None
        )
        if bref not in names:
            continue
        if retro:
            register_retro[retro].add(bref)
        if identifier:
            register_ids[bref].add(identifier)
        if row["birth_year"].isdecimal():
            birth_years.setdefault(bref, int(row["birth_year"]))

    retro_to_bref = {}
    for retro in register_retro.keys() | lahman_retro.keys():
        options = register_retro.get(retro) or lahman_retro[retro]
        if len(options) == 1:
            bref = next(iter(options))
            retro_to_bref[retro] = bref
            aliases[bref].add(retro)

    for player, name in names.items():
        official = direct_ids.get(player, set())
        registered = register_ids.get(player, set())
        # Baseball-Reference's own MLB ID takes precedence for its published stints.
        ids = official or registered
        if len(ids) == 1:
            identifier = next(iter(ids))
        elif len(aliases[player]) == 1:
            identifier = f"retro:{next(iter(aliases[player]))}"
        else:
            identifier = f"bref:{player}"
        person = {"id": identifier, "name": name}
        if player in birth_years:
            person["birthYear"] = birth_years[player]
        people[player] = person
    return people, lahman_key, retro_to_bref


def load_home_runs(lahman, archives, first_year, lahman_key, retro_to_bref, leagues):
    home_runs, coverage, years = Counter(), set(), {}
    for row in rows(lahman):
        year = int(row["yearID"])
        player = lahman_key.get(row["playerID"])
        if year >= first_year or row["lgID"] not in leagues or not player:
            continue
        checked(stat(row["HR"]) >= 0, "Negative Lahman home-run total")
        checked(row["HR"] not in {"", "NULL"} or stat(row["AB"]) == 0,
                "Unpublished Lahman home runs with positive at-bats")
        home_runs[player] += stat(row["HR"])
        if row["HR"] not in {"", "NULL"}:
            coverage.add((player, year))

    for year in range(first_year, YEAR + 1):
        path = archives / f"{year}csvs.zip"
        team_stats, keys = Counter(), set()
        for row in archive_rows(path, year, "batting"):
            if row["gametype"] not in REGULAR_TYPES or row["stattype"] != "value":
                continue
            key = (row["gid"], row["team"], row["id"])
            checked(key not in keys, f"Duplicate Retrosheet batting row in {year}")
            keys.add(key)
            player = retro_to_bref.get(row["id"])
            homers = int(row["b_hr"])
            checked(homers >= 0, f"Negative Retrosheet home-run value in {year}")
            team_stats[row["gid"], row["team"]] += homers
            if player:
                coverage.add((player, year))
                home_runs[player] += homers
            else:
                checked(homers == 0, f"Unmatched Retrosheet home run in {year}")
        team_reference = {}
        for row in archive_rows(path, year, "teamstats"):
            if row["gametype"] not in REGULAR_TYPES or row["stattype"] != "value":
                continue
            key = (row["gid"], row["team"])
            checked(key not in team_reference, f"Duplicate Retrosheet team totals in {year}")
            team_reference[key] = int(row["b_hr"])
        scheduled_teams = {
            (row["gid"], row[column])
            for row in archive_rows(path, year, "gameinfo")
            if row["gametype"] in REGULAR_TYPES
            for column in ("hometeam", "visteam")
        }
        checked(len(scheduled_teams) > 0 and team_stats == team_reference == {
            key: team_reference.get(key, 0) for key in scheduled_teams
        }, f"Retrosheet player and team home runs do not reconcile in {year}")
        years[year] = {"games": len(scheduled_teams) // 2, "homeRuns": sum(team_stats.values()),
                       "source": fingerprint(path)}
    return home_runs, coverage, years


def postseason_team_war(modern, archive):
    scheduled = list(archive_rows(archive, YEAR, "gameinfo"))
    regular = {current_team(r[column]) for r in scheduled if r["gametype"] in REGULAR_TYPES
               for column in ("hometeam", "visteam")}
    postseason = [r for r in scheduled if r["gametype"] in POSTSEASON_TYPES]
    playoff = {current_team(r[column]) for r in postseason for column in ("hometeam", "visteam")}
    checked(len(regular) == 30 and len(playoff) == 12 and playoff <= regular,
            "Incomplete Retrosheet regular-season or 2026 postseason team coverage")
    candidates = {"playoff": Counter(), "nonPlayoff": Counter()}
    roles = {scope: Counter() for scope in candidates}
    omissions = {scope: Counter() for scope in candidates}
    for role, rows2026 in modern.items():
        checked({r["team_ID"] for r in rows2026} == regular, f"2026 {role} WAR clubs differ")
        bref_key, retro_key = ("PA", "b_pa") if role == "batting" else ("IPouts", "p_ipouts")
        bref_counts, retro_counts = Counter(), Counter()
        for row in rows2026:
            team = row["team_ID"]
            bref_counts[team] += stat(row[bref_key])
            scope = "playoff" if team in playoff else "nonPlayoff"
            value = hundredths(row["WAR"])
            if value is None:
                checked(stat(row[bref_key]) == 0, f"Unpublished 2026 WAR with {role} playing time")
                omissions[scope][role] += 1
                continue
            roles[scope][role] += 1
            candidates[scope][row["player_ID"]] += value
        for row in archive_rows(archive, YEAR, "teamstats"):
            if row["gametype"] in REGULAR_TYPES and row["stattype"] == "value":
                retro_counts[current_team(row["team"])] += int(row[retro_key])
        checked(bref_counts == retro_counts, f"2026 {role} playing time does not reconcile by club")
    checks = {}
    for scope, eligible in [("playoff", playoff), ("nonPlayoff", regular - playoff)]:
        checks[scope] = {"playoffTeams": len(playoff), "postseasonGames": len(postseason),
                         "eligibleTeams": len(eligible), "eligibleStints": dict(roles[scope]),
                         "unpublishedZeroPlayingTime": dict(omissions[scope])}
    return candidates, checks


def team_window_war(batting, pitching, archives, retro_to_bref, team, seasons):
    scores = Counter()
    appearances = set()
    playing_time = defaultdict(Counter)
    stint_counts = Counter()
    unpublished = Counter()
    roles = [("batting", batting, "PA", "b_pa"), ("pitching", pitching, "IPouts", "p_ipouts")]

    for role, source, bref_field, _ in roles:
        stints = set()
        for row in rows(source):
            year = int(row["year_ID"])
            if row["team_ID"] != team or year not in seasons:
                continue
            player = row["player_ID"]
            stint = (year, player, row["stint_ID"])
            checked(stint not in stints and row["lg_ID"] == "AL", f"Invalid {team} {role} stint in {year}")
            stints.add(stint)
            appearances.add((year, player))
            time = stat(row[bref_field])
            playing_time[role, year][player] += time
            war = hundredths(row["WAR"])
            if war is None:
                checked(time == 0, f"Unpublished {team} {role} WAR with playing time in {year}")
                unpublished[role] += 1
            else:
                scores[player] += war
        stint_counts[role] = len(stints)

    years = {}
    for year in seasons:
        archive = archives / f"{year}csvs.zip"
        players = set()
        summary = {"source": fingerprint(archive)}
        for role, _, bref_field, retro_field in roles:
            totals = Counter()
            for row in archive_rows(archive, year, role):
                if row["gametype"] not in REGULAR_TYPES or row["stattype"] != "value" or current_team(row["team"]) != team:
                    continue
                player = retro_to_bref.get(row["id"])
                checked(player is not None, f"Unmapped {team} player in {year} Retrosheet {role}")
                players.add(player)
                totals[player] += stat(row[retro_field])
            checked(+totals == +playing_time[role, year], f"{team} {bref_field} differs by player in {year}")
            summary[bref_field] = sum(totals.values())
        checked(bool(players) and players == {player for season, player in appearances if season == year},
                f"{team} player pool does not match Retrosheet in {year}")
        years[year] = {**summary, "players": len(players)}

    checked(set(scores) == {player for _, player in appearances}, f"A {team} player has no published WAR total")
    checked(10 <= len(scores) <= LIMIT, f"The {team} pool does not fit the ready category")
    return scores, {"playerSeasons": len(appearances), "stints": stint_counts, "unpublishedZeroPlayingTime": unpublished,
                    "years": years}


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    for name in ("war-batting", "war-pitching", "lahman-batting", "lahman-people",
                 "register", "retrosheet-dir", "data-dir", "audit"):
        cli.add_argument("--" + name, required=True, type=Path)
    cli.add_argument("--retrosheet-first-year", type=int, default=2000, choices=range(2000, YEAR + 1),
                     metavar="YEAR", help="First year to use Retrosheet for home runs (default: 2000)")
    cli.add_argument("--war-as-of", required=True)
    cli.add_argument("--retrosheet-as-of", required=True)
    args = cli.parse_args()
    names, direct_ids, position, combined, batting_pa, modern, counts, leagues = load_war(
        args.war_batting, args.war_pitching)
    people, lahman_key, retro_to_bref = load_people(
        args.lahman_people, args.register, names, direct_ids)
    first_year = args.retrosheet_first_year
    homers, hr_coverage, retro_years = load_home_runs(
        args.lahman_batting, args.retrosheet_dir, first_year, lahman_key, retro_to_bref, leagues)
    uncovered = {player for (player, year), pa in batting_pa.items()
                 if (player, year) not in hr_coverage and pa > 0}
    career_scores = {player: war - 10 * homers[player] for player, war in position.items()
                     if player not in uncovered}
    career, career_cutoff = rank_entries(career_scores, people)
    max_omitted = max((position[player] - 10 * homers[player] for player in uncovered & position.keys()),
                      default=None)
    checked(max_omitted is None or max_omitted < career_cutoff["scoreCents"],
            "Unmatched career home-run histories could reach the cutoff")
    team_scores, postseason_checks = postseason_team_war(modern, args.retrosheet_dir / f"{YEAR}csvs.zip")
    nonplayoff, playoff = team_scores["nonPlayoff"], team_scores["playoff"]
    team_entries, team_cutoff = rank_entries(nonplayoff, people)
    playoff_entries, playoff_cutoff = rank_entries(playoff, people, limit=PLAYOFF_LIMIT)
    season_entries, season_cutoff = rank_entries(combined, people, seasonal=True)
    career_coverage = (
        f"SABR Lahman (CC BY-SA 3.0) supplies 1871–{first_year - 1} regular-season HR. "
        f"Retrosheet supplies {first_year}–{YEAR} HR. Included leagues match the WAR export."
    )
    tie = "Equal values share a competition rank. Names and player IDs resolve cutoff ties."
    war_stints = f"Baseball-Reference WAR export dated {args.war_as_of}. Values use published stint hundredths."
    base_urls = credited_war_sources(["bat", "pitch"])
    team_sources = base_urls + [RETRO_RELEASE, CHADWICK]
    club_check = ("Retrosheet postseason game records identify all 12 qualifying clubs. "
                  "Retrosheet and Baseball-Reference agree on regular-season PA and pitching outs for all 30 clubs.")
    categories = [
        category("career-position-player-war-minus-tenth-hr-1871-2026",
                 "Career Position-Player WAR − 0.1×HR (1871–2026)",
                 "Top 500 by career Baseball-Reference position-player WAR minus 0.1 per career HR.",
                 "Baseball-Reference bWAR, Retrosheet and SABR Lahman",
                 credited_war_sources(["bat"]) + [RETROSHEET, LAHMAN, LAHMAN_LICENSE, CHADWICK],
                 args.retrosheet_as_of, len(career_scores), [war_stints, career_coverage, tie], career),
        category("non-playoff-bwar-2026", "2026 WAR on Non-Playoff Teams (bWAR)",
                 "Top 500 by 2026 regular-season Baseball-Reference WAR earned with clubs that missed the playoffs.",
                 "Baseball-Reference bWAR and Retrosheet", team_sources,
                 args.retrosheet_as_of, len(nonplayoff), [war_stints, club_check, tie], team_entries),
        category("top-500-total-bwar-seasons-1871-2026", "Top 500 bWAR Seasons",
                 "Top 500 regular-season player years by combined Baseball-Reference batting and pitching WAR, 1871–2026.",
                 "Baseball-Reference bWAR", base_urls + [CHADWICK], args.war_as_of,
                 len({player for player, _ in combined}),
                 [war_stints, "Sum published position-player and pitching WAR across all stints within each year. "
                  "Only WAR values published in the exports contribute to a score.",
                  "Equal values share a rank. Cutoff ties favor recent years, then name and player ID."],
                 season_entries, guessFormat="player-season"),
    ]
    team_windows = {}
    for team, name, first, last in TEAM_WINDOWS:
        seasons = range(first, last + 1)
        scores, checks = team_window_war(args.war_batting, args.war_pitching, args.retrosheet_dir, retro_to_bref, team, seasons)
        entries, cutoff = rank_entries(scores, people, limit=None)
        checked(all(entry["playerId"].isdecimal() for entry in entries), f"Missing MLB ID in {team} category")
        identifier = f"{name.lower()}-bwar-{first}-{last}"
        span = f"{first}–{last}"
        categories.append(category(
            identifier, f"{name} bWAR, {span}",
            f"All {len(scores)} {name} ranked by combined batting and pitching Baseball-Reference WAR "
            f"earned with the club in the {span} regular seasons.",
            "Baseball-Reference bWAR and Retrosheet", base_urls + [RETROSHEET, CHADWICK], args.war_as_of,
            len(scores), [war_stints, f"Verified {name} player identities, plate appearances and pitching outs "
            f"against Retrosheet for all {len(seasons)} seasons. Equal values share a competition rank."], entries,
        ))
        team_windows[identifier] = {"candidates": len(scores), **checks, "cutoff": cutoff}
    cutoff_score = playoff_cutoff["scoreCents"] / 100
    playoff_tie = (f"The cutoff is {cutoff_score:.2f} bWAR. "
                   f"Included {playoff_cutoff['selectedTies']} of {playoff_cutoff['tiesAtCutoff']} players tied at the cutoff.")
    playoff_category = category(
        "playoff-bwar-2026", "2026 WAR on Playoff Teams (bWAR)",
        "Top 100 by 2026 regular-season Baseball-Reference batting and pitching WAR earned with playoff clubs.",
        "Baseball-Reference bWAR and Retrosheet", team_sources, args.retrosheet_as_of, len(playoff),
        [war_stints, club_check, "Only stints with qualifying clubs count.", tie, playoff_tie], playoff_entries,
    )
    selected = {entry["playerId"] for group in categories for entry in group["entries"]}
    directory = sorted((person for person in people.values() if person["id"] in selected),
                       key=lambda person: person["id"])
    checked(len(directory) == len(selected), "A published player identity has more than one directory record")
    audit = {
        "sources": {
            "warAsOf": args.war_as_of, "retrosheetAsOf": args.retrosheet_as_of,
            "battingWar": fingerprint(args.war_batting), "pitchingWar": fingerprint(args.war_pitching),
            "lahmanBatting": fingerprint(args.lahman_batting), "lahmanPeople": fingerprint(args.lahman_people),
            "chadwick": {file.name: fingerprint(file) for file in (
                sorted(args.register.glob("people-?.csv")) if args.register.is_dir() else [args.register]
            )},
        },
        "war": counts,
        "retrosheet": retro_years,
        "career": {"candidates": len(career_scores), "omittedWithWar": len(uncovered & position.keys()),
                   "maximumOmittedScoreCents": max_omitted, "cutoff": career_cutoff},
        "nonPlayoff": {"candidates": len(nonplayoff), **postseason_checks["nonPlayoff"], "cutoff": team_cutoff},
        "playoff": {"candidates": len(playoff), **postseason_checks["playoff"], "cutoff": playoff_cutoff},
        "playerSeason": {"candidates": len(combined), "cutoff": season_cutoff},
        "teamWindows": team_windows,
        "directory": {"players": len(directory),
                      "fallbackIDs": sum(not person["id"].isdecimal() for person in directory)},
    }
    for path, values in [(args.data_dir / "retrosheet-bwar.json", categories),
                         (args.data_dir / "playoff-bwar-2026.json", playoff_category),
                         (args.data_dir / "bwar-players.json", directory), (args.audit, audit)]:
        path.write_text(json.dumps(values, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({k: v for k, v in audit.items() if k not in {"sources", "retrosheet"}}))


if __name__ == "__main__":
    main()
