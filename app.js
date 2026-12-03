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
  if (b === 0) return { cls: 'mute', big: 'Al día', sub: 'No se deben nada' };
  return b > 0 ? { cls: 'pos', big: cop(b), sub: `${name} te debe` } : { cls: 'neg', big: cop(b), sub: `Le debes a ${name}` };
}

// ---------- Rutas ----------
function route() { return location.hash.replace(/^#\/?/, '').split('/'); }
function go(h) { location.hash = h; }
window.addEventListener('hashchange', render);

async function render() {
  closeSheet();
  const [r, arg] = route();
  try {
    if (r === 'i' && arg) return await viewInvite(arg);
    if (!state.user) return viewAuth();
    if (r === 'w' && arg) return await viewWallet(+arg);
    return await viewHome();
  } catch (e) {
    if (e.status === 401) { state.user = null; return viewAuth(); }
    $app.innerHTML = `<div class="card center empty"><p>${esc(e.message)}</p><button class="btn" id="retry">Reintentar</button></div>`;
    document.getElementById('retry').onclick = render;
  }
}

// ---------- Autenticación / invitación ----------
async function viewInvite(token) {
  let info;
  try { info = await api('invite_info', { query: '&token=' + encodeURIComponent(token) }); }
  catch (e) {
    $app.innerHTML = `<div class="card center empty"><h2>Invitación no válida</h2><p class="mute">${esc(e.message)}</p><button class="btn" id="home">Ir al inicio</button></div>`;
    document.getElementById('home').onclick = () => go('');
    return;
  }
  if (state.user) {
    $app.innerHTML = `<div class="card center empty"><h2>${esc(info.inviter_name)} te invitó</h2>
      <p class="mute">Se creará una cuenta compartida entre ustedes dos.</p>
      <button class="btn" id="acc">Aceptar</button><p><button class="icon-btn" id="no">Ahora no</button></p></div>`;
    document.getElementById('no').onclick = () => go('');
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
  const draw = () => {
    $app.innerHTML = `<header><h1>Plata Amigos</h1></header>
      ${inviter ? `<div class="card"><b>${esc(inviter)}</b> te invitó a llevar las cuentas juntos. Crea tu cuenta o entra con la que ya tienes.</div>` : ''}
      ${canSignup ? `<div class="tabs"><button data-m="login" class="${mode === 'login' ? 'on' : ''}">Entrar</button><button data-m="register" class="${mode === 'register' ? 'on' : ''}">Crear cuenta</button></div>` : ''}
      <form class="card" id="f" autocomplete="on">
        ${mode === 'register' ? `<label>Tu nombre (como te verán tus amigos)</label><input name="name" required maxlength="60" autocomplete="name">` : ''}
        <label>Usuario</label><input name="username" required maxlength="32" autocapitalize="none" autocorrect="off" autocomplete="username" placeholder="ej. mark">
        <label>Contraseña</label><input name="password" type="password" required minlength="${mode === 'register' ? 6 : 1}" autocomplete="${mode === 'register' ? 'new-password' : 'current-password'}">
        <div id="err"></div>
        <button class="btn" style="margin-top:14px">${mode === 'register' ? 'Crear cuenta' : 'Entrar'}</button>
        ${!canSignup ? '<p class="small mute center">Para crear una cuenta necesitas el link de invitación de un amigo.</p>' : ''}
      </form>`;
    $app.querySelectorAll('.tabs button').forEach(b => b.onclick = () => { mode = b.dataset.m; draw(); });
    document.getElementById('f').onsubmit = async ev => {
      ev.preventDefault();
      const f = Object.fromEntries(new FormData(ev.target));
      const btn = ev.target.querySelector('.btn'); btn.disabled = true;
      try {
        const r = await api(mode, { body: { ...f, invite } });
        state.user = r.user;
        go(r.wallet_id ? 'w/' + r.wallet_id : '');
        if (!r.wallet_id) render();
      } catch (e) { document.getElementById('err').innerHTML = `<div class="err">${esc(e.message)}</div>`; btn.disabled = false; }
    };
  };
  draw();
}

// ---------- Inicio: lista de amigos ----------
async function viewHome() {
  const { wallets } = await api('wallets');
  const total = wallets.reduce((a, w) => a + w.balance, 0);
  const t = balanceText(total, '');
  $app.innerHTML = `<header><h1>Hola, ${esc(state.user.name.split(' ')[0])}</h1><button class="icon-btn" id="out">Salir</button></header>
    ${wallets.length ? `<div class="card center"><div class="mute small">Balance total</div>
      <div class="big ${t.cls}">${total === 0 ? 'Al día' : (total > 0 ? '+' : '−') + cop(total)}</div>
      <div class="mute small">${total > 0 ? 'En total te deben' : total < 0 ? 'En total debes' : 'Nadie le debe a nadie'}</div></div>` : ''}
    <div id="list">${wallets.map(w => {
      const b = balanceText(w.balance, w.friend_name);
      return `<a class="friend" href="#/w/${w.id}"><div class="avatar">${esc(initials(w.friend_name))}</div>
        <div class="grow"><b>${esc(w.friend_name)}</b></div>
        <div class="bal ${b.cls}">${w.balance === 0 ? 'Al día' : cop(w.balance)}<small>${w.balance === 0 ? '' : w.balance > 0 ? 'te debe' : 'le debes'}</small></div></a>`;
    }).join('')}</div>
    ${wallets.length ? '' : '<div class="card center empty"><h2>Aún no tienes amigos</h2><p class="mute">Invita a alguien para empezar a llevar las cuentas.</p></div>'}
    <button class="btn" id="inv">+ Invitar a un amigo</button>`;
  document.getElementById('out').onclick = async () => { await api('logout', { body: {} }); state.user = null; go(''); render(); };
  document.getElementById('inv').onclick = invite;
}

async function invite() {
  try {
    const { token } = await api('invite_create', { body: {} });
    const url = location.origin + location.pathname + '#/i/' + token;
    if (navigator.share) {
      try { await navigator.share({ title: 'Plata Amigos', text: 'Llevemos las cuentas juntos:', url }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    openSheet(`<h2>Link de invitación</h2><p class="mute small">Sirve una sola vez. Mándaselo a tu amigo.</p>
      <input id="u" readonly value="${esc(url)}"><button class="btn" id="cp">Copiar link</button>`);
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
  $app.innerHTML = `<header><button class="icon-btn" id="back">‹ Amigos</button><h1 class="center">${esc(name)}</h1><span style="width:60px"></span></header>
    <div class="card center"><div class="big ${b.cls}">${esc(b.big)}</div><div class="mute">${esc(b.sub)}</div></div>
    <div class="btns">
      <button class="btn" id="lent">Yo puse plata<small>presté, pagué por él o le pagué</small></button>
      <button class="btn alt" id="repaid">Me pagó<small>${esc(name)} me devolvió plata</small></button>
    </div>
    <div class="card">${w.movements.length ? w.movements.map(m => {
      const e = effect(m) * m.amount;
      const del = m.deleted_at;
      return `<div class="mov ${del ? 'del' : ''}" data-id="${m.id}">
        <div class="grow"><b>${esc(label(m))}</b>${m.edited_at && !del ? '<span class="tag">editado</span>' : ''}${del ? '<span class="tag">eliminado</span>' : ''}
          <div class="small mute">${esc(dateLabel(m.happened_on))}${m.note ? ' · ' + esc(m.note) : ''}</div></div>
        <div class="amt ${del ? '' : e > 0 ? 'pos' : 'neg'}">${e > 0 ? '+' : '−'}${cop(m.amount)}</div></div>`;
    }).join('') : '<div class="center mute empty">Aún no hay movimientos.</div>'}</div>`;
  document.getElementById('back').onclick = () => go('');
  document.getElementById('lent').onclick = () => movementForm(w, 'lent');
  document.getElementById('repaid').onclick = () => movementForm(w, 'repaid');
  $app.querySelectorAll('.mov').forEach(el => el.onclick = () => {
    const m = w.movements.find(x => x.id === +el.dataset.id);
    if (m && !m.deleted_at) movementDetail(w, m, label(m));
  });
}

function movementDetail(w, m, lbl) {
  const hist = m.history.map(h => `<li>${h.change_type === 'delete' ? 'Eliminado' : 'Antes'}: ${esc(h.kind === 'lent' ? 'puso' : 'pagó')} ${cop(h.amount)}${h.note ? ' · ' + esc(h.note) : ''} · ${esc(dateLabel(h.happened_on))} <span class="mute">(cambiado ${esc(h.changed_at.slice(0, 16))})</span></li>`).join('');
  openSheet(`<h2>${esc(lbl)} ${cop(m.amount)}</h2>
    <div class="small mute">${esc(dateLabel(m.happened_on))}${m.note ? ' · ' + esc(m.note) : ''}</div>
    ${hist ? `<div class="small" style="margin-top:12px"><b>Historial de cambios</b></div><ul class="hist">${hist}</ul>` : ''}
    ${m.mine ? '<div style="margin-top:16px;display:grid;gap:10px"><button class="btn" id="ed">Editar</button><button class="btn danger" id="dl">Eliminar</button></div>'
      : '<p class="small mute">Solo quien lo registró puede cambiarlo.</p>'}`);
  if (!m.mine) return;
  document.getElementById('ed').onclick = () => movementForm(w, m.kind, m);
  document.getElementById('dl').onclick = async () => {
    if (!confirm('¿Eliminar este movimiento? Quedará marcado como eliminado y no cuenta en el saldo.')) return;
    try { await api('mov_delete', { body: { id: m.id } }); closeSheet(); toast('Eliminado'); render(); } catch (e) { toast(e.message); }
  };
}

function movementForm(w, kind, m = null) {
  const name = w.friend.name;
  const title = m ? 'Editar movimiento' : kind === 'lent' ? 'Yo puse plata' : `${name} me pagó`;
  openSheet(`<h2>${esc(title)}</h2>
    <form id="mf"><label>Monto (COP)</label>
    <input class="amount-in" id="amt" inputmode="numeric" autocomplete="off" placeholder="0" required value="${m ? fmt.format(m.amount) : ''}">
    <label>Para qué (opcional)</label><input id="note" maxlength="140" placeholder="ej. almuerzo, taxi, abono" value="${esc(m ? m.note : '')}">
    <label>Fecha</label><input id="date" type="date" required max="${today()}" value="${m ? m.happened_on : today()}">
    <div id="err"></div><button class="btn" style="margin-top:14px">Guardar</button></form>`);
  const amt = document.getElementById('amt');
  amt.oninput = () => { const d = amt.value.replace(/\D/g, '').slice(0, 13); amt.value = d ? fmt.format(+d) : ''; };
  setTimeout(() => amt.focus(), 50);
  document.getElementById('mf').onsubmit = async ev => {
    ev.preventDefault();
    const amount = +amt.value.replace(/\D/g, '');
    if (!amount) { document.getElementById('err').innerHTML = '<div class="err">Escribe un monto.</div>'; return; }
    const body = { kind, amount, note: document.getElementById('note').value, happened_on: document.getElementById('date').value };
    const btn = ev.target.querySelector('.btn'); btn.disabled = true;
    try {
      if (m) await api('mov_edit', { body: { ...body, id: m.id } }); else await api('mov_add', { body: { ...body, wallet_id: w.id } });
      closeSheet(); toast('Guardado'); render();
    } catch (e) { document.getElementById('err').innerHTML = `<div class="err">${esc(e.message)}</div>`; btn.disabled = false; }
  };
}

// ---------- Hoja inferior ----------
function openSheet(html) {
  closeSheet();
  const bg = document.createElement('div'); bg.className = 'sheet-bg'; bg.id = 'sheet';
  bg.innerHTML = `<div class="sheet">${html}</div>`;
  bg.onclick = e => { if (e.target === bg) closeSheet(); };
  document.body.appendChild(bg);
}
function closeSheet() { document.getElementById('sheet')?.remove(); }

// ---------- Arranque ----------
(async () => {
  try {
    const r = await api('me');
    state.user = r.user; state.openSignup = r.open_signup;
  } catch { /* se muestra el login */ }
  render();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
