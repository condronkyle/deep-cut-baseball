import { DurableObject } from 'cloudflare:workers';
import { derivePasswordHash } from '../lib/password.ts';

export class PasswordHasher extends DurableObject {
  async fetch(request: Request): Promise<Response> {
    if (request.method !== 'POST' || new URL(request.url).pathname !== '/hash') {
      return new Response(null, { status: 404 });
    }
    const { password, salt } = await request.json() as { password: string; salt: string };
    return Response.json({ digest: derivePasswordHash(password, salt) });
  }
}
