/* Identical checks for shared and offline workspaces. */
globalThis.orbitaPayment = (() => {
  const present = v => typeof v === 'string' && !!v.trim() && !/^(?:уточняется|уточнить|согласовать|по согласованию|неизвестно|не указан[оа]?|[-—?]+)[.!…]?$/iu.test(v.trim());
  function mode(t){return t.payMode || (Number(t.rate)>0?'Доля выручки':'Разовый платёж');}
  function missing(t){
    const required={subject:'предмет',objectRef:'объект прав',method:'способы использования',territory:'территория',period:'срок лицензии',licenceKind:'вид лицензии',payment:'порядок расчётов'};
    const gaps=Object.entries(required).filter(([k])=>!present(t[k])).map(([,l])=>l);
    const pay=mode(t);
    if(pay==='Разовый платёж'){
      if(t.amount==null||t.amount===''||!Number.isFinite(Number(t.amount))||Number(t.amount)<0)gaps.push('сумма');
    }else if(pay==='За единицу'||pay==='Доля выручки'){
      const value=Number(pay==='За единицу'?t.unitFee:t.rate);
      if(!Number.isFinite(value)||value<=0||(pay==='Доля выручки'&&value>100))gaps.push('положительная ставка');
      if(!present(t.paymentBase))gaps.push(pay==='За единицу'?'единица выпуска':'база выручки');
    }else gaps.push('форма оплаты');
    return gaps;
  }
  function describe(t){
    const pay=mode(t);
    if(pay==='За единицу')return (t.unitFee||'[…]')+' ₽ за единицу: '+(t.paymentBase||'[…]');
    if(pay==='Доля выручки')return (t.rate||'[…]')+' % от базы: '+(t.paymentBase||'[…]');
    return (t.amount||'[…]')+' ₽, разовый платёж';
  }
  return {mode,missing,describe};
})();
