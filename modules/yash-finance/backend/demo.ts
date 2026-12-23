import mongoose from 'mongoose';
import { Invoice, Structure } from '../database/models.js';

// Standalone synthetic data only. Never use the application's database URI.
const port = process.env.FINANCE_TEST_MONGO_PORT ?? '27017';
if (!/^\d{1,5}$/.test(port) || process.env.NODE_ENV === 'production') throw new Error('Local demo only');
await mongoose.connect('mongodb://127.0.0.1:' + port + '/finance_demo', { serverSelectionTimeoutMS: 5000 });
try {
  for (const [code, title, grossPaise, scholarshipPaise, collected] of [
    ['DEMO-TUITION', 'Semester tuition', 4950000, 500000, 3000000],
    ['DEMO-LAB', 'Laboratory fee', 320000, 0, 320000],
    ['DEMO-HOSTEL', 'Hostel and mess', 1500000, 0, 0],
  ] as const) {
    const structure = { code, title, semester: 5, dueDate: '2027-01-15', grossPaise, createdBy: 'demo' };
    await Structure.updateOne({ code }, { $setOnInsert: structure }, { upsert: true });
    const invoiceNo = 'FIN-' + code;
    await Invoice.updateOne({ invoiceNo }, { $setOnInsert: {
      ...structure, invoiceNo, studentId: 'STU-2024-001', scholarshipPaise,
      scholarship: scholarshipPaise ? 'Merit award' : undefined,
      receipts: collected ? [{ receiptNo: 'RCPT-' + code, amountPaise: collected,
        issuedAt: '2026-12-15T08:30:00Z', mode: 'Synthetic', remarks: 'Demo only' }] : [],
    } }, { upsert: true });
  }
  console.log('Sample fees available in local finance_demo.');
} finally {
  await mongoose.disconnect();
}
