/**
 * Ridgeway Mileage: backend (Google Apps Script web app).
 *
 * Writes odometer readings straight into each driver's sheet in the "Mileage Logs" folder.
 * It only ever types into the Date, In Odometer and Out Odometer columns. The sheet's own
 * formulas keep working out Business KM and Personal KM.
 *
 * Deploy as: Execute as Me, Who has access: Anyone.
 * The page lives on GitHub Pages (APP_URL) and talks to this script with POST requests.
 * Every request needs the crew code, kept in the script property CREW_CODE
 * (Project Settings > Script properties). It is never written in this file.
 */
var FOLDER_ID = '1-VqanIE8QAw0ktQlDwBiZiEMj6vwBY7-'; /* the "Mileage Logs" folder */
var TZ = 'America/Vancouver';
var WINDOW_DAYS = 14;   /* how far back the app asks about missed days */
var MAX_ODO = 1999999;
var FILE_RE = /^Mileage\s+Lo[gt]\s*-\s*(.+?)\s+(\d{4})$/i; /* "Mileage Log - Matt 2026" */
var APP_URL = 'https://mlieuwen-code.github.io/ridgeway-mileage/';
var MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

/** The old Google link now just points people at the new app. */
function doGet(e) {
  var d = e && e.parameter && e.parameter.driver ? String(e.parameter.driver).replace(/[^A-Za-z .'-]/g, '') : '';
  var url = APP_URL + (d ? '?driver=' + encodeURIComponent(d) : '');
  var h = '<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>' +
    'body{margin:0;background:#0E2A3B;color:#fff;font:18px/1.4 system-ui,-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:20px;box-sizing:border-box;text-align:center}' +
    'a{display:inline-block;margin-top:18px;background:#2289BB;color:#fff;text-decoration:none;font-weight:700;border-radius:14px;padding:16px 22px}</style></head><body><div>' +
    '<div style="font-weight:700;font-size:22px">Ridgeway Mileage has moved</div><div style="opacity:.8;margin-top:6px">Open the new app and add it to your home screen.</div>' +
    '<a target="_top" href="' + url + '">Open Ridgeway Mileage</a></div></body></html>';
  return HtmlService.createHtmlOutput(h).setTitle('Ridgeway Mileage');
}

function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function norm_(s) { return String(s || '').toLowerCase().replace(/\s+/g, ''); }

/** 8 wrong codes in a row locks everyone out for 15 minutes. */
function checkCode_(c) {
  var cache = CacheService.getScriptCache();
  if (cache.get('lock')) return 'locked';
  var want = norm_(PropertiesService.getScriptProperties().getProperty('CREW_CODE'));
  if (want && norm_(c) === want) return 'ok';
  var n = Number(cache.get('bad') || 0) + 1;
  cache.put('bad', String(n), 900);
  if (n >= 8) cache.put('lock', '1', 900);
  return 'code';
}

function doPost(e) {
  var b;
  try { b = JSON.parse(e.postData.contents); } catch (x) { return json_({ error: 'Bad request.' }); }
  var c = checkCode_(b.code);
  if (c !== 'ok') return json_({ error: c, codeError: true });
  var a = b.action;
  if (a === 'drivers') return json_(drivers_());
  if (a === 'state') return json_(stateOf_(String(b.driver || '')));
  if (a === 'save') return json_(save_(String(b.driver || ''), b.date, b.in, b.out));
  if (a === 'skip') return json_(skip_(String(b.driver || ''), b.dates || []));
  return json_({ error: 'Unknown request.' });
}

/* ---------- small helpers (no Google services, so they can be tested on their own) ---------- */

function pad_(n) { return (n < 10 ? '0' : '') + n; }
function iso_(y, m, d) { return y + '-' + pad_(m) + '-' + pad_(d); }
function utc_(iso) { var p = String(iso).split('-'); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])); }
function addDays_(iso, n) {
  var d = utc_(iso); d.setUTCDate(d.getUTCDate() + n);
  return iso_(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}
function isWeekday_(iso) { var w = utc_(iso).getUTCDay(); return w >= 1 && w <= 5; }
function isIso_(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s)) && !isNaN(utc_(s).getTime()); }
function isDate_(v) { return Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v.getTime()); }

/** An odometer reading: a whole number above 0, or null. */
function odo_(v) {
  if (typeof v === 'string') { var s = v.replace(/[,\s]/g, ''); if (!/^\d+$/.test(s)) return null; v = Number(s); }
  if (typeof v !== 'number' || !isFinite(v)) return null;
  v = Math.round(v);
  return v > 0 && v <= MAX_ODO ? v : null;
}
/** A km figure from the sheet: 0 or more, or null. */
function km_(v) { return typeof v === 'number' && isFinite(v) && v >= 0 && v < 100000 ? Math.round(v) : null; }

/** Dates typed as text, such as "Sept 17" or "September 17, 2026". */
function textDate_(s, year) {
  s = String(s).trim();
  var m = /^([A-Za-z]{3})[A-Za-z]*\.?\s+(\d{1,2})(?:\s*,?\s*(\d{4}))?$/.exec(s);
  if (m && MONTHS[m[1].toLowerCase()]) return iso_(m[3] ? +m[3] : year, MONTHS[m[1].toLowerCase()], +m[2]);
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) return iso_(+m[1], +m[2], +m[3]);
  return '';
}

/** Turns the sheet's cells into a list of day rows. */
function parseLog_(values, formulas, fmtDate, year) {
  var header = -1, i, j;
  for (i = 0; i < Math.min(values.length, 25); i++) {
    if (String(values[i][0]).trim().toLowerCase() === 'date') { header = i; break; }
  }
  if (header < 0) return null;
  var totals = { business: null, personal: null };
  for (i = 0; i < header; i++) {
    for (j = 0; j < values[i].length; j++) {
      var t = String(values[i][j]).trim().toLowerCase();
      if (t === 'total business km') totals.business = km_(values[i + 1][j]);
      if (t === 'total personal km') totals.personal = km_(values[i + 1][j]);
    }
  }
  var rows = [];
  for (i = header + 1; i < values.length; i++) {
    var v = values[i], a = v[0], date = '';
    if (isDate_(a)) date = fmtDate(a);
    else if (typeof a === 'string' && a.trim()) date = textDate_(a, year);
    rows.push({
      row: i + 1, date: date, in: odo_(v[1]), out: odo_(v[2]), bus: km_(v[3]), per: km_(v[4]),
      fD: !!formulas[i][3], fE: !!formulas[i][4],
      free: a === '' && v[1] === '' && v[2] === '',
      emptyBC: v[1] === '' && v[2] === ''
    });
  }
  return { headerRow: header + 1, rows: rows, totals: totals, lastRow: values.length };
}

/**
 * Around New Year the last days are in last year's sheet. Those rows are read too (old: true), so catching up,
 * "lower than the last reading" and the last reading itself still work. They are never written to from here.
 */
function withLastYear_(ctx, driver, log, date) {
  var y = +String(addDays_(date, -WINDOW_DAYS - 7)).slice(0, 4), prev = null;
  (files_()[String(driver)] || []).forEach(function (f) { if (f.year < ctx.file.year && f.year >= y && !prev) prev = f; });
  if (!prev || !log) return log;
  var old = read_(openFile_(prev));
  if (!old) return log;
  return { headerRow: log.headerRow, lastRow: log.lastRow, totals: log.totals, rows: log.rows.concat(old.rows.map(function (r) { r.old = true; return r; })) };
}

/** Rows that have a date, oldest first. */
function days_(log) {
  return log.rows.filter(function (r) { return r.date; })
    .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.row - b.row; });
}
function byDate_(log) { var m = {}; days_(log).forEach(function (r) { if (!m[r.date]) m[r.date] = r; }); return m; }

/** Latest reading before a date, and earliest reading after it. */
function around_(log, date) {
  var before = null, after = null;
  days_(log).forEach(function (r) {
    if (r.date < date) { if (r.in != null) before = r.in; if (r.out != null) before = r.out; }
    else if (r.date > date && after == null) { after = r.in != null ? r.in : r.out; }
  });
  return { before: before, after: after };
}

/** Everything the page needs to draw itself. */
function buildState_(log, today, skips) {
  var all = days_(log), map = byDate_(log), skip = {};
  (skips || []).forEach(function (d) { skip[d] = 1; });
  var first = null;
  var prevOut = null, last = null, lastDate = null, recent = [], sumB = 0, sumP = 0;
  all.forEach(function (r) {
    if (r.date > today || (r.in == null && r.out == null)) return;
    if (!first) first = r.date;
    var bus = r.bus, per = r.per;
    /* only fill in the math ourselves where the sheet has typed numbers instead of formulas */
    if (bus == null && !r.fD && r.in != null && r.out != null) bus = r.out - r.in;
    if (per == null && !r.fE && r.in != null && prevOut != null) per = r.in - prevOut;
    if (!r.old) { sumB += bus || 0; sumP += per || 0; }
    recent.push({ date: r.date, in: r.in, out: r.out, business: bus, personal: per });
    if (r.in != null) last = r.in;
    if (r.out != null) { last = r.out; prevOut = r.out; }
    lastDate = r.date;
  });
  var missed = [];
  for (var n = WINDOW_DAYS; n >= 1; n--) {
    var d = addDays_(today, -n), r = map[d];
    if (skip[d]) continue;
    if (r) {
      if (r.in != null && r.out == null) missed.push({ date: d, in: r.in, out: null });
      else if (r.out == null && first && d > first) missed.push({ date: d, in: null, out: null });
    } else if (first && d > first && isWeekday_(d)) {
      missed.push({ date: d, in: null, out: null });
    }
  }
  var t = map[today] || {}, ar = around_(log, today);
  var tr = recent.length && recent[recent.length - 1].date === today ? recent[recent.length - 1] : {};
  return {
    ok: true, today: today,
    todayIn: t.in == null ? null : t.in, todayOut: t.out == null ? null : t.out,
    todayBusiness: tr.business == null ? null : tr.business, todayPersonal: tr.personal == null ? null : tr.personal,
    before: ar.before, lastReading: last, lastDate: lastDate,
    missed: missed, recent: recent.slice(-7).reverse(),
    totals: {
      business: log.totals.business == null ? sumB : log.totals.business,
      personal: log.totals.personal == null ? sumP : log.totals.personal
    }
  };
}

/** Checks a day's readings against the rest of the log. Returns an error message or ''. */
function check_(log, date, newIn, newOut) {
  function f(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  if (newIn != null && newOut != null && newOut < newIn) return 'The end reading (' + f(newOut) + ') is lower than the start (' + f(newIn) + '). Check the numbers.';
  var ar = around_(log, date), lo = newIn != null ? newIn : newOut, hi = newOut != null ? newOut : newIn;
  if (ar.before != null && lo != null && lo < ar.before) return f(lo) + ' is lower than the reading before it (' + f(ar.before) + '). Check the number.';
  if (ar.after != null && hi != null && hi > ar.after) return f(hi) + ' is higher than a later reading already saved (' + f(ar.after) + '). Check the number.';
  return '';
}

/* ---------- Google Drive and Sheets ---------- */

function today_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }

/** Driver name -> [{ id, year, title }], newest year first, from the sheets in the Mileage Logs folder. */
function files_() {
  var cache = CacheService.getScriptCache(), hit = cache.get('files2');
  if (hit) { try { return JSON.parse(hit); } catch (e) {} }
  var out = {}, it = DriveApp.getFolderById(FOLDER_ID).getFilesByType(MimeType.GOOGLE_SHEETS);
  while (it.hasNext()) {
    var f = it.next(), m = FILE_RE.exec(f.getName().trim());
    if (!m || /^master$/i.test(m[1])) continue;
    (out[m[1]] = out[m[1]] || []).push({ id: f.getId(), year: +m[2], title: f.getName() });
  }
  Object.keys(out).forEach(function (k) { out[k].sort(function (a, b) { return b.year - a.year; }); });
  cache.put('files2', JSON.stringify(out), 600);
  return out;
}

/**
 * The sheet a day belongs in: the one named for its year. With no sheet for that year yet, the newest older one
 * (so January keeps going in last year's sheet until the new one is made).
 */
function pickFile_(list, date) {
  var y = +String(date).slice(0, 4), i;
  for (i = 0; i < list.length; i++) if (list[i].year <= y) return list[i];
  return list[list.length - 1];
}
function open_(driver, date) {
  var list = files_()[String(driver)];
  if (!list || !list.length) return null;
  return openFile_(pickFile_(list, date || today_()));
}
function openFile_(f) {
  var ss = SpreadsheetApp.openById(f.id), sheet = ss.getSheets()[0];
  return { ss: ss, sheet: sheet, file: f, tz: ss.getSpreadsheetTimeZone() || TZ };
}

function read_(ctx) {
  var sh = ctx.sheet, n = Math.max(sh.getLastRow(), 1);
  var rg = sh.getRange(1, 1, n, 5);
  return parseLog_(rg.getValues(), rg.getFormulas(), function (d) { return Utilities.formatDate(d, ctx.tz, 'yyyy-MM-dd'); }, ctx.file.year);
}

function skips_(driver, add) {
  var p = PropertiesService.getScriptProperties(), key = 'skip:' + driver, list = [];
  try { list = JSON.parse(p.getProperty(key) || '[]'); } catch (e) {}
  var cut = addDays_(today_(), -WINDOW_DAYS - 7);
  if (add && add.length) {
    list = list.concat(add).filter(function (d, i, a) { return d >= cut && a.indexOf(d) === i; });
    p.setProperty(key, JSON.stringify(list));
  }
  return list;
}

function state_(ctx, driver, log) {
  var s = buildState_(withLastYear_(ctx, driver, log || read_(ctx), today_()), today_(), skips_(driver));
  s.driver = driver; s.sheetName = ctx.file.title; s.sheetUrl = ctx.ss.getUrl();
  return s;
}

/** Makes a row for a day that has none yet. Returns the row number. */
function placeRow_(ctx, log, date) {
  var sh = ctx.sheet, all = days_(log), later = null, lastDated = log.headerRow, i;
  for (i = 0; i < all.length; i++) {
    if (all[i].date > date) { later = all[i]; break; }
    lastDated = Math.max(lastDated, all[i].row);
  }
  var when = Utilities.parseDate(date + ' 00:00', ctx.tz, 'yyyy-MM-dd HH:mm');
  var F = SpreadsheetApp.CopyPasteType.PASTE_FORMULA, FMT = SpreadsheetApp.CopyPasteType.PASTE_FORMAT;
  var row, src;
  if (later) {
    /* a day in the middle of the log: open a row for it and keep the formulas chained */
    row = later.row;
    sh.insertRowBefore(row);
    src = row - 1 > log.headerRow ? row - 1 : row + 1;
    sh.getRange(src, 1, 1, 5).copyTo(sh.getRange(row, 1, 1, 5), FMT, false);
    sh.getRange(row, 1, 1, 5).clearContent();
    if (sh.getRange(src, 4).getFormula()) sh.getRange(src, 4).copyTo(sh.getRange(row, 4), F, false);
    if (sh.getRange(src, 5).getFormula()) {
      sh.getRange(src, 5).copyTo(sh.getRange(row, 5), F, false);
      sh.getRange(row, 5).copyTo(sh.getRange(row + 1, 5), F, false);
    }
  } else {
    /* a day after everything in the log: use the next empty row */
    row = lastDated + 1;
    while (row <= log.lastRow && !log.rows[row - log.headerRow - 1].free) row++;
    src = row - 1;
    if (src > log.headerRow) {
      sh.getRange(src, 1).copyTo(sh.getRange(row, 1), FMT, false);
      if (!sh.getRange(row, 4).getFormula() && sh.getRange(src, 4).getFormula()) sh.getRange(src, 4).copyTo(sh.getRange(row, 4), F, false);
      if (!sh.getRange(row, 5).getFormula() && sh.getRange(src, 5).getFormula()) sh.getRange(src, 5).copyTo(sh.getRange(row, 5), F, false);
    }
  }
  var cell = sh.getRange(row, 1);
  cell.setValue(when);
  if (!/[dy]/i.test(cell.getNumberFormat())) cell.setNumberFormat('mmmm d, yyyy');
  return row;
}

/** Takes an empty day row out of the sheet and re-links the Personal KM formula under it. */
function dropRow_(sh, log, r) {
  if (!r.emptyBC || r.row - 1 <= log.headerRow || r.row >= log.lastRow) return false;
  var chained = !!sh.getRange(r.row + 1, 5).getFormula();
  sh.deleteRow(r.row);
  if (chained && sh.getRange(r.row - 1, 5).getFormula()) {
    sh.getRange(r.row - 1, 5).copyTo(sh.getRange(r.row, 5), SpreadsheetApp.CopyPasteType.PASTE_FORMULA, false);
  }
  return true;
}

/**
 * Empty day rows in the middle of the log that are too old to catch up on come out, the same as
 * skipped days. Left in, they stop the sheet from working out Personal KM for the next day.
 */
function tidy_(ctx, today) {
  var log = read_(ctx), cut = addDays_(today, -WINDOW_DAYS), first = null;
  var all = days_(log);
  all.forEach(function (r) { if (!first && (r.in != null || r.out != null)) first = r.date; });
  if (!first) return;
  all.filter(function (r) { return r.date < cut && r.date > first && r.in == null && r.out == null && r.emptyBC; })
    .sort(function (a, b) { return b.row - a.row; })
    .forEach(function (r) { dropRow_(ctx.sheet, log, r); });
  SpreadsheetApp.flush();
}

/** For sheets where Business KM / Personal KM are typed numbers instead of formulas. */
function fillPlain_(ctx, log, date) {
  var all = days_(log), prevOut = null, done = 0;
  for (var i = 0; i < all.length && done < 2; i++) {
    var r = all[i];
    if (r.date >= date && (r.in != null || r.out != null)) {
      if (!r.fD && r.in != null && r.out != null) ctx.sheet.getRange(r.row, 4).setValue(r.out - r.in);
      if (!r.fE && r.in != null && prevOut != null) ctx.sheet.getRange(r.row, 5).setValue(r.in - prevOut);
      done++;
    }
    if (r.out != null) prevOut = r.out;
  }
}

/* ---------- what the page calls ---------- */

function drivers_() {
  try {
    return { ok: true, drivers: Object.keys(files_()).sort() };
  } catch (e) { return { error: 'Could not open the Mileage Logs folder. ' + (e && e.message || e) }; }
}

function stateOf_(driver) {
  try {
    var ctx = open_(driver);
    if (!ctx) return { error: 'No mileage sheet found for ' + driver + '.' };
    var log = read_(ctx);
    if (!log) return { error: 'The sheet for ' + driver + ' does not have a Date column.' };
    return state_(ctx, driver, log);
  } catch (e) { return { error: 'Could not open the sheet. ' + (e && e.message || e) }; }
}

/** The sheet that already has this day, or the one for its year. */
function dayCtx_(driver, date) {
  var ctx = open_(driver, date), list = files_()[String(driver)] || [];
  if (!ctx || list.length < 2 || !/-(01|12)-/.test(date)) return ctx;
  var log = read_(ctx); if (log && byDate_(log)[date]) return ctx;
  for (var i = 0; i < list.length; i++) {
    if (list[i].id === ctx.file.id || Math.abs(list[i].year - +date.slice(0, 4)) > 1) continue;
    var c2 = openFile_(list[i]), l2 = read_(c2);
    if (l2 && byDate_(l2)[date]) return c2;
  }
  return ctx;
}
/** This log plus the neighbouring year's rows, only for checking a reading against the ones around it. */
function allYears_(driver, ctx, log) {
  var rows = log.rows;
  (files_()[String(driver)] || []).forEach(function (f) {
    if (f.id === ctx.file.id || Math.abs(f.year - ctx.file.year) > 1) return;
    var o = read_(openFile_(f)); if (o) rows = rows.concat(o.rows);
  });
  return { rows: rows };
}

/** Saves a day's start and/or end reading. Pass null for the one you are not changing. */
function save_(driver, date, inVal, outVal) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    if (!isIso_(date)) return { error: 'That day is outside what this app can change. Fix it in the sheet.' };
    var ctx = dayCtx_(driver, date);
    if (!ctx) return { error: 'No mileage sheet found for ' + driver + '.' };
    var log = read_(ctx), today = today_();
    if (!log) return { error: 'The sheet for ' + driver + ' does not have a Date column.' };
    if (!isIso_(date) || date > today || date < addDays_(today, -WINDOW_DAYS - 7)) return { error: 'That day is outside what this app can change. Fix it in the sheet.' };
    var nIn = inVal == null || inVal === '' ? null : odo_(inVal), nOut = outVal == null || outVal === '' ? null : odo_(outVal);
    if ((inVal != null && inVal !== '' && nIn == null) || (outVal != null && outVal !== '' && nOut == null)) return { error: 'That does not look like an odometer reading.' };
    if (nIn == null && nOut == null) return { error: 'Type a reading first.' };
    var r = byDate_(log)[date];
    var newIn = nIn != null ? nIn : (r ? r.in : null), newOut = nOut != null ? nOut : (r ? r.out : null);
    var bad = check_(allYears_(driver, ctx, log), date, newIn, newOut);
    if (bad) return { error: bad };
    var row = r ? r.row : placeRow_(ctx, log, date);
    if (nIn != null) ctx.sheet.getRange(row, 2).setValue(nIn);
    if (nOut != null) ctx.sheet.getRange(row, 3).setValue(nOut);
    SpreadsheetApp.flush();
    tidy_(ctx, today);
    fillPlain_(ctx, read_(ctx), date);
    SpreadsheetApp.flush();
    return stateOf_(driver);
  } catch (e) {
    return { error: 'Not saved. ' + (e && e.message || e) };
  } finally { try { lock.releaseLock(); } catch (x) {} }
}

/**
 * Skips missed days. A skipped day with no readings has its empty row removed, so the km driven
 * across it land in Personal KM on the next day that has a start reading.
 * A skipped day with a start but no end gets end = start (no work driving).
 */
function skip_(driver, dates) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    if (!open_(driver)) return { error: 'No mileage sheet found for ' + driver + '.' };
    var today = today_(), used = {};
    dates = (dates || []).filter(function (d) { return isIso_(d) && d < today && d >= addDays_(today, -WINDOW_DAYS); }).sort().reverse();
    dates.forEach(function (d) {
      var ctx = dayCtx_(driver, d), log = read_(ctx), r = byDate_(log)[d], sh = ctx.sheet;
      if (!r) return;
      used[ctx.file.id] = { ctx: ctx, from: d };
      if (r.in != null && r.out == null) { sh.getRange(r.row, 3).setValue(r.in); }
      else if (r.in == null && r.out == null) dropRow_(sh, log, r);
      SpreadsheetApp.flush();
    });
    skips_(driver, dates);
    Object.keys(used).forEach(function (k) { tidy_(used[k].ctx, today); fillPlain_(used[k].ctx, read_(used[k].ctx), used[k].from); });
    SpreadsheetApp.flush();
    return stateOf_(driver);
  } catch (e) {
    return { error: 'Not saved. ' + (e && e.message || e) };
  } finally { try { lock.releaseLock(); } catch (x) {} }
}
