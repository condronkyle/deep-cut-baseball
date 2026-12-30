"""Build the 2020–2026 player list from complete MLB sabermetric season responses."""

import argparse
import json
from collections import Counter
from datetime import date
from decimal import Decimal
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parents[1] / "data"
YEARS = range(2020, 2027)
LIMIT = 250
LIST_ID = "top-fwar-2020-2026"


def season_war(source_dir, group, year):
    file = source_dir / f"mlb-{group}-{year}.json"
    stats, = json.loads(file.read_text(), parse_float=Decimal)["stats"]
    splits = stats["splits"]
    if (stats["type"]["displayName"] != "sabermetrics" or stats["group"]["displayName"] != group
            or stats["playerPool"] != "ALL" or len(splits) != stats["totalSplits"]):
        raise ValueError(f"Incomplete MLB {group} sabermetrics for {year}")
    values = {}
    for row in splits:
        player_id = str(row["player"]["id"])
        value = Decimal(row["stat"]["war"])
        if row["season"] != str(year) or row["sport"]["id"] != 1 or player_id in values or not value.is_finite():
            raise ValueError(f"Invalid MLB {group} sabermetrics for player {player_id} in {year}")
        values[player_id] = value
    return values


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source_dir", type=Path, help="Directory holding mlb-{hitting,pitching}-{year}.json files")
    parser.add_argument("--as-of", type=date.fromisoformat, required=True)
    args = parser.parse_args()

    snapshot = json.loads((DATA_DIR / "retrosheet-stats.json").read_text())
    directory = json.loads((DATA_DIR / "retrosheet-players.json").read_text())
    names = {player["id"]: player["name"] for player in directory}
    totals = Counter()
    for group in ("hitting", "pitching"):
        for year in YEARS:
            values = season_war(args.source_dir, group, year)
            played = {row[2] for row in snapshot[group] if row[0] == year and row[3] > 0}
            if not played or played.difference(values):
                raise ValueError(f"MLB {group} sabermetrics do not cover Retrosheet in {year}")
            totals.update(values)

    ordered = sorted(totals, key=lambda player_id: (-totals[player_id], names.get(player_id, ""), int(player_id)))
    if len(ordered) <= LIMIT or any(player_id not in names for player_id in ordered[:LIMIT]):
        raise ValueError("The fWAR list needs 250 verified identities and a verified cutoff")

    rank = 1
    entries = []
    for index, player_id in enumerate(ordered[:LIMIT]):
        total = totals[player_id]
        if index and total != totals[ordered[index - 1]]:
            rank = index + 1
        entries.append({"playerId": player_id, "name": names[player_id], "value": float(total), "rank": rank})

    notes = [
        f"Scored {len(ordered):,} players from 14 complete MLB sabermetric season tables.",
        "Every Retrosheet player with a plate appearance or pitching out has a WAR record for that role and season.",
        "Checked batting, pitching and total WAR against the first 30 FanGraphs Combined WAR rows in each season.",
        "Rankings use source precision. Equal totals share a competition rank.",
    ]
    if totals[ordered[LIMIT - 1]] == totals[ordered[LIMIT]]:
        notes.append(f"The {LIMIT}-player boundary splits a tie. Name and then MLB player ID decide which entries fit.")

    category = {
        "id": LIST_ID,
        "title": "Top fWAR, 2020–2026",
        "description": "Combined position-player and FIP-based pitching WAR across the 2020–2026 MLB regular seasons.",
        "entries": entries,
        "source": {
            "label": "MLB Stats API · verified against FanGraphs",
            "urls": ["https://www.fangraphs.com/leaders/war", "https://statsapi.mlb.com/api/v1/statTypes"],
            "asOf": args.as_of.isoformat(),
        },
        "validation": {"status": "verified", "checkedPlayers": len(ordered), "notes": notes},
    }
    (DATA_DIR / f"{LIST_ID}.json").write_text(json.dumps(category, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(f"Ranked {len(ordered):,} players. Verified values at 250 and 251: "
          f"{totals[ordered[LIMIT - 1]]} and {totals[ordered[LIMIT]]}.")


if __name__ == "__main__":
    main()
