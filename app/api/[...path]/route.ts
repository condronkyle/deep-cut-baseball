import {env} from 'cloudflare:workers';
import {handleApi} from '../../../lib/api.ts';
import {emailSignInFromEnv,type EmailBinding} from '../../../lib/email-login.ts';
import {passwordHasherFromBinding,type PasswordHasherBinding} from '../../../lib/password.ts';
export const dynamic='force-dynamic';
function route(request:Request) {
  const bindings=env as unknown as {DB:D1Database;EMAIL?:EmailBinding;EMAIL_FROM?:string;EMAIL_CODE_SECRET?:string;PASSWORD_HASHER?:PasswordHasherBinding};
  return handleApi(request,bindings.DB,{emailSignIn:emailSignInFromEnv(bindings),hashPassword:passwordHasherFromBinding(bindings.PASSWORD_HASHER)});
}
export function GET(request:Request){return route(request);}
export function POST(request:Request){return route(request);}
