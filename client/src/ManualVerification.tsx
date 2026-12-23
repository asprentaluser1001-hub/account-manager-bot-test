import { useEffect, useState } from 'react';

export default function ManualVerification() {
  const [open, setOpen] = useState(false);
  return (
    <section className="mb-4 rounded-xl border border-slate-200 bg-white px-4 text-sm text-slate-800">
      <button type="button" aria-expanded={open} aria-controls="manual-verification"
        className="flex w-full items-center justify-between gap-2 py-3 text-left font-semibold"
        onClick={() => setOpen(!open)}>
        Manual verification <span aria-hidden="true">{open ? '−' : '+'}</span>
      </button>
      <div id="manual-verification" hidden={!open}>
        {open && <BrowserOptions />}
      </div>
    </section>
  );
}

function BrowserOptions() {
  const [viewer, setViewer] = useState<'checking' | 'available' | 'unavailable'>('checking');
  useEffect(() => {
    // Check the existing viewer page without starting a browser or sending account details.
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 5000);
    fetch('/admin-browser', { method: 'HEAD', cache: 'no-store', redirect: 'error', signal: controller.signal })
      .then(response => setViewer(response.ok && response.headers.get('content-type')?.includes('text/html')
        ? 'available' : 'unavailable'))
      .catch(() => setViewer('unavailable'))
      .finally(() => window.clearTimeout(timeout));
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, []);

  return (
    <div className="space-y-3 pb-4">
      <p>Complete any security check yourself in the browser you choose. Verification applies only to that session. It won’t pause, resume or approve a password reset.</p>
      <div role="status">
        {viewer === 'checking' && 'Checking VPS browser availability…'}
        {viewer === 'unavailable' && 'VPS viewer unavailable. You can still use this device.'}
        {viewer === 'available' && 'In the viewer, tap “Open VPS browser”. Close the remote browser when finished.'}
      </div>
      <div className="flex flex-wrap gap-2">
        {viewer === 'available' && (
          <a className="admin-secondary" href="/admin-browser" target="_blank" rel="noopener noreferrer">Open VPS viewer ↗</a>
        )}
        <a className="admin-secondary" href="https://flingster.com/" target="_blank" rel="noopener noreferrer">Open Flingster on this device ↗</a>
      </div>
      <p className="text-xs">If you changed the password, use “Lost password / stuck reset / remove ID” on the account card to save it. Scheduled resets can still run.</p>
    </div>
  );
}
