const workspaceProjectText = {
  task: 'Задача', application: 'Применение', criteria: 'Критерии испытаний',
  rights: 'Права и ограничения', decision: 'Решение о внедрении', notes: 'Заметки'
};
const workspaceProjectCosts = {
  preparation: 'Подготовка, ₽', sample: 'Образец, ₽', testing: 'Испытания, ₽',
  units: 'Количество изделий', unitCost: 'Цена за изделие, ₽'
};
const workspaceTermLabels = {
  subject: 'Предмет', volume: 'Объём', deadline: 'Срок', acceptance: 'Критерии приёмки',
  logistics: 'Логистика', rights: 'Права и ограничения', payment: 'Порядок оплаты',
  amount: 'Сумма, ₽', rate: 'Ставка, %', payer: 'Плательщик'
};
const workspaceParty = { seller: 'Продавец', visitor: 'Покупатель' };

function workspaceNumber(name, label, value) {
  return `<label>${esc(label)}<input name="${name}" type="text" inputmode="decimal" maxlength="1000" value="${esc(value ?? '')}"></label>`;
}

function workspaceVersionMarkup(version) {
  const confirmations = ['seller', 'visitor'].map(role =>
    `${workspaceParty[role]} — ${version.accepted.includes(role) ? 'подтверждено' : 'ожидает подтверждения'}`
  );
  return `<p><strong>Версия ${version.number}</strong> · ${workspaceParty[version.author] || ''}</p>
    <dl>${Object.entries(workspaceTermLabels).map(([key, label]) =>
      `<dt>${esc(label)}</dt><dd>${esc(version.terms[key] || '—')}</dd>`).join('')}</dl>
    <p>${esc(confirmations.join(' · '))}</p>`;
}

function workspaceTermsMarkup(d) {
  const latest = d.versions.at(-1);
  const party = d.role === 'seller' || d.role === 'visitor';
  const initial = latest?.terms || { subject: d.product?.title, volume: d.ticket.quantity };
  const license=d.ticket.action==='license';
  const gaps=latest?(license?orbitaPayment.missing(latest.terms):(latest.terms.amount===''?['сумма']:[])):[];
  const canAccept = party && latest && !gaps.length && !latest.accepted.includes(d.role);
  return `<div id="workspace-terms-body">
    <p>Подтверждение относится к рабочей версии условий и не заменяет подписание договора.</p>
    ${latest ? workspaceVersionMarkup(latest) : '<p>Версий условий пока нет.</p>'}
    ${canAccept ? '<form id="workspace-accept-form"><button type="submit">Подтвердить текущую версию</button></form>' : ''}
    ${latest&&license?'<p>Вознаграждение: '+esc(orbitaPayment.describe(latest.terms))+'</p>':''}
    ${party&&gaps.length?'<p>Для подтверждения дополните: '+esc(gaps.join(', '))+'.</p>':''}
    ${latest ? '<button type="button" id="deal-protocol">Скачать протокол переговоров</button>':''}
    ${latest && d.ticket.action==='license' ? '<button type="button" id="deal-agreement">Скачать проект лицензионного договора</button>':''}
    ${latest && d.ticket.action==='license' ? '<dl>'+Object.entries(licenceTerms).map(([k,label])=>'<dt>'+label+'</dt><dd>'+esc(latest.terms[k]||'Требует уточнения')+'</dd>').join('')+'</dl>':''}
    ${latest ? '<button id="workspace-terms-download" type="button">Скачать рабочий лист, не договор</button>' : ''}
    ${d.versions.length > 1 ? `<details><summary>История версий</summary>${d.versions.slice(0,-1).reverse()
      .map(version => `<section>${workspaceVersionMarkup(version)}</section>`).join('')}</details>` : ''}
    ${party ? `<form id="workspace-terms-form">
      <h3>${latest ? 'Предложить новую версию' : 'Предложить условия'}</h3>
      ${license?'<label>Форма оплаты<select name="payMode">'+['Разовый платёж','За единицу','Доля выручки'].map(x=>'<option '+(orbitaPayment.mode(initial)===x?'selected':'')+'>'+x+'</option>').join('')+'</select></label>':''}
      ${Object.entries(workspaceTermLabels).map(([key, label]) =>
        ['amount','rate'].includes(key) ? workspaceNumber(key, label, initial[key]) : area(key, label, initial[key] ?? '', !license && key !== 'payer')
      ).join('')}
      ${license?workspaceNumber('unitFee','Ставка за единицу, ₽',initial.unitFee)+area('paymentBase','Единица выпуска или база выручки',initial.paymentBase||'',false):''}
      ${d.ticket.action==='license'?Object.entries(licenceTerms).map(([k,label])=>area(k,label,initial[k]||'',false)).join(''):''}
      <button type="submit">Отправить версию условий</button>
    </form>` : '<p>Условия предлагают и подтверждают стороны обращения.</p>'}
  </div>`;
}

function workspaceMarkup(d) {
  return `${d.role==='seller' && d.ticket.action==='license' ? '<details class="panel"><summary>Обосновать цену лицензии</summary>'+rightsMarkup(d.product.name)+'</details>':''}<details class="panel">
    <summary>План внедрения · 5 шагов</summary>
    <button id="workspace-project-refresh" type="button">Загрузить сохранённый план (заменит введённое)</button>
    <form id="workspace-project-form">
      <h3>1. Задача</h3>${area('task', workspaceProjectText.task, d.project.task ?? '', false)}
      <h3>2. Применимость</h3>${area('application', workspaceProjectText.application, d.project.application ?? '', false)}
      ${area('criteria', workspaceProjectText.criteria, d.project.criteria ?? '', false)}
      <h3>3. Права</h3>${area('rights', workspaceProjectText.rights, d.project.rights ?? '', false)}
      <h3>4. Экономика</h3>
      ${Object.entries(workspaceProjectCosts).map(([key, label]) => workspaceNumber(key, label, d.project[key])).join('')}
      <p id="workspace-estimate" aria-live="polite"></p>
      <h3>5. Первая проверка</h3>${area('decision', workspaceProjectText.decision, d.project.decision ?? '', false)}
      ${area('notes', workspaceProjectText.notes, d.project.notes ?? '', false)}
      <button type="submit">Сохранить план</button>
      <p id="workspace-project-status" role="status" hidden></p>
    </form>
  </details>
  <details class="panel"><summary>Условия сотрудничества</summary>
    <button id="terms-update" type="button" hidden>Обновить условия</button>
    ${workspaceTermsMarkup(d)}
  </details>`;
}

function bindWorkspace(d, ticketId, token) {
  const endpoint = '/api/tickets/' + ticketId;
  bindRightsCalc(d);
  const section = document.getElementById('workspace-section');
  const active = () => section.isConnected;
  const find = id => section.querySelector('#' + id);
  const projectForm = find('workspace-project-form');
  const estimate = find('workspace-estimate');
  const projectStatus = find('workspace-project-status');
  const projectRefresh = find('workspace-project-refresh');
  const termsRefresh = find('terms-update');
  function updateEstimate() {
    const values = Object.keys(workspaceProjectCosts).map(key => {
      const input = projectForm.elements.namedItem(key).value.trim().replace(',', '.');
      return /^\d+(?:\.\d+)?$/.test(input) ? Number(input) : NaN;
    });
    const [preparation, sample, testing, units, unitCost] = values;
    const total = preparation + sample + testing + units * unitCost;
    estimate.textContent = 'Предварительный расчёт — ' +
      (Number.isFinite(total) ? money(total) : 'нужны значения всех пяти полей');
  }
  projectForm.addEventListener('input', () => {
    projectStatus.hidden = true;
    updateEstimate();
  });
  updateEstimate();
  projectRefresh.addEventListener('click', async () => {
    projectRefresh.disabled = true;
    try {
      const current = await api(endpoint, token);
      if (!active()) return;
      if (current.revision >= d.revision) {
        d.project = current.project;
        d.revision = current.revision;
        for (const key of [...Object.keys(workspaceProjectText), ...Object.keys(workspaceProjectCosts)]) {
          projectForm.elements.namedItem(key).value = d.project[key] ?? '';
        }
        updateEstimate();
        projectStatus.textContent = 'Загружен сохранённый план.';
        projectStatus.hidden = false;
      }
    } catch (e) {
      if (active()) error(e);
    } finally {
      if (active()) projectRefresh.disabled = false;
    }
  });
  form('workspace-project-form', async (data, clientId) => {
    const result = await api(endpoint + '/project', token, { clientId, revision: d.revision, data });
    if (!active()) return;
    d.project = result.project;
    d.revision = result.revision;
    projectStatus.textContent = 'План сохранён.';
    projectStatus.hidden = false;
  });

  function redrawTerms(preserveDraft = false) {
    const previousDraft = find('workspace-terms-form');
    const dirty = preserveDraft && previousDraft?.dataset.dirty === 'true';
    const values = dirty ? Array.from(new FormData(previousDraft)) : [];
    find('workspace-terms-body').outerHTML = workspaceTermsMarkup(d);
    bindTerms();
    const newDraft = find('workspace-terms-form');
    if (dirty && newDraft) {
      for (const [key, value] of values) newDraft.elements.namedItem(key).value = value;
      newDraft.elements.payMode?.dispatchEvent(new Event('change'));
      newDraft.dataset.dirty = 'true';
    }
  }
  termsRefresh.addEventListener('click', async () => {
    termsRefresh.disabled = true;
    try {
      const current = await api(endpoint, token);
      if (!active()) return;
      if ((current.versions.at(-1)?.number ?? 0) >= (d.versions.at(-1)?.number ?? 0)) {
        d.versions = current.versions;
        redrawTerms(true);
      }
      termsRefresh.hidden = true;
    } catch (e) {
      if (active()) error(e);
    } finally {
      if (active()) termsRefresh.disabled = false;
    }
  });
  const termsDetails = termsRefresh.closest('details');
  termsDetails.addEventListener('toggle', () => {
    if (active() && termsDetails.open && find('workspace-terms-form')?.dataset.dirty !== 'true') {
      termsRefresh.click();
    }
  });

  function bindTerms() {
    const latest = d.versions.at(-1);
    function updateTerms(version, preserveDraft = false) {
      const index = d.versions.findIndex(item => item.id === version.id);
      if (index === -1) d.versions.push(version);
      else d.versions[index] = version;
      redrawTerms(preserveDraft);
    }
    const termsForm = find('workspace-terms-form');
    if (termsForm) {
      const selector=termsForm.elements.payMode;
      if(selector){
        const sync=()=>{for(const [key,visible] of Object.entries({amount:selector.value==='Разовый платёж',rate:selector.value==='Доля выручки',unitFee:selector.value==='За единицу',paymentBase:selector.value!=='Разовый платёж'})){const el=termsForm.elements[key];el.disabled=!visible;el.closest('label').hidden=!visible;}};
        selector.addEventListener('change',sync);sync();
      }
      termsForm.addEventListener('input', () => { termsForm.dataset.dirty = 'true'; });
      form('workspace-terms-form', async (terms, clientId) => {
        const result = await api(endpoint + '/terms', token, { clientId, baseVersion: latest?.number ?? 0, terms });
        if (!active()) return;
        updateTerms(result.version);
      });
    }
    if (find('workspace-accept-form')) {
      form('workspace-accept-form', async (_data, clientId) => {
        const result = await api(endpoint + '/accept', token, { clientId, versionId: latest.id });
        if (!active()) return;
        updateTerms(result.version, true);
      });
    }
    find('deal-protocol')?.addEventListener('click',()=>prepareDealFile(d,latest,'Протокол переговоров'));
    find('deal-agreement')?.addEventListener('click',()=>prepareDealFile(d,latest,'Проект лицензионного договора'));
    find('workspace-terms-download')?.addEventListener('click', () => {
      download('orbita-terms-' + latest.number + '.txt', [
        'ОРБИТА — рабочий лист, не договор',
        `Обращение ${d.ticket.number || ticketId}. Версия ${latest.number}.`,
        ...Object.entries(workspaceTermLabels).map(([key, label]) =>
          `${label} — ${latest.terms[key] || '—'}`),
        ...['seller','visitor'].map(role =>
          `${workspaceParty[role]} — ${latest.accepted.includes(role) ? 'подтверждено' : 'ожидает подтверждения'}`)
      ].join('\n'));
    });
  }
  bindTerms();
}
