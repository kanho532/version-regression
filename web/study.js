const el = id => document.getElementById(id);
const make = (tag, value, cls) => {
  const node = document.createElement(tag);
  if (value != null) node.textContent = value;
  if (cls) node.className = cls;
  return node;
};
const { results, images, summary, scalar, upstream, drafts } = JSON.parse(el('data').textContent);
const labels = { grid: '等距取样', model: '仅模型输入', combined: '模型加本地补测' };
const names = { parking: '停车场 · OpenAPI', museum: '博物馆 · 页面表单' };
const stages = { base: '基线', baseRepeat: '基线复测', target: '目标', repeat: '目标复测' };
const seconds = ms => (ms / 1000).toFixed(3) + ' 秒';
for (const label of [summary.comparisons + ' 个双版本对照', summary.observations + ' 次观察',
  '执行用时 ' + seconds(summary.executionMs), '2 次真实模型调用']) el('totals').append(make('span', label));
for (const [key, label] of Object.entries(labels)) {
  const { inputs, detected, healthy, falseAlarms } = summary[key];
  const row = make('div', null, 'strategy');
  const track = make('div', null, 'track'), bar = make('div', null, 'bar');
  bar.style.width = 100 * detected.length / results.length + '%';
  track.append(bar);
  row.append(make('span', label), track, make('strong', detected.length + ' / ' + results.length),
    make('small', inputs + ' 个输入　误报 ' + falseAlarms + '/' + healthy));
  el('metrics').append(row);
}

let active = 'P3';
const tips = {
  P1: '零点应有 110 个空位，接口返回 −1，违反非负整数约束。',
  P2: '7 时应返回整数 96。故障版把它转成字符串。记录只保留字符串类型。模型首稿没有 7 时，本地取样补上了这一小时。',
  P3: '预约表规定 23 时有 64 个空位，目标两次均返回 65。契约只要求 0 至 120 的整数，所以检查没有报警。业务结果仍然错误。',
  M1: '10 张成人票和 6 张儿童票应为 620 元，故障版和复测均为 570 元。',
  M2: '单买 3 张成人票应收 150 元。各组都没有提交 3 张成人票和 0 张儿童票的组合。该故障来自注入清单，没有触发实测。',
  M3: '两种票同时购买会多收 10 元。独立预期按每张成人票 50 元、儿童票 20 元计算。'
};

function record(row, arm) {
  const part = make('details', null, 'record');
  const { observed, input, verdict } = row;
  const title = make('summary');
  const label = verdict === 'NEW_FAILURE' ? '新增失败' : verdict === 'MISSED' ? '业务漏检' : '检查相符';
  const description = input.hour != null ? input.hour + ' 时' : '成人 ' + input.adult + ' 张 · 儿童 ' + input.child + ' 张';
  title.append(make('span', description), make('span', '基线 ' + observed.base.value + '　→　目标 ' + observed.target.value),
    make('span', label, verdict === 'STILL_PASSING' ? 'yes' : 'no'));
  part.append(title, make('p', row.origin[arm] + '　独立检查要求为 ' + row.expected),
    make('p', Object.entries(observed).map(([k, v]) => stages[k] + ' ' + v.value).join('　·　')));
  const shots = make('div', null, 'shots');
  for (const [key, sample] of Object.entries(observed)) {
    if (!sample.image) continue;
    const figure = make('figure');
    const img = make('img');
    img.src = images[sample.image];
    img.alt = stages[key] + '截图';
    figure.append(make('figcaption', stages[key] + '　' + sample.value + ' 元'), img);
    shots.append(figure);
  }
  if (shots.childElementCount) part.append(shots);
  return part;
}

function select(code) {
  active = code;
  const arm = el('arm').value;
  for (const item of results) {
    const button = el(item.code);
    const hit = summary[arm].detected.includes(item.code);
    button.setAttribute('aria-pressed', String(item.code === code));
    button.replaceChildren(make('span', item.code + '　' + item.title),
      make('small', hit ? '检出' : '漏检', hit ? 'yes' : 'no'));
  }
  const chosen = results.find(r => r.code === code);
  const all = chosen.rows.filter(r => r.origin[arm]);
  const rows = all.filter(r => !el('only').checked || r.triggered).sort((a, b) => Number(b.triggered) - Number(a.triggered));
  el('explain').replaceChildren(make('h3', names[chosen.key] + '　' + code), make('p', tips[code]));
  el('count').textContent = '共 ' + all.length + ' 个输入，触发 ' + all.filter(r => r.triggered).length + ' 个';
  el('records').replaceChildren(...rows.map(r => record(r, arm)));
  if (!rows.length) el('records').append(make('p', '本组没有触发输入，未测得该错误。'));
  el('source').textContent = JSON.stringify({ versions: chosen.versions, planId: chosen.planId, runId: chosen.runId,
    batch: summary.batch, elapsedMs: chosen.elapsed }, null, 2);
}

for (const item of results) {
  const button = make('button');
  button.id = item.code;
  button.onclick = () => select(item.code);
  el('faults').append(button);
}
el('arm').onchange = el('only').onchange = () => select(active);
select(active);
for (const [key, model] of Object.entries(summary.models)) {
  const part = make('details');
  part.append(make('summary', names[key] + '　' + drafts[key].cases.length + ' 条　' +
    model.usage.total_tokens + ' tokens　' + seconds(model.durationMs)),
    make('p', drafts[key].objective), make('pre', JSON.stringify(drafts[key].cases, null, 2)));
  el('drafts').append(part);
}
el('scalar').textContent = 'Commons Numbers 与 ThreeTenBP 两个库各 8 个输入，模型检出 ' +
  scalar.model.detected.length + '/6，等距组检出 ' + scalar.grid.detected.length + '/6。共 ' + scalar.executions + ' 次 JUnit 执行。';
el('upstream').textContent = upstream.issue + ' 的 ' + upstream.failed.length +
  ' 个新增 JUnit 方法在旧版失败、修复版通过。它们对应同一处上游修复，属于已有测试回放，不计入模型检出率。';
el('methods').textContent = JSON.stringify(upstream, null, 2);
