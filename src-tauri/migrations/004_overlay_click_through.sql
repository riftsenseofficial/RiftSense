ALTER TABLE app_settings ADD COLUMN overlay_click_through INTEGER NOT NULL DEFAULT 1
    CHECK (overlay_click_through IN (0, 1));
