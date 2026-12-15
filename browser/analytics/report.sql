SELECT visits, avg_visible_seconds, visits_that_finished, visits_that_copied,
  (SELECT GROUP_CONCAT(source || ': ' || visits, ', ') FROM last_7_days_sources) AS traffic_sources,
  (SELECT GROUP_CONCAT(country || ': ' || visits, ', ') FROM last_7_days_countries) AS countries
FROM last_7_days;
