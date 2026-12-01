import './payment.js';
const projectFields = ['task', 'application', 'criteria', 'rights', 'decision', 'notes'];
const projectNumbers = ['preparation', 'sample', 'testing', 'units', 'unitCost'];
const requiredTermFields = ['subject', 'volume', 'deadline', 'acceptance', 'logistics', 'rights', 'payment'];
const termFields = [...requiredTermFields, 'payer', 'objectRef', 'method', 'territory', 'period', 'licenceKind', 'parties', 'registration','payMode','paymentBase'];
const termNumbers = ['amount', 'rate','unitFee'];

export function initWorkspace(db, { uuid, now, hash, fail, transaction, once, rate, canRead }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ticket_workspace (
      ticket_id TEXT PRIMARY KEY REFERENCES tickets(id),
      data TEXT NOT NULL,
      revision INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS term_versions (
      id TEXT PRIMARY KEY,
      ticket_id TEXT NOT NULL REFERENCES tickets(id),
      number INTEGER NOT NULL,
      author TEXT NOT NULL CHECK (author IN ('seller', 'visitor')),
      terms TEXT NOT NULL,
      created TEXT NOT NULL,
      UNIQUE (ticket_id, number),
      UNIQUE (ticket_id, id)
    );
    CREATE TABLE IF NOT EXISTS term_acceptances (
      ticket_id TEXT NOT NULL,
      version_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('seller', 'visitor')),
      created TEXT NOT NULL,
      PRIMARY KEY (ticket_id, version_id, role),
      FOREIGN KEY (ticket_id, version_id) REFERENCES term_versions(ticket_id, id)
    );
  `);

  const readTicket = db.prepare('SELECT * FROM tickets WHERE id = ?');
  const readProject = db.prepare('SELECT data, revision FROM ticket_workspace WHERE ticket_id = ?');
  const saveProject = db.prepare(`
    INSERT INTO ticket_workspace (ticket_id, data, revision) VALUES (?, ?, ?)
    ON CONFLICT(ticket_id) DO UPDATE SET data = excluded.data, revision = excluded.revision
  `);
  const readVersions = db.prepare('SELECT * FROM term_versions WHERE ticket_id = ? ORDER BY number');
  const readLatest = db.prepare('SELECT * FROM term_versions WHERE ticket_id = ? ORDER BY number DESC LIMIT 1');
  const readApprovals = db.prepare('SELECT role FROM term_acceptances WHERE ticket_id = ? AND version_id = ? ORDER BY role');
  const saveVersion = db.prepare(`
    INSERT INTO term_versions (id, ticket_id, number, author, terms, created) VALUES (?, ?, ?, ?, ?, ?)
  `);
  const approveVersion = db.prepare(`
    INSERT INTO term_acceptances (ticket_id, version_id, role, created) VALUES (?, ?, ?, ?)
    ON CONFLICT(ticket_id, version_id, role) DO NOTHING
  `);

  function record(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      fail(400, 'Проверьте поля формы.');
    }
    return value;
  }

  function field(value) {
    if (value === undefined) return '';
    if (typeof value !== 'string' || value.length > 1000) {
      fail(400, 'Текст поля должен содержать не более 1000 символов.');
    }
    return value.trim();
  }

  function numericField(value) {
    const input = field(typeof value === 'number' ? String(value) : value);
    if (!input) return '';
    const normalized = input.replace(',', '.');
    if (!/^\d+(?:\.\d+)?$/.test(normalized) || !Number.isFinite(Number(normalized))) {
      fail(400, 'Введите неотрицательное число или оставьте поле пустым.');
    }
    return normalized;
  }

  function readFields(input, fields, numbers) {
    const value = record(input);
    const result = {};
    for (const key of fields) result[key] = field(value[key]);
    for (const key of numbers) {
      result[key] = numericField(value[key]);
      const maximum=key==='rate'?100:key==='amount'?1e12:1e8;
      if(result[key]!==''&&Number(result[key])>maximum)fail(400,'Число превышает допустимое значение поля.');
      if(key==='units'&&result[key]!==''&&!Number.isSafeInteger(Number(result[key])))fail(400,'Количество изделий должно быть целым.');
    }
    return result;
  }

  function requireCounter(value) {
    if (!Number.isSafeInteger(value) || value < 0 || value >= Number.MAX_SAFE_INTEGER) {
      fail(400, 'Не удалось определить текущую версию. Обновите страницу.');
    }
  }

  function packVersion(row) {
    return {
      id: row.id,
      number: row.number,
      author: row.author,
      terms: JSON.parse(row.terms),
      createdAt: row.created,
      accepted: readApprovals.all(row.ticket_id, row.id).map(({ role }) => role)
    };
  }

  function get(ticketId) {
    const row = readProject.get(ticketId);
    return {
      project: row ? JSON.parse(row.data) : {},
      revision: row?.revision ?? 0,
      versions: readVersions.all(ticketId).map(packVersion)
    };
  }

  function post(req, res, path, body, send) {
    const match = /^\/api\/tickets\/([a-f0-9-]+)\/(project|terms|accept)$/.exec(path);
    if (!match) return false;
    const [, ticketId, action] = match;
    const ticket = readTicket.get(ticketId);
    if (!ticket) fail(404, 'Обращение не найдено.');
    const role = canRead(req, ticket);
    if(action!=='project'&&ticket.status==='closed')fail(409,'Обращение закрыто. Представитель может вернуть его в работу.');
    if (action !== 'project' && role !== 'seller' && role !== 'visitor') {
      fail(403, 'Условия предлагают и подтверждают стороны обращения.');
    }
    record(body);
    const actor = hash(req.headers.authorization || '');
    function save(payload, create) {
      const kind = 'workspace-' + action;
      const fingerprint = hash(JSON.stringify([ticketId, role, actor, payload]));
      return transaction(() => once(body, kind, fingerprint, () => {
        rate(req, kind);
        return create();
      }));
    }

    if (action === 'project') {
      requireCounter(body.revision);
      const project = readFields(body.data, projectFields, projectNumbers);
      const result = save([body.revision, project], () => {
        const revision = readProject.get(ticketId)?.revision ?? 0;
        if (revision !== body.revision) fail(409, 'План проекта изменился. Обновите его и повторите действие.');
        saveProject.run(ticketId, JSON.stringify(project), revision + 1);
        return { project, revision: revision + 1 };
      });
      send(res, 200, result);
      return true;
    }

    if (action === 'terms') {
      requireCounter(body.baseVersion);
      const terms = readFields(body.terms, termFields, termNumbers);
      if (ticket.action!=='license' && requiredTermFields.some(key => !terms[key])) fail(400, 'Заполните обязательные поля условий.');
      if(ticket.action!=='license' && requiredTermFields.some(key=>/^(уточняется|уточнить|согласовать|согласовать позднее|по согласованию)[.!…]?$/iu.test(terms[key])))fail(400,'Вместо заглушек укажите конкретные условия сотрудничества.');
      const result = save([body.baseVersion, terms], () => {
        const latest = readLatest.get(ticketId)?.number ?? 0;
        if (latest !== body.baseVersion) fail(409, 'Появилась новая версия условий. Обновите страницу.');
        const id = uuid();
        const number = latest + 1;
        const createdAt = now();
        saveVersion.run(id, ticketId, number, role, JSON.stringify(terms), createdAt);
        return { version: { id, number, author: role, terms, createdAt, accepted: [] } };
      });
      send(res, 201, result);
      return true;
    }

    if (typeof body.versionId !== 'string' || !/^[a-f0-9-]{36}$/.test(body.versionId)) {
      fail(400, 'Выберите версию условий.');
    }
    const result = save(body.versionId, () => {
      const latest = readLatest.get(ticketId);
      if (!latest || latest.id !== body.versionId) fail(409, 'Можно подтвердить только текущую версию условий.');
      const terms = JSON.parse(latest.terms);
      const missing=ticket.action==='license'?orbitaPayment.missing(terms):[];
      if(missing.length)fail(400,'Дополните рабочую версию: '+missing.join(', '));
      if (ticket.action!=='license' && (requiredTermFields.some(key => !terms[key]) || !numericField(terms.amount))) {
        fail(400, 'Для подтверждения заполните условия и укажите сумму.');
      }
      approveVersion.run(ticketId, latest.id, role, now());
      return { version: packVersion(latest) };
    });
    send(res, 200, result);
    return true;
  }

  return { get, post };
}
