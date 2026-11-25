CREATE TABLE build_presets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    champion_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('Top', 'Jungle', 'Mid', 'ADC', 'Support')),
    name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 56),
    category TEXT NOT NULL CHECK (category IN ('OTP', 'Custom')),
    matchup_id TEXT,
    kit TEXT NOT NULL CHECK (json_valid(kit)),
    UNIQUE (champion_id, role, name COLLATE NOCASE)
);

INSERT OR IGNORE INTO overlay_widgets (id, label, x, y, width, height, visible, opacity, locked)
VALUES ('build-plan', 'Build Suggestions', 888, 210, 360, 145, 1, 0.94, 0);
