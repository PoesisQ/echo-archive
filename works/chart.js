const colors = {
  grid: '#2a2c36',
  label: '#a9a2ad',
  guide: '#585461',
  up: '#9fc8b3',
  down: '#eca6b6',
};

const shortDate = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit' });
const fullDate = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });
const axisFont = '12px ui-monospace, Consolas, "Microsoft YaHei", monospace';

function dailyCandles(history) {
  const events = (history ?? [])
    .map(({ at, score }) => ({ date: new Date(at), score }))
    .filter(({ date, score }) => Number.isFinite(date.getTime()) && Number.isFinite(score) && score >= 0 && score <= 10)
    .sort((a, b) => a.date - b.date);
  const candles = [];

  for (const { date, score } of events) {
    date.setHours(0, 0, 0, 0);
    const previous = candles.at(-1);
    if (previous?.date.getTime() === date.getTime()) {
      previous.high = Math.max(previous.high, score);
      previous.low = Math.min(previous.low, score);
      previous.close = score;
      continue;
    }
    const open = previous?.close ?? score;
    candles.push({ date, open, high: Math.max(open, score), low: Math.min(open, score), close: score });
  }
  return candles;
}

function visibleCandles(history, range) {
  const candles = dailyCandles(history);
  const lastDate = candles.at(-1)?.date;
  const days = Number(range);
  if (!lastDate || (days !== 30 && days !== 90)) return candles;
  const beginning = new Date(lastDate);
  beginning.setDate(beginning.getDate() - days + 1);
  return candles.filter(({ date }) => date >= beginning);
}

export function mountChart({ canvas, caption, history, range = 'all' }) {
  const context = canvas.getContext('2d');
  const candles = visibleCandles(history, range);
  let selected = candles.length - 1;
  let width = 0;
  let height = 0;
  let left = 0;
  let plotWidth = 0;
  let step = 0;

  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', '推荐指数 K 线图。用左右方向键浏览评分日期，Home 和 End 键跳到首尾。');
  if (caption.id) canvas.setAttribute('aria-describedby', caption.id);
  caption.setAttribute('aria-live', 'polite');
  caption.setAttribute('aria-atomic', 'true');

  function describe() {
    const bar = candles[selected];
    const value = score => score.toFixed(1);
    caption.textContent = bar
      ? `${fullDate.format(bar.date)}　开 ${value(bar.open)}　高 ${value(bar.high)}　低 ${value(bar.low)}　收 ${value(bar.close)}`
      : '暂无评分记录';
  }

  function draw() {
    if (!context || !width || !height) return;
    context.clearRect(0, 0, width, height);
    left = width < 400 ? 30 : 39;
    const top = 12;
    const bottom = Math.max(top + 1, height - 31);
    const right = Math.max(left + 1, width - 12);
    plotWidth = right - left;
    step = plotWidth / Math.max(1, candles.length);
    const x = index => left + step * (index + 0.5);
    const y = score => bottom - (bottom - top) * score / 10;

    context.font = axisFont;
    context.textAlign = 'right';
    context.textBaseline = 'middle';
    context.fillStyle = colors.label;
    context.strokeStyle = colors.grid;
    context.lineWidth = 1;
    for (let score = 0; score <= 10; score += 2) {
      const lineY = Math.round(y(score)) + 0.5;
      context.beginPath();
      context.moveTo(left, lineY);
      context.lineTo(right, lineY);
      context.stroke();
      context.fillText(String(score), left - 8, lineY);
    }

    const active = candles[selected];
    if (!active) return;
    context.strokeStyle = colors.guide;
    context.setLineDash([3, 4]);
    context.beginPath();
    context.moveTo(x(selected), top);
    context.lineTo(x(selected), bottom);
    context.moveTo(left, y(active.close));
    context.lineTo(right, y(active.close));
    context.stroke();
    context.setLineDash([]);

    const barWidth = Math.max(1, Math.min(22, step * 0.52));
    for (const [index, bar] of candles.entries()) {
      const center = x(index);
      const bodyTop = y(Math.max(bar.open, bar.close));
      const bodyHeight = Math.max(2, Math.abs(y(bar.open) - y(bar.close)));
      const color = bar.close >= bar.open ? colors.up : colors.down;
      context.fillStyle = color;
      context.strokeStyle = color;
      context.beginPath();
      context.moveTo(center, y(bar.high));
      context.lineTo(center, y(bar.low));
      context.stroke();
      context.fillRect(center - barWidth / 2, bodyTop, barWidth, bodyHeight);
      if (index === selected && barWidth >= 6) {
        context.strokeRect(center - barWidth / 2 - 2, bodyTop - 2, barWidth + 4, bodyHeight + 4);
      }
    }

    const ticks = Math.min(candles.length, Math.max(2, Math.floor(plotWidth / 70)));
    context.textAlign = 'center';
    context.fillStyle = colors.label;
    for (let tick = 0; tick < ticks; tick++) {
      const index = ticks === 1 ? 0 : Math.round(tick * (candles.length - 1) / (ticks - 1));
      const labelX = Math.max(left + 22, Math.min(right - 22, x(index)));
      context.fillText(shortDate.format(candles[index].date), labelX, bottom + 16);
    }
  }

  function resize() {
    if (!context) return;
    const rect = canvas.getBoundingClientRect();
    width = rect.width;
    height = rect.height;
    if (!width || !height) return;
    const pixelRatio = globalThis.devicePixelRatio || 1;
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    draw();
  }

  function select(index) {
    const next = Math.min(candles.length - 1, Math.max(0, index));
    if (selected === next) return;
    selected = next;
    describe();
    draw();
  }

  function selectPointer(event) {
    if (!candles.length || !step) return;
    const pointer = event.clientX - canvas.getBoundingClientRect().left;
    select(Math.floor((pointer - left) / step));
  }

  function selectKey(event) {
    if (!candles.length) return;
    const destination = {
      ArrowLeft: selected - 1,
      ArrowRight: selected + 1,
      Home: 0,
      End: candles.length - 1,
    }[event.key];
    if (destination === undefined) return;
    event.preventDefault();
    select(destination);
  }

  describe();
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  canvas.addEventListener('pointermove', selectPointer);
  canvas.addEventListener('pointerdown', selectPointer);
  canvas.addEventListener('keydown', selectKey);
  globalThis.addEventListener('resize', resize);

  return () => {
    observer.disconnect();
    canvas.removeEventListener('pointermove', selectPointer);
    canvas.removeEventListener('pointerdown', selectPointer);
    canvas.removeEventListener('keydown', selectKey);
    globalThis.removeEventListener('resize', resize);
  };
}
