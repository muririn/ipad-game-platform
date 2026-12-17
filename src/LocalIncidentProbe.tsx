import { useState } from 'react';

export function LocalIncidentProbe() {
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  async function record() {
    setBusy(true);
    try {
      const response = await fetch('/api/dev/incidents', {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        credentials: 'omit', cache: 'no-store', redirect: 'error',
        signal: AbortSignal.timeout(5000),
        body: JSON.stringify({code: 'SAVE_CHECK_FAILED', severity: 'warning'}),
      });
      if (!response.ok) throw new Error('QA_INCIDENT_FAILED');
      const {groups, occurrences} = await response.json() as {groups: number; occurrences: number};
      setStatus(`障害グループ ${groups} 件、発生 ${occurrences} 回`);
    } catch { setStatus('合成障害を記録できませんでした。'); }
    finally { setBusy(false); }
  }
  return <section aria-label="ローカル障害集約の検査">
    <button type="button" disabled={busy} onClick={() => void record()}>合成の保存警告を記録</button>
    <p role="status">{status}</p>
  </section>;
}
