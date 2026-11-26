const express = require('express');
const { getDb } = require('../../database/db');
const { auth, requireRole } = require('../auth/middleware');

const router = express.Router();
router.use(auth);

router.get('/', (req, res) => {
  const db = getDb();
  const lines = db.prepare(`
    SELECT l.*, COUNT(s.id) as student_count
    FROM lines l LEFT JOIN students s ON s.line_id = l.id AND s.is_active = 1
    GROUP BY l.id ORDER BY l.code
  `).all();

  const result = lines.map(l => ({
    ...l,
    waypoints: JSON.parse(l.waypoints || '[]'),
    zone_ids: JSON.parse(l.zone_ids || '[]')
  }));
  res.json(result);
});

router.get('/:id', (req, res) => {
  const db = getDb();
  const line = db.prepare('SELECT * FROM lines WHERE id = ?').get(req.params.id);
  if (!line) return res.status(404).json({ error: 'קו לא נמצא' });

  const students = db.prepare(`
    SELECT s.*, z.name as zone_name FROM students s
    LEFT JOIN zones z ON s.zone_id = z.id WHERE s.line_id = ? AND s.is_active = 1
  `).all(req.params.id);

  res.json({
    ...line,
    waypoints: JSON.parse(line.waypoints || '[]'),
    zone_ids: JSON.parse(line.zone_ids || '[]'),
    students
  });
});

router.put('/:id', requireRole('admin'), (req, res) => {
  const { name, description, capacity, vehicle_type, waypoints, zone_ids, status, ai_enabled, route_type, school_from, school_to } = req.body;
  const db = getDb();
  db.prepare(`
    UPDATE lines SET name=?, description=?, capacity=?, vehicle_type=?, waypoints=?, zone_ids=?, status=?,
      ai_enabled=?, route_type=?, school_from=?, school_to=?
    WHERE id=?
  `).run(name, description, capacity, vehicle_type,
    JSON.stringify(waypoints || []), JSON.stringify(zone_ids || []), status,
    ai_enabled != null ? (ai_enabled ? 1 : 0) : 1,
    route_type || 'regular', school_from || null, school_to || null,
    req.params.id);
  res.json({ success: true });
});

// Toggle AI per line (research A/B)
router.patch('/:id/ai-toggle', requireRole('admin'), (req, res) => {
  const db = getDb();
  const line = db.prepare('SELECT id, ai_enabled FROM lines WHERE id = ?').get(req.params.id);
  if (!line) return res.status(404).json({ error: 'קו לא נמצא' });
  const newVal = line.ai_enabled ? 0 : 1;
  db.prepare('UPDATE lines SET ai_enabled=? WHERE id=?').run(newVal, req.params.id);
  res.json({ success: true, ai_enabled: newVal });
});

router.post('/', requireRole('admin'), (req, res) => {
  const { name, code, description, capacity, vehicle_type, waypoints, zone_ids, status, ai_enabled, route_type, school_from, school_to } = req.body;
  if (!name || !code) return res.status(400).json({ error: 'שם וקוד קו חובה' });

  const db = getDb();
  try {
    const result = db.prepare(`
      INSERT INTO lines (name, code, description, capacity, vehicle_type, waypoints, zone_ids, status, ai_enabled, route_type, school_from, school_to)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
    `).run(name, code, description, capacity || 18, vehicle_type || 'minibus',
      JSON.stringify(waypoints || []), JSON.stringify(zone_ids || []), status || 'active',
      ai_enabled != null ? (ai_enabled ? 1 : 0) : 1,
      route_type || 'regular', school_from || null, school_to || null);
    res.json({ id: result.lastInsertRowid, success: true });
  } catch (e) {
    if (e.message.includes('UNIQUE')) return res.status(400).json({ error: 'קוד קו כבר קיים' });
    res.status(500).json({ error: 'שגיאה ביצירת קו' });
  }
});

// תיקון ישיר של קווי מחקר — status=active + שם נכון + הוספת 1ד אם חסרה
router.post('/fix-research', requireRole('admin'), (req, res) => {
  const db = getDb();
  // וודא שכל קווי המחקר קיימים (אחרי שחזור גיבוי ישן)
  const ensureSql = [
    "INSERT OR IGNORE INTO lines (name,code,description,capacity,vehicle_type,waypoints,zone_ids,status,ai_enabled,route_type,school_from,school_to) VALUES ('קו 1 7ד','1D','קו מחקר — ניסוי עם AI — אולפנת צביה',18,'minibus','[]','[]','active',1,'regular','אולפנת צביה',null)",
    "INSERT OR IGNORE INTO lines (name,code,description,capacity,vehicle_type,waypoints,zone_ids,status,ai_enabled,route_type,school_from) VALUES ('קו 1 7ח','1E','קו מחקר — ניסוי עם AI — הרחבת אזור 7',18,'minibus','[]','[]','active',1,'regular','הרחבה — אזור 7')",
    "INSERT OR IGNORE INTO lines (name,code,description,capacity,vehicle_type,waypoints,zone_ids,status,ai_enabled,route_type) VALUES ('קו 4','L4','קו ביקורת — ללא AI',50,'bus','[]','[]','active',0,'regular')",
    "INSERT OR IGNORE INTO lines (name,code,description,capacity,vehicle_type,waypoints,zone_ids,status,ai_enabled,route_type) VALUES ('קו 5','L5','קו ביקורת — ללא AI',50,'bus','[]','[]','active',0,'regular')",
    "INSERT OR IGNORE INTO lines (name,code,description,capacity,vehicle_type,waypoints,zone_ids,status,ai_enabled,route_type) VALUES ('קו 6','L6','קו ביקורת — ללא AI',50,'bus','[]','[]','active',0,'regular')",
  ];
  const fixSql = [
    { code: '1A', sql: "UPDATE lines SET name='קו 1 7א', ai_enabled=1, status='active' WHERE code='1A'" },
    { code: '1B', sql: "UPDATE lines SET name='קו 1 7ב', ai_enabled=1, status='active' WHERE code='1B'" },
    { code: '1C', sql: "UPDATE lines SET name='קו 1 7ג', ai_enabled=1, status='active' WHERE code='1C'" },
    { code: '1D', sql: "UPDATE lines SET name='קו 1 7ד', ai_enabled=1, status='active' WHERE code='1D'" },
    { code: '1E', sql: "UPDATE lines SET name='קו 1 7ח', ai_enabled=1, status='active' WHERE code='1E'" },
    { code: 'L4', sql: "UPDATE lines SET name='קו 4', ai_enabled=0, status='active' WHERE code='L4'" },
    { code: 'L5', sql: "UPDATE lines SET name='קו 5', ai_enabled=0, status='active' WHERE code='L5'" },
    { code: 'L6', sql: "UPDATE lines SET name='קו 6', ai_enabled=0, status='active' WHERE code='L6'" },
  ];
  for (const sql of ensureSql) { try { db.exec(sql); } catch {} }
  const results = fixSql.map(({ code, sql }) => {
    try { db.exec(sql); return { code, ok: true }; }
    catch (e) { return { code, error: e.message }; }
  });
  res.json({ success: true, results });
});

module.exports = router;
