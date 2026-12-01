/* Public catalog, discovery and comparison. */
const catalogActions = ['buy', 'license', 'adapt', 'consult'];
const catalogActionHelp = {
  buy: 'Уточнить объём, цену и условия поставки.',
  license: 'Обсудить права, территорию и условия использования.',
  adapt: 'Проверить возможность доработки под ваши требования.',
  consult: 'Уточнить применимость и выбрать следующий шаг.'
};
const catalogRoom = () => 'room=' + encodeURIComponent(room);
const productUrl = id => '#/product/' + encodeURIComponent(id);
const catalogNormalize = value => String(value ?? '').toLocaleLowerCase('ru').replace(/ё/g, 'е').replace(/(?:rs|рс)[\s‐‑–—-]*(232|485)/g, 'rs$1').replace(/ip[\s‐‑–—-]*(\d{2})/g, 'ip$1').replace(/[^а-яa-z0-9]+/g, ' ').trim();

function catalogProduct(value) {
  const list = source => (Array.isArray(source) ? source : String(source ?? '').split('\n')).filter(Boolean);
  return {
    ...value,
    kind: value.kind || 'Технология',
    industry: list(value.industry),
    uses: list(value.uses),
    tasks: list(value.tasks?.length ? value.tasks : value.title),
    specs: Array.isArray(value.specs) && value.specs.length ? value.specs : value.spec ? [['Характеристики', value.spec]] : [],
    actions: catalogActions.filter(action => value.actions?.includes(action))
  };
}

function trackEvent(kind, data = {}) {
  try {
    api('/api/events', null, { room, kind, ...data }).catch(() => {});
  } catch {}
}

async function loadCatalog() {
  const result = await api('/api/catalog?' + catalogRoom());
  return result.products.map(catalogProduct).sort((a, b) => Number(Boolean(a.example)) - Number(Boolean(b.example)));
}

async function loadCatalogProduct(id) {
  const result = await api('/api/products/' + encodeURIComponent(id) + '?' + catalogRoom());
  return catalogProduct(result.product);
}

const catalogIcon = '<svg aria-hidden="true" width="44" height="44" viewBox="0 0 44 44" fill="none" stroke="currentColor" stroke-width="1.5"><path d="m22 8 15 8-15 8-15-8 15-8Z"/><path d="m7 22 15 8 15-8M7 28l15 8 15-8"/></svg>';

function catalogTools(product) {
  const favorite = state.favorites.includes(product.id);
  const compared = state.compare.includes(product.id);
  return `<div class="actions catalog-tools">
    <button type="button" class="secondary" data-fav="${esc(product.id)}" aria-pressed="${favorite}">${favorite ? '♥ В избранном' : '♡ В избранное'}</button>
    <button type="button" class="secondary" data-compare="${esc(product.id)}" aria-pressed="${compared}">${compared ? '✓ В сравнении' : '+ Сравнить'}</button>
  </div>`;
}

function catalogCard(product, reason = '') {
  return `<article class="card catalog-card">
    <div class="catalog-art art-${esc(product.id)}">${catalogIcon}<span class="tag">${product.example ? 'Условный пример' : esc(product.kind)}</span></div>
    <small>${esc([product.kind, product.code].filter(Boolean).join(' · '))}</small>
    <h2><a href="${productUrl(product.id)}">${esc(product.name)}</a></h2>
    <p>${esc(product.title)}</p>
    ${typeof reason==='string' && reason ? '<p class="notice">'+esc(reason)+'</p>' : ''}
    <div class="product-sectors">${product.industry.map(item => `<span class="tag">${esc(item)}</span>`).join('')}</div>
    <a class="button" href="${productUrl(product.id)}">Подробнее →</a>
    ${catalogTools(product)}
  </article>`;
}

function catalogStatus() {
  return state.compare.length ? `<a class="button secondary" href="#/compare">Сравнить · ${state.compare.length}</a>` : '';
}

function wireCatalogTools(refresh) {
  document.querySelectorAll('[data-fav], [data-compare]').forEach(button => {
    button.onclick = () => {
      const [key, id] = button.dataset.fav ? ['favorites', button.dataset.fav] : ['compare', button.dataset.compare];
      const entries = state[key];
      if (entries.includes(id)) {
        state[key] = entries.filter(item => item !== id);
      } else if (key === 'compare' && entries.length >= 3) {
        error(new Error('Для сравнения можно выбрать до трёх решений.'));
        return;
      } else {
        entries.push(id);
      }
      const errorNode = document.querySelector('#error');
      if (errorNode) errorNode.hidden = true;
      persist();
      updateNav();
      refresh();
      document.querySelector(`[data-${key === 'compare' ? 'compare' : 'fav'}="${CSS.escape(id)}"]`)?.focus();
    };
  });
}

function catalogSearch(value = '', home = false) {
  return `<form id="catalog-search" class="catalog-search">
    <label for="catalog-query" class="visually-hidden">Задача, технология или характеристика</label>
    <input id="catalog-query" name="q" type="search" maxlength="200" value="${esc(value)}" placeholder="Например, вибрация насоса или очистка технической воды">
    <button type="submit">${home ? 'Найти решение' : 'Найти'}</button>
  </form>`;
}

function readCatalogQuery() {
  return new URLSearchParams(location.hash.split('?')[1] || '').get('q') || '';
}

// Compare upper operating-temperature ratings, never storage or ambient figures.
function upperTemperature(product) {
  for (const [name, value] of product.specs) {
    if (!/^рабочая температура$/iu.test(name.trim())) continue;
    const match = /^(?:до\s*)?([+−-]?\d+(?:[.,]\d+)?)\s*°?\s*[cс]$/iu.exec(value.trim());
    if (match) return Number(match[1].replace('−','-').replace(',','.'));
  }
  return null;
}
function temperatureQuery(input) {
  const found = /(?:рабоч\S*\s+)?температур\S*\s*(не ниже|не менее|не выше|не более|выше|ниже|>=|<=|≥|≤|>|<|=)?\s*([+−-]?\d+(?:[.,]\d+)?)\s*(?:°\s*)?[cс](?![а-яa-z])/iu.exec(input);
  if (!found) return {rest:input};
  const op = found[1] || '=';
  const value = Number(found[2].replace(',','.').replace('−','-'));
  const modes={'не ниже':'≥','не менее':'≥','>=':'≥','не выше':'≤','не более':'≤','<=':'≤','выше':'>','ниже':'<'};
  return {rest:input.replace(found[0],' '),value,op:modes[op]||op};
}
function passesTemperature(product, q) {
  if(q.value===undefined) return true;
  const t=upperTemperature(product);
  if(t===null) return false;
  return ({'≥':t>=q.value,'≤':t<=q.value,'>':t>q.value,'<':t<q.value,'=':t===q.value})[q.op];
}
function catalogMatch(product, query) {
  const searchText = catalogNormalize([
    product.name, product.title, product.desc, product.kind, product.code, product.keywords, product.analog,
    ...product.industry, ...product.uses, ...product.tasks, ...product.specs.flatMap(spec => spec.slice(0, 2))
  ].join(' '));
  return query.every(word => searchText.includes(word));
}

function catalogFilter(label, name, options, initial = '') {
  return `<label>${label}<select name="${name}">${catalogOptions(options, initial)}</select></label>`;
}

function catalogOptions(options, selected = '') {
  return options.map(([key, caption]) => `<option value="${esc(key)}"${key === selected ? ' selected' : ''}>${esc(caption)}</option>`).join('');
}

function catalogChoices(products, field, caption) {
  const values = [...new Set(products.flatMap(product => product[field]))].sort((a, b) => a.localeCompare(b, 'ru'));
  return [['', caption], ...values.map(value => [value, value])];
}

async function catalogListing(favorites, currentGeneration) {
  let products = [];
  let search = readCatalogQuery();
  render(`<div class="eyebrow">Промышленная витрина</div>
    <h1>${favorites ? 'Избранное' : 'Каталог решений'}</h1>
    ${catalogSearch(search)}
    ${!favorites ? `<div class="quick-chips" aria-label="Быстрые примеры поиска"><span class="muted small">Примеры для проверки:</span>${[['Рабочая температура не ниже 220 °C','Температура ≥ 220 °C'],['RS485','Интерфейс RS485'],['композит','Композитные панели'],['вибраци','Контроль вибрации']].map(([q,l])=>`<button type="button" class="secondary compact quick-chip" data-q="${esc(q)}">${esc(l)}</button>`).join('')}</div>` : ''}
    <div class="catalog-layout ${favorites?'saved-layout':''}">
      <form id="catalog-filters" class="panel catalog-filters" aria-label="Фильтры каталога">
        ${catalogFilter('Тип решения', 'kind', [['', 'Все типы']])}
        ${catalogFilter('Отрасль', 'industry', [['', 'Все отрасли']])}
        ${catalogFilter('Круг применения', 'market', [['', 'Любой']])}
        ${catalogFilter('Формат сотрудничества', 'action', [['', 'Все форматы'], ...catalogActions.map(action => [action, labels[action]])])}
        ${catalogFilter('Показывать', 'availability', [['', 'Все решения'], ['live', 'Участников'], ['example', 'Примеры']])}
        ${catalogFilter('Сортировка', 'sort', [['', 'Сначала новые'], ['name', 'По алфавиту']])}
        <button class="secondary" type="reset">Сбросить фильтры</button>
      </form>
      <div>
        <div class="actions"><p id="catalog-count" role="status">Загрузка каталога…</p><span id="catalog-selection">${catalogStatus()}</span></div>
        <div class="grid" id="catalog-grid"></div>
      </div>
    </div>`);
  document.querySelector('#catalog-grid').parentElement.insertAdjacentHTML('beforeend', demandEntry());
  const form = document.querySelector('#catalog-filters');
  const queryInput = document.querySelector('#catalog-query');
  const update = () => {
    const filters = Object.fromEntries(new FormData(form));
    const requirement = temperatureQuery(search);
    const query = catalogNormalize(requirement.rest).split(' ').filter(Boolean);
    const filtered = products.filter(product =>
      passesTemperature(product, requirement) &&
      (!favorites || state.favorites.includes(product.id)) &&
      (!filters.kind || product.kind === filters.kind) &&
      (!filters.industry || product.industry.includes(filters.industry)) &&
      (!filters.market || product.market === filters.market) &&
      (!filters.action || product.actions.includes(filters.action)) &&
      (!filters.availability || Boolean(product.example) === (filters.availability === 'example'))
    );
    const sort = (a, b) => a.name.localeCompare(b.name, 'ru');
    const exact = filtered.filter(product => catalogMatch(product, query));
    if (filters.sort === 'name') exact.sort(sort);
    const partial = !exact.length && query.length > 1 ? filtered
      .map(product => [product, query.filter(word => catalogMatch(product, [word])).length])
      .filter(([, score]) => score)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3).map(([product]) => product) : [];
    const emptyLabel = favorites && !state.favorites.length ? 'Сохраните решения из каталога, чтобы вернуться к ним позже.' : 'По этим условиям решения не найдены.';
    stable('#catalog-count', 'Найдено: ' + exact.length);
    stable('#catalog-selection', catalogStatus());
    stable('#catalog-grid', exact.length ? exact.map(product => catalogCard(product, requirement.value === undefined ? '' : 'Рабочая температура до '+upperTemperature(product)+' °C соответствует условию '+requirement.op+' '+requirement.value+' °C. '+(product.limits||'Ограничения требуют уточнения.')+' Пригодность подтверждает специалист.')).join('') : partial.length
      ? '<p class="notice">Точных совпадений нет. Найдены отдельные слова запроса.</p>' + partial.map(catalogCard).join('')
      : `<div class="empty">${emptyLabel}</div>`);
    wireCatalogTools(update);
  };
  const load = async () => {
    const latest = await loadCatalog();
    if (currentGeneration !== generation) return;
    products = latest;
    for (const [key, caption] of [['kind', 'Все типы'], ['industry', 'Все отрасли'], ['market', 'Любой']]) {
      const select = form.elements[key];
      const choices = catalogChoices(products.filter(product => product[key]?.length), key, caption);
      if (select.value && !choices.some(([value]) => value === select.value)) choices.push([select.value, select.value]);
      const value = select.value;
      const html = catalogOptions(choices);
      if (select.innerHTML !== html) {
        select.innerHTML = html;
        select.value = value;
      }
    }
    update();
  };
  document.querySelector('#catalog-search').onsubmit = event => {
    event.preventDefault();
    search = queryInput.value;
    update();
    const trimmed = search.trim();
    if (trimmed) {
      const countText = document.querySelector('#catalog-count')?.textContent || '';
      const cnt = Number((/\d+/.exec(countText) || [0])[0]);
      trackEvent(cnt ? 'search' : 'search_empty', { query: trimmed, resultCount: cnt });
    }
  };
  document.querySelectorAll('.quick-chip').forEach(btn => {
    btn.onclick = () => {
      queryInput.value = btn.dataset.q;
      search = btn.dataset.q;
      update();
      const countText = document.querySelector('#catalog-count')?.textContent || '';
      const cnt = Number((/\d+/.exec(countText) || [0])[0]);
      trackEvent(cnt ? 'search' : 'search_empty', { query: search, resultCount: cnt });
    };
  });
  form.onchange = update;
  form.onreset = () => {
    queryInput.value = '';
    search = '';
    queueMicrotask(update);
  };
  await load();
  if (currentGeneration === generation) watch(load);
}

async function catalogHome(currentGeneration) {
  render(`<section class="rada-home"><div class="rada-sail" aria-hidden="true"></div><div class="eyebrow">Витрина РИДов</div><h1>Начните с задачи.<br><span>Найдите промышленное решение.</span></h1>
    ${catalogSearch('',true)}<div class="task-picks">${[['Рабочая температура не ниже 220 °C','Кожух: от 220 °C'],['вибраци','Контроль вибрации'],['мембран','Очистка воды'],['композит','Лёгкие конструкции']].map(([q,t])=>'<a href="#/catalog?q='+encodeURIComponent(q)+'">'+t+' ↗</a>').join('')}</div></section>
    <section><div class="section-line"><h2>Промышленные разработки</h2><a href="#/catalog">Весь каталог →</a></div><div class="grid" id="featured-catalog" aria-live="polite"></div></section>
    <section class="entry-pair"><article><h2>Предлагаете разработку?</h2><p>Разберите, что уже известно, и подготовьте первое предложение.</p><a class="button" href="#/first-sale">Готовлю первую продажу →</a> <a href="#/start">Создать карточку</a></article><article><h2>Ищете решение под задачу?</h2><p>Опишите условия работы. Оператор подберёт варианты из каталога.</p><a class="button secondary" href="#/need">Описать задачу →</a></article></section>`);
  document.querySelector('#catalog-search').onsubmit = event => {
    event.preventDefault();
    const value = new FormData(event.currentTarget).get('q').trim();
    location.hash = '#/catalog' + (value ? '?' + new URLSearchParams({q: value}) : '');
  };
  let featured = [];
  const refresh = () => {
    stable('#featured-catalog', featured.length ? featured.map(catalogCard).join('') + catalogStatus() : '<p class="empty">Пока нет опубликованных решений.</p>');
    wireCatalogTools(refresh);
  };
  const products = await loadCatalog();
  if (currentGeneration !== generation) return;
  const priority=['vibration','water-filter','light-structure'];
  const ordered=[...products.filter(x=>!x.example),...priority.map(id=>products.find(x=>x.id===id)).filter(Boolean),...products];
  featured=[...new Map(ordered.map(item=>[item.id,item])).values()].slice(0,3);
  refresh();
}

function sharedCatalogTasks(products) {
  return products[0]?.tasks.filter(task => products.every(product => task !== 'Другая задача' && product.tasks.some(item => catalogNormalize(item) === catalogNormalize(task)))) || [];
}

function catalogProductDetail(product, alternatives) {
  const offer = product.offers?.find(item => item.maker === product.maker) || product.offers?.[0];
  const claims = [
    ['Поставщик или изготовитель', product.maker],
    ['Правообладатель', product.owner],
    ['Готовность', product.readiness],
    ['Стоимость', product.price || offer?.price],
    ['Сроки и передача результата', product.delivery || offer?.delivery],
    ['Известные альтернативы', product.analog]
  ].filter(([, value]) => value);
  return `<div class="breadcrumb"><a href="#/catalog">← Каталог</a></div>
    <section class="hero product-hero">
      <div class="eyebrow">${esc([product.kind, product.code].filter(Boolean).join(' · '))}</div>
      <h1>${esc(product.name)}</h1>
      <p>${esc(product.title)}</p>
      <div class="product-sectors">${product.industry.map(value => `<span class="tag">${esc(value)}</span>`).join('')}<span class="tag level-badge">Уровень 1–2 · Открытые сведения</span></div>
      <div class="hero-links">${product.actions.map(a=>'<a href="#/apply/'+encodeURIComponent(product.id)+'/'+a+'">'+esc(labels[a])+' →</a>').join('')}<button type="button" class="secondary compact copy-summary-btn" id="copy-summary">Скопировать сводку</button></div>
    </section>
    ${product.specs.length ? `<section class="panel"><h2>Характеристики</h2><div class="grid spec-grid">${product.specs.map(([key, value, note]) =>
      `<div class="spec"><h3>${esc(key)}</h3><p><strong>${esc(value)}</strong></p>${note ? `<p class="muted">${esc(note)}</p>` : ''}</div>`).join('')}</div></section>` : ''}
    ${product.example ? '<p class="notice">Условный пример. Характеристики и условия приведены для демонстрации. Запрос по карточке получит оператор показа.</p>' : ''}
    <div class="notice level-note"><strong>Защита данных (Уровень 1–2):</strong> в открытой карточке показаны только согласованные характеристики и ограничения. Контакты, реквизиты и закрытая КД (Уровень 3) открываются после идентификации сторон и персонального решения правообладателя.</div>
    <section class="panel"><h2>О решении</h2><p>${esc(product.desc)}</p>
      ${product.uses.length ? `<h3>Где применяется</h3><ul>${product.uses.map(value => `<li>${esc(value)}</li>`).join('')}</ul>` : ''}
      ${product.limits ? `<div class="notice"><strong>Ограничения применения</strong><p>${esc(product.limits)}</p></div>` : ''}
      <div id="product-tools"></div>
    </section>
    ${claims.length ? `<section class="panel"><h2>Сведения о предложении</h2><dl>${claims.map(([key, value]) => `<dt>${key}</dt><dd>${esc(value)}</dd>`).join('')}</dl></section>` : ''}
    <section class="panel"><h2>Обсудить с представителем</h2>
      ${product.need ? `<p><strong>Что подготовить.</strong> ${esc(product.need)}</p>` : ''}
      ${product.process ? `<p><strong>Следующий шаг.</strong> ${esc(product.process)}</p>` : ''}
      <div class="grid">${product.actions.map(action => `<div><p>${catalogActionHelp[action]}</p><a class="button" href="#/apply/${encodeURIComponent(product.id)}/${action}">${esc(labels[action])} →</a></div>`).join('')}</div>
    </section>
    ${alternatives.length ? '<section><h2>Варианты для той же задачи</h2><div class="grid" id="matching-products"></div></section>' : ''}`;
}

async function catalogDetail(id, currentGeneration) {
  const [product, products] = await Promise.all([loadCatalogProduct(id), loadCatalog()]);
  if (currentGeneration !== generation) return;
  const alternatives = products.filter(item => item.id !== product.id && sharedCatalogTasks([product, item]).length).slice(0, 6);
  render(catalogProductDetail(product, alternatives));
  trackEvent('product_view', { productId: product.id });
  document.querySelector('#copy-summary')?.addEventListener('click', async btnEv => {
    const btn = btnEv.currentTarget;
    const specsText = product.specs.map(([k, v]) => `- ${k}: ${v}`).join('\n');
    const summary = [
      `Решение: ${product.name}`,
      `Задача: ${product.title}`,
      product.readiness ? `Готовность: ${product.readiness}` : '',
      product.price || product.offers?.[0]?.price ? `Стоимость: ${product.price || product.offers?.[0]?.price}` : '',
      specsText ? `Характеристики:\n${specsText}` : '',
      product.limits ? `Ограничения: ${product.limits}` : '',
      `Ссылка: ${location.href}`
    ].filter(Boolean).join('\n');
    try { await navigator.clipboard.writeText(summary); } catch {}
    trackEvent('summary_copy', { productId: product.id });
    if (btn) btn.textContent = 'Сводка скопирована ✓';
    notify('Сводка карточки скопирована для внутреннего согласования.');
  });
  const refresh = () => {
    stable('#product-tools', catalogTools(product) + catalogStatus());
    stable('#matching-products', alternatives.map(catalogCard).join(''));
    wireCatalogTools(refresh);
  };
  refresh();
}

async function catalogCompare(parts, currentGeneration) {
  const explicit = [...new Set(parts.slice(1).filter(Boolean))].slice(0, 3);
  const ids = explicit.length ? explicit : state.compare.slice(0, 3);
  const results = await Promise.all(ids.map(async id => {
    try { return await loadCatalogProduct(id); }
    catch { return null; }
  }));
  if (currentGeneration !== generation) return;
  const products = results.filter(Boolean);
  const renderCompare = () => {
    const selected = explicit.length ? products : products.filter(product => state.compare.includes(product.id));
    const tasks = sharedCatalogTasks(selected);
    const row = (name, values) => `<tr><th scope="row">${esc(name)}</th>${values.map(value => `<td>${esc(value || 'Требует уточнения')}</td>`).join('')}</tr>`;
    const specLabels = new Map();
    for (const product of selected) {
      for (const [name] of product.specs) specLabels.set(catalogNormalize(name), name);
    }
    const table = `<p class="notice">${tasks.length
      ? 'Общая задача: ' + tasks.map(esc).join(', ') + '. Проверьте ограничения и условия применения.'
      : 'У выбранных карточек нет общей задачи. Сравнение параметров само по себе не подтверждает взаимозаменяемость.'}</p>
      <div class="table-scroll"><table class="compare-table"><thead><tr><th scope="col">Параметр</th>${selected.map(product => `<th scope="col"><a href="${productUrl(product.id)}">${esc(product.name)}</a></th>`).join('')}</tr></thead><tbody>
      ${row('Назначение', selected.map(product => product.title))}
      ${[...specLabels].map(([key, name]) => row(name, selected.map(product => product.specs.find(spec => catalogNormalize(spec[0]) === key)?.slice(1).filter(Boolean).join('. ')))).join('')}
      ${row('Статус данных', selected.map(p => p.example ? 'Условный пример' : 'Сведения автора'))}
      ${row('Готовность', selected.map(p => p.readiness))}
      ${row('Цена или порядок расчёта', selected.map(p => p.offers?.[0]?.price || p.price))}
      ${row('Срок поставки', selected.map(p => p.offers?.[0]?.delivery || (!p.example ? p.delivery : null)))}
      ${row('Ограничения', selected.map(product => product.limits))}
      ${row('Поставщик или изготовитель', selected.map(product => product.maker))}
      ${row('Форматы сотрудничества', selected.map(product => product.actions.map(action => labels[action]).join(', ')))}
      </tbody></table></div>`;
    render(`<a href="#/catalog">← Каталог</a><h1>Сравнение решений</h1>
      ${results.some(result => !result) ? '<p class="notice">Некоторые решения сейчас недоступны.</p>' : ''}
      ${selected.length >= 2 ? table : '<p class="empty">Отметьте от двух до трёх решений в каталоге или карточках.</p>'}
      <div class="grid">${selected.map(catalogCard).join('')}</div>
      ${!explicit.length && state.compare.length ? '<p><button class="secondary" id="clear-compare">Очистить сравнение</button></p>' : ''}`);
    wireCatalogTools(renderCompare);
    document.querySelector('#clear-compare')?.addEventListener('click', () => {
      state.compare = [];
      persist();
      updateNav();
      renderCompare();
    });
  };
  renderCompare();
}

const catalogGuide = [
  ['Задача', 'Опишите условия работы и проверяемый результат. Зафиксируйте объём и желаемый срок, если они известны.'],
  ['Применимость', 'Сопоставьте характеристики и ограничения с условиями вашей площадки. Уточните, какие данные нужны представителю разработки.'],
  ['Права', 'Уточните, кто может предоставить права использования. Для лицензии обсудите территорию, срок и способы использования.'],
  ['Экономика', 'Оцените затраты на подготовку, образец, испытания и выпуск партии. Проверьте допущения с представителем.'],
  ['Первая проверка', 'Согласуйте образец или участок, методику и критерий успеха. Зафиксируйте ответственного и следующий шаг.']
];

function renderCatalogCalculator() {
  const numbers = [
    ['prep', 'Подготовка, ₽'], ['sample', 'Образец, ₽'], ['test', 'Испытания, ₽'],
    ['units', 'Количество изделий'], ['each', 'Затраты на изделие, ₽']
  ];
  render(`<a href="#/guide">← Проработка решения</a><h1>Оценка затрат</h1>
    <section class="panel"><p>Рассчитайте сценарий по своим допущениям. Стоимость и сроки уточняются с представителем.</p>
      <form id="catalog-economy"><div class="grid">${numbers.map(([key, label]) => `<label>${label}<input name="${key}" type="number" min="0" max="100000000" step="${key === 'units' ? '1' : '0.01'}" required></label>`).join('')}</div>
      <button type="submit">Рассчитать</button></form>
      <p id="catalog-total" role="status"></p>
    </section>`);
  document.querySelector('#catalog-economy').onsubmit = event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const cost = key => Number(data.get(key));
    const setup = cost('prep') + cost('sample') + cost('test');
    const units = cost('units');
    const total = setup + units * cost('each');
    document.querySelector('#catalog-total').textContent = 'Разовые затраты: ' + money(setup) + '. Общая оценка: ' + money(total) + (units ? '. На одно изделие: ' + money(total / units) : '') + '.';
  };
}

async function publicRoute(view, parts, currentGeneration) {
  if (view === '') await catalogHome(currentGeneration);
  else if (view === 'catalog' || view === 'favorites') await catalogListing(view === 'favorites', currentGeneration);
  else if (view === 'product' && parts[1]) await catalogDetail(parts[1], currentGeneration);
  else if (view === 'compare') await catalogCompare(parts, currentGeneration);
  else if (view === 'first-sale') firstSale();
  else if (view === 'rights') {render('<h1>Расчёт лицензионного предложения</h1><section class="panel">'+rightsMarkup()+'</section>');bindRightsCalc();}
  else if (view === 'calculator') renderCatalogCalculator();
  else if (view === 'guide') {
    render(`<h1>Проработка решения</h1><p>Пять шагов от задачи до первой проверки. Рабочий план по конкретному решению можно открыть из заявки.</p>
      <div class="grid">${catalogGuide.map(([title, copy]) => `<section class="panel"><h2>${title}</h2><p>${copy}</p></section>`).join('')}</div>
      <div class="actions"><a class="button" href="#/catalog">Подобрать решение</a><a class="button secondary" href="#/calculator">Оценить затраты</a></div>`);
  } else if (view === 'about') {
    render(`<article class="panel"><h1>О сервисе</h1>
      <p>ОРБИТА помогает найти промышленную разработку, сравнить решения и обсудить поставку, использование технологии или её адаптацию.</p>
      <h2>Как работает пилот</h2><p>Продавец отправляет карточку на проверку. После одобрения она появляется в каталоге. Переписка по заявке доступна заказчику, представителю разработки и оператору.</p>
      <h2>Сведения в карточках</h2><p>Примеры отмечены в каталоге. Параметры и условия уточняют у представителя, применимость проверяют для задачи заказчика.</p>
      <h2>Доступ к заявке</h2><p>Сохраните личную ссылку, чтобы продолжить обсуждение с другого устройства. Избранное и список для сравнения хранятся в текущем браузере. В заявках и сообщениях используйте тестовые данные.</p>
      <div class="actions"><a class="button" href="#/catalog">Открыть каталог</a><a class="button secondary" href="#/guide">Проработка решения</a></div>
    </article>`);
  } else return false;
  return true;
}

const firstSaleKey = () => storageKey + ':first-sale';
function readFirstSale(){
  try { return JSON.parse(localStorage.getItem(firstSaleKey())) || {}; } catch { return {}; }
}
function firstSalePlan(d){
  const steps = [];
  if (!d.name.trim() || !d.task.trim()) steps.push('Запишите рабочее название и одно действие, которое выполняет разработка. Начните со слов «помогает предприятию…».');
  if (d.proof !== 'tested') steps.push(d.proof==='sample'?'Есть образец. Запишите, какую проверку он уже прошёл, при каких условиях и где сохранён результат.':'Определите, что можно показать: описание, макет или образец. Подготовьте одну проверку с измеримым результатом.');
  if (d.rights !== 'known') steps.push('Выясните у автора или в организации, кому принадлежат права и кто вправе разрешить публикацию. До ответа оставьте разработку в личном черновике.');
  if (d.intent==='transfer') steps.push('Для полной передачи права подготовьте перечень объектов, подтверждение прав и действующих ограничений. Обсудите условия отчуждения со специалистом.');
  else if (d.intent==='supply') steps.push('Для поставки уточните изготовителя, доступную партию, себестоимость и срок изготовления.');
  else if (d.intent==='license') steps.push('Для лицензии опишите, что покупателю разрешат делать, где и как долго. Уточните, входит ли обучение и передача документации.');
  else steps.push('Сравните два варианта: самому выпускать и поставлять изделия или разрешить другой компании их производство. При сомнении начните с консультации.');
  if (d.price==='unknown') steps.push('Цена пока открыта. Попросите у экономиста прошлое предложение с похожими правами, а у заказчика — предполагаемый объём использования. Зафиксируйте источники.');
  else if(d.price==='published') steps.push('Приложите действующий прайс или предложение владельца и проверьте дату, права и состав включённых услуг.');
  else steps.push('Проверьте, совпадают ли у договора-аналога предмет, срок и поддержка. Запишите, чем они отличаются.');
  return steps;
}
function firstSale(){
  const draft=readFirstSale();
  const pick=(key,label,options)=>`<label>${label}<select name="${key}">${options.map(([val,txt])=>`<option value="${val}" ${draft[key]===val?'selected':''}>${txt}</option>`).join('')}</select></label>`;
  render(`<a href="#/">← Витрина</a><section class="first-intro"><h1>Первая продажа разработки</h1><p>Начните с того, что уже знаете. Получите черновик карточки и список вопросов для подготовки предложения.</p></section><div class="first-layout"><form id="first-sale" class="panel">
    ${field('name','Как вы называете разработку?','text',draft.name||'',false)}
    ${area('task','Кому и в чём она может помочь?',draft.task||'',false)}
    ${pick('proof','Что уже есть?',[['idea','Пока идея или описание'],['sample','Есть образец'],['tested','Есть результаты испытаний']])}
    ${pick('rights','Известен правообладатель?',[['unknown','Пока выясняю'],['known','Да, известно, кому принадлежат права']])}
    ${pick('intent','Что хотите предложить?',[['unsure','Помогите выбрать'],['supply','Поставлять продукцию'],['license','Дать разрешение на использование'],['transfer','Полностью передать исключительное право']])}
    ${pick('price','На чём можно основывать цену?',[['unknown','Цены и договоров пока нет'],['analog','Есть договор с платой за единицу'],['published','Есть цена от владельца']])}
    <button type="submit">Составить план подготовки</button><p class="muted small">Черновик хранится в этом браузере. Вводите только открытые сведения.</p></form><section class="panel" id="first-plan" aria-live="polite"><h2>Ваш план подготовки</h2><p>Выберите, что известно о разработке. Можно начать даже без названия и цены.</p></section></div>`);
  const formEl=document.getElementById('first-sale'),plan=document.getElementById('first-plan');
  function draw(){
    const d=Object.fromEntries(new FormData(formEl)), steps=firstSalePlan(d);
    plan.innerHTML=`<h2>Что подготовить дальше</h2><ol>${steps.map(s=>'<li>'+esc(s)+'</li>').join('')}</ol><button class="secondary" id="first-download">Скачать план</button> <a class="button" href="#/start">Продолжить в кабинете</a>${d.price==='analog'&&d.intent==='license'?'<p><a href="#/rights">Рассчитать эквивалент по известной ставке →</a></p>':''}`;
    document.getElementById('first-download').onclick=()=>download('План подготовки разработки.txt',[d.name||'Разработка без названия',d.task,...steps].join('\n\n'));
  }
  function saveLocal(){try{localStorage.setItem(firstSaleKey(),JSON.stringify(Object.fromEntries(new FormData(formEl))));}catch{notify('Хранение недоступно. Скачайте план.');}}
  formEl.oninput=()=>{saveLocal();if(plan.querySelector('ol'))draw();};
  formEl.onsubmit=e=>{e.preventDefault();saveLocal();draw();plan.scrollIntoView({block:'nearest'});};
  if(draft.proof)draw();
}
function importFirstSale(f){
 const d=readFirstSale();if(!d.proof)return;
 const mapped={name:d.name,title:d.task,price:d.price==='unknown'?'Условия после уточнения задачи и объёма':'',readiness:({idea:'Описание',sample:'Есть образец',tested:'Есть результаты испытаний'})[d.proof]};
 for(const [k,v] of Object.entries(mapped)){const e=f.elements.namedItem(k);if(v&&e&&(e.value.trim()===''||(k==='readiness'&&e.defaultValue===e.value)))e.value=v;}
 if(d.intent==='transfer'&&!f.elements.delivery.value)f.elements.delivery.value='Консультация по полной передаче исключительного права. Условия отчуждения обсуждаются отдельно.';
 if(d.rights==='unknown'&&!f.elements.owner.value)f.elements.owner.placeholder='Выясните владельца прав перед публикацией';
 const action=({supply:'buy',license:'license',unsure:'consult',transfer:'consult'})[d.intent];if(action)f.elements.namedItem('action-'+action).checked=true;
 f.dispatchEvent(new Event('input',{bubbles:true}));notify('Известные сведения перенесены. Перед отправкой дополните карточку.');
}
