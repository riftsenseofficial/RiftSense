# Coverage of RiftSense Theory

Written by `node scripts/theory/coverage-doc.mjs` from the code and the data of patch 16.24. Do not edit by hand: a test compares it.

- **Verified:** the numbers come from the game files, the rule from the game's own description or a documented reference, and a test compares it with a calculation done by hand.
- **Assumption:** the numbers come from the game files and are tested the same way, but part of the rule is our reading, which is written next to it.
- **Not simulated:** it does nothing in the simulation, and the Build Lab says so. Stats of such an item still count.

"Verified" does not mean measured in the live game. No result has been compared with the practice tool yet.

## By patch

| Patch | Champion parts | Items | Runes |
| --- | --- | --- | --- |
| 16.24 | 13 verified, 47 assumption, 5 not simulated | 48 verified, 21 assumption, 45 not simulated | 50 verified, 8 assumption, 11 not simulated |
| 16.23 | 13 verified, 47 assumption, 5 not simulated | 48 verified, 21 assumption, 45 not simulated | 50 verified, 8 assumption, 11 not simulated |

## Champions

### Nocturne

| Name | State | What is assumed or missing |
| --- | --- | --- |
| Passive: Umbra Blades | Verified |  |
| Q: Duskbringer | Assumption | Nocturne stays on the trail for its whole duration. |
| W: Shroud of Darkness | Assumption | Used on cooldown when the enemy has abilities to block. The passive attack speed always counts. |
| E: Unspeakable Horror | Assumption | The tether is never broken; four equal ticks over 2 seconds, then the fear. |
| R: Paranoia | Assumption | Opens the fight; the flight time is not counted. |

### Volibear

| Name | State | What is assumed or missing |
| --- | --- | --- |
| Passive: The Relentless Storm | Verified |  |
| Q: Thundering Smash | Verified | The bonus part cannot critically strike. |
| W: Frenzied Maul | Verified |  |
| E: Sky Splitter | Assumption | The enemy and Volibear are both inside the lightning, which lands after 2 seconds. |
| R: Stormbringer | Assumption | The full hit under Volibear; the time in the air is not in the data and is not counted. |

### Kayn

| Name | State | What is assumed or missing |
| --- | --- | --- |
| Passive: The Darkin Scythe | Assumption | Rhaast heals from every ability hit. The Shadow Assassin bonus counts for the first 3 seconds and is reduced by magic resist. |
| Q: Reaping Slash | Assumption | Both parts hit, one right after the other. |
| W: Blade's Reach | Assumption | Always hits. All forms use the same damage formula. |
| E: Shadow Step | Not simulated | Walking through walls and its healing are not simulated. |
| R: Umbral Trespass | Assumption | Leaves the enemy after the shortest possible time. |

### Master Yi

| Name | State | What is assumed or missing |
| --- | --- | --- |
| Passive: Double Strike | Verified |  |
| Q: Alpha Strike | Assumption | All four strikes hit the same target, 0.231 seconds apart (the time is from the wiki, not the game files). |
| W: Meditate | Not simulated | Not used by the simulator: it stops his attacks. |
| E: Wuju Style | Verified |  |
| R: Highlander | Verified | Used at the start of the fight. |

### Naafiri

| Name | State | What is assumed or missing |
| --- | --- | --- |
| Passive: We Are More | Assumption | All packmates are alive, attack from the start and never die. |
| Q: Darkin Daggers | Assumption | Both daggers hit. The second one grows evenly with missing health. |
| W: The Call of the Pack | Verified |  |
| E: Eviscerate | Assumption | Both parts hit at the end of the dash. |
| R: Hounds' Pursuit | Assumption | The armor reduction in the data has no description, so it is not applied. |

### Warwick

| Name | State | What is assumed or missing |
| --- | --- | --- |
| Passive: Eternal Hunger | Verified |  |
| Q: Jaws of the Beast | Assumption | The bite lands after 0.264 seconds (the time is from the wiki, not the game files). |
| W: Blood Hunt | Verified | Below 25% enemy health the bonus is tripled, as the description says. |
| E: Primal Howl | Assumption | Used only when the enemy fights back, for its whole duration. |
| R: Infinite Duress | Assumption | Always hits; the flight time is not counted. Three strikes with on-hit effects over 1.5 seconds. |

### Jax

| Name | State | What is assumed or missing |
| --- | --- | --- |
| Passive: Relentless Assault | Assumption | An attack counts for the ones after it. |
| Q: Leap Strike | Assumption | Lands at once; the time of the leap is not counted. |
| W: Empower | Assumption | Used between two attacks, and waits up to 10 seconds for the next attack or Leap Strike (the time is from the wiki, not the game files). |
| E: Counter Strike | Assumption | Held for its whole duration. A dodged attack does nothing at all. The lower damage from area abilities is not counted. |
| R: Grandmaster-at-Arms | Assumption | One champion is hit. Only basic attacks count towards the bonus strike. |

### Diana

| Name | State | What is assumed or missing |
| --- | --- | --- |
| Passive: Moonsilver Blade | Verified |  |
| Q: Crescent Strike | Assumption | Always hits; the travel time is not counted. |
| W: Pale Cascade | Assumption | All three orbs hit at once. No cast time, as the wiki says; the game files list 0.25 seconds. |
| E: Lunar Rush | Assumption | Used only on a target with Moonlight, unless Crescent Strike is not learned. The dash and the 0.25 seconds in the game files are not counted. |
| R: Moonfall | Assumption | One champion is hit. The short pull does not stop the enemy. |

### Viego

| Name | State | What is assumed or missing |
| --- | --- | --- |
| Passive: Sovereign's Domination | Not simulated | Possession starts after a kill, so it does not matter in a fight against one enemy. |
| Q: Blade of the Ruined King | Assumption | The cast takes 1.4 times the wind-up of an attack (from the wiki, not the game files). The second strike counts as on-hit damage. |
| W: Spectral Maw | Assumption | Released at once, with the shortest stun. |
| E: Harrowed Path | Assumption | Viego stays in the Mist for its whole duration. |
| R: Heartbreaker | Assumption | Used when the enemy is below half health. The 0.5 seconds of the cast are from the wiki, not the game files. |

### Jarvan IV

| Name | State | What is assumed or missing |
| --- | --- | --- |
| Passive: Martial Cadence | Verified |  |
| Q: Dragon Strike | Assumption | While the standard stands, every Dragon Strike pulls Jarvan to it and knocks the enemy up. The 0.4 seconds of the cast are from the wiki, not the game files. |
| W: Golden Aegis | Assumption | Used only when the enemy fights back; one champion is hit. The text does not say how long the shield lasts; the 4 seconds are the unnamed value next to it in the game files. |
| E: Demacian Standard | Assumption | Lands at once and Jarvan stays near the standard. |
| R: Cataclysm | Assumption | Lands after 0.25 seconds. |

### Trundle

| Name | State | What is assumed or missing |
| --- | --- | --- |
| Passive: King's Tribute | Not simulated | Heals when an enemy dies nearby, so it does not matter in a fight against one enemy. |
| Q: Chomp | Assumption | Used between two attacks. The bonus part does not critically strike. |
| W: Frozen Domain | Assumption | Trundle stays in the area for its whole duration. |
| E: Pillar of Ice | Not simulated | Deals no damage; the slow and the short knock back are not simulated. |
| R: Subjugate | Assumption | Heals for the damage before magic resist (from the wiki; the game text does not say it). What he steals is worked out when it is cast. |

### Xin Zhao

| Name | State | What is assumed or missing |
| --- | --- | --- |
| Passive: Determination | Verified | Both strikes of Wind Becomes Lightning count. |
| Q: Three Talon Strike | Assumption | Used between two attacks. The bonus damage does not critically strike. The 5 seconds to use it are from the wiki, not the game files. |
| W: Wind Becomes Lightning | Assumption | Slash and thrust both land at the end of the cast, which attack speed does not shorten. |
| E: Audacious Charge | Assumption | The charge takes no time. The data also holds a bonus from attack speed that no text explains; it is not applied. |
| R: Crescent Guard | Assumption | Opens the fight. Protection from distant enemies is not simulated. |

### Vi

| Name | State | What is assumed or missing |
| --- | --- | --- |
| Passive: Blast Shield | Assumption | Vault Breaker and Relentless Force give the shield. Cease and Desist does not, as the wiki says. |
| Q: Vault Breaker | Assumption | Always charged for the full 1.25 seconds; the dash takes no time. |
| W: Denting Blows | Assumption | Attacks and Vault Breaker count. The armor is reduced after the bonus damage. |
| E: Relentless Force | Assumption | Used between two attacks. Only the attack damage part critically strikes. Haste shortens the time to get a charge back. |
| R: Cease and Desist | Assumption | Lands after the cast; the dash is not counted. |

### All other champions

They fight with basic attacks, items and runes only, and the Build Lab says so.

### Attack wind-up

The game files give no wind-up for: Alistar, Fiddlesticks, Karthus, Volibear. For these 30% of the attack period is used, and the Build Lab lists it as an assumption.

## Items

| Name | State | What is assumed or missing |
| --- | --- | --- |
| Abyssal Mask | Verified |  |
| Actualizer | Not simulated | Only the stats of this item are counted. |
| Archangel's Staff | Not simulated | Only the stats of this item are counted. |
| Ardent Censer | Not simulated | Only the stats of this item are counted. |
| Axiom Arc | Verified | Works after a kill. |
| Bandlepipes | Not simulated | Only the stats of this item are counted. |
| Banshee's Veil | Not simulated | Only the stats of this item are counted. |
| Bastionbreaker | Verified |  |
| Berserker's Greaves | Verified |  |
| Black Cleaver | Verified |  |
| Blackfire Torch | Not simulated | Only the stats of this item are counted. |
| Blade of The Ruined King | Verified | Reads the health the target had before the attack. The slow is not simulated. |
| Bloodletter's Curse | Not simulated | Only the stats of this item are counted. |
| Bloodthirster | Verified |  |
| Boots of Swiftness | Verified | Slows are not simulated. |
| Chempunk Chainsword | Verified |  |
| Cosmic Drive | Not simulated | Only the stats of this item are counted. |
| Cryptbloom | Not simulated | Only the stats of this item are counted. |
| Dawncore | Not simulated | Only the stats of this item are counted. |
| Dead Man's Plate | Assumption | Fully charged at the start of the fight. |
| Death's Dance | Assumption | The delayed damage arrives in three equal parts, one per second. |
| Dusk and Dawn | Not simulated | The extra on-hit strike is not simulated. |
| Echoes of Helia | Not simulated | Only the stats of this item are counted. |
| Eclipse | Verified |  |
| Edge of Night | Verified |  |
| Endless Hunger | Not simulated | The game data gives two formulas for the Ability Haste and does not name them. |
| Essence Reaver | Verified |  |
| Experimental Hexplate | Verified |  |
| Fiendhunter Bolts | Assumption | 80% applies to the whole critical strike; the extra 15% true damage is counted before the target's armor. |
| Force of Nature | Not simulated | The magic resist stacks are not simulated. |
| Frozen Heart | Verified |  |
| Gluttonous Greaves | Verified | Omnivamp from earlier takedowns is not counted. |
| Guardian Angel | Not simulated | The revive is not simulated. |
| Guinsoo's Rageblade | Assumption | Counting to the third attack starts once all stacks are up. |
| Heartsteel | Assumption | Charging starts with the fight. Health collected earlier in the match is not counted. |
| Hexoptics C44 | Not simulated | How the bonus grows with distance is not in the data. |
| Hextech Gunblade | Verified |  |
| Hextech Rocketbelt | Not simulated | Only the stats of this item are counted. |
| Hollow Radiance | Assumption | The first tick comes one second after the first hit. |
| Horizon Focus | Not simulated | Only the stats of this item are counted. |
| Hubris | Verified | Works after a kill; earlier kills are not counted. |
| Hullbreaker | Verified |  |
| Iceborn Gauntlet | Verified | The slowing field is not simulated. |
| Immortal Shieldbow | Verified |  |
| Imperial Mandate | Not simulated | Only the stats of this item are counted. |
| Infinity Edge | Verified |  |
| Ionian Boots of Lucidity | Verified | Only affects summoner spells. |
| Jak'Sho, The Protean | Verified |  |
| Kaenic Rookern | Verified | The shield is up at the start of the fight. |
| Knight's Vow | Verified | Needs an ally. |
| Kraken Slayer | Assumption | Bonus from missing health grows evenly from 0 to 75%. |
| Liandry's Torment | Not simulated | Only the stats of this item are counted. |
| Lich Bane | Not simulated | Only the stats of this item are counted. |
| Locket of the Iron Solari | Not simulated | The active is not simulated. |
| Lord Dominik's Regards | Assumption | Bonus grows evenly with bonus health up to 1500. |
| Luden's Echo | Not simulated | Only the stats of this item are counted. |
| Malignance | Not simulated | Only the stats of this item are counted. |
| Manamune | Not simulated | The mana formula is not readable in the data. |
| Maw of Malmortius | Verified |  |
| Mejai's Soulstealer | Not simulated | Only the stats of this item are counted. |
| Mercurial Scimitar | Not simulated | The active is not simulated. |
| Mercury's Treads | Verified |  |
| Mikael's Blessing | Not simulated | Only the stats of this item are counted. |
| Moonstone Renewer | Not simulated | Only the stats of this item are counted. |
| Morellonomicon | Not simulated | Only the stats of this item are counted. |
| Mortal Reminder | Verified |  |
| Nashor's Tooth | Verified |  |
| Navori Flickerblade | Verified |  |
| Overlord's Bloodmail | Assumption | Attack damage grows evenly with missing health, full at 70% missing. |
| Phantom Dancer | Verified | Only affects movement. |
| Plated Steelcaps | Verified |  |
| Profane Hydra | Assumption | Active used on cooldown, without a cast time. |
| Protoplasm Harness | Not simulated | Lifeline of this item is not simulated. |
| Rabadon's Deathcap | Not simulated | Only the stats of this item are counted. |
| Randuin's Omen | Verified | The active slow is not simulated. |
| Rapid Firecannon | Assumption | The first attack is charged; the recharge rate is not in the game data, so it fires once. |
| Ravenous Hydra | Assumption | Active used on cooldown, without a cast time. |
| Redemption | Not simulated | Only the stats of this item are counted. |
| Riftmaker | Not simulated | Only the stats of this item are counted. |
| Rod of Ages | Not simulated | Only the stats of this item are counted. |
| Runaan's Hurricane | Verified | Extra bolts need more targets. |
| Rylai's Crystal Scepter | Not simulated | Only the stats of this item are counted. |
| Serpent's Fang | Verified |  |
| Serylda's Grudge | Verified | The slow is not simulated. |
| Shadowflame | Not simulated | Only the stats of this item are counted. |
| Shurelya's Battlesong | Not simulated | Only the stats of this item are counted. |
| Sorcerer's Shoes | Verified |  |
| Spear of Shojin | Assumption | Passives of the champion that work through attacks are not amplified. |
| Spirit Visage | Verified |  |
| Staff of Flowing Water | Not simulated | Only the stats of this item are counted. |
| Statikk Shiv | Assumption | The first attack is charged; the recharge rate is not in the game data, so it fires once. |
| Sterak's Gage | Verified |  |
| Stormrazor | Assumption | The first attack is charged; the recharge rate is not in the game data, so it fires once. |
| Stormsurge | Not simulated | Only the stats of this item are counted. |
| Stridebreaker | Assumption | Active used on cooldown, without a cast time. The slow is not simulated. |
| Sundered Sky | Assumption | 80% applies to the whole critical strike damage. |
| Sunfire Aegis | Assumption | The first tick comes one second after the first hit. |
| Terminus | Assumption | The first attack is Light. |
| The Collector | Verified |  |
| Thornmail | Verified |  |
| Titanic Hydra | Assumption | The active adds its 4% to the normal 1% of the next attack and resets the attack. |
| Trinity Force | Verified |  |
| Umbral Glaive | Not simulated | Needs time out of sight. |
| Unending Despair | Verified |  |
| Void Staff | Verified |  |
| Voltaic Cyclosword | Assumption | The first attack is charged; the recharge rate is not in the game data, so it fires once. |
| Warmog's Armor | Verified | The healing only works out of combat. |
| Whispering Circlet | Not simulated | Only the stats of this item are counted. |
| Winter's Approach | Not simulated | Only the stats of this item are counted. |
| Wit's End | Verified |  |
| Youmuu's Ghostblade | Verified | Only affects movement. |
| Yun Tal Wildarrows | Verified |  |
| Zeke's Convergence | Not simulated | The storm is not simulated. |
| Zhonya's Hourglass | Not simulated | Only the stats of this item are counted. |

## Runes

| Name | State | What is assumed or missing |
| --- | --- | --- |
| Ability Haste | Verified |  |
| Absolute Focus | Verified |  |
| Absorb Life | Verified | Works on a kill. |
| Adaptive Force | Verified |  |
| Aftershock | Verified |  |
| Approach Velocity | Verified | Has no effect inside a fight. |
| Arcane Comet | Not simulated | The comet can miss and its cooldown formula is not readable. |
| Attack Speed | Verified |  |
| Axiom Arcanist | Not simulated | Which ultimates count as area damage is not in the data. |
| Biscuit Delivery | Verified | Has no effect inside a fight. |
| Bone Plating | Assumption | The block is taken off after armor and magic resist. |
| Cash Back | Verified | Has no effect inside a fight. |
| Celerity | Verified | Only affects movement. |
| Cheap Shot | Assumption | Counts stuns, fears and suppression. Slows are not simulated. |
| Conditioning | Verified |  |
| Conqueror | Verified |  |
| Cosmic Insight | Not simulated | Item Haste is not applied to item cooldowns. |
| Coup de Grace | Verified |  |
| Cut Down | Verified |  |
| Dark Harvest | Verified |  |
| Deathfire Touch | Not simulated | Which abilities count as area damage is not in the data. |
| Deep Ward | Verified | Has no effect inside a fight. |
| Demolish | Verified | Has no effect inside a fight. |
| Electrocute | Verified |  |
| First Strike | Assumption | The attacker opens the fight, so First Strike is active for the first 3 seconds. |
| Fleet Footwork | Assumption | The first attack is charged; the recharge rate is not in the game data, so it fires once. |
| Font of Life | Verified |  |
| Gathering Storm | Verified |  |
| Glacial Augment | Verified | Lowers damage to allies, not in a duel. |
| Grasp of the Undying | Verified | Health from earlier procs in the match is not counted. |
| Grisly Mementos | Verified | Has no effect inside a fight. |
| Guardian | Not simulated | Not simulated. |
| Hail of Blades | Assumption | Starts with the first attack and lasts three attacks; attack resets do not add more. |
| Health | Verified |  |
| Health Scaling | Verified |  |
| Hextech Flashtraption | Verified | Has no effect inside a fight. |
| Jack Of All Trades | Not simulated | The force at 5 and 10 stacks is not named in the data. |
| Last Stand | Assumption | Grows evenly between 60% and 30% health. |
| Legend: Alacrity | Verified |  |
| Legend: Bloodline | Verified |  |
| Legend: Haste | Verified |  |
| Lethal Tempo | Assumption | The bonus damage starts with the first attack made at full stacks. |
| Magical Footwear | Verified | Has no effect inside a fight. |
| Manaflow Band | Not simulated | Mana is not tracked across the match. |
| Move Speed | Verified | Only affects movement. |
| Nimbus Cloak | Verified | Only affects movement. |
| Overgrowth | Not simulated | Health collected during the match is not known. |
| Presence of Mind | Not simulated | The mana formula is not readable in the data. |
| Press the Attack | Verified |  |
| Relentless Hunter | Verified | Has no effect inside a fight. |
| Revitalize | Verified |  |
| Scorch | Verified |  |
| Second Wind | Assumption | Heals in ten equal parts; the missing health is read when the damage lands. |
| Shield Bash | Not simulated | Not simulated. |
| Sixth Sense | Verified | Has no effect inside a fight. |
| Stormraider's Surge | Verified | Only affects movement. |
| Sudden Impact | Verified |  |
| Summon Aery | Not simulated | How long Aery needs to return is not in the data. |
| Taste of Blood | Verified |  |
| Tenacity and Slow Resist | Verified |  |
| Time Warp Tonic | Verified | Has no effect inside a fight. |
| Transcendence | Verified |  |
| Treasure Hunter | Verified | Has no effect inside a fight. |
| Triple Tonic | Verified | Has no effect inside a fight. |
| Triumph | Verified | Works on a takedown. |
| Ultimate Hunter | Verified | Bounty Hunter stacks are not counted. |
| Unflinching | Verified |  |
| Unsealed Spellbook | Verified | Has no effect inside a fight. |
| Waterwalking | Verified | Only in the river; the fight is not placed on the map. |
