import {randomBytes} from 'node:crypto';

export function initDemands(db,{uuid,now,hash,fail,transaction,once,rate,owner,token,productFor,packProduct}){
 db.exec(`CREATE TABLE IF NOT EXISTS demands(id TEXT PRIMARY KEY,token_hash TEXT NOT NULL,room TEXT NOT NULL,data TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'new',suggestions TEXT NOT NULL DEFAULT '[]',created TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS demand_messages(id TEXT PRIMARY KEY,demand_id TEXT NOT NULL REFERENCES demands(id),role TEXT NOT NULL,body TEXT NOT NULL,created TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS demand_links(demand_id TEXT NOT NULL REFERENCES demands(id),ticket_id TEXT NOT NULL UNIQUE REFERENCES tickets(id),ticket_token TEXT NOT NULL,PRIMARY KEY(demand_id,ticket_id));
 CREATE INDEX IF NOT EXISTS demands_room ON demands(room,created);`);
 const clean=(v,max)=>typeof v==='string'?v.trim().slice(0,max):'';
 const row=id=>db.prepare('SELECT * FROM demands WHERE id=?').get(id);
 const pack=d=>({...JSON.parse(d.data),id:d.id,number:'ЗАД-'+d.id.slice(0,8).toUpperCase(),status:d.status,createdAt:d.created});
 function auth(req,d){if(!d)fail(404,'Задача не найдена.');if(owner(req))return 'operator';if(token(req)&&hash(token(req))===d.token_hash)return 'visitor';fail(404,'Задача не найдена или ссылка доступа неверна.');}
 function get(req,id){const d=row(id),role=auth(req,d);const suggestions=JSON.parse(d.suggestions).map(id=>{const p=productFor(id);return p?.status==='published'&&p.room===d.room?packProduct(p):{id,unavailable:true};});
  const links=db.prepare('SELECT l.*,t.status,t.created FROM demand_links l JOIN tickets t ON t.id=l.ticket_id WHERE demand_id=? ORDER BY t.rowid DESC').all(id).map(l=>({id:l.ticket_id,number:'ОРБ-'+l.ticket_id.slice(0,8).toUpperCase(),status:l.status,...(role==='visitor'?{token:l.ticket_token}:{})}));
  return {demand:pack(d),role,suggestions,links,messages:db.prepare('SELECT id,role,body,created AS createdAt FROM demand_messages WHERE demand_id=? ORDER BY rowid').all(id)};
 }
 function getRoute(req,url,res,send){
  if(url.pathname==='/api/admin/demands'){if(!owner(req))fail(403,'Нужен доступ оператора.');const room=clean(url.searchParams.get('room')||'avrora',40);send(res,200,{demands:db.prepare('SELECT * FROM demands WHERE room=? ORDER BY rowid DESC LIMIT 200').all(room).map(pack)});return true;}
  const m=/^\/api\/demands\/([a-f0-9-]+)$/.exec(url.pathname);if(!m)return false;send(res,200,get(req,m[1]));return true;
 }
 function post(req,res,path,body,send){
  if(path==='/api/demands'){
   const data={company:clean(body.company,100),title:clean(body.title,180),task:clean(body.task,1800),criteria:clean(body.criteria,700),constraints:clean(body.constraints,700),industry:clean(body.industry,100),deadline:clean(body.deadline,150)};
   if(data.company.length<2||data.title.length<5||data.task.length<15||data.criteria.length<5||body.consent!==true)fail(400,'Укажите организацию, задачу, условия и критерий успеха. Подтвердите передачу оператору.');
   const room=clean(body.room||'avrora',40);
   const result=transaction(()=>once(body,'demand',hash(JSON.stringify([data,room])),()=>{rate(req,'demand');const id=uuid(),key=randomBytes(32).toString('hex');db.prepare('INSERT INTO demands(id,token_hash,room,data,created) VALUES(?,?,?,?,?)').run(id,hash(key),room,JSON.stringify(data),now());return {id,token:key,number:pack({...{id},data:JSON.stringify(data)}).number};}));
   send(res,201,result);return true;
  }
  const m=/^\/api\/demands\/([a-f0-9-]+)\/(messages|suggestions|status)$/.exec(path);if(!m)return false;
  const d=row(m[1]),role=auth(req,d),action=m[2];
  if(action==='status'){if(role!=='operator')fail(403,'Статус меняет оператор.');if(!['new','review','proposed','closed'].includes(body.status))fail(400,'Неизвестный статус.');if(body.status==='proposed'&&!JSON.parse(d.suggestions).length)fail(400,'Сначала предложите решения.');db.prepare('UPDATE demands SET status=? WHERE id=?').run(body.status,d.id);send(res,200,{status:body.status});return true;}
  if(d.status==='closed')fail(409,'Задача закрыта. Оператор может вернуть её в работу.');
  if(action==='messages'){
   const content=clean(body.body,3000);if(!content)fail(400,'Введите сообщение.');
   const result=transaction(()=>once(body,'demand-message',hash(JSON.stringify([d.id,role,content])),()=>{rate(req,'demand-message');const id=uuid(),createdAt=now();db.prepare('INSERT INTO demand_messages VALUES(?,?,?,?,?)').run(id,d.id,role,content,createdAt);if(role==='visitor')db.prepare("UPDATE demands SET status='review' WHERE id=?").run(d.id);return {id,role,body:content,createdAt};}));send(res,201,result);return true;
  }
  if(role!=='operator')fail(403,'Решения предлагает оператор.');
  const ids=Array.isArray(body.productIds)?[...new Set(body.productIds)]:[];const note=clean(body.note,1800);
  if(!ids.length||ids.length>3||note.length<10)fail(400,'Выберите от одного до трёх решений и поясните, почему их стоит проверить.');
  for(const id of ids){const p=typeof id==='string'?productFor(id):null;if(!p||p.status!=='published'||p.room!==d.room)fail(409,'Одно из решений недоступно. Обновите каталог подбора.');}
  const result=transaction(()=>once(body,'demand-suggestions',hash(JSON.stringify([d.id,ids,note])),()=>{rate(req,'demand-suggestions');db.prepare("UPDATE demands SET suggestions=?,status='proposed' WHERE id=?").run(JSON.stringify(ids),d.id);db.prepare('INSERT INTO demand_messages VALUES(?,?,?,?,?)').run(uuid(),d.id,'operator',note,now());return {ok:true};}));send(res,200,result);return true;
 }
 function validateLink(ref,product){if(!ref)return null;const d=row(clean(ref.id,50));if(!d||typeof ref.token!=='string'||hash(ref.token)!==d.token_hash)fail(403,'Нужна личная ссылка исходной задачи.');if(d.status==='closed')fail(409,'Исходная задача закрыта.');if(d.room!==product.room||!JSON.parse(d.suggestions).includes(product.id))fail(400,'Решение не включено в подбор по этой задаче.');return d;}
 function link(d,ticketId,ticketToken){if(d)db.prepare('INSERT INTO demand_links VALUES(?,?,?)').run(d.id,ticketId,ticketToken);}
 function source(ticketId){const d=db.prepare('SELECT d.* FROM demands d JOIN demand_links l ON l.demand_id=d.id WHERE l.ticket_id=?').get(ticketId);return d?{id:d.id,number:pack(d).number,title:pack(d).title}:null;}
 return {getRoute,post,validateLink,link,source};
}
