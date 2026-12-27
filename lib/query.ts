export class QueryError extends Error {
  code: string;
  status: number;
  constructor(message: string, code = 'UNSUPPORTED_QUERY', status = 400) {
    super(message); this.name = 'QueryError'; this.code = code; this.status = status;
  }
}

export const FORMULA_SCALE = 1000;
type FormulaTerm = { metric: string; weightMilli: number };

export type QueryPlan = {
  prompt: string; metric: string; group: 'hitting'|'pitching'; label: string;
  startYear: number; endYear: number; direction: 'asc'|'desc';
  career?: boolean;
  formula?: FormulaTerm[];
  teamId?: number; teamName?: string; minPlateAppearances?: number; minInningsPitched?: number;
  title: string; description: string;
};

export const queryExamples = [
  'Most home runs since 2000', 'Most hits from 2000 to 2026',
  'Pitcher strikeouts since 2000', 'Most stolen bases since 2010',
  'Yankees hits since 2000', 'Most saves from 2000 to 2026',
  'Lowest ERA since 2000 with at least 1000 innings',
  'Highest batting average since 2000 with at least 1000 plate appearances',
  'Highest OPS, minimum 1000 PAs, of all time',
  'Most walks plus hit-by-pitches plus stolen bases from 2017 to 2026',
  'Most stolen bases minus 0.3 times caught stealing from 2018 to 2025',
];

const TEAMS: [number,string,string[]][] = [
  [108,'Los Angeles Angels',['los angeles angels','anaheim angels','california angels','angels']],
  [109,'Arizona Diamondbacks',['arizona diamondbacks','diamondbacks','d backs','dbacks']],
  [110,'Baltimore Orioles',['baltimore orioles','orioles']],
  [111,'Boston Red Sox',['boston red sox','red sox']],
  [112,'Chicago Cubs',['chicago cubs','cubs']],
  [113,'Cincinnati Reds',['cincinnati reds','reds']],
  [114,'Cleveland Guardians / Indians',['cleveland guardians','cleveland indians','guardians','indians']],
  [115,'Colorado Rockies',['colorado rockies','rockies']],
  [116,'Detroit Tigers',['detroit tigers','tigers']],
  [117,'Houston Astros',['houston astros','astros']],
  [118,'Kansas City Royals',['kansas city royals','royals']],
  [119,'Los Angeles Dodgers',['los angeles dodgers','brooklyn dodgers','dodgers']],
  [120,'Washington Nationals / Montreal Expos',['washington nationals','montreal expos','nationals','expos','nats']],
  [121,'New York Mets',['new york mets','mets']],
  [133,'Athletics franchise',['oakland athletics','sacramento athletics','west sacramento athletics','oakland as','athletics']],
  [134,'Pittsburgh Pirates',['pittsburgh pirates','pirates']],
  [135,'San Diego Padres',['san diego padres','padres']],
  [136,'Seattle Mariners',['seattle mariners','mariners']],
  [137,'San Francisco Giants',['san francisco giants','new york giants','giants']],
  [138,'St. Louis Cardinals',['st louis cardinals','saint louis cardinals','cardinals']],
  [139,'Tampa Bay Rays',['tampa bay devil rays','tampa bay rays','devil rays','rays']],
  [140,'Texas Rangers',['texas rangers','rangers']],
  [141,'Toronto Blue Jays',['toronto blue jays','blue jays']],
  [142,'Minnesota Twins',['minnesota twins','twins']],
  [143,'Philadelphia Phillies',['philadelphia phillies','phillies']],
  [144,'Atlanta Braves',['atlanta braves','milwaukee braves','boston braves','braves']],
  [145,'Chicago White Sox',['chicago white sox','white sox']],
  [146,'Miami Marlins',['miami marlins','florida marlins','marlins']],
  [147,'New York Yankees',['new york yankees','yankees']],
  [158,'Milwaukee Brewers',['milwaukee brewers','brewers']],
];
type Metric = {key:string; label:string; pattern:RegExp; group?:'hitting'|'pitching'; rate?:boolean; direction?:'asc'|'desc'};
const METRICS: Metric[] = [
  {key:'strikeoutsPer9Inn',label:'strikeouts per nine innings',pattern:/\b(?:strikeouts per (?:nine|9) innings|k\s*\/\s*9|k per 9)\b/,group:'pitching',rate:true},
  {key:'ops',label:'OPS',pattern:/\b(?:on base plus slugging|ops)\b/,group:'hitting',rate:true},
  {key:'obp',label:'on-base percentage',pattern:/\b(?:on base percentage|obp)\b/,group:'hitting',rate:true},
  {key:'slg',label:'slugging percentage',pattern:/\b(?:slugging percentage|slugging|slg)\b/,group:'hitting',rate:true},
  {key:'avg',label:'batting average',pattern:/\b(?:batting average|average|avg)\b/,group:'hitting',rate:true},
  {key:'era',label:'ERA',pattern:/\b(?:earned run average|era)\b/,group:'pitching',rate:true,direction:'asc'},
  {key:'whip',label:'WHIP',pattern:/\bwhip\b/,group:'pitching',rate:true,direction:'asc'},
  {key:'homeRuns',label:'home runs',pattern:/\b(?:home runs?|homeruns?|homers?|hr)\b/},
  {key:'totalBases',label:'total bases',pattern:/\b(?:total bases|tb)\b/,group:'hitting'},
  {key:'rbi',label:'RBI',pattern:/\b(?:runs batted in|rbis?|rbi)\b/,group:'hitting'},
  {key:'stolenBases',label:'stolen bases',pattern:/\b(?:stolen bases|steals|sb)\b/,group:'hitting'},
  {key:'caughtStealing',label:'caught stealing',pattern:/\b(?:caught stealing|cs)\b/,group:'hitting'},
  {key:'hitByPitch',label:'hit-by-pitches',pattern:/\b(?:hit(?:\s*-\s*|\s+)by(?:\s*-\s*|\s+)pitch(?:es)?|hbp)\b/,group:'hitting'},
  {key:'doubles',label:'doubles',pattern:/\b(?:doubles|2b)\b/,group:'hitting'},
  {key:'triples',label:'triples',pattern:/\b(?:triples|3b)\b/,group:'hitting'},
  {key:'strikeOuts',label:'strikeouts',pattern:/\b(?:strikeouts|strike outs|strike outs|ks|k)\b/},
  {key:'baseOnBalls',label:'walks',pattern:/\b(?:walks|bases on balls|bb)\b/},
  {key:'hits',label:'hits',pattern:/\bhits\b/},
  {key:'runs',label:'runs',pattern:/\bruns\b/,group:'hitting'},
  {key:'wins',label:'wins',pattern:/\bwins\b/,group:'pitching'},
  {key:'saves',label:'saves',pattern:/\bsaves\b/,group:'pitching'},
  {key:'inningsPitched',label:'innings pitched',pattern:/\b(?:innings pitched|innings|ip)\b/,group:'pitching'},
  {key:'gamesStarted',label:'games started',pattern:/\b(?:games started|starts)\b/,group:'pitching'},
];

const countingMetrics = METRICS.filter(metric => !metric.rate && metric.key !== 'inningsPitched');
const operand = `(?:(\\d{1,3}(?:\\.\\d{1,3})?|\\.\\d{1,3})\\s*(?:[×*]|times\\b)\\s*)?(${countingMetrics.map(metric => metric.pattern.source).join('|')})`;
const operator = '(\\+|plus\\b|-|minus\\b)';
const expression = new RegExp(`${operand}(?:\\s*${operator}\\s*${operand})+`);

function findFormula(text: string) {
  const match = expression.exec(text);
  if (!match) return undefined;
  const operands = [...match[0].matchAll(new RegExp(`(?:${operator}\\s*)?${operand}`, 'g'))].map(([, sign, coefficient = '1', label]) => {
    const metric = countingMetrics.find(item => item.pattern.test(label))!;
    const [whole = '0', fraction = ''] = coefficient.split('.');
    const units = Number(whole) * FORMULA_SCALE + Number(fraction.padEnd(3, '0'));
    if (units === 0) throw new QueryError('Use a non-zero multiplier for each statistic.');
    return { metric, weightMilli: sign === '-' || sign === 'minus' ? -units : units };
  });
  if (operands.length > 6 || new Set(operands.map(term => term.metric.key)).size !== operands.length) {
    throw new QueryError('Use two to six distinct counting statistics in a formula.');
  }
  const label = operands.map(({ metric, weightMilli }, index) => {
    const weight = Math.abs(weightMilli) / FORMULA_SCALE;
    return `${index === 0 ? '' : weightMilli < 0 ? ' − ' : ' + '}${weight === 1 ? '' : `${weight} × `}${metric.label}`;
  }).join('');
  return { operands, label, remaining: text.slice(0, match.index) + ' ' + text.slice(match.index + match[0].length) };
}

export function parseQuery(prompt: string, nowYear = new Date().getUTCFullYear()): QueryPlan {
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 400) throw new QueryError('Enter a category request with 1–400 characters.');
  let text = prompt.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[’']/g,'').replace(/\b\d{1,3}(?:,\d{3})+\b/g,value=>value.replace(/,/g,'')).replace(/\.(?!\d)|[,!?():;]/g,' ').replace(/[–—−-]/g,' - ').replace(/\s+/g,' ').trim();
  text=text.replace(/\btop\s+500\b/g,' ');
  const career=/\b(?:all\s*(?:-\s*)?time|career|ever)\b/.test(text);
  text=text.replace(/\b(?:all\s*(?:-\s*)?time|career|ever)\b/g,' ');
  if (/\b(?:after|before|against|versus|vs|postseason|post season|playoffs?|spring|war|wrc|ops\+|era\+|left handed|right handed|born|birth|rookies?|retired|active|who|former|best|worst|fastest|position|catchers?|shortstops?|outfielders?|infielders?)\b/.test(text)) throw new QueryError('That request needs a source or filter this generator does not support. Use a standard statistic, years, an optional team, and a rate minimum; or import a researched CSV.');
  let minPlateAppearances: number|undefined, minInningsPitched: number|undefined;
  text = text.replace(/\b(?:with\s+)?(?:(?:at least|minimum(?: of)?|min(?:imum)?\.?|at a minimum of|a minimum of)\s+)(\d+(?:\.\d+)?)\s*(plate appearances?|pas?|innings?(?: pitched)?|ip)\b/g, (_, value, unit) => {
    const n = Number(value); if (!Number.isFinite(n) || n <= 0 || n > 100000) throw new QueryError('Use a positive PA or innings minimum.');
    if (/^(?:plate|pa)/.test(unit)) { if (minPlateAppearances !== undefined || !Number.isInteger(n)) throw new QueryError('Use one whole-number PA minimum.'); minPlateAppearances=n; }
    else { if (minInningsPitched !== undefined || !Number.isInteger(n)) throw new QueryError('Use one whole-number innings minimum.'); minInningsPitched=n; }
    return ' ';
  });
  let startYear = 2000, endYear = nowYear, yearFound=false;
  const consumeYears = (match:string,a:string,b?:string) => {if(yearFound) throw new QueryError('Use one continuous year interval.'); yearFound=true;startYear=Number(a);endYear=b?Number(b):Number(a);return ' ';};
  text = text.replace(/\bbetween (\d{4})\s+and\s+(\d{4})\b/g,consumeYears);
  text = text.replace(/\b(?:from )?(\d{4})\s*(?:to|through|-)\s*(\d{4})\b/g,consumeYears);
  text = text.replace(/\bsince\s+(\d{4})\b/g,(m,a)=>{consumeYears(m,a,String(nowYear));return ' ';});
  text = text.replace(/\b(?:in|during|for)\s+(\d{4})\b/g,(m,a)=>consumeYears(m,a));
  if(career&&yearFound)throw new QueryError('Use all time or one year interval, not both.');
  if(career){startYear=1876;endYear=nowYear;}
  if(!career&&(startYear<1901||endYear>nowYear||startYear>endYear)) throw new QueryError(`Use an inclusive year interval from 1901 through ${nowYear}.`);
  if(!career&&endYear-startYear>=40) throw new QueryError('Use a span of 40 seasons or fewer, or request all time.');
  let teamId:number|undefined,teamName:string|undefined;
  for(const [id,name,aliases] of TEAMS) {
    for(const alias of [...aliases].sort((a,b)=>b.length-a.length)) {
      const pattern=new RegExp('\\b'+alias.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\b','g');
      if(pattern.test(text)) {if(teamId!==undefined&&teamId!==id)throw new QueryError('Use one team per category.');teamId=id;teamName=name;text=text.replace(pattern,' ');}
    }
  }
  if(career&&teamId!==undefined)throw new QueryError('All-time team filters are unavailable. Use a year range.');
  if(!career&&teamId===undefined&&startYear<=1948&&endYear>=1920)throw new QueryError('Year ranges overlapping 1920–1948 are unavailable. Try all time.','HISTORICAL_RANGE_UNAVAILABLE',422);
  const wantsPitching=/\b(?:pitchers?|pitching|allowed)\b/.test(text);
  const wantsHitting=/\b(?:hitters?|batters?|batting|hitting)\b/.test(text);
  const formula=findFormula(text);
  if(formula&&/[()]/.test(prompt.normalize('NFKD')))throw new QueryError('Write formulas as a flat sum or difference without parentheses.');
  const metric=formula?.operands[0].metric??METRICS.find(x=>x.pattern.test(text));
  if(!metric)throw new QueryError('Choose a supported batting or pitching statistic.');
  if(formula&&(career||startYear<2000))throw new QueryError('Use seasons from 2000 onward for formulas. Earlier component coverage has not been verified.','FORMULA_SCOPE_UNAVAILABLE',422);
  if(career&&metric.rate&&metric.key!=='ops')throw new QueryError('All-time rates currently support OPS. Use a year range for other rates.','UNSUPPORTED_CAREER_RATE',422);
  const requestedGroup=wantsPitching?'pitching':wantsHitting?'hitting':undefined;
  const formulaGroup=formula?.operands.find(term=>term.metric.group)?.metric.group;
  const group=formula?requestedGroup??formulaGroup??'hitting':metric.group??requestedGroup??'hitting';
  if(formula?.operands.some(term=>term.metric.group&&term.metric.group!==group))throw new QueryError('Use counting statistics from one group, either batting or pitching.');
  if(formula&&group==='pitching'&&!wantsPitching&&formula.operands.some(term=>['homeRuns','hits'].includes(term.metric.key)))throw new QueryError('Specify pitching or allowed if hits or home runs in the formula are pitching totals.');
  if(career&&group==='pitching')throw new QueryError('All-time pitching coverage is incomplete. Use a year range.','UNSUPPORTED_CAREER_PITCHING',422);
  if(wantsPitching&&group!=='pitching')throw new QueryError('That statistic is supported for batting only.');
  if(wantsHitting&&group==='pitching')throw new QueryError('That statistic is supported for pitching only.');
  text=formula?.remaining??text.replace(metric.pattern,' ');
  if(METRICS.some(x=>x.pattern.test(text)))throw new QueryError('Use one statistic or join counting statistics with plus and minus.');
  if(group==='pitching'&&minPlateAppearances!==undefined||group==='hitting'&&minInningsPitched!==undefined)throw new QueryError('Use plate appearances for batting and innings for pitching.');
  if(metric.rate&&(group==='hitting'?minPlateAppearances===undefined:minInningsPitched===undefined))throw new QueryError(`Rate statistics require an explicit minimum ${group==='hitting'?'plate appearances':'innings pitched'}.`);
  const direction: 'asc'|'desc' = /\b(?:lowest|fewest|least)\b/.test(text)?'asc':/\b(?:most|highest)\b/.test(text)?'desc':metric.direction??'desc';
  const residual=text.replace(/\b(?:the|top|mlb|major|league|baseball|regular|season|seasons|only|all|players?|hitters?|batters?|pitchers?|pitching|batting|hitting|most|highest|lowest|fewest|least|leaders?|rank|ranked|ranking|list|of|in|for|with|and|from|through|between|since|at|minimum|a|an|to|total|totals|by|allowed|while|playing)\b/g,' ').replace(/\s+/g,' ').trim();
  if(residual)throw new QueryError(`Unsupported or unclear words: “${residual.slice(0,100)}”. Use the examples or import a researched CSV.`);
  const label=formula?(group==='pitching'?'pitching ':'')+formula.label:metric.label+(group==='pitching'&&['homeRuns','hits','baseOnBalls'].includes(metric.key)?' allowed':'');
  const period=career?'all time':startYear===endYear?String(startYear):`${startYear}–${endYear}`;
  const minimum=minPlateAppearances!==undefined?` Minimum ${minPlateAppearances} PA across the full period.`:minInningsPitched!==undefined?` Minimum ${minInningsPitched} innings across the full period.`:'';
  const minimumTitle=metric.rate?(minPlateAppearances!==undefined?` · ${minPlateAppearances.toLocaleString('en-US')} PA min`:minInningsPitched!==undefined?` · ${minInningsPitched.toLocaleString('en-US')} IP min`:''):'';
  const title=`${metric.rate?(direction==='asc'?'Lowest':'Highest'):(direction==='asc'?'Fewest':'Most')} ${label}${teamName?` for ${teamName}`:''}, ${period}${minimumTitle}`;
  const scope=career?'Official MLB career regular-season records, including MLB-recognized historical leagues.':`MLB regular season, ${period} inclusive.`;
  return {prompt:prompt.trim(),metric:metric.key,group,label,startYear,endYear,direction,...(career?{career:true}:{}),...(formula?{formula:formula.operands.map(term=>({metric:term.metric.key,weightMilli:term.weightMilli}))}:{}),...(teamId!==undefined?{teamId,teamName}:{}),...(minPlateAppearances!==undefined?{minPlateAppearances}:{}),...(minInningsPitched!==undefined?{minInningsPitched}:{}),title,description:`${scope} ${teamName?`Only statistics earned for ${teamName} in that period. Franchise relocations and former team names follow MLB team IDs.`:'All MLB teams.'}${minimum} ${formula?`Formula: ${label}. `:''}${direction==='asc'?'Lower':'Higher'} values rank first; equal values share a competition rank.`};
}
