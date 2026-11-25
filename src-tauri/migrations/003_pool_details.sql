CREATE TABLE champion_pool_next (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    role TEXT NOT NULL CHECK (role IN ('Top', 'Jungle', 'Mid', 'ADC', 'Support')),
    champion TEXT NOT NULL CHECK (length(trim(champion)) BETWEEN 1 AND 48),
    tier TEXT NOT NULL CHECK (tier IN ('S', 'A', 'B', 'C')),
    preference TEXT NOT NULL CHECK (preference IN ('Pick', 'Ban', 'Flex')),
    style TEXT NOT NULL DEFAULT 'Comfort' CHECK (style IN ('Blind Pick', 'Counter Pick', 'Comfort')),
    notes TEXT NOT NULL CHECK (length(notes) <= 240),
    matchup_notes TEXT NOT NULL DEFAULT '' CHECK (length(matchup_notes) <= 240),
    UNIQUE (role, champion COLLATE NOCASE)
);

INSERT INTO champion_pool_next (id, role, champion, tier, preference, notes)
SELECT id, CASE role WHEN 'Bot' THEN 'ADC' ELSE role END, champion, tier, preference, notes
FROM champion_pool;

UPDATE sqlite_sequence
SET seq = max(seq, (SELECT seq FROM sqlite_sequence WHERE name = 'champion_pool'))
WHERE name = 'champion_pool_next';

DROP TABLE champion_pool;
ALTER TABLE champion_pool_next RENAME TO champion_pool;
