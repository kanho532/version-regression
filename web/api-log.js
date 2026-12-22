const el = id => document.getElementById(id);
const outcomeLabels = { ACCEPTED: '通过校验', REJECTED: '校验拒绝', PROVIDER_ERROR: '接口异常' };
const outcomeClass = { ACCEPTED: 'PASS', REJECTED: 'FAIL', PROVIDER_ERROR: 'ERROR' };

let currentLogs = [];
let selectedKey = '';
let prettyMode = true;

function mk(tag, text, cls) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function tryFormatJson(raw) {
  if (typeof raw !== 'string') return { text: JSON.stringify(raw, null, 2), parsed: raw };
  try {
    const parsed = JSON.parse(raw);
    return { text: JSON.stringify(parsed, null, 2), parsed };
  } catch {
    return { text: raw, parsed: null };
  }
}

function copyButton(label, getText) {
  const btn = mk('button', label, 'log-copy');
  btn.type = 'button';
  btn.onclick = async () => {
    try {
      await navigator.clipboard.writeText(getText());
      btn.textContent = '已复制';
      setTimeout(() => { btn.textContent = label; }, 1400);
    } catch {
      btn.textContent = '复制失败';
      setTimeout(() => { btn.textContent = label; }, 1400);
    }
  };
  return btn;
}

function renderList() {
  const container = el('log-list');
  if (!currentLogs.length) {
    container.replaceChildren(mk('p', '当前筛选条件下没有 API 调用记录。', 'log-empty-note'));
    return;
  }
  const nodes = currentLogs.map(row => {
    const key = row.source + ':' + row.traceId;
    const btn = mk('button', null, 'log-item');
    btn.type = 'button';
    if (key === selectedKey) btn.setAttribute('aria-current', 'true');
    const top = mk('div', null, 'pair');
    top.append(
      mk('code', row.model || 'unknown'),
      mk('span', outcomeLabels[row.outcome] || row.outcome, 'badge ' + (outcomeClass[row.outcome] || ''))
    );
    const meta = mk('div', null, 'log-item-meta');
    const tokens = row.usage?.total_tokens != null ? row.usage.total_tokens + ' tok' : '0 tok';
    const reqTag = row.hasRequest ? '含发送原文' : '仅返回+摘要';
    meta.append(
      mk('span', row.provider + ' · ' + row.rounds + ' 轮 · ' + tokens),
      mk('span', reqTag, row.hasRequest ? 'log-tag-full' : 'log-tag-lite')
    );
    const src = mk('div', row.sourceLabel + ' · ' + new Date(row.time).toLocaleString(), 'log-item-sub');
    btn.append(top, meta, src);
    btn.onclick = () => selectLog(row);
    return btn;
  });
  container.replaceChildren(...nodes);
}

function renderDetail(data) {
  const { trace, request, traceId, sourceLabel } = data;
  const host = el('log-detail');
  const frag = document.createDocumentFragment();

  const header = mk('section', null, 'overview');
  const hRow = mk('div', null, 'overview-heading');
  const modelName = trace.attempts.at(-1)?.returnedModel || trace.model;
  hRow.append(
    mk('h2', trace.provider + ' · ' + modelName),
    mk('span', outcomeLabels[trace.outcome] || trace.outcome, 'badge ' + (outcomeClass[trace.outcome] || ''))
  );
  const toggleBtn = mk('button', prettyMode ? '切换为原始文本' : '切换为格式化 JSON');
  toggleBtn.type = 'button';
  toggleBtn.style.marginLeft = 'auto';
  toggleBtn.onclick = () => {
    prettyMode = !prettyMode;
    renderDetail(data);
  };
  hRow.append(toggleBtn);

  const meta = mk('div', null, 'metadata');
  meta.append(
    mk('span', '时间：' + new Date(trace.time).toLocaleString()),
    mk('span', '耗时：' + trace.durationMs + ' ms'),
    mk('span', '来源：' + sourceLabel),
    mk('span', 'Token：输入 ' + (trace.usage?.prompt_tokens ?? 0) + ' / 输出 ' + (trace.usage?.completion_tokens ?? 0) + ' / 合计 ' + (trace.usage?.total_tokens ?? 0))
  );
  const ids = mk('div', null, 'log-ids');
  ids.append(
    mk('code', 'traceId: ' + traceId),
    mk('code', 'promptHash: ' + trace.promptHash)
  );
  header.append(hRow, meta, ids);
  frag.append(header);

  const rounds = trace.attempts.length;
  for (let i = 0; i < rounds; i++) {
    const attempt = trace.attempts[i];
    const replyRaw = trace.replies[i];
    const sentRound = request?.rounds?.[i];

    const roundCard = mk('section', null, 'overview log-round');
    const rHead = mk('div', null, 'pair');
    rHead.append(
      mk('h3', '第 ' + attempt.round + ' 轮交互' + (attempt.httpStatus ? ' · HTTP ' + attempt.httpStatus : '') +
        (attempt.durationMs != null ? ' · ' + attempt.durationMs + ' ms' : '')),
      mk('span', attempt.accepted ? '本轮通过' : '本轮未通过', 'badge ' + (attempt.accepted ? 'PASS' : 'FAIL'))
    );
    roundCard.append(rHead);
    if (attempt.issues?.length) {
      const warn = mk('p', '校验诊断：' + attempt.issues.join(' / '), 'log-issues');
      roundCard.append(warn);
    }

    const split = mk('div', null, 'log-split');

    // 发送给 API 的内容
    const reqBox = mk('div', null, 'log-pane log-pane-req');
    const reqHead = mk('div', null, 'pair');
    reqHead.append(mk('h4', '发送给 API 的内容（Request）'));
    if (sentRound) {
      const fullReqText = JSON.stringify(sentRound.body, null, 2);
      reqHead.append(copyButton('复制发送 JSON', () => fullReqText));
      reqBox.append(reqHead);
      reqBox.append(mk('div', 'POST ' + (request.endpoint || ''), 'log-endpoint'));
      for (const msg of sentRound.body?.messages ?? []) {
        const block = mk('div', null, 'log-msg');
        block.append(mk('span', msg.role.toUpperCase(), 'log-role role-' + msg.role));
        const formatted = prettyMode ? tryFormatJson(msg.content).text : msg.content;
        block.append(mk('pre', formatted, 'log-pre'));
        reqBox.append(block);
      }
    } else {
      reqBox.append(reqHead);
      reqBox.append(mk('p', '此记录生成于启用“发送原文旁路归档”之前，仅保留请求摘要哈希（requestHash: ' + attempt.requestHash + '）。之后发起的所有 API 请求都会自动记录并在此完整展示发送内容。', 'log-note'));
    }

    // API 返回的内容
    const resBox = mk('div', null, 'log-pane log-pane-res');
    const resHead = mk('div', null, 'pair');
    resHead.append(mk('h4', 'API 返回的内容（Response）'));
    if (typeof replyRaw === 'string') {
      const { text: prettyReply, parsed } = tryFormatJson(replyRaw);
      resHead.append(copyButton('复制返回原文', () => replyRaw));
      resBox.append(resHead);
      resBox.append(mk('pre', prettyMode ? prettyReply : replyRaw, 'log-pre'));
      if (parsed && typeof parsed.code === 'string' && parsed.code.trim()) {
        const codeHead = mk('div', null, 'pair');
        codeHead.append(mk('strong', '提取的 Java 测试源码（code 字段）'), copyButton('复制 Java 代码', () => parsed.code));
        resBox.append(codeHead, mk('pre', parsed.code, 'log-code'));
      }
    } else {
      resBox.append(resHead);
      resBox.append(mk('p', '本轮无返回正文（请求失败、超时或响应含敏感凭据已被拦截）。', 'log-note'));
    }

    split.append(reqBox, resBox);
    roundCard.append(split);
    frag.append(roundCard);
  }

  host.replaceChildren(frag);
}

async function selectLog(row) {
  selectedKey = row.source + ':' + row.traceId;
  renderList();
  el('log-status').textContent = '正在读取详情…';
  try {
    const params = new URLSearchParams({ traceId: row.traceId, source: row.source });
    const res = await fetch('/api/model-log?' + params);
    const data = await res.json();
    if (!res.ok) throw Error(data.error || '读取失败');
    renderDetail(data);
    el('log-status').textContent = '';
  } catch (error) {
    el('log-status').textContent = error.message;
  }
}

async function loadLogs(keepSelection = false) {
  el('log-status').textContent = '正在扫描本机与归档 API 记录…';
  try {
    const params = new URLSearchParams();
    if (el('log-source').value) params.set('source', el('log-source').value);
    if (el('log-provider').value) params.set('provider', el('log-provider').value);
    if (el('log-outcome').value) params.set('outcome', el('log-outcome').value);
    if (el('log-search').value.trim()) params.set('search', el('log-search').value.trim());
    const res = await fetch('/api/model-logs?' + params);
    const data = await res.json();
    if (!res.ok) throw Error(data.error || '加载失败');
    const prevSource = el('log-source').value;
    el('log-source').replaceChildren(
      new Option('全部来源 (' + data.sources.length + ')', ''),
      ...data.sources.map(s => new Option(s.label, s.id))
    );
    el('log-source').value = prevSource;
    currentLogs = data.logs;
    el('log-total').textContent = String(data.total);
    el('log-status').textContent = data.warnings.length ? '跳过 ' + data.warnings.length + ' 条损坏记录' : '';
    renderList();
    if (currentLogs.length) {
      const target = keepSelection && currentLogs.find(r => r.source + ':' + r.traceId === selectedKey);
      await selectLog(target || currentLogs[0]);
    }
  } catch (error) {
    el('log-status').textContent = error.message;
  }
}

el('log-refresh').onclick = () => loadLogs(true);
for (const id of ['log-source', 'log-provider', 'log-outcome']) el(id).onchange = () => loadLogs(false);
let timer;
el('log-search').oninput = () => {
  clearTimeout(timer);
  timer = setTimeout(() => loadLogs(false), 200);
};

loadLogs(false);
