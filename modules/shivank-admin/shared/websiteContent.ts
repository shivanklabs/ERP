export type WebsiteLink = {
  label: string;
  href: string;
  external?: boolean;
};

export type WebsiteBadge = {
  id: string;
  eyebrow: string;
  value: string;
  target?: string;
};

export type WebsiteNotice = {
  id: string;
  title: string;
  category: 'Notice' | 'Merit List' | 'Circular' | 'Certification';
  session: string;
  summary: string;
};

export type WebsiteEvent = {
  id: string;
  title: string;
  tag: string;
  dateLabel: string;
  summary: string;
  image?: string;
};

export type WebsiteProgramTrack = {
  id: string;
  level: string;
  title: string;
  badge: string;
  affiliation: string;
  description: string;
  highlights: string[];
};

export type WebsiteCampusFacility = {
  id: string;
  title: string;
  category: 'campus' | 'academic' | 'labs' | 'life';
  categoryLabel: string;
  image: string;
  caption: string;
  highlights: string[];
};

export type WebsitePortalEntry = {
  id: string;
  title: string;
  roleLabel: string;
  href: string;
  description: string;
};

export type WebsiteTestimonial = {
  id: string;
  name: string;
  program: string;
  quote: string;
  initials: string;
};

export type WebsiteAdmissionStep = {
  id: string;
  step: string;
  title: string;
  timeline: string;
  description: string;
  checklist: string[];
};

export type WebsiteSectionLayout = {
  id: 'hero' | 'about' | 'notices' | 'admissions' | 'academics' | 'campus' | 'portals' | 'testimonials';
  visible: boolean;
  order: number;
};

export const defaultWebsiteContent = {
  identity: {
    shortName: 'DPG Degree College',
    fullName: 'DPG DEGREE COLLEGE',
    universeName: 'DPG UNIVERSE',
    accreditationLine: 'An Autonomous College • Approved by AICTE, NCTE & Affiliated to MDU, Rohtak',
    recognitionLine: "Recognized 2(f) by UGC & Accredited with 'A' Grade by NAAC",
    sisterInstitution: 'DPG School of Technology & Management',
    welcomeEyebrow: 'Welcome to',
    welcomeHeading: 'DPG Degree College',
    welcomeCopy:
      'At DPG Degree College, we pride ourselves on our unwavering commitment to academic excellence and holistic development, as evidenced by our esteemed Grade "A" accreditation from NAAC.',
    address: '70A, Delhi-Jaipur Expy, Block A, Sector 34, Gurugram, Haryana',
    generalPhone: '+91-70650-46229',
    admissionPhone: '+91-92500-08494',
    adminIgnouPhone: '+91-971-721-7335',
    officialDomain: 'https://www.dpgdegreecollege.com',
    mapUrl: 'https://www.google.com/maps/search/?api=1&query=DPG+Degree+College+Sector+34+Gurugram+Haryana',
    logoSrc: '/images/campus/dpg-logo.png',
  },
  header: {
    utilityLinks: [
      { label: 'Information Corner', href: '#notices' },
      { label: 'E-Learning', href: '#erp-portals' },
      { label: 'Gallery', href: '#infrastructure' },
      { label: 'IGNOU Study Center', href: '#contact' },
      { label: 'ITEP', href: '#academics' },
      { label: 'Contact Us', href: '#contact' },
    ] as WebsiteLink[],
    navigation: [
      { label: 'About Us', href: '#about' },
      { label: 'Admissions', href: '#admissions' },
      { label: 'Academics', href: '#academics' },
      { label: 'Notices', href: '#notices' },
      { label: 'Campus & Labs', href: '#infrastructure' },
      { label: 'Placements', href: '#testimonials' },
      { label: 'ERP Portals', href: '#erp-portals' },
      { label: 'Contact', href: '#contact' },
    ] as WebsiteLink[],
    announcementTicker: [
      'Admission Open 2026-27 & Ph.D Admission 2026-27',
      'Provisional merit list of B.Sc. B.Ed.',
      'Provisional merit list of B.A. B.Ed.',
      "Accredited with Grade 'A' by NAAC • NIRF Data Participating Institution",
    ],
    badges: [
      { id: 'admissions', eyebrow: 'Admissions', value: 'Open 2026-27', target: 'inquiry' },
      { id: 'doctoral', eyebrow: 'Doctoral', value: 'Ph.D 2026-27', target: '#academics' },
      { id: 'partner', eyebrow: 'Partner Wing', value: 'DPG STM & NIRF Data' },
    ] as WebsiteBadge[],
    portalShortcuts: [
      { label: 'Student ERP', href: '/student' },
      { label: 'Faculty', href: '/faculty' },
      { label: 'Parent ERP', href: '/parent' },
      { label: 'Library', href: '/library' },
      { label: 'Exam Cell', href: '/exam' },
      { label: 'Finance', href: '/finance' },
      { label: 'Comm Desk', href: '/comm' },
      { label: 'Admin', href: '/admin' },
    ],
  },
  hero: {
    eyebrow: 'NAAC GRADE A • UGC 2(F) • AUTONOMOUS INSTITUTION',
    title: 'Academic Excellence & Holistic Development in Gurugram',
    lead: 'Situated along Delhi-Jaipur Expressway, Sector 34, DPG Degree College unites MDU Rohtak-affiliated programmes, modern research laboratories, and integrated CampusOS ERP workflows.',
    admissionCta: 'Admission Inquiry 2026-27',
    erpCta: 'Sign in to CampusOS ERP',
    exploreCta: 'Explore Campus',
    slides: [
      {
        id: 'campus',
        label: '01 / Main Campus',
        title: '23+ Acres of Lush Green Campus',
        subtitle: 'Sector 34, Delhi-Jaipur Expressway, Gurugram',
        image: '/images/campus/slider-1.jpg',
      },
      {
        id: 'library',
        label: '02 / Central Library',
        title: 'Central Library & Digital Reading Hall',
        subtitle: 'Departmental books, reference journals & e-library access',
        image: '/images/campus/library.jpg',
      },
      {
        id: 'classroom',
        label: '03 / Smart Classrooms',
        title: 'ICT-Enabled Lecture & Seminar Halls',
        subtitle: 'Interactive projection & structured academic delivery',
        image: '/images/campus/classroom-2.jpg',
      },
      {
        id: 'sports',
        label: '04 / Sports Arena',
        title: 'Football Turf & Cricket Complex',
        subtitle: 'All-weather grounds & NSS athletics meets',
        image: '/images/campus/sports-1.jpg',
      },
    ],
    metrics: [
      { label: 'Campus Area', value: '23+ Acres', note: 'Lush green campus at Sector 34, Gurugram' },
      { label: 'NAAC Rating', value: "Grade 'A'", note: 'Autonomous • UGC 2(f) recognized' },
      { label: 'Placement Network', value: '100+', note: 'Recruiters & dedicated placement cell' },
      { label: 'Affiliation', value: 'MDU Rohtak', note: 'Approved by AICTE & NCTE' },
    ],
  },
  about: {
    eyebrow: 'Welcome to',
    title: 'DPG Degree College',
    copy: 'At DPG Degree College, we pride ourselves on our unwavering commitment to academic excellence and holistic development, as evidenced by our esteemed Grade "A" accreditation from NAAC.',
    details:
      'Approved by AICTE and NCTE, recognized under Section 2(f) by UGC, and affiliated to Maharshi Dayanand University (MDU), Rohtak.',
    image: '/images/campus/welcome-campus.jpg',
    pillars: [
      {
        id: 'governance',
        kicker: '01 / GOVERNANCE',
        title: 'Autonomous & IQAC Driven',
        copy: 'Academic Calendar, Statutory Committees, Annual Reports & NIRF Data transparency.',
      },
      {
        id: 'skills',
        kicker: '02 / INDUSTRY & SKILLS',
        title: 'Global Language & Market Visits',
        copy: 'SEBI NISM Trade Fair visits, A1 German/Spanish/French courses & 100+ placement partners.',
      },
    ],
  },
  notices: {
    eyebrow: 'INFORMATION CORNER • 2025–2026',
    title: 'Notices, Circulars & Campus Highlights',
    noticesTitle: 'Notices & Circulars',
    eventsTitle: 'Latest News & Events',
    notices: [
      {
        id: 'fee-payment-25-26',
        title: 'Notice regarding fee payment 2025-2026',
        category: 'Notice',
        session: '2025–2026',
        summary: 'Schedule and portal guidelines for annual and semester fee submission via institutional accounts.',
      },
      {
        id: 'ptm-oct-2025',
        title: 'PTM Notice Oct 2025',
        category: 'Circular',
        session: 'Oct 2025',
        summary: 'Parent–Teacher Meeting notification to review attendance, internal assessments, and ward progress.',
      },
      {
        id: 'mdu-reappear-notice',
        title: 'MDU Reappear / Reapper last date notice',
        category: 'Notice',
        session: 'Examination',
        summary: 'Important deadline notice for MDU Rohtak examination reappear form submission and verification.',
      },
      {
        id: 'a1-language-cert',
        title: 'A1 Language Certification Course – German, Spanish, French',
        category: 'Certification',
        session: 'Skill Add-on',
        summary: 'Enrollment open for A1-level foreign language certification batches to boost global employability.',
      },
      {
        id: 'merit-list-bed',
        title: 'Provisional merit list of B.Sc. B.Ed. & B.A. B.Ed.',
        category: 'Merit List',
        session: 'ITEP',
        summary: 'Provisional admission merit lists published for integrated teacher education programmes.',
      },
    ] as WebsiteNotice[],
    events: [
      {
        id: 'sebi-pavilion',
        title: 'Visit to "Bharat Ka Share Bazar" Pavilion at the International Trade Fair 2025 by SEBI',
        tag: 'Industry Exposure',
        dateLabel: '2025',
        summary:
          'Students visited the NISM and SEBI pavilion at the International Trade Fair to gain practical insight into capital markets, investor awareness, and financial literacy.',
        image: '/images/campus/welcome-campus.jpg',
      },
      {
        id: 'vande-mataram-150',
        title: 'Celebration of 150 Years of Vande Mataram',
        tag: 'Cultural',
        dateLabel: '2025',
        summary:
          'Campus-wide cultural and literary commemoration celebrating heritage, student participation, and institutional values.',
      },
      {
        id: 'nss-sports-2025',
        title: 'Sports event in collaboration with NSS committee 2025',
        tag: 'NSS & Sports',
        dateLabel: '2025',
        summary:
          'Inter-departmental athletics and field tournaments organized jointly with the NSS unit on the Sector 34 campus grounds.',
        image: '/images/campus/sports-2.jpg',
      },
      {
        id: 'flash-mob-nss',
        title: 'Flash Mob Awareness Drive (NSS)',
        tag: 'Community',
        dateLabel: '2025',
        summary:
          'Student volunteers conducted an interactive civic awareness campaign promoting social responsibility and outreach.',
      },
      {
        id: 'national-seminar',
        title: 'One Day Multidisciplinary National Seminar',
        tag: 'Academic Research',
        dateLabel: '2025',
        summary:
          'Faculty, researchers, and scholars convened for paper presentations and interdisciplinary dialogue across Arts, Commerce, and Sciences.',
      },
    ] as WebsiteEvent[],
    quickResources: [
      {
        id: 'brochure',
        title: 'Downloads & Brochure',
        subtitle: 'Admission Brochure 2026 & Syllabi',
        href: '#academics',
        icon: 'download' as const,
      },
      {
        id: 'gallery',
        title: 'Photo Gallery',
        subtitle: 'Campus, Labs, Library & Sports',
        href: '#infrastructure',
        icon: 'academics' as const,
      },
    ],
  },
  admissions: {
    eyebrow: 'ADMISSIONS 2026–27 • ELIGIBILITY, DATES & PROCESS',
    title: 'Admission Process & Intake Guidelines',
    ctaLabel: 'Start Admission Inquiry',
    steps: [
      {
        id: 'step-inquiry',
        step: 'Step 01',
        title: 'Online Inquiry & Course Counseling',
        timeline: 'May – July 2026',
        description:
          'Submit your preferred stream and contact details online or visit the Sector 34 Admissions Desk for subject-combination guidance.',
        checklist: [
          'Minimum 10+2 pass from recognized board for UG / ITEP tracks',
          'Graduation degree in relevant discipline for PG programmes',
          'Admissions Helpline: +91-92500-08494',
        ],
      },
      {
        id: 'step-merit',
        step: 'Step 02',
        title: 'Merit Screening & Document Verification',
        timeline: 'Merit Rounds',
        description:
          'Provisional merit lists are published in the Notices Corner. Shortlisted candidates complete in-person document verification.',
        checklist: [
          '10th & 12th marksheets (plus graduation marksheet for PG)',
          'Transfer / Migration Certificate & Character Certificate',
          'Passport-size photographs & valid government photo ID',
        ],
      },
      {
        id: 'step-fee',
        step: 'Step 03',
        title: 'Seat Confirmation & Fee Submission',
        timeline: 'Within 48 Hours of Merit',
        description:
          'Confirm admission by submitting the prescribed institutional semester fee and collecting the official fee receipt.',
        checklist: [
          'MDU Rohtak university registration & eligibility check',
          'Scholarship & reserved-category fee concession verification',
          'Official receipt generated in Finance & Accounts ledger',
        ],
      },
      {
        id: 'step-erp',
        step: 'Step 04',
        title: 'ERP Onboarding & Class Allocation',
        timeline: 'Session Commencement',
        description:
          'Receive your CampusOS ERP credentials, library card activation, class timetable, and Class Mentor assignment.',
        checklist: [
          'Student Login ID & temporary password issued',
          'Department & class section timetable published',
          'Central Library membership & ID card activation',
        ],
      },
    ] as WebsiteAdmissionStep[],
  },
  academics: {
    eyebrow: 'ACADEMIC PROGRAMMES • MDU ROHTAK AFFILIATION',
    title: 'Programmes & Research Pathways',
    admissionCta: 'Explore Department Tracks',
    tracks: [
      {
        id: 'ug-degrees',
        level: 'Undergraduate',
        title: 'UG Degree Programmes (Arts, Commerce, Science, CS & Management)',
        badge: 'Admission Open 2026-27',
        affiliation: 'MDU Rohtak • Autonomous Curriculum',
        description:
          'Structured undergraduate degrees combining core disciplinary foundations with skill enhancement, lab practicals, and placement readiness.',
        highlights: ['B.A., B.Com., B.Sc., BCA & BBA streams', 'Subject combination counseling', 'Continuous internal assessment & ERP tracking'],
      },
      {
        id: 'pg-degrees',
        level: 'Postgraduate',
        title: 'PG Programmes & Research Pathways',
        badge: 'Admission Open 2026-27',
        affiliation: 'UGC 2(f) Recognized • NAAC Grade A',
        description:
          'Advanced postgraduate specialization supported by research seminars, central library access, and faculty mentorship.',
        highlights: ['Master’s programmes across Science, Arts & Commerce', 'Dissertation & seminar guidance', 'Scholarships & merit support'],
      },
      {
        id: 'itep-bed',
        level: 'Integrated Teacher Education',
        title: 'Integrated B.Sc. B.Ed. & B.A. B.Ed. (ITEP)',
        badge: 'NCTE Approved',
        affiliation: '4-Year Integrated Track',
        description:
          'NCTE-approved integrated teacher education combining subject mastery with pedagogical training and school internships.',
        highlights: ['Provisional merit list published online', 'Dedicated pedagogy & smart classrooms', 'Structured school observation'],
      },
      {
        id: 'phd-research',
        level: 'Doctoral & Add-On',
        title: 'Ph.D. Admission 2026-27 & A1 Language Certifications',
        badge: 'Ph.D 2026-27',
        affiliation: 'Research Cell & Skill Development',
        description:
          'Doctoral research admissions alongside industry-relevant A1 Certification Courses in German, Spanish, and French.',
        highlights: ['Ph.D. research entrance & supervision', 'A1 German, Spanish & French certification', 'IGNOU Study Center access'],
      },
    ] as WebsiteProgramTrack[],
  },
  campus: {
    eyebrow: 'INFRASTRUCTURE & CAMPUS LIFE',
    title: 'Inside DPG Degree College, Sector 34',
    filters: [
      { id: 'all', label: 'All Facilities' },
      { id: 'campus', label: 'Campus & Transport' },
      { id: 'academic', label: 'Library & Classrooms' },
      { id: 'labs', label: 'Science & Computer Labs' },
      { id: 'life', label: 'Hostel, Sports & Canteen' },
    ],
    facilities: [
      {
        id: 'main-campus',
        title: 'Main Academic Block & Lush Green Campus',
        category: 'campus',
        categoryLabel: 'Campus Exterior',
        image: '/images/campus/slider-1.jpg',
        caption: '23+ acres of green institutional campus situated along Delhi-Jaipur Expressway, Sector 34, Gurugram.',
        highlights: ['Academic blocks with central lawn', 'Dedicated administrative wing', 'Direct highway connectivity'],
      },
      {
        id: 'central-library',
        title: 'Central Library & Reading Hall',
        category: 'academic',
        categoryLabel: 'Library & E-Library',
        image: '/images/campus/library.jpg',
        caption: 'Spacious reading halls, textbook stacks, reference journals, and integrated digital e-library terminals.',
        highlights: ['Quiet reading & discussion tables', 'Departmental book circulation via ERP', 'E-library & journal access'],
      },
      {
        id: 'smart-classrooms',
        title: 'ICT-Enabled Classrooms',
        category: 'academic',
        categoryLabel: 'Classrooms',
        image: '/images/campus/classroom-2.jpg',
        caption: 'Projector-equipped lecture halls supporting interactive presentations, seminars, and structured lesson plans.',
        highlights: ['Audio-visual projection systems', 'Departmental seminar support', 'Ergonomic student seating'],
      },
      {
        id: 'chemistry-workshop-class',
        title: 'Departmental Seminar & Lecture Session',
        category: 'academic',
        categoryLabel: 'Classrooms',
        image: '/images/campus/classroom-1.jpg',
        caption: 'Faculty-led technical sessions using specialized tools such as ChemDraw and subject software.',
        highlights: ['Hands-on software demonstrations', 'Small-group faculty mentoring', 'Continuous learning'],
      },
      {
        id: 'computer-lab',
        title: 'Advanced Computer Laboratories',
        category: 'labs',
        categoryLabel: 'Computer Lab',
        image: '/images/campus/computer-lab.jpg',
        caption: 'High-capacity computing workstations supporting programming, data analysis, and project work.',
        highlights: ['Networked desktop stations', 'Practical lab schedules', 'Software & coding environment'],
      },
      {
        id: 'innovative-labs',
        title: 'Innovative Chemistry & Bio-Chem Labs',
        category: 'labs',
        categoryLabel: 'Science & Research Labs',
        image: '/images/campus/innovative-labs.jpg',
        caption: 'Well-equipped Chemistry and Bio-Chemistry laboratories fostering experimental rigor and inquiry.',
        highlights: ['Analytical apparatus & safety gear', 'Supervised undergraduate practicals', 'Research project workstations'],
      },
      {
        id: 'science-labs',
        title: 'Physics, Chemistry & Student Innovation Labs',
        category: 'labs',
        categoryLabel: 'Science & Research Labs',
        image: '/images/campus/science-lab-1.jpg',
        caption: 'Dedicated instrumentation and experimental benches for Physical Sciences and student innovation projects.',
        highlights: ['Precision lab instruments', 'Collaborative student research', 'Faculty-guided experiments'],
      },
      {
        id: 'sports-grounds',
        title: 'Football Turf & Cricket Ground',
        category: 'life',
        categoryLabel: 'Sports Infrastructure',
        image: '/images/campus/sports-1.jpg',
        caption: 'Dedicated turf arena and full-size cricket ground hosting inter-college tournaments and NSS sports meets.',
        highlights: ['All-weather football turf', 'Cricket pitch & practice arena', 'Annual athletics & NSS tournaments'],
      },
      {
        id: 'hostel-campus',
        title: 'Residential Hostel Facilities',
        category: 'life',
        categoryLabel: 'Hostels',
        image: '/images/campus/hostel.jpg',
        caption: 'Furnished student accommodation with mess dining, common rooms, and campus sports access.',
        highlights: ['Study desks & wardrobe storage', 'Mess dining & common rooms', 'Secure campus residential block'],
      },
      {
        id: 'cafeteria',
        title: 'Campus Cafeteria & Student Hub',
        category: 'life',
        categoryLabel: 'Canteen & Cafeteria',
        image: '/images/campus/canteen.jpg',
        caption: 'Hygienic refreshment kiosks and shaded student seating areas between academic blocks.',
        highlights: ['Nescafe & refreshment counter', 'Outdoor student gathering spot', 'Diverse daily menu'],
      },
      {
        id: 'transport-fleet',
        title: 'College Transport Fleet',
        category: 'campus',
        categoryLabel: 'Transport Facilities',
        image: '/images/campus/transport.jpg',
        caption: 'Dedicated college buses connecting Gurugram and surrounding NCR routes safely to Sector 34.',
        highlights: ['Scheduled NCR & Gurugram routes', 'Dedicated campus boarding bay', 'Safe daily student commute'],
      },
    ] as WebsiteCampusFacility[],
  },
  portals: {
    eyebrow: 'DIGITAL CAMPUS • CAMPUSOS ERP',
    title: 'Unified College ERP Portals',
    signInCta: 'Unified ERP Sign In',
    entries: [
      {
        id: 'student',
        title: 'Student Portal',
        roleLabel: 'STUDENTS',
        href: '/student',
        description: 'View attendance, class timetable, course offerings, exam schedules, library clearance, and fee status.',
      },
      {
        id: 'faculty',
        title: 'Faculty Portal',
        roleLabel: 'FACULTY • HOD • DEAN',
        href: '/faculty',
        description: 'Manage assigned courses, attendance windows, marks entry, and departmental academic workflows.',
      },
      {
        id: 'parent',
        title: 'Parent Portal',
        roleLabel: 'GUARDIANS',
        href: '/parent',
        description: 'Verified read-only access to ward attendance, published results, library summary, and official notices.',
      },
      {
        id: 'library',
        title: 'Library Portal',
        roleLabel: 'LIBRARIANS & READERS',
        href: '/library',
        description: 'Search department catalogs, reserve books, manage issue/return circulation, and track No-Dues clearance.',
      },
      {
        id: 'exam',
        title: 'Examination Cell Portal',
        roleLabel: 'CONTROLLER OF EXAMINATIONS • FACULTY',
        href: '/exam',
        description: 'Manage examination schedules, admit cards, internal/external marks entry, results, and revaluation.',
      },
      {
        id: 'finance',
        title: 'Finance & Accounts Portal',
        roleLabel: 'ACCOUNTS • FEE DESK',
        href: '/finance',
        description: 'Review student fee ledgers, receipts, scholarship grants, and library fine settlements.',
      },
      {
        id: 'comm',
        title: 'Communication Desk',
        roleLabel: 'ALL COLLEGE ROLES',
        href: '/comm',
        description: 'Department-isolated official messaging, class groups, broadcasts, and formal requests.',
      },
      {
        id: 'admin',
        title: 'Administration Portal',
        roleLabel: 'DEAN • PRINCIPAL • HOD • IT CELL',
        href: '/admin',
        description: 'Institutional governance, user & role provisioning, department operations, reports, and audit logs.',
      },
    ] as WebsitePortalEntry[],
  },
  testimonials: {
    eyebrow: 'STUDENT VOICES & PLACEMENTS',
    title: 'Student Testimonials',
    entries: [
      {
        id: 'priya-kataria',
        name: 'Priya Kataria',
        program: 'B.A. — 1st Year',
        initials: 'PK',
        quote:
          'The environment of the college is serene and tranquil. Faculty is approachable and the overall experience has been delightful.',
      },
      {
        id: 'gavia',
        name: 'Gavia',
        program: 'B.Sc. — 2nd Year',
        initials: 'GA',
        quote:
          'DPG Degree College teachers make us love our subjects. Infrastructure is amazing and the environment is excellent.',
      },
      {
        id: 'academic-cell',
        name: 'Placement & Alumni Cell',
        program: '100+ Recruiting Partners',
        initials: 'PA',
        quote:
          'Dedicated career counseling, language certifications, industry visits like SEBI Bharat Ka Share Bazar, and 100% placement assistance prepare graduates for industry and higher research.',
      },
    ] as WebsiteTestimonial[],
  },
  footer: {
    contactTitle: 'Contact Us',
    quickLinksTitle: 'Quick Links',
    usefulLinksTitle: 'Useful Links',
    admissionLabel: 'Admission Inquiry',
    adminLabel: 'Admin / IGNOU',
    generalLabel: 'General Helpline',
    quickLinks: [
      { label: 'Admission Brochure - 2026', href: '#academics' },
      { label: 'Scholarship Schemes', href: '#academics' },
      { label: 'Infrastructure', href: '#infrastructure' },
      { label: 'Alumni Registration', href: '#erp-portals' },
      { label: 'Anti-Ragging Committee', href: '#contact' },
      { label: 'MDU Rohtak', href: 'https://mdu.ac.in/', external: true },
      { label: 'UGC', href: 'https://www.ugc.gov.in/', external: true },
      { label: 'AICTE Link for LOA and EOA', href: 'https://www.aicte-india.org/', external: true },
      { label: 'IGNOU', href: 'https://www.ignou.ac.in/', external: true },
      { label: 'IREED', href: '#academics' },
    ] as WebsiteLink[],
    usefulLinks: [
      { label: 'Subject Combinations', href: '#academics' },
      { label: 'How to Reach Us', href: '#contact' },
      { label: 'Committees', href: '#about' },
      { label: 'Student Feedback', href: '#testimonials' },
      { label: 'Faculty Feedback', href: '#about' },
      { label: 'Online Grievance', href: '#contact' },
      { label: 'Grievance & Redressal Cell', href: '#contact' },
      { label: 'Internal Complaint Committee', href: '#contact' },
      { label: 'Privacy Policy', href: '#contact' },
    ] as WebsiteLink[],
    copyright: 'Copyright © 2026 D.P.G. Degree College, Gurugram. All Rights Reserved.',
  },
  inquiry: {
    title: 'Admission Inquiry — Session 2026-27',
    nameLabel: 'Applicant Name',
    namePlaceholder: 'Enter full name',
    phoneLabel: 'Contact Number',
    phonePlaceholder: '+91-XXXXXXXXXX',
    programLabel: 'Programme Interest',
    programOptions: [
      'UG Degree (B.A. / B.Com. / B.Sc. / BCA / BBA)',
      'PG Degree Programme',
      'Integrated B.Sc. B.Ed. / B.A. B.Ed. (ITEP)',
      'Ph.D. Admission 2026-27',
      'A1 Language Certification (German / Spanish / French)',
    ],
    submitLabel: 'Submit Inquiry',
    cancelLabel: 'Cancel',
    successTitle: 'Inquiry received',
    successPrefix: 'Thank you. For immediate counseling, please call the Admissions Desk at',
    successSuffix: '.',
    doneLabel: 'Done',
  },
  layout: [
    { id: 'hero', visible: true, order: 1 },
    { id: 'about', visible: true, order: 2 },
    { id: 'notices', visible: true, order: 3 },
    { id: 'admissions', visible: true, order: 4 },
    { id: 'academics', visible: true, order: 5 },
    { id: 'campus', visible: true, order: 6 },
    { id: 'portals', visible: true, order: 7 },
    { id: 'testimonials', visible: true, order: 8 },
  ] as WebsiteSectionLayout[],
  copy: {
    utilityNavLabel: 'Institutional shortcuts',
    mainNavLabel: 'Primary website navigation',
    erpLoginLabel: 'ERP Login',
    tickerLabel: 'Latest college announcements',
    tickerBadge: 'Bulletin',
    logoAlt: 'DPG Degree College Crest and Title',
    mobileMenuLabel: 'Menu',
    mobileMenuAria: 'Toggle site navigation',
    admissionsEyebrow: 'Admissions',
    doctoralEyebrow: 'Doctoral',
    partnerEyebrow: 'Partner Wing',
    heroMetricsLabel: 'Institutional highlights',
    heroPreviousLabel: 'Previous campus image',
    heroNextLabel: 'Next campus image',
    heroTabsLabel: 'Campus photo views',
    facilityDetailsLabel: 'View facility details',
    noticeSearchLabel: 'Filter notices and circulars',
    noticeSearchPlaceholder: 'Filter notices (fee, PTM, MDU, merit)…',
    noNoticesTitle: 'No matching notices',
    noNoticesCopy: 'Try a different search term.',
    readNoticeLabel: 'Read notice',
    closeLabel: 'Close',
    noEventsCopy: 'No recent campus events have been added.',
    aboutImageAlt: 'DPG Degree College campus',
    noticeModalEyebrow: 'Official Notice',
    noticeModalFallback: 'For official clarification, contact the college office at',
    galleryFilterLabel: 'Filter campus facilities',
    facilityImageAltSuffix: 'campus facility',
    portalOpenLabel: 'Open',
    heroLoading: 'Loading college website…',
    contentUnavailableTitle: 'Website information is temporarily unavailable',
    contentUnavailableCopy: 'Please refresh the page or contact the college office.',
    inquiryError: 'Could not submit your inquiry. Please try again later.',
    inquiryPending: 'Submitting inquiry…',
    inquirySuccess: 'Inquiry received. The college Admissions Desk will contact you.',
  } as Record<string, string>,
};

export type WebsiteContent = typeof defaultWebsiteContent;
export type WebsiteSectionKey = keyof WebsiteContent;
