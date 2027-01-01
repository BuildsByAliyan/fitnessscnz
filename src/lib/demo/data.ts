/* eslint-disable @typescript-eslint/no-explicit-any */
// Fake showcase data. Every person here is invented.
type Row = Record<string, any>;
export const DEMO = { email: 'demo@fitnessscnz.com', password: 'Scnz767520Gym', userId: '00000000-0000-4000-8000-000000000001' };
let n = 100;
export const uid = () => `00000000-0000-4000-8000-${String(n++).padStart(12, '0')}`;
const day = (back: number) => new Date(Date.now() - back * 864e5).toISOString().slice(0, 10);

export function seed(): Record<string, Row[]> {
  n = 100;
  const gym_id = uid(), at = new Date().toISOString();
  const base = () => ({ id: uid(), gym_id, created_at: at, updated_at: at });
  const gym = { ...base(), id: gym_id, slug: 'fitness-scnz', name: 'Fitness SCNZ', tagline: 'Fitness • Training', logo_url: null, accent_color: '#FF1F3D', phone: '0317 1033387', whatsapp: '923171033387', address: 'V4GP+JXC, Block 5, Shah Faisal Colony, Shah Faisal Town', city: 'Karachi', facebook_url: null, map_url: 'https://www.google.com/maps/search/?api=1&query=Fitness+SCNZ+V4GP%2BJXC+Shah+Faisal+Town+Karachi', timezone: 'Asia/Karachi', plan: 'pro' };
  const profiles = [{ ...base(), id: DEMO.userId, full_name: 'Demo Owner', role: 'owner', phone: '0317 1033387', email: DEMO.email, photo_url: null, is_active: true }];
  const pack = (name: string, type: string, months: number, price: number, i: number) => ({ ...base(), name, type, duration_months: months, price, admission_fee: 200, features: ['Open 24 hours', 'Cardio, strength and free weights', 'QR card entry'], is_active: true, sort_order: i });
  const packages = [pack('Gym - Monthly', 'gym', 1, 800, 1)];
  const batch = (name: string, type: string, start_time: string, end_time: string) => ({ ...base(), name, type, audience: type === 'gym' ? 'male' : 'mixed', days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], start_time, end_time, coach_id: DEMO.userId, is_active: true });
  const batches = [batch('Morning', 'gym', '00:00', '12:00'), batch('Evening', 'gym', '12:00', '00:00')];
  const names = ['Ali Raza', 'Hamza Khan', 'Usman Tariq', 'Bilal Ahmed', 'Saad Iqbal', 'Farhan Ali', 'Zain Abbas', 'Owais Sheikh', 'Danish Malik', 'Shahzaib Noor', 'Arsalan Baig', 'Fahad Qureshi', 'Ayan Siddiqui', 'Hiba Fatima', 'Rayyan Aslam', 'Eman Zahra', 'Taha Yousuf', 'Anaya Imran', 'Ibrahim Shah', 'Moiz Ansari'];
  const members = names.map((name, i) => {
    const karate = false, status = i === 7 || i === 17 ? 'inactive' : 'active';
    return { ...base(), roll_no: karate ? `KRT-${String(i - 11).padStart(4, '0')}` : `GYM-${String(i + 1).padStart(4, '0')}`, type: karate ? 'karate' : 'gym', name, guardian_name: karate ? 'Demo Guardian' : null, phone: `0300-00000${String(i).padStart(2, '0')}`, whatsapp: null, cnic: null, address: 'Shah Faisal Town, Karachi', dob: null, gender: ['Hiba', 'Eman', 'Anaya'].some((g) => name.startsWith(g)) ? 'female' : 'male', emergency_contact_name: null, emergency_contact_phone: null, medical_note: null, photo_url: null, package_id: packages[0].id, batch_id: batches[i % 2].id, belt: karate ? ['white', 'yellow', 'orange', 'green'][i % 4] : null, join_date: day(30 + i * 9), expiry_date: day(-20), status, last_attendance_date: day(status === 'active' ? i % 3 : 40), inactive_since: status === 'active' ? null : day(9), inactive_reason: status === 'active' ? null : 'No attendance', auto_inactive_exempt: false, notes: null };
  });
  const fees: Row[] = [], attendance: Row[] = [];
  members.forEach((m, i) => {
    for (let k = 0; k < 6; k++) {
      const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - k);
      const paid = !(k === 0 && i % 4 === 0);
      fees.push({ ...base(), member_id: m.id, month: d.getMonth() + 1, year: d.getFullYear(), amount: 800, discount: 0, paid_amount: paid ? 800 : 0, status: paid ? 'paid' : 'unpaid', paid_date: paid ? (k ? day(k * 30) : day(0)) : null, method: paid ? 'cash' : null, receipt_no: paid ? `RC${new Date().getFullYear()}-${String(fees.length + 1).padStart(5, '0')}` : null, received_by: DEMO.userId, note: null });
    }
    for (let k = 0; k < 14; k++) {
      if (m.status !== 'active' || (i + k) % 3 === 0) continue;
      const hour = i % 2 ? 18 : 7, inAt = new Date(`${day(k)}T${String(hour).padStart(2, '0')}:${String(i * 2).padStart(2, '0')}:00+05:00`);
      const open = k === 0 && i % 5 === 1;
      attendance.push({ ...base(), member_id: m.id, date: day(k), check_in_time: inAt.toISOString(), check_out_time: open ? null : new Date(+inAt + 75 * 6e4).toISOString(), duration_minutes: open ? null : 75, session: hour < 12 ? 'morning' : 'evening', method: 'qr', auto_checkout: false, marked_by: DEMO.userId, edited_by: null, edited_at: null });
    }
  });
  const machines = ['Treadmill', 'Elliptical Cross Trainer', 'Spin Exercise Bike', 'Leg Press', 'Smith Machine', 'Lat Pulldown', 'Seated Cable Row', 'Cable Crossover', 'Cable Fly', 'Chest Press', 'Incline Chest Press', 'Pec Deck Fly', 'Shoulder Press', 'Leg Extension', 'Leg Curl', 'Hack Squat', 'Preacher Curl Bench', 'Adjustable Bench Set', 'Dumbbell Rack', 'Power Rack'].map((name, i) => ({ ...base(), name, photo_url: `/images/machines/${name.toLowerCase().replace(/ /g, '-')}.webp`, purchase_date: day(400), price: 90000 + i * 5000, condition: i === 3 ? 'needs_repair' : i === 0 || i === 7 ? 'broken' : 'good', last_service: day(40), next_service: day(-20), notes: null }));
  const maintenance_logs = [{ ...base(), machine_id: machines[3].id, issue: 'Foot plate rattles', reported_by: DEMO.userId, date: day(3), repair_cost: 0, fixed_date: null, expense_id: null }];
  const expenses: Row[] = [];
  for (let k = 0; k < 6; k++) [['rent', 4000], ['electricity', 2500], ['salaries', 3000]].forEach(([category, amount]) => expenses.push({ ...base(), category, amount, date: day(k * 30), note: null, section: 'general', maintenance_log_id: null, created_by: DEMO.userId }));
  const admissions_online = ['Kashif Demo', 'Noman Demo'].map((name, i) => ({ ...base(), form_data: { name, type: 'gym', phone: '0300-0000099' }, photo_url: null, status: 'pending', applicant_name: name, applicant_phone: `0300-000009${i}`, reject_reason: null, reviewed_by: null, reviewed_at: null }));
  const settings = [{ ...base(), gym_name: gym.name, opening_time: '00:00', closing_time: '00:00', auto_checkout_time: '04:00', morning_start: '00:00', morning_end: '12:00', evening_start: '12:00', evening_end: '00:00', working_days: batches[0].days, allow_unpaid_entry: true, double_scan_gap_minutes: 2, two_scanner_mode: false, auto_inactive_enabled: true, inactive_after_days: 30, inactive_warning_days: 20, inactive_final_warning_days: 27, apply_to_gym: true, apply_to_karate: false, exempt_paid_members: true, reactivation_requires_new_admission: false, fee_due_day: 10, fee_reminder_days_before: 3, whatsapp_mode: 'link' }];
  return { gyms: [gym], profiles, packages, batches, members, fees, attendance, machines, maintenance_logs, expenses, admissions_online, settings, belt_exams: [], notifications_log: [], audit_logs: [] };
}
