const $ = id => document.getElementById(id);
const number = value => new Intl.NumberFormat('de-DE').format(value);
const WEEKDAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];

const today = new Date();
const localISO = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const pad2 = n => String(n).padStart(2, '0');

$('date').value = localISO(today);

let staticDataPromise = null;

function getStaticData() {
  if (!staticDataPromise) {
    staticDataPromise = fetch('./static/data.json').then(res => {
      if (!res.ok) throw new Error('Profildaten (data.json) konnten nicht geladen werden.');
      return res.json();
    });
  }
  return staticDataPromise;
}

function getCategory(hourlyRate, thresholds) {
  const index = thresholds.filter(t => hourlyRate >= t).length;
  return {
    key: ['low', 'medium', 'high', 'very-high'][index],
    label: ['Geringe Auslastung', 'Mittlere Auslastung', 'Hohe Auslastung', 'Sehr hohe Auslastung'][index],
    short: ['Gering', 'Mittel', 'Hoch', 'Sehr hoch'][index],
  };
}

// JavaScript Date.getDay() is 0=Sunday..6=Saturday; convert to Python's 0=Monday..6=Sunday
const pyWeekday = dateObj => (dateObj.getDay() + 6) % 7;

function expectedCount(start, minutes, profile) {
  const end = new Date(start.getTime() + minutes * 60000);
  let total = 0;
  let cursor = new Date(start.getTime());

  while (cursor < end) {
    const boundary = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate(), cursor.getHours() + 1, 0, 0, 0);
    const stop = boundary < end ? boundary : end;
    const hoursFraction = (stop - cursor) / 3600000;
    total += profile[pyWeekday(cursor)][cursor.getHours()] * hoursFraction;
    cursor = stop;
  }
  return total;
}

function computeTraffic(dateStr, timeStr, minutes, staticData) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !/^\d{2}:\d{2}$/.test(timeStr)) {
    throw new Error('Bitte gültiges Datum, Uhrzeit und eine Dauer von 15, 30, 60 oder 120 Minuten wählen.');
  }
  if (![15, 30, 60, 120].includes(minutes)) {
    throw new Error('Bitte gültiges Datum, Uhrzeit und eine Dauer von 15, 30, 60 oder 120 Minuten wählen.');
  }

  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  const start = new Date(y, m - 1, d, hh, mm, 0, 0);
  if (Number.isNaN(start.getTime())) {
    throw new Error('Datum außerhalb des unterstützten Bereichs.');
  }

  const end = new Date(start.getTime() + minutes * 60000);
  const wd = pyWeekday(start);
  const { profile, thresholds, info } = staticData;

  const count = expectedCount(start, minutes, profile);
  const hours = Array.from({ length: 24 }, (_, hour) => {
    const rate = profile[wd][hour];
    return {
      hour,
      count: Math.round(rate),
      ...getCategory(rate, thresholds),
    };
  });

  const peak = hours.reduce((best, item) => (item.count > best.count ? item : best), hours[0]);

  return {
    weekday: wd,
    weekday_label: WEEKDAYS[wd],
    start: `${pad2(start.getHours())}:${pad2(start.getMinutes())}`,
    end: `${pad2(end.getHours())}:${pad2(end.getMinutes())}`,
    crosses_midnight: localISO(end) !== localISO(start),
    minutes,
    count: Math.round(count),
    category: getCategory((count * 60) / minutes, thresholds),
    hours,
    peak,
    sample_days: info.days_per_weekday[wd],
    thresholds,
    info,
  };
}

async function load() {
  if (!$('controls').reportValidity()) return;
  $('result').classList.add('loading');
  $('error').hidden = true;

  try {
    const staticData = await getStaticData();
    const formData = new FormData($('controls'));
    const data = computeTraffic(
      formData.get('date'),
      formData.get('time'),
      Number(formData.get('minutes')),
      staticData
    );
    render(data);
  } catch (error) {
    $('error').textContent = error.message;
    $('error').hidden = false;
    $('result').hidden = true;
  } finally {
    $('result').classList.remove('loading');
  }
}

function render(data) {
  $('result').hidden = false;
  $('info-valid-days').textContent = data.info.valid_days;
  $('info-range').textContent = `${data.info.start}–${data.info.end}`;

  document.querySelectorAll('[data-weekday]').forEach(button =>
    button.setAttribute('aria-pressed', Number(button.dataset.weekday) === data.weekday)
  );
  $('chart-day').textContent = data.weekday_label;
  const top = Math.max(100, Math.ceil(Math.max(...data.hours.map(h => h.count)) / 100) * 100);
  $('axis-top').textContent = top;
  $('axis-mid').textContent = top / 2;
  $('bars').replaceChildren();

  data.hours.forEach(hour => {
    const button = document.createElement('button');
    button.type = 'button';
    const selected = hour.hour === Number(data.start.split(':')[0]);
    button.className = `bar${selected ? ' active' : ''}`;
    button.setAttribute('aria-pressed', selected);
    button.setAttribute('aria-label', `${hour.hour} Uhr: etwa ${hour.count} Pkw pro Stunde, ${hour.short}`);
    const height = Math.max(1.5, (hour.count / top) * 100);
    button.style.setProperty('--height', `${height}%`);
    const fill = document.createElement('span');
    fill.className = 'bar-fill';
    fill.style.height = `${height}%`;
    const tooltip = document.createElement('span');
    tooltip.className = 'tooltip';
    tooltip.textContent = `${pad2(hour.hour)}:00 · ${hour.count} Pkw`;
    button.append(fill, tooltip);
    button.addEventListener('click', () => {
      $('time').value = `${pad2(hour.hour)}:00`;
      load();
    });
    $('bars').append(button);
  });

  $('peak-note').textContent = `Am ${data.weekday_label} ist es typischerweise zwischen ${pad2(data.peak.hour)}:00 und ${pad2(data.peak.hour + 1)}:00 Uhr am vollsten: etwa ${number(data.peak.count)} Pkw pro Stunde.`;
  $('selected-window').textContent = `${data.weekday_label} · ${data.start}–${data.end} Uhr${data.crosses_midnight ? ' (+1 Tag)' : ''}`;
  $('count').textContent = `≈ ${number(data.count)}`;
  $('category').textContent = data.category.label;
  $('category').className = `category ${data.category.key}`;

  const levels = ['low', 'medium', 'high', 'very-high'];
  const meter = document.querySelector('.load-meter');
  meter.className = `load-meter ${data.category.key}`;
  [...meter.children].forEach((part, i) => part.classList.toggle('lit', i <= levels.indexOf(data.category.key)));

  $('explanation').textContent = `Relativ zum historischen Tagesverkehr. Das ${data.weekday_label}sprofil basiert auf ${data.sample_days} ausgewählten Tagen. Die Balken zeigen immer volle Stunden; die Zahl gilt für dein Zeitfenster (${data.minutes} Min.).`;

  const [a, b, c] = data.thresholds;
  const labels = [
    `Gering: < ${a.toFixed(1)} Pkw/h`,
    `Mittel: ${a.toFixed(1)} bis < ${b.toFixed(1)}`,
    `Hoch: ${b.toFixed(1)} bis < ${c.toFixed(1)}`,
    `Sehr hoch: ≥ ${c.toFixed(1)} Pkw/h`,
  ];
  $('thresholds').replaceChildren(
    ...labels.map(label => {
      const span = document.createElement('span');
      span.textContent = label.replaceAll('.', ',');
      return span;
    })
  );
}

$('controls').addEventListener('submit', event => {
  event.preventDefault();
  load();
});
$('controls').addEventListener('change', load);
document.querySelectorAll('[data-weekday]').forEach(button =>
  button.addEventListener('click', () => {
    const current = new Date(`${$('date').value}T12:00:00`);
    if (Number.isNaN(current.getTime())) return;
    const mondayIndex = (current.getDay() + 6) % 7;
    current.setDate(current.getDate() + Number(button.dataset.weekday) - mondayIndex);
    $('date').value = localISO(current);
    load();
  })
);

document.querySelectorAll('.tab-btn').forEach(button => {
  button.addEventListener('click', () => {
    const view = button.dataset.view;
    document.querySelectorAll('.tab-btn').forEach(btn =>
      btn.setAttribute('aria-pressed', btn === button)
    );
    $('view-app').hidden = view !== 'app';
    $('view-about').hidden = view !== 'about';
  });
});

load();