#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "${1:-/root/flingroulette-v4-prod}"
root=$PWD
test -s client/src/App.tsx && test -s client/dist/index.html && test -d client/node_modules || { echo 'Expected an installed FlingRoulette client.' >&2; exit 1; }
if grep -q '<ManualVerification' client/src/App.tsx && grep -q 'Manual verification' client/dist/assets/*.js; then echo 'Manual verification already installed.'; exit 0; fi
test ! -e client/src/ManualVerification.tsx || { echo 'Existing component found. Check installed files first.' >&2; exit 1; }
work=$(mktemp -d "$root/.manual-verification.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir "$work/client"
tar -C client --exclude=./dist --exclude=./node_modules --exclude=./.git -cf - . | tar -C "$work/client" -xf -
ln -s "$root/client/node_modules" "$work/client/node_modules"
cat > "$work/client.patch" <<'PATCH'
diff --git a/client/src/App.tsx b/client/src/App.tsx
index 926ebaa..69c576e 100644
--- a/client/src/App.tsx
+++ b/client/src/App.tsx
@@ -12,6 +12,7 @@ import Checkout from './Checkout';
 import OverviewPanel from './OverviewPanel';
 import BookingControls from './BookingControls';
 import AccountRecovery from './AccountRecovery';
+import ManualVerification from './ManualVerification';
 import V3Reports from './V3Reports';
 import ManualExtension from './ManualExtension';
 import { usePreviewMode } from './usePreviewMode';
@@ -643,6 +644,8 @@ function Dashboard({ token, onLogout }: { token: string; onLogout: () => void })
           </div>
         )}
 
+        <ManualVerification />
+
         {/* Add form */}
         {showAdd && (
           <div className="pearl-option-enter mb-5 p-4 bg-white rounded-2xl border border-slate-200 shadow-sm space-y-3">
diff --git a/client/src/ManualVerification.tsx b/client/src/ManualVerification.tsx
new file mode 100644
index 0000000..458173b
--- /dev/null
+++ b/client/src/ManualVerification.tsx
@@ -0,0 +1,53 @@
+import { useEffect, useState } from 'react';
+
+export default function ManualVerification() {
+  const [open, setOpen] = useState(false);
+  return (
+    <section className="mb-4 rounded-xl border border-slate-200 bg-white px-4 text-sm text-slate-800">
+      <button type="button" aria-expanded={open} aria-controls="manual-verification"
+        className="flex w-full items-center justify-between gap-2 py-3 text-left font-semibold"
+        onClick={() => setOpen(!open)}>
+        Manual verification <span aria-hidden="true">{open ? '−' : '+'}</span>
+      </button>
+      <div id="manual-verification" hidden={!open}>
+        {open && <BrowserOptions />}
+      </div>
+    </section>
+  );
+}
+
+function BrowserOptions() {
+  const [viewer, setViewer] = useState<'checking' | 'available' | 'unavailable'>('checking');
+  useEffect(() => {
+    // Check the existing viewer page without starting a browser or sending account details.
+    const controller = new AbortController();
+    const timeout = window.setTimeout(() => controller.abort(), 5000);
+    fetch('/admin-browser', { method: 'HEAD', cache: 'no-store', redirect: 'error', signal: controller.signal })
+      .then(response => setViewer(response.ok && response.headers.get('content-type')?.includes('text/html')
+        ? 'available' : 'unavailable'))
+      .catch(() => setViewer('unavailable'))
+      .finally(() => window.clearTimeout(timeout));
+    return () => {
+      window.clearTimeout(timeout);
+      controller.abort();
+    };
+  }, []);
+
+  return (
+    <div className="space-y-3 pb-4">
+      <p>Complete any security check yourself in the browser you choose. Verification applies only to that session. It won’t pause, resume or approve a password reset.</p>
+      <div role="status">
+        {viewer === 'checking' && 'Checking VPS browser availability…'}
+        {viewer === 'unavailable' && 'VPS viewer unavailable. You can still use this device.'}
+        {viewer === 'available' && 'In the viewer, tap “Open VPS browser”. Close the remote browser when finished.'}
+      </div>
+      <div className="flex flex-wrap gap-2">
+        {viewer === 'available' && (
+          <a className="admin-secondary" href="/admin-browser" target="_blank" rel="noopener noreferrer">Open VPS viewer ↗</a>
+        )}
+        <a className="admin-secondary" href="https://flingster.com/" target="_blank" rel="noopener noreferrer">Open Flingster on this device ↗</a>
+      </div>
+      <p className="text-xs">If you changed the password, use “Lost password / stuck reset / remove ID” on the account card to save it. Scheduled resets can still run.</p>
+    </div>
+  );
+}
PATCH
(
 cd "$work"
 export GIT_CEILING_DIRECTORIES="$root"
 cp client/src/App.tsx original.tsx
 git apply --no-index --check client.patch
 git apply --no-index client.patch
 test -s client/src/ManualVerification.tsx
 cd client
 npm run build
 grep -q 'Manual verification' dist/assets/*.js
)
cmp "$work/original.tsx" client/src/App.tsx
git apply --no-index --check "$work/client.patch"
backup=$(mktemp -d "$root/.before-manual-verification.XXXXXXXX")
cp -p client/src/App.tsx client/dist/index.html "$backup/"
echo "Backup: $backup"
rollback(){
 trap - ERR INT TERM
 cp -p "$backup/App.tsx" client/src/App.tsx
 cp -p "$backup/index.html" client/dist/index.html
 rm -f client/src/ManualVerification.tsx
 echo 'Restored the previous dashboard.' >&2
 exit 1
}
trap rollback ERR INT TERM
for asset in "$work"/client/dist/assets/*; do
 dest=client/dist/assets/${asset##*/}
 if [[ -e $dest ]]; then cmp "$asset" "$dest"; else install -m 644 "$asset" "$dest"; fi
done
install -m 644 "$work/client/src/ManualVerification.tsx" client/src/ManualVerification.tsx
install -m 644 "$work/client/src/App.tsx" client/src/App.tsx
install -m 644 "$work/client/dist/index.html" "$work/new-index"
mv "$work/new-index" client/dist/index.html
cmp "$work/client/dist/index.html" client/dist/index.html
trap - ERR INT TERM
echo 'Installed. Refresh Accounts and open Manual verification.'
