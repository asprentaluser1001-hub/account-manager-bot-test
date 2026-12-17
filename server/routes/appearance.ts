import {Router, json, raw} from 'express';
import {randomUUID} from 'crypto';
import {db} from '../db';
import {adminAuth} from '../auth';

const DEFAULT_ACCENT = '#086b78';
db.exec(`CREATE TABLE IF NOT EXISTS appearance_settings (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  accent_color TEXT NOT NULL,
  wallpaper BLOB,
  wallpaper_type TEXT,
  revision TEXT NOT NULL
)`);
db.prepare('INSERT OR IGNORE INTO appearance_settings (id, accent_color, revision) VALUES (1, ?, ?)')
  .run(DEFAULT_ACCENT, randomUUID());

function current() {
  return db.prepare('SELECT accent_color, wallpaper IS NOT NULL AS has_wallpaper, revision FROM appearance_settings WHERE id = 1').get() as {accent_color:string;has_wallpaper:number;revision:string};
}
function config() {
  const row = current();
  return {accentColor:row.accent_color, wallpaperUrl:row.has_wallpaper ? `/api/appearance/wallpaper?v=${row.revision}` : null, revision:row.revision};
}

export const appearanceRouter = Router();
// Only public visual settings are exposed, never admin credentials or account data.
appearanceRouter.get('/', (_req, res) => res.set('Cache-Control', 'no-store').json(config()));
appearanceRouter.get('/wallpaper', (_req, res) => {
  const row = db.prepare('SELECT wallpaper, wallpaper_type, revision FROM appearance_settings WHERE id = 1').get() as {wallpaper:Uint8Array|null;wallpaper_type:string|null;revision:string};
  if (!row.wallpaper) return res.sendStatus(404);
  return res.set({'Content-Type':row.wallpaper_type!, 'Cache-Control':'no-cache', 'X-Content-Type-Options':'nosniff', 'ETag':`"${row.revision}"`}).send(Buffer.from(row.wallpaper));
});

appearanceRouter.get('/glass',(_req,res)=>res.set('Cache-Control','no-store').json(glassConfig()));
appearanceRouter.get('/glass/image',(req,res)=>{
  const row=db.prepare('SELECT image FROM mini_glass WHERE id=1 AND revision=?').get(String(req.query.v));
  if(!row?.image)return res.sendStatus(404);
  return res.set({'Content-Type':'image/jpeg','Cache-Control':'private, no-cache','X-Content-Type-Options':'nosniff',
    'Content-Security-Policy':"default-src 'none'; sandbox"}).send(Buffer.from(row.image));
});
appearanceRouter.use(adminAuth);
appearanceRouter.put('/glass',json({limit:'3mb'}),(req,res)=>{
  const {revision,settings,image}=req.body||{};
  const reject=()=>res.status(400).json({error:'Invalid appearance settings or image.'});
  if(typeof revision!=='string')return reject();
  const clean:Record<string,string|number>={};
  if(settings!==null){
    const ranges:Record<string,number[]>={blur:[0,24],brightness:[0,100],transparency:[0,65],zoom:[100,220],x:[0,100],y:[0,100]};
    for(const [key,[min,max]] of Object.entries(ranges)){
      const value=settings?.[key];
      if(!Number.isInteger(value)||value<min||value>max)return reject();
      clean[key]=value;
    }
    if(!['light','dark','auto'].includes(settings.mode)||typeof settings.accent!=='string'||!/^#[a-f0-9]{6}$/i.test(settings.accent))return reject();
    clean.mode=settings.mode;
    clean.accent=settings.accent;
  }
  let bytes:Buffer|null=null;
  if(settings && image!==null && image!=='keep'){
    if(typeof image!=='string'||!image.startsWith('data:image/jpeg;base64,'))return reject();
    bytes=Buffer.from(image.slice(23),'base64');
    if(bytes.length<100||bytes.length>2097152||bytes.readUIntBE(0,3)!==0xffd8ff||bytes.readUInt16BE(bytes.length-2)!==0xffd9)return reject();
  }
  const result=db.prepare('UPDATE mini_glass SET settings=?,revision=?,image=CASE WHEN ? THEN image ELSE ? END WHERE id=1 AND revision=?')
    .run(settings?JSON.stringify(clean):null,randomUUID(),settings&&image==='keep'?1:0,bytes,revision);
  if(!result.changes)return res.status(409).json({error:'Settings changed elsewhere. Reload before saving.'});
  return res.json(glassConfig());
});
appearanceRouter.patch('/', json({limit:'2kb'}), (req, res) => {
  const color = req.body?.accentColor;
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) return res.status(400).json({error:'Choose a valid six-digit hex color.'});
  db.prepare('UPDATE appearance_settings SET accent_color = ?, revision = ? WHERE id = 1').run(color.toLowerCase(), randomUUID());
  return res.json(config());
});
appearanceRouter.post('/wallpaper', raw({type:['image/png','image/jpeg','image/webp'], limit:'3mb'}), (req, res) => {
  const bytes:unknown = req.body;
  const type = req.get('Content-Type')?.split(';')[0];
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) return res.status(400).json({error:'Upload a PNG, JPEG or WebP image under 3 MB.'});
  const valid = type === 'image/png' ? bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
    : type === 'image/jpeg' ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
    : type === 'image/webp' && bytes.toString('ascii',0,4) === 'RIFF' && bytes.toString('ascii',8,12) === 'WEBP';
  if (!valid) return res.status(400).json({error:'The file does not match its image format.'});
  db.prepare('UPDATE appearance_settings SET wallpaper = ?, wallpaper_type = ?, revision = ? WHERE id = 1').run(bytes, type, randomUUID());
  return res.json(config());
});
appearanceRouter.delete('/wallpaper', (_req, res) => {
  db.prepare('UPDATE appearance_settings SET wallpaper = NULL, wallpaper_type = NULL, revision = ? WHERE id = 1').run(randomUUID());
  return res.json(config());
});
appearanceRouter.delete('/', (_req, res) => {
  db.prepare('UPDATE appearance_settings SET accent_color = ?, wallpaper = NULL, wallpaper_type = NULL, revision = ? WHERE id = 1').run(DEFAULT_ACCENT, randomUUID());
  return res.json(config());
});

// Separate, opt-in Mini App theme. A single row switches image and controls together.
db.exec(`CREATE TABLE IF NOT EXISTS mini_glass (
 id INTEGER PRIMARY KEY CHECK(id=1), revision TEXT NOT NULL, settings TEXT, image BLOB
)`);
db.prepare("INSERT OR IGNORE INTO mini_glass(id,revision) VALUES(1,?)").run(randomUUID());

function glassConfig(){
  const row=db.prepare('SELECT revision,settings,image IS NOT NULL AS custom FROM mini_glass WHERE id=1').get();
  return {revision:row.revision,settings:row.settings?JSON.parse(row.settings):null,
    image:row.custom?'/api/appearance/glass/image?v='+row.revision:null};
}
