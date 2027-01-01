import { GYM_PRICING } from '@/constants/config';

/**
 * English dictionary. Gymora is English only.
 * Placeholders look like {name} and are filled by t('key', { name }).
 */
export const en = {

  nav: {
    dashboard: 'Dashboard',
    members: 'Members',
    addMember: 'Add member',
    atRisk: 'At-risk members',
    inactive: 'Inactive members',
    attendance: 'Attendance',
    scan: 'Gate scanner',
    history: 'Attendance history',
    attendanceReports: 'Attendance reports',
    fees: 'Fees',
    karate: 'Karate',
    batches: 'Batches',
    belts: 'Belts',
    machines: 'Machines',
    expenses: 'Expenses',
    profitReport: 'Profit report',
    memberReport: 'Member report',
    admissions: 'Online admissions',
    notifications: 'Notifications',
    settings: 'Settings',
    logout: 'Log out',
    groups: {
      overview: 'Overview',
      people: 'People',
      operations: 'Operations',
      finance: 'Finance',
      system: 'System',
    },
  },

  actions: {
    save: 'Save',
    cancel: 'Cancel',
    delete: 'Delete',
    edit: 'Edit',
    search: 'Search',
    print: 'Print',
    download: 'Download',
    back: 'Back',
    next: 'Next',
    previous: 'Previous',
    submit: 'Submit',
    confirm: 'Confirm',
    close: 'Close',
    retry: 'Try again',
    approve: 'Approve',
    reject: 'Reject',
    reactivate: 'Reactivate',
    call: 'Call',
    whatsapp: 'WhatsApp',
    receiveFees: 'Receive fees',
    viewAll: 'View all',
    viewProfile: 'View profile',
    more: 'More',
    apply: 'Apply',
    reset: 'Reset',
    markExempt: 'Mark exempt',
    sendReminder: 'Send reminder',
    openMenu: 'Open menu',
    toggleTheme: 'Switch theme',
  },

  status: {
    member: {
      inactive: 'Inactive',
    },
    fee: {
      paid: 'Paid',
      unpaid: 'Unpaid',
      partial: 'Partial',
      waived: 'Waived',
    },
    machine: {
      good: 'Good',
      needs_repair: 'Needs repair',
      broken: 'Broken',
    },
    admission: {
      pending: 'Pending',
      approved: 'Approved',
      rejected: 'Rejected',
    },
    attendance: {
      insideNow: 'Inside now',
    },
  },

  terms: {
    gym: 'Gym',
    karate: 'Karate',
    general: 'General',
    male: 'Male',
    female: 'Female',
    mixed: 'Mixed',
    owner: 'Owner',
    admin: 'Admin',
    trainer: 'Trainer',
    all: 'All',
    yes: 'Yes',
    no: 'No',
    today: 'Today',
    total: 'Total',
    days: 'days',
    minutes: 'min',
  },

  months: {
    jan: 'January',
    feb: 'February',
    mar: 'March',
    apr: 'April',
    may: 'May',
    jun: 'June',
    jul: 'July',
    aug: 'August',
    sep: 'September',
    oct: 'October',
    nov: 'November',
    dec: 'December',
  },

  weekdays: {
    mon: 'Mon',
    tue: 'Tue',
    wed: 'Wed',
    thu: 'Thu',
    fri: 'Fri',
    sat: 'Sat',
    sun: 'Sun',
  },


  belts: {
    white: 'White belt',
    yellow: 'Yellow belt',
    orange: 'Orange belt',
    green: 'Green belt',
    blue: 'Blue belt',
    purple: 'Purple belt',
    brown: 'Brown belt',
    black: 'Black belt',
  },

  payment: {
    cash: 'Cash',
    easypaisa: 'Easypaisa',
    jazzcash: 'JazzCash',
    bank: 'Bank transfer',
  },


  fields: {
    reason: 'Reason',
  },

  states: {
    loading: 'Loading...',
    empty: 'Nothing here yet',
    emptyHint: 'When data is added it will show up here.',
    noResults: 'No results found',
    noResultsHint: 'Try a different search or clear the filters.',
    error: 'Something went wrong',
    errorHint: 'We could not load this page. Please try again.',
    saved: 'Saved successfully',
    required: 'This field is required',
  },

  auth: {
    title: 'Welcome back',
    subtitle: 'Log in to manage your gym.',
    email: 'Email address',
    password: 'Password',
    signIn: 'Log in',
    signingIn: 'Logging in...',
    invalid: 'Wrong email or password.',
    poweredBy: 'Powered by Gymora',
    sessionExpired: 'Your session has expired. Please log in again.',
  },

  topbar: {
    searchPlaceholder: 'Search members, roll numbers...',
    notifications: 'Notifications',
    userMenu: 'Account menu',
    lightTheme: 'Light theme',
    darkTheme: 'Dark theme',
  },

  dashboard: {
    greeting: {
      morning: 'Good morning',
      afternoon: 'Good afternoon',
      evening: 'Good evening',
    },
    subtitle: 'Here is how your gym is doing.',
    filters: {
      today: 'Today',
      week: 'This week',
      month: 'This month',
      custom: 'Custom',
      all: 'All',
      gym: 'Gym',
      karate: 'Karate',
    },
    stats: {
      totalMembers: 'Total members',
      gymMembers: 'Gym members',
      karateStudents: 'Karate students',
      newAdmissions: 'New admissions',
      income: 'Income',
      expenses: 'Expenses',
      netProfit: 'Net profit',
      pendingFees: 'Pending fees',
      todayAttendance: 'Today attendance',
      insideNow: 'Inside gym now',
      brokenMachines: 'Broken machines',
      autoInactive: 'Auto-inactive this month',
    },
    charts: {
      incomeVsExpense: 'Income vs expenses',
      gymVsKarate: 'Gym vs Karate profit',
      peakHours: 'Peak hours',
      dailyAttendance: 'Daily attendance',
      income: 'Income',
      expenses: 'Expenses',
      visits: 'Visits',
    },
    lists: {
      feesDue: 'Fees due',
      expiring: 'Expiring memberships',
      pendingAdmissions: 'Pending online admissions',
      atRisk: 'At-risk members',
      liveInside: 'Inside the gym now',
      machineAlerts: 'Machine alerts',
      daysAbsent: '{days} days absent',
      expiresOn: 'Expires {date}',
      insideSince: 'Since {time}',
      nobodyInside: 'Nobody is inside right now.',
      allClear: 'All clear. Nothing needs attention.',
    },
  },

  members: {
    title: 'Members',
    addTitle: 'Add new member',
    searchPlaceholder: 'Search by name, phone or roll number',
    profile: 'Member profile',
    feesGrid: 'Fees {year}',
    card: 'Member card',
    printCard: 'Print card',
    frontSide: 'Front',
    backSide: 'Back',
    rollAssigned: 'Roll number {roll} assigned.',
    inactiveTitle: 'Inactive members',
    inactiveHint: 'Members with no check-in for {days} days. Data is never deleted.',
    atRiskTitle: 'At-risk members',
    atRiskHint: 'Members who have been absent for {days} days or more.',
    exempt: 'Exempt from auto-inactive',
    reactivateTitle: 'Reactivate member',
    reactivateHint: 'Receive fees and set a new expiry date. The roll number stays the same.',
    lastVisit: 'Last visit',
    never: 'Never',
  },

  fees: {
    title: 'Fees',
    receiveTitle: 'Receive fees',
    pending: 'Pending',
    collected: 'Collected',
    payable: 'Payable',
    paidAmount: 'Paid',
    balance: 'Balance',
    receipt: 'Receipt',
    receivedBy: 'Received by',
    selectMonths: 'Select months',
    waive: 'Waive fee',
    waiveReason: 'Reason for waiving',
  },

  scan: {
    title: 'Gate scanner',
    ready: 'Ready to scan',
    hint: 'Hold the member card in front of the camera, or use the USB scanner.',
    cameraStarting: 'Starting camera...',
    manualEntry: 'Enter roll number',
    manualPlaceholder: 'GYM-0001',
    soundOn: 'Sound on',
    soundOff: 'Sound off',
    kioskMode: 'Kiosk mode',
    exitKiosk: 'Exit kiosk mode',
    welcome: 'Welcome {time}',
    goodbye: 'Goodbye - {duration}',
    doubleScan: 'Already scanned a moment ago.',
    blockedUnpaid: 'Fees pending. Please pay at reception.',
    blockedInactive: 'Membership inactive - contact reception.',
    notFound: 'Card not recognised.',
    feesPending: 'Fees pending: {amount}',
    feesClear: 'Fees up to date',
    expiresIn: 'Membership expires in {days} days',
    expired: 'Membership has expired',
    scannedAt: 'Scanned at {time}',
  },

  attendance: {
    title: 'Attendance',
    today: 'Today',
    insideNow: 'Inside now',
    checkIn: 'Check-in',
    checkOut: 'Check-out',
    duration: 'Duration',
    session: 'Session',
    method: 'Method',
    visits: 'Visits',
    totalVisits: 'Total visits',
    averageDuration: 'Average stay',
    autoCheckout: 'Auto check-out',
    edit: 'Correct visit',
    editHint: 'Corrections are saved in the audit log.',
    methods: {
      qr: 'QR scan',
      roll: 'Roll number',
      manual: 'Manual',
    },
  },

  karate: {
    title: 'Karate',
    students: 'Students',
    beltsTitle: 'Belt progress',
    currentBelt: 'Current belt',
  },

  machines: {
    title: 'Machines',
    addMachine: 'Add machine',
    reportIssue: 'Report issue',
    markFixed: 'Mark as fixed',
    lastService: 'Last service',
    nextService: 'Next service',
    stillOpen: 'Still open',
    allGood: 'All machines are in good condition.',
  },


  reports: {
    exportPdf: 'Export PDF',
  },

  admissions: {
    title: 'Online admissions',
    pendingHint: 'Call the applicant, collect fees at the gym, then approve.',
    approveTitle: 'Approve admission',
    approved: 'Admission approved. Roll number {roll} created.',
    rejected: 'Admission rejected.',
    receivedOn: 'Received {date}',
    none: 'No pending admissions.',
  },

  notifications: {
    title: 'Notifications',
    none: 'No notifications yet.',
  },

  settings: {
    title: 'Settings',
    autoCheckoutTime: 'Auto check-out time',
    allowUnpaidEntry: 'Allow entry with unpaid fees (shows a red warning)',
    doubleScanGap: 'Ignore repeat scans within (minutes)',
    twoScannerMode: 'Two scanners (entry only and exit only)',
    autoInactiveEnabled: 'Turn on auto-inactive',
    inactiveAfterDays: 'Make inactive after (days without a visit)',
    inactiveWarningDays: 'First warning at day',
    inactiveFinalWarningDays: 'Final warning at day',
    applyToGym: 'Apply to gym members',
    applyToKarate: 'Apply to karate students',
    exemptPaidMembers: 'Do not make paid-ahead members inactive',
    reactivationRequiresNewAdmission: 'Returning members need a new admission',
    feeDueDay: 'Fee due day of the month',
    feeReminderDays: 'Remind before due date (days)',
    whatsappMode: 'WhatsApp mode',
    whatsappLink: 'Click-to-send links',
    whatsappApi: 'WhatsApp API',
    installApp: 'Install app',
  },

  site: {
    nav: {
      services: 'Services',
      karate: 'Karate',
      schedule: 'Schedule',
      gallery: 'Gallery',
      plans: 'Plans',
      contact: 'Contact',
      login: 'Log in',
      joinNow: 'Join now',
      menu: 'Menu',
      closeMenu: 'Close menu',
    },
    hero: {
      line1: 'Train harder.',
      line2: 'Move better.',
      line3: 'Stay disciplined.',
      joinNow: 'Join now',
      aboutGym: 'About the gym',
      membersLabel: 'active members',
      proofText:
        'Open 24 hours, with modern machines and equipment in Shah Faisal Town, Karachi.',
    },
    marquee: {
      strength: 'Strength',
      cardio: 'Cardio',
      karate: 'Training',
      discipline: 'Discipline',
      fitness: 'Fitness',
    },
    about: {
      label: 'Fitness and Training',
      more: 'See our services',
      previous: 'Previous zone',
      next: 'Next zone',
      zones: {
        power: {
          title: 'Power zone',
        },
        cardio: {
          title: 'Cardio zone',
          text: 'Treadmills, bikes and open space to build your stamina.',
        },
        karate: {
          title: 'Training area',
          text: 'Open floor space to stretch, warm up and train.',
        },
      },
    },
    services: {
      label: 'Why us',
      title: 'Everything you need to train well',
      coaches: 'Guidance for every member, from the first day.',
      belts: 'Join online from your phone, in a few minutes.',
      machines: 'Modern machines, serviced regularly.',
      timings: 'Open day and night, seven days a week.',
      hall: 'A clean and spacious training floor.',
      qr: 'QR smart entry with automatic attendance.',
      programsValue: '24/7',
      programsText: 'open every day, all day and night',
    },
    machines: {
      label: 'Equipment',
      title: 'Modern machines for every goal',
      subtitle: 'From treadmills to free weights, everything is maintained and ready for you.',
    },
    karate: {
      label: 'Karate program',
      title: 'Learn discipline, earn your belt',
      ageGroups: 'Age groups',
      kids: 'Kids',
      teens: 'Teens',
      adults: 'Adults',
      beltLadder: 'Belt ladder',
      coach: 'Head coach',
      batches: 'Batch timings',
    },
    pricing: {
      label: 'Plans',
      title: 'Simple plans, no surprises',
      popular: 'Most popular',
      note: `Gym: Rs ${GYM_PRICING.firstPayment.toLocaleString('en-PK')} to join (admission + first month), then Rs ${GYM_PRICING.monthlyFee} per month.`,
    },
    trainers: {
      label: 'Our team',
      title: 'Coaches who care',
      experience: '{years} years experience',
    },
    gallery: {
      label: 'Gallery',
      title: 'Life at the gym',
      close: 'Close photo',
      previous: 'Previous photo',
      next: 'Next photo',
    },
    testimonials: {
      label: 'Stories',
      title: 'What our members say',
      previous: 'Previous story',
      next: 'Next story',
    },
    admissionStrip: {
      title: 'Apply online in 2 minutes',
      text: 'Fill in a short form and we will call you to confirm.',
      button: 'Apply now',
    },
    contact: {
      label: 'Contact',
      title: 'Visit us or say hello',
      phone: 'Phone',
      whatsapp: 'WhatsApp',
      address: 'Address',
      hours: 'Opening hours',
      directions: 'Get directions',
      facebook: 'Facebook',
      mapTitle: 'Gym location',
      callNow: 'Call now',
      chatNow: 'Chat on WhatsApp',
    },
    footer: {
      tagline: 'Fitness . Training',
      followUs: 'Follow us',
      rights: 'All rights reserved.',
    },
    admission: {
      thankYouTitle: 'Thank you, {name}!',
      thankYouText: 'We received your application. Our team will call you soon to confirm your admission.',
    },
  },
};

export type Dictionary = typeof en;

/* ------------------------------ Typed keys ------------------------------ */

type Paths<T> = {
  [K in keyof T & string]: T[K] extends string ? K : `${K}.${Paths<T[K]>}`;
}[keyof T & string];

/** Every valid dotted key, for example "nav.dashboard" or "site.hero.line1". */
export type TranslationKey = Paths<Dictionary>;

export type TranslationParams = Readonly<Record<string, string | number>>;

function lookup(dictionary: Dictionary, key: string): string | undefined {
  let node: unknown = dictionary;
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' && node.length > 0 ? node : undefined;
}

function fillParams(text: string, params?: TranslationParams): string {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

/**
 * Translate a key. Falls back to the key itself if it is missing.
 * Works in Server Components and Client Components, no hook needed.
 */
export function t(key: TranslationKey, params?: TranslationParams): string {
  return fillParams(lookup(en, key) ?? key, params);
}
