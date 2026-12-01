/* Shared transition rules for server and offline mode. Legacy closed tickets may be reopened by a representative. */
const ticketLifecycle = {
 labels: {review:'Принята в работу', rejected:'Отказ', cancelled:'Отмена заказчиком', success:'Успешное завершение'},
 counts(tickets){
  const counts={'Ожидают решения':0,'Приняты в работу':0,'Отказ':0,'Отменены':0,'Успешно завершены':0,'Архив без исхода':0};
  const names={review:'Приняты в работу',cancelled:'Отменены',success:'Успешно завершены',rejected:'Отказ'};
  for(const ticket of tickets){
   const state=names[ticket.history?.at(-1)?.outcome] || (ticket.status==='closed'?'Архив без исхода':'Ожидают решения');
   counts[state]++;
  }
  return counts;
 },
 transition(ticket,role,body,createdAt){
  const outcome=body.outcome || (body.status==='review'?'review':'');
  const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
  if(role==='visitor' && outcome!=='cancelled')fail(403,'Заказчик может отменить только собственную заявку.');
  if(role!=='visitor' && outcome==='cancelled')fail(403,'Отмена доступна заказчику.');
  if(!Object.hasOwn(this.labels,outcome))fail(400,'Выберите исход обращения.');
  const reason=String(body.reason||'').trim().slice(0,700);
  if(outcome!=='review' && !reason)fail(400,'Укажите причину или результат завершения.');
  const history=ticket.history || [];
  const last=history.at(-1);
  if(last?.outcome===outcome && last.role===role && last.reason===reason)return null;
  if(ticket.status==='closed' && (last || outcome!=='review'))fail(409,'Обращение уже закрыто.');
  if(outcome==='review' && history.some(e=>e.outcome==='review'))return null;
  return {outcome,status:outcome==='review'?'review':'closed',reason,role,createdAt};
 }
};
if(typeof module!=='undefined' && module.exports)module.exports=ticketLifecycle;
