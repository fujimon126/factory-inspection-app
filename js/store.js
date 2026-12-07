/* =========================================================
   データ保存 / 同期（localStorage ＋ Googleスプレッドシート）
   ========================================================= */

const LS_RECORDS = 'fi_records_v1';
const LS_SETTINGS = 'fi_settings_v1';
const LS_TARGETS = 'fi_targets_v1';
const LS_SITES = 'fi_sites_v1';
const LS_MACHINES = 'fi_machines_v1';
const LS_REPAIRS = 'fi_repairs_v1';
const LS_DOSING = 'fi_dosing_v1';
const LS_UNITS = 'fi_units_v1';

const Store = {
  /* ---------- 設定 ---------- */
  settings() {
    // role: 'owner'＝持ち主（全操作可）/ 'viewer'＝共有リンクで開いた人（閲覧＋要対応の操作＋修理記録の登録）
    const def = { gasUrl: '', inspector: '', autoSync: true, lastPull: '', role: 'owner', ownerKey: '', shareKey: '' };
    try {
      return Object.assign(def, JSON.parse(localStorage.getItem(LS_SETTINGS) || '{}'));
    } catch (e) {
      return def;
    }
  },
  saveSettings(s) {
    localStorage.setItem(LS_SETTINGS, JSON.stringify(Object.assign(this.settings(), s)));
  },
  isViewer() { return this.settings().role === 'viewer'; },
  // スプレッドシートへ送る鍵（オーナーはオーナー鍵、共有された人は共有鍵）
  authKey() {
    const s = this.settings();
    return s.role === 'viewer' ? (s.shareKey || '') : (s.ownerKey || '');
  },

  /* ---------- 点検場所（工場名は端末内にのみ保存） ---------- */
  sites() {
    try {
      const s = JSON.parse(localStorage.getItem(LS_SITES) || 'null');
      if (Array.isArray(s) && s.length) return s;
    } catch (e) { /* 破損時は既定値 */ }
    return DEFAULT_SITES.slice();
  },
  saveSites(list) {
    localStorage.setItem(LS_SITES, JSON.stringify(list));
    window.dispatchEvent(new Event('masterchange'));
  },
  /* ---------- 投入機の構成（工場ごと。端末内にのみ保存） ----------
     { 場所ID: [{ machine: '1番', ports: ['P1', 'P2 薬剤名'] }] } */
  dosing() {
    try {
      const d = JSON.parse(localStorage.getItem(LS_DOSING) || '{}');
      return d && typeof d === 'object' ? d : {};
    } catch (e) { return {}; }
  },
  dosingOf(siteId) {
    const list = this.dosing()[siteId];
    return Array.isArray(list) && list.length ? list : null;
  },
  saveDosing(siteId, list) {
    const d = this.dosing();
    if (list && list.length) d[siteId] = list; else delete d[siteId];
    localStorage.setItem(LS_DOSING, JSON.stringify(d));
  },
  /* ---------- 号機・設備No. の候補の追加・削除（点検場所×機械ごと。端末内にのみ保存） ----------
     { '場所ID|機械ID': { add: ['3号機', ...], hide: ['1号機'の比較用キー, ...] } }
     add＝点検記録がなくても候補に出す号機、hide＝過去の点検記録にあっても候補から外す号機 */
  units() {
    try {
      const u = JSON.parse(localStorage.getItem(LS_UNITS) || '{}');
      return u && typeof u === 'object' ? u : {};
    } catch (e) { return {}; }
  },
  unitPrefs(siteId, machineId) {
    const p = this.units()[siteId + '|' + machineId] || {};
    return { add: Array.isArray(p.add) ? p.add : [], hide: Array.isArray(p.hide) ? p.hide : [] };
  },
  saveUnitPrefs(siteId, machineId, p) {
    const u = this.units();
    const k = siteId + '|' + machineId;
    if (p.add.length || p.hide.length) u[k] = p; else delete u[k];
    localStorage.setItem(LS_UNITS, JSON.stringify(u));
  },
  // 比較用キー：全角・半角や空白の違いを無視する（「１号機」と「1号機」は同じ）
  unitKey(unit) { return String(unit || '').normalize('NFKC').replace(/\s+/g, '').toLowerCase(); },
  addUnit(siteId, machineId, unit) {
    const p = this.unitPrefs(siteId, machineId);
    const k = this.unitKey(unit);
    p.hide = p.hide.filter(h => h !== k);
    if (!p.add.some(a => this.unitKey(a) === k)) p.add.push(String(unit).trim());
    this.saveUnitPrefs(siteId, machineId, p);
  },
  removeUnit(siteId, machineId, unit) {
    const p = this.unitPrefs(siteId, machineId);
    const k = this.unitKey(unit);
    p.add = p.add.filter(a => this.unitKey(a) !== k);
    if (!p.hide.includes(k)) p.hide.push(k);
    this.saveUnitPrefs(siteId, machineId, p);
  },
  // 候補から外した号機で点検を保存したら、候補に戻す
  unhideUnit(siteId, machineId, unit) {
    const p = this.unitPrefs(siteId, machineId);
    const k = this.unitKey(unit);
    if (!p.hide.includes(k)) return;
    p.hide = p.hide.filter(h => h !== k);
    this.saveUnitPrefs(siteId, machineId, p);
  },

  // 「1番: P1, P2, P3」形式（1行に投入機1台）の文字列と相互に変換する
  dosingToText(list) {
    return (list || []).map(g => g.machine + ': ' + (g.ports || []).join(', ')).join('\n');
  },
  parseDosing(text) {
    return String(text || '').split(/\r?\n/).map(line => {
      const m = /^\s*([^:：]+)[:：](.*)$/.exec(line);
      if (!m) return null;
      const ports = m[2].split(/[,、，]/).map(x => x.trim().replace(/\s+/g, ' ')).filter(Boolean);
      return ports.length ? { machine: m[1].trim(), ports } : null;
    }).filter(Boolean);
  },

  siteName(id) {
    const s = this.sites().find(x => x.id === id);
    return s ? s.name : '';
  },
  siteIdByName(name) {
    const s = this.sites().find(x => x.name === name);
    return s ? s.id : '';
  },

  /* ---------- 点検機械・点検項目（編集可能なマスター） ---------- */
  machines() {
    try {
      const m = JSON.parse(localStorage.getItem(LS_MACHINES) || 'null');
      if (Array.isArray(m) && m.length) return this.ensureCompletionItem(m);
    } catch (e) { /* 破損時は初期値 */ }
    return this.ensureCompletionItem(JSON.parse(JSON.stringify(DEFAULT_MACHINES)));
  },
  saveMachines(list) {
    localStorage.setItem(LS_MACHINES, JSON.stringify(this.ensureCompletionItem(list)));
    window.dispatchEvent(new Event('masterchange'));
  },
  // 各機械（備考欄のみの機械を除く）の最後に「点検済み」項目があることを保証する。
  // 既にカスタマイズ済みの端末にも自動で補われ、常に一番最後の項目になるよう並べ替える。
  ensureCompletionItem(list) {
    list.forEach(m => {
      if (this.isFree(m)) return;
      const idx = m.items.findIndex(i => i.isCompletion);
      const item = idx >= 0 ? m.items.splice(idx, 1)[0] : { name: '点検済み', type: 'judge', unit: '' };
      item.isCompletion = true;
      m.items.push(item);
    });
    return list;
  },
  resetMachines() {
    localStorage.removeItem(LS_MACHINES);
    window.dispatchEvent(new Event('masterchange'));
  },
  machineById(id) {
    return this.machines().find(m => m.id === id) || null;
  },
  // 点検項目が無い機械は「備考欄のみ」（例：その他）として扱う
  isFree(m) {
    return !m || !m.items || m.items.length === 0;
  },
  // 進捗集計の対象になる機械（備考欄のみの機械は除く）
  countedMachines() {
    return this.machines().filter(m => !this.isFree(m));
  },
  newMachineId() {
    const used = new Set(this.machines().map(m => m.id));
    let n = 1;
    while (used.has('m' + String(n).padStart(2, '0'))) n++;
    return 'm' + String(n).padStart(2, '0');
  },

  /* ---------- 点検対象マスター（場所×機械／キーは場所ID） ---------- */
  targets() {
    let t = {};
    try {
      t = JSON.parse(localStorage.getItem(LS_TARGETS) || '{}') || {};
    } catch (e) { /* 破損時は既定値 */ }
    // 未設定の場所は「備考欄のみを除く全機械」を既定の対象とする
    const def = this.countedMachines().map(m => m.id);
    this.sites().forEach(s => { if (!t[s.id]) t[s.id] = def.slice(); });
    return t;
  },
  // 新しく追加した機械を、全ての場所の点検対象に加える
  addTargetToAllSites(mid) {
    const t = this.targets();
    Object.keys(t).forEach(sid => { if (t[sid].indexOf(mid) < 0) t[sid].push(mid); });
    this.saveTargets(t);
  },
  saveTargets(t) {
    localStorage.setItem(LS_TARGETS, JSON.stringify(t));
    window.dispatchEvent(new Event('masterchange'));
  },

  masterPayload() {
    return {
      sites: this.sites().map(s => ({ id: s.id, name: s.name })),
      machines: this.countedMachines().map(m => ({ id: m.id, name: m.name })),
      targets: this.targets()
    };
  },

  /* ---------- 点検記録 ---------- */
  records() {
    try {
      return JSON.parse(localStorage.getItem(LS_RECORDS) || '[]');
    } catch (e) {
      return [];
    }
  },
  writeAll(list) {
    localStorage.setItem(LS_RECORDS, JSON.stringify(list));
  },
  get(id) {
    return this.records().find(r => r.id === id) || null;
  },
  upsert(rec) {
    const list = this.records();
    const i = list.findIndex(r => r.id === rec.id);
    rec.updatedAt = new Date().toISOString();
    if (i >= 0) list[i] = rec; else list.unshift(rec);
    this.writeAll(list);
    return rec;
  },
  remove(id) {
    this.writeAll(this.records().filter(r => r.id !== id));
  },
  unsynced() {
    return this.records().filter(r => !r.synced);
  },

  /* ---------- 修理記録（1件＝1回の修理） ---------- */
  repairs() {
    try {
      return JSON.parse(localStorage.getItem(LS_REPAIRS) || '[]');
    } catch (e) {
      return [];
    }
  },
  writeRepairs(list) {
    localStorage.setItem(LS_REPAIRS, JSON.stringify(list));
  },
  getRepair(id) {
    return this.repairs().find(r => r.id === id) || null;
  },
  upsertRepair(rep) {
    const list = this.repairs();
    const i = list.findIndex(r => r.id === rep.id);
    rep.updatedAt = new Date().toISOString();
    if (i >= 0) list[i] = rep; else list.unshift(rep);
    this.writeRepairs(list);
    return rep;
  },
  removeRepair(id) {
    this.writeRepairs(this.repairs().filter(r => r.id !== id));
  },
  unsyncedRepairs() {
    return this.repairs().filter(r => !r.synced);
  },
  /* この端末のID（修理記録を「誰が登録したか」の目印）。端末の外へは修理記録の送信時にだけ送る。
     スプレッドシートには元に戻せない値（SHA-256）だけが残り、一覧で自分の記録かどうかを判定するのに使う。 */
  deviceId() {
    let id = this.settings().deviceId;
    if (!id) {
      id = this.newKey();
      this.saveSettings({ deviceId: id, deviceHash: '' });
    }
    return id;
  },
  async ensureDeviceHash() {
    const id = this.deviceId();
    if (this.settings().deviceHash) return;
    try {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id));
      this.saveSettings({ deviceHash: Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('') });
    } catch (e) { /* 計算できない環境では、送信後にスプレッドシートから返る値を使う */ }
  },
  // この端末で修理記録を変更・削除できるか（共有リンクの人は自分が登録したものだけ）
  canEditRepair(r) {
    if (!r || !this.isViewer()) return true;
    if (!r.synced) return true;   // まだ送信していない＝この端末で作った記録
    const mine = this.settings().deviceHash;
    return !!mine && r.deviceHash === mine;
  },
  // 送信済みの修理記録をスプレッドシートからも削除する
  async deleteRepairRemote(id) {
    const s = this.settings();
    const json = await this.post(s.gasUrl, { action: 'deleteRepair', id, deviceId: this.deviceId() });
    if (!json.ok) throw new Error(json.error || '削除に失敗しました');
  },
  // 未送信の修理記録を送る（オーナー・共有リンクの人の両方）
  async pushRepairs() {
    const s = this.settings();
    let repSent = 0;
    for (const rep of this.unsyncedRepairs()) {
      const json = await this.post(s.gasUrl, { action: 'saveRepair', repair: rep, deviceId: this.deviceId() });
      if (!json.ok) throw new Error(json.error || '修理記録の保存に失敗しました');
      // 共有リンクの人は自分の記録しか保存できないので、返ってきた値＝この端末の目印。
      // 端末側で計算できなかった場合の予備として覚えておく
      if (this.isViewer() && json.deviceHash && !this.settings().deviceHash) {
        this.saveSettings({ deviceHash: json.deviceHash });
      }
      this.markRepairSent(rep.id, json);
      repSent++;
    }
    return repSent;
  },
  markRepairSent(id, json) {
    const list = this.repairs();
    const rep = list.find(r => r.id === id);
    if (!rep) return;
    rep.synced = true;
    rep.syncedAt = new Date().toISOString();
    if (json.updatedAt) rep.updatedAt = json.updatedAt;
    if (json.deviceHash) rep.deviceHash = json.deviceHash;
    const photos = this.photosOfRaw(rep);
    (json.photoUrls || []).forEach(p => {
      const ph = photos[p.slot || 0];
      if (ph) { ph.photoUrl = p.url; ph.photoId = p.id || ''; ph.photo = ''; }
    });
    Util.setPhotos(rep, photos);
    this.writeRepairs(list);
  },

  /* ---------- スプレッドシート同期 ---------- */
  async push() {
    const s = this.settings();
    if (!s.gasUrl) throw new Error('スプレッドシートの連携URLが未設定です（設定タブ）');
    if (s.role === 'viewer') {
      const r = await this.pushResolves();
      r.repSent = await this.pushRepairs();
      return r;
    }
    const pending = this.unsynced();

    // 進捗率の分母となる「工場×機械」の点検対象設定を同期する。
    // シート側で再集計が走り数秒かかるため、前回送信から変更が無いときは送らない。
    const payload = this.masterPayload();
    const masterHash = JSON.stringify(payload);
    let targets = s.lastMasterTargets || 0;
    let masterSent = false;
    if (masterHash !== s.lastMasterHash) {
      const masterJson = await this.post(s.gasUrl, { action: 'syncMaster', master: payload });
      if (!masterJson.ok) throw new Error(masterJson.error || '点検対象設定の同期に失敗しました');
      targets = masterJson.targets || 0;
      masterSent = true;
      this.saveSettings({ lastMasterHash: masterHash, lastMasterTargets: targets });
    }

    let sent = 0;
    let keptAny = false;
    for (let pendingIndex = 0; pendingIndex < pending.length; pendingIndex++) {
      const rec = pending[pendingIndex];
      const json = await this.post(s.gasUrl, {
        action: 'save',
        record: rec,
        refresh: pendingIndex === pending.length - 1
      });
      if (!json.ok) throw new Error(json.error || '保存に失敗しました');
      if (json.kept) keptAny = true;
      this.markSent(rec.id, json);
      sent++;
    }

    const repSent = await this.pushRepairs();
    return { sent, repSent, targets, masterSent, keptAny };
  },

  // 送信が済んだ記録に印を付け、ドライブに保存された写真のURLを反映する
  markSent(id, json) {
    const list = this.records();
    const i = list.findIndex(r => r.id === id);
    if (i < 0) return;
    list[i].synced = true;
    list[i].syncedAt = new Date().toISOString();
    // シート側の更新日時に合わせておくと、次の取得で自分の送信内容を取り込み直さずに済む
    if (json.updatedAt) list[i].updatedAt = json.updatedAt;
    (list[i].items || []).forEach(it => { delete it._dirtyResolve; });
    (json.photoUrls || []).forEach(p => {
      const it = list[i].items[p.index];
      if (!it) return;
      // ドライブに保存できたら端末側の画像は破棄して容量を節約する
      const resolved = p.kind === 'resolved';
      const photos = resolved ? this.resolvedPhotosOfRaw(it) : this.photosOfRaw(it);
      const ph = photos[p.slot || 0];
      if (ph) { ph.photoUrl = p.url; ph.photoId = p.id || ''; ph.photo = ''; }
      if (resolved) Util.setResolvedPhotos(it, photos); else Util.setPhotos(it, photos);
    });
    this.writeAll(list);
  },

  // 共有された人：要対応の操作（対応完了・未対応に戻す）をした項目だけを送る
  async pushResolves() {
    const s = this.settings();
    let sent = 0;
    for (const rec of this.unsynced()) {
      const items = [];
      (rec.items || []).forEach((it, idx) => {
        if (!it._dirtyResolve) return;
        items.push({
          index: idx, no: it.no || idx + 1, name: it.name,
          resolved: !!it.resolved, resolvedAt: it.resolvedAt || '', resolvedBy: it.resolvedBy || '',
          resolvedCause: it.resolvedCause || '', resolvedNote: it.resolvedNote || '',
          resolvedPhotos: this.resolvedPhotosOfRaw(it)
        });
      });
      if (!items.length) { this.markSent(rec.id, {}); continue; }
      const json = await this.post(s.gasUrl, { action: 'resolve', recordId: rec.id, items });
      if (!json.ok) throw new Error(json.error || '送信に失敗しました');
      this.markSent(rec.id, json);
      sent++;
    }
    return { sent, targets: 0, masterSent: false };
  },

  // 共有を開始する／共有リンクを作り直す（オーナーのみ）。共有鍵を返す
  async setupShare(regenerate) {
    const s = this.settings();
    if (!s.gasUrl) throw new Error('先にスプレッドシート連携URLを設定してください');
    let ownerKey = s.ownerKey;
    if (!ownerKey) {
      ownerKey = this.newKey();
      // 送信前に保存しておく。スプレッドシート側で登録されたのに応答だけ届かなかった場合も、
      // もう一度押せば同じ鍵で送られるので「オーナーではない」と拒否されない
      this.saveSettings({ ownerKey });
    }
    const json = await this.post(s.gasUrl, { action: 'setupShare', ownerKey, regenerate: !!regenerate });
    if (!json.ok) throw new Error(json.denied
      ? '共有はすでに別の端末（またはブラウザ）で開始されています。その端末の設定タブにある「オーナー用リンク」をこの端末で開いてください。わからない場合は Apps Script で「共有をリセット」を実行してから、もう一度押してください'
      : (json.error || '共有の設定に失敗しました'));
    this.saveSettings({ ownerKey, shareKey: json.shareKey, ownerClaimed: true });
    return json.shareKey;
  },

  newKey() {
    const a = new Uint8Array(24);
    crypto.getRandomValues(a);
    return Array.from(a, b => b.toString(16).padStart(2, '0')).join('');
  },

  // オーナー鍵をスプレッドシート側へ登録する（未登録のときだけ）。
  // 鍵を登録するまでスプレッドシートは読み書きを受け付けないため、連携URLを知っているだけの人は操作できない。
  async ensureOwner() {
    const s = this.settings();
    if (s.role === 'viewer' || s.ownerClaimed || !s.gasUrl) return;
    let ownerKey = s.ownerKey;
    if (!ownerKey) {
      ownerKey = this.newKey();
      this.saveSettings({ ownerKey });   // 応答が届かなかった場合も同じ鍵で送り直せるよう先に保存
    }
    let json = await this.post(s.gasUrl, { action: 'claimOwner', ownerKey });
    // 更新前の Apps Script は claimOwner を知らないので、従来の登録方法で鍵だけ登録する
    if (!json.ok && !json.denied) json = await this.post(s.gasUrl, { action: 'setupShare', ownerKey });
    if (json.denied) throw new Error('このスプレッドシートは別の端末（またはブラウザ）がオーナーとして登録済みです。その端末の設定タブにある「オーナー用リンク」をこの端末で開いてください。わからない場合は Apps Script で「共有をリセット」を実行してください');
    if (!json.ok) throw new Error(json.error || 'オーナー鍵の登録に失敗しました');
    this.saveSettings({ ownerClaimed: true });
  },

  // 送信結果の「何枚目か」とずれないよう、写真一覧をそのままの並びで取り出す
  photosOfRaw(it) {
    if (Array.isArray(it.photos)) return it.photos;
    return (it.photo || it.photoUrl) ? [{ photo: it.photo || '', photoUrl: it.photoUrl || '', photoId: it.photoId || '' }] : [];
  },
  resolvedPhotosOfRaw(it) {
    if (Array.isArray(it.resolvedPhotos)) return it.resolvedPhotos;
    return (it.resolvedPhoto || it.resolvedPhotoUrl)
      ? [{ photo: it.resolvedPhoto || '', photoUrl: it.resolvedPhotoUrl || '', photoId: it.resolvedPhotoId || '' }] : [];
  },

  // GASへPOSTする。text/plain にすると CORS プリフライトを回避できる（GAS 側で JSON.parse）。
  // 応答が無いまま画面が固まらないよう、90秒で時間切れにする。
  async post(url, body) {
    const setup = body.action === 'setupShare' || body.action === 'claimOwner';
    if (!setup) await this.ensureOwner();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 90000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(Object.assign({ key: this.authKey() }, body)),
        signal: ctrl.signal
      });
      const json = await res.json();
      if (json && json.denied && !setup) {
        throw new Error(this.isViewer()
          ? (json.error || '共有リンクでは要対応の操作と修理記録の登録のみ行えます')
          : 'スプレッドシートの共有が開始されていますが、この端末にオーナー鍵がありません。設定タブの「オーナー用リンク」をこの端末で開いてください');
      }
      return json;
    } catch (e) {
      if (e && e.name === 'AbortError') throw new Error('スプレッドシートからの応答がありません（時間切れ）。しばらくして再度お試しください');
      throw e;
    } finally {
      clearTimeout(timer);
    }
  },

  async pull(ym) {
    const s = this.settings();
    if (!s.gasUrl) throw new Error('スプレッドシートの連携URLが未設定です（設定タブ）');
    await this.ensureOwner();
    const url = s.gasUrl + '?action=list&ym=' + encodeURIComponent(ym || '') +
      '&key=' + encodeURIComponent(this.authKey());
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 90000);
    let json;
    try {
      json = await (await fetch(url, { signal: ctrl.signal })).json();
    } catch (e) {
      if (e && e.name === 'AbortError') throw new Error('スプレッドシートからの応答がありません（時間切れ）');
      throw e;
    } finally {
      clearTimeout(timer);
    }
    if (json.denied) throw new Error(this.isViewer()
      ? 'この共有リンクは無効になっています。新しい共有リンクを受け取ってください'
      : 'この端末にオーナー鍵がありません。設定タブの「オーナー用リンク」をこの端末で開いてください');
    if (!json.ok) throw new Error(json.error || '取得に失敗しました');

    // 共有された人の端末では、工場名・機械・点検対象をスプレッドシートの内容に合わせる
    if (s.role === 'viewer' && json.master) this.applyMaster(json.master);

    const list = this.records();
    const byId = Object.fromEntries(list.map(r => [r.id, r]));
    let added = 0;
    json.records.forEach(r => {
      // シートには工場名だけが入るため、端末の設定から場所IDを復元する
      if (!r.siteId) r.siteId = this.siteIdByName(r.site);
      const cur = byId[r.id];
      if (!cur) {
        r.synced = true;
        list.push(r);
        added++;
      } else if (cur.synced && new Date(r.updatedAt) > new Date(cur.updatedAt || 0)) {
        Object.assign(cur, r, { synced: true });
      }
    });
    list.sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt));
    this.writeAll(list);

    // 修理記録も同じ考え方で取り込む（端末で未送信の変更があるものは上書きしない）
    if (Array.isArray(json.repairs)) {
      // 全期間を取得したときは、シートで削除された送信済みの修理記録を端末からも消す
      const onSheet = new Set(json.repairs.map(r => r.id));
      const reps = this.repairs().filter(r => ym || !r.synced || onSheet.has(r.id));
      const repById = Object.fromEntries(reps.map(r => [r.id, r]));
      json.repairs.forEach(r => {
        if (!r.siteId || !this.siteName(r.siteId)) r.siteId = this.siteIdByName(r.site) || r.siteId;
        const cur = repById[r.id];
        if (!cur) reps.push(Object.assign(r, { synced: true }));
        else if (cur.synced && new Date(r.updatedAt) > new Date(cur.updatedAt || 0)) Object.assign(cur, r, { synced: true });
      });
      reps.sort((a, b) => (b.date + (b.createdAt || '')).localeCompare(a.date + (a.createdAt || '')));
      this.writeRepairs(reps);
    }
    this.saveSettings({ lastPull: new Date().toISOString() });
    return { added, total: json.records.length };
  },

  // スプレッドシートの点検対象マスタを、この端末の工場・機械・点検対象として取り込む（共有された人用）
  applyMaster(master) {
    if (!master || !master.sites || !master.sites.length) return;
    localStorage.setItem(LS_SITES, JSON.stringify(master.sites));
    const machines = master.machines.map(m => {
      const d = DEFAULT_MACHINES.find(x => x.id === m.id);
      return d ? Object.assign(JSON.parse(JSON.stringify(d)), { name: m.name })
        : { id: m.id, name: m.name, icon: '🔧', items: [{ name: m.name, type: 'judge', unit: '' }] };
    });
    const other = DEFAULT_MACHINES.find(x => x.freeOnly);
    if (other && !machines.some(m => m.id === other.id)) machines.push(JSON.parse(JSON.stringify(other)));
    localStorage.setItem(LS_MACHINES, JSON.stringify(this.ensureCompletionItem(machines)));
    const t = {};
    master.sites.forEach(site => { t[site.id] = (master.targets && master.targets[site.id]) || []; });
    localStorage.setItem(LS_TARGETS, JSON.stringify(t));
  }
};

/* ---------- 共通ユーティリティ ---------- */
const Util = {
  uuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = Math.random() * 16 | 0;
      return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
  },
  today() {
    const d = new Date();
    return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
  },
  ym(dateStr) { return (dateStr || '').slice(0, 7); },
  fmtDate(dateStr) {
    if (!dateStr) return '';
    const [y, m, d] = dateStr.split('-');
    const w = ['日', '月', '火', '水', '木', '金', '土'][new Date(dateStr + 'T00:00:00').getDay()];
    return `${y}/${m}/${d}(${w})`;
  },
  // 撮影画像を縮小して DataURL 化（通信量・保存容量対策）
  compressImage(file, maxSize = 1024, quality = 0.7) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          let { width, height } = img;
          const scale = Math.min(1, maxSize / Math.max(width, height));
          width = Math.round(width * scale);
          height = Math.round(height * scale);
          const cv = document.createElement('canvas');
          cv.width = width; cv.height = height;
          cv.getContext('2d').drawImage(img, 0, 0, width, height);
          resolve(cv.toDataURL('image/jpeg', quality));
        };
        img.onerror = reject;
        img.src = reader.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  },
  /* ---------- 写真の表示・共有 ----------
     写真は1項目に複数枚持てる（it.photos / it.resolvedPhotos の配列。
     1枚は { photo: 端末内の画像, photoUrl: ドライブのURL, photoId }）。
     以前の1枚だけの形式（it.photo / it.photoUrl）も一覧として読めるようにする。 */
  photosOf(it) {
    if (!it) return [];
    if (Array.isArray(it.photos)) return it.photos.filter(p => p && (p.photo || p.photoUrl));
    return (it.photo || it.photoUrl) ? [{ photo: it.photo || '', photoUrl: it.photoUrl || '', photoId: it.photoId || '' }] : [];
  },
  resolvedPhotosOf(it) {
    if (!it) return [];
    if (Array.isArray(it.resolvedPhotos)) return it.resolvedPhotos.filter(p => p && (p.photo || p.photoUrl));
    return (it.resolvedPhoto || it.resolvedPhotoUrl)
      ? [{ photo: it.resolvedPhoto || '', photoUrl: it.resolvedPhotoUrl || '', photoId: it.resolvedPhotoId || '' }] : [];
  },
  // 写真一覧を保存する（以前の1枚形式の欄は空にする）
  setPhotos(it, list) {
    it.photos = list;
    it.photo = ''; it.photoUrl = ''; it.photoId = '';
  },
  setResolvedPhotos(it, list) {
    it.resolvedPhotos = list;
    it.resolvedPhoto = ''; it.resolvedPhotoUrl = ''; it.resolvedPhotoId = '';
  },
  hasPhoto(it) { return this.photosOf(it).length > 0; },
  // ドライブのファイルIDを取り出す（URLからも復元できるようにする）
  photoId(p) {
    // ドライブのファイルIDに使われる文字だけを通す（画面に埋め込むため、それ以外は写真なしとして扱う）
    const ok = v => /^[A-Za-z0-9_-]{10,}$/.test(String(v || ''));
    if (ok(p.photoId)) return p.photoId;
    const m = /^https:\/\/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]+)(?:[/?#]|$)/.exec(p.photoUrl || '');
    return m && ok(m[1]) ? m[1] : '';
  },
  // 一覧に並べる縮小画像（写真1枚分）。未送信なら端末内の画像、送信済みならドライブの縮小版
  photoSrc(p) {
    if (p.photo) return /^data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+$/.test(p.photo) ? p.photo : '';
    const id = this.photoId(p);
    return id ? 'https://drive.google.com/thumbnail?id=' + id + '&sz=w600' : '';
  },
  // 共有・拡大表示に使うリンク（写真1枚分、送信後のみ）
  photoLink(p) {
    const id = /^https:\/\/drive\.google\.com\//.test(p.photoUrl || '') ? this.photoId({ photoUrl: p.photoUrl }) : '';
    return id ? 'https://drive.google.com/file/d/' + id + '/view' : '';
  },
  // 端末内の画像を共有用のファイルに変換する
  dataUrlToFile(dataUrl, name) {
    try {
      const [head, b64] = dataUrl.split(',');
      const mime = (/data:([^;]+)/.exec(head) || [])[1] || 'image/jpeg';
      const bin = atob(b64);
      const buf = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
      return new File([buf], name, { type: mime });
    } catch (e) {
      return null;
    }
  },

  // 「点検済み」項目を取り出す。スプレッドシートから取り込んだ記録は isCompletion の目印が
  // 付かないため、その場合は項目名「点検済み」で代わりに探す。
  completionItemOf(rec) {
    const items = (rec && rec.items) || [];
    return items.find(i => i.isCompletion) || items.find(i => i.name === '点検済み') || null;
  },
  // 記録全体の判定（不良＞要注意＞良）
  statusOf(rec) {
    const js = (rec.items || []).map(i => i.judge);
    if (js.includes('NG')) return 'NG';
    if (js.includes('CAUTION')) return 'CAUTION';
    if (js.includes('OK')) return 'OK';
    return 'NA';
  },
  csvEscape(v) {
    let s = String(v == null ? '' : v);
    // 表計算ソフトで数式として実行されないよう、= + - @ で始まる文字（数値を除く）は文字列にする
    if (/^[=+\-@\t\r]/.test(s) && !/^[+-]?\d+(\.\d+)?$/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
};
