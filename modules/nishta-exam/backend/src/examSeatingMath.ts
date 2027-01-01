import { ExamError } from './examPolicy.js';

export type SeatingRoomInput = {
  roomNumber: string;
  rows: number;
  cols: number;
  seatsPerBench: number;
};

export type SeatingStudentInput = {
  studentId: string;
  rollNo: string;
  courseCode: string;
};

export type SeatingAllocationItem = {
  studentId: string;
  rollNo: string;
  courseCode: string;
  roomNumber: string;
  row: number;
  col: number;
  seatLabel: string;
};

/**
 * Purpose: Deterministically assign exam students to bench seats across rooms with optional subject-interleaving
 * (round-robin across course codes so adjacent seats carry different subjects to deter copying).
 * Inputs: student list, room configs, and interleaveBySubject flag.
 * Outputs: Exact SeatingAllocationItem[] array.
 * Side Effects: None (pure function). Throws ExamError(400) if total capacity < unique student count.
 */
export function generateSeatingAllocations(input: {
  students: SeatingStudentInput[];
  rooms: SeatingRoomInput[];
  interleaveBySubject?: boolean;
}): SeatingAllocationItem[] {
  const { students, rooms, interleaveBySubject = true } = input;

  // Deduplicate students by studentId before capacity and seat allocation.
  const seen = new Set<string>();
  const uniqueStudents = students.filter((s) => {
    const id = s.studentId.trim().toUpperCase();
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });

  const totalCapacity = rooms.reduce(
    (sum, r) => sum + Math.max(0, r.rows) * Math.max(0, r.cols) * Math.max(1, r.seatsPerBench),
    0,
  );
  if (totalCapacity < uniqueStudents.length) {
    throw new ExamError(
      400,
      `Insufficient seating capacity (${totalCapacity} seats for ${uniqueStudents.length} registered students). Add more rooms or benches.`,
    );
  }

  // Order students: subject-interleaved round-robin vs plain roll-order.
  let ordered: SeatingStudentInput[] = [];
  if (interleaveBySubject) {
    const byCourse = new Map<string, SeatingStudentInput[]>();
    for (const s of uniqueStudents) {
      const code = s.courseCode.trim().toUpperCase() || 'GEN';
      const list = byCourse.get(code) ?? [];
      list.push(s);
      byCourse.set(code, list);
    }
    const buckets = [...byCourse.values()].map((list) =>
      [...list].sort((a, b) => a.rollNo.localeCompare(b.rollNo)),
    );
    let idx = 0;
    let added = true;
    while (added) {
      added = false;
      for (const bucket of buckets) {
        if (idx < bucket.length) {
          ordered.push(bucket[idx]);
          added = true;
        }
      }
      idx += 1;
    }
  } else {
    ordered = [...uniqueStudents].sort((a, b) => a.rollNo.localeCompare(b.rollNo));
  }

  const allocations: SeatingAllocationItem[] = [];
  let cursor = 0;
  for (const room of rooms) {
    const cleanRoom = room.roomNumber.trim().toUpperCase();
    for (let row = 1; row <= room.rows && cursor < ordered.length; row += 1) {
      for (let col = 1; col <= room.cols && cursor < ordered.length; col += 1) {
        for (let seat = 1; seat <= room.seatsPerBench && cursor < ordered.length; seat += 1) {
          const st = ordered[cursor++];
          const colLetter = String.fromCharCode(64 + ((col - 1) % 26) + 1);
          const seatLabel = `${cleanRoom} • R${row} • ${colLetter}${seat}`;
          allocations.push({
            studentId: st.studentId.trim().toUpperCase(),
            rollNo: st.rollNo.trim().toUpperCase(),
            courseCode: st.courseCode.trim().toUpperCase() || 'GEN',
            roomNumber: cleanRoom,
            row,
            col,
            seatLabel,
          });
        }
      }
    }
  }

  return allocations;
}
