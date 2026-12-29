import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

/**
 * Purpose: Zero-dependency cross-module boundary guardrail enforcing that modules/, shared/, and apps/
 * never import migrated shared academic or student master models from dev-student or qr-attendance internals.
 * Inputs: Walks modules/, shared/, and apps/ (*.ts, *.tsx) excluding node_modules and dist.
 * Outputs: Prints violations and exits 1 if any forbidden import exists; exits 0 when clean.
 * Side Effects: Read-only filesystem scan.
 */
const rootDir = process.cwd();
const SCAN_DIRS = ['modules', 'shared', 'apps'];
const FORBIDDEN_PATTERNS = [
  {
    regex: /dev-student\/database\/models\/(?:CourseOffering|TimetableSlot|AcademicHoliday|StudentProfile|StudentEnrollment|AttendanceRecord)(?:\.js|\.ts)?['"]/,
    message: 'Import from shared/academics-core/index.js instead of deprecated dev-student master model paths.',
    skipPrefixes: ['modules/dev-student/'],
  },
  {
    regex: /qr-attendance\/database\/models\/CampusBuilding(?:\.js|\.ts)?['"]/,
    message: 'Import CampusBuilding from shared/academics-core/index.js instead of qr-attendance internals.',
    skipPrefixes: ['modules/qr-attendance/'],
  },
];

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist') continue;
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      walk(full, out);
    } else if (/\.(ts|tsx)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

const files = [];
for (const dirName of SCAN_DIRS) {
  walk(path.join(rootDir, dirName), files);
}

const violations = [];
for (const file of files) {
  const rel = path.relative(rootDir, file).replaceAll('\\', '/');
  const src = readFileSync(file, 'utf8');
  for (const rule of FORBIDDEN_PATTERNS) {
    if (rule.skipPrefixes.some((prefix) => rel.startsWith(prefix))) continue;
    if (rule.regex.test(src)) {
      violations.push(`${rel}: ${rule.message}`);
    }
  }
}

if (violations.length > 0) {
  console.error('Module boundary violations detected:\n' + violations.map((v) => `  - ${v}`).join('\n'));
  process.exit(1);
}
console.log(`Module boundary check passed (${files.length} files scanned across modules/shared/apps, 0 violations).`);
