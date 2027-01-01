import { NextResponse, type NextRequest } from 'next/server';
import { DEMO_COOKIE, isDemo } from '@/lib/demo/client';
import { run } from '@/lib/demo/db';

export async function POST(request: NextRequest) {
  if (!isDemo) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const query = await request.json();
  const publicRead = query.table?.startsWith('v_public_') && query.ops.every((o: string[]) => !['insert', 'update', 'upsert', 'delete'].includes(o[0]));
  if (!publicRead && request.cookies.get(DEMO_COOKIE)?.value !== '1') return NextResponse.json({ data: null, error: { message: 'Please log in.' } });
  return NextResponse.json(run(query));
}
