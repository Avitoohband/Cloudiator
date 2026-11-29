import type { SupabaseClient } from '@supabase/supabase-js';

/** Only constructed after Auth verifies the bearer token. Never derived from a body or user_metadata. */
export type Actor = Readonly<{ userId: string }>;

export function bearerToken(request: Request): string | null {
  const header = request.headers.get('Authorization');
  return header && header.length <= 8192 && /^Bearer [^\s]+$/i.test(header) ? header.slice(7) : null;
}

export function makeVerifier(client: SupabaseClient): (request: Request) => Promise<Actor> {
  return async function verifyActor(request: Request): Promise<Actor> {
    const token = bearerToken(request);
    if (token === null) throw new Error('unauthenticated');
    const { data, error } = await client.auth.getUser(token);
    const user = data.user;
    if (error || !user || user.is_anonymous || user.app_metadata.provider !== 'google'
      || !user.identities?.some(identity => identity.provider === 'google')) throw new Error('unauthenticated');
    return Object.freeze({ userId: user.id });
  };
}
