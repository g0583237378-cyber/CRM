const express = require('express');
const fs = require('fs');
const path = require('path');
const app = express();

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));

const DATA_FILE = path.join(__dirname, 'calls.json');
const CUSTOMERS_FILE = path.join(__dirname, 'customers.json');

function loadCalls() {
  if (!fs.existsSync(DATA_FILE)) return [];
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch { return []; }
}

function saveCalls(calls) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(calls, null, 2));
}

function loadCustomers() {
  if (!fs.existsSync(CUSTOMERS_FILE)) return {};
  try { return JSON.parse(fs.readFileSync(CUSTOMERS_FILE, 'utf8')); }
  catch { return {}; }
}

function saveCustomers(customers) {
  fs.writeFileSync(CUSTOMERS_FILE, JSON.stringify(customers, null, 2));
}

// חיפוש שם לקוח לפי מספר טלפון
function lookupName(phone) {
  const customers = loadCustomers();
  return customers[phone] || '';
}

// עדכון שם לקוח במאגר
function updateCustomerName(phone, name) {
  if (!phone || !name) return;
  const customers = loadCustomers();
  customers[phone] = name;
  saveCustomers(customers);
}

// עיבוד שיחה נכנסת
function processCall(data) {
  const { ApiPhone, ApiDID, ApiExtension, ApiEnterID, ApiTime, ApiCallId } = data;
  if (!ApiPhone) return;

  const calls = loadCalls();

  // בדוק אם זו שיחה כפולה (תוך 5 שניות)
  const recent = calls.find(c => c.phone === ApiPhone &&
    Date.now() - new Date(c.timestamp).getTime() < 5000);
  if (recent) return;

  // חפש שם לקוח ממאגר
  const knownName = lookupName(ApiPhone);

  // ספור שיחות קודמות מאותו מספר
  const prevCalls = calls.filter(c => c.phone === ApiPhone).length;

  const newCall = {
    id: Date.now(),
    phone: ApiPhone,
    did: ApiDID || '',
    extension: ApiExtension || '',
    enterId: ApiEnterID || '',
    callId: ApiCallId || '',
    time: new Date().toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' }),
    date: new Date().toLocaleDateString('he-IL'),
    timestamp: new Date().toISOString(),
    name: knownName,
    note: '',
    status: 'new',
    isReturning: prevCalls > 0,
    prevCallsCount: prevCalls
  };

  calls.unshift(newCall);
  if (calls.length > 1000) calls.splice(1000);
  saveCalls(calls);

  console.log(`📞 שיחה נכנסת: ${ApiPhone} ${knownName ? '(' + knownName + ')' : '(לא מוכר)'} | שלוחה: ${ApiExtension || '-'}`);
}

// ===== WEBHOOK מימות המשיח =====
app.get('/webhook', (req, res) => {
  processCall(req.query);
  res.send('');
});

app.post('/webhook', (req, res) => {
  processCall({ ...req.query, ...req.body });
  res.send('');
});

// ===== API =====

app.get('/api/calls', (req, res) => {
  const calls = loadCalls();
  const limit = parseInt(req.query.limit) || 200;
  res.json(calls.slice(0, limit));
});

app.post('/api/calls/:id', (req, res) => {
  const calls = loadCalls();
  const idx = calls.findIndex(c => c.id == req.params.id);
  if (idx !== -1) {
    calls[idx] = { ...calls[idx], ...req.body };
    // אם עדכנו שם - שמור במאגר הלקוחות לזיהוי עתידי
    if (req.body.name && calls[idx].phone) {
      updateCustomerName(calls[idx].phone, req.body.name);
      // עדכן שם בכל השיחות הקודמות מאותו מספר
      const phone = calls[idx].phone;
      calls.forEach(c => {
        if (c.phone === phone && !c.name) c.name = req.body.name;
      });
    }
    saveCalls(calls);
    res.json({ ok: true });
  } else {
    res.status(404).json({ error: 'not found' });
  }
});

app.delete('/api/calls/:id', (req, res) => {
  let calls = loadCalls();
  calls = calls.filter(c => c.id != req.params.id);
  saveCalls(calls);
  res.json({ ok: true });
});

app.get('/api/stats', (req, res) => {
  const calls = loadCalls();
  const today = new Date().toLocaleDateString('he-IL');
  const todayCalls = calls.filter(c => c.date === today);
  const customers = loadCustomers();
  res.json({
    total: calls.length,
    today: todayCalls.length,
    newToday: todayCalls.filter(c => c.status === 'new').length,
    handled: calls.filter(c => c.status === 'handled').length,
    totalCustomers: Object.keys(customers).length,
    returning: todayCalls.filter(c => c.isReturning).length
  });
});

// API ללקוחות
app.get('/api/customers', (req, res) => {
  const customers = loadCustomers();
  const calls = loadCalls();
  const result = Object.entries(customers).map(([phone, name]) => ({
    phone,
    name,
    callsCount: calls.filter(c => c.phone === phone).length,
    lastCall: calls.find(c => c.phone === phone)?.date || ''
  }));
  res.json(result.sort((a, b) => b.callsCount - a.callsCount));
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`✅ שרת CRM פעיל על פורט ${PORT}`);
  console.log(`📋 ממשק: http://localhost:${PORT}`);
  console.log(`🔗 Webhook: http://localhost:${PORT}/webhook`);
});
