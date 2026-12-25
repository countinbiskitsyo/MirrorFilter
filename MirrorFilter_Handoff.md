# MirrorFilter — Handoff

**Current version:** Web v5.277
**Game patch:** current with PoE2 0.5.5 (Forbidden Rites) — **1.0 launches Dec 11**, see §7
**Live site:** https://countinbiskitsyo.github.io/mirrorfilter/
**Repo:** github.com/countinbiskitsyo/mirrorfilter

Replaces the v5.227 handoff. The save system was rebuilt from scratch between
5.249 and 5.254 — read §4 before touching it.

---

## 1. WHAT THIS IS

A browser-based PoE2 loot filter editor. **One self-contained `index.html`**
(~1.94 MB), deployed to GitHub Pages. No build step. Upload the file, hard
refresh, done. Rollback = revert one file.

The user (Adamg) maintains a real 364-rule filter with it and plays the game
with the output. **The exported `.filter` is the only thing that reaches the
game — everything else is editor.**

---

## 2. HOW TO WORK ON IT

The repo carries **this handoff, `extract_basedata.js` and `index.html`**, so a
new session can pull everything without the user uploading anything:

```
B=https://raw.githubusercontent.com/countinbiskitsyo/mirrorfilter/main
curl -sL -o index.html              $B/index.html
curl -sL -o MirrorFilter_Handoff.md $B/MirrorFilter_Handoff.md
curl -sL -o extract_basedata.js     $B/extract_basedata.js
```

Check line 3's version against this doc. If it's newer, trust the file and ask.

**Playwright:** `npm install playwright`. The chromium path MOVES between
sandbox resets — find it, never hardcode:
```
find /opt/pw-browsers -name chrome -type f
# currently /opt/pw-browsers/chromium-1243/chrome-linux64/chrome
```

**Sandbox network** reaches package registries + GitHub only. poe.ninja,
poe2db and the Cloudflare Worker are unreachable.

### ALWAYS write files through a temp file
A crashing edit script truncated `index.html` to 0 bytes TWICE this session,
and once the empty file was copied to outputs before anyone noticed. Use:
```python
def safe_write(path, text):
    assert text and len(text) > 100000, "small write refused"
    tmp = path + '.tmp'; open(tmp,'w',encoding='utf-8').write(text)
    if os.path.getsize(tmp) < 100000: os.remove(tmp); raise SystemExit("too small")
    shutil.move(tmp, path)
```
Both truncations came from **lone-surrogate emoji escapes** (`\uD83D\uDCBE`)
in a Python string — invalid in Python. Use the real character or `\U0001F4BE`.

### Validate after every edit
```
node -e "const h=require('fs').readFileSync('index.html','utf8');
[...h.matchAll(/<script>([\s\S]*?)<\/script>/g)].forEach((m,i)=>{
  try{ new Function(m[1]); console.log('block',i,'OK'); }
  catch(e){ console.log('block',i,'ERROR:',e.message); }});"
```

### Export-parity test after any change that isn't deliberately output-affecting
```js
await pg.evaluate(()=>loadExampleFilter());
const g = generateFilter(S,'T','T');   // returns a TUPLE; text is g[0]
```
Expect 364 rules, 291 Show, 3 Hide, 0 bare BaseType lines.

### Test gotchas that each cost a debug cycle
- Dismiss BOTH first-run prompts: `#_bkNever`, then the button matching `/No thanks/i`.
- Hidden elements return empty `innerText` — use `textContent`.
- `page.click('text=...')` collides with repeated labels. Use `page.evaluate`.
- `parseFilterText()` returns `section_tree` (snake_case), not `sectionTree`.
- The tab is `viz`, not `stats`. There is no `renderAll()`; use
  `saveState(); renderList(); renderEditor(byId(activeId));`
- **String-replace edits can hit the WRONG function.** A block meant for
  `applyMirrorRarity` landed in `updateSidebarColorMode` because it matched the
  first `saveState(); renderList();` in the file. Anchor on something unique,
  then verify which function the line ended up inside.

---

## 3. ARCHITECTURE LANDMARKS

**Two `<script>` blocks.** Block 0 = engine (parser, `generateFilter`,
`buildMeta`, the backend shim IIFE, `window.MF_WEB`). Block 1 = UI (`S` state,
rendering, `CHANGELOG`, `__MF_BASEDATA__`, `__MF_DEFAULT_TODO__`).
A top-level `const` is shared across blocks, but anything inside the block-0
IIFE (e.g. `_dirHandle`) is invisible outside — route through `window.MF_WEB`.

**Key globals**
- `S` — whole editor state, persisted to IndexedDB by `saveState()`.
  IndexedDB uses structured clone, so **FileSystemDirectoryHandles survive** in
  state; JSON would drop them.
- `ALL_BASETYPES` — hand lists **unioned with `__MF_BASEDATA__` keys** (3,778).
  One extractor run after a patch now updates names AND tooltips.
- `__MF_BASEDATA__` — 1,744 bases, **generated, do not hand-edit** (§6).
- `LEAGUE_TIMELINE` — single source of truth for leagues.

**Section ids vs display paths.** Rule `.section` holds an **id**. Imported
Magic/Normal sections carry auto-generated `sec_xxx` ids while Rare ones carry
readable paths, so **ids cannot be compared across trees**. Use `secPath(id)`.

---

## 4. THE SAVE SYSTEM — READ THIS FIRST

### The bug that defined it
`fsEnsurePerm()` did:
```js
if (await h.requestPermission(opts) === "granted") return true;
```
`requestPermission()` requires **transient user activation**. By the time a save
reaches that line several `await`s have passed, the click's activation has
expired, and browsers then **neither grant nor reject — the promise never
settles**. Every caller waits forever. That is the "infinite loop" on
Quick-Save and Auto-Tier, and it had been failing silently for months before the
5.241 busy banner made it visible.

It is now raced against a 2.5s timeout. **Never await `requestPermission()`
bare.**

### Consequences, now load-bearing
1. **Downloads are the primary route.** `downloadFilterFile()` and
   `downloadFullBackup()` use plain blob links and **never touch the File
   System Access API**, so they cannot fail on permissions.
2. **The welcome box's three cards ARE the actions** — ① downloads the
   `.filter`, ② the full backup, ③ restores. That screen is the whole save UI.
3. **Quick-Save** tries a linked folder only if one is healthy, races it
   against a 4s timeout, and otherwise downloads.
4. **Resources → Saving Your Work is now three buttons.** The folder setup is
   collapsed behind an optional toggle.

### Open design question (user's words)
*"Unless we can define the specific locations… but then wouldn't that be getting
us back to where this relink problem started?"* — **Yes.** Any "pick a folder"
feature means the File System Access API means the same failure. The user has
provisionally decided the Resources save section no longer earns its place.
**Deleting it is a reasonable next task.** Keep the three cards.

### Things that look like bugs and are not
- A location showing ✓ does **not** prove permission is live — it used to mean
  only "a handle object exists". It now probes `queryPermission`, but a stale
  handle can still appear healthy. Re-link is on EVERY location for this reason.
- Downloads land in Downloads, not the game folder. That is the trade: one
  manual move in exchange for working every time.

---

## 5. LOAD-BEARING SAFETY SYSTEMS — DO NOT REGRESS

1. **Empty condition lists emit nothing** (guard in `generateFilter`).
2. **Rules losing all BaseTypes to league filtering are commented out.**
3. **Section identity (`@id:` tags).** `healSectionIdentity` must stay a no-op
   on clean data.
4. **An unrecognised BaseType stops PoE2 loading the filter entirely.**
5. **Mirror previews before writing** and re-derives its plan on Apply.
6. **Tooltips never invent data** — a base absent from `__MF_BASEDATA__` shows
   no stats. Keys are omitted, never zero-filled.
7. **Busy states cannot stick** — 20s watchdog clears them and opens
   `showStallHelp()`.

---

## 6. BASE-ITEM DATA — GENERATED

`__MF_BASEDATA__`: 1,744 bases, all 29 classes, from **poe2db.tw**, generated by
`extract_basedata.js`. Verified against a real in-game item (Sectarian Crest
Shield = 61 Armour / 19 ES / Level 33 / 27 Str / 27 Int).

Schema — key ABSENT when the base lacks that stat:
`b`=block% `a`=armour `e`=evasion `s`=energyShield `w`=runicWard
`pd`=physDamage `c`=crit% `aps`=attacksPerSec `rg`=range `p`=[other]
`lv`=level `st`/`dx`/`it`=attribute reqs `im`=implicit

**After a patch:** re-run the script, diff, paste over the block, **and update
`BASEDATA_PATCH` / `BASEDATA_GENERATED`** or the staleness badge lies.

### Writing a poe2db parser — six attempts, read this
**The stat LABEL is itself a hyperlink:**
```html
<div class="property"><a ...>Armour</a>: <span>61</span></div>
```
Flattening the page to text ALWAYS separates label from value and splits
"Block chance" in half. **Line-based parsing cannot work.** Parse the HTML
structure per item card, stripping tags only *within* one `property` div.
Base items carry `class="whiteitem"`, uniques `class="UniqueItem"`.
**Get the real HTML first** (`--raw --debug`) and test against it.

---

## 7. 1.0 PREP (Dec 11)

Launch-day checklist — short, because the tool is parameterised:
1. **`LEAGUE_TIMELINE`** — append the new league (name must match poe.ninja).
2. **`GAME_PATCH_BASELINE` / `GAME_PATCH_LEAGUE`.**
3. **Run `extract_basedata.js`**, paste, update `BASEDATA_PATCH` /
   `BASEDATA_GENERATED`.
4. **Run the BaseType check** (Resources → Filter Cleanup Tools → Run check).
   **This is the one that matters.** A *renamed* BaseType stops PoE2 loading the
   filter entirely, and GGG renames things ("Breach Precursor Tablet" →
   "Breach Tablet"). `findUnknownBaseTypes()` lists every name in the user's
   rules that is not in the database.

**Cannot be prepared in advance:** new item *Classes*, and whether poe.ninja's
league naming shifts when PoE2 leaves early access.

---

## 8. OPEN ITEMS

- **1.0 pass is BATCHED, each batch needs the user's approval first** (his filter is ultra-organised; keep the 0.5.5 structure). Batch 1 (v5.256) done: Mirage Archer rename + retired-name removal prompt (`MF_BT_RETIRED`, `mfRetiredApply`, confirm dialog lists rules). Batch 2 (v5.257) done: user chose "no restructure" \u2014 `mfShieldApply` replaces "Shields" with Tower Shields/Crest Shields/Targes in place in all ClassOp "==" lists (71 rules in his 12-09 backup, only Class lines change). Batch 3a (v5.258): `MF_NEW_10` + `mfNewScan/mfNewApply` add new names to a section\u2019s Untiered rule via confirm prompt (applied names tracked in `S.__mf10Added`); only Soul Core of Vizoma so far. DONE in v5.259 (user chose C: all Legacy runes, old+new, 74 names, into Runes>Untiered, to be sorted by Auto-Tier; old names are 0.5.5 database names NOT verified against 1.0 \u2014 re-run the BaseType check once poe2db updates): was HELD: 11 new "Legacy of \u2026" runes \u2014 none of the ~80 existing Legacy runes are in his rules (only "Aldur\u2019s Legacy"), so asked him how he wants Legacy runes handled. Batch 3c (v5.277): new "Materials" section (after Splinters, cloned from Splinters styling, NO sound, only Untiered enabled) holding the 18 new 1.0 crafting materials; created by `mfNewApply` (`create` entry in `MF_NEW_10`); to-do seed `materials-add-sound` reminds the user to add a sound. User now plays STANDARD (Runes of Aldur ended) \u2014 league dropdown must be switched; availability logic treats Standard as "everything exists". Original plan was: Batch 2 shields \u2014 user wants shields SPLIT by the three classes (Tower Shields / Crest Shields / Targes) so each can be enabled/disabled as a section, like his defence-type split of Off-hands; layout not yet agreed. Hide rules + ~70 other rules list "Shields" in Class lists. Batch 3 new items per section with tier approval. Batch 4 crafting bases: handpicked from FilterBlade \u2014 user supplies names. Source of truth = his full backup JSON (not the old .filter).

- **1.0 base data NOT regenerated (v5.255).** ~120 new Act 5/6 bases not in `__MF_BASEDATA__`; run `extract_basedata.js`, paste, update `BASEDATA_PATCH`/`BASEDATA_GENERATED`, then Run check.
- **Shield classes unverified.** Patch notes: Tower Shields / Crest Shields / Targes are now classes. 5.255 offers to append them to rules using `Class "Shields"`. Confirm in-game hover whether `Shields` still matches; confirm the exact class strings.
- **League name `Conquerors of Wraeclast` unverified against poe.ninja.**
- **Renames handled:** Sword Spear→Bladed Spear, Rune of Acrobatics→Rune of Liberation (`MF_BT_RENAMES`: load migration + export mapping). Vision Rune "no longer obtainable" (kept).

- **T1 — Sacred Bloom's Class unconfirmed.** Placed in Omens. Sources disagree.
  A wrong Class fails SILENTLY (rule needs Class AND BaseType). In-game hover
  settles it.
- **Delete the Resources save section** — see §4.
- **~70 ward-only armour bases** have zero Armour/Evasion/ES (all converted to
  Runic Ward) so they match none of the defence rules and hit Fallthrough. The
  user fixed Off-hands with a "No Defence Based" rule
  (`BaseArmour <= 0, BaseEnergyShield <= 0, BaseEvasion <= 0`) — **confirmed
  working in game**. The same rule is still needed for the Armour section.
- **1b ghost sections** — bundled example gains 5 empty sections on round trip.
  Harmless, does not affect the real filter.

---

## 9. THINGS THAT BIT US

- **Awaiting `requestPermission()` bare.** §4. The single most expensive bug.
- **Testing a REIMPLEMENTATION instead of the real function.** Mirror's "create
  missing rules" was verified by a hand-rolled copy of the apply logic while
  the real `applyMirrorRarity` threw `made is not defined` and created nothing.
  **Call the actual function.**
- **Writing a parser against an imagined page.** Six failed versions.
- **Diagnosing from a mental model instead of evidence.** Two wrong diagnoses
  of the save hang (lapsed permission, then stale handles) before reading the
  code that actually ran. The user's screenshots were right both times.
- **Edits landing in the wrong function** via a non-unique anchor.
- **Lone-surrogate emoji escapes** truncating the file.
- **Editing `__MF_DEFAULT_TODO__` reached nobody** — the built-in list was only
  used when the user had NO saved list. Now a `seedIntoExisting` flag merges
  new items once; delivered ids are recorded so deletions stick.
- **One shared folder handle** used to back Export, every Multi-Location entry
  and disk auto-backup, so picking a folder for one silently re-pointed all.
  Fixed in 5.231 — each location keeps its own handle.
- **Double-escaped strings** printing raw `\u2713` on screen.
- **Curly apostrophes** from wiki paste don't match the database.

---

## 10. USER PREFERENCES

- Wants to know *why*, not just *what*. Explain reasoning and trade-offs.
- **Values honesty about uncertainty over false confidence — up front, not
  after it fails.** Say when something is untested.
- Cares about not breaking a working tool. Offer rollback, measure before/after.
- Dislikes wordiness in UI copy. Short lines, bold only what matters.
- Wants UI **scannable by label**, not prose read top to bottom.
- **Prefers simple things that always work over clever things that usually
  work.** This drove the entire save rewrite.
- Will run scripts and paste results back — a good channel for anything the
  sandbox cannot reach.
- Reports bugs with screenshots that are usually more accurate than my
  diagnosis. **Read them literally before theorising.**

## Patch-notes watch (v5.277)
- Worker source: worker/mirrorfilter-patchnotes-worker.js, deployed as its own Cloudflare Worker "mirrorfilter-patchnotes" (default URL https://mirrorfilter-patchnotes.adamandlisag.workers.dev, changeable in the dialog; stored in S.patchNotesWorker).
- Reads https://www.pathofexile.com/forum/view-forum/2212 (list) and view-thread/<id> (text). Browser extracts New X: / Added the X, a new / replaced / renamed / no longer obtainable lines.
- State: S.__pnSeenId, S.__pnLastCheck (3 h throttle), S.patchNotesOff. Never edits rules.
- Untested against the live forum from the sandbox: markup regex and Cloudflare bot protection are the risks.
- v5.277: primary source is the pathofexile2.com community posts JSON (S.patchNotesSource, pasted by user from DevTools; worker ?src= accepts only https://pathofexile2.com). Response {data:[{id,title,type:"patch_notes",tags,createTime,content:ProseMirror doc}],meta.pagination}. Post URL https://pathofexile2.com/community/post/<id>. Seen tracking keyed by source (S.__pnSeenSrc).

## v5.277
- mfNewScan treats a target rule with no BaseType array as a job; mfNewApply creates the array and toasts when nothing is pending.
- Header via mfRenderGameVer(): "data for PoE2 <GAME_PATCH_BASELINE> · latest: <S.__pnLatest.title>", amber ⚠ when S.__pnLatest.names (items + rename targets from the 6 newest posts) has names missing from ALL_BASETYPES. Click opens the patch-notes dialog.
- GAME_PATCH_BASELINE=1.0.1; basedataIsStale compares major.minor only.
