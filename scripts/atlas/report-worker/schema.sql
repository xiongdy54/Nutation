CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  atlas_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  atlas_built_at INTEGER,
  client TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reports_atlas ON reports(atlas_id);

CREATE TABLE IF NOT EXISTS rate (
  ip TEXT NOT NULL,
  day TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (ip, day)
);

-- D325 匿名汇总确认：用户在图谱里确认过的关系（无名称 / 说明 / 卡片 / 材料 / 批注文字）。
-- 同一对、同一类型、同一设备只留一行（重复上报由 INSERT OR IGNORE / UNIQUE 丢弃）。
CREATE TABLE IF NOT EXISTS confirmations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  a TEXT NOT NULL,
  b TEXT NOT NULL,
  type TEXT NOT NULL,
  device TEXT NOT NULL,
  atlas_built_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (a, b, type, device)
);
CREATE INDEX IF NOT EXISTS idx_confirmations_abt ON confirmations(a, b, type);
