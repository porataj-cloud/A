/**
 * PayApprove: אישור חשבוניות בין דוידי לאבא.
 * רץ בחשבון Google של דוידי. הנתונים נשמרים בגיליון ובתיקייה ב-Drive שלו.
 * הוראות התקנה: SETUP.md
 */

// ===== הגדרות: למלא לפני ההתקנה =====
const CONFIG = {
  APPROVER_NAME: 'אבא',
  SUBMITTER_NAME: 'דוידי',
  APPROVER_EMAIL: '',   // כתובת המייל של אבא, לקבלת התראות
  SUBMITTER_EMAIL: '',  // כתובת המייל של דוידי, לקבלת התראות
  SEED_EXAMPLE: true    // חשבונית לדוגמה: שטיחמוס, 50 ש"ח
};

// אחרי הפריסה: להדביק כאן את כתובת ה-Web app (מסתיימת ב-/exec) ולהריץ saveAppUrl
const PASTE_APP_URL_HERE = '';

// ===== קבועים =====
const CURRENCIES = ['ILS', 'USD', 'CHF', 'EUR'];
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_PHOTO_BYTES = 6 * 1024 * 1024;
const INV_HEADERS = ['id', 'createdAt', 'updatedAt', 'supplier', 'amount', 'currency',
  'invoiceDate', 'category', 'note', 'photoFileId', 'status', 'decidedAt', 'decisionNote', 'isExample'];
const MSG_HEADERS = ['id', 'invoiceId', 'role', 'body', 'createdAt'];
const FINAL = ['approved', 'rejected'];

// ===== התקנה (מריצים מהעורך) =====
function setup() {
  const p = props_();
  if (!p.getProperty('SHEET_ID')) {
    const ss = SpreadsheetApp.create('PayApprove: נתונים (לא לערוך ידנית)');
    const inv = ss.getSheets()[0];
    inv.setName('Invoices');
    const msg = ss.insertSheet('Messages');
    [[inv, INV_HEADERS], [msg, MSG_HEADERS]].forEach(([sh, headers]) => {
      sh.getRange('A:Z').setNumberFormat('@');
      sh.getRange(1, 1, 1, headers.length).setValues([headers]);
      sh.setFrozenRows(1);
    });
    p.setProperty('SHEET_ID', ss.getId());
  }
  if (!p.getProperty('FOLDER_ID')) {
    p.setProperty('FOLDER_ID', DriveApp.createFolder('PayApprove: צילומי חשבוניות').getId());
  }
  if (!p.getProperty('APPROVER_TOKEN')) p.setProperty('APPROVER_TOKEN', newToken_());
  if (!p.getProperty('SUBMITTER_TOKEN')) p.setProperty('SUBMITTER_TOKEN', newToken_());

  if (CONFIG.SEED_EXAMPLE && !p.getProperty('SEEDED')) {
    const now = new Date().toISOString();
    appendRow_('Invoices', INV_HEADERS, {
      id: newId_(), createdAt: now, updatedAt: now, supplier: 'שטיחמוס', amount: '50',
      currency: 'ILS', invoiceDate: Utilities.formatDate(new Date(), 'Asia/Jerusalem', 'yyyy-MM-dd'),
      category: 'דוגמה',
      note: 'חשבונית לדוגמה כדי להכיר את המסך. אפשר לאשר או לדחות אותה לתרגול.',
      photoFileId: '', status: 'pending', decidedAt: '', decisionNote: '', isExample: '1'
    });
    p.setProperty('SEEDED', '1');
  }

  MailApp.getRemainingDailyQuota(); // מבקש הרשאת שליחת מייל כבר בהתקנה
  Logger.log('ההתקנה הושלמה. השלב הבא: פריסה כ-Web app (ראו SETUP.md).');
}

function saveAppUrl() {
  const url = String(PASTE_APP_URL_HERE).trim();
  if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(url)) {
    throw new Error('יש להדביק ב-PASTE_APP_URL_HERE את כתובת ה-Web app שמסתיימת ב-/exec');
  }
  props_().setProperty('APP_URL', url);
  showLinks();
}

function showLinks() {
  const p = props_();
  const url = p.getProperty('APP_URL');
  if (!url) throw new Error('עדיין לא נשמרה כתובת. הריצו קודם את saveAppUrl.');
  Logger.log('הקישור של ' + CONFIG.APPROVER_NAME + ' (לשלוח רק לו):\n' + url + '?k=' + p.getProperty('APPROVER_TOKEN'));
  Logger.log('הקישור של ' + CONFIG.SUBMITTER_NAME + ' (לשמור אצלך):\n' + url + '?k=' + p.getProperty('SUBMITTER_TOKEN'));
}

/** אם קישור הגיע לאדם לא נכון: יוצר קישורים חדשים. הקישורים הישנים מפסיקים לעבוד. */
function resetLinks() {
  props_().setProperty('APPROVER_TOKEN', newToken_());
  props_().setProperty('SUBMITTER_TOKEN', newToken_());
  showLinks();
}

// ===== Web app =====
function doGet(e) {
  const token = e && e.parameter ? String(e.parameter.k || '') : '';
  const role = roleFor_(token);
  const boot = role
    ? { ok: true, role: role, token: token, names: names_() }
    : { ok: false };
  const t = HtmlService.createTemplateFromFile('Index');
  t.boot = JSON.stringify(boot).replace(/</g, '\\u003c');
  return t.evaluate()
    .setTitle('PayApprove | אישור חשבוניות')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// ===== API שנקרא מהדף =====
function getState(token) {
  return { role: auth_(token), invoices: readAll_() };
}

function submitInvoice(token, data) {
  auth_(token, 'submitter');
  const clean = validateInvoice_(data);
  return withLock_(() => {
    const now = new Date().toISOString();
    const row = Object.assign(clean, {
      id: newId_(), createdAt: now, updatedAt: now,
      photoFileId: data && data.photo ? savePhoto_(data.photo, clean.supplier) : '',
      status: 'pending', decidedAt: '', decisionNote: '', isExample: ''
    });
    appendRow_('Invoices', INV_HEADERS, row);
    notify_('approver', 'חשבונית חדשה מ' + CONFIG.SUBMITTER_NAME + ' ממתינה לאישור', row,
      CONFIG.SUBMITTER_NAME + ' הגיש חשבונית חדשה.');
    return { state: getState(token), id: row.id };
  });
}

function updateInvoice(token, id, data) {
  auth_(token, 'submitter');
  const clean = validateInvoice_(data);
  return withLock_(() => {
    const inv = findInvoice_(id);
    if (FINAL.indexOf(inv.status) >= 0) throw new Error('ההחלטה כבר התקבלה. אי אפשר לערוך.');
    if (data && data.photo) {
      const old = inv.photoFileId;
      clean.photoFileId = savePhoto_(data.photo, clean.supplier);
      if (old) { try { DriveApp.getFileById(old).setTrashed(true); } catch (err) { /* כבר נמחק */ } }
    }
    const updated = Object.assign(inv, clean, { status: 'pending', updatedAt: new Date().toISOString() });
    writeInvoice_(updated);
    notify_('approver', CONFIG.SUBMITTER_NAME + ' עדכן חשבונית', updated,
      CONFIG.SUBMITTER_NAME + ' עדכן את פרטי החשבונית והיא ממתינה שוב להחלטה.');
    return getState(token);
  });
}

function decide(token, id, status, note) {
  auth_(token, 'approver');
  if (FINAL.indexOf(status) < 0) throw new Error('החלטה לא תקינה.');
  const cleanNote = text_(note, 0, 4000, 'סיבה');
  return withLock_(() => {
    const inv = findInvoice_(id);
    if (FINAL.indexOf(inv.status) >= 0) throw new Error('כבר התקבלה החלטה על החשבונית הזו.');
    Object.assign(inv, {
      status: status, decisionNote: status === 'rejected' ? cleanNote : '',
      decidedAt: new Date().toISOString(), updatedAt: new Date().toISOString()
    });
    writeInvoice_(inv);
    const ok = status === 'approved';
    notify_('submitter', (ok ? 'החשבונית אושרה: ' : 'החשבונית לא אושרה: ') + inv.supplier, inv,
      CONFIG.APPROVER_NAME + (ok ? ' אישר את החשבונית.' : ' לא אישר את החשבונית.') +
      (inv.decisionNote ? '\nהסיבה: ' + inv.decisionNote : ''));
    return getState(token);
  });
}

function addMessage(token, id, body) {
  const role = auth_(token);
  const clean = text_(body, 1, 4000, 'ההודעה');
  return withLock_(() => {
    const inv = findInvoice_(id);
    const now = new Date().toISOString();
    appendRow_('Messages', MSG_HEADERS, { id: newId_(), invoiceId: inv.id, role: role, body: clean, createdAt: now });
    if (FINAL.indexOf(inv.status) < 0) {
      inv.status = role === 'approver' ? 'question' : 'pending';
      inv.updatedAt = now;
      writeInvoice_(inv);
    }
    const other = role === 'approver' ? 'submitter' : 'approver';
    const from = role === 'approver' ? CONFIG.APPROVER_NAME : CONFIG.SUBMITTER_NAME;
    notify_(other, 'הודעה חדשה מ' + from + ' על חשבונית ' + inv.supplier, inv, from + ' כתב:\n' + clean);
    return getState(token);
  });
}

function getPhoto(token, id) {
  auth_(token);
  const inv = findInvoice_(id);
  if (!inv.photoFileId) throw new Error('אין צילום לחשבונית הזו.');
  const blob = DriveApp.getFileById(inv.photoFileId).getBlob();
  return 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes());
}

// ===== עזר =====
function props_() { return PropertiesService.getScriptProperties(); }
function names_() { return { approver: CONFIG.APPROVER_NAME, submitter: CONFIG.SUBMITTER_NAME }; }
function newId_() { return Utilities.getUuid(); }
function newToken_() { return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''); }

function roleFor_(token) {
  if (!token || token.length < 32) return null;
  const p = props_();
  if (token === p.getProperty('APPROVER_TOKEN')) return 'approver';
  if (token === p.getProperty('SUBMITTER_TOKEN')) return 'submitter';
  return null;
}

function auth_(token, needRole) {
  const role = roleFor_(String(token || ''));
  if (!role) throw new Error('הקישור אינו תקף. בקשו קישור חדש.');
  if (needRole && role !== needRole) throw new Error('הפעולה הזו אינה זמינה לך.');
  return role;
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function text_(value, min, max, label) {
  const s = String(value == null ? '' : value).trim();
  if (s.length < min) throw new Error('חסר ' + label + '.');
  if (s.length > max) throw new Error(label + ' ארוך מדי.');
  return s;
}

function validateInvoice_(d) {
  d = d || {};
  const amount = Math.round(Number(d.amount) * 100) / 100;
  if (!isFinite(amount) || amount <= 0 || amount > 100000000) throw new Error('הסכום חייב להיות מספר גדול מאפס.');
  if (CURRENCIES.indexOf(d.currency) < 0) throw new Error('מטבע לא נתמך.');
  const date = String(d.invoiceDate || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(new Date(date + 'T12:00:00Z'))) throw new Error('תאריך החשבונית אינו תקין.');
  return {
    supplier: text_(d.supplier, 1, 120, 'שם הספק'),
    amount: String(amount),
    currency: d.currency,
    invoiceDate: date,
    category: text_(d.category, 0, 60, 'הקטגוריה'),
    note: text_(d.note, 0, 1000, 'ההערה')
  };
}

function savePhoto_(photo, supplier) {
  if (!photo || PHOTO_TYPES.indexOf(photo.mime) < 0) throw new Error('אפשר לצרף רק תמונה (JPG, PNG או WebP).');
  const bytes = Utilities.base64Decode(String(photo.data || ''));
  if (!bytes.length || bytes.length > MAX_PHOTO_BYTES) throw new Error('התמונה גדולה מדי.');
  const ext = photo.mime.split('/')[1].replace('jpeg', 'jpg');
  const name = Utilities.formatDate(new Date(), 'Asia/Jerusalem', 'yyyy-MM-dd HH-mm') + ' ' +
    supplier.replace(/[\\/:*?"<>|]/g, '').slice(0, 60) + '.' + ext;
  const folder = DriveApp.getFolderById(props_().getProperty('FOLDER_ID'));
  return folder.createFile(Utilities.newBlob(bytes, photo.mime, name)).getId();
}

function sheet_(name) {
  const id = props_().getProperty('SHEET_ID');
  if (!id) throw new Error('האפליקציה עדיין לא הותקנה. יש להריץ setup.');
  return SpreadsheetApp.openById(id).getSheetByName(name);
}

// מונע ממחרוזת שמתחילה ב-= להפוך לנוסחה בגיליון
function cell_(v) {
  const s = String(v == null ? '' : v);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}
function uncell_(v) {
  const s = String(v == null ? '' : v);
  return /^'[=+\-@]/.test(s) ? s.slice(1) : s;
}

function appendRow_(name, headers, obj) {
  sheet_(name).appendRow(headers.map(h => cell_(obj[h])));
}

function rows_(name, headers) {
  const values = sheet_(name).getDataRange().getValues();
  const out = [];
  for (let i = 1; i < values.length; i++) {
    if (!values[i][0]) continue;
    const o = { _row: i + 1 };
    headers.forEach((h, j) => { o[h] = uncell_(values[i][j]); });
    out.push(o);
  }
  return out;
}

function findInvoice_(id) {
  const inv = rows_('Invoices', INV_HEADERS).filter(r => r.id === String(id))[0];
  if (!inv) throw new Error('החשבונית לא נמצאה.');
  return inv;
}

function writeInvoice_(inv) {
  sheet_('Invoices').getRange(inv._row, 1, 1, INV_HEADERS.length)
    .setValues([INV_HEADERS.map(h => cell_(inv[h]))]);
}

function readAll_() {
  const msgs = rows_('Messages', MSG_HEADERS);
  return rows_('Invoices', INV_HEADERS).map(r => ({
    id: r.id, createdAt: r.createdAt, updatedAt: r.updatedAt, supplier: r.supplier,
    amount: Number(r.amount), currency: r.currency, invoiceDate: r.invoiceDate,
    category: r.category, note: r.note, hasPhoto: !!r.photoFileId, status: r.status,
    decidedAt: r.decidedAt, decisionNote: r.decisionNote, isExample: r.isExample === '1',
    messages: msgs.filter(m => m.invoiceId === r.id)
      .map(m => ({ role: m.role, body: m.body, createdAt: m.createdAt }))
  })).sort((a, b) => (b.createdAt > a.createdAt ? 1 : -1));
}

function notify_(toRole, subject, inv, text) {
  try {
    const p = props_();
    const to = toRole === 'approver' ? CONFIG.APPROVER_EMAIL : CONFIG.SUBMITTER_EMAIL;
    const url = p.getProperty('APP_URL');
    if (!to || !url) return;
    const link = url + '?k=' + p.getProperty(toRole === 'approver' ? 'APPROVER_TOKEN' : 'SUBMITTER_TOKEN');
    const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const amount = Number(inv.amount).toFixed(2) + ' ' + inv.currency;
    const body = text + '\n\nספק: ' + inv.supplier + '\nסכום: ' + amount + '\n\nלפתיחה: ' + link +
      '\n\nהקישור אישי. לא להעביר אותו לאחרים.';
    const html = '<div dir="rtl" style="font-family:Arial,sans-serif;font-size:16px;line-height:1.6;color:#17243B">' +
      '<p>' + esc(text).replace(/\n/g, '<br>') + '</p>' +
      '<p><b>ספק:</b> ' + esc(inv.supplier) + '<br><b>סכום:</b> <span dir="ltr">' + esc(amount) + '</span></p>' +
      '<p><a href="' + esc(link) + '" style="display:inline-block;background:#2448B1;color:#fff;padding:12px 20px;' +
      'border-radius:10px;text-decoration:none;font-weight:bold">פתיחת PayApprove</a></p>' +
      '<p style="color:#4E5B73;font-size:14px">הקישור אישי. לא להעביר אותו לאחרים.</p></div>';
    MailApp.sendEmail({ to: to, subject: subject, body: body, htmlBody: html, name: 'PayApprove' });
  } catch (err) {
    console.error('Notification failed: ' + err);
  }
}
