/*************************************************************
 * 工場点検アプリ  スプレッドシート連携（Google Apps Script）
 *
 * 【使い方】
 *  1. Googleスプレッドシートを新規作成
 *  2. 拡張機能 → Apps Script を開き、このコードを貼り付けて保存
 *  3. 上部の関数選択で「初期設定」を選び ▶ 実行（初回は権限を承認）
 *  4. デプロイ → 新しいデプロイ → 種類「ウェブアプリ」
 *       次のユーザーとして実行：自分
 *       アクセスできるユーザー：全員
 *     → 発行された /exec のURLをアプリの「設定」タブに貼り付け
 *************************************************************/

var SH_REC = '点検記録';
var SH_DET = '点検明細';
var SH_DASH = '進捗ダッシュボード';
var SH_TARGET = '点検対象マスタ';
var SH_DOSING = '投入機測定';
var SH_REPAIR = '修理記録';
var PHOTO_FOLDER = '工場点検_写真';

var REC_HEAD = ['ID', '点検日', '年月', '点検場所', '点検機械', '号機', '点検者',
  '総合判定', '不良件数', '要注意件数', '未判定件数', '備考', '登録日時', '更新日時'];
var DET_HEAD = ['ID', '点検日', '年月', '点検場所', '点検機械', '号機', '点検者',
  '項目No', '点検項目', '判定', '測定値', '単位', '所見', '写真URL', '更新日時',
  '対応状況', '対応日', '対応者', '対応内容', '対応写真', '当初判定', '原因',
  '投入機番号', 'P番号', '洗剤・助剤名'];
var TARGET_HEAD = ['場所ID', '点検場所', '機械ID', '点検機械', '対象', '更新日時'];
var DOSING_HEAD = ['ID', '点検日', '年月', '点検場所', '投入機番号', 'P番号', '洗剤・助剤名',
  '測定値', '判定', '所見', '点検者', '更新日時'];
var REPAIR_HEAD = ['ID', '修理日', '年月', '修理場所', '修理機械', '号機', '修理者', '修理箇所',
  '症状・不具合', '原因', '修理内容', '使用部品', '状態', '写真URL', '備考', '登録日時', '更新日時',
  '場所ID', '機械ID', '登録端末ID'];
var REPAIR_STATUS = { DONE: '完了', WATCH: '経過観察', OPEN: '未完了' };

var JUDGE_LABEL = { OK: '良', CAUTION: '要注意', NG: '不良', NA: '対象外', '': '未判定' };

/* ============ 初期設定（手動で1回実行） ============ */
function 初期設定() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var rec = getSheet_(ss, SH_REC, REC_HEAD);
  var det = getSheet_(ss, SH_DET, DET_HEAD);
  var target = getSheet_(ss, SH_TARGET, TARGET_HEAD);
  var dosing = getSheet_(ss, SH_DOSING, DOSING_HEAD);
  safe_(function () { rec.setFrozenRows(1); });
  safe_(function () { det.setFrozenRows(1); });
  safe_(function () { target.setFrozenRows(1); });
  safe_(function () { dosing.setFrozenRows(1); });
  repairSheet_(ss);

  // ※ データシートへの表示形式（setNumberFormat）の設定は行いません。
  //    シートが「テーブル」になっていると列の型が固定されており、
  //    「型付きの列でセルの数値形式を設定することはできません」というエラーになるためです。
  //    集計は点検日（B列）の期間で行うので、表示形式は結果に影響しません。

  // 判定の色分け
  safe_(function () { setRecColors_(rec); });
  safe_(function () { setDetColors_(det); });
  safe_(function () {
    var judge = dosing.getRange('I2:I10000');
    dosing.setConditionalFormatRules([
      rule_(judge, '不良', C_NG, true), rule_(judge, '要注意', C_CA, true),
      rule_(judge, '良', C_OK, true), rule_(judge, '対象外', C_NA, false)
    ]);
  });

  // ダッシュボード（数式で自動集計）
  buildDashboard_(ss);

  // 既存データを最新の形式に揃え直す
  修復_日付と年月();
  safe_(修復_対応状況);
  refreshDashboard_(ss);

  return 'セットアップ完了';
}

/* ============ 判定の色分け ============
   良＝緑 / 要注意＝黄 / 不良＝赤。判定セルは濃い色、行全体は薄い色で塗り分けます。 */
var C_NG = { bg: '#d93025', fg: '#ffffff', row: '#fce8e6' };   // 不良
var C_CA = { bg: '#f9ab00', fg: '#3c2a00', row: '#fff3d6' };   // 要注意
var C_OK = { bg: '#0f9d58', fg: '#ffffff', row: '#e8f5ea' };   // 良
var C_NA = { bg: '#e0e4e8', fg: '#5f6b76', row: '#ffffff' };   // 対象外・未判定

/* 点検記録シート：総合判定(H)を濃く塗り、行全体を薄く色づけする */
function setRecColors_(sh) {
  var judge = sh.getRange('H2:H10000');       // 総合判定
  var row = sh.getRange('A2:N10000');         // 行全体
  var ngCount = sh.getRange('I2:I10000');     // 不良件数
  var caCount = sh.getRange('J2:J10000');     // 要注意件数
  sh.setConditionalFormatRules([
    // 判定セル（濃い色＋白抜き文字）
    rule_(judge, '不良', C_NG, true),
    rule_(judge, '要注意', C_CA, true),
    rule_(judge, '良', C_OK, true),
    rule_(judge, '対象外', C_NA, false),
    // 行全体（薄い色）… H列の値で判定する
    rowRule_(row, '=$H2="不良"', C_NG.row),
    rowRule_(row, '=$H2="要注意"', C_CA.row),
    rowRule_(row, '=$H2="良"', C_OK.row),
    // 不良・要注意の件数が1件以上あるセルを強調
    numRule_(ngCount, C_NG),
    numRule_(caCount, C_CA)
  ]);
}

/* 点検明細シート：判定(J)と対応状況(P)を色分けし、行全体も薄く色づけする */
function setDetColors_(sh) {
  var judge = sh.getRange('J2:J10000');       // 判定
  var row = sh.getRange('A2:Y10000');         // 行全体
  var state = sh.getRange('P2:P10000');       // 対応状況
  sh.setConditionalFormatRules([
    rule_(judge, '不良', C_NG, true),
    rule_(judge, '要注意', C_CA, true),
    rule_(judge, '良', C_OK, true),
    rule_(judge, '対象外', C_NA, false),
    rule_(state, '未対応', C_NG, true),
    rule_(state, '完了', C_OK, true),
    // 未対応の行だけ薄く色づけ（対応が終わった行は白に戻る）
    rowRule_(row, '=AND($P2="未対応",$J2="不良")', C_NG.row),
    rowRule_(row, '=AND($P2="未対応",$J2="要注意")', C_CA.row)
  ]);
}

function rule_(range, text, c, bold) {
  return SpreadsheetApp.newConditionalFormatRule()
    .whenTextEqualTo(text)
    .setBackground(c.bg).setFontColor(c.fg).setBold(!!bold)
    .setRanges([range]).build();
}
function rowRule_(range, formula, bg) {
  return SpreadsheetApp.newConditionalFormatRule()
    .whenFormulaSatisfied(formula).setBackground(bg).setRanges([range]).build();
}
function numRule_(range, c) {
  return SpreadsheetApp.newConditionalFormatRule()
    .whenNumberGreaterThan(0).setBackground(c.bg).setFontColor(c.fg).setBold(true)
    .setRanges([range]).build();
}

/* 見た目の設定など、失敗しても処理を続けてよいものを包む。
   Apps Script はシートへの変更を溜めてから適用するため、
   ここで flush() して「その場で」適用し、エラーを確実に捕まえる。 */
function safe_(fn) {
  try {
    fn();
    SpreadsheetApp.flush();
  } catch (e) {
    Logger.log('スキップしました: ' + e);
  }
}

/* ============ ダッシュボードの作成 ============ */
function buildDashboard_(ss) {
  var dash = ss.getSheetByName(SH_DASH) || ss.insertSheet(SH_DASH);
  dash.clear();
  dash.getRange('A1').setValue('工場点検 進捗ダッシュボード').setFontSize(16).setFontWeight('bold');
  dash.getRange('A2').setValue('対象年月');

  // B2 を書式なしテキストにしてから入力する（"2026-08" が日付に変換されるのを防ぐ）。
  // 万一この書式設定ができない場合でも、集計式側で日付・文字列どちらでも読めるようにしてある。
  safe_(function () { dash.getRange('B2').setNumberFormat('@'); });
  dash.getRange('B2')
    .setValue(Utilities.formatDate(new Date(), 'JST', 'yyyy-MM'))
    .setBackground('#fff9d6').setFontWeight('bold')
    .setNote('集計したい年月を yyyy-MM 形式（例 2026-08）で入力してください。\n空欄にすると全期間を集計します。');
  dash.getRange('C2').setFormula('=IF($B$2="","（空欄のため全期間を集計中）","集計対象："&' + YM_ + '&"　※空欄にすると全期間")')
    .setFontColor('#6b7b8c');
  safe_(function () { dash.setHiddenGridlines(true); });
  refreshDashboard_(ss);
}

/* B2の年月が変更されたら、その場で進捗を再集計する */
function onEdit(e) {
  try {
    if (!e || !e.range) return;
    if (e.range.getSheet().getName() === SH_DASH && e.range.getA1Notation() === 'B2') {
      refreshDashboard_(e.source || SpreadsheetApp.getActiveSpreadsheet());
    }
  } catch (err) {
    Logger.log('ダッシュボード再集計エラー: ' + err);
  }
}

/* ============ 工場別・機械別の進捗集計 ============ */
function refreshDashboard_(ss) {
  ss = ss || SpreadsheetApp.getActiveSpreadsheet();
  var dash = ss.getSheetByName(SH_DASH);
  if (!dash) return;

  // B2より下の表示部分だけを作り直す。入力セルB2は保持する。
  safe_(function () { dash.getRange('A4:AE500').clearContent().clearFormat(); });

  var targetSh = getSheet_(ss, SH_TARGET, TARGET_HEAD);
  var recSh = getSheet_(ss, SH_REC, REC_HEAD);
  var detSh = getSheet_(ss, SH_DET, DET_HEAD);
  var targetRows = targetSh.getLastRow() > 1
    ? targetSh.getRange(2, 1, targetSh.getLastRow() - 1, TARGET_HEAD.length).getValues() : [];
  targetRows = targetRows.filter(function (r) {
    return r[1] && r[3] && (r[4] === true || String(r[4]).toUpperCase() === 'TRUE' || r[4] === 1);
  });

  var recRows = recSh.getLastRow() > 1
    ? recSh.getRange(2, 1, recSh.getLastRow() - 1, REC_HEAD.length).getValues() : [];
  var b2 = dash.getRange('B2').getValue();
  var ym = b2 === '' ? '' : ymOf_(b2);
  recRows = recRows.filter(function (r) { return !ym || ymOf_(r[1]) === ym; });
  var detRows = detSh.getLastRow() > 1
    ? detSh.getRange(2, 1, detSh.getLastRow() - 1, DET_HEAD.length).getValues() : [];

  // マスタ未同期の場合でも記録済みデータから最低限の表を作る。
  var inferred = false;
  if (!targetRows.length && recRows.length) {
    inferred = true;
    var seenFallback = {};
    recRows.forEach(function (r) {
      var k = String(r[3]) + '\u0001' + String(r[4]);
      if (!seenFallback[k]) {
        seenFallback[k] = true;
        targetRows.push(['', r[3], '', r[4], true, '']);
      }
    });
  }

  var target = {}, done = {}, sites = [], machines = [], seenSite = {}, seenMachine = {};
  targetRows.forEach(function (r) {
    var site = String(r[1]), machine = String(r[3]);
    var key = site + '\u0001' + machine;
    target[key] = true;
    if (!seenSite[site]) { seenSite[site] = true; sites.push(site); }
    if (!seenMachine[machine]) { seenMachine[machine] = true; machines.push(machine); }
  });
  // 対象月の記録IDを工場×機械へ対応付け、各機械の最後にある「点検済み」項目の判定を確認する。
  // 個々の点検項目に不良・要注意があっても、点検済みが「良」なら完了として扱う
  // （不良・要注意は要対応リストで別途追跡する）。
  var recordKeyById = {}, recordCompletionOk = {};
  recRows.forEach(function (r) {
    var site = String(r[3] || ''), machine = String(r[4] || '');
    if (!site || !machine) return;
    recordKeyById[String(r[0])] = site + '\u0001' + machine;
  });
  detRows.forEach(function (d) {
    var rid = String(d[0]);
    if (!recordKeyById[rid]) return;
    if (String(d[8]) === '点検済み') recordCompletionOk[rid] = (String(d[9]) === '良');
  });
  var keyRecordIds = {};
  Object.keys(recordKeyById).forEach(function (rid) {
    var key = recordKeyById[rid];
    (keyRecordIds[key] = keyRecordIds[key] || []).push(rid);
  });
  Object.keys(keyRecordIds).forEach(function (key) {
    var ids = keyRecordIds[key];
    if (ids.length && ids.every(function (rid) { return recordCompletionOk[rid] === true; })) done[key] = true;
  });

  var targetTotal = Object.keys(target).length;
  var doneTotal = Object.keys(target).filter(function (k) { return done[k]; }).length;
  var pendingTotal = Math.max(0, targetTotal - doneTotal);
  var totalRate = targetTotal ? doneTotal / targetTotal : 0;

  // KPIカード
  var kpis = [
    ['対象項目', targetTotal], ['完了項目', doneTotal],
    ['未完了項目', pendingTotal], ['全体進捗率', totalRate]
  ];
  var kpiCols = [1, 3, 5, 7];
  kpis.forEach(function (k, i) {
    dash.getRange(4, kpiCols[i]).setValue(k[0]).setFontWeight('bold').setFontColor('#5f6b76');
    dash.getRange(5, kpiCols[i]).setValue(k[1]).setFontSize(18).setFontWeight('bold')
      .setBackground(i === 2 && pendingTotal ? '#fce8e6' : '#e8f5ea');
  });
  dash.getRange('G5').setNumberFormat('0%');
  dash.getRange('A6').setValue(inferred
    ? '※ 点検対象マスタが未同期です。現在は記録済みデータだけを対象として仮集計しています。アプリの「今すぐ同期」を実行してください。'
    : '※ 各機械の最後にある「点検済み」項目が「良」の場合だけ完了として集計します。不良・要注意があっても、点検済みが良なら完了です。')
    .setFontColor(inferred ? '#b3261e' : '#6b7b8c');

  // 工場別進捗
  var siteStats = sites.map(function (site) {
    var keys = Object.keys(target).filter(function (k) { return k.indexOf(site + '\u0001') === 0; });
    var d = keys.filter(function (k) { return done[k]; }).length;
    return [site, keys.length, d, keys.length - d, keys.length ? d / keys.length : 0];
  });
  writeProgressTable_(dash, 8, 1, '■ 工場別 点検進捗',
    ['点検場所', '対象項目', '完了項目', '未完了', '進捗率'], siteStats);

  // 機械別進捗（各工場で対象になっている機械を1項目として数える）
  var machineStats = machines.map(function (machine) {
    var keys = Object.keys(target).filter(function (k) { return k.slice(k.indexOf('\u0001') + 1) === machine; });
    var d = keys.filter(function (k) { return done[k]; }).length;
    return [machine, keys.length, d, keys.length - d, keys.length ? d / keys.length : 0];
  }).sort(function (a, b) { return a[4] - b[4] || String(a[0]).localeCompare(String(b[0]), 'ja'); });
  writeProgressTable_(dash, 8, 7, '■ 機械別 点検進捗',
    ['点検機械', '対象工場', '完了工場', '未完了', '進捗率'], machineStats);

  // 工場×機械マトリクス
  var matrixRow = Math.max(16, 11 + machineStats.length);
  dash.getRange(matrixRow, 1).setValue('■ 工場 × 機械 点検進捗（済＝点検済みが良、未＝点検済みが良以外／未点検、－＝対象外）')
    .setFontWeight('bold').setFontColor('#0f4c81');
  var matrix = [['点検機械'].concat(sites)];
  machines.forEach(function (machine) {
    var row = [machine];
    sites.forEach(function (site) {
      var key = site + '\u0001' + machine;
      row.push(!target[key] ? '－' : (done[key] ? '済' : '未'));
    });
    matrix.push(row);
  });
  if (matrix.length > 1) {
    var mr = dash.getRange(matrixRow + 1, 1, matrix.length, matrix[0].length);
    mr.setValues(matrix);
    dash.getRange(matrixRow + 1, 1, 1, matrix[0].length)
      .setBackground('#0f4c81').setFontColor('#ffffff').setFontWeight('bold');
    dash.getRange(matrixRow + 2, 2, matrix.length - 1, sites.length).setHorizontalAlignment('center');
    for (var rr = 0; rr < machines.length; rr++) {
      for (var cc = 0; cc < sites.length; cc++) {
        var cell = dash.getRange(matrixRow + 2 + rr, 2 + cc);
        var value = matrix[rr + 1][cc + 1];
        if (value === '済') cell.setBackground('#0f9d58').setFontColor('#ffffff').setFontWeight('bold');
        else if (value === '未') cell.setBackground('#fce8e6').setFontColor('#d93025').setFontWeight('bold');
        else cell.setBackground('#f1f3f4').setFontColor('#9aa0a6');
      }
    }
  }

  // 要対応・対応完了は従来どおり右側に表示する。
  dash.getRange('M7').setValue('■ 要対応（未対応の不良・要注意）').setFontWeight('bold');
  dash.getRange('M8').setFormula(
    '=IFERROR(QUERY(' + SH_DET + '!A:V,"select B, D, E, F, I, J, M, N ' +
    'where (J = \'不良\' or J = \'要注意\') and (P is null or P = \'未対応\') "' +
    andYm_() +
    '"order by B desc label B \'点検日\', D \'場所\', E \'機械\', F \'号機\', I \'項目\', J \'判定\', M \'所見\', N \'写真\' format B \'yyyy-mm-dd\'",1),"要対応なし")');
  dash.getRange('V7').setValue('■ 対応完了した項目').setFontWeight('bold');
  dash.getRange('V8').setFormula(
    '=IFERROR(QUERY(' + SH_DET + '!A:V,"select B, D, E, I, U, Q, R, V, S, T where P = \'完了\' "' +
    andYm_() +
    '"order by Q desc label B \'点検日\', D \'場所\', E \'機械\', I \'項目\', U \'当初判定\', ' +
    'Q \'対応日\', R \'対応者\', V \'原因\', S \'対応内容\', T \'対応写真\' format B \'yyyy-mm-dd\', Q \'yyyy-mm-dd\'",1),"完了分なし")');

  safe_(function () {
    dash.getRange('M8:M').setNumberFormat('yyyy-mm-dd');
    dash.getRange('V8:V').setNumberFormat('yyyy-mm-dd');
    dash.getRange('AA8:AA').setNumberFormat('yyyy-mm-dd');
    dash.setFrozenRows(2);
    dash.setColumnWidth(1, 190);
    dash.setColumnWidth(7, 190);
    for (var c = 2; c <= Math.max(6, sites.length + 1); c++) dash.setColumnWidth(c, 90);
    dash.autoResizeColumns(13, 19);
  });
}

function writeProgressTable_(sheet, row, col, title, headers, rows) {
  sheet.getRange(row - 1, col).setValue(title).setFontWeight('bold').setFontColor('#0f4c81');
  sheet.getRange(row, col, 1, headers.length).setValues([headers])
    .setBackground('#0f4c81').setFontColor('#ffffff').setFontWeight('bold');
  if (!rows.length) {
    sheet.getRange(row + 1, col).setValue('データなし');
    return;
  }
  sheet.getRange(row + 1, col, rows.length, headers.length).setValues(rows);
  sheet.getRange(row + 1, col + 4, rows.length, 1).setNumberFormat('0%');
  rows.forEach(function (r, i) {
    var rate = r[4];
    var bg = rate >= 1 ? '#e8f5ea' : (rate > 0 ? '#fff3d6' : '#fce8e6');
    var fg = rate >= 1 ? '#0f9d58' : (rate > 0 ? '#8a5a00' : '#d93025');
    sheet.getRange(row + 1 + i, col + 4).setBackground(bg).setFontColor(fg).setFontWeight('bold');
  });
}

/* B2 の年月を安全に読み取る式。日付に変換されていても yyyy-MM に直す */
var YM_ = 'IF(ISNUMBER($B$2),TEXT($B$2,"yyyy-mm"),TRIM(TO_TEXT($B$2)))';
/* 絞り込みは文字列の年月列ではなく、確実に日付である「点検日」列(B)の期間で行う。
   これによりシートが「テーブル」でも列の型に左右されず集計できる */
var D1_ = 'TEXT(DATEVALUE(' + YM_ + '&"-01"),"yyyy-mm-dd")';
var D2_ = 'TEXT(EOMONTH(DATEVALUE(' + YM_ + '&"-01"),0),"yyyy-mm-dd")';
var COND_ = 'B >= date \'"&' + D1_ + '&"\' and B <= date \'"&' + D2_ + '&"\' ';
/* B2 が空欄なら条件なし（全期間）、入力があれば当月で絞り込む */
function whereYm_() { return '&IF($B$2="","","where ' + COND_ + '")&'; }
function andYm_() { return '&IF($B$2="","","and ' + COND_ + '")&'; }
function q_(range, select, tail, empty) {
  return '=IFERROR(QUERY(' + range + ',"' + select + '"' + whereYm_() + '"' + tail + '",1),"' + empty + '")';
}

/* ============ 過去データの修復 ============
   点検日(B列)を日付データに、年月(C列)を yyyy-MM の文字列に揃え直します。
   集計が0件になる場合に手動で実行してください。 */
function 修復_日付と年月() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var msg = [];
  [SH_REC, SH_DET].forEach(function (name) {
    var sh = ss.getSheetByName(name);
    if (!sh || sh.getLastRow() < 2) return;
    var n = sh.getLastRow() - 1;
    var dates = sh.getRange(2, 2, n, 1).getValues();   // B列＝点検日
    // 点検日を日付データに揃える（文字列のままだと期間での絞り込みが効かない）
    safe_(function () {
      sh.getRange(2, 2, n, 1).setValues(dates.map(function (d) { return [toDate_(d[0])]; }));
    });
    // 年月を yyyy-MM の文字列に揃える（表示・ピボット用。集計には使いません）
    safe_(function () {
      sh.getRange(2, 3, n, 1).setValues(dates.map(function (d) { return [ymOf_(d[0])]; }));
    });
    msg.push(name + ' ' + n + '行');
  });
  var out = '修復しました: ' + (msg.join(' / ') || '対象データなし');
  Logger.log(out);
  return out;
}

/* 対応状況が空欄の不良・要注意を「未対応」で埋める（列を追加する前のデータ用） */
function 修復_対応状況() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SH_DET);
  if (!sh || sh.getLastRow() < 2) return '対象データなし';
  var n = sh.getLastRow() - 1;
  var judges = sh.getRange(2, 10, n, 1).getValues();   // J列＝判定
  var states = sh.getRange(2, 16, n, 1).getValues();   // P列＝対応状況
  var filled = 0;
  for (var i = 0; i < n; i++) {
    var j = String(judges[i][0]);
    if ((j === '不良' || j === '要注意') && !String(states[i][0]).trim()) {
      states[i][0] = '未対応';
      filled++;
    }
  }
  sh.getRange(2, 16, n, 1).setValues(states);
  var out = '対応状況を ' + filled + ' 件「未対応」にしました';
  Logger.log(out);
  return out;
}

/* ============ 診断（集計されないときの原因調べ） ============
   実行後、下部の「実行ログ」に結果が表示されます。 */
function 診断_データ形式() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var out = ['=== 工場点検アプリ 診断 ==='];
  [SH_REC, SH_DET].forEach(function (name) {
    var sh = ss.getSheetByName(name);
    if (!sh) { out.push(name + '：シートがありません'); return; }
    var rows = Math.max(0, sh.getLastRow() - 1);
    out.push('■ ' + name + '：データ ' + rows + ' 行');
    if (rows > 0) {
      var v = sh.getRange(2, 1, 1, 3).getValues()[0];
      out.push('　 点検日(B) = ' + v[1] + '　形式: ' + ((v[1] instanceof Date) ? '日付 ← 正常' : '文字列 ← 要修復'));
      out.push('　 年月(C)　 = ' + v[2] + '　形式: ' + ((v[2] instanceof Date) ? '日付' : '文字列'));
    }
  });
  var dash = ss.getSheetByName(SH_DASH);
  if (!dash) out.push('■ ' + SH_DASH + '：シートがありません（初期設定を実行してください）');
  else {
    var b2 = dash.getRange('B2').getValue();
    out.push('■ ' + SH_DASH + '：B2 = ' + b2 + '　形式: ' + ((b2 instanceof Date) ? '日付' : '文字列'));
    out.push('　 A5の集計結果 = ' + dash.getRange('A5').getDisplayValue());
  }
  out.push('点検日が「文字列」と出た場合は 修復_日付と年月 を実行してください。');
  var text = out.join('\n');
  Logger.log(text);
  return text;
}

function getSheet_(ss, name, head) {
  var sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  // 見出しが未設定、または列が増えた場合は書き直す（バージョンアップ対応）
  var cur = sh.getLastColumn() > 0
    ? sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), head.length)).getValues()[0] : [];
  if (cur.slice(0, head.length).join('\t') !== head.join('\t')) {
    sh.getRange(1, 1, 1, head.length).setValues([head])
      .setFontWeight('bold').setBackground('#0f4c81').setFontColor('#ffffff');
  }
  return sh;
}

/* ============ 受信（アプリ → シート） ============ */
/* ============ 共有と権限 ============
   オーナー鍵：点検記録の保存・設定の同期・共有設定ができる（アプリの持ち主）
   共有鍵　　：閲覧と「要対応」の操作（対応完了・未対応に戻す）、修理記録の登録ができる（共有された人）。
   　　　　　　修理記録の変更・削除は、その人の端末で登録したものだけ。
   鍵はスクリプトプロパティに保存する。オーナー鍵はアプリが最初の通信で自動登録する。
   オーナー鍵が未登録の間は、鍵の登録以外の操作（記録の読み書き）を一切受け付けない
   （連携URLを知っているだけの人に記録を読まれたり書き換えられたりしないため）。 */
function keys_() {
  var p = PropertiesService.getScriptProperties();
  return { owner: p.getProperty('OWNER_KEY') || '', share: p.getProperty('SHARE_KEY') || '' };
}
function isOwner_(key) {
  var k = keys_();
  return !!k.owner && String(key || '') === k.owner;
}
function canView_(key) {
  var k = keys_();
  key = String(key || '');
  return !!k.owner && (key === k.owner || (!!k.share && key === k.share));
}
var DENIED = { ok: false, denied: true, error: 'この操作の権限がありません（共有リンクでは要対応の操作と修理記録の登録のみ行えます）' };

/* オーナー鍵を登録する（未登録のときだけ）。登録済みなら同じ鍵かどうかを確かめる。共有鍵は発行しない。 */
function claimOwner_(body) {
  var k = keys_();
  var ownerKey = String(body.ownerKey || '');
  if (!/^[A-Za-z0-9]{40,128}$/.test(ownerKey)) return { ok: false, error: 'オーナー鍵が不正です' };
  if (k.owner) return ownerKey === k.owner ? { ok: true } : DENIED;
  PropertiesService.getScriptProperties().setProperty('OWNER_KEY', ownerKey);
  return { ok: true };
}

/* セルに書き込む文字が数式として実行されないようにする。
   = + - @ で始まる文字（数値を除く）は先頭に ' を付けて文字として保存する（' は表示されず、読み出し時にも付かない）。 */
function cell_(v) {
  if (typeof v !== 'string' || !v) return v;
  if (/^[=+\-@\t\r]/.test(v) && !/^[+-]?\d+(\.\d+)?$/.test(v)) return "'" + v;
  return v;
}
function cells_(row) { return row.map(cell_); }

/* 写真URLはこのアプリが保存したドライブのURLだけを受け付ける（細工したURLを画面に埋め込ませない） */
function isDriveUrl_(u) {
  return /^https:\/\/drive\.google\.com\/file\/d\/[A-Za-z0-9_-]{10,}\/view$/.test(String(u || ''));
}

/* 共有を開始する／共有リンクの鍵を作り直す（オーナーのみ）。
   初回はアプリが作ったオーナー鍵を登録し、共有鍵を発行する。 */
function setupShare_(body) {
  var p = PropertiesService.getScriptProperties();
  var k = keys_();
  var ownerKey = String(body.ownerKey || '');
  if (!/^[A-Za-z0-9]{40,128}$/.test(ownerKey)) return { ok: false, error: 'オーナー鍵が不正です' };
  if (k.owner && ownerKey !== k.owner) return DENIED;
  if (!k.owner) p.setProperty('OWNER_KEY', ownerKey);
  var share = k.share;
  if (!share || body.regenerate) {
    share = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    p.setProperty('SHARE_KEY', share);
  }
  return { ok: true, shareKey: share };
}

/* 共有をやめる／オーナー鍵を失くした場合に、Apps Script の画面から手動で実行する。
   鍵をすべて削除し、共有リンクは使えなくなる。次にアプリから同期した端末が新しいオーナーとして登録される
   （それまでは誰も記録を読み書きできない）。実行後はすぐにオーナーの端末で「今すぐ同期」を押すこと。 */
function 共有をリセット() {
  var p = PropertiesService.getScriptProperties();
  p.deleteProperty('OWNER_KEY');
  p.deleteProperty('SHARE_KEY');
  Logger.log('共有をリセットしました。オーナーの端末で「今すぐ同期」を押してから、設定タブで「共有を開始」してください。');
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(120000);
    var body = JSON.parse(e.postData.contents);
    if (body.action === 'claimOwner') return json_(claimOwner_(body));
    if (body.action === 'setupShare') return json_(setupShare_(body));
    if (body.action === 'syncMaster') return json_(isOwner_(body.key) ? syncTargetMaster_(body.master) : DENIED);
    if (body.action === 'save') return json_(isOwner_(body.key) ? saveRecord_(body.record, body.refresh !== false) : DENIED);
    if (body.action === 'resolve') return json_(canView_(body.key) ? resolveItems_(body) : DENIED);
    // 修理記録は共有リンクの人も登録できる（変更・削除は自分が登録したものだけ。オーナーはすべて可）
    if (body.action === 'saveRepair') {
      return json_(canView_(body.key) ? saveRepair_(body.repair, isOwner_(body.key), body.deviceId) : DENIED);
    }
    if (body.action === 'deleteRepair') {
      return json_(canView_(body.key) ? deleteRepair_(body.id, isOwner_(body.key), body.deviceId) : DENIED);
    }
    if (body.action === 'photoFolder') return json_(isOwner_(body.key) ? photoFolderAction_(body) : DENIED);
    return json_({ ok: false, error: '不明なアクションです' });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (e2) { }
  }
}

/* アプリ内の点検対象設定をスプレッドシートへ同期する。
   最後に同期した端末の設定を正として、対象マスタを入れ替える。 */
function syncTargetMaster_(master) {
  master = master || {};
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = getSheet_(ss, SH_TARGET, TARGET_HEAD);
  var sites = master.sites || [];
  var machines = master.machines || [];
  var targets = master.targets || {};
  var now = new Date();
  var rows = [];
  var machineById = {};
  machines.forEach(function (m) { machineById[m.id] = m; });
  sites.forEach(function (s) {
    (targets[s.id] || []).forEach(function (mid) {
      var m = machineById[mid];
      if (m && m.name) rows.push([s.id, s.name, mid, m.name, true, now]);
    });
  });
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, TARGET_HEAD.length).clearContent();
  if (rows.length) sh.getRange(2, 1, rows.length, TARGET_HEAD.length).setValues(rows.map(cells_));
  safe_(function () {
    sh.getRange('A1:F1').setBackground('#0f4c81').setFontColor('#ffffff').setFontWeight('bold');
    sh.autoResizeColumns(1, TARGET_HEAD.length);
  });
  refreshDashboard_(ss);
  return { ok: true, targets: rows.length };
}

/* シート上で「完了」になっている項目の対応内容を、送られてきた項目に引き継ぐ。
   引き継いだ項目の数を返す。 */
function keepSheetResolutions_(detSh, recordId, items) {
  var last = detSh.getLastRow();
  if (last < 2) return 0;
  var rows = detSh.getRange(2, 1, last - 1, DET_HEAD.length).getValues()
    .filter(function (r) { return String(r[0]) === String(recordId) && String(r[15]) === '完了'; });
  var kept = 0;
  items.forEach(function (it, i) {
    if (it.resolved) return;
    var row = rows.filter(function (r) { return Number(r[7]) === i + 1 && String(r[8]) === String(it.name); })[0];
    if (!row) return;
    var sheetUpdated = row[14] instanceof Date ? row[14] : new Date(row[14]);
    if (it.unresolvedAt && new Date(it.unresolvedAt) > sheetUpdated) return;   // オーナーが後から未対応に戻した
    it.resolved = true;
    it.judge = labelToKey_(row[9]) || 'OK';
    it.resolvedAt = fmtDate_(row[16]);
    it.resolvedBy = row[17] || '';
    it.resolvedNote = row[18] || '';
    it.resolvedPhotos = urlsToPhotos_(row[19]);
    it.originalJudge = labelToKey_(row[20]);
    it.resolvedCause = row[21] || '';
    kept++;
  });
  return kept;
}

function saveRecord_(rec, refresh) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var recSh = getSheet_(ss, SH_REC, REC_HEAD);
  var detSh = getSheet_(ss, SH_DET, DET_HEAD);
  var dosingSh = getSheet_(ss, SH_DOSING, DOSING_HEAD);
  var items = rec.items || [];
  var now = new Date();
  var ym = String(rec.date || '').slice(0, 7);

  // 投入機測定はサーバー側でも再判定し、アプリとシートの判定を一致させる。
  items.forEach(function (it) {
    var dosing = dosingInfo_(it);
    var isMeasurement = rec.machineName === '投入機' &&
      (!!dosing.machine || !!dosing.port || /流量測定/.test(String(it.name || '')));
    if (!isMeasurement || it.value === '' || it.value == null || isNaN(Number(it.value))) return;
    var n = Number(it.value);
    it.judge = n < 300 ? 'NG' : (n < 350 ? 'CAUTION' : 'OK');
  });
  // 共有された人がシート上で「対応完了」にした項目を、オーナー端末の古い内容で上書きしない。
  // オーナーが明示的に「未対応に戻す」を行った場合（unresolvedAt がシートの更新より新しい）だけ解除する。
  var kept = keepSheetResolutions_(detSh, rec.id, items);
  if (rec.machineName === '投入機' || kept) {
    var itemJudges = items.map(function (it) { return it.judge; });
    rec.status = itemJudges.indexOf('NG') >= 0 ? 'NG' :
      (itemJudges.indexOf('CAUTION') >= 0 ? 'CAUTION' :
        (itemJudges.indexOf('OK') >= 0 ? 'OK' : 'NA'));
  }

  // 写真をドライブへ保存し、URLに置換
  // 写真は1項目に複数枚。未保存(data:image)のものだけドライブへ保存し、URLに置き換える。
  var photoUrls = [];
  items.forEach(function (it, idx) {
    it._photoUrls = savePhotoList_(photosOf_(it, ''), [rec.date, rec.site, rec.machineName, it.name, idx],
      function (slot, p) { photoUrls.push({ index: idx, slot: slot, url: p.url, id: p.id, kind: 'item' }); });
    it._resolvedUrls = savePhotoList_(photosOf_(it, 'resolved'), [rec.date, rec.site, rec.machineName, it.name, idx, '対応後'],
      function (slot, p) { photoUrls.push({ index: idx, slot: slot, url: p.url, id: p.id, kind: 'resolved' }); });
  });

  var counts = { NG: 0, CAUTION: 0, NONE: 0 };
  items.forEach(function (it) {
    if (it.judge === 'NG') counts.NG++;
    else if (it.judge === 'CAUTION') counts.CAUTION++;
    else if (!it.judge) counts.NONE++;
  });

  var row = [rec.id, toDate_(rec.date), ym, rec.site, rec.machineName, rec.unit || '', rec.inspector || '',
    JUDGE_LABEL[rec.status] || '', counts.NG, counts.CAUTION, counts.NONE, rec.note || '',
    rec.createdAt ? new Date(rec.createdAt) : now, now];

  // 既存行があれば上書き（再送・修正に対応）
  row = cells_(row);
  var idx = findRow_(recSh, rec.id);
  if (idx > 0) recSh.getRange(idx, 1, 1, row.length).setValues([row]);
  else recSh.appendRow(row);

  // 明細は一旦削除して入れ直し
  deleteDetail_(detSh, rec.id);
  if (items.length) {
    var detRows = items.map(function (it, i) {
      // 不良・要注意の項目に対応状況を持たせる。
      // 対応完了後に判定を「良」へ変えた項目も、完了の記録として残す
      var needsAction = (it.judge === 'NG' || it.judge === 'CAUTION');
      var state = it.resolved ? '完了' : (needsAction ? '未対応' : '');
      var dosing = dosingInfo_(it);
      return [rec.id, toDate_(rec.date), ym, rec.site, rec.machineName, rec.unit || '', rec.inspector || '',
        i + 1, it.name, JUDGE_LABEL[it.judge] || '未判定', it.value === '' ? '' : it.value,
        it.unit || '', it.note || '', it._photoUrls.join('\n'), now,
        state, it.resolvedAt ? toDate_(it.resolvedAt) : '', it.resolvedBy || '',
        it.resolvedNote || '', it._resolvedUrls.join('\n'),
        it.originalJudge ? (JUDGE_LABEL[it.originalJudge] || '') : '', it.resolvedCause || '',
        dosing.machine, dosing.port, dosing.chemical];
    });
    detSh.getRange(detSh.getLastRow() + 1, 1, detRows.length, DET_HEAD.length).setValues(detRows.map(cells_));
  }

  // 投入機の測定値は専用シートにも工場・投入機・P番号別で保存する。
  deleteDetail_(dosingSh, rec.id);
  var dosingRows = [];
  items.forEach(function (it) {
    var d = dosingInfo_(it);
    if (!d.machine || !d.port) return;
    dosingRows.push([rec.id, toDate_(rec.date), ym, rec.site, d.machine, d.port, d.chemical,
      it.value === '' ? '' : it.value, JUDGE_LABEL[it.judge] || '未判定', it.note || '',
      rec.inspector || '', now]);
  });
  if (dosingRows.length) {
    dosingSh.getRange(dosingSh.getLastRow() + 1, 1, dosingRows.length, DOSING_HEAD.length).setValues(dosingRows.map(cells_));
  }
  if (refresh !== false) refreshDashboard_(ss);
  return { ok: true, id: rec.id, photoUrls: photoUrls, kept: kept, updatedAt: now.toISOString() };
}

/* 投入機の工場別測定項目を列に分けて保存する。
   古い記録は項目名（例：4番 P2 洗剤A 流量測定）から復元する。 */
function dosingInfo_(it) {
  if (it.dosingMachine || it.dosingPort || it.chemical) {
    return { machine: it.dosingMachine || '', port: it.dosingPort || '', chemical: it.chemical || '' };
  }
  var m = String(it.name || '').match(/^(\d+番)\s+(P\d+)\s*(.*?)\s*流量測定$/i);
  return m ? { machine: m[1], port: m[2].toUpperCase(), chemical: String(m[3] || '').trim() }
    : { machine: '', port: '', chemical: '' };
}

function findRow_(sh, id) {
  var last = sh.getLastRow();
  if (last < 2) return -1;
  var ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(id)) return i + 2;
  return -1;
}

/* 指定IDの行を削除する。1行ずつ削除すると非常に遅いため、
   連続している行をブロックにまとめて deleteRows で一括削除する（下のブロックから）。 */
function deleteDetail_(sh, id) {
  var last = sh.getLastRow();
  if (last < 2) return;
  var ids = sh.getRange(2, 1, last - 1, 1).getValues();
  var blocks = [], start = -1;
  for (var i = 0; i <= ids.length; i++) {
    var hit = i < ids.length && String(ids[i][0]) === String(id);
    if (hit && start < 0) start = i;
    if (!hit && start >= 0) { blocks.push([start + 2, i - start]); start = -1; }
  }
  for (var b = blocks.length - 1; b >= 0; b--) sh.deleteRows(blocks[b][0], blocks[b][1]);
}

/* 項目の写真一覧を取り出す（kind: '' = 点検時, 'resolved' = 対応後）。
   以前の1枚だけの形式（photo / photoUrl）にも対応する。 */
function photosOf_(it, kind) {
  var list = kind === 'resolved' ? it.resolvedPhotos : it.photos;
  if (Array.isArray(list)) return list;
  var single = kind === 'resolved'
    ? { photo: it.resolvedPhoto, photoUrl: it.resolvedPhotoUrl }
    : { photo: it.photo, photoUrl: it.photoUrl };
  return (single.photo || single.photoUrl) ? [single] : [];
}
/* 写真一覧のうち未保存のものをドライブへ保存し、URLの配列を返す */
function savePhotoList_(list, nameParts, onSaved) {
  var urls = [];
  list.forEach(function (ph, slot) {
    if (!ph) return;
    if (ph.photo && String(ph.photo).indexOf('data:image') === 0) {
      var p = savePhoto_(ph.photo, nameParts.concat([slot + 1]).join('_'));
      urls.push(p.url);
      onSaved(slot, p);
    } else if (isDriveUrl_(ph.photoUrl)) {
      urls.push(String(ph.photoUrl));
    }
  });
  return urls;
}
/* シートの写真列（改行区切りのURL）を写真一覧に戻す */
function urlsToPhotos_(cell) {
  return String(cell || '').split(/\r?\n/).filter(function (u) { return isDriveUrl_(u.trim()); })
    .map(function (u) { return { photo: '', photoUrl: u.trim() }; });
}

/* ============ 写真の保存先 ============
   保存先はアプリの「設定 → 写真の保存先」で変更できる（フォルダIDはスクリプトプロパティに保存し、コードには書かない）。
   未設定、または指定したフォルダを開けない場合は、マイドライブ直下の「工場点検_写真」に保存する。 */
function photoFolder_() {
  var id = PropertiesService.getScriptProperties().getProperty('PHOTO_FOLDER_ID');
  if (id) {
    try {
      var f = DriveApp.getFolderById(id);
      if (!f.isTrashed()) return f;
    } catch (e) {
      Logger.log('指定された写真の保存先を開けないため、既定のフォルダを使います: ' + e);
    }
  }
  var folders = DriveApp.getFoldersByName(PHOTO_FOLDER);
  return folders.hasNext() ? folders.next() : DriveApp.createFolder(PHOTO_FOLDER);
}

/* フォルダのURL（またはID）からフォルダIDを取り出す */
function folderIdOf_(s) {
  s = String(s || '').trim();
  var m = /\/folders\/([A-Za-z0-9_-]{10,})/.exec(s) || /[?&]id=([A-Za-z0-9_-]{10,})/.exec(s) ||
    /^([A-Za-z0-9_-]{20,})$/.exec(s);
  return m ? m[1] : '';
}

/* 写真の保存先を確認・変更する（オーナーのみ）。
   body.url  … 新しい保存先フォルダのURL（省略時は現在の保存先を返すだけ）
   body.move … true なら、変更前の保存先にある写真を新しい保存先へ移動する。
               一度に移動しきれない場合は left:true を返すので、アプリが続きを繰り返し依頼する。
               移動しても写真のURLは変わらない。 */
function photoFolderAction_(body) {
  var p = PropertiesService.getScriptProperties();
  var cur = photoFolder_();
  if (body.reshare) {
    var rs = resharePhotos_(body.token);
    rs.ok = true;
    rs.name = cur.getName();
    return rs;
  }
  if (body.url) {
    var id = folderIdOf_(body.url);
    if (!id) return { ok: false, error: 'フォルダのURLを読み取れません。Googleドライブでフォルダを開き、アドレスバーのURLを貼り付けてください' };
    var dest;
    try {
      dest = DriveApp.getFolderById(id);
      if (dest.isTrashed()) return { ok: false, error: 'このフォルダはゴミ箱に入っています' };
    } catch (e) {
      return { ok: false, error: 'このフォルダを開けません。スプレッドシートの持ち主のGoogleアカウントで編集できるフォルダを指定してください' };
    }
    if (dest.getId() !== cur.getId()) {
      p.setProperty('PHOTO_FOLDER_PREV', cur.getId());
      p.setProperty('PHOTO_FOLDER_ID', dest.getId());
      cur = dest;
    }
  }
  var out = { ok: true, name: cur.getName(), url: cur.getUrl(), moved: 0, left: false };
  if (body.move) {
    var r = movePrevPhotos_(cur);
    out.moved = r.moved;
    out.left = r.left;
  }
  return out;
}

/* 変更前の保存先にある写真（JPEG）を、現在の保存先へ移動する。40秒で区切り、残りがあれば left:true を返す */
function movePrevPhotos_(dest) {
  var prevId = PropertiesService.getScriptProperties().getProperty('PHOTO_FOLDER_PREV');
  if (!prevId || prevId === dest.getId()) return { moved: 0, left: false };
  var prev;
  try { prev = DriveApp.getFolderById(prevId); } catch (e) { return { moved: 0, left: false }; }
  var start = Date.now(), moved = 0;
  var it = prev.getFilesByType('image/jpeg');
  while (it.hasNext()) {
    if (Date.now() - start > 40000) return { moved: moved, left: true };
    var f = it.next();
    f.moveTo(dest);
    sharePhoto_(f);   // 移動で公開設定が外れることがあるため付け直す
    moved++;
  }
  // 移動中に一覧から漏れたものが無いか確かめる
  return { moved: moved, left: prev.getFilesByType('image/jpeg').hasNext() };
}

/* 写真を「リンクを知っている全員が閲覧可」にする（アプリに写真を表示するために必要）。
   組織の共有ポリシーで設定できない場合は false を返す。 */
function sharePhoto_(file) {
  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    return true;
  } catch (e) {
    Logger.log('共有設定をスキップしました: ' + e);
    return false;
  }
}

/* 現在の保存先にある写真の公開設定を確かめ、外れているものを付け直す（写真がアプリに表示されないときの修復）。
   40秒で区切り、残りがあれば left:true と続きの位置（token）を返す。 */
function resharePhotos_(token) {
  var it;
  try {
    it = token ? DriveApp.continueFileIterator(String(token)) : photoFolder_().getFilesByType('image/jpeg');
  } catch (e) {
    it = photoFolder_().getFilesByType('image/jpeg');
  }
  var start = Date.now(), seen = 0, fixed = 0, failed = 0;
  while (it.hasNext()) {
    if (Date.now() - start > 40000) {
      return { seen: seen, fixed: fixed, failed: failed, left: true, token: it.getContinuationToken() };
    }
    var f = it.next();
    seen++;
    try {
      if (f.getSharingAccess() !== DriveApp.Access.ANYONE_WITH_LINK) {
        if (sharePhoto_(f)) fixed++; else failed++;
      }
    } catch (e) {
      failed++;
    }
  }
  return { seen: seen, fixed: fixed, failed: failed, left: false, token: '' };
}

function savePhoto_(dataUrl, name) {
  var parts = dataUrl.split(',');
  var bytes = Utilities.base64Decode(parts[1]);
  var blob = Utilities.newBlob(bytes, 'image/jpeg', name.replace(/[\\/:*?"<>|]/g, '_') + '.jpg');
  var file = photoFolder_().createFile(blob);
  // リンクを知っている人が閲覧できるようにする（写真を共有するため）。
  // 組織の共有ポリシーで設定できない場合も、写真の保存自体は成功させる
  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (e) {
    Logger.log('共有設定をスキップしました: ' + e);
  }
  var id = file.getId();
  return { id: id, url: 'https://drive.google.com/file/d/' + id + '/view' };
}

/* ============ 送信（シート → アプリ） ============ */
function doGet(e) {
  var p = (e && e.parameter) || {};
  try {
    if (p.action === 'ping') {
      // スプレッドシート名は、鍵を持つ端末にだけ返す
      return json_({ ok: true, sheetName: canView_(p.key) ? SpreadsheetApp.getActiveSpreadsheet().getName() : '' });
    }
    if (p.action === 'list') {
      if (!canView_(p.key)) return json_(DENIED);
      return json_({ ok: true, records: listRecords_(p.ym), repairs: listRepairs_(p.ym), master: readTargetMaster_() });
    }
    return json_({ ok: false, error: '不明なアクションです' });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

function listRecords_(ym) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var recSh = getSheet_(ss, SH_REC, REC_HEAD);
  var detSh = getSheet_(ss, SH_DET, DET_HEAD);
  if (recSh.getLastRow() < 2) return [];

  var recs = recSh.getRange(2, 1, recSh.getLastRow() - 1, REC_HEAD.length).getValues();
  var dets = detSh.getLastRow() > 1
    ? detSh.getRange(2, 1, detSh.getLastRow() - 1, DET_HEAD.length).getValues() : [];

  // 機械名→機械ID（アプリで追加した機械も正しく対応付けるため、点検対象マスタを優先する）
  var machineIdByName = {};
  readTargetMaster_().machines.forEach(function (m) { machineIdByName[m.name] = m.id; });

  var byId = {};
  dets.forEach(function (d) {
    if (ym && ymOf_(d[1]) !== ym) return;   // 点検日から年月を判定する
    (byId[d[0]] = byId[d[0]] || []).push({
      no: Number(d[7]) || 0,
      // 「備考」「点検済み」はアプリ側で特別に扱う項目なので目印を復元する
      isNote: d[8] === '備考', isCompletion: d[8] === '点検済み',
      name: d[8], type: d[11] ? 'num' : 'judge', unit: d[11] || '',
      judge: labelToKey_(d[9]), value: d[10] === '' ? '' : String(d[10]),
      note: d[12] || '', photos: urlsToPhotos_(d[13]),
      resolved: d[15] === '完了',
      resolvedAt: d[16] ? fmtDate_(d[16]) : '',
      resolvedBy: d[17] || '',
      resolvedNote: d[18] || '',
      resolvedPhotos: urlsToPhotos_(d[19]),
      originalJudge: labelToKey_(d[20]),
      resolvedCause: d[21] || '',
      dosingMachine: d[22] || '', dosingPort: d[23] || '', chemical: d[24] || ''
    });
  });

  return recs.filter(function (r) { return !ym || ymOf_(r[1]) === ym; }).map(function (r) {
    return {
      id: String(r[0]),
      date: fmtDate_(r[1]),
      site: r[3], machineId: machineIdByName[r[4]] || machineIdOf_(r[4]), machineName: r[4],
      unit: r[5], inspector: r[6],
      status: labelToKey_(r[7]),
      items: (byId[r[0]] || []).sort(function (a, b) { return a.no - b.no; }),
      note: r[11],
      createdAt: r[12] ? new Date(r[12]).toISOString() : '',
      updatedAt: r[13] ? new Date(r[13]).toISOString() : ''
    };
  });
}

/* 点検対象マスタ（工場・機械・対象の組み合わせ）を読み出す。共有された人のアプリで使う */
function readTargetMaster_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SH_TARGET);
  var out = { sites: [], machines: [], targets: {} };
  if (!sh || sh.getLastRow() < 2) return out;
  var rows = sh.getRange(2, 1, sh.getLastRow() - 1, TARGET_HEAD.length).getValues();
  var seenS = {}, seenM = {};
  rows.forEach(function (r) {
    var sid = String(r[0] || ''), mid = String(r[2] || '');
    if (!sid || !mid) return;
    if (!seenS[sid]) { seenS[sid] = true; out.sites.push({ id: sid, name: String(r[1] || '') }); }
    if (!seenM[mid]) { seenM[mid] = true; out.machines.push({ id: mid, name: String(r[3] || '') }); }
    if (r[4] === true || String(r[4]).toUpperCase() === 'TRUE' || r[4] === 1) {
      (out.targets[sid] = out.targets[sid] || []).push(mid);
    }
  });
  return out;
}

/* 要対応の操作（対応完了・未対応に戻す）だけを反映する。共有された人も実行できる。
   点検記録のほかの内容（判定・所見・測定値など）は変更しない。 */
function resolveItems_(body) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var recSh = getSheet_(ss, SH_REC, REC_HEAD);
  var detSh = getSheet_(ss, SH_DET, DET_HEAD);
  var rid = String(body.recordId || '');
  var recRow = findRow_(recSh, rid);
  if (recRow < 0) return { ok: false, error: '対象の点検記録がスプレッドシートにありません' };
  var recInfo = recSh.getRange(recRow, 1, 1, REC_HEAD.length).getValues()[0];
  var last = detSh.getLastRow();
  var rows = last > 1 ? detSh.getRange(2, 1, last - 1, DET_HEAD.length).getValues() : [];
  var now = new Date();
  var photoUrls = [];
  var applied = 0;

  (body.items || []).forEach(function (it) {
    var rowIdx = -1;
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i][0]) === rid && Number(rows[i][7]) === Number(it.no) && String(rows[i][8]) === String(it.name)) {
        rowIdx = i; break;
      }
    }
    if (rowIdx < 0) return;
    var row = rows[rowIdx];
    if (it.resolved) {
      var urls = savePhotoList_(photosOf_(it, 'resolved'),
        [fmtDate_(recInfo[1]), recInfo[3], recInfo[4], it.name, Number(it.no) - 1, '対応後'],
        function (slot, p) { photoUrls.push({ index: it.index, slot: slot, url: p.url, id: p.id, kind: 'resolved' }); });
      if (!row[20]) row[20] = row[9];            // 当初判定（最初の判定を残す）
      row[9] = '良';                              // 対応完了で判定は「良」
      row[15] = '完了';
      row[16] = it.resolvedAt ? toDate_(it.resolvedAt) : now;
      row[17] = it.resolvedBy || '';
      row[18] = it.resolvedNote || '';
      row[19] = urls.join('\n');
      row[21] = it.resolvedCause || '';
    } else {
      var back = row[20] ? String(row[20]) : String(row[9]);   // 当初判定に戻す
      row[9] = back;
      row[15] = (back === '不良' || back === '要注意') ? '未対応' : '';
      row[16] = ''; row[17] = ''; row[18] = ''; row[19] = ''; row[20] = ''; row[21] = '';
    }
    row[14] = now;
    detSh.getRange(rowIdx + 2, 1, 1, DET_HEAD.length).setValues([cells_(row)]);
    applied++;
  });
  if (!applied) return { ok: false, error: '対象の点検項目がスプレッドシートで見つかりません' };

  // 点検記録の総合判定・件数・更新日時を明細から計算し直す
  var judges = rows.filter(function (r) { return String(r[0]) === rid; }).map(function (r) { return String(r[9]); });
  var countOf = function (label) { return judges.filter(function (j) { return j === label; }).length; };
  recInfo[7] = countOf('不良') ? '不良' : countOf('要注意') ? '要注意' : countOf('良') ? '良' : '対象外';
  recInfo[8] = countOf('不良');
  recInfo[9] = countOf('要注意');
  recInfo[10] = countOf('未判定');
  recInfo[13] = now;
  recSh.getRange(recRow, 1, 1, REC_HEAD.length).setValues([cells_(recInfo)]);
  refreshDashboard_(ss);
  return { ok: true, photoUrls: photoUrls, updatedAt: now.toISOString() };
}

/* ============ 修理記録 ============
   1件の修理を「修理記録」シートの1行として保存する。写真は点検と同じフォルダへ保存する。 */
function repairSheet_(ss) {
  var isNew = !ss.getSheetByName(SH_REPAIR);
  var sh = getSheet_(ss, SH_REPAIR, REPAIR_HEAD);
  if (isNew) {
    safe_(function () { sh.setFrozenRows(1); });
    // 状態の色分け（完了＝緑 / 経過観察＝黄 / 未完了＝赤）
    safe_(function () {
      var st = sh.getRange('M2:M10000');
      sh.setConditionalFormatRules([
        rule_(st, '完了', C_OK, true), rule_(st, '経過観察', C_CA, true), rule_(st, '未完了', C_NG, true)
      ]);
    });
  }
  return sh;
}

var NOT_YOURS = { ok: false, denied: true, error: 'ほかの人が登録した修理記録は変更・削除できません' };
/* 端末IDはそのまま保存せず、元に戻せない値（SHA-256）にして保存する。
   一覧で全員に見えても、なりすまして他人の記録を変更することはできない。 */
function deviceHash_(deviceId) {
  var id = String(deviceId || '');
  if (!/^[A-Za-z0-9]{20,128}$/.test(id)) return '';
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, id, Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}
/* 共有リンクの人は、自分の端末で登録した修理記録だけ変更・削除できる（オーナーはすべて可） */
function repairOwnerCheck_(sh, idx, isOwner, deviceId) {
  if (isOwner || idx < 0) return true;
  var hash = deviceHash_(deviceId);
  return !!hash && String(sh.getRange(idx, 20).getValue() || '') === hash;
}

function saveRepair_(rep, isOwner, deviceId) {
  if (!rep || !rep.id) return { ok: false, error: '修理記録の内容がありません' };
  if (!/^[A-Za-z0-9-]{8,64}$/.test(String(rep.id))) return { ok: false, error: '修理記録のIDが不正です' };
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = repairSheet_(ss);
  var idx = findRow_(sh, rep.id);
  if (!repairOwnerCheck_(sh, idx, isOwner, deviceId)) return NOT_YOURS;
  // 登録した端末は最初に登録したときのものを残す（オーナーが他人の記録を直しても変わらない）
  var regDevice = idx > 0 ? String(sh.getRange(idx, 20).getValue() || '') : deviceHash_(deviceId);
  var now = new Date();
  var photoUrls = [];
  var urls = savePhotoList_(photosOf_(rep, ''), [rep.date, rep.site, rep.machineName, '修理', rep.part || ''],
    function (slot, p) { photoUrls.push({ slot: slot, url: p.url, id: p.id }); });
  var row = [rep.id, toDate_(rep.date), String(rep.date || '').slice(0, 7), rep.site || '', rep.machineName || '',
    rep.unit || '', rep.repairer || '', rep.part || '', rep.symptom || '', rep.cause || '', rep.work || '',
    rep.parts || '', REPAIR_STATUS[rep.status] || '', urls.join('\n'), rep.note || '',
    rep.createdAt ? new Date(rep.createdAt) : now, now, rep.siteId || '', rep.machineId || '', regDevice];
  row = cells_(row);
  if (idx > 0) sh.getRange(idx, 1, 1, row.length).setValues([row]);
  else sh.appendRow(row);
  return { ok: true, id: rep.id, photoUrls: photoUrls, updatedAt: now.toISOString(), deviceHash: regDevice };
}

function deleteRepair_(id, isOwner, deviceId) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SH_REPAIR);
  if (!sh) return { ok: true };
  if (!repairOwnerCheck_(sh, findRow_(sh, id), isOwner, deviceId)) return NOT_YOURS;
  deleteDetail_(sh, id);
  return { ok: true };
}

function listRepairs_(ym) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SH_REPAIR);
  if (!sh || sh.getLastRow() < 2) return [];
  var statusKey = {};
  for (var k in REPAIR_STATUS) statusKey[REPAIR_STATUS[k]] = k;
  return sh.getRange(2, 1, sh.getLastRow() - 1, REPAIR_HEAD.length).getValues()
    .filter(function (r) { return r[0] && (!ym || ymOf_(r[1]) === ym); })
    .map(function (r) {
      return {
        id: String(r[0]), date: fmtDate_(r[1]), site: r[3], machineName: r[4], unit: r[5],
        repairer: r[6], part: r[7], symptom: r[8], cause: r[9], work: r[10], parts: r[11],
        status: statusKey[r[12]] || '', photos: urlsToPhotos_(r[13]), note: r[14],
        createdAt: r[15] ? new Date(r[15]).toISOString() : '',
        updatedAt: r[16] ? new Date(r[16]).toISOString() : '',
        siteId: String(r[17] || ''), machineId: String(r[18] || '') || machineIdOf_(r[4]),
        deviceHash: String(r[19] || '')
      };
    });
}

function labelToKey_(label) {
  for (var k in JUDGE_LABEL) if (JUDGE_LABEL[k] === label) return k;
  return '';
}
function fmtDate_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'JST', 'yyyy-MM-dd');
  return String(v).slice(0, 10);
}
/* 年月欄の読み取り。スプレッドシートが日付に自動変換した場合にも対応する */
function ymOf_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'JST', 'yyyy-MM');
  return String(v).slice(0, 7);
}
/* 'YYYY-MM-DD' を日付データに変換する（文字列のまま入れると期間の絞り込みが効かないため） */
function toDate_(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : s;
}
var MACHINE_IDS = ['回収乾燥機', '静止立体乾燥機', 'ドライ機', '水洗機', 'トンネルフィニッシャー',
  '立体自動包装機', '平包装機', '立体手動包装機', 'シーツローラー', 'カッタープレス機',
  '三ツ山プレス機', 'ズボンプレス機', '万能プレス機', '綿プレス機', '人体', 'パフ台', '平台',
  'ボイラー', 'コンプレッサー', '投入機', '軟水器', 'その他'];
function machineIdOf_(name) {
  var i = MACHINE_IDS.indexOf(name);
  return i < 0 ? 'm22' : 'm' + ('0' + (i + 1)).slice(-2);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
