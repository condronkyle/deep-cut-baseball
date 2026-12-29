import {accountSeatToken,applyAction,createGame,GameError,guestSeatToken,joinGame,projectGame} from './game.ts';
import {currentAccount,handleAccount} from './account.ts';
import type {EmailSignIn} from './email-login.ts';
import type {HashPassword} from './password.ts';
import {generateCategory,getBuiltinCategories,getDirectory,parseResearchQuery,researchCachePrefix} from './baseball.ts';
import {queryExamples} from './query.ts';
import {RETROSHEET_SOURCE} from './retrosheet.ts';
import {importCategory} from './csv.ts';
import {consumeLimit,insertGame,readCategory,readGame,readPrompt,saveCategory,saveGame} from './store.ts';
import type {Category,CategoryMeta,DirectoryPlayer,GameAction,PrivateGame} from './types.ts';

type Dependencies={categories?:Category[];directory?:DirectoryPlayer[];emailSignIn?:EmailSignIn;hashPassword?:HashPassword};
class ApiError extends Error {readonly status:number;readonly code:string;constructor(status:number,code:string,message:string){super(message);this.status=status;this.code=code;}}
const metadata=(category:Category):CategoryMeta=>{const {entries,...meta}=category;return {...meta,count:entries.length};};
const normalize=(s:string)=>s.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]/g,'');
// Bundled records are read-only; prepare them once instead of cloning them on each room poll.
const bundledCategories=getBuiltinCategories(),bundledDirectory=getDirectory();
const indexDirectory=(players:DirectoryPlayer[])=>players.map(player=>({player,keys:[normalize(player.name),...(player.aliases??[]).map(normalize)]}));
const bundledPlayerIndex=indexDirectory(bundledDirectory);
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'same-origin'}});
function token(request:Request){return request.headers.get('authorization')?.match(/^Bearer ([a-zA-Z0-9-]{16,128})$/)?.[1];}
function text(value:unknown,max=200){if(typeof value!=='string'||value.length>max)throw new ApiError(400,'invalid_input','Check the text in this request.');return value.trim();}
function requestId(value:unknown){const id=text(value,64);if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))throw new ApiError(400,'invalid_request_id','Use a new request ID for this action.');return id;}
async function readJson(request:Request,max=8192):Promise<Record<string,unknown>>{
  if(!request.headers.get('content-type')?.toLowerCase().includes('application/json'))throw new ApiError(415,'json_required','Send this request as JSON.');
  const reader=request.body?.getReader();let size=0;const chunks:Uint8Array[]=[];
  if(!reader)throw new ApiError(400,'invalid_json','The request body is empty.');
  for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw new ApiError(413,'request_too_large','This request is too large.');}chunks.push(value);}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  let data;try{data=JSON.parse(new TextDecoder().decode(bytes));}catch{throw new ApiError(400,'invalid_json','The request body is not valid JSON.');}
  if(!data||typeof data!=='object'||Array.isArray(data))throw new ApiError(400,'invalid_json','Send a JSON object.');return data;
}
function resolvePlayer(value:string,combined:DirectoryPlayer[]){
  const byId=combined.find(p=>p.id===value);if(byId)return {id:byId.id,name:byId.name};
  const key=normalize(value);if(key.length<2)throw new ApiError(400,'invalid_guess','Enter a player name or select a player.');
  const matches=new Map(combined.filter(p=>normalize(p.name)===key||p.aliases?.some(a=>normalize(a)===key)).map(p=>[p.id,p]));
  if(matches.size>1)throw new ApiError(422,'ambiguous_player','More than one player has that name. Select a player from the suggestions.');
  if(matches.size===1){const p=[...matches.values()][0];return {id:p.id,name:p.name};}
  if(/^\d+$/.test(value))throw new ApiError(400,'invalid_guess','That player ID is not in the player directory.');
  return {id:`unlisted:${key}`,name:value};
}

function resolveGuess(value:string,directory:DirectoryPlayer[],category:Category){
  if(category.guessFormat==='player-season'){
    const parts=value.match(/^(.+?)\s+(\d{4})$/u);
    const season=Number(parts?.[2]);
    if(!parts||season<1871||season>new Date().getUTCFullYear()) {
      throw new ApiError(422,'season_required','Enter a player name followed by a four-digit season.');
    }
    const seasonEntries=category.entries.filter(entry=>entry.season===season).map(e=>({id:e.playerId,name:e.name,aliases:e.aliases}));
    return {...resolvePlayer(parts[1],[...directory,...seasonEntries]),season};
  }
  const combined=[...directory,...category.entries.map(e=>({id:e.playerId,name:e.name,aliases:e.aliases}))];
  return resolvePlayer(value,combined);
}

function isCurrentSavedCategory(category:Category):boolean {
  return (category.id.startsWith('retrosheet-')&&category.source.label===RETROSHEET_SOURCE) ||
    (category.id.startsWith('import-')&&category.source.label==='User-supplied CSV');
}

export async function handleApi(request:Request,db:D1Database,deps:Dependencies={}):Promise<Response>{
  let room:PrivateGame|null=null;
  let seatTokenForRoom:((game:PrivateGame)=>string|undefined)|undefined;
  try{
    const url=new URL(request.url),pathname=url.pathname.replace(/\/$/,'');
    if(!db)throw new ApiError(503,'storage_unavailable','Game storage is not available. Please retry.');
    if(request.method!=='GET'&&request.method!=='POST')throw new ApiError(405,'method_not_allowed','Use GET or POST.');
    if(request.method==='POST'){
      const origin=request.headers.get('origin');if(origin&&origin!==url.origin)throw new ApiError(403,'origin_rejected','Open the game on its own website before sending an action.');
      const ip=request.headers.get('cf-connecting-ip')??'local';
      if(!await consumeLimit(db,`actions:${ip}`,180,60))throw new ApiError(429,'too_many_requests','Too many actions. Wait one minute and retry.');
    }
    const categories=()=>deps.categories??bundledCategories,directory=()=>deps.directory??bundledDirectory;
    if(pathname==='/api/account'||pathname.startsWith('/api/account/')){
      const response=await handleAccount(request,db,url,pathname,readJson,deps);
      if(response)return response;
      throw new ApiError(405,'method_not_allowed','This account action is not supported.');
    }
    if(pathname==='/api/health'&&request.method==='GET'){
      await db.prepare('SELECT 1 AS ok').first();return json({ok:true,categories:categories().length,storage:'D1',version:'1.0.0'});
    }
    if(pathname==='/api/catalog'&&request.method==='GET')return json({categories:categories().map(metadata),examples:queryExamples,rules:{strikeLimit:3,scoringLimits:[10,25,50,100,250,500],turnOrder:'sequential'}});
    if(pathname==='/api/players'&&request.method==='GET'){
      const q=normalize((url.searchParams.get('q')??'').slice(0,80));
      const playerIndex=deps.directory?indexDirectory(deps.directory):bundledPlayerIndex;
      const players=q.length<2?[]:playerIndex.filter(p=>p.keys.some(key=>key.includes(q))).sort((a,b)=>Number(b.keys.includes(q))-Number(a.keys.includes(q))).slice(0,20).map(({player:p})=>({id:p.id,name:p.name,...(p.birthYear?{birthYear:p.birthYear}:{})}));
      return json({players});
    }
    if(pathname==='/api/lists/generate'&&request.method==='POST'){
      const body=await readJson(request),prompt=text(body.prompt,600).replace(/\s+/g,' ');
      if(prompt.length<4)throw new ApiError(400,'invalid_query','Describe the MLB statistic and years.');
      parseResearchQuery(prompt);
      const key=researchCachePrefix+prompt.toLowerCase();const cached=await readPrompt(db,key);
      if(cached&&isCurrentSavedCategory(cached))return json({category:metadata(cached),cached:true});
      const ip=request.headers.get('cf-connecting-ip')??'local';
      if(!await consumeLimit(db,`generation:${ip}`,12,3600))throw new ApiError(429,'research_limit','The hourly research limit was reached. Use a ready category or an imported list.');
      const category=generateCategory(prompt);await saveCategory(db,category,key);return json({category:metadata(category)});
    }
    if(pathname==='/api/lists/import'&&request.method==='POST'){
      const body=await readJson(request,200000);const category=importCategory(text(body.title,120),text(body.csv,180000),directory());
      await saveCategory(db,category);return json({category:metadata(category)},201);
    }
    if(pathname==='/api/games'&&request.method==='POST'){
      const body=await readJson(request),categoryId=text(body.categoryId,160);
      const bundled=categories().find(c=>c.id===categoryId);
      const saved=!bundled&&(categoryId.startsWith('retrosheet-')||categoryId.startsWith('import-'))?await readCategory(db,categoryId):null;
      const category=bundled??(saved&&isCurrentSavedCategory(saved)?saved:null);
      if(!category)throw new ApiError(404,'category_not_found','Choose a category before creating a game.');
      const seatToken=crypto.randomUUID(),id=crypto.randomUUID().replaceAll('-','');
      const account=await currentAccount(request,db);
      const state=createGame({id,category,name:text(body.name,100),capacity:body.capacity as number,scoringLimit:body.scoringLimit as number|undefined,token:seatToken,accountId:account?.id});
      await insertGame(db,state);
      return json({...projectGame(state,seatToken),...(!account?{token:seatToken}:{})},201);
    }
    const match=pathname.match(/^\/api\/games\/([a-zA-Z0-9-]{1,64})(?:\/(join|actions))?$/);
    if(!match)throw new ApiError(404,'not_found','This page or game was not found.');
    const [,id,operation]=match;room=await readGame(db,id);
    if(!room)throw new ApiError(404,'game_not_found','This game does not exist. Check the shared link or create a new game.');
    const account=await currentAccount(request,db);
    const guestToken=token(request);
    seatTokenForRoom=game=>(account?accountSeatToken(game,account.id):undefined)??guestSeatToken(game,guestToken);
    if(!operation&&request.method==='GET')return json(projectGame(room,seatTokenForRoom(room)));
    if(operation==='join'&&request.method==='POST'){
      const body=await readJson(request),name=text(body.name,100),joinId=requestId(body.requestId),seatToken=crypto.randomUUID();
      for(let attempt=0;attempt<4;attempt++){
        const joined=joinGame(room,{name,token:seatToken,requestId:joinId,accountId:account?.id});
        if(joined.state===room||await saveGame(db,room,joined.state)){
          const existingToken=joined.state.seats.find(s=>s.playerId===joined.playerId)?.token;
          if(!existingToken)throw new ApiError(409,'join_conflict','This seat cannot be resumed. Create a new join request.');
          return json({...projectGame(joined.state,existingToken),...(!account?{token:existingToken}:{})});
        }
        room=await readGame(db,id);if(!room)throw new ApiError(404,'game_not_found','This game was not found.');
      }
      throw new ApiError(409,'revision_conflict','The lobby changed. Retry your join.');
    }
    if(operation==='actions'&&request.method==='POST'){
      const body=await readJson(request),seatToken=seatTokenForRoom(room)??'';
      const action={...body,requestId:requestId(body.requestId)} as GameAction;
      const actor=projectGame(room,seatToken).you;
      if(!actor)throw new ApiError(401,'unauthorized','A valid seat token is required.');
      const replay=room.requests.some(r=>r.id===`action:${action.requestId}`&&r.actor===actor.playerId);
      if(replay)return json(projectGame(room,seatToken));
      if(action.type==='guess'){
        if(action.expectedRevision!==room.revision)throw new ApiError(409,'revision_conflict','The game changed. Check the current turn.');
        const target=action.playerId??actor.playerId;
        if(!actor.controlledPlayerIds.includes(target))throw new ApiError(403,'forbidden','You cannot play for this seat.');
        if(room.status!=='playing'||target!==room.currentPlayerId)throw new ApiError(409,'wrong_turn','Wait for your turn before guessing.');
      }
      const resolved=action.type==='guess'?resolveGuess(text(action.guess,160),directory(),room.category):undefined;
      const transition=applyAction(room,seatToken,action,resolved);
      if(transition.state===room||await saveGame(db,room,transition.state))return json({...projectGame(transition.state,seatToken),...(transition.result?{result:transition.result}:{})});
      room=await readGame(db,id);if(!room)throw new ApiError(404,'game_not_found','This game was not found.');
      const freshSeatToken=seatTokenForRoom(room);
      const freshActor=projectGame(room,freshSeatToken).you;
      if(freshActor&&room.requests.some(r=>r.id===`action:${action.requestId}`&&r.actor===freshActor.playerId))return json(projectGame(room,freshSeatToken));
      throw new ApiError(409,'revision_conflict','Another action was accepted first. Check the current turn before guessing again.');
    }
    throw new ApiError(405,'method_not_allowed','This action is not supported.');
  }catch(error){
    const e=error as Error&{status?:number;code?:string};
    const expected=e instanceof ApiError||e instanceof GameError||(typeof e.status==='number'&&e.status>=400&&e.status<=599);
    const status=expected?e.status??400:500;
    if(!expected)console.error('API request failed',e.name,e.message.slice(0,200));
    return json({error:expected?e.message:'The server could not complete this request. Please retry.',code:expected?e.code??'invalid_request':'server_error',...(room&&status===409?{game:projectGame(room,seatTokenForRoom?.(room)).game}:{})},status);
  }
}
