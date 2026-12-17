import { formatCurrencyInr, type SubjectAttendancePoint } from '../api';

/**
 * Purpose: Render a Swiss-style subject attendance bar chart with a 75% minimum threshold rule.
 * Inputs: subjects array of SubjectAttendancePoint.
 * Outputs: Accessible SVG bar graph or empty state.
 * Side Effects: None.
 */
export function AttendanceSubjectBarGraph({ subjects }: { subjects: SubjectAttendancePoint[] }) {
  if (subjects.length === 0) {
    return <div className="empty-state">No subject attendance data matches your filter.</div>;
  }

  const width = 560;
  const height = 228;
  const padLeft = 42;
  const padRight = 24;
  const padTop = 26;
  const padBottom = 44;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const slotW = plotW / subjects.length;
  const barW = Math.min(54, Math.max(24, slotW * 0.48));
  const y75 = padTop + ((100 - 75) / 100) * plotH;

  return (
    <div className="point-chart-wrap">
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" role="img" aria-label="Subject-wise attendance percentage bar graph">
        {[100, 75, 50, 25, 0].map((tick) => {
          const y = padTop + ((100 - tick) / 100) * plotH;
          const isThreshold = tick === 75;
          return (
            <g key={tick}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke={isThreshold ? '#B83232' : '#D9D8D2'}
                strokeDasharray={isThreshold ? '4 4' : undefined}
                strokeWidth={isThreshold ? 1.5 : 1}
              />
              <text x={padLeft - 8} y={y + 3} textAnchor="end" fontSize="10" fill={isThreshold ? '#B83232' : '#76756F'}>
                {tick}%
              </text>
            </g>
          );
        })}

        <text x={width - padRight} y={y75 - 5} textAnchor="end" fontSize="9" fill="#B83232" fontWeight="700">
          75% Min
        </text>

        {subjects.map((subj, idx) => {
          const clamped = Math.max(0, Math.min(100, subj.percentage));
          const barH = Math.max(4, (clamped / 100) * plotH);
          const centerX = padLeft + idx * slotW + slotW / 2;
          const barX = centerX - barW / 2;
          const barY = padTop + plotH - barH;
          const low = clamped < 75;
          const fill = low ? '#B83232' : '#171717';
          const bgFill = low ? '#F8ECEC' : '#EEEDE7';

          return (
            <g key={subj.courseCode}>
              <rect x={barX} y={padTop} width={barW} height={plotH} rx="1" fill={bgFill} />
              <rect x={barX} y={barY} width={barW} height={barH} rx="1" fill={fill} />
              <text x={centerX} y={barY - 6} textAnchor="middle" fontSize="10" fontWeight="700" fill={low ? '#B83232' : '#171717'}>
                {clamped}%
              </text>
              <text x={centerX} y={height - 22} textAnchor="middle" fontSize="10" fontWeight="700" fill="#171717">
                {subj.courseCode}
              </text>
              <text x={centerX} y={height - 9} textAnchor="middle" fontSize="9" fill="#76756F">
                {subj.attendedClasses}/{subj.totalClasses}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/**
 * Purpose: Render a restrained Swiss donut breakdown chart for billed, submitted, and due student fees.
 * Inputs: totalBilled, totalPaid, and totalDue numeric amounts in INR.
 * Outputs: SVG donut chart with tabular legend.
 * Side Effects: None.
 */
export function FeeDonutChart({
  totalBilled,
  totalPaid,
  totalDue,
}: {
  totalBilled: number;
  totalPaid: number;
  totalDue: number;
}) {
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const safeTotal = totalBilled > 0 ? totalBilled : totalPaid + totalDue;
  const paidRatio = safeTotal > 0 ? Math.min(1, totalPaid / safeTotal) : 0;
  const paidDash = paidRatio * circumference;
  const dueDash = circumference - paidDash;
  const paidPct = safeTotal > 0 ? Math.round(paidRatio * 100) : 0;

  return (
    <div className="donut-wrap">
      <svg width="144" height="144" viewBox="0 0 144 144" role="img" aria-label="Fee breakdown chart">
        <circle cx="72" cy="72" r={radius} fill="none" stroke="#EEEDE7" strokeWidth="14" />
        {safeTotal > 0 && (
          <>
            <circle
              cx="72"
              cy="72"
              r={radius}
              fill="none"
              stroke="#B83232"
              strokeWidth="14"
              strokeDasharray={`${dueDash} ${circumference}`}
              strokeDashoffset={-paidDash}
              transform="rotate(-90 72 72)"
            />
            <circle
              cx="72"
              cy="72"
              r={radius}
              fill="none"
              stroke="#171717"
              strokeWidth="14"
              strokeDasharray={`${paidDash} ${circumference}`}
              transform="rotate(-90 72 72)"
            />
          </>
        )}
        <text x="72" y="69" textAnchor="middle" fontSize="18" fontWeight="700" fill="#171717">
          {paidPct}%
        </text>
        <text x="72" y="86" textAnchor="middle" fontSize="10" fill="#76756F">
          Submitted
        </text>
      </svg>

      <div className="donut-legend">
        <div className="legend-row">
          <span><i className="legend-dot" style={{ background: '#52524E' }} />Total Fee</span>
          <strong>{formatCurrencyInr(totalBilled)}</strong>
        </div>
        <div className="legend-row">
          <span><i className="legend-dot" style={{ background: '#171717' }} />Submitted Fee</span>
          <strong style={{ color: 'var(--status-success)' }}>{formatCurrencyInr(totalPaid)}</strong>
        </div>
        <div className="legend-row">
          <span><i className="legend-dot" style={{ background: '#B83232' }} />Due Fee</span>
          <strong style={{ color: totalDue > 0 ? 'var(--accent-red)' : 'var(--status-success)' }}>{formatCurrencyInr(totalDue)}</strong>
        </div>
      </div>
    </div>
  );
}
