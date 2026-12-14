import { useState } from 'react';
import type { ScorecardMonth } from '@app/shared-types';
import { useCalibrationScorecard } from '@/hooks/useCalibration';
import { monthAgreement, monthLabel } from '@/lib/calibration';
import { Card, CardHead, Cell, DataStreamInterrupted, Numeral, Pill, Row, SkelRows, Stack, StatTile } from '../primitives';

export function CalibrationPanel() {
  const scorecard = useCalibrationScorecard(180);
  if (scorecard.isError) {
    return <DataStreamInterrupted code="SCORECARD_FAILED" node="api · /v1/review/scorecard" onRetry={() => void scorecard.refetch()} />;
  }
  if (scorecard.isLoading) return <Card><SkelRows rows={5} h={20} /></Card>;
  const data = scorecard.data;
  if (!data?.months.length) {
    return (
      <Card>
        <CardHead label="No reviewed decisions yet" />
        <p className="pg-body-sm">Closed decisions you review contribute to this scorecard.</p>
      </Card>
    );
  }

  return (
    <div className="pg-grid pg-fade-up">
      <MonthlyCalibration months={data.months} />
      <Cell span={4}>
        <StatTile label="Overall agreement" value={data.totalScored === 0 ? '—' : `${Math.round(data.agreementPct)}%`} caption={`${data.windowDays}-day window`} />
      </Cell>
      <Cell span={4}>
        <StatTile label="Overrides" value={String(data.overrides.count)} caption="You disagreed with the loop" />
      </Cell>
      <Cell span={4}>
        <StatTile
          label="You were right"
          value={data.overrides.count ? `${Math.round(data.overrides.operatorWinRatePct)}%` : '—'}
          caption={`${data.overrides.operatorWins} operator · ${data.overrides.reflectionWins} reflection`}
        />
      </Cell>
    </div>
  );
}

function MonthlyCalibration({ months }: { months: ScorecardMonth[] }) {
  const [selected, setSelected] = useState<string | null>(null);
  const month = months.find((candidate) => candidate.month === selected) ?? months.at(-1);
  if (!month) return null;
  const agreement = monthAgreement(month);
  return (
    <>
      <Cell span={6}>
        <Card variant="hero" className="db-outcome-card db-outcome-card--calibration">
          <CardHead label="Monthly agreement" right={<Pill>{monthLabel(month.month, 'long')}</Pill>} />
          <Row style={{ justifyContent: 'space-between' }}>
            <Stack gap={5}>
              <Numeral size={28}>{month.totalReviewed} reviewed</Numeral>
              <span className="pg-caption">{agreement == null ? 'No agreement score' : 'Reviewed decisions'}</span>
            </Stack>
            <svg className="db-agreement-ring" width="84" height="84" viewBox="0 0 84 84" role="img" aria-label={agreement == null ? 'No agreement score' : `${Math.round(agreement)} percent agreement`}>
              <circle cx="42" cy="42" r="36" stroke="currentColor" strokeOpacity=".18" strokeWidth="6" fill="none" />
              {agreement != null && agreement > 0 ? (
                <circle key={month.month} className="db-agreement-arc" cx="42" cy="42" r="36" stroke="currentColor" strokeWidth="6" fill="none" strokeLinecap="round" pathLength="100" strokeDasharray="100" strokeDashoffset={100 - agreement} transform="rotate(-90 42 42)" />
              ) : null}
              <text x="42" y="42" dy=".35em" fill="currentColor" textAnchor="middle">{agreement == null ? '—' : `${Math.round(agreement)}%`}</text>
            </svg>
          </Row>
        </Card>
      </Cell>
      <Cell span={6}>
        <Card>
          <CardHead label="Agreement by month" />
          <div className="db-months" role="group" aria-label="Select a calibration month">
            {months.map((item) => {
              const value = monthAgreement(item);
              return (
                <button
                  key={item.month}
                  type="button"
                  aria-pressed={item.month === month.month}
                  aria-label={`${item.month}, ${value == null ? 'no score' : `${Math.round(value)} percent agreement`}, ${item.totalReviewed} reviewed`}
                  onClick={() => setSelected(item.month)}
                  className="db-month"
                >
                  <span>{value == null ? '—' : `${Math.round(value)}%`}</span>
                  <i style={{ height: Math.max(3, (value ?? 0) * 0.85) }} />
                  <span>{monthLabel(item.month, 'short')}</span>
                </button>
              );
            })}
          </div>
          <p className="pg-inset pg-body-sm">Agreement measures how often your assessment matched the Reflection agent’s.</p>
        </Card>
      </Cell>
    </>
  );
}
