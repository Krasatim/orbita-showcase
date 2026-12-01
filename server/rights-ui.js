// Preparation of a fixed licence fee from documented per-unit royalties.
const rightsInputs = [
  ['unitRate','Вознаграждение за единицу, ₽','Договор-аналог, пункт и дата; чем сопоставимы права, срок и поддержка'],
  ['annualUnits','Количество единиц в год','План выпуска заказчика, период и дата'],
  ['years','Полных лет использования','Проект лицензии и срок действия прав'],
  ['discount','Годовая ставка дисконтирования, %','Обоснование ставки для валюты, рисков и периода'],
  ['annualCost','Расходы правообладателя в год, ₽','Смета сопровождения за год; ноль требует обоснования'],
  ['initialCost','Разовые расходы правообладателя, ₽','Смета передачи документации и запуска']
];
function rightsMarkup(product='') {
  return `<form id="rights-calc"><p>Ориентир разовой платы за лицензию по сопоставимой ставке за единицу. Объём и затраты одинаковы по годам, платежи — в конце года. Для отчуждения исключительного права нужна отдельная оценка.</p>
  <label>Разработка и объём предоставляемых прав<input name="scope" maxlength="450" value="${esc(product)}" required></label>
  ${rightsInputs.map(([key,label,hint])=>`<div class="grid"><label>${label}<input name="${key}" type="number" min="${key==='years'?1:0}" max="${key==='years'?100:key==='discount'?1000:1000000000}" step="${key==='years'?'1':'any'}" required></label><label>Основание<input name="${key}Source" placeholder="${hint}" maxlength="220" required></label></div>`).join('')}
  <p>Методическая основа — <a href="https://rospatent.gov.ru/ru/commercialization" target="_blank" rel="noreferrer">материалы Роспатента и ФСО XI</a>.</p><p>Указывайте ссылки или реквизиты открытых материалов. Исходные данные расчёта остаются на этой странице.</p><button>Рассчитать платёж</button></form><div id="rights-result" role="status"></div>`;
}
function rightsCalculation(v){
  const annual=v.unitRate*v.annualUnits, factor=v.discount===0?v.years:-Math.expm1(-v.years*Math.log1p(v.discount/100))/(v.discount/100);
  const fee=annual*factor, costs=v.initialCost+v.annualCost*factor;
  if (![annual,fee,costs].every(x=>Number.isFinite(x)&&x<=1e12)) throw Error('Суммы превышают диапазон расчёта.');
  return {annual,fee,costs,net:fee-costs};
}
function rightsTextFile(name,paragraphs){
  // RTF escapes all user-supplied text, including control words and braces.
  const encode=value=>String(value).split('').map(ch=>{
    const n=ch.charCodeAt(0);
    if(ch==='\n')return '\\line ';
    if('\\{}'.includes(ch))return '\\'+ch;
    if(n>=128)return '\\u'+(n>32767?n-65536:n)+'?';
    return n<32?' ':ch;
  }).join('');
  const contents='{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Arial;}}\\uc1\\f0\\fs24 '+paragraphs.map(encode).join('\\par\n')+'}';
  const url=URL.createObjectURL(new Blob([contents],{type:'application/rtf'}));
  const a=document.createElement('a');a.href=url;a.download=name+'.rtf';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
}
function bindRightsCalc(d=null){
 const f=document.getElementById('rights-calc');if(!f)return;
 const result=document.getElementById('rights-result');
 const fmt=n=>n.toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽';
 f.oninput=()=>result.replaceChildren();
 f.onsubmit=e=>{
  e.preventDefault();const fields=Object.fromEntries(new FormData(f));
  if(Object.values(fields).some(x=>!String(x).trim())){result.textContent='Заполните значения и их основания.';return;}
  const values=Object.fromEntries(rightsInputs.map(([k])=>[k,Number(fields[k])]));
  let r;try{r=rightsCalculation(values);}catch(err){result.textContent=err.message;return;}
  const rows=['Расчёт лицензионного предложения','Объект и права: '+fields.scope,...rightsInputs.map(([k,title])=>title+': '+fields[k]+'. Основание: '+fields[k+'Source']),
   'Плата за год = ставка за единицу × годовой объём: '+fmt(r.annual),
   'Эквивалент разового платежа = сумма годовых платежей, дисконтированных к началу срока: '+fmt(r.fee),
   'Приведённые затраты владельца: '+fmt(r.costs),'Остаток до налогов: '+fmt(r.net),
   'Расчёт для переговоров по данным пользователя. Прогноз выпуска, сопоставимость ставки и полномочия владельца требуют проверки.'];
  result.innerHTML=`<h3>Ориентир разового платежа · ${fmt(r.fee)}</h3><p>Платежи за год · ${fmt(r.annual)}. Приведённые затраты · ${fmt(r.costs)}. Остаток правообладателя до налогов · ${fmt(r.net)}.</p><button type="button" id="rights-memo">Скачать обоснование для себя</button>${d?'<button type="button" id="rights-use">Перенести сумму и предмет в черновик условий</button>':''}`;
  document.getElementById('rights-memo').onclick=()=>rightsTextFile('Обоснование лицензионного платежа',rows);
  if(d)document.getElementById('rights-use').onclick=()=>{
   const terms=document.getElementById('workspace-terms-form');if(!terms)return;
   terms.elements.payMode.value='Разовый платёж';terms.elements.payMode.dispatchEvent(new Event('change'));terms.elements.amount.value=r.fee.toFixed(2);terms.elements.subject.value=fields.scope;terms.elements.payment.value='Предлагаемый разовый лицензионный платёж. Срок и порядок перечисления подлежат согласованию.';
   terms.dispatchEvent(new Event('input',{bubbles:true}));terms.closest('details').open=true;terms.elements.amount.focus();
  };
 };
}
const licenceTerms={objectRef:'Объект прав и документ-основание',method:'Разрешённые способы использования',territory:'Территория',period:'Срок лицензии',licenceKind:'Вид лицензии',parties:'Стороны, полномочия и реквизиты',registration:'Госрегистрация и обязанности сторон, если применимо'};
function prepareDealFile(d,v,kind){
 const t=v.terms;
 const lines=[kind,'Проект для проверки сторонами',d.ticket.number+' · версия условий '+v.number,
  'Карточка: '+d.product.name,'Правообладатель по карточке: '+(d.product.owner||'требует уточнения'),'Организация заказчика: '+d.ticket.company,
  'Формат обращения: '+(labels[d.ticket.action]||d.ticket.action),
  'Статус рабочей версии: '+['seller','visitor'].map(k=>workspaceParty[k]+' — '+(v.accepted.includes(k)?'подтвердил':'ожидает')).join(', ')];
 const val=key=>t[key]||'[требует заполнения]';
 if(kind.startsWith('Проект'))lines.push(
   '1. Предмет. Лицензиар предоставляет лицензиату право использования следующего объекта: '+val('objectRef')+'. Предмет обращения: '+val('subject')+'.',
   '2. Пределы использования. Способы: '+val('method')+'. Вид лицензии: '+val('licenceKind')+'. Территория: '+val('territory')+'. Срок: '+val('period')+'. Ограничения: '+val('rights')+'.',
   '3. Вознаграждение: '+orbitaPayment.describe(t)+'. Условия платежей: '+val('payment')+'. Плательщик: '+val('payer')+'. Налоговые условия: [согласовать].',
   '4. Передача материалов. Объём: '+val('volume')+'. Способ: '+val('logistics')+'. Срок передачи: '+val('deadline')+'. Приёмка: '+val('acceptance')+'.',
   '5. Действия по регистрации: '+val('registration')+'.',
   '6. Стороны и полномочия: '+val('parties')+'.');
 const fields=kind.startsWith('Проект')?{}:{...workspaceTermLabels,...(d.ticket.action==='license'?licenceTerms:{})};
 for(const [key,name] of Object.entries(fields))lines.push(name+': '+(t[key]||'[заполнить или обосновать неприменимость]'));
 if(kind==='Протокол переговоров' && d.ticket.action==='license')lines.push('Вознаграждение: '+orbitaPayment.describe(t));
 if(kind.startsWith('Проект') && !t.payMode && t.rate)lines.push('Указанная в версии ставка: '+t.rate+' %. База начисления, отчётность и сочетание с разовой суммой: '+val('payment')+'.');
 if(kind.startsWith('Проект'))lines.push('До подписания проверить принадлежность и срок прав, право распоряжения, налоги и порядок расчётов, документы передачи, конфиденциальность, ответственность, прекращение и регистрацию предоставления права при необходимости.','Лицензиар __________________    Лицензиат __________________');
 else lines.push('Следующий шаг: сверить условия с уполномоченными представителями сторон.');
 lines.push('Подтверждение версии в кабинете фиксирует ход обсуждения. Этот файл не подписан.');rightsTextFile(d.ticket.number+' — '+kind+' — '+v.number,lines);
}
