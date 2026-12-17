import {useEffect,useState,type CSSProperties} from 'react';

const endpoint='/api/appearance/glass';
const defaults={mode:'auto',accent:'#065cf9',zoom:100,x:50,y:50,blur:0,brightness:100,transparency:38};
type Settings=typeof defaults;
type Saved={revision:string;settings:Settings|null;image:string|null};
const ranges=[
  ['blur','Blur',0,24,'px'],['brightness','Brightness',0,100,'%'],
  ['transparency','Glass transparency',0,65,'%'],['zoom','Zoom',100,220,'%'],
  ['x','Horizontal position',0,100,'%'],['y','Vertical position',0,100,'%']
] as const;

function glass(settings:Settings|null,image:string|null){
  if(!settings)return {};
  const {mode,accent,zoom,x,y,blur,brightness,transparency}=settings;
  const safe=image && (/^\/api\/appearance\/glass\/image\?v=[a-f0-9-]+$/.test(image)||image.startsWith('data:image/jpeg;base64,'));
  // Choose readable button text even for very light custom accents.
  const luminance=[1,3,5].reduce((sum,i,k)=>{
    const c=(parseInt(accent.slice(i,i+2),16)*.8+[0,36,139][k]*.2)/255;
    return sum+[.2126,.7152,.0722][k]*(c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
  },0);
  const style={
    '--on-button':luminance>.17?'#000':'#fff',
    '--wall':safe?'url("'+image+'")':'url("/backgrounds/sapphire.svg")',
    '--zoom':zoom/100,'--x':x+'%','--y':y+'%','--blur':blur+'px',
    '--light':brightness+'%','--surface':(100-transparency)+'%','--tone':accent
  } as CSSProperties;
  return {'data-glass':mode,style};
}

export function useSharedGlass(){
  const [saved,setSaved]=useState<Saved|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    let pending=false, generation=0;
    function published(event:Event){
      generation++;
      setSaved((event as CustomEvent<Saved>).detail);
    }
    window.addEventListener('glass-published',published);
    async function refresh(){
      if(document.hidden||pending)return;
      pending=true;
      const start=generation;
      try{
        const r=await fetch(endpoint,{cache:'no-store',signal:controller.signal});
        if(r.ok){
          const next=await r.json();
          if(start===generation)setSaved(old=>old?.revision===next.revision?old:next);
        }
      }catch{/* Keep the previous theme if offline. */}
      finally{pending=false;}
    }
    void refresh();
    const id=setInterval(refresh,30000);
    document.addEventListener('visibilitychange',refresh);
    return ()=>{window.removeEventListener('glass-published',published);controller.abort();clearInterval(id);document.removeEventListener('visibilitychange',refresh);};
  },[]);
  return glass(saved?.settings??null,saved?.image??null);
}

async function prepare(file:File){
  if(file.size>3*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type))
    throw Error('Choose a JPEG, PNG or WebP under 3 MB.');
  const img=new Image(),src=URL.createObjectURL(file);
  try{
    img.src=src;
    await img.decode();
    const scale=Math.min(1,1920/Math.max(img.naturalWidth,img.naturalHeight));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));
    canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
    const ctx=canvas.getContext('2d')!;
    ctx.fillStyle='#eaf1ff';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(img,0,0,canvas.width,canvas.height);
    // Re-encode pixels only. Never publish the original file or camera metadata.
    const result=canvas.toDataURL('image/jpeg',.86);
    if(!result.startsWith('data:image/jpeg;')||result.length>2796200)throw Error('Try a smaller wallpaper.');
    return result;
  }finally{URL.revokeObjectURL(src);}
}

export default function GlassEditor({token}:{token:string}){
  const [saved,setSaved]=useState<Saved|null>(null);
  const [draft,setDraft]=useState(defaults);
  const [image,setImage]=useState<string|null>(null);
  const [busy,setBusy]=useState(false),[note,setNote]=useState('');
  function restore(value:Saved){
    setSaved(value);setDraft(value.settings??defaults);setImage(value.image);
  }
  useEffect(()=>{
    const controller=new AbortController();
    fetch(endpoint,{cache:'no-store',signal:controller.signal}).then(async r=>{
      if(!r.ok)throw Error();
      const value=await r.json();
      if(!controller.signal.aborted)restore(value);
    }).catch(()=>{if(!controller.signal.aborted)setNote('Unable to load shared glass settings. Reload to retry.');});
    return ()=>controller.abort();
  },[]);
  async function choose(file:File){
    setBusy(true);setNote('');
    try{setImage(await prepare(file));}
    catch(e){setNote(e instanceof Error?e.message:'Unable to open image.');}
    finally{setBusy(false);}
  }
  async function publish(reset=false){
    if(!saved||busy)return;
    if(reset&&!window.confirm('Remove glass and its wallpaper from both pages? Both will return to the original appearance.'))return;
    setBusy(true);setNote('');
    try{
      const r=await fetch(endpoint,{method:'PUT',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
        body:JSON.stringify({revision:saved.revision,settings:reset?null:draft,image:reset?null:image===saved.image?'keep':image})});
      if(!r.ok)throw Error((await r.json().catch(()=>null))?.error||'Could not publish. Check the image size and try again.');
      const next=await r.json();
      restore(next);
      window.dispatchEvent(new CustomEvent('glass-published',{detail:next}));
      setNote(reset?'Shared appearance restored.':'Published. Open pages refresh within 30 seconds.');
    }catch(e){setNote(e instanceof Error?e.message:'Could not publish.');}
    finally{setBusy(false);}
  }
  return <div className="v7-appearance-settings">
    <p>Admin and Mini App · {saved?.settings?'Glass active':'Shared appearance active'}. Published images are public. Use a photo without private details.</p>
    {saved&&<fieldset disabled={busy} className="glass-editor">
      <div className="glass-demo" {...glass(draft,image)} aria-label="Shared glass preview">
        <div className="mini-feature"><strong>Current booking</strong>
          <div className="glass-ring" style={{'--left':'72%'} as CSSProperties}>42:18</div>
          <span className="mini-primary">Book access</span>
        </div>
      </div>
      <div className="glass-controls">
        <label className="v7-upload-label">Choose wallpaper<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{
          const file=e.target.files?.[0];e.target.value='';if(file)void choose(file);
        }}/></label>
        <button type="button" className="admin-secondary" onClick={()=>{setImage(null);setDraft(defaults);setNote('Sapphire preview. Publish to apply.');}}>Use Sapphire defaults</button>
        <label>Theme<select value={draft.mode} onChange={e=>setDraft({...draft,mode:e.target.value})}>
          <option value="auto">Automatic</option><option value="light">Light</option><option value="dark">Dark</option>
        </select></label>
        <label>Accent<input type="color" value={draft.accent} onChange={e=>setDraft({...draft,accent:e.target.value})}/></label>
        {ranges.map(([key,label,min,max,unit])=><label key={key}>{label} <output>{draft[key]}{unit}</output>
          <input aria-label={label} type="range" min={min} max={max} value={draft[key]} onChange={e=>setDraft({...draft,[key]:Number(e.target.value)})}/>
        </label>)}
      </div>
      <div className="v7-setting-actions">
        <button className="admin-primary" type="button" onClick={()=>void publish()}>Publish to both</button>
        <button className="admin-secondary" type="button" onClick={()=>{restore(saved);setNote('Preview reset.');}}>Discard edits</button>
        {saved.settings&&<button type="button" className="admin-secondary" onClick={()=>void publish(true)}>Restore shared appearance</button>}
      </div>
    </fieldset>}
    <p role="status">{busy?'Working…':note}</p>
  </div>;
}
