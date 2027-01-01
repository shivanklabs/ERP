import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import mongoose, { Types } from 'mongoose';
import {
  AcademicHoliday,
  AcademicTerm,
  AttendanceRecord,
  CampusBuilding,
  CourseOffering,
  Department,
  Program,
  StudentEnrollment,
  StudentProfile,
  TimetableSlot,
  WEEK_DAYS,
  formatClassId,
} from '../shared/academics-core/index.js';
import { CommBroadcast } from '../modules/communication/database/models/CommBroadcast.js';
import { ProfileChangeRequest } from '../modules/dev-student/database/models/ProfileChangeRequest.js';
import { StudentAnnouncement } from '../modules/dev-student/database/models/StudentAnnouncement.js';
import { AdmitCard } from '../modules/nishta-exam/database/models/AdmitCard.js';
import { Examination } from '../modules/nishta-exam/database/models/Examination.js';
import { ExamRegistration } from '../modules/nishta-exam/database/models/ExamRegistration.js';
import { ExamSubject } from '../modules/nishta-exam/database/models/ExamSubject.js';
import { ExamTimetable } from '../modules/nishta-exam/database/models/ExamTimetable.js';
import { BookIssue } from '../modules/saurabh-library/database/models/BookIssue.js';
import { LibraryBook } from '../modules/saurabh-library/database/models/LibraryBook.js';
import { User } from '../modules/shivank-admin/database/models/User.js';
import { CourseTeachingBinding } from '../modules/shivank-faculty/database/models/CourseTeachingBinding.js';
import { GuardianStudentLink } from '../modules/shivank-parent/database/models/GuardianStudentLink.js';
import { ParentProfile } from '../modules/shivank-parent/database/models/ParentProfile.js';
import { FinanceAccess, Invoice as FinanceInvoice, Structure as FinanceStructure } from '../modules/yash-finance/database/models.js';

/**
 * Purpose: Load key=value pairs from local .env files into process.env without requiring root-hoisted dotenv.
 * Inputs: Candidate file paths relative to repo root / cwd.
 * Outputs: void.
 * Side Effects: Populates unset keys on process.env.
 */
function loadLocalEnv(): void {
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), 'apps/api/.env'),
    path.resolve(process.cwd(), '../.env'),
    path.resolve(process.cwd(), '../../.env'),
    path.resolve(process.cwd(), '../../apps/api/.env'),
  ];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    for (const rawLine of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) process.env[key] = val;
    }
  }
}

loadLocalEnv();

const args = new Set(process.argv.slice(2));
const APPLY = args.has('--apply');
const CONFIRM_WIPE = args.has('--confirm-wipe');
const ALLOW_PROD_RESET = args.has('--allow-prod-reset');
const ALLOW_MISSING_PRESERVED = args.has('--allow-missing-preserved');

const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'Campus@2027';

// Operational collections cleared during --apply --confirm-wipe (AdminSetting & WebsiteContent are intentionally preserved).
const WIPE_COLLECTIONS = [
  'departments',
  'programs',
  'academicterms',
  'courseofferings',
  'timetableslots',
  'academicholidays',
  'campusbuildings',
  'courseteachingbindings',
  'studentenrollments',
  'attendancerecords',
  'qrattendancesessions',
  'qrattendancerecords',
  'guardianstudentlinks',
  'parentprofiles',
  'parentnotifications',
  'guardianinquiries',
  'commbroadcasts',
  'commthreads',
  'commmessages',
  'commgroups',
  'commgroupmessages',
  'studentannouncements',
  'studentassignments',
  'assignmentsubmissions',
  'gatepassrequests',
  'profilechangerequests',
  'examservicerequests',
  'placementdrives',
  'placementapplications',
  'studentcomplaints',
  'examinations',
  'examtimetables',
  'examsubjects',
  'examregistrations',
  'exammarks',
  'examresults',
  'admitcards',
  'examnotifications',
  'examseatingplans',
  'revaluationrequests',
  'librarybooks',
  'bookissues',
  'bookrequests',
  'classcoursemappings',
  'departmentlibrarians',
  'libraryalerts',
  'onlineresources',
  'resourcebookmarks',
  'financestructures',
  'financeinvoices',
  'financefinereviews',
  'financeaccesses',
  'financevouchers',
  'financemovements',
  'financebudgets',
  'financebankmatches',
  'financecashcounts',
  'facultytasks',
  'facultyattendancesessions',
  'facultyappointments',
  'studentacademicnotes',
  'admissioninquiries',
  'facultyaccountrequests',
  'facultyreplacementrequests',
  'notificationoutboxes',
  'usersessionindices',
  'auditlogs',
] as const;

interface DeptSeed {
  code: string;
  name: string;
  description: string;
  buildingCode: string;
  buildingName: string;
  roomPrefix: string;
  lat: number;
  lng: number;
  dean: { name: string; qual: string; spec: string; exp: number; phone: string; addr: string };
  hod: { name: string; qual: string; spec: string; exp: number; phone: string; addr: string };
  faculty: Array<{ name: string; qual: string; spec: string; exp: number; phone: string; addr: string }>;
  programs: Array<{
    code: string;
    name: string;
    degreeType: 'UG' | 'PG' | 'DIPLOMA';
    durationSemesters: number;
    totalSeats: number;
    eligibility: string;
    description: string;
    highlights: string[];
    courses: Array<{ suffix: string; title: string; credits: number; description: string; highlights: string[] }>;
  }>;
}

const DEPARTMENTS: DeptSeed[] = [
  {
    code: 'CSE',
    name: 'Computer Science & Engineering',
    description: 'Software engineering, cloud systems, cyber security, and AI/ML programs with modern coding labs.',
    buildingCode: 'BLK-A',
    buildingName: 'Academic Block A - CSE',
    roomPrefix: 'A-',
    lat: 28.4316,
    lng: 77.0124,
    dean: { name: 'Dr. Arvind Malhotra', qual: 'Ph.D. Computer Science (IIT Delhi)', spec: 'Distributed Systems & Cloud', exp: 19, phone: '9811011001', addr: 'Sector 14, Gurugram, Haryana' },
    hod: { name: 'Dr. Rajesh Sharma', qual: 'Ph.D. Software Engineering', spec: 'Full Stack Architecture & DevOps', exp: 14, phone: '9811011002', addr: 'Sector 17, Gurugram, Haryana' },
    faculty: [
      { name: 'Prof. Neha Verma', qual: 'M.Tech CSE', spec: 'Node.js, React & Web Security', exp: 8, phone: '9811011003', addr: 'Sector 23, Gurugram, Haryana' },
      { name: 'Prof. Siddharth Nair', qual: 'M.Tech AI & Data Science', spec: 'Deep Learning & NLP', exp: 7, phone: '9811011004', addr: 'DLF Phase 2, Gurugram, Haryana' },
      { name: 'Prof. Kavita Joshi', qual: 'MCA, M.Tech Cyber Security', spec: 'Network Defense & Cryptography', exp: 9, phone: '9811011005', addr: 'Sector 45, Gurugram, Haryana' },
    ],
    programs: [
      {
        code: 'BCA-FSD',
        name: 'BCA (Full Stack Development)',
        degreeType: 'UG',
        durationSemesters: 6,
        totalSeats: 60,
        eligibility: '10+2 with 50% aggregate (Math/CS preferred)',
        description: 'Industry-focused undergraduate degree covering TypeScript, React, Node.js, MongoDB, cloud deployment, and CI/CD.',
        highlights: ['Live Capstone Projects', 'Cloud & DevOps Lab', 'Placement Bootcamps'],
        courses: [
          { suffix: '401', title: 'Full Stack Web Engineering', credits: 4, description: 'REST APIs, React 19, authentication, and scalable deployments.', highlights: ['Weekly Coding Lab', 'Git Workflow'] },
          { suffix: '402', title: 'Database Systems & NoSQL', credits: 4, description: 'Relational normalization, MongoDB indexing, aggregations, and transactions.', highlights: ['Schema Design Lab'] },
          { suffix: '403', title: 'Cloud Computing Essentials', credits: 3, description: 'Containers, observability, CI/CD pipelines, and hosting security.', highlights: ['Mini Deployment Project'] },
        ],
      },
      {
        code: 'BCA-CS',
        name: 'BCA (Cyber Security)',
        degreeType: 'UG',
        durationSemesters: 6,
        totalSeats: 60,
        eligibility: '10+2 with 50% aggregate',
        description: 'Defensive and offensive security training covering ethical hacking, SOC operations, and cryptography.',
        highlights: ['Cyber Range Lab', 'OWASP Auditing', 'SOC Simulation'],
        courses: [
          { suffix: '401', title: 'Network Security & Firewalls', credits: 4, description: 'Packet inspection, IDS/IPS, VPNs, and zero-trust campus networks.', highlights: ['Packet Analysis Lab'] },
          { suffix: '402', title: 'Web Application Penetration Testing', credits: 4, description: 'OWASP Top 10, CSRF/XSS defenses, and secure code review.', highlights: ['Bug Bounty Workshop'] },
        ],
      },
      {
        code: 'BCA-AIML',
        name: 'BCA (AI & Machine Learning)',
        degreeType: 'UG',
        durationSemesters: 6,
        totalSeats: 60,
        eligibility: '10+2 with Mathematics (50%+)',
        description: 'Applied Python, machine learning, generative AI pipelines, and data visualization.',
        highlights: ['GPU Compute Lab', 'Kaggle Tracks', 'AI Capstone'],
        courses: [
          { suffix: '401', title: 'Applied Machine Learning', credits: 4, description: 'Supervised/unsupervised learning, feature engineering, and model evaluation.', highlights: ['Python ML Lab'] },
          { suffix: '402', title: 'Natural Language Processing', credits: 3, description: 'Embeddings, transformers, and structured LLM output validation.', highlights: ['RAG Workshop'] },
        ],
      },
      {
        code: 'BTECH-CSE',
        name: 'B.Tech Computer Science & Engineering',
        degreeType: 'UG',
        durationSemesters: 8,
        totalSeats: 120,
        eligibility: '10+2 PCM with JEE / 55%',
        description: 'Core engineering degree spanning algorithms, OS, computer architecture, networks, and software design.',
        highlights: ['NAAC A-Grade Curriculum', 'Research Labs', 'Industry Internships'],
        courses: [
          { suffix: '401', title: 'Design & Analysis of Algorithms', credits: 4, description: 'Dynamic programming, graph algorithms, and NP-completeness.', highlights: ['Competitive Coding Lab'] },
          { suffix: '402', title: 'Operating Systems', credits: 4, description: 'Processes, concurrency, memory paging, and file systems.', highlights: ['Linux Kernel Lab'] },
        ],
      },
      {
        code: 'BTECH-AIML',
        name: 'B.Tech CSE (AI & ML)',
        degreeType: 'UG',
        durationSemesters: 8,
        totalSeats: 60,
        eligibility: '10+2 PCM with JEE / 55%',
        description: 'Specialized B.Tech track blending core CS fundamentals with deep learning and MLOps.',
        highlights: ['AI Innovation Studio', 'MLOps Pipeline Lab', 'IEEE Student Chapter'],
        courses: [
          { suffix: '401', title: 'Neural Networks & Deep Learning', credits: 4, description: 'CNNs, sequence models, attention, and regularization.', highlights: ['PyTorch Lab'] },
          { suffix: '402', title: 'Data Engineering & MLOps', credits: 3, description: 'Feature stores, model registries, and production monitoring.', highlights: ['Pipeline Project'] },
        ],
      },
      {
        code: 'MCA',
        name: 'Master of Computer Applications',
        degreeType: 'PG',
        durationSemesters: 4,
        totalSeats: 60,
        eligibility: 'BCA / B.Sc CS / Graduate with Math (50%+)',
        description: 'Postgraduate program focused on enterprise software architecture, distributed databases, and AI.',
        highlights: ['Enterprise Architecture Lab', '6-Month Internship', 'Research Seminar'],
        courses: [
          { suffix: '201', title: 'Enterprise Microservices', credits: 4, description: 'Event-driven systems, idempotency, and observability.', highlights: ['System Design Lab'] },
          { suffix: '202', title: 'Advanced Database Internals', credits: 4, description: 'Query optimization, replication, and ACID transactions.', highlights: ['Benchmarking Project'] },
        ],
      },
    ],
  },
  {
    code: 'MED',
    name: 'Medical & Allied Health Sciences',
    description: 'Pharmacy, physiotherapy, nursing, and diagnostic lab science with hospital clinical rotations.',
    buildingCode: 'BLK-B',
    buildingName: 'Medical Wing B',
    roomPrefix: 'B-',
    lat: 28.4325,
    lng: 77.0138,
    dean: { name: 'Dr. Sunita Deshmukh', qual: 'M.D., Ph.D. Pharmacology', spec: 'Clinical Therapeutics', exp: 21, phone: '9811022001', addr: 'Sector 31, Gurugram, Haryana' },
    hod: { name: 'Dr. Vikram Kulkarni', qual: 'M.Pharm, Ph.D.', spec: 'Pharmaceutics & Formulations', exp: 15, phone: '9811022002', addr: 'Sector 40, Gurugram, Haryana' },
    faculty: [
      { name: 'Dr. Meera Iyer', qual: 'MPT (Orthopedics)', spec: 'Rehabilitation & Biomechanics', exp: 10, phone: '9811022003', addr: 'South City 1, Gurugram, Haryana' },
      { name: 'Prof. Anjali Menon', qual: 'M.Sc Nursing', spec: 'Critical Care Nursing', exp: 11, phone: '9811022004', addr: 'Sector 15, Gurugram, Haryana' },
    ],
    programs: [
      {
        code: 'BPHARM',
        name: 'Bachelor of Pharmacy (B.Pharm)',
        degreeType: 'UG',
        durationSemesters: 8,
        totalSeats: 100,
        eligibility: '10+2 PCB/PCM with 50%',
        description: 'PCI-aligned pharmacy degree covering medicinal chemistry, pharmacology, and drug formulation.',
        highlights: ['HPLC & Formulation Lab', 'Hospital Training', 'Pharmacovigilance Cell'],
        courses: [
          { suffix: '401', title: 'Pharmacology I', credits: 4, description: 'Pharmacokinetics, autonomic drugs, and clinical dosing.', highlights: ['Wet Lab Practicals'] },
          { suffix: '402', title: 'Medicinal Chemistry', credits: 4, description: 'Structure-activity relationships and drug synthesis.', highlights: ['Synthesis Lab'] },
        ],
      },
      {
        code: 'BPT',
        name: 'Bachelor of Physiotherapy',
        degreeType: 'UG',
        durationSemesters: 8,
        totalSeats: 60,
        eligibility: '10+2 PCB with 50%',
        description: 'Hands-on clinical physiotherapy training in musculoskeletal, neuro, and sports rehabilitation.',
        highlights: ['OPD Rehab Clinic', 'Electrotherapy Lab', 'Sports Injury Unit'],
        courses: [
          { suffix: '401', title: 'Biomechanics & Kinesiology', credits: 4, description: 'Joint mechanics, posture assessment, and gait training.', highlights: ['Clinical Demo'] },
          { suffix: '402', title: 'Electrotherapy Fundamentals', credits: 3, description: 'Therapeutic modalities and pain management protocols.', highlights: ['Modality Lab'] },
        ],
      },
      {
        code: 'BSC-NURS',
        name: 'B.Sc Nursing',
        degreeType: 'UG',
        durationSemesters: 8,
        totalSeats: 60,
        eligibility: '10+2 PCB with 45%',
        description: 'Comprehensive nursing program integrating bedside clinical practice and community health.',
        highlights: ['Simulation Ward', 'ICU Rotations', 'Community Health Camps'],
        courses: [
          { suffix: '401', title: 'Medical-Surgical Nursing', credits: 4, description: 'Pre/post-operative care and chronic illness management.', highlights: ['Hospital Posting'] },
          { suffix: '402', title: 'Community Health Nursing', credits: 3, description: 'Epidemiology, immunization, and rural outreach.', highlights: ['Field Visit'] },
        ],
      },
      {
        code: 'BMLT',
        name: 'B.Sc Medical Laboratory Technology',
        degreeType: 'UG',
        durationSemesters: 6,
        totalSeats: 40,
        eligibility: '10+2 PCB with 50%',
        description: 'Clinical pathology, microbiology, biochemistry, and diagnostic instrumentation training.',
        highlights: ['Automated Diagnostics Lab', 'Pathology Internships'],
        courses: [
          { suffix: '401', title: 'Clinical Biochemistry', credits: 4, description: 'Metabolic assays, lipid profiles, and analyzer QA.', highlights: ['Diagnostics Lab'] },
          { suffix: '402', title: 'Medical Microbiology', credits: 4, description: 'Bacteriology, culture sensitivity, and biosafety.', highlights: ['Microscopy Lab'] },
        ],
      },
    ],
  },
  {
    code: 'LAW',
    name: 'School of Law',
    description: 'BCI-aligned integrated and 3-year legal education with moot court and legal aid clinics.',
    buildingCode: 'BLK-C',
    buildingName: 'Law & Management Block C',
    roomPrefix: 'C-',
    lat: 28.4310,
    lng: 77.0145,
    dean: { name: 'Dr. Harish Chandra', qual: 'LL.M., Ph.D. Constitutional Law', spec: 'Constitutional & Public Law', exp: 22, phone: '9811033001', addr: 'Civil Lines, Gurugram, Haryana' },
    hod: { name: 'Prof. Ritu Kapoor', qual: 'LL.M. Corporate Law', spec: 'Mergers, Contracts & Arbitration', exp: 12, phone: '9811033002', addr: 'Sector 10A, Gurugram, Haryana' },
    faculty: [
      { name: 'Prof. Aditya Saxena', qual: 'LL.M. Criminal Law', spec: 'Criminal Procedure & Evidence', exp: 8, phone: '9811033003', addr: 'Palam Vihar, Gurugram, Haryana' },
      { name: 'Prof. Pooja Bhatia', qual: 'LL.M. IPR & Cyber Law', spec: 'Intellectual Property & Digital Privacy', exp: 7, phone: '9811033004', addr: 'Sector 46, Gurugram, Haryana' },
    ],
    programs: [
      {
        code: 'BALLB',
        name: 'BA LL.B (Hons.) Integrated 5-Year',
        degreeType: 'UG',
        durationSemesters: 10,
        totalSeats: 120,
        eligibility: '10+2 in any stream with 45%',
        description: 'Integrated humanities and law degree preparing advocates, corporate counsel, and judicial aspirants.',
        highlights: ['Moot Court Hall', 'Legal Aid Clinic', 'Court Internships'],
        courses: [
          { suffix: '401', title: 'Constitutional Law II', credits: 4, description: 'Fundamental rights, judicial review, and federal governance.', highlights: ['Case Briefings'] },
          { suffix: '402', title: 'Law of Contracts & Relief', credits: 4, description: 'Commercial agreements, breach remedies, and arbitration basics.', highlights: ['Drafting Studio'] },
        ],
      },
      {
        code: 'LLB',
        name: 'LL.B (3-Year)',
        degreeType: 'UG',
        durationSemesters: 6,
        totalSeats: 60,
        eligibility: 'Graduation in any stream with 45%',
        description: 'Focused professional law degree covering civil, criminal, corporate, and procedural statutes.',
        highlights: ['Mock Trials', 'Bar Prep Sessions', 'Mediation Workshops'],
        courses: [
          { suffix: '401', title: 'Civil Procedure Code', credits: 4, description: 'Pleadings, jurisdiction, appeals, and execution.', highlights: ['Moot Practice'] },
          { suffix: '402', title: 'Law of Evidence', credits: 4, description: 'Admissibility, witness examination, and digital evidence.', highlights: ['Case Study Lab'] },
        ],
      },
    ],
  },
  {
    code: 'POLY',
    name: 'Polytechnic & Diploma Engineering',
    description: 'Practical, job-ready diploma engineering programs with CNC, CAD, and civil testing workshops.',
    buildingCode: 'BLK-D',
    buildingName: 'Polytechnic Workshop D',
    roomPrefix: 'D-',
    lat: 28.4302,
    lng: 77.0119,
    dean: { name: 'Dr. Mahesh Tiwari', qual: 'Ph.D. Mechanical Engineering', spec: 'Manufacturing & CAD/CAM', exp: 20, phone: '9811044001', addr: 'Sector 4, Gurugram, Haryana' },
    hod: { name: 'Prof. Sandeep Yadav', qual: 'M.Tech Civil Engineering', spec: 'Structural Design & Surveying', exp: 13, phone: '9811044002', addr: 'Sector 9, Gurugram, Haryana' },
    faculty: [
      { name: 'Prof. Deepak Chauhan', qual: 'M.Tech Mechanical', spec: 'Thermodynamics & CNC Machining', exp: 9, phone: '9811044003', addr: 'Sector 7, Gurugram, Haryana' },
      { name: 'Prof. Rekha Sharma', qual: 'M.Tech Computer Science', spec: 'Networking & Hardware Labs', exp: 8, phone: '9811044004', addr: 'Sector 5, Gurugram, Haryana' },
    ],
    programs: [
      {
        code: 'DIP-CS',
        name: 'Diploma in Computer Science',
        degreeType: 'DIPLOMA',
        durationSemesters: 6,
        totalSeats: 60,
        eligibility: '10th pass with Math & Science',
        description: 'Applied programming, hardware troubleshooting, Linux administration, and networking fundamentals.',
        highlights: ['Hardware & LAN Lab', 'Lateral Entry Ready'],
        courses: [
          { suffix: '401', title: 'Computer Networks & Cabling', credits: 4, description: 'LAN switching, IP addressing, and router setup.', highlights: ['Networking Lab'] },
          { suffix: '402', title: 'Web Programming Basics', credits: 4, description: 'HTML, CSS, JavaScript, and responsive layouts.', highlights: ['Practical Project'] },
        ],
      },
      {
        code: 'DIP-ME',
        name: 'Diploma in Mechanical Engineering',
        degreeType: 'DIPLOMA',
        durationSemesters: 6,
        totalSeats: 60,
        eligibility: '10th pass with Math & Science',
        description: 'Workshop-driven training in machining, AutoCAD drafting, metrology, and automotive systems.',
        highlights: ['CNC Lathe Workshop', 'AutoCAD Lab'],
        courses: [
          { suffix: '401', title: 'Production Technology', credits: 4, description: 'Casting, welding, milling, and quality inspection.', highlights: ['Workshop Practicum'] },
          { suffix: '402', title: 'Thermal Engineering', credits: 3, description: 'Boilers, IC engines, and refrigeration cycles.', highlights: ['Heat Engine Lab'] },
        ],
      },
      {
        code: 'DIP-CE',
        name: 'Diploma in Civil Engineering',
        degreeType: 'DIPLOMA',
        durationSemesters: 6,
        totalSeats: 60,
        eligibility: '10th pass with Math & Science',
        description: 'Surveying, concrete testing, RCC detailing, and site supervision fundamentals.',
        highlights: ['Soil & Concrete Lab', 'Field Survey Camp'],
        courses: [
          { suffix: '401', title: 'Surveying & Levelling', credits: 4, description: 'Total station operation, contours, and site layout.', highlights: ['Field Survey'] },
          { suffix: '402', title: 'Concrete Technology', credits: 3, description: 'Mix design, curing, and compression strength testing.', highlights: ['Material Lab'] },
        ],
      },
    ],
  },
  {
    code: 'VFX',
    name: 'VFX, 3D Animation & Digital Design',
    description: 'Studio-led visual effects, 3D modeling, compositing, and UI/UX product design programs.',
    buildingCode: 'BLK-E',
    buildingName: 'Media & VFX Studio E',
    roomPrefix: 'E-',
    lat: 28.4331,
    lng: 77.0128,
    dean: { name: 'Prof. Kabir Sethi', qual: 'M.Des (NID Ahmedabad)', spec: 'Visual Storytelling & Compositing', exp: 16, phone: '9811055001', addr: 'DLF Phase 3, Gurugram, Haryana' },
    hod: { name: 'Prof. Simran Kaur', qual: 'M.Des Interaction Design', spec: 'Design Systems & Motion Graphics', exp: 10, phone: '9811055002', addr: 'Sector 43, Gurugram, Haryana' },
    faculty: [
      { name: 'Prof. Rohan Kulkarni', qual: 'B.Sc Animation, MFA', spec: 'Maya, Houdini & Lighting', exp: 8, phone: '9811055003', addr: 'Sohna Road, Gurugram, Haryana' },
      { name: 'Prof. Tanya Oberoi', qual: 'M.Des UI/UX', spec: 'Prototyping & User Research', exp: 6, phone: '9811055004', addr: 'Sector 56, Gurugram, Haryana' },
    ],
    programs: [
      {
        code: 'BSC-VFX',
        name: 'B.Sc VFX & 3D Animation',
        degreeType: 'UG',
        durationSemesters: 6,
        totalSeats: 40,
        eligibility: '10+2 in any stream with portfolio interest',
        description: 'End-to-end VFX pipeline training: rotoscoping, matchmove, 3D rigging, simulation, and compositing.',
        highlights: ['Chroma Green-Screen Studio', 'Render Farm Access', 'Showreel Jury'],
        courses: [
          { suffix: '401', title: '3D Modeling & Rigging', credits: 4, description: 'Hard-surface assets, topology, and character rigs.', highlights: ['Studio Lab'] },
          { suffix: '402', title: 'Digital Compositing (Nuke)', credits: 4, description: 'Node-based keying, color grading, and shot integration.', highlights: ['Showreel Sprint'] },
        ],
      },
      {
        code: 'BDES-UIUX',
        name: 'B.Des UI/UX & Digital Media',
        degreeType: 'UG',
        durationSemesters: 8,
        totalSeats: 40,
        eligibility: '10+2 in any stream',
        description: 'Human-centered digital product design covering research, wireframing, typography, and design systems.',
        highlights: ['Usability Testing Lab', 'Design Sprints'],
        courses: [
          { suffix: '401', title: 'Design Systems & Typography', credits: 4, description: 'Scalable tokens, grid discipline, and accessibility.', highlights: ['Figma Studio'] },
          { suffix: '402', title: 'UX Research & Testing', credits: 3, description: 'Interviews, journey maps, and usability audits.', highlights: ['Field Study'] },
        ],
      },
    ],
  },
  {
    code: 'MGMT',
    name: 'Management & Commerce',
    description: 'Business administration, finance, marketing, and corporate accounting programs.',
    buildingCode: 'BLK-C',
    buildingName: 'Law & Management Block C',
    roomPrefix: 'M-',
    lat: 28.4310,
    lng: 77.0145,
    dean: { name: 'Dr. Ramesh Gupta', qual: 'Ph.D. Management (FMS Delhi)', spec: 'Corporate Strategy & Economics', exp: 20, phone: '9811066001', addr: 'Sector 28, Gurugram, Haryana' },
    hod: { name: 'Dr. Priya Agarwal', qual: 'Ph.D. Finance, CA', spec: 'Financial Analytics & Taxation', exp: 14, phone: '9811066002', addr: 'Sector 50, Gurugram, Haryana' },
    faculty: [
      { name: 'Prof. Nikhil Bansal', qual: 'MBA Marketing', spec: 'Digital Growth & Brand Strategy', exp: 9, phone: '9811066003', addr: 'Sector 52, Gurugram, Haryana' },
      { name: 'Prof. Shweta Mittal', qual: 'M.Com, NET', spec: 'Corporate Accounting & GST', exp: 8, phone: '9811066004', addr: 'Sector 14, Gurugram, Haryana' },
    ],
    programs: [
      {
        code: 'BBA',
        name: 'Bachelor of Business Administration',
        degreeType: 'UG',
        durationSemesters: 6,
        totalSeats: 120,
        eligibility: '10+2 in any stream with 50%',
        description: 'Foundational business degree spanning finance, marketing, operations, and entrepreneurship.',
        highlights: ['Case-Study Pedagogy', 'Startup Incubator'],
        courses: [
          { suffix: '401', title: 'Financial Management', credits: 4, description: 'Capital budgeting, working capital, and valuation.', highlights: ['Excel Modeling'] },
          { suffix: '402', title: 'Digital Marketing Strategy', credits: 3, description: 'Funnels, analytics, and campaign attribution.', highlights: ['Live Brand Audit'] },
        ],
      },
      {
        code: 'MBA',
        name: 'Master of Business Administration',
        degreeType: 'PG',
        durationSemesters: 4,
        totalSeats: 60,
        eligibility: 'Graduation with 50% (CAT/MAT/CUET)',
        description: 'Dual-specialization postgraduate management degree with corporate mentorship.',
        highlights: ['Corporate Placement Cell', 'Summer Internship'],
        courses: [
          { suffix: '201', title: 'Strategic Management', credits: 4, description: 'Competitive advantage, M&A, and global markets.', highlights: ['Boardroom Cases'] },
          { suffix: '202', title: 'Business Analytics', credits: 4, description: 'Forecasting, dashboards, and decision science.', highlights: ['Analytics Lab'] },
        ],
      },
      {
        code: 'BCOM-H',
        name: 'B.Com (Honours)',
        degreeType: 'UG',
        durationSemesters: 6,
        totalSeats: 120,
        eligibility: '10+2 Commerce/Math with 50%',
        description: 'Honors degree focused on auditing, direct/indirect taxation, and financial reporting.',
        highlights: ['Tally & GST Lab', 'CA Foundation Support'],
        courses: [
          { suffix: '401', title: 'Corporate Accounting', credits: 4, description: 'Ind-AS reporting, consolidations, and cash flows.', highlights: ['Accounting Lab'] },
          { suffix: '402', title: 'Direct Tax & GST Practice', credits: 4, description: 'Income tax filings and GST compliance.', highlights: ['Tax Clinic'] },
        ],
      },
    ],
  },
  {
    code: 'SCI',
    name: 'Applied Sciences',
    description: 'Biotechnology, mathematics, and data science programs with research-oriented wet & dry labs.',
    buildingCode: 'BLK-A',
    buildingName: 'Academic Block A - CSE',
    roomPrefix: 'S-',
    lat: 28.4316,
    lng: 77.0124,
    dean: { name: 'Dr. Ashok Kulkarni', qual: 'Ph.D. Biotechnology', spec: 'Molecular Genetics', exp: 18, phone: '9811077001', addr: 'Sector 21, Gurugram, Haryana' },
    hod: { name: 'Dr. Vandana Rao', qual: 'Ph.D. Applied Mathematics', spec: 'Statistical Modeling & Optimization', exp: 13, phone: '9811077002', addr: 'Sector 22, Gurugram, Haryana' },
    faculty: [
      { name: 'Dr. Gaurav Sinha', qual: 'Ph.D. Bioinformatics', spec: 'Genomics & Computational Biology', exp: 9, phone: '9811077003', addr: 'Sector 39, Gurugram, Haryana' },
      { name: 'Prof. Pallavi Jain', qual: 'M.Sc Statistics', spec: 'Probability & Time Series', exp: 7, phone: '9811077004', addr: 'Sector 47, Gurugram, Haryana' },
    ],
    programs: [
      {
        code: 'BSC-BIOTECH',
        name: 'B.Sc Biotechnology',
        degreeType: 'UG',
        durationSemesters: 6,
        totalSeats: 60,
        eligibility: '10+2 PCB with 50%',
        description: 'Molecular biology, genetic engineering, and bioprocessing training with modern labs.',
        highlights: ['PCR & Bio-Lab', 'Research Paper Track'],
        courses: [
          { suffix: '401', title: 'Molecular Biology', credits: 4, description: 'DNA replication, gene regulation, and cloning.', highlights: ['Wet Lab'] },
          { suffix: '402', title: 'Bioinformatics Basics', credits: 3, description: 'Sequence alignment and protein structure tools.', highlights: ['Dry Lab'] },
        ],
      },
      {
        code: 'BSC-DS',
        name: 'B.Sc Mathematics & Data Science',
        degreeType: 'UG',
        durationSemesters: 6,
        totalSeats: 60,
        eligibility: '10+2 Mathematics with 50%',
        description: 'Rigorous statistics, linear algebra, and computational analytics for data roles.',
        highlights: ['Statistical Computing Lab', 'Industry Projects'],
        courses: [
          { suffix: '401', title: 'Probability & Inference', credits: 4, description: 'Distributions, hypothesis testing, and Bayesian methods.', highlights: ['R/Python Lab'] },
          { suffix: '402', title: 'Linear Algebra for ML', credits: 4, description: 'Eigenvalues, SVD, and matrix optimization.', highlights: ['Applied Seminar'] },
        ],
      },
    ],
  },
  {
    code: 'HUM',
    name: 'Humanities & Hospitality',
    description: 'Applied psychology and hotel management programs combining behavioral science with service operations.',
    buildingCode: 'BLK-E',
    buildingName: 'Media & VFX Studio E',
    roomPrefix: 'H-',
    lat: 28.4331,
    lng: 77.0128,
    dean: { name: 'Dr. Seema Chatterjee', qual: 'Ph.D. Clinical Psychology', spec: 'Counseling & Organizational Behavior', exp: 19, phone: '9811088001', addr: 'Sector 30, Gurugram, Haryana' },
    hod: { name: 'Prof. Vivek Oberoi', qual: 'M.Sc Hospitality Management', spec: 'Hotel Operations & Culinary Arts', exp: 14, phone: '9811088002', addr: 'Sector 51, Gurugram, Haryana' },
    faculty: [
      { name: 'Prof. Nisha Kapoor', qual: 'M.A. Psychology, M.Phil', spec: 'Cognitive & Social Psychology', exp: 8, phone: '9811088003', addr: 'Sector 55, Gurugram, Haryana' },
      { name: 'Prof. Chef Arjun Mehra', qual: 'PG Diploma Culinary Arts', spec: 'Food Production & Bakery', exp: 10, phone: '9811088004', addr: 'DLF Phase 4, Gurugram, Haryana' },
    ],
    programs: [
      {
        code: 'BA-PSY',
        name: 'BA Psychology (Honours)',
        degreeType: 'UG',
        durationSemesters: 6,
        totalSeats: 60,
        eligibility: '10+2 in any stream with 45%',
        description: 'Behavioral science degree covering counseling, cognitive labs, and organizational psychology.',
        highlights: ['Counseling Lab', 'Clinical Internships'],
        courses: [
          { suffix: '401', title: 'Cognitive Psychology', credits: 4, description: 'Memory, attention, perception, and decision making.', highlights: ['Lab Experiments'] },
          { suffix: '402', title: 'Counseling Skills', credits: 3, description: 'Interview techniques, empathy, and ethical practice.', highlights: ['Role-Play Studio'] },
        ],
      },
      {
        code: 'BHM',
        name: 'Bachelor of Hotel Management',
        degreeType: 'UG',
        durationSemesters: 8,
        totalSeats: 60,
        eligibility: '10+2 in any stream with 45%',
        description: 'Hospitality leadership spanning culinary production, front office, F&B service, and resort management.',
        highlights: ['Training Kitchen', '5-Star Industrial Training'],
        courses: [
          { suffix: '401', title: 'Front Office Operations', credits: 4, description: 'Reservation systems, revenue yield, and guest relations.', highlights: ['Mock Front Desk'] },
          { suffix: '402', title: 'Culinary Production II', credits: 4, description: 'Continental menus, food safety, and plating.', highlights: ['Training Kitchen'] },
        ],
      },
    ],
  },
];

const INDIAN_FIRST_NAMES = [
  'Aarav', 'Diya', 'Rohan', 'Ananya', 'Karan', 'Ishita', 'Vivaan', 'Sneha',
  'Aditya', 'Priya', 'Arjun', 'Riya', 'Siddharth', 'Tanvi', 'Harsh', 'Meera',
  'Nikhil', 'Pooja', 'Yash', 'Kavya', 'Varun', 'Nandini', 'Kunal', 'Aditi',
  'Devansh', 'Shruti', 'Manish', 'Aisha', 'Saurabh', 'Muskan', 'Tushar', 'Neha',
  'Pranav', 'Kritika', 'Raghav', 'Sakshi', 'Abhishek', 'Simran', 'Gaurav', 'Palak',
];

const INDIAN_LAST_NAMES = [
  'Sharma', 'Verma', 'Singh', 'Patel', 'Gupta', 'Mehta', 'Nair', 'Kulkarni',
  'Joshi', 'Agarwal', 'Bansal', 'Yadav', 'Chauhan', 'Iyer', 'Kapoor', 'Malhotra',
  'Khanna', 'Deshmukh', 'Tiwari', 'Rao', 'Sinha', 'Menon', 'Sethi', 'Mishra',
];

const GURUGRAM_AREAS = [
  'Sector 14, Gurugram', 'Sector 17, Gurugram', 'Sector 23, Gurugram',
  'Sector 45, Gurugram', 'DLF Phase 2, Gurugram', 'Palam Vihar, Gurugram',
  'South City 1, Gurugram', 'Sector 56, Gurugram', 'Sohna Road, Gurugram',
];

const PARENT_FIRST_NAMES = [
  'Suresh', 'Sunita', 'Rajesh', 'Meenakshi', 'Ashok', 'Kavita', 'Ramesh', 'Seema',
  'Manoj', 'Rekha', 'Vinod', 'Anita', 'Dinesh', 'Poonam', 'Sanjay', 'Geeta',
];

/**
 * Purpose: Convert a display name into a clean lowercase email local-part.
 * Inputs: Display name string.
 * Outputs: Dot-separated alphanumeric slug.
 * Side Effects: None.
 */
function emailSlug(name: string): string {
  return name.toLowerCase().replace(/^(dr|prof|chef)\.\s*/g, '').replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '');
}

/**
 * Purpose: Execute safe cleanup (dry-run by default) and seed a complete, realistic multi-disciplinary college dataset while strictly preserving ADMIN01 and student dev.
 * Inputs: CLI flags (--apply --confirm-wipe [--allow-prod-reset] [--allow-missing-preserved]).
 * Outputs: Prints detailed preservation report, deletion/seed summary, and login credentials table.
 * Side Effects: Mutates MongoDB ONLY when --apply --confirm-wipe are both passed.
 */
async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) {
    console.error('ERROR: MONGODB_URI is not set in environment or .env');
    process.exit(1);
  }
  if (APPLY && CONFIRM_WIPE && process.env.NODE_ENV === 'production' && !ALLOW_PROD_RESET) {
    console.error('REFUSED: NODE_ENV=production requires --allow-prod-reset to wipe & reseed.');
    process.exit(1);
  }

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 7000 });
  const db = mongoose.connection.db;
  if (!db) throw new Error('MongoDB connection db handle unavailable.');

  console.log(`\nMode: ${APPLY && CONFIRM_WIPE ? 'APPLY + WIPE + SEED' : 'DRY-RUN (read-only preview)'}`);
  console.log(`Target DB: ${db.databaseName}`);

  // 1. Locate & lock preserved accounts (ADMIN01 and student `dev`).
  const adminUser = await User.findOne({ loginId: 'ADMIN01' }).select('_id loginId displayName assignments status').lean();
  const devUser = await User.findOne({
    $or: [
      { loginId: /^dev$/i },
      { studentId: /^dev$/i },
      { displayName: /^dev$/i, 'assignments.role': 'STUDENT' },
    ],
  })
    .select('_id loginId displayName studentId assignments status')
    .lean();
  const devProfile = await StudentProfile.findOne({
    $or: [
      ...(devUser ? [{ userId: devUser._id }] : []),
      ...(devUser?.studentId ? [{ studentId: devUser.studentId }] : []),
      { studentId: /^dev$/i },
      { fullName: /^dev$/i },
    ],
  })
    .select('_id studentId rollNumber fullName userId')
    .lean();

  console.log('\n=== PRESERVED ACCOUNTS CHECK ===');
  console.log('ADMIN01:', adminUser ? `FOUND (_id=${adminUser._id}, loginId=${adminUser.loginId}, name=${adminUser.displayName})` : 'NOT FOUND');
  console.log('Student dev User:', devUser ? `FOUND (_id=${devUser._id}, loginId=${devUser.loginId}, name=${devUser.displayName}, studentId=${devUser.studentId ?? 'none'})` : 'NOT FOUND');
  console.log('Student dev Profile:', devProfile ? `FOUND (_id=${devProfile._id}, studentId=${devProfile.studentId}, roll=${devProfile.rollNumber}, name=${devProfile.fullName})` : 'NOT FOUND');

  if ((!adminUser || !devUser) && !ALLOW_MISSING_PRESERVED) {
    console.error('\nSTOPPED: Could not locate both ADMIN01 and student dev. Re-run with --allow-missing-preserved only if you intentionally want to proceed.');
    await mongoose.disconnect();
    process.exit(1);
  }

  // 2. Count existing junk records to be removed.
  const preservedUserIds = [adminUser?._id, devUser?._id].filter(Boolean) as Types.ObjectId[];
  const existingUsersCount = await User.countDocuments(preservedUserIds.length ? { _id: { $nin: preservedUserIds } } : {});
  const existingStudentsCount = await StudentProfile.countDocuments(devProfile ? { _id: { $ne: devProfile._id } } : {});
  console.log(`\n=== DRY-RUN CLEANUP PREVIEW ===`);
  console.log(`users (excluding preserved): ${existingUsersCount}`);
  console.log(`studentprofiles (excluding dev): ${existingStudentsCount}`);
  let totalOtherDocs = 0;
  for (const col of WIPE_COLLECTIONS) {
    const exists = await db.listCollections({ name: col }).hasNext();
    if (!exists) continue;
    const c = await db.collection(col).countDocuments({});
    if (c > 0) {
      console.log(`  ${col}: ${c}`);
      totalOtherDocs += c;
    }
  }
  console.log(`Total operational documents to wipe: ${existingUsersCount + existingStudentsCount + totalOtherDocs}`);

  const totalPrograms = DEPARTMENTS.reduce((sum, d) => sum + d.programs.length, 0);
  const totalCourses = DEPARTMENTS.reduce((sum, d) => sum + d.programs.reduce((ps, p) => ps + p.courses.length, 0), 0);
  console.log(`\n=== SEED PLAN ===`);
  console.log(`Departments: ${DEPARTMENTS.length} | Programs: ${totalPrograms} | Courses: ${totalCourses} | Students/Program: 3 (~${totalPrograms * 3} students)`);

  if (!(APPLY && CONFIRM_WIPE)) {
    console.log('\nDry-run complete. Zero documents were modified.');
    console.log('To execute cleanup + seed, run:');
    console.log('  npm run seed:realistic -- --apply --confirm-wipe');
    await mongoose.disconnect();
    return;
  }

  // 3. Safe Cleanup Execution.
  console.log('\nExecuting safe wipe...');
  await User.deleteMany(preservedUserIds.length ? { _id: { $nin: preservedUserIds } } : {});
  await StudentProfile.deleteMany(devProfile ? { _id: { $ne: devProfile._id } } : {});
  for (const col of WIPE_COLLECTIONS) {
    const exists = await db.listCollections({ name: col }).hasNext();
    if (exists) await db.collection(col).deleteMany({});
  }

  // 4. Hash single demo password once.
  const demoHash = await bcrypt.hash(DEMO_PASSWORD, 10);

  // 5. Academic Term & Holidays.
  const term = await AcademicTerm.create({
    academicYear: '2026-27',
    termCode: '2026-27-EVEN',
    semesterType: 'EVEN',
    startDate: new Date('2027-01-05T00:00:00.000Z'),
    endDate: new Date('2027-05-30T00:00:00.000Z'),
    isCurrent: true,
  });

  await AcademicHoliday.insertMany([
    { title: 'Republic Day', date: new Date('2027-01-26T00:00:00.000Z'), holidayType: 'national', description: 'National holiday — campus closed.' },
    { title: 'Holi Festival Break', date: new Date('2027-03-22T00:00:00.000Z'), holidayType: 'festival', description: 'College closed for Holi celebrations.' },
    { title: 'Ambedkar Jayanti', date: new Date('2027-04-14T00:00:00.000Z'), holidayType: 'national', description: 'National observance holiday.' },
  ]);

  // 6. Central Leadership & Cells.
  const [principalUser, examAdminUser, financeUser, librarianUser] = await User.insertMany([
    {
      loginId: 'PRIN-01',
      displayName: 'Dr. Virendra Singh',
      email: 'principal@dpgcollege.edu.in',
      passwordHash: demoHash,
      mustChangePassword: false,
      status: 'active',
      assignments: [{ role: 'PRINCIPAL', permissions: [] }],
      staffDetails: { employeeCode: 'EMP-PRIN-001', designation: 'Principal', qualification: 'Ph.D., D.Litt.', specialization: 'Higher Education Administration', experienceYears: 26, joiningDate: '2015-07-01', phone: '9811000001', alternateEmail: 'virendra.singh@gmail.com', currentAddress: 'Principal Residence, Sector 34, Gurugram' },
    },
    {
      loginId: 'EXAM-01',
      displayName: 'Prof. Rekha Malhotra',
      email: 'coe@dpgcollege.edu.in',
      passwordHash: demoHash,
      mustChangePassword: false,
      status: 'active',
      assignments: [{ role: 'EXAM_ADMIN', permissions: [] }],
      staffDetails: { employeeCode: 'EMP-EXAM-001', designation: 'Controller of Examinations', qualification: 'Ph.D. Statistics', specialization: 'Academic Assessment', experienceYears: 17, joiningDate: '2018-08-01', phone: '9811000002', alternateEmail: 'rekha.coe@gmail.com', currentAddress: 'Sector 14, Gurugram, Haryana' },
    },
    {
      loginId: 'FIN-01',
      displayName: 'CA Manoj Bansal',
      email: 'finance@dpgcollege.edu.in',
      passwordHash: demoHash,
      mustChangePassword: false,
      status: 'active',
      assignments: [{ role: 'STAFF', permissions: ['finance'] }],
      staffDetails: { employeeCode: 'EMP-FIN-001', designation: 'Chief Accounts Officer', qualification: 'CA, M.Com', specialization: 'Institutional Finance', experienceYears: 15, joiningDate: '2019-04-01', phone: '9811000003', alternateEmail: 'manoj.ca@gmail.com', currentAddress: 'Sector 45, Gurugram, Haryana' },
    },
    {
      loginId: 'LIB-01',
      displayName: 'Mrs. Sarita Verma',
      email: 'library@dpgcollege.edu.in',
      passwordHash: demoHash,
      mustChangePassword: false,
      status: 'active',
      assignments: [{ role: 'STAFF', permissions: ['library'] }],
      staffDetails: { employeeCode: 'EMP-LIB-001', designation: 'Chief Librarian', qualification: 'M.Lib.I.Sc, NET', specialization: 'Digital Archives', experienceYears: 12, joiningDate: '2020-07-15', phone: '9811000004', alternateEmail: 'sarita.lib@gmail.com', currentAddress: 'Sector 23, Gurugram, Haryana' },
    },
  ]);

  await FinanceAccess.create({
    userId: String(financeUser._id),
    loginId: financeUser.loginId,
    enabled: true,
    updatedBy: adminUser?.loginId ?? 'ADMIN01',
  });

  // 7. Departments, Buildings, Deans, HODs, Faculty, Programs, Courses, Timetable, Students, Parents.
  const deptByCode = new Map<string, Types.ObjectId>();
  const buildingMap = new Map<string, Types.ObjectId>();
  const studentRowsForCrossModule: Array<{
    studentId: string;
    rollNumber: string;
    fullName: string;
    userId: Types.ObjectId;
    deptId: Types.ObjectId;
    deptCode: string;
    classId: string;
    semester: number;
    programCode: string;
    parentUserId?: Types.ObjectId;
    parentProfileId?: string;
  }> = [];
  let stuGlobalIdx = 0;
  let parentGlobalIdx = 0;
  const createdPrograms: Array<{ _id: Types.ObjectId; code: string; deptId: Types.ObjectId; deptCode: string }> = [];
  const createdCourses: Array<{ _id: Types.ObjectId; code: string; title: string; classId: string; deptId: Types.ObjectId; semester: number; credits: number; facultyName: string }> = [];
  let cseHodId: Types.ObjectId | null = null;
  let cseFac1Id: Types.ObjectId | null = null;
  let cseFac1Name = 'Prof. Neha Verma';
  let bcaFsdProgramId: Types.ObjectId | null = null;
  let bcaFsdCourseIds: Array<{ _id: Types.ObjectId; code: string; title: string; semester: number }> = [];

  for (const d of DEPARTMENTS) {
    const dept = await Department.create({
      code: d.code,
      name: d.name,
      description: d.description,
      status: 'active',
    });
    deptByCode.set(d.code, dept._id);

    if (!buildingMap.has(d.buildingCode)) {
      const bld = await CampusBuilding.create({
        code: d.buildingCode,
        name: d.buildingName,
        departmentId: dept._id,
        lat: d.lat,
        lng: d.lng,
        defaultRadiusMeters: 60,
        roomPrefixes: [d.roomPrefix],
        status: 'active',
      });
      buildingMap.set(d.buildingCode, bld._id);
    }

    const deanUser = await User.create({
      loginId: `DEAN-${d.code}-01`,
      displayName: d.dean.name,
      email: `${emailSlug(d.dean.name)}@dpgcollege.edu.in`,
      passwordHash: demoHash,
      mustChangePassword: false,
      status: 'active',
      assignments: [{ role: 'DEAN', departmentId: dept._id, permissions: [] }],
      staffDetails: { employeeCode: `EMP-${d.code}-001`, designation: `Dean — ${d.name}`, qualification: d.dean.qual, specialization: d.dean.spec, experienceYears: d.dean.exp, joiningDate: '2017-07-01', phone: d.dean.phone, alternateEmail: `${emailSlug(d.dean.name)}@gmail.com`, currentAddress: d.dean.addr },
    });

    const hodUser = await User.create({
      loginId: `HOD-${d.code}-01`,
      displayName: d.hod.name,
      email: `${emailSlug(d.hod.name)}@dpgcollege.edu.in`,
      passwordHash: demoHash,
      mustChangePassword: false,
      status: 'active',
      assignments: [
        { role: 'HOD', departmentId: dept._id, permissions: [] },
        { role: 'FACULTY', departmentId: dept._id, permissions: [] },
      ],
      staffDetails: { employeeCode: `EMP-${d.code}-002`, designation: `Head of Department (${d.code})`, qualification: d.hod.qual, specialization: d.hod.spec, experienceYears: d.hod.exp, joiningDate: '2019-07-10', phone: d.hod.phone, alternateEmail: `${emailSlug(d.hod.name)}@gmail.com`, currentAddress: d.hod.addr },
    });

    await Department.updateOne({ _id: dept._id }, { $set: { hodUserId: hodUser._id } });
    if (d.code === 'CSE') cseHodId = hodUser._id;

    const facUsers: Array<{ _id: Types.ObjectId; displayName: string; loginId: string; isMentor: boolean }> = [];
    for (let fi = 0; fi < d.faculty.length; fi += 1) {
      const f = d.faculty[fi];
      const isMentor = fi === 0;
      const loginId = isMentor ? `MNT-${d.code}-01` : `FAC-${d.code}-0${fi}`;
      const fu = await User.create({
        loginId,
        displayName: f.name,
        email: `${emailSlug(f.name)}@dpgcollege.edu.in`,
        passwordHash: demoHash,
        mustChangePassword: false,
        status: 'active',
        assignments: isMentor
          ? [
              { role: 'FACULTY', departmentId: dept._id, permissions: [] },
              { role: 'CLASS_MENTOR', departmentId: dept._id, classId: formatClassId(d.programs[0].code, d.programs[0].code === 'MCA' || d.programs[0].code === 'MBA' ? 2 : 4, 'A'), permissions: [] },
            ]
          : [{ role: 'FACULTY', departmentId: dept._id, permissions: [] }],
        staffDetails: { employeeCode: `EMP-${d.code}-00${fi + 3}`, designation: isMentor ? 'Assistant Professor & Class Mentor' : 'Assistant Professor', qualification: f.qual, specialization: f.spec, experienceYears: f.exp, joiningDate: `202${fi}-08-01`, phone: f.phone, alternateEmail: `${emailSlug(f.name)}@gmail.com`, currentAddress: f.addr },
      });
      facUsers.push({ _id: fu._id, displayName: f.name, loginId, isMentor });
      if (d.code === 'CSE' && fi === 0) {
        cseFac1Id = fu._id;
        cseFac1Name = f.name;
      }
    }
    void deanUser;

    // Programs, Courses, Timetable, Students, Parents
    for (let pi = 0; pi < d.programs.length; pi += 1) {
      const p = d.programs[pi];
      const prog = await Program.create({
        code: p.code,
        name: p.name,
        degreeType: p.degreeType,
        departmentId: dept._id,
        durationSemesters: p.durationSemesters,
        description: p.description,
        highlights: p.highlights,
        eligibility: p.eligibility,
        totalSeats: p.totalSeats,
        isActive: true,
      });
      createdPrograms.push({ _id: prog._id, code: p.code, deptId: dept._id, deptCode: d.code });
      if (p.code === 'BCA-FSD') bcaFsdProgramId = prog._id;

      const activeSem = p.degreeType === 'PG' ? 2 : 4;
      const classId = formatClassId(p.code, activeSem, 'A');
      const progCompact = p.code.replace(/[^A-Z0-9]/g, '');
      const progCourses: Array<{ _id: Types.ObjectId; code: string; title: string; semester: number }> = [];

      for (let ci = 0; ci < p.courses.length; ci += 1) {
        const c = p.courses[ci];
        const assignedFac = facUsers[ci % facUsers.length];
        const courseCode = `${progCompact}${c.suffix}`.slice(0, 24);
        const offering = await CourseOffering.create({
          courseCode,
          title: c.title,
          credits: c.credits,
          departmentId: dept._id,
          programId: prog._id,
          academicTermId: term._id,
          classId,
          section: 'A',
          semester: activeSem,
          facultyName: assignedFac.displayName,
          description: c.description,
          highlights: c.highlights,
          materials: [],
        });
        progCourses.push({ _id: offering._id, code: courseCode, title: c.title, semester: activeSem });
        createdCourses.push({ _id: offering._id, code: courseCode, title: c.title, classId, deptId: dept._id, semester: activeSem, credits: c.credits, facultyName: assignedFac.displayName });
        if (p.code === 'BCA-FSD') bcaFsdCourseIds.push({ _id: offering._id, code: courseCode, title: c.title, semester: activeSem });

        await CourseTeachingBinding.create({
          courseOfferingId: offering._id,
          departmentId: dept._id,
          classId,
          section: 'A',
          semester: activeSem,
          academicYear: '2026-27',
          currentFacultyUserId: assignedFac._id,
          status: 'active',
        });

        // Seed Mon-Sat timetable slots (2 days per course -> full week coverage including today!)
        const dayPairs: Array<typeof WEEK_DAYS[number]> = [
          WEEK_DAYS[(ci * 2) % WEEK_DAYS.length],
          WEEK_DAYS[(ci * 2 + 1) % WEEK_DAYS.length],
        ];
        const startHour = 9 + (ci * 2);
        const startTime = `${String(startHour).padStart(2, '0')}:00`;
        const endTime = `${String(startHour + 1).padStart(2, '0')}:00`;
        for (const day of dayPairs) {
          await TimetableSlot.create({
            classId,
            semester: activeSem,
            dayOfWeek: day,
            startTime,
            endTime,
            courseCode,
            courseTitle: c.title,
            facultyName: assignedFac.displayName,
            room: `${d.roomPrefix}${101 + pi * 2 + (ci % 2)}`,
            slotType: ci === 1 ? 'lab' : 'lecture',
          });
        }
      }

      // 3 Realistic Students per Program Class
      for (let si = 1; si <= 3; si += 1) {
        stuGlobalIdx += 1;
        const firstName = INDIAN_FIRST_NAMES[(stuGlobalIdx * 7) % INDIAN_FIRST_NAMES.length];
        const lastName = INDIAN_LAST_NAMES[(stuGlobalIdx * 5) % INDIAN_LAST_NAMES.length];
        const fullName = `${firstName} ${lastName}`;
        const sid = `25${progCompact}${String(si).padStart(3, '0')}`;
        const parentName = `${PARENT_FIRST_NAMES[stuGlobalIdx % PARENT_FIRST_NAMES.length]} ${lastName}`;
        const parentPhone = `98765${String(10000 + stuGlobalIdx).slice(-5)}`;
        const studentPhone = `98123${String(20000 + stuGlobalIdx).slice(-5)}`;
        const addr = GURUGRAM_AREAS[stuGlobalIdx % GURUGRAM_AREAS.length];

        const stuUser = await User.create({
          loginId: sid,
          displayName: fullName,
          email: `${emailSlug(fullName)}.${sid.toLowerCase()}@dpgcollege.edu.in`,
          passwordHash: demoHash,
          mustChangePassword: false,
          status: 'active',
          studentId: sid,
          assignments: [{ role: 'STUDENT', departmentId: dept._id, classId, permissions: [] }],
        });

        await StudentProfile.create({
          studentId: sid,
          userId: stuUser._id,
          rollNumber: sid,
          fullName,
          departmentId: dept._id,
          programId: prog._id,
          academicTermId: term._id,
          departmentCode: d.code,
          departmentName: d.name,
          classId,
          semester: activeSem,
          academicYear: '2026-27',
          admissionBatch: '2025-2028',
          program: p.code,
          mentorName: facUsers[0].displayName,
          collegeEmail: stuUser.email ?? '',
          phone: studentPhone,
          alternateEmail: `${emailSlug(fullName)}@gmail.com`,
          guardianContactName: parentName,
          guardianPhone: parentPhone,
          currentAddress: addr,
          status: 'active',
        });

        for (let ci = 0; ci < progCourses.length; ci += 1) {
          const pc = progCourses[ci];
          await StudentEnrollment.create({
            studentId: sid,
            departmentId: dept._id,
            courseOfferingId: pc._id,
            courseCode: pc.code,
            semester: activeSem,
            status: 'enrolled',
          });
          // Mix of healthy (85-95%) and defaulter (58-68%) attendance
          const isDefaulter = si === 3 && ci === 0;
          const totalClasses = 36;
          const attendedClasses = isDefaulter ? 21 + (stuGlobalIdx % 4) : 31 + (stuGlobalIdx % 4);
          await AttendanceRecord.create({
            studentId: sid,
            departmentId: dept._id,
            courseOfferingId: pc._id,
            courseCode: pc.code,
            courseTitle: pc.title,
            semester: activeSem,
            academicYear: '2026-27',
            attendedClasses,
            totalClasses,
            monthlyLogs: [],
          });
        }

        // Seed verified Parent for every first student per program (24 parents total!)
        let parentUserId: Types.ObjectId | undefined;
        let parentProfileId: string | undefined;
        if (si === 1) {
          parentGlobalIdx += 1;
          const pid = `PAR-${sid}`;
          const pUser = await User.create({
            loginId: pid,
            displayName: parentName,
            email: `${emailSlug(parentName)}.${parentGlobalIdx}@gmail.com`,
            passwordHash: demoHash,
            mustChangePassword: false,
            status: 'active',
            parentProfileId: pid,
            assignments: [{ role: 'PARENT', permissions: [] }],
          });
          await ParentProfile.create({
            parentProfileId: pid,
            userId: pUser._id,
            fullName: parentName,
            email: pUser.email ?? '',
            phone: parentPhone,
            occupation: 'Private Sector Professional',
            address: addr,
            preferredContactMethod: 'in_app',
            status: 'active',
          });
          await GuardianStudentLink.create({
            parentProfileId: pid,
            parentUserId: pUser._id,
            studentId: sid,
            relationship: stuGlobalIdx % 2 === 0 ? 'father' : 'mother',
            isPrimaryGuardian: true,
            verificationStatus: 'verified',
            verificationMethod: 'admin_verified',
            verifiedBy: adminUser?._id ?? principalUser._id,
            verifiedAt: new Date(),
            accessMode: 'read_only',
          });
          parentUserId = pUser._id;
          parentProfileId = pid;
        }

        studentRowsForCrossModule.push({
          studentId: sid,
          rollNumber: sid,
          fullName,
          userId: stuUser._id,
          deptId: dept._id,
          deptCode: d.code,
          classId,
          semester: activeSem,
          programCode: p.code,
          parentUserId,
          parentProfileId,
        });
      }
    }
  }

  // Cross-department multi-child parent link (first CSE parent also linked to first LAW student)
  const firstCseStu = studentRowsForCrossModule.find((s) => s.deptCode === 'CSE' && s.parentUserId);
  const firstLawStu = studentRowsForCrossModule.find((s) => s.deptCode === 'LAW');
  if (firstCseStu?.parentUserId && firstCseStu.parentProfileId && firstLawStu) {
    await GuardianStudentLink.create({
      parentProfileId: firstCseStu.parentProfileId,
      parentUserId: firstCseStu.parentUserId,
      studentId: firstLawStu.studentId,
      relationship: 'father',
      isPrimaryGuardian: false,
      verificationStatus: 'verified',
      verificationMethod: 'admin_verified',
      verifiedBy: adminUser?._id ?? principalUser._id,
      verifiedAt: new Date(),
      accessMode: 'read_only',
    });
  }

  // 8. Re-anchor preserved student `dev` to CSE / BCA-FSD / BCA-FSD-S4-A without touching loginId/passwordHash.
  const cseDeptId = deptByCode.get('CSE')!;
  if (devUser && bcaFsdProgramId) {
    const devSid = devProfile?.studentId || devUser.studentId || 'DEV';
    await User.updateOne(
      { _id: devUser._id },
      {
        $set: {
          studentId: devSid,
          assignments: [{ role: 'STUDENT', departmentId: cseDeptId, classId: 'BCA-FSD-S4-A', permissions: [] }],
        },
      },
    );
    if (devProfile) {
      await StudentProfile.updateOne(
        { _id: devProfile._id },
        {
          $set: {
            departmentId: cseDeptId,
            programId: bcaFsdProgramId,
            academicTermId: term._id,
            departmentCode: 'CSE',
            departmentName: 'Computer Science & Engineering',
            classId: 'BCA-FSD-S4-A',
            semester: 4,
            program: 'BCA-FSD',
            academicYear: '2026-27',
            admissionBatch: '2025-2028',
            mentorName: cseFac1Name,
            status: 'active',
          },
        },
      );
    } else {
      await StudentProfile.create({
        studentId: devSid,
        userId: devUser._id,
        rollNumber: devSid,
        fullName: devUser.displayName || 'Dev',
        departmentId: cseDeptId,
        programId: bcaFsdProgramId,
        academicTermId: term._id,
        departmentCode: 'CSE',
        departmentName: 'Computer Science & Engineering',
        classId: 'BCA-FSD-S4-A',
        semester: 4,
        academicYear: '2026-27',
        admissionBatch: '2025-2028',
        program: 'BCA-FSD',
        mentorName: cseFac1Name,
        collegeEmail: `${devSid.toLowerCase()}@dpgcollege.edu.in`,
        status: 'active',
      });
    }
    for (const pc of bcaFsdCourseIds) {
      await StudentEnrollment.updateOne(
        { studentId: devSid, courseOfferingId: pc._id },
        {
          $setOnInsert: {
            studentId: devSid,
            departmentId: cseDeptId,
            courseOfferingId: pc._id,
            courseCode: pc.code,
            semester: pc.semester,
            status: 'enrolled',
          },
        },
        { upsert: true },
      );
      await AttendanceRecord.updateOne(
        { studentId: devSid, courseOfferingId: pc._id },
        {
          $setOnInsert: {
            studentId: devSid,
            departmentId: cseDeptId,
            courseOfferingId: pc._id,
            courseCode: pc.code,
            courseTitle: pc.title,
            semester: pc.semester,
            academicYear: '2026-27',
            attendedClasses: 30,
            totalClasses: 35,
            monthlyLogs: [],
          },
        },
        { upsert: true },
      );
    }
  }

  // 9. Finance Structures & Invoices (Paid, Overdue, Due Soon).
  await FinanceStructure.create({
    code: 'SEM4-TUITION',
    title: 'Even Semester Tuition & Lab Fee (2026-27)',
    semester: 4,
    grossPaise: 4500000,
    dueDate: '2027-01-15',
    createdBy: financeUser.loginId,
  });

  const dueSoonStr = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
  const overdueStr = new Date(Date.now() - 12 * 86400000).toISOString().slice(0, 10);
  for (let i = 0; i < Math.min(20, studentRowsForCrossModule.length); i += 1) {
    const stu = studentRowsForCrossModule[i];
    const mode = i % 3; // 0=paid, 1=overdue, 2=due-soon
    await FinanceInvoice.create({
      invoiceNo: `INV-2027-${String(i + 1).padStart(4, '0')}`,
      studentId: stu.studentId,
      code: 'SEM4-TUITION',
      title: `${stu.programCode} Semester Fee`,
      semester: stu.semester,
      dueDate: mode === 1 ? overdueStr : mode === 2 ? dueSoonStr : '2027-01-15',
      grossPaise: 4500000,
      scholarshipPaise: i % 5 === 0 ? 500000 : 0,
      scholarship: i % 5 === 0 ? 'Merit Scholarship' : '',
      createdBy: financeUser.loginId,
      receipts:
        mode === 0
          ? [{ receiptNo: `RCPT-2027-${String(i + 1).padStart(4, '0')}`, issuedAt: '2027-01-01', amountPaise: i % 5 === 0 ? 4000000 : 4500000, mode: 'UPI', remarks: 'Paid online', recordedBy: financeUser.loginId }]
          : [],
    });
  }

  // 10. Examination, ExamSubjects, Timetable, Registrations & Admit Cards.
  const exam = await Examination.create({
    examCode: 'ENDTERM-MAY-2027',
    title: 'End-Semester Examination — May 2027',
    academicYear: '2026-27',
    semester: 4,
    departmentId: cseDeptId,
    examType: 'END_TERM',
    startDate: new Date('2027-05-10T00:00:00.000Z'),
    endDate: new Date('2027-05-24T00:00:00.000Z'),
    durationMinutes: 180,
    instructions: 'Carry college ID card and printed Admit Card to the exam hall.',
    expectedResultDate: new Date('2027-06-15T00:00:00.000Z'),
    resultAnnouncementNote: 'Tentative university result publication date.',
    status: 'SCHEDULED',
    createdBy: examAdminUser._id,
  });

  const examSubjectDocs: Array<{ _id: Types.ObjectId; subjectCode: string; title: string }> = [];
  for (let i = 0; i < bcaFsdCourseIds.length; i += 1) {
    const c = bcaFsdCourseIds[i];
    const es = await ExamSubject.create({
      subjectCode: c.code,
      title: c.title,
      departmentId: cseDeptId,
      courseOfferingId: c._id,
      semester: c.semester,
      credits: 4,
      maxInternalMarks: 30,
      maxExternalMarks: 70,
      maxPracticalMarks: 0,
      passingPercentage: 40,
      hasPractical: false,
    });
    examSubjectDocs.push({ _id: es._id, subjectCode: c.code, title: c.title });
    await ExamTimetable.create({
      examinationId: exam._id,
      subjectId: es._id,
      subjectCode: c.code,
      subjectTitle: c.title,
      departmentId: cseDeptId,
      semester: c.semester,
      examDate: new Date(`2027-05-${10 + i * 2}T00:00:00.000Z`),
      startTime: '10:00',
      endTime: '13:00',
      durationMinutes: 180,
      roomNumber: 'A-204',
      seatCapacity: 60,
      invigilatorName: cseFac1Name,
      isPublished: true,
      publishedAt: new Date(),
      publishedBy: examAdminUser._id,
    });
  }
  await Examination.updateOne({ _id: exam._id }, { $set: { subjectIds: examSubjectDocs.map((s) => s._id) } });

  const bcaStudents = studentRowsForCrossModule.filter((s) => s.programCode === 'BCA-FSD');
  for (let i = 0; i < bcaStudents.length; i += 1) {
    const stu = bcaStudents[i];
    const reg = await ExamRegistration.create({
      examinationId: exam._id,
      studentId: stu.studentId,
      rollNumber: stu.rollNumber,
      studentName: stu.fullName,
      departmentId: cseDeptId,
      classId: stu.classId,
      semester: stu.semester,
      subjectIds: examSubjectDocs.map((s) => s._id),
      eligibilityStatus: 'ELIGIBLE',
      registrationStatus: 'REGISTERED',
      registeredBy: examAdminUser._id,
    });
    await AdmitCard.create({
      admitCardNumber: `ADM-2027-${String(i + 1).padStart(4, '0')}`,
      examinationId: exam._id,
      registrationId: reg._id,
      studentId: stu.studentId,
      rollNumber: stu.rollNumber,
      studentName: stu.fullName,
      departmentId: cseDeptId,
      departmentName: 'Computer Science & Engineering',
      classId: stu.classId,
      semester: stu.semester,
      examCenter: 'Main Examination Block A',
      entries: examSubjectDocs.map((s, si) => ({
        subjectCode: s.subjectCode,
        subjectTitle: s.title,
        examDate: new Date(`2027-05-${10 + si * 2}T00:00:00.000Z`),
        startTime: '10:00',
        endTime: '13:00',
        roomNumber: 'A-204',
        seatLabel: `Row 1 • Seat A${i + 1}`,
      })),
      status: 'ISSUED',
      issuedBy: examAdminUser._id,
    });
  }

  // 11. Library Books & Sample Issues (active + overdue).
  const bookSeed = [
    { dept: 'CSE', code: 'LIB-CSE-001', title: 'Designing Data-Intensive Applications', author: 'Martin Kleppmann', cat: 'Systems', copies: 10 },
    { dept: 'CSE', code: 'LIB-CSE-002', title: 'Clean Architecture', author: 'Robert C. Martin', cat: 'Software', copies: 8 },
    { dept: 'MED', code: 'LIB-MED-001', title: 'Essentials of Medical Pharmacology', author: 'K. D. Tripathi', cat: 'Pharmacology', copies: 12 },
    { dept: 'LAW', code: 'LIB-LAW-001', title: 'Indian Constitutional Law', author: 'M. P. Jain', cat: 'Constitution', copies: 10 },
    { dept: 'POLY', code: 'LIB-PLY-001', title: 'Manufacturing Technology', author: 'P. N. Rao', cat: 'Mechanical', copies: 8 },
    { dept: 'VFX', code: 'LIB-VFX-001', title: 'The Art and Science of Digital Compositing', author: 'Ron Brinkmann', cat: 'VFX', copies: 6 },
    { dept: 'MGMT', code: 'LIB-MGT-001', title: 'Financial Management', author: 'I. M. Pandey', cat: 'Finance', copies: 10 },
  ];
  for (let i = 0; i < bookSeed.length; i += 1) {
    const b = bookSeed[i];
    const deptId = deptByCode.get(b.dept)!;
    const book = await LibraryBook.create({
      departmentId: deptId,
      accessionCode: b.code,
      title: b.title,
      author: b.author,
      category: b.cat,
      totalCopies: b.copies,
      availableCopies: i < 2 ? b.copies - 1 : b.copies,
      status: 'active',
      createdBy: librarianUser._id,
      updatedBy: librarianUser._id,
    });
    if (i < 2 && studentRowsForCrossModule[i]) {
      const stu = studentRowsForCrossModule[i];
      const overdue = i === 1;
      await BookIssue.create({
        issueCode: `ISS-2027-00${i + 1}`,
        departmentId: deptId,
        bookId: book._id,
        borrowerUserId: stu.userId,
        borrowerLoginId: stu.studentId,
        borrowerStudentId: stu.studentId,
        borrowerDepartmentId: stu.deptId,
        issuedByUserId: librarianUser._id,
        issuedAt: new Date(Date.now() - (overdue ? 22 : 4) * 86400000),
        dueAt: new Date(Date.now() + (overdue ? -8 : 10) * 86400000),
        status: 'issued',
        overdueDays: overdue ? 8 : 0,
        fineAmount: overdue ? 40 : 0,
        fineStatus: overdue ? 'pending' : 'none',
      });
    }
  }

  // 12. Communication Broadcasts (2 approved + 1 PENDING_HOD) & 1 pending ProfileChangeRequest.
  await StudentAnnouncement.insertMany([
    {
      title: 'Even Semester 2026-27 Classes Commenced',
      message: 'All departments have published their updated weekly timetables. Please check Attendance & Schedule on your dashboard.',
      category: 'academic',
      tone: 'info',
      audienceScope: 'all',
    },
    {
      title: 'End-Semester Examination Datesheet Announced',
      message: 'End-Semester Examinations begin on 10 May 2027. Expected result date is 15 June 2027.',
      category: 'exam',
      tone: 'info',
      audienceScope: 'all',
    },
  ]);

  if (cseHodId && cseFac1Id) {
    await CommBroadcast.insertMany([
      {
        broadcastCode: 'BRD-2027-001',
        refNumber: 'CAMPUS/CSE/2027/001',
        formatMode: 'FORMAL',
        title: 'Welcome to Even Semester 2026-27',
        body: 'All students are advised to maintain 75% attendance across lectures and practical labs.',
        category: 'GENERAL_NOTICE',
        priority: 'NORMAL',
        status: 'APPROVED',
        departmentId: cseDeptId,
        targetAudience: 'ALL_DEPT',
        createdById: cseHodId,
        createdByName: 'Dr. Rajesh Sharma',
        createdByRole: 'HOD',
        reviewedById: cseHodId,
        reviewedByName: 'Dr. Rajesh Sharma',
        publishedAt: new Date(),
      },
      {
        broadcastCode: 'BRD-2027-002',
        refNumber: 'CAMPUS/EXAM/2027/001',
        formatMode: 'FORMAL',
        title: 'End-Semester Examination Schedule — May 2027',
        body: 'Final theory examinations start from 10 May 2027. Admit cards are available in the Exam Cell portal.',
        category: 'DATESHEET',
        priority: 'HIGH',
        status: 'APPROVED',
        departmentId: cseDeptId,
        targetAudience: 'STUDENTS',
        createdById: examAdminUser._id,
        createdByName: 'Prof. Rekha Malhotra',
        createdByRole: 'EXAM_ADMIN',
        publishedAt: new Date(),
      },
      {
        broadcastCode: 'BRD-2027-003',
        refNumber: 'CAMPUS/CSE/2027/002',
        formatMode: 'FORMAL',
        title: 'Guest Lecture: Scalable Backend Engineering',
        body: 'Requesting HOD approval to invite all CSE semesters for Friday industry talk in Block A Seminar Hall.',
        category: 'GENERAL_NOTICE',
        priority: 'NORMAL',
        status: 'PENDING_HOD',
        departmentId: cseDeptId,
        targetAudience: 'ALL_DEPT',
        createdById: cseFac1Id,
        createdByName: cseFac1Name,
        createdByRole: 'FACULTY',
      },
    ]);
  }

  if (bcaStudents[0]) {
    await ProfileChangeRequest.create({
      studentId: bcaStudents[0].studentId,
      requestedPhone: '9811199887',
      requestedGuardianPhone: '9811177665',
      requestedCurrentAddress: 'Flat 304, Sector 56, Gurugram',
      reason: 'Shifted residence closer to campus.',
      status: 'pending',
    });
  }

  // 13. Print crisp summary & demo credentials table.
  console.log('\n=== SEED COMPLETE ===');
  console.log(`Departments: ${DEPARTMENTS.length}`);
  console.log(`Programs:    ${createdPrograms.length}`);
  console.log(`Courses:     ${createdCourses.length}`);
  console.log(`Students:    ${studentRowsForCrossModule.length} (+ preserved dev)`);
  console.log(`Parents:     ${parentGlobalIdx} (includes 1 cross-dept multi-child parent)`);
  console.log(`\nDemo Password for ALL newly seeded accounts: ${DEMO_PASSWORD}`);
  console.log('(ADMIN01 and student dev passwordHash values were NOT modified.)\n');
  console.log('Key Login IDs:');
  console.log('  Principal : PRIN-01');
  console.log('  Exam Cell : EXAM-01');
  console.log('  Finance   : FIN-01');
  console.log('  Library   : LIB-01');
  console.log('  CSE Dean  : DEAN-CSE-01 | HOD: HOD-CSE-01 | Mentor: MNT-CSE-01 | Faculty: FAC-CSE-01');
  console.log('  LAW Dean  : DEAN-LAW-01 | HOD: HOD-LAW-01');
  console.log('  MED Dean  : DEAN-MED-01 | HOD: HOD-MED-01');
  console.log('  Student   : 25BCAFSD001 (Parent: PAR-25BCAFSD001)');

  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error('Seed failed:', err);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
