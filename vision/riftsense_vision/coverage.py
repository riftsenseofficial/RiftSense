"""What each detector was tested on. The app shows this next to the results."""

REAL = "real"              # checked against frames of real recordings
SYNTHETIC = "synthetic"    # only checked on drawn test pictures so far
EXPERIMENTAL = "experimental"  # works in part; never used for coaching text
NONE = "not_implemented"

COVERAGE: dict[str, dict[str, str]] = {
    "tft": {
        "stage": REAL, "level": REAL, "xp": REAL, "gold": REAL, "streak": REAL, "health": REAL,
        "shop": REAL, "traits": REAL, "components": REAL, "units": REAL, "bench": REAL, "stars": REAL,
        "items_on_units": REAL, "opponent_units": REAL, "combat": REAL, "augments_offered": REAL,
        "placement": REAL, "champion_on_board": EXPERIMENTAL, "augment_chosen": NONE,
    },
    "lol": {
        "clock": SYNTHETIC, "health": SYNTHETIC, "mana": SYNTHETIC, "level": SYNTHETIC, "gold": SYNTHETIC, "cs": SYNTHETIC,
        "kda": SYNTHETIC, "team_kills": SYNTHETIC, "dead": SYNTHETIC, "champion": SYNTHETIC, "inventory": SYNTHETIC,
        "summoner_spells": SYNTHETIC, "abilities": EXPERIMENTAL, "minimap_champions": EXPERIMENTAL, "shop_open": EXPERIMENTAL,
        "objective_indicators": NONE,
    },
}

# results with these labels may be shown as measurements, the others only as "test"
USABLE = {REAL}
