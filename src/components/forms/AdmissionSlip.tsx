'use client';

import type { AdmissionSlipData } from '@/lib/admissionSlip';

/**
 * Printable admission form. One A4 page holds two identical copies:
 * the GYM COPY stays at the front desk (the paper proof), the MEMBER COPY goes home with the member.
 * Both have a signature box for the member or guardian and one for the gym.
 */

export interface AdmissionSlipProps {
  data: AdmissionSlipData;
  gymName: string;
  gymPhone?: string | null;
}

const DASH = '-';

function show(value: string | undefined | null): string {
  const text = (value ?? '').trim();
  return text || DASH;
}

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return DASH;
  return date.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function formatDate(value: string): string {
  if (!value) return DASH;
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function Field({ label, value, wide = false }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={wide ? 'col-span-2' : undefined}>
      <p className="text-[9px] font-semibold uppercase tracking-wide text-neutral-500">{label}</p>
      <p className="break-words border-b border-neutral-300 pb-0.5 text-[12px] font-medium leading-snug text-black">{value}</p>
    </div>
  );
}

function Copy({ data, gymName, gymPhone, label }: AdmissionSlipProps & { label: string }) {
  return (
    <section
      aria-label={label}
      className="break-inside-avoid border border-black bg-white p-4 text-black print:h-[137mm] print:overflow-hidden print:p-[6mm]"
    >
      <header className="flex items-start justify-between gap-3 border-b-2 border-black pb-2">
        <div>
          <h2 className="text-[16px] font-bold leading-tight">{gymName}</h2>
          {gymPhone ? <p className="text-[11px] text-neutral-700">Phone: {gymPhone}</p> : null}
          <p className="mt-1 text-[13px] font-bold uppercase tracking-wide">Admission Form</p>
        </div>
        <div className="text-end">
          <span className="inline-block rounded border border-black px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider">
            {label}
          </span>
          <p className="mt-1 text-[11px]">
            Ref: <strong>{data.ref}</strong>
          </p>
          <p className="text-[11px]">Date: {formatDateTime(data.submittedAt)}</p>
        </div>
      </header>

      <div className="mt-3 flex gap-3">
        <div className="grid flex-1 grid-cols-2 gap-x-4 gap-y-2">
          <Field label="Full name" value={show(data.name)} />
          <Field label="Programme" value={show(data.programme)} />
          <Field label="Phone" value={show(data.phone)} />
          <Field label="WhatsApp" value={show(data.whatsapp)} />
          <Field label="Gender" value={show(data.gender)} />
          <Field label="Date of birth" value={formatDate(data.dob)} />
          <Field label="CNIC / B-Form" value={show(data.cnic)} />
          <Field label="Parent / guardian" value={show(data.guardianName)} />
          <Field label="Address" value={show(data.address)} wide />
          <Field label="Emergency contact" value={show(data.emergencyName)} />
          <Field label="Emergency phone" value={show(data.emergencyPhone)} />
          <Field label="Package" value={show(data.packageName)} />
          <Field label="Fee" value={show(data.feeText)} />
          <Field label="Batch / timing" value={show(data.batchName)} />
          <Field label="Preferred joining date" value={formatDate(data.joinDate)} />
          <Field label="Medical note" value={show(data.medicalNote)} wide />
        </div>
        <div className="flex h-[34mm] w-[27mm] shrink-0 items-center justify-center overflow-hidden border border-dashed border-neutral-500 text-center text-[10px] text-neutral-500">
          {data.photo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={data.photo} alt="Applicant" className="size-full object-cover" />
          ) : (
            'Paste photo here'
          )}
        </div>
      </div>

      <p className="mt-3 text-[10px] leading-snug text-neutral-800">
        I confirm that the details above are correct. I will follow the rules of the gym and the instructions of the coaches.
        Fees are paid at the front desk and a fee receipt is issued. This form is not a fee receipt.
      </p>

      <div className="mt-6 grid grid-cols-2 gap-8 text-[10px]">
        <div>
          <div className="h-8 border-b border-black" />
          <p className="mt-1">Member / guardian signature and date</p>
        </div>
        <div>
          <div className="h-8 border-b border-black" />
          <p className="mt-1">Gym representative signature and stamp</p>
        </div>
      </div>
    </section>
  );
}

export function AdmissionSlip({ data, gymName, gymPhone }: AdmissionSlipProps) {
  return (
    <div className="admission-slip mx-auto w-full max-w-[210mm] bg-white p-2 text-black print:max-w-none print:p-0">
      <style>{'@media print { @page { size: A4 portrait; margin: 6mm; } }'}</style>
      <Copy data={data} gymName={gymName} gymPhone={gymPhone} label="Gym copy" />
      <p className="my-3 text-center text-[10px] tracking-widest text-neutral-500 print:my-[2mm]">
        - - - - - - - - - - - - - - - - - cut here - - - - - - - - - - - - - - - - -
      </p>
      <Copy data={data} gymName={gymName} gymPhone={gymPhone} label="Member copy" />
    </div>
  );
}

export default AdmissionSlip;
