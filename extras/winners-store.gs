/**
 * LED Lucky Draw: ชีตส่วนตัวสำหรับเก็บผู้ชนะและของรางวัล
 * วางในชีตใหม่ (ส่วนขยาย → Apps Script) แล้ว Deploy เป็น Web app: Execute as = Me, Who has access = Anyone
 * ตัวชีตไม่ต้องแชร์ให้ใคร: ทุกคำขอต้องมี KEY ตรงกับ STORE_KEY ของ server
 */
const KEY = "__KEY__";
const WINNER_COLS = ["at", "prize_id", "prize_name", "participant_id", "name", "team"];
const PRIZE_COLS = ["prize_id", "prize_name", "prize_image_url", "qty", "active"];
const FIRST_PRIZES = [];

function doGet() {
  return out_({ ok: true });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const body = JSON.parse(e.postData.contents);
    if (KEY.length < 20 || body.key !== KEY) return out_({ ok: false, error: "wrong key" });
    lock.waitLock(15000);
    if (body.action === "read") {
      return out_({ ok: true, winners: rows_("Winners", WINNER_COLS), prizes: rows_("Prizes", PRIZE_COLS, FIRST_PRIZES) });
    }
    if (body.action === "save_winners") {
      write_(tab_("Winners", WINNER_COLS), WINNER_COLS, body.rows);
      return out_({ ok: true });
    }
    if (body.action === "add_prize") {
      const prizes = rows_("Prizes", PRIZE_COLS, FIRST_PRIZES);
      const row = body.row || {};
      if (!row.prize_id) row.prize_id = Math.max.apply(null, [0].concat(prizes.map((p) => Number(p.prize_id) || 0))) + 1;
      if (prizes.some((p) => p.prize_id === String(row.prize_id))) return out_({ ok: false, error: "duplicate prize_id" });
      write_(tab_("Prizes", PRIZE_COLS), PRIZE_COLS, prizes.concat([row]));
      return out_({ ok: true });
    }
    return out_({ ok: false, error: "unknown action" });
  } catch (err) {
    return out_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function tab_(name, cols, first) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, cols.length).setValues([cols]);
    sh.setFrozenRows(1);
    if (first && first.length) write_(sh, cols, first);
  }
  return sh;
}

function rows_(name, cols, first) {
  const sh = tab_(name, cols, first);
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh
    .getRange(2, 1, n, cols.length)
    .getDisplayValues()
    .filter((r) => r.some(String))
    .map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i]])));
}

// เขียนของใหม่ทับก่อน แล้วค่อยล้างแถวที่เหลือ: ไม่มีช่วงที่ชีตว่าง
function write_(sh, cols, rows) {
  const old = sh.getLastRow() - 1;
  if (rows.length) {
    sh.getRange(2, 1, rows.length, cols.length)
      .setNumberFormat("@") // ข้อความล้วน: 001 ไม่กลายเป็น 1
      .setValues(rows.map((r) => cols.map((c) => String(r[c] === undefined || r[c] === null ? "" : r[c]))));
  }
  if (old > rows.length) sh.getRange(2 + rows.length, 1, old - rows.length, cols.length).clearContent();
}
