-- How far the native window effect shows through the launcher's frame, 0 to 100. 50 is the
-- look the effects shipped with. One app-wide setting, never part of a theme.
ALTER TABLE app_config ADD COLUMN theme_window_effect_strength INTEGER NOT NULL DEFAULT 50
    CHECK (theme_window_effect_strength BETWEEN 0 AND 100);
