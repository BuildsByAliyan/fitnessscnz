/* eslint-disable @typescript-eslint/no-explicit-any */
import { DEMO } from './data';
import type { Query } from './db';

// This build is a showcase: always fake data and a fake login, no database.
export const isDemo: boolean = true;
export const DEMO_COOKIE = 'scnz_demo';
const user = { id: DEMO.userId, email: DEMO.email };

export function demoClient(exec: (q: Query) => any, signedIn: () => boolean): any {
  const build = (q: Query): any => {
    const proxy: any = new Proxy({}, {
      get(_, key: string) {
        if (key === 'then') return (ok: any, fail: any) => Promise.resolve(exec(q)).then(ok, fail);
        return (...args: any[]) => { q.ops.push([key, ...args]); return proxy; };
      },
    });
    return proxy;
  };
  const cookie = (value: string, age: number) => { if (typeof document !== 'undefined') document.cookie = `${DEMO_COOKIE}=${value}; path=/; max-age=${age}; samesite=lax`; };
  const channel: any = { on: () => channel, subscribe: () => channel, unsubscribe: () => {} };
  return {
    from: (table: string) => build({ table, ops: [] }),
    rpc: (rpc: string, args?: any) => build({ rpc, args, ops: [] }),
    channel: () => channel,
    removeChannel: () => {},
    storage: { from: () => ({ list: async () => ({ data: [], error: null }), upload: async (path: string) => ({ data: { path }, error: null }), remove: async () => ({ data: [], error: null }), getPublicUrl: () => ({ data: { publicUrl: '' } }), createSignedUrl: async () => ({ data: { signedUrl: '' }, error: null }), createSignedUrls: async () => ({ data: [], error: null }) }) },
    auth: {
      getUser: async () => ({ data: { user: signedIn() ? user : null }, error: null }),
      signInWithPassword: async ({ email, password }: { email: string; password: string }) => {
        if (email.toLowerCase() !== DEMO.email || password !== DEMO.password) return { data: { user: null }, error: { message: 'Invalid login credentials', status: 400 } };
        cookie('1', 86400);
        return { data: { user }, error: null };
      },
      signOut: async () => { cookie('', 0); return { error: null }; },
      onAuthStateChange: (cb: any) => {
        setTimeout(() => cb('INITIAL_SESSION', signedIn() ? { user } : null), 0);
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
    },
  };
}
