import { useEffect, useState } from 'react';

import { useBrokerConnections, useSetAutoApproveConsent } from '@/hooks/useBrokerConnections';
import { useIsDemoSession } from '@/lib/demoSession';

import { IconSpark } from './icons';
import { Button, Row } from './primitives';

export function AutoApproveControl({ permissions = false }: { permissions?: boolean }) {
  const connections = useBrokerConnections();
  const setConsent = useSetAutoApproveConsent();
  const [confirming, setConfirming] = useState<string | null>(null);
  const isDemo = useIsDemoSession();

  // Paper-only is hard-coded server-side (plan §2, gate 2) — the active
  // paper Alpaca connection is the one thing this control can ever act on.
  const connection = (connections.data ?? []).find(
    (c) => c.broker === 'alpaca' && c.status === 'active' && !c.needsReconnect && c.isPaper,
  );
  const armed = connection?.autoApproveConsent === true;
  const busy = setConsent.isPending;

  const onClick = () => {
    if (!connection || isDemo || busy) return;
    if (armed) {
      setConsent.mutate({ connectionId: connection.id, enabled: false });
    } else {
      setConfirming(connection.id);
    }
  };

  return (
    <>
      <button
        type="button"
        className={`pg-pill pg-pill-btn${armed ? ' pg-pill--warn' : ''}`}
        onClick={onClick}
        disabled={!connection || busy || isDemo}
        role={permissions ? 'switch' : undefined}
        aria-checked={permissions ? armed : undefined}
        aria-pressed={permissions ? undefined : armed}
        aria-label={
          !connection
            ? 'Auto-approve unavailable — connect a broker first'
            : armed
              ? 'Auto-approve is on. The agent can open paper trades without approval, up to the daily cap. Click to turn off.'
              : 'Auto-approve is off. Every trade waits for approval. Click to turn on autonomous entries.'
        }
        title={!connection ? 'Connect a paper broker in Controls first' : undefined}
      >
        {permissions ? <span className="db-paper-switch" data-on={armed} aria-hidden><i /></span> : armed && !busy ? <IconSpark size={11} /> : null}
        {permissions ? (armed ? 'Auto consent on' : 'Ask first') : busy ? (armed ? 'TURNING OFF…' : 'ARMING…') : armed ? 'Auto · paper' : 'Ask first · paper'}
      </button>
      {permissions && busy ? <span role="status" className="pg-caption">Saving paper consent…</span> : null}
      {permissions && armed && setConsent.isSuccess && setConsent.variables?.enabled ? (
        <span role="status" className="pg-body-sm pg-bull pg-fade-up">✓ Paper consent saved</span>
      ) : null}
      {setConsent.isError ? <span className="pg-caption pg-bear">Failed — try again</span> : null}
      {confirming ? (
        <ConfirmAutoApproveOverlay
          onCancel={() => setConfirming(null)}
          onConfirm={() => {
            if (connection?.id === confirming && !armed && !isDemo && !busy) {
              setConsent.mutate({ connectionId: connection.id, enabled: true });
            }
            setConfirming(null);
          }}
        />
      ) : null}
    </>
  );
}

function ConfirmAutoApproveOverlay({
  onCancel,
  onConfirm,
}: {
  onCancel: () => void;
  onConfirm: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div
      role="presentation"
      // Only a click on the backdrop ITSELF cancels — a click that bubbles
      // up from the card inside (e.currentTarget) must not, so the dialog
      // content stays a plain non-interactive div with no onClick of its
      // own to suppress under jsx-a11y's click/keyboard rules.
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(0, 0, 0, 0.5)',
        padding: 20,
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="auto-approve-confirm-title"
        className="pg-card pg-fade-up"
        style={{ maxWidth: 440, gap: 16 }}
      >
        <Row gap={8}>
          <span style={{ color: 'var(--pg-warn)' }}>
            <IconSpark size={16} />
          </span>
          <h2 id="auto-approve-confirm-title" className="pg-h3">
            Turn on autonomous entries?
          </h2>
        </Row>
        <p className="pg-body-sm">
          The agent will open new paper-account positions on its own, with no approval click
          from you, up to the daily cap. Every auto-opened trade still passes the full risk
          gate and is logged as machine-approved, not yours.
        </p>
        <p className="pg-body-sm">
          This permission applies only to the connected Alpaca paper account and requires the server feature
          to be enabled. You can turn it off any time.
        </p>
        <Row style={{ justifyContent: 'flex-end' }} gap={10}>
          <Button kind="secondary" onClick={onCancel} ariaLabel="Cancel — keep auto-approve off">
            Not yet
          </Button>
          <Button kind="primary" onClick={onConfirm} ariaLabel="Confirm — turn on autonomous entries">
            Turn on
          </Button>
        </Row>
      </div>
    </div>
  );
}

