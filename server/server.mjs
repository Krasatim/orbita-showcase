import ticketLifecycle from './lifecycle.js';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {initWorkspace} from './workspace.mjs';
import {initDemands} from './demands.mjs';

const root=path.dirname(fileURLToPath(import.meta.url));
const runtime=process.env.ORBITA_DATA_DIR||path.join(root,'.runtime');
mkdirSync(runtime,{recursive:true});
const db=new DatabaseSync(path.join(runtime,'orbita.sqlite'));
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000');
db.exec(`
CREATE TABLE IF NOT EXISTS sellers(id TEXT PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL,name TEXT NOT NULL,created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS products(id TEXT PRIMARY KEY,seller_id TEXT NOT NULL REFERENCES sellers(id),room TEXT NOT NULL,data TEXT NOT NULL,created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tickets(id TEXT PRIMARY KEY,token_hash TEXT UNIQUE NOT NULL,product_id TEXT NOT NULL REFERENCES products(id),company TEXT NOT NULL,action TEXT NOT NULL,quantity TEXT NOT NULL,message TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'new',created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY,ticket_id TEXT NOT NULL REFERENCES tickets(id),role TEXT NOT NULL,body TEXT NOT NULL,created TEXT NOT NULL,client_id TEXT NOT NULL,UNIQUE(ticket_id,role,client_id));
CREATE TABLE IF NOT EXISTS submissions(client_id TEXT PRIMARY KEY,kind TEXT NOT NULL,fingerprint TEXT NOT NULL,result TEXT NOT NULL,created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS limits(key TEXT PRIMARY KEY,count INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,room TEXT NOT NULL,kind TEXT NOT NULL,query TEXT NOT NULL DEFAULT '',product_id TEXT NOT NULL DEFAULT '',result_count INTEGER NOT NULL DEFAULT 0,created TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS products_room ON products(room,created);
CREATE INDEX IF NOT EXISTS tickets_product ON tickets(product_id,created);
CREATE INDEX IF NOT EXISTS messages_ticket ON messages(ticket_id,created);
CREATE INDEX IF NOT EXISTS events_room ON events(room,created);
`);
const ownerFile=path.join(runtime,'owner-key');
try{db.exec("ALTER TABLE products ADD COLUMN status TEXT NOT NULL DEFAULT 'pending'");}catch(e){if(!String(e.message).includes('duplicate column'))throw e;}
for(const sql of ["ALTER TABLE tickets ADD COLUMN history TEXT NOT NULL DEFAULT '[]'","ALTER TABLE products ADD COLUMN review_note TEXT NOT NULL DEFAULT ''","ALTER TABLE products ADD COLUMN revision INTEGER NOT NULL DEFAULT 1","ALTER TABLE tickets ADD COLUMN brief TEXT NOT NULL DEFAULT '{}'","ALTER TABLE tickets ADD COLUMN product_snapshot TEXT" ]){try{db.exec(sql);}catch(e){if(!String(e.message).includes('duplicate column'))throw e;}}
const ownerKey=(process.env.ORBITA_OWNER_KEY||'').trim()||(existsSync(ownerFile)?readFileSync(ownerFile,'utf8'):randomBytes(32).toString('hex'));
if(!existsSync(ownerFile))writeFileSync(ownerFile,ownerKey,{mode:0o600});
const hash=s=>createHash('sha256').update(s).digest('hex');
const token=req=>/^Bearer ([a-zA-Z0-9_-]{24,100})$/.exec(req.headers.authorization||'')?.[1]||'';
const owner=req=>Boolean(token(req))&&hash(token(req))===hash(ownerKey);
const now=()=>new Date().toISOString();
const uuid=()=>randomUUID();
const text=(v,max)=>typeof v==='string'?v.trim().slice(0,max):'';
const actions=['buy','license','adapt','consult'];
const statuses=['new','review','answered','closed'];
const sellerFor=req=>db.prepare('SELECT id,name FROM sellers WHERE token_hash=?').get(hash(token(req)));
const productFor=id=>db.prepare('SELECT * FROM products WHERE id=?').get(id);
const packProduct=row=>({...JSON.parse(row.data),id:row.id,sellerId:row.seller_id,createdAt:row.created,status:row.status,reviewNote:row.review_note||'',revision:row.revision});
const firstResponseFor=ticketId=>db.prepare("SELECT created FROM messages WHERE ticket_id=? AND role!='visitor' ORDER BY rowid ASC LIMIT 1").get(ticketId)?.created||null;
const packTicket=row=>({history:JSON.parse(row.history||'[]'),id:row.id,number:'ОРБ-'+row.id.slice(0,8).toUpperCase(),productId:row.product_id,company:row.company,action:row.action,quantity:row.quantity,message:row.message,status:row.status,createdAt:row.created,firstResponseAt:firstResponseFor(row.id),brief:JSON.parse(row.brief||'{}')});
function roomMetrics(roomName){
 const rows=roomName?db.prepare('SELECT kind,query,result_count FROM events WHERE room=? ORDER BY rowid DESC LIMIT 500').all(roomName):db.prepare('SELECT kind,query,result_count FROM events ORDER BY rowid DESC LIMIT 500').all();
 const tRows=roomName?db.prepare('SELECT t.id,t.created FROM tickets t JOIN products p ON t.product_id=p.id WHERE p.room=?').all(roomName):db.prepare('SELECT id,created FROM tickets').all();
 let totalMin=0,respCount=0;
 for(const t of tRows){const fr=firstResponseFor(t.id);if(fr){const m=Math.max(0,(Date.parse(fr)-Date.parse(t.created))/60000);if(Number.isFinite(m)){totalMin+=m;respCount++;}}}
 const emptyQueries=[...new Set(rows.filter(r=>r.kind==='search_empty'&&r.query).map(r=>r.query))].slice(0,8);
 return {searches:rows.filter(r=>r.kind==='search'||r.kind==='search_empty').length,emptySearches:rows.filter(r=>r.kind==='search_empty').length,productViews:rows.filter(r=>r.kind==='product_view').length,summaryCopies:rows.filter(r=>r.kind==='summary_copy').length,ticketStarts:rows.filter(r=>r.kind==='ticket_start').length,avgFirstResponseMinutes:respCount?Math.round(totalMin/respCount):null,recentEmptyQueries:emptyQueries};
}
function fail(status,message){throw Object.assign(new Error(message),{status});}
function transaction(fn){db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}}
function rate(req,kind){
 const ip=req.headers['cf-connecting-ip']||req.socket.remoteAddress||'local';
 const key=hash(ownerKey+ip+new Date().toISOString().slice(0,10)+kind);
 db.prepare('INSERT INTO limits(key,count) VALUES(?,1) ON CONFLICT(key) DO UPDATE SET count=count+1').run(key);
 if(db.prepare('SELECT count FROM limits WHERE key=?').get(key).count>100)fail(429,'Слишком много действий. Попробуйте позже.');
}
function once(body,kind,fingerprint,create){
 if(!/^[a-zA-Z0-9-]{16,80}$/.test(body.clientId||''))fail(400,'Обновите страницу и повторите действие.');
 const saved=db.prepare('SELECT * FROM submissions WHERE client_id=?').get(body.clientId);
 if(saved){if(saved.kind!==kind||saved.fingerprint!==fingerprint)fail(409,'Данные изменились. Обновите форму.');return JSON.parse(saved.result);}
 const result=create();
 db.prepare('INSERT INTO submissions VALUES(?,?,?,?,?)').run(body.clientId,kind,fingerprint,JSON.stringify(result),now());
 return result;
}
async function bodyOf(req){
 const type=req.headers['content-type']||'';
 if(!type.startsWith('application/json'))fail(415,'Нужен JSON-запрос.');
 const chunks=[];let bytes=0;
 for await(const c of req){bytes+=c.length;if(bytes>20000)fail(413,'Сообщение слишком большое.');chunks.push(c);}
 try{return JSON.parse(Buffer.concat(chunks).toString());}catch{fail(400,'Не удалось прочитать запрос.');}
}
function canRead(req,ticket){
 const p=productFor(ticket.product_id),seller=sellerFor(req);
 if(owner(req))return 'operator';
 if(seller?.id===p?.seller_id)return 'seller';
 if(token(req)&&hash(token(req))===ticket.token_hash)return 'visitor';
 fail(404,'Обращение не найдено или ссылка доступа неверна.');
}
function getConversation(req,id){
 const t=db.prepare('SELECT * FROM tickets WHERE id=?').get(id);if(!t)fail(404,'Обращение не найдено.');
 const role=canRead(req,t);
 const current=productFor(t.product_id);
 return {ticket:packTicket(t),product:t.product_snapshot?JSON.parse(t.product_snapshot):packProduct(current),productAvailable:current?.status==='published',sourceDemand:role==='seller'?null:demands.source(id),messages:db.prepare('SELECT id,role,body,created AS createdAt FROM messages WHERE ticket_id=? ORDER BY rowid').all(id),role,...workspace.get(id)};
}
const workspace=initWorkspace(db,{uuid,now,hash,fail,transaction,once,rate,canRead,productFor,packTicket});
const demands=initDemands(db,{uuid,now,hash,fail,transaction,once,rate,owner,token,productFor,packProduct});
const seedTasks=new Set(['Другая задача']);
if(existsSync(path.join(root,'catalog-seeds.json'))){
 const sellerId='00000000-0000-4000-a000-000000000001';
 db.prepare('INSERT OR IGNORE INTO sellers VALUES(?,?,?,?)').run(sellerId,hash(randomBytes(32).toString('hex')),'Примеры решений',now());
 for(const seed of JSON.parse(readFileSync(path.join(root,'catalog-seeds.json'),'utf8'))){
  for(const task of seed.tasks||[]) seedTasks.add(task);
  const data={...seed,example:true,spec:seed.specs.map(s=>s[0]+': '+s[1]).join('\n'),price:seed.offers?.[0]?.price||'Цена определяется по результатам обсуждения',delivery:seed.offers?.[0]?.delivery||seed.process};
  db.prepare("INSERT OR IGNORE INTO products(id,seller_id,room,data,created,status) VALUES(?,?,?,?,?,'published')").run(seed.id,sellerId,'avrora',JSON.stringify(data),now());
 }
}
function send(res,status,data,type='application/json; charset=utf-8'){
 res.writeHead(status,{'content-type':type,'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer','content-security-policy':"default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"});
 res.end(type.startsWith('application/json')?JSON.stringify(data):data);
}
const server=http.createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://localhost');const p=url.pathname;
  if(req.method==='POST'){
   const origin=req.headers.origin;if(origin&&new URL(origin).host!==req.headers.host)fail(403,'Откройте форму на сайте ОРБИТЫ.');
  }
  if(req.method==='GET'&&p==='/health')return send(res,200,{ok:true});
  if(req.method==='GET'&&p==='/')return send(res,200,readFileSync(path.join(root,'index.html')),'text/html; charset=utf-8');
  if(req.method==='GET'&&['/lifecycle.js','/client.js','/unified.js','/catalog.js','/workspace-ui.js','/rights-ui.js','/payment.js','/example.js','/demands-ui.js','/style.css','/unified.css','/demand.css','/logo.png'].includes(p)){
   return send(res,200,readFileSync(path.join(root,p.slice(1))),p.endsWith('.js')?'text/javascript; charset=utf-8':p.endsWith('.css')?'text/css; charset=utf-8':'image/png');
  }
  if(req.method==='GET'&&demands.getRoute(req,url,res,send))return;
  if(req.method==='GET'&&p==='/api/catalog'){
   const room=text(url.searchParams.get('room')||'avrora',40);
   return send(res,200,{products:db.prepare("SELECT * FROM products WHERE room=? AND status='published' ORDER BY rowid DESC LIMIT 100").all(room).map(packProduct)});
  }
  let productMatch=p.match(/^\/api\/products\/([a-zA-Z0-9-]+)$/);
  if(req.method==='GET'&&productMatch){const row=productFor(productMatch[1]);if(!row||row.status!=='published'||row.room!==(url.searchParams.get('room')||'avrora'))fail(404,'Карточка не опубликована.');return send(res,200,{product:packProduct(row)});}
  if(req.method==='GET'&&p==='/api/admin'){
   if(!owner(req))fail(403,'Нужна личная ссылка капитана.');
   if(url.searchParams.has('room')){
    const room=text(url.searchParams.get('room'),40);
    return send(res,200,{products:db.prepare('SELECT * FROM products WHERE room=? ORDER BY rowid DESC LIMIT 200').all(room).map(packProduct),tickets:db.prepare('SELECT t.* FROM tickets t JOIN products p ON t.product_id=p.id WHERE p.room=? ORDER BY t.rowid DESC LIMIT 200').all(room).map(packTicket),metrics:roomMetrics(room)});
   }
   return send(res,200,{products:db.prepare('SELECT * FROM products ORDER BY rowid DESC LIMIT 200').all().map(packProduct),tickets:db.prepare('SELECT * FROM tickets ORDER BY rowid DESC LIMIT 200').all().map(packTicket),metrics:roomMetrics('')});
  }
  let match=p.match(/^\/api\/sellers\/([a-f0-9-]+)$/);
  if(req.method==='GET'&&match){
   const s=sellerFor(req);if(!s||s.id!==match[1])fail(404,'Кабинет не найден или ссылка доступа неверна.');
   const products=db.prepare('SELECT * FROM products WHERE seller_id=? ORDER BY rowid DESC').all(s.id).map(packProduct);
   const tickets=db.prepare('SELECT t.* FROM tickets t JOIN products p ON t.product_id=p.id WHERE p.seller_id=? ORDER BY t.rowid DESC LIMIT 200').all(s.id).map(packTicket);
   return send(res,200,{seller:s,products,tickets});
  }
  match=p.match(/^\/api\/tickets\/([a-f0-9-]+)$/);
  if(req.method==='GET'&&match)return send(res,200,getConversation(req,match[1]));
  if(req.method!=='POST')fail(404,'Страница не найдена.');
  const body=await bodyOf(req);
  if(!body||typeof body!=='object'||Array.isArray(body))fail(400,'Нужен объект с данными формы.');
  if(body.honey)fail(400,'Не удалось отправить форму.');
  if(p==='/api/events'){
   const kind=text(body.kind,30);
   if(!['search','search_empty','product_view','summary_copy','ticket_start'].includes(kind))fail(400,'Неизвестное событие.');
   const evRoom=text(body.room||'avrora',40);
   const q=text(body.query||'',160);
   const pid=text(body.productId||'',60);
   const cnt=Number.isFinite(Number(body.resultCount))?Math.max(0,Math.floor(Number(body.resultCount))):0;
   db.prepare('INSERT INTO events VALUES(?,?,?,?,?,?,?)').run(uuid(),evRoom,kind,q,pid,cnt,now());
   return send(res,201,{ok:true});
  }
  if(demands.post(req,res,p,body,send))return;
  if(await workspace.post(req,res,p,body,send))return;
  match=p.match(/^\/api\/products\/([a-zA-Z0-9-]+)\/moderation$/);
  if(match){
   if(!owner(req))fail(403,'Нужна ссылка оператора.');
   if(!['published','rejected'].includes(body.status))fail(400,'Выберите решение.');
   if(!productFor(match[1]))fail(404,'Карточка не найдена.');
   if(!Number.isSafeInteger(body.revision))fail(409,'Обновите очередь: нужна актуальная редакция карточки.');
   const changed=db.prepare('UPDATE products SET status=?,review_note=? WHERE id=? AND revision=?').run(body.status,body.status==='rejected'?text(body.reason,700):'',match[1],body.revision);
   if(!changed.changes)fail(409,'Продавец изменил карточку. Обновите очередь и проверьте новую редакцию.');
   return send(res,200,{status:body.status});
  }
  if(p==='/api/sellers'){
   const name=text(body.name,100);if(name.length<2)fail(400,'Укажите имя продавца или название организации.');
   return send(res,201,transaction(()=>once(body,'seller',hash(name),()=>{
    rate(req,'seller');const id=uuid();const key=randomBytes(32).toString('hex');
    db.prepare('INSERT INTO sellers VALUES(?,?,?,?)').run(id,hash(key),name,now());
    return {id,token:key};
   })));
  }
  match=p.match(/^\/api\/sellers\/([a-f0-9-]+)\/products(?:\/([a-f0-9-]+))?$/);
  if(match){
   const seller=sellerFor(req);if(!seller||seller.id!==match[1])fail(403,'Нужна ссылка продавца.');
   const data={name:text(body.name,160),title:text(body.title,250),desc:text(body.desc,1800),kind:text(body.kind,60),spec:text(body.spec,500),price:text(body.price,300),delivery:text(body.delivery,300),limits:text(body.limits,700),actions:Array.isArray(body.actions)?body.actions.filter(a=>actions.includes(a)):[]};
   data.owner=text(body.owner,100);if(!data.owner || /^(уточняется|неизвестно|не указан)$/iu.test(data.owner))fail(400,'Укажите подтверждённого правообладателя. Пока он неизвестен, оставьте карточку в черновике.');data.industry=[text(body.industry,80)||'Машиностроение'];data.tasks=[seedTasks.has(body.taskGroup)?body.taskGroup:(seedTasks.has(body.title)?body.title:'Другая задача')];data.readiness=text(body.readiness,80)||'Требует проверки применимости';data.market=text(body.market,80)||'Специализированное применение';data.specs=data.spec.split('\n').map(s=>{const i=s.indexOf(':');return i>0?[s.slice(0,i),s.slice(i+1).trim(),'']:[s,'',''];});data.uses=[text(body.uses,400)||data.title];data.process=data.delivery;
   if(!data.name||!data.title||!data.desc||!data.spec||!data.price||!data.delivery||!data.limits||!data.actions.length)fail(400,'Заполните описание, характеристики, условия и ограничения.');
   if(body.clearance!==true)fail(400,'Подтвердите допуск сведений к публикации.');
   const room=text(body.room||'avrora',40);
   const existing=match[2]?productFor(match[2]):null;if(match[2]&&(!existing||existing.seller_id!==seller.id))fail(404,'Карточка не найдена.');
   return send(res,201,transaction(()=>once(body,'product',hash(JSON.stringify([seller.id,room,data,existing?.id])),()=>{
    rate(req,'product');const id=existing?.id||uuid();const created=now();data.maker=text(body.maker,100)||'Не указан';
    if(existing){
     db.prepare('UPDATE tickets SET product_snapshot=? WHERE product_id=? AND product_snapshot IS NULL').run(JSON.stringify(packProduct(existing)),id);
     db.prepare("UPDATE products SET data=?,status='pending',review_note='',revision=revision+1 WHERE id=?").run(JSON.stringify(data),id);
    }
    else db.prepare('INSERT INTO products(id,seller_id,room,data,created) VALUES(?,?,?,?,?)').run(id,seller.id,room,JSON.stringify(data),created);
    return {product:packProduct(productFor(id))};
   })));
  }
  if(p==='/api/tickets'){
   const product=productFor(text(body.productId,50));
   if(!product||product.status!=='published'||!JSON.parse(product.data).actions.includes(body.action))fail(400,'Выберите доступное действие в опубликованной карточке.');
   const company=text(body.company,100),message=text(body.message,5000),quantity=text(body.quantity,150);
   const brief=Object.fromEntries(['base','purpose','spec','deadline'].map(k=>[k,text(body.brief?.[k],500)]));
   const sourceDemand=demands.validateLink(body.demandRef,product);
   if(company.length<2||message.length<10||!quantity||body.consent!==true)fail(400,'Укажите организацию, объём и задачу. Подтвердите передачу запроса.');
   const fingerprint=hash(JSON.stringify([product.id,company,body.action,quantity,message,brief,sourceDemand?.id]));
   return send(res,201,transaction(()=>once(body,'ticket',fingerprint,()=>{
    rate(req,'ticket');const id=uuid();const key=randomBytes(32).toString('hex');
    db.prepare('INSERT INTO tickets(id,token_hash,product_id,company,action,quantity,message,created,brief,product_snapshot) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,hash(key),product.id,company,body.action,quantity,message,now(),JSON.stringify(brief),JSON.stringify(packProduct(product)));
    demands.link(sourceDemand,id,key);
    return {id,token:key,number:packTicket({id}).number};
   })));
  }
  match=p.match(/^\/api\/tickets\/([a-f0-9-]+)\/messages$/);
  if(match){
   const t=db.prepare('SELECT * FROM tickets WHERE id=?').get(match[1]);if(!t)fail(404,'Обращение не найдено.');
   const role=canRead(req,t);const content=text(body.body,3000);
   if(t.status==='closed')fail(409,'Обращение закрыто. Представитель может вернуть его в работу.');
   if(!content)fail(400,'Введите сообщение.');
   return send(res,201,transaction(()=>once(body,'message',hash(JSON.stringify([t.id,role,content])),()=>{
    rate(req,'message');const id=uuid();const created=now();
    db.prepare('INSERT INTO messages VALUES(?,?,?,?,?,?)').run(id,t.id,role,content,created,body.clientId);
    db.prepare('UPDATE tickets SET status=? WHERE id=?').run(role==='visitor'?'review':'answered',t.id);
    return {id,role,body:content,createdAt:created};
   })));
  }
  match=p.match(/^\/api\/tickets\/([a-f0-9-]+)\/status$/);
  if(match){
   const t=db.prepare('SELECT * FROM tickets WHERE id=?').get(match[1]);if(!t)fail(404,'Обращение не найдено.');
   const role=canRead(req,t);
   const ticket=packTicket(t);
   const event=ticketLifecycle.transition(ticket,role,body,now());
   if(event){
    ticket.history.push(event);
    db.prepare('UPDATE tickets SET status=?,history=? WHERE id=?').run(event.status,JSON.stringify(ticket.history),t.id);
   }
   return send(res,200,{status:event?.status||ticket.status,history:ticket.history});
  }
  fail(404,'Страница не найдена.');
 }catch(e){
  if(!e.status)console.error('Request failed',e.code||e.name);
  if(!res.headersSent)send(res,e.status||500,{error:e.status?e.message:'Не удалось выполнить действие. Повторите позже.'});
 }
});
const port=Number(process.env.PORT||8795);
const host=process.env.HOST||'0.0.0.0';
server.listen(port,host,()=>{
 writeFileSync(path.join(runtime,'owner-local-url.txt'),'http://127.0.0.1:'+port+'/#/admin/'+ownerKey,{mode:0o600});
 console.log('ORBITA ready on http://127.0.0.1:'+port);
});
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>server.close(()=>{db.close();process.exit(0);}));
