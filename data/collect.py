"""Collect official totals and reconcile selected players before publishing ready lists."""
import concurrent.futures
import datetime
import json
from pathlib import Path
import time
import requests

ROOT = Path(__file__).resolve().parent
BASE = 'https://statsapi.mlb.com/api/v1/'
COMMON = dict(stats='byDateRange', sportIds=1, startDate='2000-01-01', endDate='2026-12-24', gameType='R', playerPool='ALL', limit=10000)
FIELDS = 'stats,type,displayName,group,totalSplits,splits,season,player,id,fullName,stat,homeRuns,hits,rbi,baseOnBalls,stolenBases,doubles,triples,runs,totalBases,strikeOuts,wins,saves,inningsPitched,outsPitched,outs,gamesStarted,atBats,plateAppearances,hitByPitch,sacFlies,earnedRuns,team,numTeams'
METRICS = [
 ('hitting','homeRuns','home runs'),('hitting','hits','hits'),('hitting','rbi','RBI'),
 ('hitting','baseOnBalls','walks'),('hitting','stolenBases','stolen bases'),('hitting','doubles','doubles'),
 ('hitting','triples','triples'),('hitting','totalBases','total bases'),
 ('pitching','strikeOuts','strikeouts'),('pitching','wins','wins'),('pitching','saves','saves'),('pitching','inningsPitched','innings pitched'),
]

def request(url, params):
    error = None
    for attempt in range(3):
        try:
            r = requests.get(url, params=params, timeout=90)
            r.raise_for_status()
            return r.url, r.json()
        except (requests.RequestException, ValueError) as e:
            error = e
            if attempt < 2:
                time.sleep(1)
    raise error

def aggregate(group):
    target = ROOT / ('source-' + group + '.json')
    if target.exists():
        return group, json.loads(target.read_text())
    url, body = request(BASE+'stats', dict(COMMON, group=group, fields=FIELDS))
    stats = body['stats'][0]
    assert len(stats['splits']) == stats['totalSplits']
    assert len({x['player']['id'] for x in stats['splits']}) == stats['totalSplits']
    result = dict(url=url, data=body)
    target.write_text(json.dumps(result, separators=(',', ':')))
    print(group, len(stats['splits']), flush=True)
    return group, result

def numeric(stat, metric):
    if metric == 'inningsPitched':
        return int(stat.get('outsPitched',stat.get('outs'))) / 3
    value = stat[metric]
    assert isinstance(value,(int,float)), (metric,value)
    return value

def ranked(source, group, metric):
    rows = source[group]['data']['stats'][0]['splits']
    ordered = sorted(rows, key=lambda x: (-numeric(x['stat'],metric),x['player']['fullName'],x['player']['id']))
    entries=[]
    rank=1
    previous=None
    for i,row in enumerate(ordered):
        value=numeric(row['stat'],metric)
        if value != previous: rank=i+1
        entries.append(dict(playerId=str(row['player']['id']),name=row['player']['fullName'],value=value,rank=rank))
        previous=value
    return entries

def player_years(pair):
    group, pid = pair
    file = ROOT / ('check-'+group+'-'+str(pid)+'.json')
    if file.exists():
        return pair, json.loads(file.read_text())
    url,body=request(BASE+f'people/{pid}/stats',dict(stats='yearByYear',group=group,sportIds=1,gameType='R'))
    result=dict(url=url,data=body)
    file.write_text(json.dumps(result,separators=(',',':')))
    print('checked endpoint',group,pid,flush=True)
    return pair,result

def total_years(record,metric):
    seasons={}
    for row in record['data']['stats'][0]['splits']:
        if 2000 <= int(row['season']) <= 2026:
            seasons.setdefault(row['season'],[]).append(row)
    values=[]
    for year,rows in seasons.items():
        combined=[row for row in rows if not row.get('team')]
        assert len(combined)<=1,(year,'multiple combined rows')
        chosen=combined or rows
        values.extend(numeric(row['stat'],metric) for row in chosen)
    return sum(values)

def main():
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as ex:
        source=dict(ex.map(aggregate,['hitting','pitching']))
    lists={}
    pairs=set()
    for group,metric,label in METRICS:
        entries=ranked(source,group,metric)
        sample=[entries[0],entries[min(249,len(entries)-1)],entries[min(499,len(entries)-1)]]
        pairs.update((group,int(row['playerId'])) for row in sample)
        lists[(group,metric)]=(entries,sample)
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        checks=dict(ex.map(player_years,sorted(pairs)))
    as_of=datetime.datetime.now(datetime.timezone.utc).isoformat()
    categories=[]
    evidence=[]
    for group,metric,label in METRICS:
        entries,sample=lists[(group,metric)]
        checked=[]
        for entry in sample:
            record=checks[(group,int(entry['playerId']))]
            actual=total_years(record,metric)
            assert abs(actual-entry['value'])<1e-7,(metric,entry,actual)
            checked.append(dict(playerId=entry['playerId'],name=entry['name'],expected=entry['value'],actual=actual,url=record['url'],pass_check=True))
        notes=[f"Complete official MLB pool: {len(entries)} unique players; selected player totals match an independent sum of MLB year-by-year rows.", 'Three sampled players were checked: positions 1, 250, and 500. Combined yearly totals are counted once; team rows are used when no combined row exists.', 'Validation uses two MLB API paths; it is not an external-publisher verification.', 'Equal statistical values share a competition rank. The first 500 names are retained; boundary ties are ordered by player name and MLB ID.']
        if len(entries)>500 and entries[499]['value']==entries[500]['value']:
            notes.append(f"The 500-row boundary splits a statistical tie at {entries[499]['value']}. Some equally ranked players are outside this fixed list.")
        title=f"Most {label}, 2000–2026"+(' (pitching)' if group=='pitching' else '')
        query=dict(prompt=f"{'Pitcher ' if group=='pitching' else ''}{label} since 2000",metric=metric,group=group,label=label,startYear=2000,endYear=2026,direction='desc',title=title,description='MLB regular season, 2000–2026 inclusive. All teams. Equal values share a competition rank.')
        urls=[source[group]['url']]+[x['url'] for x in checked]
        categories.append(dict(id=f'mlb-{group}-{metric}-2000-2026-v1',title=title,description=query['description'],entries=entries[:500],source=dict(label='Official MLB Stats API',urls=urls,asOf=as_of),validation=dict(status='verified',checkedPlayers=3,notes=notes),query=query))
        evidence.append(dict(category=categories[-1]['id'],metric=metric,group=group,pool=len(entries),checks=checked))
        print('PASS',group,metric,[(x['name'],x['actual']) for x in checked],flush=True)
    directory={}
    for group in source:
        for row in source[group]['data']['stats'][0]['splits']:
            person=row['player'];directory[str(person['id'])]=dict(id=str(person['id']),name=person['fullName'])
    (ROOT/'builtins.json').write_text(json.dumps(categories,ensure_ascii=False,separators=(',',':'))+'\n')
    # The full neutral directory is maintained by scripts/update-player-directory.mjs.
    # Do not replace it with this modern-only category input.
    (ROOT/'validation-evidence.json').write_text(json.dumps(dict(asOf=as_of,categories=evidence),ensure_ascii=False,indent=2)+'\n')
    print('SAVED',len(categories),'categories;',len(directory),'modern source players; neutral directory unchanged',flush=True)

if __name__=='__main__':
    main()
