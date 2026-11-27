ALTER TABLE app_settings ADD COLUMN riot_game_name TEXT
    CHECK (riot_game_name IS NULL OR length(riot_game_name) BETWEEN 3 AND 16);
ALTER TABLE app_settings ADD COLUMN riot_tag_line TEXT
    CHECK (riot_tag_line IS NULL OR length(riot_tag_line) BETWEEN 3 AND 5);
