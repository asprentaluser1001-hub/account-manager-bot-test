#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
live=/root/flingroulette-v4-prod
unit=account-manager-test.service


check_service(){
  local pid
  pid=$(systemctl show -p MainPID --value "$unit")
  [[ "$pid" -gt 1 && $(readlink -f "/proc/$pid/cwd") == "$live/server" ]] || { echo 'Service mismatch. Stopping.'; exit 1; }
  ss -ltnp 'sport = :4000' | grep -F "pid=$pid," >/dev/null
  curl -fsS --max-time 5 http://127.0.0.1:4000/api/health | grep -F '"ok":true' >/dev/null
}
check_service
work=$(mktemp -d /root/glass.XXXXXXXX)
echo "Workspace: $work"
trap 'echo "Check failed at line $LINENO. Staging stopped."' ERR
echo 'Unpacking verified local changes'
cat > "$work/change.diff" <<'GLASS_PATCH'
diff --git a/client/public/backgrounds/sapphire.svg b/client/public/backgrounds/sapphire.svg
new file mode 100644
index 0000000..b8d5cc2
--- /dev/null
+++ b/client/public/backgrounds/sapphire.svg
@@ -0,0 +1,14 @@
+<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 960" preserveAspectRatio="xMidYMid slice">
+ <defs>
+  <linearGradient id="sky" x2=".4" y2="1"><stop stop-color="#fafbff"/><stop offset=".65" stop-color="#ccdafa"/><stop offset="1" stop-color="#9fbefa"/></linearGradient>
+  <linearGradient id="silk" x1="0" y1="0" x2=".23" y2="1">
+   <stop stop-color="#4a73ec"/><stop offset=".41" stop-color="#c3ceff"/><stop offset=".55" stop-color="#ffffff"/><stop offset=".62" stop-color="#95bcff"/><stop offset=".7" stop-color="#d6d0ff"/><stop offset=".77" stop-color="#477ef3"/><stop offset=".85" stop-color="#edfaff"/><stop offset="1" stop-color="#1740c8"/>
+  </linearGradient>
+  <path id="ribbon" d="M-160 870 C70 362 350 1050 570 165 Q530 764 314 763 C125 762 40 610 -160 870Z" fill="url(#silk)" stroke="white" stroke-width="2"/>
+ </defs>
+ <rect width="480" height="960" fill="url(#sky)"/>
+ <use href="#ribbon" opacity=".43" transform="translate(-48 -95)"/>
+ <use href="#ribbon" transform="translate(-28 0)"/>
+ <use href="#ribbon" opacity=".88" transform="translate(0 125)"/>
+ <use href="#ribbon" opacity=".77" transform="translate(-60 230)"/>
+</svg>
diff --git a/client/src/App.tsx b/client/src/App.tsx
index 926ebaa..1bcfb7d 100644
--- a/client/src/App.tsx
+++ b/client/src/App.tsx
@@ -1 +1,2 @@
+import GlassEditor, {useSharedGlass} from './Glass';
 import {Accordion,AccordionGroup} from './Accordion';
@@ -108,2 +109,3 @@ const ICONS = {
 function Login({ onLogin }: { onLogin: (token: string) => void }) {
+  const sharedGlass = useSharedGlass();
   const [password, setPassword] = useState('');
@@ -133,3 +135,3 @@ function Login({ onLogin }: { onLogin: (token: string) => void }) {
   return (
-    <div className="v3-shell v4-shell v6-shell v3-login min-h-screen flex items-center justify-center p-5 bg-slate-50">
+    <div {...sharedGlass} className="v3-shell v4-shell v6-shell v3-login min-h-screen flex items-center justify-center p-5 bg-slate-50">
       <form onSubmit={submit} className="v3-glass w-full max-w-sm bg-white rounded-2xl border border-slate-200 shadow-sm p-7">
@@ -322,2 +324,3 @@ function AutoResetPicker({
 function Dashboard({ token, onLogout }: { token: string; onLogout: () => void }) {
+  const sharedGlass = useSharedGlass();
   const requestedTab=new URLSearchParams(window.location.search).get('tab');
@@ -583,3 +586,3 @@ function Dashboard({ token, onLogout }: { token: string; onLogout: () => void })
   return (
-    <div className="v3-shell v4-shell v6-shell min-h-screen bg-slate-50">
+    <div {...sharedGlass} className="v3-shell v4-shell v6-shell min-h-screen bg-slate-50">
       {/* Header */}
@@ -613,2 +616,3 @@ function Dashboard({ token, onLogout }: { token: string; onLogout: () => void })
             </Accordion>
+            <Accordion title="Shared glass" description="One design for admin and Mini App"><GlassEditor token={token} /></Accordion>
             <Accordion title="Wallpaper" description="Upload a wallpaper or restore Pearl"><AppearanceSettings token={token} mode="wallpaper" /></Accordion>
diff --git a/client/src/Glass.tsx b/client/src/Glass.tsx
new file mode 100644
index 0000000..e048507
--- /dev/null
+++ b/client/src/Glass.tsx
@@ -0,0 +1,152 @@
+import {useEffect,useState,type CSSProperties} from 'react';
+
+const endpoint='/api/appearance/glass';
+const defaults={mode:'auto',accent:'#065cf9',zoom:100,x:50,y:50,blur:0,brightness:100,transparency:38};
+type Settings=typeof defaults;
+type Saved={revision:string;settings:Settings|null;image:string|null};
+const ranges=[
+  ['blur','Blur',0,24,'px'],['brightness','Brightness',0,100,'%'],
+  ['transparency','Glass transparency',0,65,'%'],['zoom','Zoom',100,220,'%'],
+  ['x','Horizontal position',0,100,'%'],['y','Vertical position',0,100,'%']
+] as const;
+
+function glass(settings:Settings|null,image:string|null){
+  if(!settings)return {};
+  const {mode,accent,zoom,x,y,blur,brightness,transparency}=settings;
+  const safe=image && (/^\/api\/appearance\/glass\/image\?v=[a-f0-9-]+$/.test(image)||image.startsWith('data:image/jpeg;base64,'));
+  // Choose readable button text even for very light custom accents.
+  const luminance=[1,3,5].reduce((sum,i,k)=>{
+    const c=(parseInt(accent.slice(i,i+2),16)*.8+[0,36,139][k]*.2)/255;
+    return sum+[.2126,.7152,.0722][k]*(c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
+  },0);
+  const style={
+    '--on-button':luminance>.17?'#000':'#fff',
+    '--wall':safe?'url("'+image+'")':'url("/backgrounds/sapphire.svg")',
+    '--zoom':zoom/100,'--x':x+'%','--y':y+'%','--blur':blur+'px',
+    '--light':brightness+'%','--surface':(100-transparency)+'%','--tone':accent
+  } as CSSProperties;
+  return {'data-glass':mode,style};
+}
+
+export function useSharedGlass(){
+  const [saved,setSaved]=useState<Saved|null>(null);
+  useEffect(()=>{
+    const controller=new AbortController();
+    let pending=false, generation=0;
+    function published(event:Event){
+      generation++;
+      setSaved((event as CustomEvent<Saved>).detail);
+    }
+    window.addEventListener('glass-published',published);
+    async function refresh(){
+      if(document.hidden||pending)return;
+      pending=true;
+      const start=generation;
+      try{
+        const r=await fetch(endpoint,{cache:'no-store',signal:controller.signal});
+        if(r.ok){
+          const next=await r.json();
+          if(start===generation)setSaved(old=>old?.revision===next.revision?old:next);
+        }
+      }catch{/* Keep the previous theme if offline. */}
+      finally{pending=false;}
+    }
+    void refresh();
+    const id=setInterval(refresh,30000);
+    document.addEventListener('visibilitychange',refresh);
+    return ()=>{window.removeEventListener('glass-published',published);controller.abort();clearInterval(id);document.removeEventListener('visibilitychange',refresh);};
+  },[]);
+  return glass(saved?.settings??null,saved?.image??null);
+}
+
+async function prepare(file:File){
+  if(file.size>3*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type))
+    throw Error('Choose a JPEG, PNG or WebP under 3 MB.');
+  const img=new Image(),src=URL.createObjectURL(file);
+  try{
+    img.src=src;
+    await img.decode();
+    const scale=Math.min(1,1920/Math.max(img.naturalWidth,img.naturalHeight));
+    const canvas=document.createElement('canvas');
+    canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));
+    canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
+    const ctx=canvas.getContext('2d')!;
+    ctx.fillStyle='#eaf1ff';
+    ctx.fillRect(0,0,canvas.width,canvas.height);
+    ctx.drawImage(img,0,0,canvas.width,canvas.height);
+    // Re-encode pixels only. Never publish the original file or camera metadata.
+    const result=canvas.toDataURL('image/jpeg',.86);
+    if(!result.startsWith('data:image/jpeg;')||result.length>2796200)throw Error('Try a smaller wallpaper.');
+    return result;
+  }finally{URL.revokeObjectURL(src);}
+}
+
+export default function GlassEditor({token}:{token:string}){
+  const [saved,setSaved]=useState<Saved|null>(null);
+  const [draft,setDraft]=useState(defaults);
+  const [image,setImage]=useState<string|null>(null);
+  const [busy,setBusy]=useState(false),[note,setNote]=useState('');
+  function restore(value:Saved){
+    setSaved(value);setDraft(value.settings??defaults);setImage(value.image);
+  }
+  useEffect(()=>{
+    const controller=new AbortController();
+    fetch(endpoint,{cache:'no-store',signal:controller.signal}).then(async r=>{
+      if(!r.ok)throw Error();
+      const value=await r.json();
+      if(!controller.signal.aborted)restore(value);
+    }).catch(()=>{if(!controller.signal.aborted)setNote('Unable to load shared glass settings. Reload to retry.');});
+    return ()=>controller.abort();
+  },[]);
+  async function choose(file:File){
+    setBusy(true);setNote('');
+    try{setImage(await prepare(file));}
+    catch(e){setNote(e instanceof Error?e.message:'Unable to open image.');}
+    finally{setBusy(false);}
+  }
+  async function publish(reset=false){
+    if(!saved||busy)return;
+    if(reset&&!window.confirm('Remove glass and its wallpaper from both pages? Both will return to the original appearance.'))return;
+    setBusy(true);setNote('');
+    try{
+      const r=await fetch(endpoint,{method:'PUT',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
+        body:JSON.stringify({revision:saved.revision,settings:reset?null:draft,image:reset?null:image===saved.image?'keep':image})});
+      if(!r.ok)throw Error((await r.json().catch(()=>null))?.error||'Could not publish. Check the image size and try again.');
+      const next=await r.json();
+      restore(next);
+      window.dispatchEvent(new CustomEvent('glass-published',{detail:next}));
+      setNote(reset?'Shared appearance restored.':'Published. Open pages refresh within 30 seconds.');
+    }catch(e){setNote(e instanceof Error?e.message:'Could not publish.');}
+    finally{setBusy(false);}
+  }
+  return <div className="v7-appearance-settings">
+    <p>Admin and Mini App · {saved?.settings?'Glass active':'Shared appearance active'}. Published images are public. Use a photo without private details.</p>
+    {saved&&<fieldset disabled={busy} className="glass-editor">
+      <div className="glass-demo" {...glass(draft,image)} aria-label="Shared glass preview">
+        <div className="mini-feature"><strong>Current booking</strong>
+          <div className="glass-ring" style={{'--left':'72%'} as CSSProperties}>42:18</div>
+          <span className="mini-primary">Book access</span>
+        </div>
+      </div>
+      <div className="glass-controls">
+        <label className="v7-upload-label">Choose wallpaper<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{
+          const file=e.target.files?.[0];e.target.value='';if(file)void choose(file);
+        }}/></label>
+        <button type="button" className="admin-secondary" onClick={()=>{setImage(null);setDraft(defaults);setNote('Sapphire preview. Publish to apply.');}}>Use Sapphire defaults</button>
+        <label>Theme<select value={draft.mode} onChange={e=>setDraft({...draft,mode:e.target.value})}>
+          <option value="auto">Automatic</option><option value="light">Light</option><option value="dark">Dark</option>
+        </select></label>
+        <label>Accent<input type="color" value={draft.accent} onChange={e=>setDraft({...draft,accent:e.target.value})}/></label>
+        {ranges.map(([key,label,min,max,unit])=><label key={key}>{label} <output>{draft[key]}{unit}</output>
+          <input aria-label={label} type="range" min={min} max={max} value={draft[key]} onChange={e=>setDraft({...draft,[key]:Number(e.target.value)})}/>
+        </label>)}
+      </div>
+      <div className="v7-setting-actions">
+        <button className="admin-primary" type="button" onClick={()=>void publish()}>Publish to both</button>
+        <button className="admin-secondary" type="button" onClick={()=>{restore(saved);setNote('Preview reset.');}}>Discard edits</button>
+        {saved.settings&&<button type="button" className="admin-secondary" onClick={()=>void publish(true)}>Restore shared appearance</button>}
+      </div>
+    </fieldset>}
+    <p role="status">{busy?'Working…':note}</p>
+  </div>;
+}
diff --git a/client/src/MiniApp.tsx b/client/src/MiniApp.tsx
index 88e711c..6b92d94 100644
--- a/client/src/MiniApp.tsx
+++ b/client/src/MiniApp.tsx
@@ -1 +1,2 @@
+import {useSharedGlass} from './Glass';
 import {useSlidingIndicator} from './useSlidingIndicator';
@@ -35,3 +36,4 @@ export default function MiniApp(){
  const active=data?.active,progress=active?.startsAt?Math.max(0,Math.min(100,100*(Date.parse(active.expiresAt)-now)/(Date.parse(active.expiresAt)-Date.parse(active.startsAt)||1))):0,hasBooking=!!data?.recent.length,plans=Object.entries(data?.prices||{}).sort(([a],[b])=>Number(a)-Number(b));
- return <div className="mini-shell"><div className="mini-inner">
+ const glass=useSharedGlass();
+ return <div className="mini-shell" {...glass}><div className="mini-inner">
   <header className="mini-top"><button aria-label="Close" onClick={()=>window.Telegram?.WebApp?.close()} className="mini-close">×</button><span className="mini-logo">F</span><div><strong>FlingRoulette</strong><small>Your bookings</small></div><span className="mini-top-dot" aria-hidden="true">•••</span></header>
@@ -43,3 +45,3 @@ export default function MiniApp(){
     <Availability available={data.available}/>{data.blocked&&<div className="mini-feature mini-support"><h2>Booking paused</h2><p>Your ID needs password recovery. You can book again after the admin approves you.</p>{data.supportUsername&&<a className="mini-extend" href={`https://t.me/${data.supportUsername}`}>Contact admin</a>}</div>}
-    {active?<article className="mini-feature"><div className="mini-feature-head"><h2>Current booking</h2><span className="mini-pill"><span/>Active</span></div><div className="mini-active"><div className="mini-clock" aria-hidden="true">◷</div><div><h3>{duration(active.hours)} access</h3><strong>{remaining(active.expiresAt,now)} left</strong><div className="mini-progress" role="progressbar" aria-label="Booking time remaining" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}><span style={{width:`${progress}%`}}/></div><p>Ends {date(active.expiresAt)} at {time(active.expiresAt)}</p></div></div>{active.credentials&&<div className="mini-credentials"><p><strong>ID / Login</strong><br/>{active.credentials.email}</p><p><strong>Password</strong><br/>{active.credentials.password}</p><p className="mini-hint">Booking {active.id} · Only you can view these credentials.</p></div>}{active.hours===0.5?<p className="mini-hint">30-minute bookings cannot be extended.</p>:active.status==='delivery_failed'?<p className="mini-hint">There is an access issue. Contact support before extending.</p>:<button className="mini-extend" disabled={busy||!active.extensionAllowed||Date.parse(active.expiresAt)<=now} onClick={requestExtension}>{active.extensionAllowed?(active.extensionPending?'Resume extension payment · ₹50':'◷  Extend +1 hour · ₹50'):active.extensionReason||'Extension unavailable'} <span>›</span></button>}</article>
+    {active?<article className="mini-feature"><div className="mini-feature-head"><h2>Current booking</h2><span className="mini-pill"><span/>Active</span></div><div className="mini-active">{glass.style?<div className="glass-ring" style={{["--left" as string]:progress+"%"}} aria-hidden="true"/>:<div className="mini-clock" aria-hidden="true">◷</div>}<div><h3>{duration(active.hours)} access</h3><strong>{remaining(active.expiresAt,now)} left</strong><div className="mini-progress" role="progressbar" aria-label="Booking time remaining" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}><span style={{width:`${progress}%`}}/></div><p>Ends {date(active.expiresAt)} at {time(active.expiresAt)}</p></div></div>{active.credentials&&<div className="mini-credentials"><p><strong>ID / Login</strong><br/>{active.credentials.email}</p><p><strong>Password</strong><br/>{active.credentials.password}</p><p className="mini-hint">Booking {active.id} · Only you can view these credentials.</p></div>}{active.hours===0.5?<p className="mini-hint">30-minute bookings cannot be extended.</p>:active.status==='delivery_failed'?<p className="mini-hint">There is an access issue. Contact support before extending.</p>:<button className="mini-extend" disabled={busy||!active.extensionAllowed||Date.parse(active.expiresAt)<=now} onClick={requestExtension}>{active.extensionAllowed?(active.extensionPending?'Resume extension payment · ₹50':'◷  Extend +1 hour · ₹50'):active.extensionReason||'Extension unavailable'} <span>›</span></button>}</article>
     :<article className="mini-feature mini-empty"><h2>Ready when you are</h2><p>Choose a plan to book your access. Time starts after confirmation.</p>{data.available?<button className="mini-primary" disabled={busy||data.blocked} onClick={()=>book(1)}>⚡  Book 1 hour · ₹{data.prices[1]||100} <span>›</span></button>:<p className="mini-hint">All IDs are used. View the next available slot and book in advance.</p>}</article>}
@@ -56,3 +58,3 @@ export default function MiniApp(){
      <p>Join our Telegram group for the latest booking offers. Check each post for eligible plans and expiry dates.</p>
-     <a className="mini-extend" href="https://t.me/flingsterid">Join offers group ↗</a>
+     <a className="mini-extend" href="https://t.me/flingsterid">Join offers group</a>
     </article>
diff --git a/client/src/glass.css b/client/src/glass.css
new file mode 100644
index 0000000..3589cb2
--- /dev/null
+++ b/client/src/glass.css
@@ -0,0 +1,86 @@
+.glass-editor,.glass-controls{display:grid;gap:14px;min-width:0;align-items:start}
+.glass-editor .v7-setting-actions{grid-column:1/-1}
+.glass-controls label{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;font-weight:600;font-size:14px}
+.glass-controls input[type=range]{width:100%;height:30px;accent-color:#165ff0}
+.glass-controls input[type=color]{width:56px;height:36px}
+.glass-controls select{padding:9px;border-radius:12px;background:white;color:#172339}
+.glass-demo{position:relative;isolation:isolate;overflow:hidden;border-radius:28px;text-align:center;padding:34px 18px;border:1px solid white}
+.glass-demo .mini-feature{margin:0;position:relative;z-index:2}
+.glass-demo .mini-primary{margin-top:8px}
+@media(min-width:780px){.glass-editor{grid-template-columns:1fr 1fr}}
+[data-glass]{--paper:#f7faff;--ink:#101728;--muted:#35405a;--wash:49%;--edge:#ffffffba;--button:color-mix(in srgb,var(--tone) 80%,#00248b);--on-button:white}
+[data-glass=dark]{--paper:#0c1324;--ink:#fff;--muted:#e0e9ff;--wash:69%;--edge:#ffffff50}
+@media(prefers-color-scheme:dark){[data-glass=auto]{--paper:#0c1324;--ink:#fff;--muted:#e0e9ff;--wash:69%;--edge:#ffffff50}}
+html body :is(.mini-shell,.glass-demo,.v6-shell)[data-glass]{background:var(--paper);color:var(--ink);--pearl-ink:var(--ink);--pearl-muted:var(--muted);--pearl-edge:var(--edge)}
+html body :is(.mini-shell,.glass-demo,.v6-shell)[data-glass]::before,
+html body :is(.mini-shell,.glass-demo,.v6-shell)[data-glass]::after{content:"";pointer-events:none;inset:0;position:fixed;z-index:0;background:var(--wall) var(--x) var(--y)/cover no-repeat;transform-origin:var(--x) var(--y);transform:scale(var(--zoom));filter:blur(var(--blur)) brightness(var(--light))}
+html body :is(.mini-shell,.glass-demo,.v6-shell)[data-glass]::after{background:color-mix(in srgb,var(--paper) var(--wash),transparent);transform:none;filter:none}
+html body .glass-demo[data-glass]::before,html body .glass-demo[data-glass]::after{position:absolute}
+html body :is(.mini-shell,.glass-demo)[data-glass] :is(.mini-feature,.mini-plan,.mini-availability,.mini-history-row,.mini-nav.pearl-slider,.mini-credentials,.mini-close,.mini-top-dot){
+ background:color-mix(in srgb,var(--paper) var(--surface),transparent);
+ border:1px solid var(--edge);border-radius:26px;color:var(--ink);
+ box-shadow:inset 0 1px 3px #fff7,inset 0 -2px 4px #fff3,0 12px 34px #142b661c;
+ backdrop-filter:blur(22px) saturate(140%);-webkit-backdrop-filter:blur(22px) saturate(140%)}
+html body :is(.mini-shell,.glass-demo)[data-glass] :is(.mini-top strong,.mini-top small,.mini-intro h1,.mini-intro p,.mini-page>h1,.mini-page>p,.mini-feature h2,.mini-feature h3,.mini-feature p,.mini-feature strong,.mini-plan span,.mini-history-row *,.mini-nav.pearl-slider>button,.mini-feature summary,.mini-top .mini-close){color:var(--ink);text-shadow:none}
+html body :is(.mini-shell,.glass-demo)[data-glass] :is(.mini-intro p,.mini-page>p,.mini-feature p,.mini-top small){color:var(--muted)}
+html body :is(.mini-shell,.glass-demo)[data-glass] :is(.mini-top,.mini-intro,.mini-page>h1,.mini-page>p){background:color-mix(in srgb,var(--paper) 45%,transparent);border-radius:22px;padding:12px 16px}
+html body :is(.mini-shell,.glass-demo)[data-glass] :is(.mini-page>h1,.mini-intro h1){letter-spacing:-.045em;font-size:clamp(28px,7vw,36px)}
+html body :is(.mini-shell,.glass-demo)[data-glass] :is(.mini-primary,.mini-extend,.mini-logo){
+ background:linear-gradient(165deg,color-mix(in srgb,var(--button),white 4%),var(--button));
+ color:var(--on-button);border-radius:999px;border:1px solid #ffffff97;box-shadow:inset 0 2px 4px #fff7,0 6px 18px #1840ab27;text-shadow:none}
+html body :is(.mini-shell,.glass-demo)[data-glass] .mini-nav.pearl-slider{border-radius:40px;width:min(475px,calc(100% - 24px));padding:7px;bottom:calc(12px + env(safe-area-inset-bottom))}
+html body :is(.mini-shell,.glass-demo)[data-glass] .mini-nav.pearl-slider::before{background:color-mix(in srgb,var(--tone) 22%,var(--paper));border:1px solid var(--edge);border-radius:36px}
+html body :is(.mini-shell,.glass-demo)[data-glass] .mini-nav.pearl-slider>button{min-width:0;padding:0;min-height:54px}
+html body :is(.mini-shell,.glass-demo)[data-glass] .mini-nav.pearl-slider>button.selected{color:var(--ink);font-weight:800}
+.glass-ring{display:grid;place-items:center;position:relative;aspect-ratio:1;width:146px;margin:18px auto;flex:none;font-size:28px;font-weight:700;letter-spacing:-1px;font-variant-numeric:tabular-nums}
+.glass-ring::after{content:"";position:absolute;inset:0;border-radius:50%;background:conic-gradient(var(--tone) var(--left),#8ca1c350 0);mask:radial-gradient(closest-side,transparent 90%,black 92%);-webkit-mask:radial-gradient(closest-side,transparent 90%,black 92%)}
+[data-glass] .mini-active{display:grid;place-items:center;text-align:center}
+[data-glass] .mini-active .mini-progress{display:none}
+[data-glass] .mini-active .glass-ring{grid-area:1/1;width:min(190px,100%);margin:0}
+[data-glass] .mini-active>div:last-child{grid-area:1/1;padding:0}
+[data-glass] .mini-active strong{font-size:24px}
+[data-glass] .mini-active p{font-size:11px;max-width:132px;margin:auto}
+@media(prefers-reduced-transparency:reduce){html body :is(.mini-shell,.glass-demo)[data-glass]{--surface:100%;--wash:95%}}
+html body .mini-shell[data-glass] :is(.mini-availability small,.mini-availability strong,.mini-plan strong,.mini-section-head h2,.mini-feature label,.mini-slot){color:var(--ink)}
+html body .mini-shell[data-glass] .mini-feature select{background:var(--paper);color:var(--ink)}
+html body .mini-shell[data-glass] .mini-history-state{color:#182331;background:#edf4ff}
+html body .mini-shell[data-glass] .mini-support svg{color:var(--ink)}
+html body .mini-shell[data-glass] .mini-section-head button{background:var(--paper);color:var(--ink)!important;border-radius:14px;padding:6px 12px}
+html body .mini-shell[data-glass] .mini-active .mini-progress{display:block;position:absolute;clip-path:inset(50%);width:1px;height:1px}
+html body .mini-shell[data-glass] .mini-nav.pearl-slider>button.selected svg{stroke:color-mix(in srgb,var(--tone) 55%,var(--ink))}
+html body .mini-shell[data-glass] .mini-inner :is(.mini-top small,.mini-intro p,.mini-page>p){color:var(--muted);text-shadow:none}
+html body .mini-shell[data-glass] .mini-active .glass-ring{margin:0;min-height:0}
+html body .mini-shell[data-glass] .mini-feature select{box-shadow:none;opacity:1}
+
+/* Dashboard and login use the same layer and palette as the Mini App. */
+html body .v6-shell[data-glass]{
+ --pearl-glass:color-mix(in srgb,var(--paper) var(--surface),transparent);
+ --pearl-accent:color-mix(in srgb,var(--tone) 55%,var(--ink));
+ --pearl-shadow:inset 0 1px 3px #fff5,0 10px 32px #142b661c;
+ --v3-ink:var(--ink);--v3-line:var(--edge);--v3-green:var(--pearl-accent);
+}
+html body .v6-shell[data-glass]::before{z-index:-2}
+html body .v6-shell[data-glass]::after{z-index:-1}
+html body .v6-shell[data-glass] :is(.v3-header,.admin-tabs.pearl-slider,.v3-booking-tabs,.admin-panel,.v3-glass,.v3-metric,.v3-control-card,.v7-accordion,.v3-overview-card){
+ background:var(--pearl-glass);border:1px solid var(--edge);box-shadow:var(--pearl-shadow);color:var(--ink)}
+html body .v6-shell[data-glass] :is(.admin-tabs.pearl-slider,.v3-booking-tabs){border-radius:40px;backdrop-filter:blur(22px);-webkit-backdrop-filter:blur(22px)}
+html body .v6-shell[data-glass] :is(.admin-tabs,.v3-booking-tabs).pearl-slider::before{
+ background:color-mix(in srgb,var(--tone) 22%,var(--paper));border:1px solid var(--edge);border-radius:36px}
+html body .v6-shell[data-glass] :is(.admin-tabs,.v3-booking-tabs).pearl-slider button{color:var(--ink);text-shadow:none}
+html body .v6-shell[data-glass] .admin-tabs.pearl-slider button.active svg{color:var(--pearl-accent)}
+html body .v6-shell[data-glass] :is(.admin-primary,button.bg-slate-900,.v3-manage,.v3-mark){
+ background:linear-gradient(165deg,color-mix(in srgb,var(--button),white 4%),var(--button));color:var(--on-button)!important;
+ border-radius:24px;border:1px solid #ffffff97;box-shadow:inset 0 2px 4px #fff7,0 6px 18px #1840ab27}
+html body .v6-shell[data-glass] :is(.admin-secondary,.v3-header button:not(.active),input:not([type=color]),select,textarea){
+ color:var(--ink);background-color:color-mix(in srgb,var(--paper) 84%,transparent);border-color:var(--edge)}
+html body .v6-shell[data-glass] .v3-header nav button:not(.active){background:transparent}
+html body .v6-shell[data-glass] :is(.v3-header h1,.v3-header p,.v3-overview-heading h2,.v3-overview-heading p:last-child,.v7-accordion-trigger,.v7-accordion-trigger small,.text-slate-900,.text-slate-800,.text-slate-700,.text-slate-600,.text-slate-500,.text-slate-400,.v7-appearance-settings>p,.v3-metric strong,.v3-section-head span){color:var(--ink);text-shadow:none}
+html body .v6-shell[data-glass] .glass-demo{--pearl-ink:var(--ink);--pearl-muted:var(--muted)}
+html body .v6-shell[data-glass] .glass-demo .mini-feature{color:var(--ink)}
+html body .v6-shell[data-glass] .glass-demo .mini-primary{color:var(--on-button)}
+html body .v6-shell[data-glass] .v3-main :is(.v3-metric span,.v3-metric strong,.v3-overview-heading h2,.v3-overview-heading p,.v3-today,.v3-chart-day,.v3-booking-info small,.v3-section-head h3){color:var(--ink);text-shadow:none}
+html body .v6-shell[data-glass] .v3-main :is(.v3-today,.v3-metric-icon){background:color-mix(in srgb,var(--tone) 22%,var(--paper))}
+html body .v6-shell[data-glass] .v3-main :is(.v3-overview-card,.v3-control-card,.v3-glass,.admin-panel,.v7-accordion){background:var(--pearl-glass)}
+html body .v6-shell[data-glass] .v3-header :is(h1,p,button,button.active,button span){color:var(--ink);text-shadow:none}
+html body .v6-shell[data-glass] .v3-header .v3-mark{color:var(--on-button)!important;background:transparent}
+html body .v6-shell[data-glass] .v3-main .v3-chart-track i{background-color:var(--tone)}
diff --git a/client/src/main.tsx b/client/src/main.tsx
index fb3c8b3..c30eb5f 100644
--- a/client/src/main.tsx
+++ b/client/src/main.tsx
@@ -6,2 +6,3 @@ import './pearlTheme.css';
 import './v7.css';
+import './glass.css';
 
diff --git a/server/routes/appearance.ts b/server/routes/appearance.ts
index b35f3ec..f3f780a 100644
--- a/server/routes/appearance.ts
+++ b/server/routes/appearance.ts
@@ -33,3 +33,37 @@ appearanceRouter.get('/wallpaper', (_req, res) => {
 
+appearanceRouter.get('/glass',(_req,res)=>res.set('Cache-Control','no-store').json(glassConfig()));
+appearanceRouter.get('/glass/image',(req,res)=>{
+  const row=db.prepare('SELECT image FROM mini_glass WHERE id=1 AND revision=?').get(String(req.query.v));
+  if(!row?.image)return res.sendStatus(404);
+  return res.set({'Content-Type':'image/jpeg','Cache-Control':'private, no-cache','X-Content-Type-Options':'nosniff',
+    'Content-Security-Policy':"default-src 'none'; sandbox"}).send(Buffer.from(row.image));
+});
 appearanceRouter.use(adminAuth);
+appearanceRouter.put('/glass',json({limit:'3mb'}),(req,res)=>{
+  const {revision,settings,image}=req.body||{};
+  const reject=()=>res.status(400).json({error:'Invalid appearance settings or image.'});
+  if(typeof revision!=='string')return reject();
+  const clean:Record<string,string|number>={};
+  if(settings!==null){
+    const ranges:Record<string,number[]>={blur:[0,24],brightness:[0,100],transparency:[0,65],zoom:[100,220],x:[0,100],y:[0,100]};
+    for(const [key,[min,max]] of Object.entries(ranges)){
+      const value=settings?.[key];
+      if(!Number.isInteger(value)||value<min||value>max)return reject();
+      clean[key]=value;
+    }
+    if(!['light','dark','auto'].includes(settings.mode)||typeof settings.accent!=='string'||!/^#[a-f0-9]{6}$/i.test(settings.accent))return reject();
+    clean.mode=settings.mode;
+    clean.accent=settings.accent;
+  }
+  let bytes:Buffer|null=null;
+  if(settings && image!==null && image!=='keep'){
+    if(typeof image!=='string'||!image.startsWith('data:image/jpeg;base64,'))return reject();
+    bytes=Buffer.from(image.slice(23),'base64');
+    if(bytes.length<100||bytes.length>2097152||bytes.readUIntBE(0,3)!==0xffd8ff||bytes.readUInt16BE(bytes.length-2)!==0xffd9)return reject();
+  }
+  const result=db.prepare('UPDATE mini_glass SET settings=?,revision=?,image=CASE WHEN ? THEN image ELSE ? END WHERE id=1 AND revision=?')
+    .run(settings?JSON.stringify(clean):null,randomUUID(),settings&&image==='keep'?1:0,bytes,revision);
+  if(!result.changes)return res.status(409).json({error:'Settings changed elsewhere. Reload before saving.'});
+  return res.json(glassConfig());
+});
 appearanceRouter.patch('/', json({limit:'2kb'}), (req, res) => {
@@ -59 +93,13 @@ appearanceRouter.delete('/', (_req, res) => {
 });
+
+// Separate, opt-in Mini App theme. A single row switches image and controls together.
+db.exec(`CREATE TABLE IF NOT EXISTS mini_glass (
+ id INTEGER PRIMARY KEY CHECK(id=1), revision TEXT NOT NULL, settings TEXT, image BLOB
+)`);
+db.prepare("INSERT OR IGNORE INTO mini_glass(id,revision) VALUES(1,?)").run(randomUUID());
+
+function glassConfig(){
+  const row=db.prepare('SELECT revision,settings,image IS NOT NULL AS custom FROM mini_glass WHERE id=1').get();
+  return {revision:row.revision,settings:row.settings?JSON.parse(row.settings):null,
+    image:row.custom?'/api/appearance/glass/image?v='+row.revision:null};
+}
GLASS_PATCH
mkdir "$work/stage" "$work/backup"
cd "$live"
# Keep credentials and live databases out of staging.
tar --exclude=node_modules --exclude=dist --exclude='.env*' --exclude='*.db*' --exclude='.git' -cf - client server/*.ts server/lib server/routes server/package.json server/tsconfig.json | tar -xf - -C "$work/stage"
cd "$work/stage"
git apply --check "$work/change.diff"
git apply "$work/change.diff"
for part in client server; do
  ln -s "$live/$part/node_modules" "$part/node_modules"
  (cd "$part"; npm run build)
done
test -s server/dist/routes/appearance.js
grep -F 'api/appearance/glass' client/dist/assets/*.js >/dev/null
grep -F 'Publish to both' client/dist/assets/*.js >/dev/null
test -s client/dist/backgrounds/sapphire.svg
echo 'Build passed. No live changes yet.'
if [[ ${1:-} != --install ]]; then exit 0; fi
check_service
cd "$live"
# No partial updates over an unknown release.
files=(client/src/App.tsx client/src/MiniApp.tsx client/src/main.tsx server/routes/appearance.ts server/dist/routes/appearance.js client/dist/index.html)
for f in "${files[@]}"; do
  test -f "$f"
  cp --parents -p "$f" "$work/backup"
done
new=(client/public/backgrounds/sapphire.svg client/dist/backgrounds/sapphire.svg client/src/Glass.tsx client/src/glass.css)
for f in "${new[@]}"; do
  if [[ -e $f ]]; then echo "Existing file $f. Stopping."; exit 1; fi
done
git apply --check "$work/change.diff"
rollback(){
  trap - ERR INT TERM
  echo 'Restoring previous files'
  cp -a "$work/backup/." "$live/"
  for f in "${new[@]}"; do if [[ -f "$f" ]]; then mv "$f" "$work/$(echo "$f"|tr / _)"; fi; done
  systemctl restart "$unit"
  exit 1
}
trap rollback ERR INT TERM
cp -a "$work/stage/client/dist/assets/." client/dist/assets/
for f in "${new[@]}" "${files[@]}"; do
  install -m 644 "$work/stage/$f" "$f.next"
  mv "$f.next" "$f"
done
systemctl restart "$unit"
curl -fsS --retry 8 --retry-connrefused --retry-delay 1 --max-time 5 http://127.0.0.1:4000/api/appearance/glass | grep -F '"revision"' >/dev/null
curl -fsS --max-time 5 http://127.0.0.1:4000/miniapp | cmp - client/dist/index.html
curl -fsS --max-time 5 http://127.0.0.1:4000/api/health | grep -F '"ok":true' >/dev/null
trap - ERR INT TERM
echo "Installed. Previous files in $work/backup. Open More > Shared glass and select Publish to both."
