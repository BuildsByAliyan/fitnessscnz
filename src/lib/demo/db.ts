/* eslint-disable @typescript-eslint/no-explicit-any */
// In-memory stand-in for the database. Data resets when the dev server restarts.
import { DEMO, seed, uid } from './data';
type Row = Record<string, any>;
export interface Query { table?: string; rpc?: string; args?: Row; ops: [string, ...any[]][] }
const store: Record<string, Row[]> = ((globalThis as any).__gymoraDemo ??= seed());

const FK: Row = { members: 'member_id', packages: 'package_id', batches: 'batch_id', machines: 'machine_id', profiles: 'coach_id', gyms: 'gym_id' };
const sum = (rows: Row[], k: string) => rows.reduce((t, r) => t + (r[k] || 0), 0);

function view(name: string): Row[] {
  if (name.startsWith('v_public_')) {
    const t = name.slice(9);
    return t === 'trainers' ? [] : (store[t] ?? []).map((r) => ({ ...r, gym_slug: 'fitness-scnz' }));
  }
  const gym_id = store.gyms[0].id;
  if (name === 'v_peak_hours') return [7, 18].map((hour) => ({ gym_id, hour, visits: store.attendance.filter((a) => (a.session === 'morning') === (hour === 7)).length, gym_visits: 40, karate_visits: 20 }));
  const out: Row[] = [];
  for (let k = 0; k < 12; k++) {
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - k);
    const year = d.getFullYear(), month = d.getMonth() + 1, key = `${year}-${String(month).padStart(2, '0')}`;
    const paid = store.fees.filter((f) => f.paid_date?.startsWith(key));
    const spent = store.expenses.filter((e) => e.date.startsWith(key));
    if (name === 'v_monthly_expenses') {
      for (const section of ['gym', 'karate', 'general']) out.push({ gym_id, year, month, section, expense: sum(spent.filter((e) => e.section === section), 'amount'), entries: spent.length });
      continue;
    }
    const type = (f: Row) => store.members.find((m) => m.id === f.member_id)?.type;
    const ig = sum(paid.filter((f) => type(f) === 'gym'), 'paid_amount'), ik = sum(paid, 'paid_amount') - ig, et = sum(spent, 'amount');
    out.push({ gym_id, year, month, income_gym: ig, income_karate: ik, income_total: ig + ik, expense_gym: 0, expense_karate: 0, expense_general: et, expense_total: et, profit_gym: ig, profit_karate: ik, net_profit: ig + ik - et });
  }
  return out;
}

// Adds related rows for selects such as "*, members!inner(id, name)".
function embed(table: string, row: Row, select: string): Row | null {
  const out = { ...row };
  for (const m of select.matchAll(/(?:(\w+):)?(\w+)(!\w+)?\s*\(((?:[^()]|\([^()]*\))*)\)/g)) {
    const [, alias, rel, hint, inner] = m;
    if (!store[rel]) continue;
    const fk = FK[rel];
    let value: any;
    if (fk && fk in row) {
      const hit = store[rel].find((r) => r.id === row[fk]);
      value = hit ? embed(rel, hit, inner) : null;
    } else {
      const back = FK[table] ?? `${table.replace(/s$/, '')}_id`;
      value = store[rel].filter((r) => r[back] === row.id);
    }
    if (hint === '!inner' && !value) return null;
    out[alias ?? rel] = value;
  }
  return out;
}

const get = (r: Row, path: string) => path.split('.').reduce<any>((v, k) => v?.[k], r);
function test(r: Row, col: string, op: string, v: any): boolean {
  const x = get(r, col);
  if (op === 'eq') return String(x) === String(v);
  if (op === 'neq') return String(x) !== String(v);
  if (op === 'gt') return x != null && x > v;
  if (op === 'gte') return x != null && x >= v;
  if (op === 'lt') return x != null && x < v;
  if (op === 'lte') return x != null && x <= v;
  if (op === 'is') return v === null || v === 'null' ? x == null : String(x) === String(v);
  if (op === 'in') return (Array.isArray(v) ? v : String(v).replace(/[()"]/g, '').split(',')).map(String).includes(String(x));
  if (op === 'ilike' || op === 'like') return new RegExp(`^${String(v).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/[%*]/g, '.*')}$`, 'i').test(x ?? '');
  if (op === 'contains') return [v].flat().every((i) => (x ?? []).includes(i));
  return true;
}

function nextRoll(type: string): string {
  const prefix = type === 'karate' ? 'KRT' : 'GYM';
  const used = store.members.map((m) => (m.roll_no?.startsWith(prefix) ? Number(m.roll_no.split('-')[1]) : 0));
  return `${prefix}-${String(Math.max(0, ...used) + 1).padStart(4, '0')}`;
}

// Same column defaults as the SQL schema.
const today = () => new Date().toISOString().slice(0, 10);
function defaults(table: string, input: Row): Row {
  if (table === 'members') return { roll_no: nextRoll(input.type), status: 'active', join_date: today(), auto_inactive_exempt: false, expiry_date: null, last_attendance_date: null, inactive_since: null, inactive_reason: null };
  if (table === 'fees') return { discount: 0, paid_amount: 0, status: 'unpaid', paid_date: null, method: null, receipt_no: null };
  if (table === 'admissions_online') return { status: 'pending', reviewed_at: null, reject_reason: null, applicant_name: input.form_data?.name ?? '', applicant_phone: input.form_data?.phone ?? '' };
  if (table === 'machines') return { condition: 'good' };
  if (table === 'maintenance_logs') return { date: today(), repair_cost: 0, fixed_date: null, expense_id: null };
  if (table === 'expenses') return { section: 'general' };
  if (table === 'belt_exams') return { result: 'pending' };
  if (table === 'packages' || table === 'batches') return { is_active: true };
  return {};
}

function rpc(name: string, args: Row): any {
  if (name === 'gym_settings_json') return store.settings[0];
  if (name === 'next_receipt_no') return `RC${new Date().getFullYear()}-${String(Date.now() % 100000).padStart(5, '0')}`;
  if (name === 'next_roll_number') return nextRoll(args.p_type);
  if (name === 'receive_belt_exam_fee') return null;
  if (name === 'record_scan') {
    const code = String(args.p_roll_no ?? '').trim().toUpperCase(), now = new Date().toISOString();
    const member = store.members.find((m) => m.roll_no === code);
    if (!member) return { status: 'not_found', message: 'Card not recognised.', scanned_at: now, code };
    const date = now.slice(0, 10);
    const due = store.fees.filter((f) => f.member_id === member.id && (f.status === 'unpaid' || f.status === 'partial'));
    const card = { ...member, days_until_expiry: null, pending_fee_amount: due.reduce((t, f) => t + f.amount - f.discount - f.paid_amount, 0), pending_fee_months: due.length };
    let record = store.attendance.find((a) => a.member_id === member.id && !a.check_out_time);
    if ((args.p_direction === 'in' && record) || (args.p_direction === 'out' && !record)) return { status: 'ignored_double_scan', message: record ? 'Already inside.' : 'Not checked in.', scanned_at: now, member: card, last_scan_at: record?.check_in_time ?? now, gap_minutes: 2 };
    if (record) Object.assign(record, { check_out_time: now, duration_minutes: Math.round((Date.now() - Date.parse(record.check_in_time)) / 6e4) });
    else store.attendance.push((record = { id: uid(), gym_id: member.gym_id, member_id: member.id, date, check_in_time: now, check_out_time: null, duration_minutes: null, session: 'evening', method: args.p_method, auto_checkout: false }));
    const out = Boolean(record.check_out_time);
    return { status: out ? 'checked_out' : 'checked_in', message: out ? 'Goodbye' : 'Welcome', scanned_at: now, member: card, record, duration_minutes: record.duration_minutes };
  }
  return 0;
}

export function run(q: Query): { data: any; error: any; count: number | null } {
  if (q.rpc) return { data: rpc(q.rpc, q.args ?? {}), error: null, count: null };
  const table = q.table!;
  const find = (name: string) => q.ops.find((o) => o[0] === name);
  const write = q.ops.find((o) => ['insert', 'update', 'upsert', 'delete'].includes(o[0]));
  const select: string = find('select')?.[1] ?? '*';
  const matches = (r: Row) => q.ops.every(([op, a, b, c]) => {
    if (['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'is', 'in', 'ilike', 'like', 'contains'].includes(op)) return test(r, a, op, b);
    if (op === 'not') return !test(r, a, b, c);
    if (op === 'filter') return test(r, a, b, c);
    if (op === 'match') return Object.entries(a).every(([k, v]) => test(r, k, 'eq', v));
    if (op === 'or') return String(a).split(/,(?![^()]*\))/).some((p) => { const [col, o, ...v] = p.split('.'); return test(r, col, o, v.join('.')); });
    return true;
  });
  let rows: Row[];
  if (table.startsWith('v_')) rows = view(table).filter(matches);
  else {
    const all = (store[table] ??= []);
    if (write?.[0] === 'insert' || write?.[0] === 'upsert') {
      rows = [write[1]].flat().map((input: Row) => {
        const old = write[0] === 'upsert' ? all.find((r) => r.id === input.id || (table === 'settings' && r.gym_id === input.gym_id)) : undefined;
        if (old) return Object.assign(old, input);
        const now = new Date().toISOString();
        const row = { id: uid(), gym_id: store.gyms[0].id, created_at: now, updated_at: now, ...defaults(table, input), ...input };
        all.push(row);
        return row;
      });
    } else {
      rows = all.map((r) => embed(table, r, select)).filter((r): r is Row => r !== null && matches(r));
      const ids = new Set(rows.map((r) => r.id));
      if (write?.[0] === 'update') { all.forEach((r) => ids.has(r.id) && Object.assign(r, write[1])); rows = all.filter((r) => ids.has(r.id)); }
      if (write?.[0] === 'delete') store[table] = all.filter((r) => !ids.has(r.id));
    }
    if (write) rows = rows.map((r) => embed(table, r, select) ?? r);
  }
  for (const [op, col, opt] of q.ops.filter((o) => o[0] === 'order').reverse()) if (op) rows.sort((a, b) => String(get(a, col) ?? '').localeCompare(String(get(b, col) ?? ''), undefined, { numeric: true }) * (opt?.ascending === false ? -1 : 1));
  const count = rows.length;
  const range = find('range'), limit = find('limit');
  if (range) rows = rows.slice(range[1], range[2] + 1);
  if (limit) rows = rows.slice(0, limit[1]);
  const one = find('single') || find('maybeSingle');
  const error = find('single') && !rows[0] ? { message: 'Not found', code: 'PGRST116' } : null;
  return { data: find('select')?.[2]?.head ? null : one ? rows[0] ?? null : rows, error, count };
}
export const DEMO_USER = { id: DEMO.userId, email: DEMO.email };
