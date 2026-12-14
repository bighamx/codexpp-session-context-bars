codexPlus.extension((ctx) => {
  const OWNER = 'session-context-bars';
  const ROW = '[data-app-action-sidebar-thread-row]';
  const BAR = '[data-context-usage-bar="true"]';
  const cache = new Map();
  const pending = new Set();
  let alive = true;
  let refreshing = false;
  let scheduled = false;
  let renderFrame = 0;
  const number = new Intl.NumberFormat('zh-CN');

  function sessionId(row) {
    const host = row.getAttribute('data-app-action-sidebar-thread-host-id');
    if (host && host !== 'local') return '';
    const raw = row.getAttribute('data-app-action-sidebar-thread-id') || '';
    const id = raw.replace(/^local:/, '');
    if (/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(id)) return id;
    if (id.startsWith('client-new-thread:') && row.getAttribute('data-app-action-sidebar-thread-selected') === 'true') {
      const current = codexPlus.currentSession?.();
      const resolved = String(current?.id || '').replace(/^local:/, '');
      if (/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(resolved)) return resolved;
    }
    return '';
  }

  function paint(row, bar) {
    const id = sessionId(row);
    const entry = cache.get(id);
    const value = entry?.value;
    const percent = value ? Math.min(100, Math.max(0, value.used / value.limit * 100)) : null;
    const state = percent === null ? 'unknown' : percent >= 90 ? 'danger' : percent >= 70 ? 'warning' : 'normal';
    const title = value
      ? `上下文已用 ${(value.used / value.limit * 100).toFixed(1)}% · ${number.format(value.used)} / ${number.format(value.limit)} tokens${entry.error ? '（暂时无法刷新，显示上次记录）' : ''}`
      : entry?.error ? '上下文用量暂时无法读取' : '上下文用量暂无记录';
    const fingerprint = `${id}|${percent}|${title}`;
    if (bar.dataset.fingerprint === fingerprint) return;
    bar.dataset.fingerprint = fingerprint;
    bar.dataset.state = state;
    bar.title = title;
    bar.setAttribute('aria-label', title);
    bar.setAttribute('aria-valuetext', title);
    if (percent === null) bar.removeAttribute('aria-valuenow');
    else bar.setAttribute('aria-valuenow', percent.toFixed(1));
    bar.firstElementChild.style.width = `${percent ?? 0}%`;
  }

  function mount() {
    if (!alive) return;
    const plans = [];
    // 先完成所有布局读取，再插入节点和绘制，避免每一行都强制重算布局。
    for (const row of document.querySelectorAll(ROW)) {
      const bar = Array.from(row.children).find(child => child.matches?.(BAR));
      const title = row.querySelector('[data-thread-title="true"]');
      let left = null;
      if (title) {
        const rowRect = row.getBoundingClientRect();
        const titleRect = title.getBoundingClientRect();
        if (rowRect.width > 0 && titleRect.width > 0) {
          left = `${Math.max(12, titleRect.left - rowRect.left - row.clientLeft)}px`;
        }
      }
      plans.push({ row, bar, left });
    }
    for (const plan of plans) {
      const { row, left } = plan;
      let { bar } = plan;
      if (!bar) {
        bar = document.createElement('div');
        bar.dataset.codexPlusExt = OWNER;
        bar.dataset.contextUsageBar = 'true';
        bar.setAttribute('role', 'progressbar');
        bar.setAttribute('aria-valuemin', '0');
        bar.setAttribute('aria-valuemax', '100');
        const fill = document.createElement('span');
        fill.dataset.codexPlusExt = OWNER;
        bar.append(fill);
        row.append(bar);
      }
      if (!row.hasAttribute('data-context-usage-mounted')) row.setAttribute('data-context-usage-mounted', 'true');
      if (left !== null && bar.style.left !== left) bar.style.left = left;
      paint(row, bar);
    }
  }

  function scheduleRender() {
    if (!alive || document.hidden || renderFrame) return;
    renderFrame = requestAnimationFrame(() => {
      renderFrame = 0;
      mount();
    });
  }

  function visible(row) {
    const rect = row.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
  }

  async function load(id) {
    if (!alive || pending.has(id)) return;
    pending.add(id);
    try {
      const result = await ctx.call('/thread-usage-live', { session_id: id });
      if (!alive) return;
      if (result?.status !== 'ok' || !Array.isArray(result.events)) throw new Error('Usage unavailable');
      const latest = result.events[result.events.length - 1];
      const used = Number(latest?.total_tokens);
      const limit = Number(latest?.context_window);
      const value = latest && Number.isFinite(used) && used >= 0 && Number.isFinite(limit) && limit > 0 ? { used, limit } : null;
      cache.set(id, { time: Date.now(), value, error: false });
    } catch (_) {
      if (alive) cache.set(id, { ...cache.get(id), time: Date.now(), error: true });
    } finally {
      pending.delete(id);
    }
  }

  async function refresh() {
    if (!alive || document.hidden || refreshing) return;
    refreshing = true;
    try {
      scheduleRender();
      const wanted = new Map();
      for (const row of document.querySelectorAll(ROW)) {
        if (!visible(row)) continue;
        const id = sessionId(row);
        if (!id) continue;
        const active = row.getAttribute('data-sidebar-indicator') === 'working' || row.getAttribute('data-app-action-sidebar-thread-selected') === 'true';
        wanted.set(id, wanted.get(id) || active);
      }
      const ids = Array.from(wanted).filter(([id, active]) => {
        const entry = cache.get(id);
        const ttl = entry?.error ? 30000 : active ? 5000 : 60000;
        return !entry || Date.now() - entry.time >= ttl;
      }).map(([id]) => id);
      let cursor = 0;
      const worker = async () => {
        while (alive && cursor < ids.length) {
          const id = ids[cursor++];
          await load(id);
          scheduleRender();
        }
      };
      await Promise.all(Array.from({ length: Math.min(3, ids.length) }, worker));
      if (cache.size > 300) {
        for (const id of cache.keys()) {
          if (!wanted.has(id)) cache.delete(id);
          if (cache.size <= 200) break;
        }
      }
    } finally { refreshing = false; }
  }

  function schedule() {
    scheduleRender();
    if (scheduled) return;
    scheduled = true;
    ctx.setTimeout(() => { scheduled = false; void refresh(); }, 250);
  }

  ctx.effect(() => {
    const style = document.createElement('style');
    style.id = 'codex-plus-ext-session-context-bars-style';
    style.dataset.codexPlusExt = OWNER;
    style.textContent = `
      ${ROW}[data-context-usage-mounted="true"] { position: relative; }
      ${ROW} > ${BAR} {
        position: absolute; left: 12px; right: 12px; bottom: 2px;
        height: 1.5px; border-radius: 2px; overflow: hidden; z-index: 1;
        background: color-mix(in srgb, var(--codex-plus-text, currentColor) 12%, transparent);
        color: var(--codex-plus-text); cursor: help;
      }
      ${ROW} > ${BAR} > span { display: block; height: 100%; border-radius: inherit; background: #8b9f96; transition: width .25s ease; }
      ${ROW} > ${BAR}[data-state="warning"] > span { background: #aaa18b; }
      ${ROW} > ${BAR}[data-state="danger"] > span { background: #ad9191; }
      ${ROW} > ${BAR}[data-state="unknown"] { background: repeating-linear-gradient(90deg, var(--codex-plus-border, #9995) 0 3px, transparent 3px 6px); }
      @media (prefers-reduced-motion: reduce) { ${ROW} > ${BAR} > span { transition: none; } }
    `;
    document.head.append(style);
    return () => {
      alive = false;
      cancelAnimationFrame(renderFrame);
      style.remove();
      document.querySelectorAll(`[data-codex-plus-ext="${OWNER}"]${BAR}`).forEach(node => node.remove());
      document.querySelectorAll(`${ROW}[data-context-usage-mounted]`).forEach(node => node.removeAttribute('data-context-usage-mounted'));
      cache.clear();
    };
  });
  ctx.onScan(schedule);
  ctx.listen(document, 'visibilitychange', () => { if (!document.hidden) schedule(); });
  ctx.on('session/event', (event, meta) => {
    if (event?.type !== 'token/usage' && event?.type !== 'session/compacted') return;
    const id = String(meta?.sessionId || '');
    const entry = cache.get(id);
    if (entry) entry.time = 0;
    schedule();
  });
  ctx.setInterval(() => { void refresh(); }, 5000);
  schedule();
});
