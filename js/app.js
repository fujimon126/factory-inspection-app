/* =========================================================
   工場点検アプリ  画面制御
   ========================================================= */
const $ = sel => document.querySelector(sel);
const $$ = sel => Array.from(document.querySelectorAll(sel));
/* 要素が見つからない等の理由でボタン登録に失敗しても、
   他のボタンの登録処理を止めないための安全なイベント登録 */
function on(sel, evt, fn) {
  try {
    const el = $(sel);
    if (!el) { console.error('要素が見つかりません: ' + sel); return; }
    el.addEventListener(evt, fn);
  } catch (e) {
    console.error('イベント登録に失敗しました: ' + sel, e);
  }
}
function onAll(sel, evt, fn) {
  try {
    $$(sel).forEach(el => el.addEventListener(evt, fn));
  } catch (e) {
    console.error('イベント登録に失敗しました: ' + sel, e);
  }
}

let currentView = 'inspect';
let editing = null;      // 編集中の点検記録
let toastTimer = null;
let masterSyncTimer = null;

/* ---------------- 共通UI ---------------- */
function toast(msg, isErr) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (isErr ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 2800);
}
function busy(on, text) {
  $('#overlayText').textContent = text || '';
  $('#overlay').classList.toggle('hidden', !on);
}
function show(view) {
  ['inspect', 'form', 'repair', 'rform', 'todo', 'history', 'dash', 'settings', 'master'].forEach(v => {
    $('#view-' + v).classList.toggle('hidden', v !== view);
  });
  currentView = view;
  const tabOf = { form: 'inspect', rform: repReturn, master: 'settings' }[view] || view;
  $$('.tab').forEach(b => b.classList.toggle('active', b.dataset.view === tabOf));
  $('#btnBack').classList.toggle('hidden', !['form', 'rform', 'master'].includes(view));
  $('#appTitle').textContent = {
    inspect: '工場点検', form: isViewer() ? '点検記録' : '点検項目',
    repair: '修理', rform: isViewer() ? '修理記録' : '修理内容',
    todo: '要対応リスト', history: '点検履歴',
    dash: '進捗状況', settings: '設定', master: '点検機械・項目の編集'
  }[view];
  if (view === 'todo') ownerAutoPull();
  window.scrollTo(0, 0);
  if (view === 'inspect') renderMachineGrid();
  if (view === 'repair') renderRepair();
  if (view === 'todo') renderTodo();
  if (view === 'history') { renderHistory(); updateMoveCount(); }
  if (view === 'dash') renderDash();
  if (view === 'settings') renderSettings();
  if (view === 'master') renderMaster();
}

/* 点検場所のプルダウンを設定内容から作り直す（値は場所ID） */
function renderSiteOptions() {
  const sites = Store.sites();
  const cur = $('#inpSite').value, hisCur = $('#hisSite').value;
  const todoCur = $('#todoSite').value;
  const opts = sites.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
  $('#inpSite').innerHTML = opts;
  $('#hisSite').innerHTML = '<option value="">すべての場所</option>' + opts;
  $('#todoSite').innerHTML = '<option value="">すべての場所</option>' + opts;
  const frmCur = $('#frmSite').value, mvFromCur = $('#mvFrom').value, mvToCur = $('#mvTo').value;
  const repCur = $('#repSite').value, rfCur = $('#rfSite').value;
  $('#repSite').innerHTML = opts;
  $('#rfSite').innerHTML = opts;
  if (sites.some(s => s.id === repCur)) $('#repSite').value = repCur;
  if (sites.some(s => s.id === rfCur)) $('#rfSite').value = rfCur;
  $('#frmSite').innerHTML = opts;
  $('#mvFrom').innerHTML = opts;
  $('#mvTo').innerHTML = opts;
  if (sites.some(s => s.id === frmCur)) $('#frmSite').value = frmCur;
  if (sites.some(s => s.id === mvFromCur)) $('#mvFrom').value = mvFromCur;
  if (sites.some(s => s.id === mvToCur)) $('#mvTo').value = mvToCur;
  if (sites.some(s => s.id === cur)) $('#inpSite').value = cur;
  if (hisCur === '' || sites.some(s => s.id === hisCur)) $('#hisSite').value = hisCur;
  if (todoCur === '' || sites.some(s => s.id === todoCur)) $('#todoSite').value = todoCur;
}
function siteName(id) { return Store.siteName(id); }
/* 記録の表示用工場名。名称変更後は現在の名称を表示する */
function siteLabel(rec) {
  return (rec.siteId && Store.siteName(rec.siteId)) || rec.site || '';
}

/* ドライブの縮小画像は、一度に多く読み込むと一時的に失敗することがある。
   失敗した写真は間隔をあけて最大3回まで読み込み直す */
document.addEventListener('error', e => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.src.startsWith('https://drive.google.com/thumbnail')) return;
  const n = Number(img.dataset.retry || 0);
  if (n >= 3) return;
  img.dataset.retry = n + 1;
  setTimeout(() => { img.src = img.src.replace(/&retry=\d+$/, '') + '&retry=' + (n + 1); }, 2000 * (n + 1));
}, true);

/* ---------------- 初期化 ---------------- */
function init() {
  // 共有リンク／オーナー用リンクで開かれた場合は、先に設定を取り込む
  consumeLinkHash();
  applyRoleClass();

  // セレクト初期化
  renderSiteOptions();
  $('#inpDate').value = Util.today();
  $('#hisMonth').value = Util.ym(Util.today());
  $('#dashMonth').value = Util.ym(Util.today());
  const st = Store.settings();
  $('#inpInspector').value = st.inspector || '';
  const last = localStorage.getItem('fi_lastSite');
  if (last && Store.sites().some(s => s.id === last)) $('#inpSite').value = last;

  // イベント登録。
  // 1か所が要素未検出などで失敗しても、他のボタンの登録が止まらないよう
  // それぞれ独立して try/catch する（on/onAll ヘルパー）。
  onAll('.tab', 'click', function () { show(this.dataset.view); });
  on('#btnBack', 'click', () => show({ master: 'settings', rform: repReturn }[currentView] || 'inspect'));
  on('#btnOpenMaster', 'click', () => show('master'));
  on('#btnAddMachine', 'click', addMachine);
  on('#btnResetMachines', 'click', resetMachines);
  on('#inpDate', 'change', renderMachineGrid);
  on('#inpSite', 'change', () => {
    localStorage.setItem('fi_lastSite', $('#inpSite').value);
    renderMachineGrid();
  });
  on('#inpInspector', 'change', () => Store.saveSettings({ inspector: $('#inpInspector').value.trim() }));
  on('#btnSave', 'click', saveRecord);
  on('#btnDelete', 'click', deleteRecord);
  onAll('[data-bulk]', 'click', function () { bulkSet(this.dataset.bulk); });
  onAll('#noteJudges .jbtn', 'click', function () { setNoteJudge(this.dataset.nj); });
  on('#notePhotoBtn', 'click', pickNotePhoto);
  ['#hisMonth', '#hisSite', '#hisStatus', '#hisMachine', '#hisRepStatus', '#hisAll', '#hisInspAll'].forEach(s => on(s, 'change', renderHistory));
  onAll('.segtab', 'click', function () { setHistoryKind(this.dataset.hk); });
  ['#todoSite', '#todoKind', '#todoDone'].forEach(s => on(s, 'change', renderTodo));
  on('#btnCsv', 'click', exportCsv);
  $('#mvDate').value = Util.today();
  ['#mvDate', '#mvFrom', '#mvTo'].forEach(s => on(s, 'change', updateMoveCount));
  on('#btnMove', 'click', moveRecordsSite);
  on('#dashMonth', 'change', renderDash);
  // 共有された人が自分で日付・月を選んだら、以降は自動で動かさない
  ['inpDate', 'repDate', 'hisMonth', 'dashMonth'].forEach(id => on('#' + id, 'change', () => { viewerPicked[id] = true; }));
  on('#btnPull', 'click', pullFromSheet);
  on('#btnSync', 'click', () => syncNow(true));
  on('#btnVwSave', 'click', () => {
    const name = $('#vwName').value.trim();
    Store.saveSettings({ inspector: name });
    $('#inpInspector').value = name;
    toast('氏名を保存しました');
  });
  on('#btnVwPull', 'click', () => refreshShared(true));
  on('#btnVwExit', 'click', exitViewer);
  on('#btnSaveSettings', 'click', saveSettings);
  // 号機の候補は点検場所・点検日で変わる。手入力したときは選択中の表示を合わせる
  on('#frmSite', 'change', renderUnitChips);
  on('#frmDate', 'change', renderUnitChips);
  on('#inpUnit', 'input', renderUnitChips);
  on('#btnTest', 'click', testConnection);
  on('#btnPhotoFolderCheck', 'click', () => photoFolder(false));
  on('#btnPhotoFolderSave', 'click', () => photoFolder(true));
  on('#btnPhotoReshare', 'click', resharePhotos);
  on('#btnExportJson', 'click', exportJson);
  on('#btnClearSynced', 'click', clearSynced);

  on('#doneCancel', 'click', closeDoneDialog);
  on('#doneSubmit', 'click', submitDone);
  on('#donePhotoBtn', 'click', pickDonePhoto);
  on('#doneDialog', 'click', ev => { if (ev.target.id === 'doneDialog') closeDoneDialog(); });
  on('#lbClose', 'click', closePhoto);
  on('#lbShare', 'click', sharePhoto);
  on('#lightbox', 'click', ev => { if (ev.target.id === 'lightbox') closePhoto(); });
  initRepair();   // 修理タブ（js/repair.js）

  window.addEventListener('online', () => { updateNet(); if (Store.settings().autoSync) syncNow(false); });
  window.addEventListener('offline', updateNet);
  window.addEventListener('masterchange', scheduleMasterSync);
  updateNet();
  renderMachineGrid();
  updatePendingBadge();
  updateTodoBadge();

  if (Store.isViewer()) {
    // 共有された人は要対応から始め、スプレッドシートの最新内容を取り込む
    fitViewerMonth();
    show('todo');
    refreshShared(false);
  } else {
    ownerAutoPull();
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* 未対応環境は無視 */ });
  }
}

/* ---------------- 共有（閲覧モード） ---------------- */
function isViewer() { return Store.isViewer(); }
function applyRoleClass() {
  document.body.classList.toggle('viewer', isViewer());
}
/* 閲覧モードでは変更操作をさせない（画面で隠したうえでの二重の防止） */
function viewerBlocked() {
  if (!isViewer()) return false;
  toast('閲覧モードでは変更できません（要対応の操作と修理記録の登録のみ行えます）', true);
  return true;
}

/* リンクに埋め込む情報（連携URLと鍵）を URL の # 以降に入れる。
   # 以降はサーバーに送られないため、鍵が GitHub のログ等に残らない。 */
function encodeLink(obj) {
  return btoa(JSON.stringify(obj)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function decodeLink(s) {
  const b = s.replace(/-/g, '+').replace(/_/g, '/');
  return JSON.parse(atob(b + '='.repeat((4 - b.length % 4) % 4)));
}
function appBaseUrl() { return location.origin + location.pathname; }
function shareLink() {
  const s = Store.settings();
  return s.shareKey ? appBaseUrl() + '#share=' + encodeLink({ g: s.gasUrl, k: s.shareKey }) : '';
}
function ownerLink() {
  const s = Store.settings();
  return s.ownerKey ? appBaseUrl() + '#owner=' + encodeLink({ g: s.gasUrl, k: s.ownerKey }) : '';
}

function consumeLinkHash() {
  const m = /^#(share|owner)=([A-Za-z0-9_-]+)$/.exec(location.hash || '');
  if (!m) return;
  history.replaceState(null, '', location.pathname + location.search);
  let data;
  try { data = decodeLink(m[2]); } catch (e) { data = null; }
  if (!data || !data.g || !data.k) { setTimeout(() => toast('リンクが正しくありません', true), 300); return; }

  if (m[1] === 'share') {
    const s = Store.settings();
    const unsent = Store.unsynced().length + Store.unsyncedRepairs().length;
    // 同じスプレッドシートの共有リンクを開き直しただけなら、未送信の修理記録・要対応の操作は残して後で送る
    const sameSheet = s.role === 'viewer' && s.gasUrl === data.g;
    if (s.role !== 'viewer' && (Store.records().length || Store.repairs().length || s.ownerKey)) {
      if (!confirm('共有リンクを開くと、この端末は「閲覧モード」になり、点検の入力ができなくなります。' +
        (unsent ? `\n\n※ この端末に未送信の記録が ${unsent} 件あります。切り替えると失われます。` : '') +
        '\n\n閲覧モードに切り替えますか？')) return;
    } else if (s.role === 'viewer' && !sameSheet && unsent) {
      if (!confirm(`別のスプレッドシートの共有リンクに切り替えます。\n\n※ まだ送信していない記録が ${unsent} 件あります。切り替えると失われます。先に ⇅ ボタンで送信してください。\n\n切り替えますか？`)) return;
    }
    Store.writeAll(sameSheet ? Store.unsynced() : []);
    Store.writeRepairs(sameSheet ? Store.unsyncedRepairs() : []);
    Store.saveSettings({ role: 'viewer', gasUrl: data.g, shareKey: data.k, ownerKey: '', ownerClaimed: false, autoSync: true, lastMasterHash: '' });
    setTimeout(() => toast('共有リンクを開きました（閲覧モード）'), 300);
  } else {
    Store.saveSettings({ role: 'owner', gasUrl: data.g, ownerKey: data.k, ownerClaimed: false, lastMasterHash: '' });
    setTimeout(() => toast('この端末をオーナーとして登録しました'), 300);
  }
}

/* 共有された人：未送信の要対応操作を送り、スプレッドシートの最新内容を取り込む */
let sharedRefreshing = false;
let sharedAgain = false;
async function refreshShared(manual) {
  if (!isViewer()) return;
  // 取得中に修理記録の保存などがあったら、終わってからもう一度送る
  if (sharedRefreshing) { sharedAgain = true; return; }
  if (!navigator.onLine) { if (manual) toast('オフラインです', true); return; }
  sharedRefreshing = true;
  if (manual) busy(true, '最新の情報を取得中…');
  try {
    let repSent = 0;
    if (Store.unsynced().length || Store.unsyncedRepairs().length) repSent = (await Store.push()).repSent || 0;
    await Store.pull('');
    renderSiteOptions();
    fitViewerMonth();
    rerenderCurrent();
    if (repSent) toast(`修理記録 ${repSent} 件を送信しました`);
    else if (manual) toast('最新の情報を取得しました');
  } catch (e) {
    toast('送信・取得に失敗：' + e.message, true);
  } finally {
    sharedRefreshing = false;
    busy(false);
    updatePendingBadge();
    updateTodoBadge();
    if (sharedAgain) { sharedAgain = false; refreshShared(false); }
  }
}

/* 共有された人：今月の記録がまだ無いとき（月初など）、点検・履歴・進捗の表示を
   記録のある最新の月に合わせる。本人が日付・月を変えた後は動かさない。 */
const viewerPicked = { inpDate: false, repDate: false, hisMonth: false, dashMonth: false };
function fitViewerMonth() {
  if (!isViewer()) return;
  const reps = Store.repairs();
  if (reps.length && !viewerPicked.repDate && !reps.some(r => Util.ym(r.date) === Util.ym($('#repDate').value))) {
    $('#repDate').value = reps.reduce((a, r) => (r.date > a ? r.date : a), '');
  }
  const recs = Store.records();
  if (!recs.length) return;
  const latest = recs.reduce((a, r) => (r.date > a ? r.date : a), '');
  const hasMonth = ym => recs.some(r => Util.ym(r.date) === ym);
  if (!viewerPicked.inpDate && !hasMonth(Util.ym($('#inpDate').value))) $('#inpDate').value = latest;
  if (!viewerPicked.hisMonth && !hasMonth($('#hisMonth').value)) $('#hisMonth').value = Util.ym(latest);
  if (!viewerPicked.dashMonth && !hasMonth($('#dashMonth').value)) $('#dashMonth').value = Util.ym(latest);
}

/* オーナー：共有中は、共有された人の「対応完了」を取り込むため裏で最新を取得する（3分に1回まで） */
let ownerPullAt = 0;
async function ownerAutoPull(force) {
  const s = Store.settings();
  if (isViewer() || !s.ownerKey || !s.gasUrl || !navigator.onLine) return;
  if (!force && Date.now() - ownerPullAt < 180000) return;
  ownerPullAt = Date.now();
  try {
    await Store.pull('');
    updateTodoBadge();
    if (['todo', 'history', 'dash', 'inspect'].includes(currentView)) rerenderCurrent();
  } catch (e) { /* 裏での取得なので失敗しても表示しない */ }
}

function rerenderCurrent() {
  if (currentView === 'inspect') renderMachineGrid();
  if (currentView === 'repair') renderRepair();
  if (currentView === 'todo') renderTodo();
  if (currentView === 'history') renderHistory();
  if (currentView === 'dash') renderDash();
  if (currentView === 'settings') renderSettings();
}

function exitViewer() {
  const unsentRep = Store.unsyncedRepairs().length;
  if (!confirm('閲覧モードを終了します。この端末に取り込んだ表示用のデータは消去されます（スプレッドシートのデータは消えません）。' +
    (unsentRep ? `\n\n※ まだ送信していない修理記録が ${unsentRep} 件あります。終了すると失われます。先に ⇅ ボタンで送信してください。` : '') +
    '\n\nよろしいですか？')) return;
  Store.writeAll([]);
  Store.writeRepairs([]);
  ['fi_sites_v1', 'fi_machines_v1', 'fi_targets_v1'].forEach(k => localStorage.removeItem(k));
  Store.saveSettings({ role: 'owner', gasUrl: '', shareKey: '', ownerKey: '', lastMasterHash: '' });
  location.reload();
}

/* オーナー：共有リンクの作成・表示 */
function renderShareBox() {
  const s = Store.settings();
  const box = $('#shareBox');
  if (!s.gasUrl) {
    box.innerHTML = '<p class="hint">先に下の「スプレッドシート連携」でURLを設定してください。</p>';
    return;
  }
  if (!s.shareKey) {
    box.innerHTML = '<button id="btnShareStart" class="btn primary" style="width:100%">共有を開始する（共有リンクを作成）</button>' +
      '<p class="hint" style="margin-top:8px">開始すると、スプレッドシートへの書き込みにこの端末の「オーナー鍵」が必要になります。' +
      '別の端末でも点検を入力する場合は、開始後に表示される「オーナー用リンク」をその端末で開いてください。</p>';
    on('#btnShareStart', 'click', () => startShare(false));
    return;
  }
  box.innerHTML = `
    <label class="hint" style="margin:0 0 4px;display:block">共有リンク（相手に送ってください）</label>
    <input type="text" class="sharelink" id="shareLinkText" readonly value="${esc(shareLink())}">
    <div class="shareacts">
      <button id="btnShareCopy" class="btn primary sm">コピー</button>
      <button id="btnShareSend" class="btn ghost sm">LINE・メールで送る</button>
    </div>
    <details style="margin-top:12px">
      <summary class="hint" style="cursor:pointer">共有リンクを作り直す（今のリンクを使えなくする）</summary>
      <p class="hint">今の共有リンクは使えなくなり、共有した相手には新しいリンクを送り直す必要があります。</p>
      <button id="btnShareRegen" class="btn ghost danger sm" style="width:100%">共有リンクを作り直す</button>
    </details>
    <details style="margin-top:8px">
      <summary class="hint" style="cursor:pointer">オーナー用リンク（自分の別の端末で点検を入力する場合）</summary>
      <p class="hint">このリンクを開いた端末は、点検の入力・編集・設定の変更ができるようになります。<b>自分以外には絶対に送らないでください。</b></p>
      <input type="text" class="sharelink" id="ownerLinkText" readonly value="${esc(ownerLink())}">
      <div class="shareacts"><button id="btnOwnerCopy" class="btn ghost sm">オーナー用リンクをコピー</button></div>
    </details>`;
  on('#btnShareCopy', 'click', () => copyText(shareLink(), '共有リンクをコピーしました'));
  on('#btnShareSend', 'click', () => doShare({ title: '工場点検アプリ（共有）',
    text: '工場点検アプリの共有リンクです。開くと点検の記録・進捗を見られ、要対応の「対応完了」と修理記録の登録ができます。\n' + shareLink() }));
  on('#btnShareRegen', 'click', () => {
    if (confirm('共有リンクを作り直します。今の共有リンクは使えなくなります。よろしいですか？')) startShare(true);
  });
  on('#btnOwnerCopy', 'click', () => copyText(ownerLink(), 'オーナー用リンクをコピーしました'));
}
async function startShare(regenerate) {
  if (!navigator.onLine) return toast('オフラインです', true);
  busy(true, regenerate ? '共有リンクを作り直しています…' : '共有を開始しています…');
  try {
    await Store.setupShare(regenerate);
    toast(regenerate ? '共有リンクを作り直しました' : '共有を開始しました。共有リンクを相手に送ってください');
    renderShareBox();
  } catch (e) {
    toast(e.message, true);
  } finally {
    busy(false);
  }
}
async function copyText(text, msg) {
  try {
    await navigator.clipboard.writeText(text);
    toast(msg);
  } catch (e) {
    toast('コピーできませんでした。リンクを長押ししてコピーしてください', true);
  }
}

/* 工場・機械・点検対象の編集が続いても、最後の変更から少し待って1回だけ同期する */
function scheduleMasterSync() {
  clearTimeout(masterSyncTimer);
  masterSyncTimer = setTimeout(() => {
    const st = Store.settings();
    if (st.autoSync && st.gasUrl && navigator.onLine) syncNow(false);
  }, 800);
}

function updateNet() {
  const b = $('#netBadge');
  b.classList.toggle('off', !navigator.onLine);
  b.title = navigator.onLine ? 'オンライン' : 'オフライン（端末に保存されます）';
}
function updatePendingBadge() {
  const n = Store.unsynced().length + Store.unsyncedRepairs().length;
  $('#pendingDot').classList.toggle('hidden', n === 0);
}

/* ---------------- ③ 機械選択 ---------------- */
/* 点検は毎月実施のため、選択中の日付が属する「月」の記録を対象にする（新しい日付が来ても消えない） */
function monthRecords(siteId, mid) {
  const ym = Util.ym($('#inpDate').value);
  return Store.records()
    .filter(r => Util.ym(r.date) === ym && sameSite(r, siteId) && (!mid || r.machineId === mid))
    .sort((a, b) => (b.date + (b.createdAt || '')).localeCompare(a.date + (a.createdAt || '')));
}
function shortDate(d) {
  const p = String(d || '').split('-');
  return p.length === 3 ? `${+p[1]}/${+p[2]}` : '';
}

function renderMachineGrid() {
  const date = $('#inpDate').value, siteId = $('#inpSite').value;
  const monthRecs = monthRecords(siteId);
  const targets = Store.targets()[siteId] || [];
  const [y, mo] = Util.ym(date).split('-');

  $('#dayHint').textContent =
    `${y}年${+mo}月　${siteName(siteId)}　今月 ${monthRecs.length} 件登録済 / 対象 ${targets.length} 項目`;

  $('#machineGrid').innerHTML = Store.machines().map((m, i) => {
    const recs = monthRecs.filter(r => r.machineId === m.id);
    const st = recs.length ? worstStatus(recs) : null;
    const flag = st ? `<span class="flag ${JUDGE[st].cls}">${recs.length > 1 ? recs.length + '件 ' : ''}${JUDGE[st].label}</span>` : '';
    const last = recs.length ? `<span class="mdate">${shortDate(recs[0].date)} 実施</span>` : '';
    return `<button class="mcard ${recs.length ? 'done' : ''}" data-mid="${m.id}">
      <span class="num">${i + 1}</span>${flag}
      <span class="ico">${esc(m.icon)}</span>${esc(m.name)}${last}
    </button>`;
  }).join('');

  $$('#machineGrid .mcard').forEach(b => b.addEventListener('click', () => onPickMachine(b.dataset.mid)));
}
/* 記録が指定の場所のものか判定（シート取込データは名称のみのため名称でも照合） */
function sameSite(rec, siteId) {
  if (rec.siteId) return rec.siteId === siteId;
  return rec.site === siteName(siteId);
}
function worstStatus(recs) {
  const all = recs.map(r => r.status);
  if (all.includes('NG')) return 'NG';
  if (all.includes('CAUTION')) return 'CAUTION';
  if (all.includes('OK')) return 'OK';
  return 'NA';
}

function onPickMachine(mid) {
  const siteId = $('#inpSite').value;
  const exist = monthRecords(siteId, mid);
  if (isViewer()) {
    // 閲覧モード：記録を見るだけ（新規の点検は作れない）
    if (!exist.length) return toast('この機械の今月の点検記録はありません');
    if (exist.length === 1) return openForm(mid, exist[0].id);
    const list = exist.map((r, i) => `${i + 1}. ${shortDate(r.date)} ${r.unit || '（号機未入力）'}／${JUDGE[r.status].label}`).join('\n');
    const pick = prompt(`見る記録の番号を入力してください\n${list}`, '1');
    const k = parseInt(pick, 10) - 1;
    if (exist[k]) openForm(mid, exist[k].id);
    return;
  }
  if (exist.length === 0) return openForm(mid, null);

  // 今月の既存記録あり → 編集 or 新規（別号機・別日）を選択
  const names = exist.map((r, i) => `${i + 1}. ${shortDate(r.date)} ${r.unit || '（号機未入力）'}／${JUDGE[r.status].label}`).join('\n');
  const ans = prompt(
    `${Store.machineById(mid).name} は今月すでに登録があります。\n${names}\n\n編集する番号を入力（新規追加は「n」）`,
    '1'
  );
  if (ans === null) return;
  if (ans.toLowerCase() === 'n') return openForm(mid, null);
  const idx = parseInt(ans, 10) - 1;
  if (exist[idx]) openForm(mid, exist[idx].id);
}

/* ---------------- ④ 点検項目フォーム ---------------- */
function inspectionItemsForMachine(machine, siteId) {
  if (machine.id !== 'm20') return machine.items;
  // 工場ごとの投入機の構成は「設定 → 投入機の構成」で登録する（端末内にのみ保存）
  const groups = Store.dosingOf(siteId);
  if (!groups) {
    return machine.items.map(it => it.name === '流量測定' ? Object.assign({}, it, { unit: '' }) : it);
  }

  const flowTemplate = machine.items.find(it => it.name === '流量測定') ||
    { name: '流量測定', type: 'num', unit: '', step: '0.1' };
  const flows = [];
  groups.forEach(group => {
    group.ports.forEach(portLabel => {
      const parts = String(portLabel).trim().split(/\s+/);
      const port = parts.shift();
      const chemical = parts.join(' ');
      flows.push({
        name: `${group.machine} ${port}${chemical ? ' ' + chemical : ''} 流量測定`,
        type: 'num', unit: '', step: flowTemplate.step || '0.1',
        dosingMachine: group.machine, dosingPort: port, chemical
      });
    });
  });
  // 漏れ確認・溶剤残量確認など、流量測定以外の既存項目はそのまま残す。
  return flows.concat(machine.items.filter(it => it.name !== '流量測定'));
}

/* 投入機の測定値を自動判定する（350以上=良、300以上350未満=要注意、300未満=不良）。 */
function isDosingMeasurement(it) {
  return editing && editing.machineId === 'm20' &&
    !!(it.dosingMachine || it.dosingPort || /流量測定/.test(String(it.name || '')));
}
function dosingJudge(value) {
  if (value === '' || value == null || !Number.isFinite(Number(value))) return '';
  const n = Number(value);
  return n < 300 ? 'NG' : (n < 350 ? 'CAUTION' : 'OK');
}
function applyDosingJudge(it) {
  if (isDosingMeasurement(it)) it.judge = dosingJudge(it.value);
}

function openForm(mid, recId) {
  if (isViewer() && !recId) return;   // 閲覧モードでは新しい点検は作らない
  let m = Store.machineById(mid);
  // 閲覧モードでは、端末に機械の定義が無くても記録の内容だけで表示する
  if (!m && isViewer() && recId) {
    const r = Store.get(recId);
    m = { id: mid, name: r ? r.machineName : '点検記録', icon: '🔧', items: [] };
  }
  if (!m) return toast('この点検機械は削除されています', true);
  if (recId) {
    editing = JSON.parse(JSON.stringify(Store.get(recId)));
    // 「点検済み」項目の追加前に保存した記録には項目が無いため、開いたときに補う。
    // シートから取り込んだ記録は目印(isCompletion)が無いので、名前で見つけて目印を付け直す。
    if (!Store.isFree(m)) {
      const c = Util.completionItemOf(editing);
      if (c) {
        c.isCompletion = true;
      } else if ((m.items || []).some(i => i.isCompletion)) {
        editing.items.push({
          name: '点検済み', type: 'judge', unit: '', isCompletion: true,
          judge: '', value: '', note: '', photo: '', photoUrl: ''
        });
      }
    }
  } else {
    const site = siteName($('#inpSite').value);
    const inspectionItems = inspectionItemsForMachine(m, $('#inpSite').value);
    editing = {
      id: Util.uuid(),
      date: $('#inpDate').value,
      siteId: $('#inpSite').value,
      site,
      inspector: $('#inpInspector').value.trim(),
      machineId: mid,
      machineName: m.name,
      unit: '',
      items: inspectionItems.map(it => ({
        name: it.name, type: it.type || 'judge', unit: it.unit || '',
        step: it.step || '', dosingMachine: it.dosingMachine || '',
        dosingPort: it.dosingPort || '', chemical: it.chemical || '',
        isCompletion: !!it.isCompletion,
        judge: '', value: '', note: '', photo: '', photoUrl: ''
      })),
      note: '',
      status: 'NA',
      createdAt: new Date().toISOString(),
      synced: false
    };
  }
  $('#formHead').innerHTML =
    `${esc(m.icon)} ${esc(m.name)}<small>${Util.fmtDate(editing.date)}　${esc(editing.site)}　点検者：${esc(editing.inspector || '－')}</small>`;
  $('#inpUnit').value = editing.unit || '';
  $('#inpNote').value = editing.note || '';
  // 点検場所・点検日は後から修正できる（場所を間違えて入力した場合など）
  const formSiteId = editing.siteId || Store.siteIdByName(editing.site);
  if (formSiteId) $('#frmSite').value = formSiteId;
  $('#frmDate').value = editing.date || '';
  $('#btnDelete').classList.toggle('hidden', !recId);
  unitEditMode = false;
  renderUnitChips();
  renderItems();
  renderNoteExtras();
  // 閲覧モードでは入力欄をすべて読み取り専用にする
  $$('#view-form input, #view-form select, #view-form textarea').forEach(el => { el.disabled = isViewer(); });
  show('form');
}

/* 号機・設備No. の候補：同じ点検場所・同じ機械の過去の点検記録に入っている号機と、追加した号機を並べる。
   候補から外した号機は出さない。全角・半角の違い（「１号機」と「1号機」）は同じものとして扱い、
   数字の順（1, 2, 10）に並べる。追加・削除は端末内にのみ保存する（Store.unitPrefs）。 */
let unitEditMode = false;   // 候補の「編集」中（×で候補から外せる）
function unitOptions(siteId, rec) {
  const ym = Util.ym($('#frmDate').value || rec.date || '');
  const prefs = Store.unitPrefs(siteId, rec.machineId);
  const hidden = new Set(prefs.hide);
  const byKey = new Map();
  Store.records().forEach(r => {
    const u = String(r.unit || '').trim();
    if (!u || r.id === rec.id || !sameSite(r, siteId)) return;
    if (r.machineId ? r.machineId !== rec.machineId : r.machineName !== rec.machineName) return;
    const k = Store.unitKey(u);
    if (hidden.has(k)) return;
    const o = byKey.get(k) || { unit: u, at: '', done: false };
    // 書き方が複数ある場合は、いちばん最近の記録の書き方を表示する
    const at = (r.date || '') + (r.createdAt || '');
    if (at >= o.at) { o.unit = u; o.at = at; }
    if (Util.ym(r.date) === ym) o.done = true;   // 今月すでに点検した号機
    byKey.set(k, o);
  });
  // 追加した号機（点検記録がなくても候補に出す）
  prefs.add.forEach(u => {
    const k = Store.unitKey(u);
    if (!hidden.has(k) && !byKey.has(k)) byKey.set(k, { unit: u, at: '', done: false });
  });
  return [...byKey.values()].sort((a, b) => a.unit.localeCompare(b.unit, 'ja', { numeric: true }));
}
function renderUnitChips() {
  if (!editing) return;
  const siteId = $('#frmSite').value;
  const opts = unitOptions(siteId, editing);
  $('#inpUnitList').innerHTML = opts.map(o => `<option value="${esc(o.unit)}"></option>`).join('');
  if (isViewer()) { $('#unitChips').innerHTML = ''; return; }
  if (!opts.length) unitEditMode = false;
  const cur = Store.unitKey($('#inpUnit').value);
  const label = unitEditMode ? '× をタップすると候補から外せます（点検記録は消えません）'
    : (opts.length ? 'これまでの号機（タップで入力）' : '号機の候補はまだありません');
  $('#unitChips').innerHTML = `<span class="ulabel">${label}</span>` + opts.map(o => unitEditMode
    ? `<button type="button" class="del" data-unit-del="${esc(o.unit)}" aria-label="${esc(o.unit)} を候補から外す">${esc(o.unit)}<b>×</b></button>`
    : `<button type="button" data-unit="${esc(o.unit)}" class="${Store.unitKey(o.unit) === cur ? 'on' : ''}">${esc(o.unit)}${o.done ? '<small>今月済</small>' : ''}</button>`
  ).join('') +
    (unitEditMode ? '' : '<button type="button" class="ctl" data-unit-add>＋ 追加</button>') +
    (opts.length ? `<button type="button" class="ctl" data-unit-edit>${unitEditMode ? '完了' : '編集'}</button>` : '');

  $$('#unitChips [data-unit]').forEach(b => b.addEventListener('click', () => {
    $('#inpUnit').value = b.dataset.unit;
    renderUnitChips();
  }));
  $$('#unitChips [data-unit-del]').forEach(b => b.addEventListener('click', () => {
    Store.removeUnit(siteId, editing.machineId, b.dataset.unitDel);
    toast(`「${b.dataset.unitDel}」を候補から外しました`);
    renderUnitChips();
  }));
  if (opts.length) on('#unitChips [data-unit-edit]', 'click', () => { unitEditMode = !unitEditMode; renderUnitChips(); });
  if (!unitEditMode) on('#unitChips [data-unit-add]', 'click', () => {
    const typed = $('#inpUnit').value.trim();
    const known = opts.some(o => Store.unitKey(o.unit) === Store.unitKey(typed));
    const name = (prompt('候補に追加する号機・設備No.を入力してください', typed && !known ? typed : '') || '').trim();
    if (!name) return;
    if (name.length > 30) return toast('30文字以内で入力してください', true);
    Store.addUnit(siteId, editing.machineId, name);
    $('#inpUnit').value = name;
    toast(`「${name}」を候補に追加しました`);
    renderUnitChips();
  });
}

/* 備考欄そのものを「備考」という点検項目として保持する。
   こうすることで判定・写真・要対応リスト・スプレッドシートの仕組みをそのまま使える。 */
function noteItem() {
  let i = editing.items.findIndex(x => x.isNote);
  if (i < 0) {
    editing.items.push({
      name: '備考', isNote: true, type: 'judge', unit: '',
      judge: '', value: '', note: '', photo: '', photoUrl: ''
    });
    i = editing.items.length - 1;
  }
  return editing.items[i];
}
/* 点検項目として数える対象（備考は除く） */
function realItems() {
  return editing.items.filter(x => !x.isNote);
}

/* ---- 写真（1項目に複数枚） ---- */
/* 画像を選ばせ（複数選択可）、縮小したDataURLの配列を onDone に渡す */
function pickImages(onDone) {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = 'image/*';
  inp.multiple = true;
  // capture指定は付けない：付けるとカメラが強制起動し、写真ライブラリから選べない端末があるため
  inp.onchange = async () => {
    const files = Array.from(inp.files || []);
    if (!files.length) return;
    busy(true, `画像を処理中…（${files.length}枚）`);
    const urls = [];
    let failed = 0;
    for (const f of files) {
      try { urls.push(await Util.compressImage(f)); } catch (e) { failed++; }
    }
    busy(false);
    if (failed) toast(`${failed}枚の画像を読み込めませんでした`, true);
    if (urls.length) onDone(urls);
  };
  inp.click();
}
/* 写真一覧のサムネイル（編集用：×で1枚ずつ削除） */
function editThumbs(photos, attr) {
  return photos.length ? '<div class="thumbs">' + photos.map((p, k) =>
    `<div class="thumb"><img src="${Util.photoSrc(p)}" alt="添付写真${k + 1}"><button ${attr}="${k}" aria-label="写真${k + 1}を削除">×</button></div>`
  ).join('') + '</div>' : '';
}

function renderNoteExtras() {
  const n = noteItem();
  $$('#noteJudges .jbtn').forEach(b =>
    b.setAttribute('aria-pressed', b.dataset.nj === n.judge));
  const photos = Util.photosOf(n);
  $('#notePhotoThumb').innerHTML = editThumbs(photos, 'data-notedel');
  $$('#notePhotoThumb [data-notedel]').forEach(b => b.addEventListener('click', () => {
    const list = Util.photosOf(n);
    list.splice(+b.dataset.notedel, 1);
    Util.setPhotos(n, list);
    renderNoteExtras();
  }));
  $('#notePhotoBtn').textContent = photos.length ? `📷 備考に写真を追加（${photos.length}枚）` : '📷 備考に写真を添付';
}
function setNoteJudge(j) {
  if (viewerBlocked()) return;
  const n = noteItem();
  n.judge = n.judge === j ? '' : j;
  renderNoteExtras();
}
function pickNotePhoto() {
  if (viewerBlocked()) return;
  pickImages(urls => {
    const n = noteItem();
    Util.setPhotos(n, Util.photosOf(n).concat(urls.map(u => ({ photo: u, photoUrl: '', photoId: '' }))));
    renderNoteExtras();
  });
}

function renderItems() {
  const m = Store.machineById(editing.machineId) || { items: [] };
  if (Store.isFree(m) && !realItems().length) {
    $('#itemList').innerHTML =
      `<div class="card"><p class="hint" style="margin:0">「その他」は備考欄に点検内容を記入してください。</p></div>`;
    updateFormProgress();
    return;
  }
  let lastDosingMachine = '';
  $('#itemList').innerHTML = editing.items.map((it, i) => {
    if (it.isNote) return '';   // 備考は下部の備考欄に表示するため、ここでは出さない
    const groupHead = it.dosingMachine && it.dosingMachine !== lastDosingMachine
      ? `<div class="dosing-head">⚗️ 投入機 ${esc(it.dosingMachine)}</div>` : '';
    if (it.dosingMachine) lastDosingMachine = it.dosingMachine;
    const autoJudge = isDosingMeasurement(it);
    // 完了判定用の項目は「良（完了）」「対象外」の2択のみ（不良・要注意を選べる意味がないため）
    const judgeKeys = it.isCompletion ? ['OK', 'NA'] : ['OK', 'CAUTION', 'NG', 'NA'];
    const jbtns = judgeKeys.map(k =>
      `<button class="jbtn ${JUDGE[k].cls}" aria-pressed="${it.judge === k}" data-j="${k}" data-i="${i}"${autoJudge ? ' disabled' : ''}>${it.isCompletion && k === 'OK' ? '良（完了）' : JUDGE[k].label}</button>`
    ).join('');
    const num = it.type === 'num'
      ? `<div class="numrow">
           <input type="number" inputmode="decimal" step="any" placeholder="測定値" value="${esc(it.value)}" data-num="${i}">
           <span class="unit">${esc(it.unit)}</span>
         </div>` : '';
    const photos = Util.photosOf(it);
    const photo = editThumbs(photos, `data-delphoto-i="${i}" data-delphoto`);
    return `${groupHead}<div class="${itemRowClass(it)}" data-item="${i}">
      <div class="iname"><span class="idx">${i + 1}</span>${esc(it.name)}</div>
      ${it.isCompletion ? '<div class="hint" style="margin:-4px 0 8px">この項目を「良」にすると、進捗ダッシュボードでこの機械が完了として集計されます</div>' : ''}
      <div class="judges${it.isCompletion ? ' judges2' : ''}">${jbtns}</div>
      ${autoJudge ? '<div class="hint">測定値から自動判定（350以上：良／300以上350未満：要注意／300未満：不良）</div>' : ''}
      ${num}
      ${it.isCompletion ? '' : `
      <div class="subrow">
        <input type="text" placeholder="所見・処置（任意）" value="${esc(it.note)}" data-note="${i}">
        <button class="photobtn" data-photo="${i}" aria-label="写真を撮影・選択（複数可）">📷${photos.length ? `<span class="pcount">${photos.length}</span>` : ''}</button>
      </div>
      ${photo}`}
    </div>`;
  }).join('');

  $$('#itemList .jbtn').forEach(b => b.addEventListener('click', () => setJudge(+b.dataset.i, b.dataset.j)));
  $$('#itemList [data-note]').forEach(inp =>
    inp.addEventListener('input', () => { editing.items[+inp.dataset.note].note = inp.value; }));
  $$('#itemList [data-num]').forEach(inp =>
    inp.addEventListener('input', () => {
      const i = +inp.dataset.num;
      const it = editing.items[i];
      it.value = inp.value;
      applyDosingJudge(it);
      const row = $(`#itemList [data-item="${i}"]`);
      row.className = itemRowClass(it);
      row.querySelectorAll('.jbtn').forEach(b => b.setAttribute('aria-pressed', b.dataset.j === it.judge));
      updateFormProgress();
    }));
  $$('#itemList [data-photo]').forEach(b =>
    b.addEventListener('click', () => pickPhoto(+b.dataset.photo)));
  $$('#itemList [data-delphoto]').forEach(b =>
    b.addEventListener('click', () => {
      const it = editing.items[+b.dataset.delphotoI];
      const list = Util.photosOf(it);
      list.splice(+b.dataset.delphoto, 1);
      Util.setPhotos(it, list);
      renderItems();
    }));
  updateFormProgress();
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
/* 点検項目の行クラス（判定色に加え、完了判定用の項目には専用スタイルを付ける） */
function itemRowClass(it) {
  return 'item' + (it.judge ? ' ' + JUDGE[it.judge].cls : '') + (it.isCompletion ? ' completionItem' : '');
}

function setJudge(i, j) {
  if (viewerBlocked()) return;
  if (isDosingMeasurement(editing.items[i])) return;
  editing.items[i].judge = editing.items[i].judge === j ? '' : j;
  const row = $(`#itemList [data-item="${i}"]`);
  row.className = itemRowClass(editing.items[i]);
  row.querySelectorAll('.jbtn').forEach(b => b.setAttribute('aria-pressed', b.dataset.j === editing.items[i].judge));
  updateFormProgress();
  // 次の未入力項目へ自動スクロール
  if (editing.items[i].judge && i + 1 < editing.items.length) {
    const next = $(`#itemList [data-item="${i + 1}"]`);
    if (next && !editing.items[i + 1].judge) {
      const y = next.getBoundingClientRect().top + window.scrollY - 210;
      window.scrollTo({ top: y, behavior: 'smooth' });
    }
  }
}
function bulkSet(kind) {
  if (viewerBlocked()) return;
  realItems().forEach(it => { it.judge = (kind === 'CLEAR' ? '' : kind); });
  editing.items.forEach(applyDosingJudge);
  renderItems();
}
function updateFormProgress() {
  const items = realItems();
  const total = items.length;
  const done = items.filter(it => it.judge).length;
  const pct = total ? Math.round(done / total * 100) : 100;
  $('#formProgress').style.width = pct + '%';
  $('#formProgressText').textContent = total ? `${done} / ${total} 項目　(${pct}%)` : '備考欄に記入';
}

function pickPhoto(i) {
  if (viewerBlocked()) return;
  pickImages(urls => {
    const it = editing.items[i];
    Util.setPhotos(it, Util.photosOf(it).concat(urls.map(u => ({ photo: u, photoUrl: '', photoId: '' }))));
    renderItems();
  });
}

async function saveRecord() {
  if (viewerBlocked()) return;
  editing.unit = $('#inpUnit').value.trim();
  editing.note = $('#inpNote').value.trim();
  editing.inspector = $('#inpInspector').value.trim();

  // 点検場所・点検日の変更を反映する
  const newSiteId = $('#frmSite').value;
  const oldSiteId = editing.siteId || Store.siteIdByName(editing.site);
  if (newSiteId && newSiteId !== oldSiteId) {
    if (editing.machineId === 'm20' &&
      !confirm('投入機は工場ごとに測定項目が異なります。入力済みの測定項目のまま場所だけ変更しますか？\n（項目を合わせたい場合は、正しい場所で入力し直してください）')) return;
    editing.siteId = newSiteId;
  }
  const newDate = $('#frmDate').value;
  if (newDate) editing.date = newDate;
  if (editing.siteId) editing.site = siteName(editing.siteId) || editing.site; // 最新の工場名を反映
  // 候補から外した号機で点検した場合は、候補に戻す
  if (editing.unit && editing.siteId) Store.unhideUnit(editing.siteId, editing.machineId, editing.unit);
  const m = Store.machineById(editing.machineId) || { items: [] };

  // 手動変更や古い編集中データがあっても、投入機の測定値を必ず基準どおり再判定する。
  editing.items.forEach(applyDosingJudge);

  // 備考欄の内容を「備考」項目にも反映する（判定・写真つきで記録に残すため）
  const note = noteItem();
  note.note = editing.note;
  // 備考が未入力・判定なし・写真なしなら項目として持たない
  if (!editing.note && !note.judge && !Util.hasPhoto(note)) {
    editing.items = editing.items.filter(x => !x.isNote);
  }

  const items = realItems();
  if (Store.isFree(m)) {
    if (!editing.note) return toast('備考欄を入力してください', true);
  } else {
    // 備考欄の判定も「判定済み」として数える（備考のみ判定した場合でも保存できるようにする）
    const done = items.filter(it => it.judge).length;
    if (done === 0 && !note.judge) return toast('点検項目を判定してください', true);
    if (done < items.length &&
      !confirm(`未判定の項目が ${items.length - done} 件あります。このまま保存しますか？`)) return;
    const ngNoNote = items.concat(note.judge ? [note] : []).some(it => it.judge === 'NG' && !it.note);
    if (ngNoNote && !confirm('「不良」の項目に所見が未記入です。このまま保存しますか？')) return;
  }

  // 備考の判定も総合判定に反映する（その他の機械も備考の判定で決まる）
  editing.status = Util.statusOf(editing);
  editing.synced = false;
  try {
    Store.upsert(editing);
  } catch (e) {
    // 送信前の写真は端末内に保存されるため、枚数が多いと容量が足りなくなることがある
    return toast('端末の保存容量が足りません。⇅ボタンで未送信の記録を送信してから、もう一度保存してください', true);
  }
  updatePendingBadge();
  updateTodoBadge();
  toast('保存しました');
  show('inspect');

  if (Store.settings().autoSync && Store.settings().gasUrl && navigator.onLine) syncNow(false);
}

function deleteRecord() {
  if (viewerBlocked()) return;
  if (!confirm('この点検記録を端末から削除します。よろしいですか？\n（スプレッドシート送信済みのデータはシート側に残ります）')) return;
  Store.remove(editing.id);
  updatePendingBadge();
  toast('削除しました');
  show('inspect');
}

/* ---------------- 同期 ---------------- */
/* 同期は同時に1つだけ実行する。
   保存後の自動送信・設定変更の自動送信・手動送信が重なると、シート側の排他ロックが
   取れず失敗するため、実行中に来た要求は終了後に1回だけまとめて実行する。 */
let syncRunning = false;
let syncAgain = false;
async function syncNow(manual) {
  const st = Store.settings();
  if (!st.gasUrl) {
    if (manual) { toast('設定タブでスプレッドシート連携URLを登録してください', true); show('settings'); }
    return;
  }
  if (!navigator.onLine) { if (manual) toast('オフラインです。通信可能になったら送信されます', true); return; }
  if (isViewer()) return refreshShared(manual);
  if (syncRunning) {
    syncAgain = true;
    if (manual) toast('送信中です。完了までしばらくお待ちください');
    return;
  }
  syncRunning = true;
  const n = Store.unsynced().length + Store.unsyncedRepairs().length;
  if (manual) busy(true, n ? `送信中… (${n}件・1件あたり数秒かかります)` : '点検対象設定を同期中…');
  try {
    const r = await Store.push();
    // 共有された人がシート上で対応完了にした内容を残した場合は、この端末にも取り込む
    if (r.keptAny) ownerAutoPull(true);
    if (r.sent || r.repSent) {
      toast([r.sent ? `点検記録 ${r.sent} 件` : '', r.repSent ? `修理記録 ${r.repSent} 件` : '']
        .filter(Boolean).join('・') + 'を送信しました');
    }
    else if (r.masterSent) toast(`点検対象設定 ${r.targets} 項目を同期しました`);
    else if (manual) toast('すべて送信済みです');
  } catch (e) {
    toast('送信に失敗：' + e.message, true);
  } finally {
    syncRunning = false;
    busy(false);
    updatePendingBadge();
    if (currentView === 'history') renderHistory();
    if (currentView === 'repair') renderRepair();
    if (syncAgain) {
      syncAgain = false;
      syncNow(false);
    }
  }
}

async function pullFromSheet() {
  busy(true, '取得中…');
  try {
    const r = await Store.pull($('#dashMonth').value);
    toast(`シートから ${r.total} 件取得（新規 ${r.added} 件）`);
    renderDash();
    updateTodoBadge();
  } catch (e) {
    toast('取得に失敗：' + e.message, true);
  } finally {
    busy(false);
  }
}

/* ---------------- 写真の表示・共有 ---------------- */
/* 記録内の写真つき項目を一覧のサムネイルにする */
function photoStrip(rec) {
  const thumbs = [];
  (rec.items || []).forEach((it, i) => {
    Util.photosOf(it).forEach((p, k) => thumbs.push(photoThumb(rec.id, i, k, 'item', p, it.name,
      it.judge === 'NG' ? '<span class="pbadge ng">不良</span>' : it.judge === 'CAUTION' ? '<span class="pbadge caution">注意</span>' : '')));
  });
  return thumbs.length ? '<div class="photos">' + thumbs.join('') + '</div>' : '';
}
/* サムネイル1枚分（タップで拡大表示） */
function photoThumb(rid, i, k, kind, p, name, badge) {
  return `<button class="pthumb" data-photo-rid="${esc(rid)}" data-photo-i="${i}" data-photo-k="${k}" data-kind="${kind}" title="${esc(name)}">
    <img src="${Util.photoSrc(p)}" alt="${esc(name)}" loading="lazy">${badge || ''}</button>`;
}
/* サムネイルのタップで拡大表示を開く */
function bindPhotoStrips(root) {
  $$(root + ' [data-photo-rid]').forEach(b => b.addEventListener('click', ev => {
    ev.stopPropagation();
    openPhoto(b.dataset.photoRid, +b.dataset.photoI, b.dataset.kind, +(b.dataset.photoK || 0));
  }));
}

let lightboxTarget = null;
function openPhoto(rid, idx, kind, k) {
  const rec = Store.get(rid);
  if (!rec) return;
  const item = rec.items[idx];
  const resolved = kind === 'resolved';
  const list = resolved ? Util.resolvedPhotosOf(item) : Util.photosOf(item);
  const p = list[k || 0];
  if (!p) return;
  const it = Object.assign({}, p, {
    name: item.name + (resolved ? '（対応後）' : '') + (list.length > 1 ? ` ${(k || 0) + 1}/${list.length}` : ''),
    judge: item.judge,
    note: resolved ? (item.resolvedNote || '') : (item.note || '')
  });
  lightboxTarget = { rec, it };
  $('#lightboxImg').src = Util.photoSrc(it);
  const link = Util.photoLink(it);
  $('#lbOpen').classList.toggle('hidden', !link);
  if (link) $('#lbOpen').href = link;
  $('#lightbox').classList.remove('hidden');
}
function closePhoto() {
  $('#lightbox').classList.add('hidden');
  $('#lightboxImg').src = '';
  lightboxTarget = null;
}

/* 写真1枚を共有する。未送信なら画像そのもの、送信済みならリンクを共有 */
async function sharePhoto() {
  if (!lightboxTarget) return;
  const { rec, it } = lightboxTarget;
  const text = `${Util.fmtDate(rec.date)} ${siteLabel(rec)} ${rec.machineName}${rec.unit ? ' ' + rec.unit : ''}\n`
    + `${it.name}（${it.statusLabel || (it.judge ? JUDGE[it.judge].label : '未判定')}）${it.note ? '：' + it.note : ''}`;
  const link = Util.photoLink(it);
  if (it.photo && navigator.canShare) {
    const f = Util.dataUrlToFile(it.photo, `${rec.machineName}_${it.name}.jpg`);
    if (f && navigator.canShare({ files: [f] })) {
      return doShare({ text, files: [f] });
    }
  }
  if (link) return doShare({ title: '点検写真', text: text + '\n' + link });
  toast('この写真はまだ送信されていないため、リンクを作成できません', true);
}

/* 点検記録1件を共有する（要対応の内容と写真リンク） */
async function shareRecord(rid) {
  const r = Store.get(rid);
  if (!r) return;
  const lines = [
    `【点検報告】${Util.fmtDate(r.date)}`,
    `${siteLabel(r)}　${r.machineName}${r.unit ? ' ' + r.unit : ''}`,
    `点検者：${r.inspector || '－'}　総合判定：${JUDGE[r.status].label}`
  ];
  const bad = (r.items || []).filter(i => i.judge === 'NG' || i.judge === 'CAUTION');
  if (bad.length) {
    lines.push('', '■ 要対応');
    bad.forEach(i => lines.push(
      `・${i.name}（${JUDGE[i.judge].label}）${i.value ? ` ${i.value}${i.unit}` : ''}${i.note ? ' ' + i.note : ''}`));
  }
  const completed = (r.items || []).filter(i => i.resolved);
  if (completed.length) {
    lines.push('', '■ 対応完了');
    completed.forEach(i => {
      lines.push(`・${i.name}（当初：${i.originalJudge ? JUDGE[i.originalJudge].label : '－'}）`);
      if (i.resolvedCause) lines.push(`　原因：${i.resolvedCause}`);
      if (i.resolvedNote) lines.push(`　対応内容：${i.resolvedNote}`);
    });
  }
  const nums = (r.items || []).filter(i => i.type === 'num' && i.value);
  if (nums.length) {
    lines.push('', '■ 測定値');
    nums.forEach(i => lines.push(`・${i.name}：${i.value}${i.unit}`));
  }
  if (r.note) lines.push('', `備考：${r.note}`);

  // 送信済みの写真はリンク、未送信の写真は画像ファイルとして共有する（1項目に複数枚あり得る）
  const linkLines = [];
  const files = [];
  (r.items || []).forEach(it => {
    const photos = Util.photosOf(it).concat(Util.resolvedPhotosOf(it));
    photos.forEach((p, k) => {
      const label = photos.length > 1 ? `${it.name}（${k + 1}）` : it.name;
      if (Util.photoLink(p)) linkLines.push(`・${label}：${Util.photoLink(p)}`);
      else if (p.photo && navigator.canShare) {
        const f = Util.dataUrlToFile(p.photo, `${r.machineName}_${label}.jpg`);
        if (f) files.push(f);
      }
    });
  });
  if (linkLines.length) lines.push('', '■ 写真', ...linkLines);
  const text = lines.join('\n');
  if (files.length && navigator.canShare({ files })) return doShare({ text, files });
  return doShare({ title: '点検報告', text });
}

async function doShare(data) {
  try {
    if (navigator.share) { await navigator.share(data); return; }
    throw new Error('unsupported');
  } catch (e) {
    if (e && e.name === 'AbortError') return;   // ユーザーが共有をキャンセルした
    try {
      await navigator.clipboard.writeText(data.text || '');
      toast('内容をコピーしました。LINEやメールに貼り付けてください');
    } catch (e2) {
      toast('共有に対応していない環境です', true);
    }
  }
}

/* ---------------- 要対応リスト ---------------- */
/* 全記録から不良・要注意の項目を取り出す */
function todoItems(includeDone) {
  const out = [];
  Store.records().forEach(r => {
    (r.items || []).forEach((it, idx) => {
      // 対応完了して判定を「良」に変えた項目も、完了分の表示対象に含める
      const target = it.judge === 'NG' || it.judge === 'CAUTION' || it.resolved;
      if (!target) return;
      if (!includeDone && it.resolved) return;
      out.push({ r, it, idx });
    });
  });
  // 不良を先に、その中で日付の新しい順
  return out.sort((a, b) =>
    (a.it.judge === b.it.judge ? 0 : a.it.judge === 'NG' ? -1 : 1) ||
    b.r.date.localeCompare(a.r.date));
}
/* 一覧に表示する判定（完了後に良へ変えた場合は当初の判定を見せる） */
function shownJudge(it) {
  return (it.resolved && it.originalJudge) ? it.originalJudge : it.judge;
}
function openTodoCount() {
  return todoItems(false).length;
}
function updateTodoBadge() {
  const n = openTodoCount();
  const b = $('#todoBadge');
  b.textContent = n > 99 ? '99+' : n;
  b.classList.toggle('hidden', n === 0);
}

function renderTodo() {
  const showDone = $('#todoDone').checked;
  const siteId = $('#todoSite').value;
  const kind = $('#todoKind').value;
  const all = todoItems(showDone).filter(x =>
    (!siteId || sameSite(x.r, siteId)) && (!kind || x.it.judge === kind));

  const open = openTodoCount();
  const opens = todoItems(false);
  $('#todoSummary').textContent = open
    ? `未対応 ${open} 件（不良 ${opens.filter(x => x.it.judge === 'NG').length} 件 / 要注意 ${opens.filter(x => x.it.judge === 'CAUTION').length} 件）`
    : '未対応の項目はありません';

  if (!all.length) {
    $('#todoList').innerHTML = '<p class="empty">該当する項目はありません</p>';
    updateTodoBadge();
    return;
  }

  $('#todoList').innerHTML = all.map(({ r, it, idx }) => {
    const done = !!it.resolved;
    const j = shownJudge(it);
    const thumbs = [];
    Util.photosOf(it).forEach((p, k) =>
      thumbs.push(photoThumb(r.id, idx, k, 'item', p, '点検時の写真', '<span class="pbadge">点検時</span>')));
    Util.resolvedPhotosOf(it).forEach((p, k) =>
      thumbs.push(photoThumb(r.id, idx, k, 'resolved', p, '対応後の写真', '<span class="pbadge ok">対応後</span>')));
    const doneInfo = done ? `
      <div class="doneblock">
        <div class="doneinfo">✔ 対応完了　${esc(it.resolvedAt ? Util.fmtDate(it.resolvedAt) : '')}${it.resolvedBy ? '　' + esc(it.resolvedBy) : ''}</div>
        ${it.resolvedCause ? `<div class="t2">原因：${esc(it.resolvedCause)}</div>` : ''}
        ${it.resolvedNote ? `<div class="t2">対応内容：${esc(it.resolvedNote)}</div>` : ''}
        ${it.originalJudge ? `<div class="t2">判定を「良」に変更（当初：${JUDGE[it.originalJudge].label}）</div>` : ''}
      </div>` : '';

    return `<div class="rec todo ${done ? 'donerec' : ''}">
      <div class="stat ${JUDGE[j].cls}">${JUDGE[j].label[0]}</div>
      <div class="body">
        <div class="t1">${esc(it.name)}${it.value ? `　<span class="t2">${esc(it.value)}${esc(it.unit || '')}</span>` : ''}</div>
        <div class="t2">${Util.fmtDate(r.date)}　${esc(siteLabel(r))}　${esc(r.machineName)}${r.unit ? ' ' + esc(r.unit) : ''}</div>
        ${it.note ? `<div class="t2">所見：${esc(it.note)}</div>` : ''}
        ${doneInfo}
        ${thumbs.length ? `<div class="photos">${thumbs.join('')}</div>` : ''}
        <div class="todobtns">
          ${done
        ? `<button class="btn ghost sm" data-undo="${esc(r.id)}" data-i="${idx}">未対応に戻す</button>`
        : `<button class="btn primary sm" data-done="${esc(r.id)}" data-i="${idx}">対応完了</button>`}
          <button class="btn ghost sm" data-share="${esc(r.id)}">共有</button>
          <button class="btn ghost sm" data-open="${esc(r.id)}">記録を開く</button>
        </div>
      </div>
    </div>`;
  }).join('');

  bindPhotoStrips('#todoList');
  $$('#todoList [data-done]').forEach(b =>
    b.addEventListener('click', () => openDoneDialog(b.dataset.done, +b.dataset.i)));
  $$('#todoList [data-undo]').forEach(b =>
    b.addEventListener('click', () => unresolveItem(b.dataset.undo, +b.dataset.i)));
  $$('#todoList [data-share]').forEach(b =>
    b.addEventListener('click', () => shareRecord(b.dataset.share)));
  $$('#todoList [data-open]').forEach(b => b.addEventListener('click', () => {
    const r = Store.get(b.dataset.open);
    $('#inpDate').value = r.date;
    const sid = r.siteId || Store.siteIdByName(r.site);
    if (sid) $('#inpSite').value = sid;
    openForm(r.machineId, r.id);
  }));
  updateTodoBadge();
}

/* ---- 対応完了の記録 ---- */
let doneTarget = null;      // { rid, idx }
let donePhotos = [];        // 対応後の写真（複数枚）

function openDoneDialog(rid, idx) {
  const rec = Store.get(rid);
  if (!rec || !rec.items[idx]) return;
  const it = rec.items[idx];
  doneTarget = { rid, idx };
  donePhotos = Util.resolvedPhotosOf(it).map(p => Object.assign({}, p));
  $('#doneTarget').textContent =
    `${rec.machineName}${rec.unit ? ' ' + rec.unit : ''}　${it.name}（${JUDGE[it.judge].label}）`;
  $('#doneDate').value = Util.today();
  $('#donePerson').value = $('#inpInspector').value.trim() || Store.settings().inspector || '';
  $('#doneCause').value = it.resolvedCause || '';
  $('#doneNote').value = it.resolvedNote || '';
  renderDonePhoto();
  $('#doneDialog').classList.remove('hidden');
}
function closeDoneDialog() {
  $('#doneDialog').classList.add('hidden');
  doneTarget = null;
  donePhotos = [];
}
function renderDonePhoto() {
  $('#donePhotoThumb').innerHTML = editThumbs(donePhotos, 'data-donedel');
  $$('#donePhotoThumb [data-donedel]').forEach(b => b.addEventListener('click', () => {
    donePhotos.splice(+b.dataset.donedel, 1);
    renderDonePhoto();
  }));
  $('#donePhotoBtn').textContent = donePhotos.length ? `📷 写真を追加（${donePhotos.length}枚）` : '📷 写真を撮影・選択';
}
function pickDonePhoto() {
  pickImages(urls => {
    donePhotos = donePhotos.concat(urls.map(u => ({ photo: u, photoUrl: '', photoId: '' })));
    renderDonePhoto();
  });
}

/* 入力内容を記録に反映する。スプレッドシートへ送るため未送信に戻す */
function submitDone() {
  if (!doneTarget) return;
  const rec = Store.get(doneTarget.rid);
  const it = rec.items[doneTarget.idx];
  const cause = $('#doneCause').value.trim();
  const note = $('#doneNote').value.trim();
  if (!note && !confirm('対応内容が未記入です。このまま記録しますか？')) return;

  it.resolved = true;
  it.resolvedAt = $('#doneDate').value || Util.today();
  it.resolvedBy = $('#donePerson').value.trim();
  it.resolvedCause = cause;
  it.resolvedNote = note;
  Util.setResolvedPhotos(it, donePhotos);
  it._dirtyResolve = true;   // 共有された人の端末では、この項目の対応内容だけを送る

  // 対応完了時は自動的に「良」へ変更する。
  // 未対応へ戻した際に復元できるよう、変更前の判定を必ず保存する。
  if (!it.originalJudge) it.originalJudge = it.judge;
  it.judge = 'OK';
  rec.status = Util.statusOf(rec);                        // 総合判定を再計算

  rec.synced = false;
  try {
    Store.upsert(rec);
  } catch (e) {
    return toast('端末の保存容量が足りません。⇅ボタンで未送信の記録を送信してから、もう一度記録してください', true);
  }
  closeDoneDialog();
  updatePendingBadge();
  updateTodoBadge();
  renderTodo();
  toast('対応完了として記録しました');
  if (Store.settings().autoSync && Store.settings().gasUrl && navigator.onLine) syncNow(false);
}

/* 未対応に戻す（判定を良に変えていた場合は元の判定に戻す） */
function unresolveItem(rid, idx) {
  const rec = Store.get(rid);
  if (!rec || !rec.items[idx]) return;
  const it = rec.items[idx];
  if (!confirm(`「${it.name}」を未対応に戻します。\n（対応内容の記録も削除されます）\n\nよろしいですか？`)) return;
  if (it.originalJudge) { it.judge = it.originalJudge; it.originalJudge = ''; }
  it.resolved = false;
  it.resolvedAt = '';
  it.resolvedBy = '';
  it.resolvedCause = '';
  it.resolvedNote = '';
  Util.setResolvedPhotos(it, []);
  it._dirtyResolve = true;
  // 「未対応に戻す」を明示的に行った時刻。シート側で、他の人の対応完了より新しい操作か判断するのに使う
  it.unresolvedAt = new Date().toISOString();
  rec.status = Util.statusOf(rec);
  rec.synced = false;
  Store.upsert(rec);
  updatePendingBadge();
  updateTodoBadge();
  renderTodo();
  toast('未対応に戻しました');
  if (Store.settings().autoSync && Store.settings().gasUrl && navigator.onLine) syncNow(false);
}

/* ---------------- 点検場所の一括変更 ---------------- */
function moveTargets() {
  const date = $('#mvDate').value, from = $('#mvFrom').value;
  return Store.records().filter(r => r.date === date && sameSite(r, from));
}
function updateMoveCount() {
  const n = moveTargets().length;
  $('#mvCount').textContent = `対象：${n} 件（${siteName($('#mvFrom').value)} → ${siteName($('#mvTo').value)}）`;
}
function moveRecordsSite() {
  if (viewerBlocked()) return;
  const to = $('#mvTo').value, from = $('#mvFrom').value;
  if (to === from) return toast('誤った場所と正しい場所が同じです', true);
  const targets = moveTargets();
  if (!targets.length) return toast('対象の記録がありません', true);
  const hasDosing = targets.some(r => r.machineId === 'm20');
  if (!confirm(`${Util.fmtDate($('#mvDate').value)} の ${siteName(from)} の記録 ${targets.length} 件を「${siteName(to)}」に変更します。` +
    (hasDosing ? '\n\n※投入機は工場ごとに測定項目が異なるため、入力済みの項目のまま移動します。' : '') +
    '\n\nよろしいですか？')) return;
  const ids = new Set(targets.map(r => r.id));
  const toName = siteName(to);
  const list = Store.records().map(r => {
    if (!ids.has(r.id)) return r;
    return Object.assign(r, { siteId: to, site: toName, synced: false, updatedAt: new Date().toISOString() });
  });
  Store.writeAll(list);
  updatePendingBadge();
  updateTodoBadge();
  renderHistory();
  updateMoveCount();
  toast(`${targets.length} 件を ${toName} に変更しました`);
  if (Store.settings().autoSync && Store.settings().gasUrl && navigator.onLine) syncNow(false);
}

/* ---------------- 履歴 ---------------- */
function filteredRecords() {
  const all = $('#hisInspAll').checked;
  const ym = $('#hisMonth').value, siteId = $('#hisSite').value, st = $('#hisStatus').value;
  const mid = $('#hisMachine').value;
  return Store.records()
    .filter(r => (all || !ym || Util.ym(r.date) === ym) && (!siteId || sameSite(r, siteId)) &&
      (!mid || sameMachine(r, mid)) && (!st || r.status === st))
    .sort((a, b) => (b.date + (b.createdAt || '')).localeCompare(a.date + (a.createdAt || '')));
}
/* 記録が指定の機械のものか（古い記録で機械IDが無い場合は機械名で判定する） */
function sameMachine(rec, mid) {
  if (rec.machineId) return rec.machineId === mid;
  const m = Store.machineById(mid);
  return !!m && rec.machineName === m.name;
}
/* 履歴の「機械」の選択肢：登録中の機械＋記録にだけ残っている機械（削除した機械など）。点検・修理で共通 */
function renderHisMachineOptions(recs) {
  const cur = $('#hisMachine').value;
  const machines = Store.machines().map(m => ({ id: m.id, name: m.name }));
  recs.forEach(r => {
    if (r.machineId && !machines.some(m => m.id === r.machineId)) machines.push({ id: r.machineId, name: r.machineName });
  });
  $('#hisMachine').innerHTML = '<option value="">すべての機械</option>' +
    machines.map(m => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('');
  if (machines.some(m => m.id === cur)) $('#hisMachine').value = cur;
}
/* 履歴タブの表示切り替え（点検履歴／修理履歴）。選んだ方を端末に覚えておく */
function historyKind() {
  try { return localStorage.getItem('fi_hisKind') === 'repair' ? 'repair' : 'inspect'; } catch (e) { return 'inspect'; }
}
function setHistoryKind(kind) {
  try { localStorage.setItem('fi_hisKind', kind); } catch (e) { /* 保存できなくても表示は切り替える */ }
  renderHistory();
}
function renderHistory() {
  const kind = historyKind();
  $('#view-history').classList.toggle('repmode', kind === 'repair');
  $$('.segtab').forEach(b => b.classList.toggle('active', b.dataset.hk === kind));
  if (currentView === 'history') $('#appTitle').textContent = kind === 'repair' ? '修理履歴' : '点検履歴';
  if (kind === 'repair') return renderRepairHistory();
  renderHisMachineOptions(Store.records());
  $('#hisMonth').disabled = $('#hisInspAll').checked;
  const list = filteredRecords();
  const count = s => list.filter(r => r.status === s).length;
  $('#hisRepSummary').textContent = list.length
    ? `${list.length} 件（不良あり ${count('NG')}・要注意あり ${count('CAUTION')}）` : '';
  if (!list.length) {
    $('#historyList').innerHTML = '<p class="empty">該当する点検記録がありません</p>';
    return;
  }
  $('#historyList').innerHTML = list.map(r => {
    const ng = (r.items || []).filter(i => i.judge === 'NG' || i.judge === 'CAUTION');
    const issue = ng.length
      ? `<div class="t3">要対応：${ng.map(i => esc(i.name) + (i.judge === 'NG' ? '(不良)' : '(注意)')).join('、')}</div>` : '';
    return `<div class="rec" data-rid="${esc(r.id)}">
      <div class="stat ${JUDGE[r.status].cls}">${JUDGE[r.status].label[0]}</div>
      <div class="body">
        <div class="t1">${esc(r.machineName)}${r.unit ? ' ' + esc(r.unit) : ''}</div>
        <div class="t2">${Util.fmtDate(r.date)}　${esc(siteLabel(r))}　${esc(r.inspector || '')}</div>
        ${issue}
        ${r.note ? `<div class="t2">備考：${esc(r.note)}</div>` : ''}
        ${photoStrip(r)}
      </div>
      <div class="side">
        <div class="sync ${r.synced ? '' : 'pend'}">${r.synced ? '送信済' : '未送信'}</div>
        <button class="sharebtn" data-share="${esc(r.id)}" aria-label="共有">共有</button>
      </div>
    </div>`;
  }).join('');
  bindPhotoStrips('#historyList');
  $$('#historyList [data-share]').forEach(b => b.addEventListener('click', ev => {
    ev.stopPropagation();
    shareRecord(b.dataset.share);
  }));
  $$('#historyList .rec').forEach(el => el.addEventListener('click', () => {
    const r = Store.get(el.dataset.rid);
    $('#inpDate').value = r.date;
    const sid = r.siteId || Store.siteIdByName(r.site);
    if (sid) $('#inpSite').value = sid;
    openForm(r.machineId, r.id);
  }));
}

function exportCsv() {
  if (historyKind() === 'repair') return exportRepairCsv();
  const list = filteredRecords();
  if (!list.length) return toast('出力するデータがありません', true);
  const head = ['点検日', '点検場所', '点検機械', '号機', '点検者', '点検項目', '判定', '測定値', '単位',
    '項目所見', '備考', '総合判定', '登録日時', '対応状況', '対応日', '対応者', '原因', '対応内容', '当初判定',
    '投入機番号', 'P番号', '洗剤・助剤名'];
  const rows = [head];
  list.forEach(r => {
    const base = [r.date, siteLabel(r), r.machineName, r.unit || '', r.inspector || ''];
    if (!r.items || !r.items.length) {
      rows.push(base.concat(['（その他）', '', '', '', '', r.note || '', JUDGE[r.status].label, r.createdAt || '', '', '', '', '', '', '', '', '']));
    } else {
      r.items.forEach(it => {
        const needs = it.judge === 'NG' || it.judge === 'CAUTION' || it.resolved;
        rows.push(base.concat([
          it.name, it.judge ? JUDGE[it.judge].label : '未判定', it.value || '', it.unit || '',
          it.note || '', r.note || '', JUDGE[r.status].label, r.createdAt || '',
          it.resolved ? '完了' : (needs ? '未対応' : ''),
          it.resolvedAt || '', it.resolvedBy || '', it.resolvedCause || '', it.resolvedNote || '',
          it.originalJudge ? JUDGE[it.originalJudge].label : '',
          it.dosingMachine || '', it.dosingPort || '', it.chemical || ''
        ]));
      });
    }
  });
  const csv = '﻿' + rows.map(r => r.map(Util.csvEscape).join(',')).join('\r\n');
  download(new Blob([csv], { type: 'text/csv' }), `点検記録_${$('#hisMonth').value || 'all'}.csv`);
  toast('CSVを書き出しました');
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

/* ---------------- 進捗ダッシュボード ---------------- */
function renderDash() {
  const ym = $('#dashMonth').value;
  const recs = Store.records().filter(r => !ym || Util.ym(r.date) === ym);
  const targets = Store.targets();
  const sites = Store.sites();

  // 進捗は、各機械の最後にある「点検済み」項目（isCompletion）が「良」かどうかで完了を判定する。
  // 個々の点検項目に不良・要注意があっても、点検自体が終わっていれば完了として扱う
  // （不良・要注意は別途「要対応」として引き続き集計される）。
  const totalTargets = sites.reduce((n, s) => n + (targets[s.id] || []).length, 0);
  const recsByKey = {};
  recs.forEach(r => {
    const key = (r.siteId || Store.siteIdByName(r.site)) + '|' + r.machineId;
    (recsByKey[key] = recsByKey[key] || []).push(r);
  });
  const doneKeys = new Set(Object.keys(recsByKey).filter(key => {
    const group = recsByKey[key];
    return group.length > 0 && group.every(r => {
      const c = Util.completionItemOf(r);
      return c && c.judge === 'OK';
    });
  }));
  const doneTargets = sites.reduce((n, s) =>
    n + (targets[s.id] || []).filter(mid => doneKeys.has(s.id + '|' + mid)).length, 0);
  const pct = totalTargets ? Math.round(doneTargets / totalTargets * 100) : 0;
  // 要対応リストは未対応のみ表示（対応完了したものは除く）
  const ngItems = recs.flatMap(r => (r.items || []).filter(i => i.judge === 'NG' && !i.resolved).map(i => ({ r, i })));
  const caItems = recs.flatMap(r => (r.items || []).filter(i => i.judge === 'CAUTION' && !i.resolved).map(i => ({ r, i })));

  $('#dashStats').innerHTML = `
    <div class="stat-card"><div class="n">${pct}<small style="font-size:14px">%</small></div><div class="l">点検実施率</div></div>
    <div class="stat-card okc"><div class="n">${doneTargets}/${totalTargets}</div><div class="l">完了項目 / 対象項目</div></div>
    <div class="stat-card ngc"><div class="n">${ngItems.length}</div><div class="l">未対応の不良</div></div>
    <div class="stat-card cac"><div class="n">${caItems.length}</div><div class="l">未対応の要注意</div></div>`;

  // 工場別
  $('#dashSites').innerHTML = sites.map(s => {
    const tg = targets[s.id] || [];
    const d = tg.filter(mid => doneKeys.has(s.id + '|' + mid)).length;
    const p = tg.length ? Math.round(d / tg.length * 100) : 0;
    return `<div class="siterow">
      <div class="top">${esc(s.name)}<span>${d} / ${tg.length} 項目　${p}%</span></div>
      <div class="bar"><i style="width:${p}%"></i></div>
    </div>`;
  }).join('');

  // マトリクス
  const head = '<thead><tr><th>機械 \\ 場所</th>' +
    sites.map(s => `<th>${esc(s.name.replace(/工場$/, ''))}</th>`).join('') + '</tr></thead>';
  const body = Store.countedMachines().map(m => {
    const tds = sites.map(s => {
      const isTarget = (targets[s.id] || []).includes(m.id);
      if (!isTarget) return '<td class="off">－</td>';
      const key = s.id + '|' + m.id;
      const rs = recsByKey[key] || [];
      if (!rs.length) return '<td class="none">・</td>';
      if (doneKeys.has(key)) return '<td class="ok">〇</td>';
      const st = worstStatus(rs);
      const mark = st === 'NG' ? '×' : (st === 'CAUTION' ? '△' : '未');
      // 未完了（点検済みが良でない）は、不良・要注意以外なら中立色にする。
      // 個々の項目が全て良でも「点検済み」が未確認なら緑にはしない。
      const cls = (st === 'NG' || st === 'CAUTION') ? JUDGE[st].cls : 'pending';
      return `<td class="${cls}">${mark}</td>`;
    }).join('');
    return `<tr><th>${esc(m.name)}</th>${tds}</tr>`;
  }).join('');
  $('#dashMatrix').innerHTML = head + '<tbody>' + body + '</tbody>';

  // 要対応リスト
  const issues = ngItems.concat(caItems);
  $('#dashIssues').innerHTML = issues.length ? issues.map(({ r, i }) => {
    const idx = r.items.indexOf(i);
    const ps = Util.photosOf(i);
    const photo = ps.length
      ? '<div class="photos">' + ps.map((p, k) => photoThumb(r.id, idx, k, 'item', p, i.name, '')).join('') + '</div>' : '';
    return `<div class="rec">
      <div class="stat ${JUDGE[i.judge].cls}">${JUDGE[i.judge].label[0]}</div>
      <div class="body">
        <div class="t1">${esc(i.name)}</div>
        <div class="t2">${Util.fmtDate(r.date)}　${esc(siteLabel(r))}　${esc(r.machineName)}${r.unit ? ' ' + esc(r.unit) : ''}</div>
        ${i.note ? `<div class="t2">所見：${esc(i.note)}</div>` : ''}
        ${photo}
      </div>
      <div class="side">
        <button class="sharebtn" data-share="${esc(r.id)}" aria-label="共有">共有</button>
      </div>
    </div>`;
  }).join('') : '<p class="empty">不良・要注意はありません</p>';
  bindPhotoStrips('#dashIssues');
  $$('#dashIssues [data-share]').forEach(b => b.addEventListener('click', () => shareRecord(b.dataset.share)));
}

/* 点検場所（工場名）の編集。名称は端末内にのみ保存されます */
function renderSiteEditor() {
  const sites = Store.sites();
  $('#siteEditor').innerHTML = sites.map((s, i) => `
    <div class="siteedit">
      <span class="no">${i + 1}</span>
      <input type="text" value="${esc(s.name)}" data-sid="${s.id}" placeholder="工場名を入力" maxlength="20">
      <button class="delsite" data-del="${s.id}" aria-label="削除" ${sites.length <= 1 ? 'disabled' : ''}>×</button>
    </div>`).join('') +
    `<button id="btnAddSite" class="btn ghost sm" style="width:100%;margin-top:6px">＋ 点検場所を追加</button>`;

  $$('#siteEditor input').forEach(inp => inp.addEventListener('change', () => {
    const list = Store.sites();
    const t = list.find(x => x.id === inp.dataset.sid);
    const name = inp.value.trim();
    if (!name) { inp.value = t.name; return toast('工場名を入力してください', true); }
    t.name = name;
    Store.saveSites(list);
    renderSiteOptions();
    renderTargetEditor();
    renderMachineGrid();
    toast('点検場所を更新しました');
  }));

  $$('#siteEditor .delsite').forEach(b => b.addEventListener('click', () => {
    const list = Store.sites();
    const t = list.find(x => x.id === b.dataset.del);
    const used = Store.records().filter(r => r.siteId === t.id).length;
    if (!confirm(`「${t.name}」を点検場所から削除します。${used ? `\nこの場所の点検記録 ${used} 件は残りますが、進捗集計の対象外になります。` : ''}\nよろしいですか？`)) return;
    Store.saveSites(list.filter(x => x.id !== t.id));
    renderSiteOptions(); renderSiteEditor(); renderTargetEditor(); renderMachineGrid();
    toast('削除しました');
  }));

  $('#btnAddSite').addEventListener('click', () => {
    const list = Store.sites();
    const nextId = 's' + (Math.max(0, ...list.map(x => +String(x.id).replace('s', '') || 0)) + 1);
    list.push({ id: nextId, name: '新しい工場' });
    Store.saveSites(list);
    renderSiteOptions(); renderSiteEditor(); renderTargetEditor();
    toast('点検場所を追加しました。名称を入力してください');
  });
  renderDosingEditor();
}

/* 投入機の構成（工場ごとの投入機番号とP番号）。内容は端末内にのみ保存されます */
function renderDosingEditor() {
  const box = $('#dosingEditor');
  if (!box) return;
  box.innerHTML = Store.sites().map(s => {
    const list = Store.dosingOf(s.id);
    return `<details class="dosingedit"${list ? ' open' : ''}>
      <summary>${esc(s.name)}（${list ? list.length + '台' : '未登録'}）</summary>
      <textarea data-dosing="${esc(s.id)}" rows="4" placeholder="1番: P1, P2, P3">${esc(Store.dosingToText(list))}</textarea>
    </details>`;
  }).join('');
  $$('#dosingEditor textarea').forEach(ta => ta.addEventListener('change', () => {
    const list = Store.parseDosing(ta.value);
    if (ta.value.trim() && !list.length) return toast('「1番: P1, P2, P3」の形式で入力してください', true);
    Store.saveDosing(ta.dataset.dosing, list);
    renderDosingEditor();
    toast(list.length ? `投入機の構成を保存しました（${list.length}台）` : '投入機の構成を削除しました');
  }));
}

/* 点検対象設定（場所ごとに設置されている機械） */
function renderTargetEditor() {
  const tg = Store.targets();
  $('#targetEditor').innerHTML = Store.sites().map(site => {
    const on = tg[site.id] || [];
    const list = Store.countedMachines().map(m =>
      `<label><input type="checkbox" data-site="${site.id}" value="${m.id}" ${on.includes(m.id) ? 'checked' : ''}>${esc(m.name)}</label>`
    ).join('');
    return `<details class="tgt"><summary>${esc(site.name)}（${on.length}項目）</summary><div class="list">${list}</div></details>`;
  }).join('');

  $$('#targetEditor input').forEach(cb => cb.addEventListener('change', () => {
    const t = Store.targets();
    const sid = cb.dataset.site;
    const set = new Set(t[sid] || []);
    cb.checked ? set.add(cb.value) : set.delete(cb.value);
    t[sid] = Store.countedMachines().filter(m => set.has(m.id)).map(m => m.id);
    Store.saveTargets(t);
    cb.closest('details').querySelector('summary').textContent = `${Store.siteName(sid)}（${t[sid].length}項目）`;
  }));
}

/* ---------------- 点検機械・点検項目の編集 ---------------- */
let openMachineId = null;   // 開いている機械（再描画時に開いたままにする）

function renderMaster() {
  const list = Store.machines();
  $('#masterEditor').innerHTML = list.map((m, mi) => {
    const items = (m.items || []).map((it, ii) => {
      if (it.isCompletion) {
        // システム項目：進捗ダッシュボードの完了判定に使うため、種別変更・削除・並べ替えはできない
        return `<div class="mrow mrow-system">
          <span class="mno">${ii + 1}</span>
          <input type="text" class="mname" value="${esc(it.name)}" placeholder="点検項目名"
                 data-mid="${m.id}" data-ii="${ii}" data-f="name">
          <span class="mtag">完了判定に使用・削除不可</span>
        </div>`;
      }
      return `
      <div class="mrow">
        <span class="mno">${ii + 1}</span>
        <input type="text" class="mname" value="${esc(it.name)}" placeholder="点検項目名"
               data-mid="${m.id}" data-ii="${ii}" data-f="name">
        <select class="mtype" data-mid="${m.id}" data-ii="${ii}" data-f="type">
          <option value="judge" ${it.type !== 'num' ? 'selected' : ''}>判定のみ</option>
          <option value="num" ${it.type === 'num' ? 'selected' : ''}>数値+判定</option>
        </select>
        <input type="text" class="munit ${it.type === 'num' ? '' : 'hidden'}" value="${esc(it.unit || '')}"
               placeholder="単位" data-mid="${m.id}" data-ii="${ii}" data-f="unit">
        <button class="miconbtn" data-move-item="${m.id}" data-ii="${ii}" data-dir="-1" ${ii === 0 ? 'disabled' : ''}>↑</button>
        <button class="miconbtn" data-move-item="${m.id}" data-ii="${ii}" data-dir="1" ${ii === (m.items.length - 2) ? 'disabled' : ''}>↓</button>
        <button class="miconbtn del" data-del-item="${m.id}" data-ii="${ii}">×</button>
      </div>`;
    }).join('');

    return `<details class="mcardedit" ${openMachineId === m.id ? 'open' : ''} data-machine="${m.id}">
      <summary><span class="mico">${m.icon || '🔧'}</span>${esc(m.name)}
        <span class="mcount">${(m.items || []).length ? (m.items.length + '項目') : '備考のみ'}</span></summary>
      <div class="mbody">
        <div class="mhead">
          <input type="text" class="micon" value="${esc(m.icon || '')}" maxlength="2" placeholder="🔧"
                 data-mid="${m.id}" data-f="icon" aria-label="アイコン">
          <input type="text" value="${esc(m.name)}" placeholder="点検機械名"
                 data-mid="${m.id}" data-f="mname" aria-label="機械名">
          <button class="miconbtn" data-move-machine="${m.id}" data-dir="-1" ${mi === 0 ? 'disabled' : ''}>↑</button>
          <button class="miconbtn" data-move-machine="${m.id}" data-dir="1" ${mi === list.length - 1 ? 'disabled' : ''}>↓</button>
        </div>
        <div class="mitems">${items || '<p class="hint" style="margin:6px 2px">点検項目がありません（備考欄のみの機械として扱われます）</p>'}</div>
        <div class="mfoot">
          <button class="btn ghost sm" data-add-item="${m.id}">＋ 点検項目を追加</button>
          <button class="btn ghost sm danger" data-del-machine="${m.id}">この機械を削除</button>
        </div>
      </div>
    </details>`;
  }).join('');

  // 開閉状態を覚えておく
  $$('#masterEditor details').forEach(d => d.addEventListener('toggle', () => {
    if (d.open) openMachineId = d.dataset.machine;
    else if (openMachineId === d.dataset.machine) openMachineId = null;
  }));

  // 機械名・アイコンの変更
  $$('#masterEditor [data-f="mname"], #masterEditor [data-f="icon"]').forEach(inp =>
    inp.addEventListener('change', () => {
      const list = Store.machines();
      const m = list.find(x => x.id === inp.dataset.mid);
      const v = inp.value.trim();
      if (inp.dataset.f === 'mname') {
        if (!v) { inp.value = m.name; return toast('機械名を入力してください', true); }
        m.name = v;
      } else {
        m.icon = v || '🔧';
      }
      Store.saveMachines(list);
      renderMaster();
      toast('保存しました');
    }));

  // 点検項目の変更
  $$('#masterEditor .mrow input, #masterEditor .mrow select').forEach(el =>
    el.addEventListener('change', () => {
      const list = Store.machines();
      const m = list.find(x => x.id === el.dataset.mid);
      const it = m.items[+el.dataset.ii];
      const f = el.dataset.f;
      if (f === 'name') {
        const v = el.value.trim();
        if (!v) { el.value = it.name; return toast('点検項目名を入力してください', true); }
        it.name = v;
      } else if (f === 'type') {
        it.type = el.value;
        if (it.type !== 'num') { it.unit = ''; }
      } else {
        it.unit = el.value.trim();
      }
      Store.saveMachines(list);
      renderMaster();
    }));

  $$('#masterEditor [data-add-item]').forEach(b => b.addEventListener('click', () => {
    const list = Store.machines();
    const m = list.find(x => x.id === b.dataset.addItem);
    const wasFree = Store.isFree(m);
    m.items = m.items || [];
    m.items.push({ name: '新しい点検項目', type: 'judge', unit: '' });
    Store.saveMachines(list);
    if (wasFree) Store.addTargetToAllSites(m.id);   // 備考のみ→通常の機械になったら集計対象に加える
    openMachineId = m.id;
    renderMaster();
  }));

  $$('#masterEditor [data-del-item]').forEach(b => b.addEventListener('click', () => {
    const list = Store.machines();
    const m = list.find(x => x.id === b.dataset.delItem);
    const it = m.items[+b.dataset.ii];
    if (it.isCompletion) return toast('この項目は削除できません', true);
    if (!confirm(`点検項目「${it.name}」を削除します。よろしいですか？\n（過去の点検記録は残ります）`)) return;
    m.items.splice(+b.dataset.ii, 1);
    Store.saveMachines(list);
    openMachineId = m.id;
    renderMaster();
    toast('削除しました');
  }));

  $$('#masterEditor [data-move-item]').forEach(b => b.addEventListener('click', () => {
    const list = Store.machines();
    const m = list.find(x => x.id === b.dataset.moveItem);
    const ii = +b.dataset.ii, dir = +b.dataset.dir;
    // 完了判定用の項目は常に最後に固定するため、それを飛び越える移動は行わない
    if (m.items[ii].isCompletion || (m.items[ii + dir] && m.items[ii + dir].isCompletion)) return;
    move(m.items, ii, dir);
    Store.saveMachines(list);
    openMachineId = m.id;
    renderMaster();
  }));

  $$('#masterEditor [data-move-machine]').forEach(b => b.addEventListener('click', () => {
    const list = Store.machines();
    const i = list.findIndex(x => x.id === b.dataset.moveMachine);
    move(list, i, +b.dataset.dir);
    Store.saveMachines(list);
    openMachineId = b.dataset.moveMachine;
    renderMaster();
  }));

  $$('#masterEditor [data-del-machine]').forEach(b => b.addEventListener('click', () => {
    const list = Store.machines();
    const m = list.find(x => x.id === b.dataset.delMachine);
    if (list.length <= 1) return toast('点検機械は1つ以上必要です', true);
    const used = Store.records().filter(r => r.machineId === m.id).length;
    if (!confirm(`点検機械「${m.name}」を削除します。${used ? `\nこの機械の点検記録 ${used} 件は残りますが、進捗集計の対象外になります。` : ''}\nよろしいですか？`)) return;
    Store.saveMachines(list.filter(x => x.id !== m.id));
    const t = Store.targets();
    Object.keys(t).forEach(sid => { t[sid] = t[sid].filter(id => id !== m.id); });
    Store.saveTargets(t);
    openMachineId = null;
    renderMaster();
    toast('削除しました');
  }));
}

function move(arr, i, dir) {
  const j = i + dir;
  if (j < 0 || j >= arr.length) return;
  const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
}

function addMachine() {
  if (viewerBlocked()) return;
  const name = prompt('追加する点検機械の名称を入力してください', '');
  if (name === null) return;
  if (!name.trim()) return toast('機械名を入力してください', true);
  const list = Store.machines();
  const id = Store.newMachineId();
  list.push({ id, name: name.trim(), icon: '🔧', items: [{ name: '新しい点検項目', type: 'judge', unit: '' }] });
  Store.saveMachines(list);
  Store.addTargetToAllSites(id);
  openMachineId = id;
  renderMaster();
  toast('追加しました。点検項目を入力してください');
}

function resetMachines() {
  if (viewerBlocked()) return;
  if (!confirm('点検機械と点検項目を初期状態（22機種）に戻します。\n追加・変更した内容は失われます。\n（過去の点検記録は残ります）\n\nよろしいですか？')) return;
  Store.resetMachines();
  openMachineId = null;
  renderMaster();
  toast('初期状態に戻しました');
}

/* ---------------- 設定 ---------------- */
function renderSettings() {
  const s = Store.settings();
  $('#setGas').value = s.gasUrl || '';
  $('#setInspector').value = s.inspector || '';
  $('#setAutoSync').checked = !!s.autoSync;
  showPhotoFolderNow();

  renderSiteEditor();
  renderTargetEditor();

  const all = Store.records();
  const lastPull = s.lastPull ? new Date(s.lastPull).toLocaleString('ja-JP') : '未実施';
  const reps = Store.repairs();
  $('#dataInfo').textContent =
    `端末内 点検 ${all.length} 件（未送信 ${all.filter(r => !r.synced).length} 件）・修理 ${reps.length} 件（未送信 ${reps.filter(r => !r.synced).length} 件）　最終取得：${lastPull}`;

  if (isViewer()) {
    $('#vwName').value = s.inspector || '';
    $('#vwInfo').textContent = `表示中の点検記録 ${all.length} 件　最終取得：${lastPull}`;
  } else {
    renderShareBox();
  }
}

function saveSettings() {
  if (viewerBlocked()) return;
  const url = $('#setGas').value.trim();
  if (url && !/^https:\/\/script\.google\.com\/macros\/s\/.+\/exec/.test(url)) {
    if (!confirm('GASのウェブアプリURL形式ではないようです。このまま保存しますか？')) return;
  }
  // 連携先が変わったら、点検対象設定を新しい連携先へ必ず送り直す
  const urlChanged = url !== (Store.settings().gasUrl || '');
  Store.saveSettings({
    gasUrl: url,
    inspector: $('#setInspector').value.trim(),
    autoSync: $('#setAutoSync').checked
  });
  // 別のスプレッドシートに変えた場合、共有の鍵は前のシートのものなので消す
  if (urlChanged) Store.saveSettings({ lastMasterHash: '', lastMasterTargets: 0, ownerKey: '', shareKey: '', ownerClaimed: false, photoFolderName: '' });
  $('#inpInspector').value = $('#setInspector').value.trim();
  toast('設定を保存しました');
}

async function testConnection() {
  const url = $('#setGas').value.trim();
  if (!url) return toast('URLを入力してください', true);
  busy(true, '接続確認中…');
  try {
    // 鍵を付けると、権限のある端末にだけスプレッドシート名が返る
    const res = await fetch(url + '?action=ping&key=' + encodeURIComponent(Store.authKey()));
    const j = await res.json();
    toast(j.ok ? `接続OK：${j.sheetName || 'スプレッドシート'}` : '接続失敗', !j.ok);
  } catch (e) {
    toast('接続失敗：URLとデプロイ設定（全員がアクセス可）を確認してください', true);
  } finally {
    busy(false);
  }
}

/* 写真の保存先（Googleドライブのフォルダ）を確認・変更する。
   フォルダの場所はスプレッドシート側に保存され、この端末には表示用のフォルダ名だけを覚えておく。 */
function showPhotoFolderNow() {
  const name = Store.settings().photoFolderName;
  $('#photoFolderNow').textContent = name ? `現在の保存先：${name}` : '';
}
async function photoFolder(change) {
  const s = Store.settings();
  if (!s.gasUrl) return toast('先にスプレッドシート連携のURLを設定してください', true);
  const url = $('#setPhotoFolder').value.trim();
  const move = change && $('#setPhotoMove').checked;
  if (change && !url) return toast('保存先フォルダのURLを貼り付けてください', true);
  busy(true, change ? '保存先を変更中…' : '保存先を確認中…');
  try {
    let json = await Store.post(s.gasUrl, { action: 'photoFolder', url: change ? url : '', move });
    if (!json.ok) throw new Error(json.error === '不明なアクションです'
      ? 'スプレッドシート側のプログラム（Apps Script）が古いため変更できません。最新の コード.gs に更新してください' : (json.error || '失敗しました'));
    Store.saveSettings({ photoFolderName: json.name });
    showPhotoFolderNow();
    // 写真が多いと一度では移動しきれないので、残りが無くなるまで続きを依頼する
    let moved = json.moved || 0;
    while (move && json.left) {
      busy(true, `写真を移動中…（${moved} 枚完了）`);
      json = await Store.post(s.gasUrl, { action: 'photoFolder', move: true });
      if (!json.ok) throw new Error(json.error || '写真の移動に失敗しました');
      if (!json.moved && json.left) throw new Error('移動できない写真が残っています。ドライブで確認してください');
      moved += json.moved || 0;
    }
    if (change) $('#setPhotoFolder').value = '';
    toast(change ? `保存先を「${json.name}」に変更しました${move ? `（写真 ${moved} 枚を移動）` : ''}` : `現在の保存先：${json.name}`);
  } catch (e) {
    toast('失敗：' + e.message, true);
  } finally {
    busy(false);
  }
}

/* 保存先フォルダ内の写真の公開設定を付け直す（フォルダの移動などで外れ、アプリに写真が出なくなったときの修復）。
   写真が多いと一度では終わらないので、残りが無くなるまで続きを依頼する。 */
async function resharePhotos() {
  const s = Store.settings();
  if (!s.gasUrl) return toast('先にスプレッドシート連携のURLを設定してください', true);
  busy(true, '写真の公開設定を確認中…');
  try {
    let token = '', seen = 0, fixed = 0, failed = 0, json;
    do {
      json = await Store.post(s.gasUrl, { action: 'photoFolder', reshare: true, token });
      if (!json.ok || json.seen === undefined) throw new Error(json.ok || json.error === '不明なアクションです'
        ? 'スプレッドシート側のプログラム（Apps Script）が古いため修復できません。最新の コード.gs に更新してください' : (json.error || '失敗しました'));
      seen += json.seen; fixed += json.fixed; failed += json.failed;
      token = json.token || '';
      busy(true, `写真の公開設定を確認中…（${seen} 枚確認）`);
    } while (json.left && token);
    Store.saveSettings({ photoFolderName: json.name });
    showPhotoFolderNow();
    toast(failed
      ? `${seen} 枚中 ${fixed} 枚を修復、${failed} 枚は設定できませんでした（組織の共有設定で制限されている可能性があります）`
      : `${seen} 枚を確認し、${fixed} 枚の公開設定を修復しました`, !!failed);
    rerenderCurrent();
  } catch (e) {
    toast('失敗：' + e.message, true);
  } finally {
    busy(false);
  }
}

function exportJson() {
  const blob = new Blob([JSON.stringify({
    exportedAt: new Date().toISOString(),
    settings: Store.settings(),
    sites: Store.sites(),
    targets: Store.targets(),
    dosing: Store.dosing(),
    units: Store.units(),
    records: Store.records(),
    repairs: Store.repairs()
  }, null, 2)], { type: 'application/json' });
  download(blob, `点検データバックアップ_${Util.today()}.json`);
}

function clearSynced() {
  if (viewerBlocked()) return;
  const keep = Store.records().filter(r => !r.synced);
  const keepRep = Store.repairs().filter(r => !r.synced);
  const del = Store.records().length - keep.length + Store.repairs().length - keepRep.length;
  if (!del) return toast('同期済みデータはありません');
  if (!confirm(`送信済み ${del} 件を端末から削除します（シート側には残ります）。よろしいですか？`)) return;
  Store.writeAll(keep);
  Store.writeRepairs(keepRep);
  renderSettings();
  toast(`${del} 件を削除しました`);
}

document.addEventListener('DOMContentLoaded', init);
