'use strict';
const $app = document.getElementById('app');
const fmt = new Intl.NumberFormat('es-CO');
const cop = n => '$' + fmt.format(Math.abs(n));
const state = { user: null, openSignup: true };

function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function toast(msg) { const t = document.getElementById('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 2500); }

async function api(action, { body, query = '' } = {}) {
  const opt = body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' }, body: JSON.stringify(body) };
  let res;
  try { res = await fetch('api.php?a=' + action + query, opt); }
  catch { throw new Error('Sin conexión. Intenta de nuevo.'); }
  let data = {};
  try { data = await res.json(); } catch { /* respuesta no JSON */ }
  if (!res.ok) { const e = new Error(data.error || 'Error inesperado.'); e.status = res.status; throw e; }
  return data;
}

function initials(name) { return (name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase(); }
function dateLabel(d) {
  const [y, m, dd] = d.split('-').map(Number);
  return new Date(y, m - 1, dd).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' });
}
function today() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function balanceText(b, name) {
  if (b === 0) return { cls: 'warm', sub: 'No se deben nada. Cuentas claras.' };
  return b > 0 ? { cls: 'pos', sub: `${name} te debe` } : { cls: 'neg', sub: `Le debes a ${name}` };
}
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
// Cuenta animada de 0 al valor (solo en navegación, no al refrescar tras guardar).
function countUp(root) {
  root.querySelectorAll('[data-count]').forEach(el => {
    const to = Math.abs(+el.dataset.count), sign = el.dataset.sign || '';
    if (reduce || $app.classList.contains('still') || to === 0) { el.textContent = sign + cop(to); return; }
    const t0 = performance.now(), dur = 1100;
    const tick = now => {
      const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 4);
      el.textContent = sign + cop(Math.round(to * e));
      if (k < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
const ARROW = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const marquee = () => { const t = '<span>Cuentas claras</span><b>✦</b><span>Amistades largas</span><b>✦</b><span>Plata Amigos</span><b>✦</b>'; return `<div class="marquee" aria-hidden="true"><div>${t.repeat(6)}</div></div>`; };

// ---------- Rutas ----------
function route() { return location.hash.replace(/^#\/?/, '').split('/'); }
function go(h) { location.hash = h; }
window.addEventListener('hashchange', () => render());

async function render({ still = false } = {}) {
  closeSheet();
  $app.classList.toggle('still', still);
  const [r, arg] = route();
  try {
    if (r === 'i' && arg) await viewInvite(arg);
    else if (!state.user) viewAuth();
    else if (r === 'w' && arg) await viewWallet(+arg);
    else await viewHome();
    countUp($app);
    if (!still) window.scrollTo(0, 0);
  } catch (e) {
    if (e.status === 401) { state.user = null; return viewAuth(); }
    $app.innerHTML = `<div class="wrap"><div class="empty-hero"><p class="eyebrow"><i></i>Ups</p><h1 class="display">Algo <em>falló</em></h1><p class="lead">${esc(e.message)}</p><br><button class="btn" id="retry">Reintentar</button></div></div>`;
    document.getElementById('retry').onclick = () => render();
  }
}

const topbar = (right = '') => `<div class="top"><a class="brand" href="#/">Plata<em>Amigos</em></a>${right}</div>`;

// ---------- Autenticación / invitación ----------
async function viewInvite(token) {
  let info;
  try { info = await api('invite_info', { query: '&token=' + encodeURIComponent(token) }); }
  catch (e) {
    $app.innerHTML = `<div class="wrap">${topbar()}<div class="empty-hero"><p class="eyebrow rv"><i></i>Invitación</p><h1 class="display rv" style="--i:1">Link <em>no válido</em></h1><p class="lead rv" style="--i:2">${esc(e.message)}</p><br><a class="btn rv" style="--i:3" href="#/">Ir al inicio</a></div></div>`;
    return;
  }
  if (state.user) {
    $app.innerHTML = `<div class="wrap">${topbar()}<div class="empty-hero"><p class="eyebrow rv"><i></i>Invitación</p>
      <h1 class="display rv" style="--i:1"><em>${esc(info.inviter_name)}</em> te invitó</h1>
      <p class="lead rv" style="--i:2">Se creará una cuenta compartida entre ustedes dos para llevar las cuentas claras.</p><br>
      <div class="rv" style="--i:3;display:flex;gap:12px;flex-wrap:wrap"><button class="btn" id="acc">Aceptar ${ARROW}</button><a class="btn ghost" href="#/">Ahora no</a></div></div></div>`;
    document.getElementById('acc').onclick = async () => {
      try { const r = await api('invite_accept', { body: { token } }); go('w/' + r.wallet_id); }
      catch (e) { toast(e.message); }
    };
    return;
  }
  viewAuth(token, info.inviter_name);
}

function viewAuth(invite = '', inviter = '') {
  let mode = invite ? 'register' : 'login';
  const canSignup = invite || state.openSignup;
  const draw = (animate = true) => {
    $app.classList.toggle('still', !animate);
    $app.innerHTML = `<div class="wrap"><div class="auth">
      <div>
        <p class="eyebrow rv"><i></i>Cuentas claras entre amigos</p>
        <h1 class="display rv" style="--i:1">Plata<br><em>Amigos</em></h1>
        <p class="lead rv" style="--i:2">Anota lo que prestas, lo que pagas por otro y lo que te devuelven. Los dos ven lo mismo, sin perder el rastro.</p>
      </div>
      <div class="form rv" style="--i:3">
        ${inviter ? `<p class="note"><b>${esc(inviter)}</b> te invitó a llevar las cuentas juntos.</p>` : ''}
        ${canSignup ? `<div class="tabs" style="--x:${mode === 'login' ? '0' : '100%'}"><button data-m="login" class="${mode === 'login' ? 'on' : ''}">Entrar</button><button data-m="register" class="${mode === 'register' ? 'on' : ''}">Crear cuenta</button></div>` : ''}
        <form id="f" autocomplete="on">
          ${mode === 'register' ? '<label>Tu nombre (como te verán tus amigos)</label><input name="name" required maxlength="60" autocomplete="name">' : ''}
          <label>Usuario</label><input name="username" required maxlength="32" autocapitalize="none" autocorrect="off" autocomplete="username" placeholder="ej. mark">
          <label>Contraseña</label><input name="password" type="password" required minlength="${mode === 'register' ? 6 : 1}" autocomplete="${mode === 'register' ? 'new-password' : 'current-password'}">
          <div id="err"></div>
          <button class="btn block" style="margin-top:22px">${mode === 'register' ? 'Crear cuenta' : 'Entrar'} ${ARROW}</button>
          ${!canSignup ? '<p class="mute" style="font-size:.85rem;margin:16px 0 0">Para crear una cuenta necesitas el link de invitación de un amigo.</p>' : ''}
        </form>
      </div></div></div>`;
    $app.querySelectorAll('.tabs button').forEach(b => b.onclick = () => { mode = b.dataset.m; draw(false); });
    document.getElementById('f').onsubmit = async ev => {
      ev.preventDefault();
      const f = Object.fromEntries(new FormData(ev.target));
      const btn = ev.target.querySelector('.btn'); btn.disabled = true;
      try {
        const r = await api(mode, { body: { ...f, invite } });
        state.user = r.user;
        if (r.wallet_id) go('w/' + r.wallet_id); else if (location.hash.replace('#', '') === '' || location.hash === '#/') render(); else go('');
      } catch (e) { const el = document.getElementById('err'); el.innerHTML = `<div class="err">${esc(e.message)}</div>`; btn.disabled = false; }
    };
  };
  draw();
}

// ---------- Inicio: lista de amigos ----------
async function viewHome() {
  const { wallets } = await api('wallets');
  const total = wallets.reduce((a, w) => a + w.balance, 0);
  const t = balanceText(total, '');
  const owed = wallets.reduce((x, w) => x + Math.max(0, w.balance), 0), owe = wallets.reduce((x, w) => x + Math.max(0, -w.balance), 0);
  const maxAbs = Math.max(1, ...wallets.map(w => Math.abs(w.balance)));
  const first = esc(state.user.name.split(' ')[0]);
  const right = `<button class="chip" id="out" title="Cerrar sesión"><span class="dot">${esc(initials(state.user.name))}</span>Salir</button>`;
  const cards = wallets.map((w, i) => {
    const b = balanceText(w.balance, w.friend_name);
    return `<a class="fcard rv" style="--i:${Math.min(i, 10) + 3}" href="#/w/${w.id}">
      <span class="go">${ARROW}</span>
      <div class="nm">${esc(w.friend_name)}</div>
      <div class="bal ${b.cls}"><b data-count="${w.balance}" data-sign="${w.balance > 0 ? '+' : w.balance < 0 ? '−' : ''}">${cop(w.balance)}</b>
        <span>${w.balance === 0 ? 'Al día' : w.balance > 0 ? 'te debe' : 'le debes'}</span>
        <div class="bar"><i style="--w:${Math.max(6, Math.round(Math.abs(w.balance) / maxAbs * 100))}%"></i></div></div></a>`;
  }).join('');
  const add = `<button class="fcard add rv" style="--i:${Math.min(wallets.length, 10) + 3}" id="inv"><span class="plus">+</span><div class="nm">Invitar a un amigo</div></button>`;
  $app.innerHTML = `<div class="wrap">${topbar(right)}
    ${wallets.length ? `<div class="hero-grid"><section class="hero">
      <p class="eyebrow rv"><i></i>Hola, ${first}</p>
      <div class="huge ${t.cls} rv" style="--i:1;--n:${(total > 0 || total < 0 ? 1 : 0) + cop(total).length}" data-count="${total}" data-sign="${total > 0 ? '+' : total < 0 ? '−' : ''}">${cop(total)}</div>
      <p class="lead rv" style="--i:2">${total > 0 ? 'En total, tus amigos te deben.' : total < 0 ? 'En total, tú debes.' : 'Todo está al día. Nadie le debe a nadie.'}</p>
    </section>
    <aside class="stats rv" style="--i:3">
      <div><span>Te deben</span><b class="pos" data-count="${owed}">${cop(owed)}</b></div>
      <div><span>Debes</span><b class="neg" data-count="${owe}">${cop(owe)}</b></div>
      <div><span>Amigos</span><b>${wallets.length}</b></div>
      <button class="btn ghost" id="inv2">+ Invitar a un amigo</button>
    </aside></div>${marquee()}<div class="grid">${cards}${add}</div>`
    : `<section class="empty-hero"><p class="eyebrow rv"><i></i>Hola, ${first}</p>
      <h1 class="display rv" style="--i:1">Aún no hay<br><em>nadie</em> aquí</h1>
      <p class="lead rv" style="--i:2">Invita a un amigo con un link y empiecen a llevar las cuentas juntos.</p><br>
      <button class="btn rv" style="--i:3" id="inv">Invitar a un amigo ${ARROW}</button></section>`}
  </div>`;
  document.getElementById('out').onclick = async () => { await api('logout', { body: {} }); state.user = null; location.hash = ''; render(); };
  document.getElementById('inv').onclick = invite;
  const i2 = document.getElementById('inv2'); if (i2) i2.onclick = invite;
}

async function invite() {
  try {
    const { token } = await api('invite_create', { body: {} });
    const url = location.origin + location.pathname + '#/i/' + token;
    if (navigator.share) {
      try { await navigator.share({ title: 'Plata Amigos', text: 'Llevemos las cuentas juntos:', url }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    openSheet(`<h2>Link de <em>invitación</em></h2><p class="mute" style="margin:6px 0 14px">Sirve una sola vez. Mándaselo a tu amigo.</p>
      <input id="u" readonly value="${esc(url)}"><button class="btn block" id="cp" style="margin-top:14px">Copiar link</button>`);
    document.getElementById('u').onfocus = e => e.target.select();
    document.getElementById('cp').onclick = async () => { try { await navigator.clipboard.writeText(url); toast('Link copiado'); } catch { document.getElementById('u').select(); toast('Selecciónalo y cópialo'); } };
  } catch (e) { toast(e.message); }
}

// ---------- Billetera con un amigo ----------
async function viewWallet(id) {
  const w = await api('wallet', { query: '&id=' + id });
  const name = w.friend.name;
  const b = balanceText(w.balance, name);
  const effect = m => (m.kind === 'lent' ? 1 : -1) * (m.mine ? 1 : -1);
  const label = m => m.kind === 'lent' ? (m.mine ? 'Yo puse' : `${name} puso`) : (m.mine ? `${name} me pagó` : `Le pagué a ${name}`);
  const parts = name.trim().split(/\s+/);
  const nameHtml = parts.length > 1 ? `${esc(parts.slice(0, -1).join(' '))} <em>${esc(parts[parts.length - 1])}</em>` : `<em>${esc(name)}</em>`;
  const live = w.movements.filter(m => !m.deleted_at).length;
  $app.innerHTML = `<div class="wrap">${topbar()}
    <div class="split">
      <aside class="panel">
        <button class="back rv" id="back"><span>←</span>Amigos</button>
        <p class="eyebrow rv" style="--i:1;margin-top:18px"><i></i>Cuenta con</p>
        <h1 class="display rv" style="--i:2">${nameHtml}</h1>
        <div class="huge ${b.cls} rv" style="--i:3;--n:${(w.balance ? 1 : 0) + cop(w.balance).length}" data-count="${w.balance}" data-sign="${w.balance > 0 ? '+' : w.balance < 0 ? '−' : ''}">${cop(w.balance)}</div>
        <p class="lead rv" style="--i:4">${esc(b.sub)}</p>
        <div class="actions rv" style="--i:5">
          <button class="btn" id="lent"><span class="lbl">Yo puse plata<small>presté, pagué por él o le pagué</small></span></button>
          <button class="btn ghost" id="repaid"><span class="lbl">Me pagó<small>${esc(parts[0])} me devolvió plata</small></span></button>
        </div>
      </aside>
      <main class="feed">
        <h2 class="rv" style="--i:2"><span>Movimientos</span><span>${live}</span></h2>
        ${w.movements.length ? w.movements.map((m, i) => {
          const e = effect(m) * m.amount, del = m.deleted_at;
          const [yy, mm, dd] = m.happened_on.split('-').map(Number);
          return `<div class="mov rv ${del ? 'del' : ''}" style="--i:${Math.min(i, 12) + 3}" data-id="${m.id}">
            <div class="dt"><b>${dd}</b><span>${MONTHS[mm - 1]} ${String(yy).slice(2)}</span></div>
            <div><div class="tt">${esc(label(m))}${m.edited_at && !del ? '<span class="tag">editado</span>' : ''}${del ? '<span class="tag">eliminado</span>' : ''}</div>
              ${m.note ? `<div class="sub">${esc(m.note)}</div>` : ''}</div>
            <div class="amt ${del ? '' : e > 0 ? 'pos' : 'neg'}">${e > 0 ? '+' : '−'}${cop(m.amount)}</div></div>`;
        }).join('') : '<div class="none rv" style="--i:3">Aún no hay movimientos.<br>Registra el primero.</div>'}
      </main></div></div>`;
  document.getElementById('back').onclick = () => go('');
  document.getElementById('lent').onclick = () => movementForm(w, 'lent');
  document.getElementById('repaid').onclick = () => movementForm(w, 'repaid');
  $app.querySelectorAll('.mov').forEach(el => el.onclick = () => {
    const m = w.movements.find(x => x.id === +el.dataset.id);
    if (m && !m.deleted_at) movementDetail(w, m, label(m));
  });
}

function movementDetail(w, m, lbl) {
  const hist = m.history.map(h => `<li>${h.change_type === 'delete' ? 'Eliminado' : 'Antes'}: ${esc(h.kind === 'lent' ? 'puso' : 'pagó')} ${cop(h.amount)}${h.note ? ' · ' + esc(h.note) : ''} · ${esc(dateLabel(h.happened_on))} <span style="opacity:.6">(cambiado ${esc(h.changed_at.slice(0, 16))})</span></li>`).join('');
  openSheet(`<h2>${esc(lbl)}<br><em class="n">${cop(m.amount)}</em></h2>
    <div class="mute" style="margin-top:6px">${esc(dateLabel(m.happened_on))}${m.note ? ' · ' + esc(m.note) : ''}</div>
    ${hist ? `<p class="eyebrow" style="margin:22px 0 0"><i></i>Historial de cambios</p><ul class="hist">${hist}</ul>` : ''}
    ${m.mine ? '<div style="margin-top:22px;display:grid;gap:10px"><button class="btn" id="ed">Editar</button><button class="btn danger" id="dl">Eliminar</button></div>'
      : '<p class="mute" style="margin-top:18px;font-size:.9rem">Solo quien lo registró puede cambiarlo.</p>'}`);
  if (!m.mine) return;
  document.getElementById('ed').onclick = () => movementForm(w, m.kind, m);
  document.getElementById('dl').onclick = async () => {
    if (!confirm('¿Eliminar este movimiento? Quedará marcado como eliminado y no cuenta en el saldo.')) return;
    try { await api('mov_delete', { body: { id: m.id } }); closeSheet(); toast('Eliminado'); render({ still: true }); } catch (e) { toast(e.message); }
  };
}

function movementForm(w, kind, m = null) {
  const name = w.friend.name;
  const title = m ? 'Editar <em>movimiento</em>' : kind === 'lent' ? 'Yo <em>puse</em> plata' : `${esc(name.split(' ')[0])} <em>me pagó</em>`;
  openSheet(`<h2>${title}</h2>
    <form id="mf"><label>Monto (COP)</label>
    <input class="amount-in" id="amt" inputmode="numeric" autocomplete="off" placeholder="0" required value="${m ? fmt.format(m.amount) : ''}">
    <label>Para qué (opcional)</label><input id="note" maxlength="140" placeholder="ej. almuerzo, taxi, abono" value="${esc(m ? m.note : '')}">
    <label>Fecha</label><input id="date" type="date" required max="${today()}" value="${m ? m.happened_on : today()}">
    <div id="err"></div><button class="btn block" style="margin-top:22px">Guardar ${ARROW}</button></form>`);
  const amt = document.getElementById('amt');
  amt.oninput = () => { const d = amt.value.replace(/\D/g, '').slice(0, 13); amt.value = d ? fmt.format(+d) : ''; };
  setTimeout(() => amt.focus(), 80);
  document.getElementById('mf').onsubmit = async ev => {
    ev.preventDefault();
    const amount = +amt.value.replace(/\D/g, '');
    if (!amount) { document.getElementById('err').innerHTML = '<div class="err">Escribe un monto.</div>'; return; }
    const body = { kind, amount, note: document.getElementById('note').value, happened_on: document.getElementById('date').value };
    const btn = ev.target.querySelector('.btn'); btn.disabled = true;
    try {
      if (m) await api('mov_edit', { body: { ...body, id: m.id } }); else await api('mov_add', { body: { ...body, wallet_id: w.id } });
      closeSheet(); toast('Guardado ✓'); render({ still: true });
    } catch (e) { document.getElementById('err').innerHTML = `<div class="err">${esc(e.message)}</div>`; btn.disabled = false; }
  };
}

// ---------- Hoja inferior ----------
function openSheet(html) {
  closeSheet();
  const bg = document.createElement('div'); bg.className = 'sheet-bg'; bg.id = 'sheet';
  bg.innerHTML = `<div class="sheet"><div class="grab"></div>${html}</div>`;
  bg.onclick = e => { if (e.target === bg) closeSheet(); };
  document.body.appendChild(bg);
}
function closeSheet() { document.getElementById('sheet')?.remove(); }
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });

// ---------- Arranque ----------
(async () => {
  try {
    const r = await api('me');
    state.user = r.user; state.openSignup = r.open_signup;
  } catch { /* se muestra el login */ }
  render();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
