INSERT INTO app_settings (id, telemetry_enabled, overlay_preview_enabled)
VALUES (1, 1, 1) ON CONFLICT (id) DO NOTHING;

INSERT INTO overlay_widgets (id, label, x, y, width, height, visible, opacity, locked) VALUES
    ('live-status', 'Live status', 32, 32, 340, 90, 1, 1.0, 0),
    ('draft-notes', 'Draft notes', 892, 32, 356, 140, 1, 0.85, 0),
    ('session-clock', 'Session clock', 32, 604, 260, 84, 0, 0.75, 1)
ON CONFLICT (id) DO NOTHING;

INSERT INTO champion_pool (role, champion, tier, preference, notes) VALUES
    ('Top', 'Ornn', 'A', 'Pick', 'Frontline and engage.'),
    ('Jungle', 'Vi', 'S', 'Pick', 'Reliable single-target setup.'),
    ('Mid', 'Ahri', 'S', 'Pick', 'Mobile pick composition.'),
    ('Mid', 'Orianna', 'A', 'Flex', 'Teamfight and shield utility.'),
    ('Bot', 'Jinx', 'A', 'Pick', 'Scaling backline damage.'),
    ('Support', 'Rell', 'A', 'Pick', 'Coordinate engage timing.'),
    ('Support', 'Blitzcrank', 'B', 'Ban', 'Consider against a short-range composition.')
ON CONFLICT (role, champion) DO NOTHING;

INSERT INTO test_scenarios (name, kind, description, data) VALUES
    ('Draft warm-up', 'Draft', 'Rehearse a draft with your saved pool.', '{"focus":"Review your preferred first pick","elapsedSeconds":0}'),
    ('Midgame checkpoint', 'Live', 'Preview a simulated session at 15 minutes.', '{"focus":"Review the current game phase","elapsedSeconds":900}'),
    ('Overlay layout check', 'Overlay', 'Review widget visibility and opacity.', '{"focus":"Inspect the saved layout","elapsedSeconds":0}');

INSERT INTO session_history (id, kind, label, started_at, duration_seconds, summary)
VALUES ('demo-welcome', 'Demo', 'Practice session', '2025-01-01T12:00:00.000Z', 1320, 'Sample session for the dashboard.')
ON CONFLICT (id) DO NOTHING;
