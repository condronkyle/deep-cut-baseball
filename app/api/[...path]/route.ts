import {env} from 'cloudflare:workers';
import {handleApi} from '../../../lib/api.ts';
export const dynamic='force-dynamic';
export function GET(request:Request){return handleApi(request,(env as unknown as {DB:D1Database}).DB);}
export function POST(request:Request){return handleApi(request,(env as unknown as {DB:D1Database}).DB);}
