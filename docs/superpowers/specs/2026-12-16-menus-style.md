# Camp menus · 2.0.3

[Open the offline review](references/2026-12-16-menus/index.html) · [Approved direction](references/2026-12-15-camp-menu.html) · [Coverage](2026-12-15-house-skins-and-menus-design.md)

Start in **My gladiator**. Use **Shortcuts** or **•••** for the secondary screens, **Phone** for a 360 px frame and **Before** to compare against a game capture. The selector beside Before stages player, loading, empty, error, confirmation, overflow and visitor cases. Some cases apply to specific tabs. For example, try Inventory → Forge → Overflow, Home → Room → Empty, Shop → Confirm and Friends → Requests. The comparison controls, sample toggles and fixture links belong to the review only.

## Tokens

| Use | Values |
| --- | --- |
| Shell | Navy #11192a, rail #0f1726, well #0b1321, footer #101724. Over camp use a 70% midnight veil with a dark vignette. |
| Text | Parchment #fff0cf for headings, #f5f2e9 for body, #b5c5da for supporting copy, #ffcf79 for emphasis. Positive #a5e6b3, danger #ffa094, focus #97e3ff. Pair color with a word, check or icon. |
| Surfaces | Header #202b40 → #151e30 at 105°, card #202e44 → #152035 at 110°. Raised control #1d2b41. Rule #3a4b64. |
| Type | Georgia bold, 1.12 line height, 29/23/19 px for desktop headings, 20/18/17 on phones. Segoe UI with Arial fallback, 15/1.35 body, 14 controls, 13 supporting text, 11 uppercase labels with 1.45 px tracking. |
| Geometry | 1112 × 640 at 1280 × 720, centered. Wide up to 1420 with 12 px gutters. Phone 6 px outer gutter. Desktop rail 217 px. Panel padding 16–18 px, phone 10. Rhythm 4/6/10/14/18 px. |
| Edges | Outer 2 px #997545, radius 12 px (phone 9). Shadow 0 0 0 3px #070e1b, 0 15px 62px #030712a8. Cards 1 px rule, radius 7 px. Wells 6 px, buttons 5 px. |
| States | Hover #26364d with gold border. Keyboard focus 3 px cyan with 2 px offset. Press shifts 1 px. Disabled #a4b2c7 on #192437. Respect reduced motion. Touch targets 44 px with space around small glyphs. |

## Replacement map

Paths below start at `src/features/`. Keep each component’s data, access checks, labels and handlers. Replace its presentation.

| Component | Current owner | Behavior |
| --- | --- | --- |
| Illustrated rail and shell | shell/MenuRail.tsx, MenuSurface.tsx, shell.module.css, menus.ts | Pixel icon at 27 px and a label, selected inset 3 px gold on #493727 → #302c2a with chevron. Keep edge reveal, pin, directional placement, focus hints, zoom ± and reset. Keep Settings last. Shop opens Inventory on Featured. |
| Menu chooser | shell/MenuRail.tsx touch row | Two columns of labeled destinations. Compact Menu opens it, selection swaps panels, Escape returns focus. Below 1011 px the desktop rail collapses to named icons. Use the chooser at 700 px or less and on touch. |
| Sections and lists | paging/SectionPager.tsx, Pager.tsx, PageDots.tsx, paging.module.css | Heading, small ‹ and › hit areas and current / total above labeled tabs. Active gold #ffe3a1 → #eab056 with dark #211605 text. Disable end arrows. Center the active tab on narrow screens. Preserve full accessible names, distinct list paging, scroll preference and row focus. |
| Main action, More, Details | character/CharacterPanel.tsx, build/BuildPanel.tsx, inventory/InventoryPanel.tsx, shops/ShopCard.tsx | One prominent action per decision. Amber outline for navigation, solid gold for commit. Put secondary actions under More, explanations under Details. Keep current price, limits, blocked reasons and required confirmation visible. Show pending text and retain focus while busy. |
| Portrait and equipment | character/WornEquipment.tsx, CosmeticsTab.tsx, PotionsSection.tsx, GladiatorHistory.tsx, practice/practice.module.css | Illustrated identity at 41% beside rows. Stack below 670 px of content width. Preserve slot inspection, two-handed warnings, queued changes, point caps, practice and history filters. Keep the acted-on item paired with its displayed instance. |
| Forms and pickers | schedule/SchedulePanel.tsx, RotationsPanel.tsx, PvePicker.tsx, dungeon/DungeonPartyPanel.tsx, shell/SettingsPanel.tsx | Label above or beside a native field. Keep dirty, invalid, locked, save, pending, conflict, retry, cancel and undo paths. Show the running slot and first affected start. Reuse for the planned Activities entry after Schedule. |
| Grids and item cards | inventory/ItemPresentation.module.css, shops/ShopPanel.tsx, forge/ForgePanel.tsx, market/MarketPanel.tsx | Tile with rarity border, level and count. Stack the selected card on a phone and return to its tile on close. In the Arena box, flex-wrap **between** label and value, 12 px column gap. Label uses nowrap and normal word breaking. Right-align the value and let it move down intact before any label splits. |
| Support and homes | supporter/SupporterShop.tsx, homes/HomeOwnerPanel.tsx, homes.module.css | Preserve purchase status, fitting room and return to Cosmetics. Preview, equipped and owned are distinct. Guest view hides owner controls, costs and editing. Preserve expired-access and invitation paths. |
| Ranked rows and results | arena/StandingsPanel.tsx, ArenaPanel.tsx, tournaments/TournamentPanel.tsx, results/ResultsPanel.tsx, DungeonRewards.tsx, bouts/bouts.module.css | Keep rank, name, eligibility and outcome legible. Distinguish pending, bye, revealed, credited, archived and replay expired. Preserve viewer-specific return routes. |
| Social cards | character/RosterPanel.tsx, ProfileCard.tsx, ProfileCompare.tsx, friends/FriendsPanel.tsx, showoff/ShowoffCard.tsx | Search by name, keep camera and visit actions distinct. Hide private details. Preserve invitation, pending, accepted, blocked and revoke states. |
| Secondary sheets and dialogs | shell/CornerChip.tsx, messages/MessagesPanel.tsx, feedback.module.css, game-info/GameInfoPanel.tsx, daily-reward/DailyRewardButton.tsx, season-pass/SeasonPassCard.tsx, away-summary/AwaySummaryDialog.tsx | Same frame and rows. Show unread, claimable, claimed and locked text explicitly. Keep feedback and owner tools scoped to authorized accounts. Restore scroll, originating tab and opener on return. |
| Nested controls | roles/RolePicker.tsx, titles/TitlePicker.tsx, replay/ReplayBar.tsx, arena/BattleReplay.tsx, shell/SceneOverlay.tsx | Selected radio and name, visible lock reason. Modal traps focus. Escape closes only the top picker and prevents the shell’s Escape. Replay keeps seek, speed, previous/next, combat log, result and Back. |

Keep the saved `cloudiator.menu.v1` values, label settings and visitor gates in production. The study stores only separate review preferences. No eligible data gets an empty message, a failed read gets Retry, and confirmed or pending status survives a background refresh.
