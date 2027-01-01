/**
 * The details a visitor typed in the online admission form, kept in this browser tab only (sessionStorage)
 * so the thank-you page can print the admission form (gym copy + member copy). Nothing here is sent anywhere.
 */

export interface AdmissionSlipData {
  /** Short reference number shown on both copies, for example ADM-3F9A12BC. */
  ref: string;
  /** ISO date-time of the submission. */
  submittedAt: string;
  name: string;
  phone: string;
  whatsapp: string;
  gender: string;
  dob: string;
  cnic: string;
  address: string;
  guardianName: string;
  emergencyName: string;
  emergencyPhone: string;
  programme: string;
  packageName: string;
  feeText: string;
  batchName: string;
  joinDate: string;
  medicalNote: string;
  notes: string;
  /** Small JPEG data URL of the applicant's photo (about 300 px), or an empty string when no photo was chosen. */
  photo: string;
}

const KEY = 'gymora:last-admission';

export function saveAdmissionSlip(data: AdmissionSlipData): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    // Private mode or blocked storage: the thank-you page simply has no print button.
  }
}

export function loadAdmissionSlip(): AdmissionSlipData | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AdmissionSlipData> | null;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.name !== 'string') return null;
    return parsed as AdmissionSlipData;
  } catch {
    return null;
  }
}

/** Shrinks a chosen photo to a small JPEG data URL (max 360 px, about 30 KB) so it fits in sessionStorage and the PDF. */
export async function photoToSlipDataUrl(file: Blob | null | undefined): Promise<string> {
  if (!file || typeof window === 'undefined') return '';
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 360 / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return '';
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    return canvas.toDataURL('image/jpeg', 0.8);
  } catch {
    return '';
  }
}
