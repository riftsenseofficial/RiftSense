CREATE TABLE app_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    telemetry_enabled INTEGER NOT NULL CHECK (telemetry_enabled IN (0, 1)),
    overlay_preview_enabled INTEGER NOT NULL CHECK (overlay_preview_enabled IN (0, 1))
);

CREATE TABLE overlay_widgets (
    id TEXT PRIMARY KEY NOT NULL,
    label TEXT NOT NULL,
    x INTEGER NOT NULL CHECK (x BETWEEN 0 AND 1280),
    y INTEGER NOT NULL CHECK (y BETWEEN 0 AND 720),
    width INTEGER NOT NULL CHECK (width BETWEEN 80 AND 1280),
    height INTEGER NOT NULL CHECK (height BETWEEN 36 AND 720),
    visible INTEGER NOT NULL CHECK (visible IN (0, 1)),
    opacity REAL NOT NULL CHECK (opacity BETWEEN 0 AND 1),
    locked INTEGER NOT NULL CHECK (locked IN (0, 1)),
    CHECK (x + width <= 1280 AND y + height <= 720)
);

CREATE TABLE champion_pool (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    role TEXT NOT NULL CHECK (role IN ('Top', 'Jungle', 'Mid', 'Bot', 'Support')),
    champion TEXT NOT NULL CHECK (length(trim(champion)) BETWEEN 1 AND 48),
    tier TEXT NOT NULL CHECK (tier IN ('S', 'A', 'B', 'C')),
    preference TEXT NOT NULL CHECK (preference IN ('Pick', 'Ban', 'Flex')),
    notes TEXT NOT NULL CHECK (length(notes) <= 240),
    UNIQUE (role, champion COLLATE NOCASE)
);

CREATE TABLE test_scenarios (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 60),
    kind TEXT NOT NULL CHECK (kind IN ('Draft', 'Live', 'Overlay')),
    description TEXT NOT NULL CHECK (length(description) <= 240),
    data TEXT NOT NULL CHECK (json_valid(data))
);

CREATE TABLE session_history (
    id TEXT PRIMARY KEY NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('Demo', 'Simulation', 'Match')),
    label TEXT NOT NULL CHECK (length(trim(label)) BETWEEN 1 AND 60),
    started_at TEXT NOT NULL,
    duration_seconds INTEGER NOT NULL CHECK (duration_seconds >= 0),
    summary TEXT NOT NULL CHECK (length(summary) <= 240)
);

CREATE INDEX session_history_started_at ON session_history(started_at DESC, id DESC);
