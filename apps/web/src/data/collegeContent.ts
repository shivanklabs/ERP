export type CampusCategory = 'all' | 'campus' | 'academic' | 'labs' | 'life';

export interface CampusFacilityItem {
  id: string;
  title: string;
  category: Exclude<CampusCategory, 'all'>;
  categoryLabel: string;
  image: string;
  caption: string;
  highlights: string[];
}

export interface NoticeItem {
  id: string;
  title: string;
  category: 'Notice' | 'Merit List' | 'Circular' | 'Certification';
  session: string;
  summary: string;
}

export interface NewsEventItem {
  id: string;
  title: string;
  tag: string;
  dateLabel: string;
  summary: string;
  image?: string;
}

export interface ProgramTrack {
  id: string;
  level: string;
  title: string;
  badge: string;
  affiliation: string;
  description: string;
  highlights: string[];
}

export interface TestimonialItem {
  id: string;
  name: string;
  program: string;
  quote: string;
  initials: string;
}

export interface PortalEntryItem {
  id: string;
  title: string;
  roleLabel: string;
  href: string;
  description: string;
}

export interface FooterLinkItem {
  label: string;
  href: string;
  external?: boolean;
}

export const COLLEGE_INFO = {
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
};

export const UTILITY_LINKS: ReadonlyArray<{ label: string; href: string }> = [
  { label: 'Information Corner', href: '#notices' },
  { label: 'E-Learning', href: '#erp-portals' },
  { label: 'Gallery', href: '#infrastructure' },
  { label: 'IGNOU Study Center', href: '#contact' },
  { label: 'ITEP', href: '#academics' },
  { label: 'Contact Us', href: '#contact' },
];

export const MAIN_NAV_ITEMS: ReadonlyArray<{ label: string; href: string }> = [
  { label: 'About Us', href: '#about' },
  { label: 'Admission', href: '#academics' },
  { label: 'Academics', href: '#academics' },
  { label: 'Infrastructure', href: '#infrastructure' },
  { label: 'Campus Life', href: '#campus-life' },
  { label: 'Notices', href: '#notices' },
  { label: 'Placement', href: '#testimonials' },
  { label: 'IQAC & NAAC', href: '#about' },
  { label: 'ERP Portals', href: '#erp-portals' },
];

export const ANNOUNCEMENT_TICKER: ReadonlyArray<string> = [
  'Admission Open 2026-27 & Ph.D Admission 2026-27',
  'Provisional merit list of B.Sc. B.Ed.',
  'Provisional merit list of B.A. B.Ed.',
  "Accredited with Grade 'A' by NAAC • NIRF Data Participating Institution",
];

export const HERO_METRICS: ReadonlyArray<{ label: string; value: string; note: string }> = [
  { label: 'Campus Area', value: '23+ Acres', note: 'Lush green campus at Sector 34, Gurugram' },
  { label: 'NAAC Rating', value: "Grade 'A'", note: 'Autonomous • UGC 2(f) recognized' },
  { label: 'Placement Network', value: '100+', note: 'Recruiters & dedicated placement cell' },
  { label: 'Affiliation', value: 'MDU Rohtak', note: 'Approved by AICTE & NCTE' },
];

export const NEWS_EVENTS: ReadonlyArray<NewsEventItem> = [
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
];

export const NOTICES_CIRCULARS: ReadonlyArray<NoticeItem> = [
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
];

export const ACADEMIC_TRACKS: ReadonlyArray<ProgramTrack> = [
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
];

export const CAMPUS_GALLERY: ReadonlyArray<CampusFacilityItem> = [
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
];

export const TESTIMONIALS: ReadonlyArray<TestimonialItem> = [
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
];

export const ERP_PORTALS: ReadonlyArray<PortalEntryItem> = [
  {
    id: 'student',
    title: 'Student Portal',
    roleLabel: 'STUDENTS',
    href: '/student',
    description: 'View attendance, class timetable, course offerings, exam schedules, library clearance, and fee status.',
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
    id: 'admin',
    title: 'Administration Portal',
    roleLabel: 'DEAN • PRINCIPAL • HOD • IT CELL',
    href: '/admin',
    description: 'Institutional governance, user & role provisioning, department operations, reports, and audit logs.',
  },
];

export const FOOTER_QUICK_LINKS: ReadonlyArray<FooterLinkItem> = [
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
];

export const FOOTER_USEFUL_LINKS: ReadonlyArray<FooterLinkItem> = [
  { label: 'Subject Combinations', href: '#academics' },
  { label: 'How to Reach Us', href: '#contact' },
  { label: 'Committees', href: '#about' },
  { label: 'Student Feedback', href: '#testimonials' },
  { label: 'Faculty Feedback', href: '#about' },
  { label: 'Online Grievance', href: '#contact' },
  { label: 'Grievance & Redressal Cell', href: '#contact' },
  { label: 'Internal Complaint Committee', href: '#contact' },
  { label: 'Privacy Policy', href: '#contact' },
];
