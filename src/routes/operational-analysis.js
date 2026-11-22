'use strict';
const express = require('express');
const { getDb } = require('../../database/db');
const { auth, requireRole } = require('../auth/middleware');
const { analyzeOperationalText } = require('../services/claudeService');

const router = express.Router();
router.use(auth);

// ניתוח טקסט חדש מקבוצת תפעול
router.post('/analyze', requireRole('admin'), async (req, res) => {
  const { week_date, week_number, text, source_group } = req.body;
  if (!week_date) return res.status(400).json({ error: 'יש לבחור תאריך שבוע' });
  if (!text || text.trim().length < 10) return res.status(400).json({ error: 'יש להדביק טקסט (לפחות 10 תווים)' });

  try {
    const result = await analyzeOperationalText(text.trim(), week_date, week_number);

    const db = getDb();
    db.prepare(`INSERT OR REPLACE INTO operational_analysis
      (week_date, week_number, source_group, operational_score, operational_level,
       positive_themes, negative_themes, driver_issues, route_issues,
       service_gaps, calibration_flags, recommendations,
       tasks, summary_hebrew, raw_analysis, message_count, model_used)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      week_date, week_number, source_group || 'קבוצת תפעול',
      result.operational_score || result.nps_score || 3.0,
      result.operational_level || result.satisfaction_level || 'developing',
      JSON.stringify(result.positive_themes || []),
      JSON.stringify(result.negative_themes || []),
      JSON.stringify(result.driver_issues || []),
      JSON.stringify(result.route_issues || []),
      JSON.stringify(result.service_gaps || []),
      JSON.stringify(result.calibration_flags || []),
      JSON.stringify(result.recommendations || []),
      JSON.stringify(result.tasks || []),
      result.summary,
      result.raw_analysis,
      result.message_count || 0,
      result.model_used || 'claude-sonnet-4-6'
    );

    // הוסף משימות לטבלת המשימות הכללית
    if (result.tasks?.length) {
      const insertTask = db.prepare(`INSERT INTO tasks
        (title, description, priority, deadline, stakeholder, category, week_date, week_number, source)
        VALUES (?,?,?,?,?,?,?,?,?)`);
      db.transaction(() => {
        for (const t of result.tasks) {
          insertTask.run(
            t.title, t.description || '', t.priority || 'medium',
            t.deadline || null, t.stakeholder || 'חברת דברת',
            t.category || 'שיפור', week_date, week_number, 'operational_analysis'
          );
        }
      })();
    }

    res.json({ success: true, result });
  } catch (err) {
    if (err.message.includes('ANTHROPIC_API_KEY')) {
      return res.status(503).json({ error: 'מפתח API של Claude לא מוגדר' });
    }
    res.status(500).json({ error: `שגיאת ניתוח: ${err.message}` });
  }
});

// קבלת ניתוח לפי שבוע
router.get('/week/:date', (req, res) => {
  const db = getDb();
  const row = db.prepare('SELECT * FROM operational_analysis WHERE week_date = ?').get(req.params.date);
  if (!row) return res.status(404).json({ error: 'ניתוח לא נמצא' });
  res.json({
    ...row,
    positive_themes:    JSON.parse(row.positive_themes    || '[]'),
    negative_themes:    JSON.parse(row.negative_themes    || '[]'),
    driver_issues:      JSON.parse(row.driver_issues      || '[]'),
    route_issues:       JSON.parse(row.route_issues       || '[]'),
    service_gaps:       JSON.parse(row.service_gaps       || '[]'),
    calibration_flags:  JSON.parse(row.calibration_flags  || '[]'),
    recommendations:    JSON.parse(row.recommendations    || '[]'),
    tasks:              JSON.parse(row.tasks              || '[]')
  });
});

// היסטוריה
router.get('/history', (req, res) => {
  const db = getDb();
  res.json(db.prepare(
    `SELECT id, week_date, week_number, operational_score, operational_level,
     message_count, summary_hebrew, model_used, created_at
     FROM operational_analysis ORDER BY week_date DESC`
  ).all());
});

module.exports = router;
