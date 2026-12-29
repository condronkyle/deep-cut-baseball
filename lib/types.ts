export type Entry = { playerId: string; name: string; value: number; rank: number; aliases?: string[]; season?: number };
export type Category = {
  id: string; title: string; description: string; entries: Entry[];
  source: { label: string; urls: string[]; asOf: string };
  validation: { status: string; checkedPlayers: number; notes: string[] };
  query?: Record<string, unknown>;
  guessFormat?: 'player-season';
};
export type CategoryMeta = Omit<Category, 'entries'> & { count: number };
export type DirectoryPlayer = { id: string; name: string; aliases?: string[]; birthYear?: number };
export type Player = { id: string; name: string; score: number; strikes: number; eliminated: boolean; local: boolean };
export type Guess = { id: string; playerId: string; playerName: string; guessedId: string; name: string; rank: number | null; value: number | null; points: number; strike: boolean; kind: 'guess'|'foul-tip'|'forfeit'; at: string };
export type PublicGame = {
  id: string; revision: number; status: 'lobby'|'playing'|'finished'; category: CategoryMeta;
  players: Player[]; currentPlayerId: string | null; hostPlayerId: string; capacity: number;
  scoringLimit: number; strikeLimit: number; guesses: Guess[]; winnerIds: string[]; createdAt: string;
  answers?: Entry[];
};
export type You = { playerId: string; isHost: boolean; controlledPlayerIds: string[] } | null;
export type GameResponse = { game: PublicGame; you: You; token?: string; result?: Guess };
export type PrivateGame = Omit<PublicGame,'category'|'answers'> & {
  category: Category; seats: {playerId:string; token:string; controlledBy:string; accountId?:string}[];
  requests: {id:string; actor:string}[];
};
export type GameAction = {
  type: 'start'|'guess'|'add-local'|'forfeit-turn'|'end'; expectedRevision:number; requestId:string;
  playerId?:string; guess?:string; name?:string;
};
