const api = window.monitor;
const select = id => document.getElementById(id);
const histories = { cpu: [], gpu: [] };
const percent = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0, style: 'percent' });
const integer = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
const time = new Intl.DateTimeFormat('ru-RU', { timeStyle: 'medium' });
let lastUpdate;

function formatted(value, suffix, format = integer) {
  return Number.isFinite(value) ? format.format(value) + '\u00a0' + suffix : '—';
}

function ratio(value) {
  return Number.isFinite(value) ? percent.format(value / 100) : '—';
}

function set(id, text) {
  const output = select(id);
  if (output.textContent !== text) output.textContent = text;
}

function details(id, values) {
  const parent = select(id);
  const items = values.filter(Boolean);
  if (items.join('|') === parent.dataset.values) return;
  parent.dataset.values = items.join('|');
  parent.replaceChildren(...items.map(value => {
    const item = document.createElement('span');
    item.textContent = value;
    return item;
  }));
}

function drawChart(id, values, color) {
  const canvas = select(id);
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const scale = window.devicePixelRatio || 1;
  const pixelsWide = Math.round(width * scale);
  const pixelsHigh = Math.round(height * scale);
  if (canvas.width !== pixelsWide || canvas.height !== pixelsHigh) {
    canvas.width = pixelsWide;
    canvas.height = pixelsHigh;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.strokeStyle = '#584b6b66';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, height / 2);
  ctx.lineTo(width, height / 2);
  ctx.moveTo(0, height - 3);
  ctx.lineTo(width, height - 3);
  ctx.stroke();

  const gradient = ctx.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, color + '57');
  gradient.addColorStop(1, color + '0a');
  const segments = [];
  let active;
  for (let index = 0; index < values.length; index++) {
    const value = values[index];
    if (!Number.isFinite(value)) {
      active = null;
      continue;
    }
    if (!active) {
      active = [];
      segments.push(active);
    }
    const x = (width - 4) * (60 - values.length + index) / 59 + 2;
    const y = 3 + (height - 6) * (1 - Math.min(100, Math.max(0, value)) / 100);
    active.push({ x, y });
  }
  ctx.strokeStyle = color;
  ctx.fillStyle = gradient;
  ctx.lineWidth = 1.45;
  ctx.lineJoin = 'round';
  for (const segment of segments) {
    const first = segment[0];
    const last = segment.at(-1);
    ctx.beginPath();
    ctx.moveTo(first.x, first.y);
    for (const point of segment.slice(1)) ctx.lineTo(point.x, point.y);
    ctx.stroke();
    ctx.lineTo(last.x, height - 2);
    ctx.lineTo(first.x, height - 2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(last.x, last.y, 1.8, 0, 2 * Math.PI);
    ctx.fill();
    ctx.fillStyle = gradient;
  }
}

function renderHardware(id, hardware, color) {
  set(id + '-name', hardware.name);
  select(id + '-name').title = hardware.name;
  set(id + '-load', ratio(hardware.load));
  set(id + '-temp', formatted(hardware.temperature, '°C'));
  select(id + '-temp').dataset.heat = hardware.temperature >= 90 ? 'hot' : hardware.temperature >= 78 ? 'warm' : '';
  const history = histories[id];
  history.push(hardware.load);
  if (history.length > 60) history.shift();
  drawChart(id + '-chart', history, color);
}

function render(sample) {
  if (!sample || sample.time === lastUpdate) return;
  if (lastUpdate && sample.time - lastUpdate > 2500) {
    const gap = Math.min(60, Math.round((sample.time - lastUpdate) / 1000) - 1);
    for (const history of Object.values(histories)) {
      history.push(...Array(gap).fill(null));
      if (history.length > 59) history.splice(0, history.length - 59);
    }
  }
  lastUpdate = sample.time;
  renderHardware('cpu', sample.cpu, '#cbb2fd');
  renderHardware('gpu', sample.gpu, '#a5baff');
  details('cpu-details', [
    Number.isFinite(sample.cpu.clock) && formatted(sample.cpu.clock / 1000, 'ГГц', decimal),
    Number.isFinite(sample.cpu.power) && formatted(sample.cpu.power, 'Вт'),
    Number.isFinite(sample.cpu.fan) && formatted(sample.cpu.fan, 'об/мин')
  ]);
  details('gpu-details', [
    Number.isFinite(sample.gpu.used) && ('VRAM ' + decimal.format(sample.gpu.used / 1024) +
      (sample.gpu.total ? ' / ' + decimal.format(sample.gpu.total / 1024) : '') + ' ГиБ'),
    Number.isFinite(sample.gpu.clock) && formatted(sample.gpu.clock, 'МГц'),
    Number.isFinite(sample.gpu.power) && formatted(sample.gpu.power, 'Вт')
  ]);

  const gib = 1024 ** 3;
  set('ram-load', ratio(sample.ram.load));
  select('ram-meter').value = sample.ram.load;
  set('ram-used', decimal.format(sample.ram.used / gib) + ' / ' + formatted(sample.ram.total / gib, 'ГиБ', decimal));
  set('ram-temp', Number.isFinite(sample.ram.temperature) ? formatted(sample.ram.temperature, '°C') : '');

  const drive = sample.drive;
  const driveAvailable = Number.isFinite(drive.free) && drive.total > 0;
  set('disk-label', driveAvailable ? 'Системный диск ' + drive.label : 'Системный диск');
  set('disk-free', driveAvailable ? formatted(drive.free / gib, 'ГиБ свободно', decimal) : '—');
  const diskMeter = select('disk-meter');
  if (driveAvailable) diskMeter.value = 100 * (1 - drive.free / drive.total);
  else diskMeter.removeAttribute('value');
  details('disk-details', [
    driveAvailable && ('Всего ' + formatted(drive.total / gib, 'ГиБ', decimal)),
    driveAvailable && ('Занято ' + ratio(100 * (1 - drive.free / drive.total)))
  ]);

  const connection = select('connection');
  const sensorsOnline = sample.source === 'DeepCool';
  connection.querySelector('span').textContent = sensorsOnline ? 'Датчики DeepCool' : 'Датчики Windows';
  connection.title = sensorsOnline ? 'Аппаратные датчики подключены' : 'Аппаратная служба недоступна. Часть датчиков может отсутствовать.';
  connection.dataset.live = String(sensorsOnline);
  select('updated').dateTime = new Date(sample.time).toISOString();
  set('updated', time.format(sample.time));
}

function renderState(state) {
  select('pin').setAttribute('aria-pressed', String(state.pinned));
  select('monitor').disabled = state.displays < 2;
  render(state.sample);
}

select('pin').addEventListener('click', () => api.pin());
select('monitor').addEventListener('click', () => api.monitor());
select('hide').addEventListener('click', () => api.hide());
select('settings').addEventListener('click', () => api.settings());
api.onState(renderState);
api.onSample(render);
api.getState().then(renderState);
