CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  country TEXT NOT NULL,
  source TEXT NOT NULL,
  seconds INTEGER NOT NULL,
  finished INTEGER NOT NULL,
  copied INTEGER NOT NULL
) WITHOUT ROWID;

CREATE VIEW IF NOT EXISTS last_7_days AS
SELECT
  COUNT(*) AS visits,
  ROUND(AVG(seconds), 0) AS avg_visible_seconds,
  COALESCE(SUM(finished > 0), 0) AS visits_that_finished,
  COALESCE(SUM(copied > 0), 0) AS visits_that_copied,
  COALESCE(SUM(finished), 0) AS transcripts_finished,
  COALESCE(SUM(copied), 0) AS transcripts_copied
FROM sessions WHERE day >= date('now', '-6 days');

CREATE VIEW IF NOT EXISTS last_7_days_sources AS
SELECT source, COUNT(*) AS visits,
  SUM(finished > 0) AS visits_that_finished, SUM(copied > 0) AS visits_that_copied
FROM sessions WHERE day >= date('now', '-6 days')
GROUP BY source ORDER BY visits DESC;

CREATE VIEW IF NOT EXISTS last_7_days_countries AS
SELECT country, COUNT(*) AS visits
FROM sessions WHERE day >= date('now', '-6 days')
GROUP BY country ORDER BY visits DESC;
