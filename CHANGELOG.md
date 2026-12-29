# Changelog

All notable changes to Forgor. Add new entries under **Unreleased**;
`npm run release X.Y.Z` turns that section into the new version.

## Unreleased

## 2.4.0 (2026-12-29)

### Added
- **Bitbucket** (1.10.0): **Branches**, next to Pull requests and Pipelines. The latest three branches of every project, or all active ones of the project you pick: the latest commit, the open pull request, the pipeline, the ticket, how far a branch is ahead and behind, and whether it has merge conflicts. Search, filter (mine, without a pull request, stale) and sort them (latest or oldest update, newest branch, name), copy a branch's name or delete it. Deleting needs an API token that also has `write:repository:bitbucket`: make a new one and add the account again in the plugin's settings.

### Changed
- **Crinkle** (0.4.0): the game updates by itself, never in the middle of a battle, duel or trade, and you play on where you were. Only when that keeps failing does its page ask you to update.
- **Gmail Forgor** (1.2.3): the number beside Gmail in the sidebar is now Gmail's own: the unread conversations in your Primary inbox. It counted the mails that came in while Forgor was running and weren't archived yet, so the two never matched.

### Fixed
- The arrow in dropdowns no longer sticks to the right edge, and looks the same everywhere.
- The buttons at the top of the notification list no longer stick out of a narrow panel.
- Pages in a window of their own are laid out exactly like in the main window. In **Crinkle** the pictures of your team were gone there.

## 2.3.4 (2026-12-23)

### Changed
- **Crinkle**: comes with game 0.6.0. You play with an account now: choose a password once and your save comes along, kept on the server, so you can go on playing on another computer. Playing needs internet. Also a new look, team duels (2 vs 2, 1 vs 2) and a new daycare; everything new is under What's new in the plugin's settings.
- **Crinkle** (0.3.0): when a new version of the game is out, its page says "You have to update" as soon as you're not in a battle, duel or trade. One click and you play on where you were; the rest of Forgor isn't interrupted. If the update doesn't work you can play on for now and try again later.

## 2.3.3 (2026-12-22)

### Added
- macOS: **Show macOS notifications while Forgor is in front** (Settings → Notifications, off by default): banners from macOS itself, also while you work in Forgor, instead of Forgor's own notice in the corner.
- macOS: clicking a notification opens what it's about, the same as clicking it in the bell's list: the Slack conversation, the mail, the ticket or the pull request. One that sums up several opens the list. This also works for plugins' notifications with an `open`.

### Fixed
- macOS: with the Slack, Gmail or T3 Code tab in use, Forgor's own notice for a new notification shows again; until now nothing showed at all.
- **Jira** (1.10.1): images in comments show again when Jira sends them without a file name (pasted ones, for example), instead of "Attachment (open in Jira)". Images in a description are matched the same way, so they can't be mixed up.
- **Jira** (1.10.1): "Open in Jira" opens Jira's own page when Forgor is your default browser: in a browser tab, or in your previous browser with the Browser plugin off. It opened the same ticket in Forgor again.
- macOS: tabs in a window of their own no longer sit under the window buttons, and the sidebar's arrows keep clear of them too. Since 2.3.2 the styles of **Crinkle** (0.2.1) also changed spacing and other details in the rest of Forgor; they now only apply to the game.

## 2.3.2 (2026-12-21)

### Changed
- **Crinkle** (0.2.0) now gets game updates on its own, without a Forgor update: the game is shared with the standalone Crinkle app, so both always play the same version. Every 30 minutes Forgor looks for a new version; when there is one, a notice, a button above your team in the sidebar and the plugin's settings offer Update, which swaps the new version in right away (no restart). The plugin's settings also show which version you play and what's new. Your save, your team and your player stay as they are.

## 2.3.1 (2026-12-17)

### Performance fixes
- macOS: Forgor's windows and the pages in them are freed again. Every check on a web page (the browser and Slack tabs look several times a second) kept a hold on the page and its window, so a closed window stayed in memory, hidden, for as long as Forgor ran.

### Fixed
- macOS: menus and popups over a web page (the HubSpot, Browser, Slack, Gmail and T3 Code tabs) can be clicked again. Since 2.3.0 the click went to the web page underneath.
- Opening a tab that lives in another window (the sidebar's Browser, a notification, a link) brings that window to the front again. Once the window held a browser tab, Slack, Gmail or T3 Code it stayed hidden behind the others.
- macOS: clicking the Dock icon or the menu bar icon's Open brings back a closed or minimised main window again, and the REC badge shows on the Dock icon while recording a meeting.

## 2.3.0 (2026-12-17)

### Added
- **Crinkle** (new built-in plugin, off by default; Crinkle 0.1.0): a crinkle-collecting game that runs next to your work. Its crinkle come from an API in PokeAPI's v2 format that's built into Forgor, the same for every player (without one, a small built-in starter set).
  - Pick a starter, keep a team of six and a PC; drag crinkle between them. Every crinkle has its own gender and size (shown with its height and weight), its form (for crinkle that come in several), its own picture (female and shiny ones included), its original trainer (you name yourself when you choose your starter), the ball it lives in, and friendship: the crinkle leading your team grows friendlier while Forgor runs, and some crinkle evolve once they're friendly enough (some only by day or by night). The PC has boxes of 60 that fill the space next to your team: you start with a Main box, add more with + (and name them), and switch with the box picker; drag a crinkle onto a box to move it there. Your team shows in the sidebar as one button that opens Crinkle (before you pick a starter: a "Play crinkle" button); there's no separate sidebar item.
  - The Dex lists every crinkle, move, ability and nature of the API; it slides up over your team and PC, with what you pick in the side panel. Hover a move, ability or nature anywhere for its details, click it to open it in the Dex. It starts as your collection, like the games: crinkle you haven't met are blank, ones you've seen show their name, picture and types, and ones you've caught show everything; switch to All to see every crinkle.
  - Wild crinkle arrive five at a time (a "!" with their number on your team in the sidebar, with leaves flying up from it), at 8:45, 12:00 and 16:30 on workdays, even while Forgor is closed; up to fifteen wait for you. Each arrival heals your team fully. Beat or catch them in a row for a streak: from 15 in a row, wild crinkle may have their hidden ability. Once you take a look, your team is locked until you fight it or let it go, so you can't swap in a counter.
  - Battle them with the main games' rules (turn order, damage, types, abilities, statuses), run away, or throw a ball to catch them. The crinkle that fought share the experience and get the effort values; they grow levels, learn moves (pick one to forget when they know four, also after a Rare Candy or an evolution outside battles) and evolve. Between arrivals your crinkle heal fully over an hour of running time. A battle picks up where it was after a restart.
  - Players: everyone who plays is in one list (the people button next to the Dex), with their battles won, crinkle caught, how much of the Dex they've caught and their strongest crinkle. Click a player to see them in the side panel. A dot shows who's playing: green while they have Crinkle open, orange while they're elsewhere in Forgor.
  - Duels: challenge another player from their panel; they get a notification and can accept or decline. You battle with your teams at their actual levels, fully healed, and nothing in either save changes: no experience, no fainting afterwards. The winner's duels won go up by one. Forfeit any time; a player who leaves for three minutes ends the duel without a winner.
  - Trading: ask another player to trade from their panel. Each of you offers up to one crinkle from your team or PC, up to four kinds of items from your bag and some coins, in any mix; you see the other's offer in full and say yes to the pair, and changing an offer asks both again. Drag a crinkle or items onto your offer; your only crinkle can't be traded away. The crinkle you get takes the place of the one you gave and keeps its original trainer and nickname; like the games, its friendship starts over, it gains 1.5× experience, and crinkle that evolve by trading evolve on arrival.
  - Items: win coins from battles (and from your first three duels a day), spend them in the shop (balls, potions, revives, status cures, PP restorers, a special item that changes every day, and an evolution item of the day: a stone, a sweet, a held item a crinkle evolves with), and use them from your bag, in battle or out. Wild crinkle sometimes hold an item, which you get when you beat or catch them. Crinkle can hold items (berries are eaten in battle, or used from the bag), some evolve with a stone or while holding an item, and special balls work the way they do in the games. Valuables like Nuggets and Pearls turn into coins when you find them. Held outside battles: a Lucky Egg gives 1.5× experience, an Amulet Coin doubles a battle's coins, a Soothe Bell makes friendship grow faster, and an Exp. Share gives its holder half the experience without fighting. Your first three duels a day sometimes give an item too: a held item for the winner (Leftovers, a Life Orb or a Choice item now and then), a berry for the loser.
  - Day, dusk and night: night is 16:30 to 8:45 (between the last and first arrivals), dusk 15:30 to 16:30. The time shows next to your team and in the sky of the grass and battles, crinkle that evolve by day or night follow it, and so does the Dusk Ball.
  - Breeding: the Daycare (a button at the top of the side panel) takes two crinkle, dragged in from your team or PC. When they can breed, a four-hour timer runs (also while Forgor is closed) and an Egg waits for you when it ends; take it out and the next timer starts. Eggs hatch in your team as you work (a crinkle with Flame Body or Magma Armor in the team makes that twice as fast); the sidebar shows them cracking, with a "!" when one is about to hatch, and it hatches while you have Crinkle open. What the baby inherits works like the games: its species from the mother (or the parent that isn't Ditto), three of the parents' strengths (five with a Destiny Knot, a Power item picks one), the nature of a parent holding an Everstone, the ability and hidden ability, moves both parents know and egg moves, the ball, and a better shiny chance when a parent came from another trainer. Eggs can be traded. The shop now always sells an Everstone and a Destiny Knot; Power items and the Ability Patch (switches a crinkle between its normal and hidden ability) show up as the daily special, and the Ability Patch is a rare duel prize. The Daycare is drawn as a little house, with the Egg appearing in a nest.
  - The PC shows just your crinkle's pictures, edge to edge, so they're bigger; dragging a crinkle (from the team, the PC or the Daycare) carries its picture.
  - Moves are never forgotten: a new move replaces one of the four, and every move a crinkle has known stays available. Click a move in its summary to swap another one in.
  - PC boxes can be renamed, reordered and removed when empty (the pencil next to the box list), and a box can be sorted by number, type or level.
  - Right-click a crinkle (team, PC or daycare) for a menu: its summary, Dex entry, rename, held item, moving it to the team, a PC box or the daycare, and letting it go (asked first).
  - Crinkle are drawn at their true size, so a small crinkle looks small next to a big one. Team cards show the level in the corner and the name on hover, with the crinkle standing on the ground.
  - The grass banner follows the time of day: the grass changes colour, the sun crosses the sky as the day goes on and sets at dusk, and the moon and stars come out at night.
  - The grass banner is always there now: calm while nothing waits, rustling with a Take a look button when wild crinkle arrive. The moon shows its real phase.
  - The battle field looks like the rest of the game: the live sky (sun, moon, stars, clouds) over the week's region on the horizon, the region's own ground (grass, sand or snow, drawn as shaded pixel art) and pixel platforms for both crinkle, all changing with the time of day.
  - Moves are animated in battles, with Pokémon Showdown's animations (every move, plus burns, poison, sleep, healing and the like) drawn with our own pixel-art effects: fireballs fly, lightning strikes, crinkle lunge and the ground shakes for Earthquake. What lasts stays on the field: rain, harsh sunlight, sandstorms, hail, snow and strong winds over the battle, electric, grassy, misty and psychic terrain on the ground, Trick Room and Gravity, screens like Reflect and Light Screen in front of a crinkle, Spikes, Toxic Spikes, Stealth Rock and Sticky Web around it, and a substitute doll in its place, each said like the games ("It started to rain!", "Pointed stones float in the air around the opposing team!"). Stat changes show rising or falling arrows, weather and hazard damage, Transform and the few moves without an animation of their own have ours.
  - Generation of the week: every week one generation is in season, the same for everyone, in a fixed order (one a week, then from the first again). Only the crinkle that generation introduced show up in the grass, plus crinkle with a form from its region(s), which always come in that form. The region's name sits in the banner's corner and its own scenery stands on the horizon (a lighthouse by the sea, a pagoda in autumn, a volcano island, snowy peaks, a city bridge and more).
  - Evolutions work like the games for many more crinkle: regional forms evolve their own way (and into their own form), some only in their region's week; evolving with someone in the team, by Attack against Defense, after walking (time spent leading your team), at the real full moon, after using a move often, taking recoil or damage, landing three critical hits in a battle, beating three of its own kind, with 999 coins, during a battle, after a duel, by a fixed 1-in-100 chance, and the one that leaves a second crinkle behind in a spare ball.
  - Duels give experience now (to the crinkle that faced each defeated foe); nothing else in your save changes.
  - Eggs keep a parent's regional form (from the parent holding an Everstone, else the mother).
  - The Dex opens with only the first generation unfolded.
  - Back and forward (the arrows, the shortcuts, mouse buttons, swipes) now step through what you looked at on the Crinkle page before going to the page before.
  - The moves a crinkle learns by levelling up and its egg moves now come from one main-series game, the newest it appears in, never from a spin-off (with the API's full move lists, the last game listed was often one). A form that only appears in spin-offs learns its species' usual moves. Moves your crinkle already know stay as they are.
  - A crinkle's summary takes less room: moves come first and the stats fold away. A player's page shows their strongest crinkle's artwork, whether they're online, and Challenge and Trade side by side.
- Proton Pass (1.1.0): the fill popup now works in the Slack, Gmail, Calendar, Meet, HubSpot and Keeper tabs too, not only in the Browser's: usernames, email addresses, passwords, one-time codes and passkeys, each only for the site the page is on. Switching Proton Pass on or off takes effect at once in tabs that are already open. While it's off, those pages sign in as before.
- **Opening apps from web pages** (Browser 1.1.0): buttons like Zoom's "Launch meeting", Teams' "Open in app", Spotify, Figma or an editor's "Open in VS Code" did nothing in Forgor. Now Forgor asks first, like Chrome. In a browser tab a bar says "<site> wants to open <app>" with Open and Cancel, and a tick to always allow that site to open that app; the lock in the address bar shows those choices and takes them away again (in a private tab they last until Forgor quits). In Slack, Gmail, Calendar, Meet, T3 Code, Hubspot, Proton Pass and Keeper a small dialog asks the same (Cancel, Always allow <site>, Open); the sites you always allow are listed in Settings → General, where × asks again. When no app on your Mac opens that kind of link, a note says so.
- Google Calendar (1.3.0): meeting reminders. Pick when in the plugin's settings (Remind me: when it starts, or 1, 2, 5, 10 or 15 minutes before; default 1 minute, or off). Only for meetings you're going to, never declined ones, and not for a call you're already in. With Forgor in front, the reminder also shows inside Forgor with a Join button. Switch "Meeting reminders" off on the plugin's card like any other notification.
- **Hubspot (1.4.0): unsaved changes, password-protected sites and pages that don't load** (macOS). A page with unsaved changes (HubSpot's page and blog editors) asks "Leave this page?" before it's left, whether by reloading (⌘R or the bar's button), going back, or Forgor's own buttons (Edit, Preview, Live, Site, Local, places, HubDB, switching environments); before, the changes were lost without a word. A password-protected site (a client's staging site) asks for a user name and password, again when one was wrong; the password goes straight from that dialog to the site, never through Forgor's page, and is forgotten when Forgor quits. Both are macOS sheets on the window. A page that doesn't load (a site that doesn't exist, no connection, a certificate that isn't trusted) shows why instead of a blank tab, with its address in the bar; Reload and Try again try that address again, Back goes to the page before. Sites with an untrusted certificate are never opened anyway in the Hubspot tab.
- **T3 Code (1.5.0): freeing the memory T3's page builds up** (macOS). After a few days T3 Code's page can use well over a gigabyte (1.6 GB was seen after three days). Over 1.5 GB an amber "Using 1.6 GB" chip shows in the T3 Code bar; click it to reload the page, which frees it. While the T3 Code tab hasn't been in front for ten minutes and no agent is working or waiting for you, Forgor reloads it by itself. Reloading stays on the thread you had open, and half-typed messages are kept (T3 Code saves them itself).

### Changed
- Plugin API: a `useQuery` `refetchInterval` now pauses while no Forgor window is focused (Forgor behind other apps or in the tray), and `refetchOnWindowFocus` refetches when one is focused again. Checks that must keep running in the background (notifications) belong in `start` with `queryClient.fetchQuery`.
- **New app icon**: an F made of the window's own panels (sidebar, top bar, a card), frosted glass with a soft light behind each one and the sidebar's three dots, in Forgor's new look. The menu bar icon fills its whole space (it kept the app icon's margin and looked small).
- macOS builds are for Apple Silicon Macs only: Intel Macs are no longer supported.
- Forgor starts a little faster: Crinkle's game screen (team, PC, Dex, battles) loads the first time you open it instead of at every start. The sidebar team, wild crinkle arriving and duel or trade requests work as before without it.
- Jira (1.10.0): links to a Jira ticket on a site you've connected open the ticket's page in Forgor (from notes, todos and the Overview, and from Slack and Gmail when Forgor is your default browser) instead of a web page.
- Bitbucket (1.9.0): pipelines show each run's state with Stop or Rerun and a link to the run in Bitbucket, no longer its steps and logs (those are in Bitbucket). A running pipeline is checked every 15 seconds instead of 5.

### Performance fixes
- Closing a tab (Browser, Hubspot and the other web tabs) now ends its page in WebKit too: some kept running in the background and held on to their memory.
- Notes: a save no longer redraws the tab bar, the explorer tree or the links in the editor, and the editor works out its links, todo markers and list columns only when something changed, so typing in a long note stays smooth. Note lists load only what they show, and a folder's attachments are found without going through the whole vault.
- Jira and Bitbucket lists (the sidebar counts, the Overview, their pages) no longer ask Jira and Bitbucket every minute, also while Forgor sits in the background (Bitbucket started refusing requests): they refresh every 5 minutes while a Forgor window is in front, pause while none is, and refresh when you come back. The Overview's refresh button still gets the latest at once, and notifications keep checking every 5 minutes in the background. A plugin's own timed refreshes (`api.app.useQuery`'s `refetchInterval`) pause the same way.
- Browser (1.1.0): the check on the tab in front (5 times a second) only runs while that tab is on screen or loading.
- T3 Code (1.5.0): the connection check every 5 seconds no longer starts a separate process, and agent updates no longer redraw lists that didn't change.
- AI chat (1.0.3): without its search model, the chat no longer rebuilt its index after every change in your notes and todos.
- Gmail and Slack todos: the sync only writes its state when something changed; Bitbucket asks for your workspaces once per refresh instead of once per list.
- Meeting recordings (1.0.4): starting a recording (in Forgor or from the tray) no longer freezes Forgor while the microphone and system audio open, which can take several seconds.
- Opening a link in your default browser no longer holds up Forgor while that browser starts.

### Fixed
- Gmail Forgor (1.2.2): with a dark theme, text in the reply and compose box was nearly unreadable (dark on dark). It's light again, and what you write still goes out as dark text. An opened mail also shows in the theme's colours at once, instead of a moment later.
- Browser (1.1.0) and Hubspot (1.4.0): the Web Inspector opened from a page's own menu (Inspect Element) covered the whole window, sidebar included; it stays inside the tab like the toolbar's Inspector button.
- Proton Pass and Keeper: in a window of its own, the toolbar panel showed in the main window, behind its page.
- Bitbucket (1.9.0): pull requests with merge conflicts say so again (the notice at the top of the pull request, Merge disabled). Bitbucket switched off the way Forgor asked in September 2026, so the notice never showed; Forgor now uses Bitbucket's own conflicts check.
- Copying text from Forgor in dark mode and pasting it into a light document (Google Docs, Word, a mail) gave white text on white. The copy now leaves the colors out; headings, bold, links and lists stay.
- Bitbucket (1.9.0): a pipeline Bitbucket halted (another pipeline was deploying to the same environment) shows as Halted, with Rerun, instead of paused with Stop.
- Switching tabs right after a menu, tooltip or notice closed over Slack, Gmail, Calendar, T3 Code, Hubspot or a browser tab could leave that page on top of the other tabs, where it stayed until you went back to its tab.
- After a menu or tooltip over Slack, Gmail, Calendar, T3 Code, Hubspot or a browser tab closed, the page could stay a still picture you couldn't click while something else in Forgor kept changing (a Hubspot terminal printing, a notice). It comes back right away now.
- Hubspot (1.4.0): pasting a longer text into a script's terminal (or typing a lot into a watch or dev server, which never reads it) froze all of Forgor, and Stop couldn't end the script anymore.
- Hubspot (1.4.0): on some large pages with accented text, Edit, Preview and Live kept waiting for good. Forgor also no longer downloads a whole large file just to find out whether it's a HubSpot page.
- Meeting recordings (1.0.4): deleting a recording also forgets the voices you named in it; they stayed and were still recognized in later meetings. A meeting note you trash elsewhere keeps them until you delete it from the Trash for good, since restoring it brings the recording back.
- Browser (1.1.0): when copying a download's address fails, Forgor says so instead of doing nothing.
- Leaving a video's fullscreen in Slack, Gmail, Calendar, Meet, Hubspot or T3 Code could leave that tab blank until Forgor restarted (browser tabs were already put back). Every tab is now put back, and quick clicks on a fullscreen video's controls work in all of them, not only in browser tabs.
- After a tooltip, menu or notice showed over Slack, Gmail, Calendar, T3 Code, Hubspot or a browser tab, what you typed no longer reached that page until you clicked it again. The keyboard goes back to the page when the tooltip or notice is gone (unless you clicked somewhere else in Forgor meanwhile).
- In Slack (Slack Forgor 1.3.2), Gmail, Calendar, Meet, Hubspot, T3 Code, Proton Pass (1.0.1) and Keeper (1.0.1), a page asking "Are you sure?" (a JavaScript confirm) was answered yes without showing anything, and page alerts and prompts never appeared. They show as a dialog on the window now. The download button of a PDF opened in those tabs works too.
- T3 Code (1.4.2): while T3 Code was still pairing with its server, switching to another tab could leave T3 drawn over that tab for several seconds. Pairing now happens in the background, gives up after 30 seconds, and a failure shows on the T3 Code page with Try again.

## 2.2.0 (2026-12-10)

### Added
- **Tab groups**: tabs of the same kind sit together (all browser tabs, all notes, Forgor's own pages, each plugin's) on a soft background of their own. A tab opened from another one of the same kind joins its group (a Jira ticket next to the Jira page).
  - Fold a group with the small arrow at its left (or right-click → Collapse group): it becomes one chip with an icon of each kind of tab in it and a count; click it to open it again. Drag the arrow or the chip to move the whole group, to another split view or out of the window, and a folded group stays folded.
  - Drag a tab out of its group: it stays inside the group and catches on its edge (which lights up) until pulled far enough, sideways or up and down, then lets go. Drop it in another group to join it, or in the middle between two groups to make a group of its own. Right-click → Remove from group / Close group.
  - The dragged tab itself follows the pointer (no second copy) and slides into place when dropped.
  - Middle-click a group (its background, its arrow or the folded chip) to close all its tabs: a small "Close N tabs?" asks right where you clicked (Enter confirms).
  - Groups and folds are remembered.
- The browser's **+** now sits right after the browser tab you're on, or after the last browser tab of a group you're not in; the new tab opens there, ready to type in.
- Menus, popovers, suggestion lists, the find bar, notices and the search popup share one look (rounded like the tab groups, a soft shadow, a short fade as they open).
- **Proton Pass** (new built-in plugin, off by default; Proton Pass 1.0.0; macOS): fills sign-in fields in the Browser's tabs from your Proton Pass logins, like its extension. Click a username, email or password field and a popup under it lists the logins saved for that site; pick one (click, or ↑/↓ and Enter) to fill the username and password. One-time code fields offer the code. Passkeys saved in Proton Pass sign you in too: when a site asks for a passkey, pick yours in the popup (or in the sign-in field's list on sites that offer passkeys there); new passkeys can't be saved to Proton from Forgor yet. A key button in the browser's toolbar opens Proton Pass's own app in a panel, searching for the site you're on. Needs Proton Pass's command line (`pass-cli`). Signing in once in that panel signs in both the panel and the filling. A site's logins are read when its popup shows them (so picking one fills at once) and forgotten two minutes later; they go straight to the page, never through Forgor's page, where plugins run.
- **Keeper** (new built-in plugin, off by default; Keeper 1.0.0; macOS): a Keeper button in the Browser's toolbar opens Keeper's web vault in a panel, searching for the site you're on. Several accounts side by side (your own vault and clients'), each staying signed in on its own: add them in the plugin's settings with the data center they live in, and switch at the top of the panel.
- **Pinned tabs**: right-click any tab → Pin tab. It moves to the start of the tab bar, with a small pin where its close button is (the button shows when you point at it). It stays pinned after a restart, Close other tabs leaves it open, and when you close it and open that page again (from the sidebar, search…), it comes back pinned in the same window and split view, between the same pinned tabs. Unpinned, a tab goes back into the tab group it came from (if that's still open).
- Browser tabs show a **speaker** while their page plays sound: click it to mute that tab (it shows crossed out while muted, and stays muted after a restart). Right-click a browser tab for **Duplicate tab** and **Mute tab**.
- Sites in the Browser can ask for your **location** (maps, store finders, weather; macOS): a bar asks "<site> wants to know your location" with Allow / Block, remembered per site and changeable in the lock's menu. The first time, macOS also asks whether Forgor may use your location at all.
- **Forgor as your default browser** (macOS): Browser plugin settings → Default browser → Make default. Links you click in other apps then open in a browser tab in Forgor (Slack and Gmail links in their own tabs). Without the Browser plugin they go to the browser you had before.
- Clearing cookies in the Browser (Clear browsing data, or a site's "Clear cookies and site data") reloads the tabs it affects, so you see the change right away.
- **Pop-up blocker** in the Browser (macOS), like other browsers: a window a page opens by itself (not from a click) is blocked, and "Pop-up blocked" shows in the address bar (in amber, pulsing as each one is blocked). Click it to open a blocked pop-up anyway (in a tab of its own) or "Always allow pop-ups on <site>"; the lock's menu has the site's choice too (Block / Allow). Sign-in windows you click open as before.
- **Downloads and History buttons** in the browser's toolbar, like Chrome's: History drops down the last 10 pages (click one, or ⌘-click for a tab behind) with "Show full history"; Downloads drops down your last 10 downloads, opens by itself when a download starts in the browser tab you're looking at, and turns while one runs. Each download opens with a click (a PDF, picture, video or text file in a browser tab of its own, like Chrome; anything else in its app), or shows in Finder; programs are only shown in Finder, never opened. **Downloads page** (⌥⌘L, or the toolbar's menu): every download from the browser, Slack, Gmail, Calendar, HubSpot and T3, grouped by day, searchable, remove one or clear the list (the files stay). Downloads from elsewhere still show their notice. The download button of a PDF opened in a browser tab works now (it did nothing): the PDF is saved in Downloads.
- Videos in the Browser's tabs can go **fullscreen** (YouTube's fullscreen button said "Fullscreen isn't supported in your browser"). In fullscreen the player's controls and its exit button take clicks (macOS's Live Text layer over the video used to catch them), and leaving puts the page back in its tab.
- **Browser** (new built-in plugin, off by default; Browser 1.0.0): web pages in Forgor's tabs. Every browser tab is a normal Forgor tab, so it works in split views and windows of their own, comes back after a restart and reopens with ⌘⇧T.
  - An address bar that also searches (Google, DuckDuckGo, Bing, Ecosia, Startpage or Brave Search: the plugin's settings), back, forward, reload and stop, a loading line, and the page's own title and icon on its tab.
  - ⌘T opens a new tab (changeable in Settings → Shortcuts), ⌘L goes to the address bar, ⌘R reloads, ⌘F / ⌘G find on the page, ⌘[ and ⌘] or a two-finger swipe go back and forward.
  - Links that want a new tab open as a new Forgor tab; ⌘-click or middle-click opens one behind the current tab. A site's sign-in pop-up opens as a small window and closes by itself.
  - ⌘+ / ⌘− / ⌘0 zoom a site, remembered per site. Tablet and phone widths, Responsive (any size, drag its edges, like the Hubspot tab), and the Web Inspector, also docked (it stays inside the tab's area and next to a narrower page; the Hubspot tab's too).
  - Downloads go to your Downloads folder.
  - **Open web links in Forgor** (the plugin's settings, off by default): links clicked in notes, todos and elsewhere open in a browser tab instead of your default browser. Slack and Gmail links keep going to their own tabs.
  - **Favourites**: the star in the address bar (or ⌘D) adds the page and lets you rename it or pick a folder, like Chrome: the folders you used lately are right there, and "Choose another folder…" opens the whole folder tree, where you can also make a new folder. A favourites bar under the address bar (⇧⌘B shows or hides it) with folders as menus; what doesn't fit goes in a » menu. ⌘-click or middle-click opens a favourite in a tab behind; a folder's "Open all in tabs" (or middle-click on it) opens everything in it. Manage them from the toolbar's menu → Favourites (a dialog): drag to reorder or into folders, rename, change the address, delete.
  - **History** of every page you visit (⌘Y): grouped by day, searchable, delete one visit, a whole site, or the last hour / today / 7 days / everything. Kept for 400 days.
  - **Suggestions** in the address bar as you type, from your open tabs (switch to it), favourites and history, ranked by how often and how recently you went there; the best one is completed in grey (Tab or → takes it, Enter goes there). The last row searches for exactly what you typed.
  - The **search popup** (⌘P / ⇧⌘F) finds open browser tabs, favourites and pages from the history too.
  - **Import** favourites and the last year of history from Chrome, Safari or Zen (each profile apart), from the toolbar's menu → Import from another browser. Forgor asks in a system dialog first. Safari needs Full Disk Access for Forgor (macOS's rule); the Import page shows how. Passwords and cookies can't be imported.
  - **New tab page**: the sites you visit most as tiles (remove one with its ×; "Show removed sites again" brings them back).
  - **Hold back or forward** (or right-click it) for the list of pages that way, to jump straight to one.
  - **Error pages**: a site that can't be found, a dropped connection or no internet shows what went wrong with Try again, instead of a blank page. A site whose certificate isn't trusted (expired, self-signed, wrong name) says so; "Proceed anyway (unsafe)" sits under Details and trusts it until Forgor quits. Plain http sites show "Not secure" in the address bar.
  - **Page dialogs and sign-ins** (macOS): a site's alert, confirm, prompt and "Leave this page?" show as Forgor dialogs (also when you close its tab with unsaved changes) ("Don't let this page show more dialogs" stops a page that keeps asking), and sites behind a user name and password (HTTP sign-in) ask for them.
  - **Camera and microphone** (macOS): a site asks first, in a bar under the toolbar (Allow / Block), remembered per site. The lock or warning icon at the start of the address bar shows the site's camera, microphone and zoom, changes them, and clears that site's cookies and data. Screen sharing uses macOS's own picker.
  - **Clear browsing data** (⇧⌘⌫, or the toolbar's menu): history, cookies and site data, cached files, for the last hour up to all time. Browser tabs keep their cookies apart from the Slack, Gmail, Calendar and HubSpot tabs (macOS 14 or newer), so this never signs you out there; you sign in to sites in browser tabs once more after updating.
  - **Private tabs** (⇧⌘P, or the toolbar's menu): cookies and site data forgotten when the tab closes, nothing in the history, no site icons kept; links from a private tab open in private tabs. A private tab doesn't come back after a restart or with "Reopen closed tab".
  - **Ad blocker** (macOS, on by default; the plugin's settings): AdGuard's own filter lists and code, so YouTube's video ads go too. Base, Tracking Protection and Dutch lists to start with, Cookie Notices and Annoyances to add; the lists update every day. The shield in the address bar shows how much was blocked on the page and turns blocking off for one site.
  - **Site notifications** (macOS): a site asks first, in a bar under the toolbar (Allow / Block), remembered per site; change it under the lock in the address bar, or forget it in the plugin's settings. An allowed site's notifications are Forgor's own: with Forgor's sound (unless the site wants it silent), and in the bell's list under Browser, where a click goes to its tab. A few per tab at a time, only while the site's tab is open, never from private tabs. "Site notifications" on the plugin's card switches them all off.
  - **Work log**: time in a browser tab is counted per site (github.com, mail.google.com…), without a folder. Private tabs aren't counted.
  - It runs on the system's web engine (Safari's on macOS, Edge's on Windows) with its own logins: not your other browser's, and no extensions. On Windows, page dialogs, sign-ins, error pages and clearing data are still the webview's own, and websites get no camera, microphone or notifications.
- **Middle-click a link** anywhere (Forgor's own pages, and Slack, Gmail, Calendar, HubSpot, T3 Code and browser tabs) to open it in a new tab: Slack and Gmail links in their own tabs, other links in a new browser tab right after the tab you clicked in, in its group, behind it (with the Browser plugin on; otherwise your default browser).
- ⌘R (Ctrl+R on Windows) reloads or refreshes the page you're on: it presses the page's refresh button (Overview, Todos, Jira, Bitbucket, Plugins, HubSpot, T3 Code) and reloads the Slack, Gmail and Calendar tabs, also while typing in them. Changeable in Settings → Shortcuts.
- The Todos page has a refresh button: Slack and Gmail todos are checked right away.
- Todos: make a todo a **subtask** of another ("Make subtask of…" in its panel) and a subtask a todo of its own again ("Make standalone todo"). In the Todos page and the Overview, drag a todo onto another to make it a subtask; in the Overview, drag a subtask out of its parent. Subtasks stay one level deep; each move can be undone from its notice.
- Notes (with Notion typing on): `[] ` at the start of a line makes a checkbox, and `-`, `[]`, `>` or `"` plus a space at the start of a list item or toggle title turns it into that kind.
- An open toggle's content has a soft background, so it's clear where you can type (class `toggle-body` for themes).
- Copy link next to "Open in Jira" and "Open in Bitbucket" on ticket and pull request pages.
- Google Calendar (1.2.0): meetings you declined stay in today's list, struck through with a plain Join, and never turn the meeting bar red; the bar shows a meeting you're going to first. Join for Teams and Zoom meetings from Outlook invitations (links in the description, Safe Links, newer Teams links).
- Hubspot (1.3.0): a "Blog listings" button in the bar (Design Manager moved under +). Live works on blog listing pages; Preview says why it can't.

### Changed
- Jira, Bitbucket, HubSpot, Gmail and Google Calendar errors are short and readable (no more HTML error pages), with a Retry button on pages.
- Bitbucket (1.8.0): pull requests you're a reviewer on are now "From colleagues" (Forgor can't tell whether your review is still pending).
- Exact (1.2.0): the answer language comes from the skill (English in the default skill), so an edited skill can ask for Dutch.
- Forgor's code now has a licence: the GNU General Public License v3.0 (`LICENSE`), which the ad blocker's AdGuard code needs.

### Fixed
- Backspace at the start of a list or checkbox item makes it a plain line, like Notion; the next Backspace joins it to the end of the line above. Before, it became an indented line under the item above.
- Gmail Forgor (1.2.1): with the dark theme on, mail you wrote, replied to or forwarded could go out with white text. Mail archived or deleted elsewhere leaves the list sooner; everything is checked again every 5 minutes and when you open the Gmail tab.
- Google Calendar: "Join with Google Meet" in the Calendar tab did nothing; it opens the call in the Meet tab again, in the right account.
- Slack Forgor (1.3.1): Open on a todo made from Slack shows that exact message, not just its channel.
- Bitbucket: pull requests with merge conflicts show it at the top of the page again, and Merge stays disabled.
- Clicking a notification, a search result or a link whose tab is in a window of its own brings that window to the front, also when it was behind the main window.
- macOS: a tab dropped within its own window on a monitor could still open a new window.
- macOS: the bottom of T3 Code, Slack, Gmail, Calendar, HubSpot and Browser tabs could be cut off in a window of its own after making that window smaller.
- The Browser's ad blocker could stay off after Forgor reloaded its plugins, until the next restart (YouTube showed ads).
- macOS: a tab dragged onto a window of its own on another screen (with a different scale, like a laptop's Retina screen and a monitor) opened yet another window instead of going in.

## 2.1.1 (2026-12-08)

### Added
- **Overview:**
  - A label row above the list (Key, Title, Status, Due…), always visible while scrolling. Click a label to sort by it (within the groups), again to reverse, a third time for the default order.
  - Subtasks are folded under their parent behind a small arrow with how many there are; open ones stay open. Searching for a subtask opens its parent.
  - Todos a plugin made from a Slack message or an email count under Slack Forgor / Gmail Forgor in the source filter and groups; "Todos" is only your own.
  - Work without a client gets a suggestion when its title, key, sender or channel names one of your clients (**→ Acme**), and **+ Client** on hover to pick any. For mail, Slack, pull requests and Jira tickets that links everything from the same sender's domain (or address), channel, repository or Jira board to that client from then on; your own todo just moves. **Undo** is in the notice; links can be removed in the folder's panel. (Gmail Forgor 1.2.0, Slack Forgor 1.3.0, Bitbucket 1.7.1, Jira 1.8.1)
  - **No client** at the bottom of the client rail: everything without a client, also in the work log.
- Folded sections stay folded when you come back to a tab or restart: the Overview's groups and subtasks, the work log's cards, Jira's sprints, backlog and swimlanes (Jira 1.8.1). Tabs also remember where you had scrolled (until Forgor restarts).
- Slack Forgor: an opt-in emoji reaction on the message a todo was made from (off by default, your choice of emoji, 👀 when the workspace doesn't have it). Never on your own messages or older saves, and never a reply. (Slack Forgor 1.3.0)
- Google Calendar follows Forgor's light or dark mode, inside Forgor only (your Google setting stays as it is). (Google Calendar 1.1.0)
- Plugins: `api.app.openLinks(urls)` opens a set of links the way a todo's "Open N links" does (Slack and Gmail links in Forgor, the rest together in one new browser window). The plugin guide has a recipe for a block of links with an "Open all" button.
- Google Calendar: Teams and Zoom links are recognised too; Join opens them in the browser. (Google Calendar 1.1.0)
- Work log: time in a Meet call goes to the folder named in the meeting's title ("Lucanet - Weekly check-in" → Lucanet). Only from now on.

### Changed
- Google Calendar's meeting bar turns red with Join only while you're missing a call that started: meetings without a call stay their normal color, and so does a call you left early (Rejoin is in the list). A Teams or Zoom call is red only for its first 10 minutes, since Forgor can't see whether you're in it.
- Mail and Slack conversations in the Overview go to the folder their sender or channel is linked to, like the todos made from them already did. A sender on free mail (or your own domain) can be linked by address. (Gmail Forgor 1.2.0, Slack Forgor 1.3.0)
- Slack Forgor: a done todo whose saved message comes back on Slack's list reopens instead of staying done; saving a message again after its todo was deleted makes a new todo. A todo from a DM says "Marc:", one from a group message "Marc in a group message:".

### Fixed
- T3 Code's page had its bottom-left corner cut off (rounded on the wrong side). (T3 Code 1.4.1)
- "Open in Slack" on a todo hung on Slack's "open in the app" page: Slack links now open inside the Slack tab directly.
- Opening a folder showed "The plugin "Slack Forgor" / "Gmail Forgor" ran into an error here" (with an error notice) for every folder without Slack or mail links. (Slack Forgor 1.3.0, Gmail Forgor 1.2.0)
- Hubspot's Tablet view showed sites' mobile layout when macOS shows scroll bars always: the scroll bar took 17 px of the 776. Tablet and Phone now give the page the full 776 / 375 px. (Hubspot 1.2.1)

## 2.1.0 (2026-12-07)

### Added
- **Google Calendar** (new built-in plugin, off by default): Google Calendar in a sidebar tab, signed in like in a browser, where you can do everything you do there. A **meeting bar** above Settings shows your next meeting today and how long until it starts (red once a meeting has started and you're not in it yet, green while you're in the call, with **Join** right on the bar while it's red); click it for today's meetings, with **Join** for those with a Google Meet link. Calls open in a **Meet tab**, highlighted while you're in the call; clicking the meeting bar during a call brings you back to it, and closing the tab leaves the call, and leaving the call in Meet closes the tab. Calendar's background takes Forgor's color (switch in the plugin's settings). The meeting bar reads today's meetings through Google (read-only), with the same Google accounts as Gmail Forgor: one added or disconnected in either plugin is in both. (Google Calendar 1.0.0, Gmail Forgor 1.1.0)
- The sidebar's Settings and Plugins are icons now, in one row with the notifications bell.
- Right-click a page in the sidebar to open it in a new window, or in one of Forgor's other windows. A tab's menu also has **Move to window** with every other open window, not only the main one.
- Downloads in Slack, Gmail, T3 Code and the Hubspot tab show a notice while the file downloads and when it's saved, with **Show in Finder**. T3 Code's downloads used to be cancelled. (Slack Forgor 1.2.0, Gmail Forgor 1.1.0, T3 Code 1.4.0, Hubspot 1.2.0)
- Jira tickets: replies show under the comment they answer, like on Jira's site, and **Reply** writes one in that thread. Your own comments and replies can be edited ("· edited" shows on changed ones) or deleted (after asking). (Jira 1.8.0)
- Hubspot: **HubDB** in the bar is a menu of the tables you pick per account (the gear chooses them from the account's tables); a click opens that table, and **All HubDB tables** goes to HubDB itself. (Hubspot 1.2.0)
- Hubspot: **Responsive** next to Desktop, Tablet and Phone: the page at any size, dragged at its sides, bottom or corners (double-click a handle for the whole height again). (Hubspot 1.2.0)
- Bitbucket: **Files changed** shows code in color, by the file's language, like Bitbucket. (Bitbucket 1.7.0)
- Jira board: filter by **Person** (or unassigned), **Status** and, on a scrum board's Active sprint tab, **Sprint** (any open sprint, also the next one; none picked = the active ones). Filters are kept per board folder. (Jira 1.8.0)
- Jira board: sub-tasks are grouped under their parent in swimlanes, like Jira's, instead of showing as cards of their own. Each parent is a row (click it to open the ticket, fold it with the arrow), with everything else in **Other work items** below. (Jira 1.8.0)
- Bitbucket: a pull request's **Pipelines** tab lists the runs on its branch, newest first, with each step and its log (the latest run's state shows on the tab, and running ones update by themselves). **Stop** a running pipeline or **Rerun** a finished one (the same branch, commit and pipeline). The Bitbucket page also has a **Pull requests | Pipelines** switch: Pipelines shows the last 5 runs of every repository (linked to a folder, or with your open pull requests), any branch, by project in the rail, with what's running counted; a run opens into its steps and logs, and its pull request opens from it. Needs an API token with the pipeline scopes `read:pipeline:bitbucket` and `write:pipeline:bitbucket`: an older token shows what's missing. (Bitbucket 1.7.0)

- Right-click a note in the explorer to open it in a new window, or in (or move it to) one of Forgor's other windows.
- Bitbucket: **Show all PRs** also lists review requests you already approved (for when the approver merges), marked Approved. Off by default. (Bitbucket 1.7.0)
- Slack and Gmail links open in Forgor's Slack and Gmail tabs while those plugins are on: in todos, notes, comments and descriptions. Settings → General → **Open links in Forgor** switches it off.
- Slack: messages you save in Slack, or move to its To-dos, can become Forgor todos (the plugin's settings: **Make todos from** To-dos, Saved or Both; off by default). Only what you save after turning it on; **Make todos of N from before** takes the older ones. Ticking one off in Forgor ticks it off in Slack, and one done in Slack is ticked off in Forgor. In the todo's panel, link its channel or the person who wrote it to a folder, and their todos go there. Forgor never posts anything in Slack. (Slack Forgor 1.2.0)
- Gmail: threads you star, or give one of the labels you pick, can become Forgor todos (the plugin's settings: **Make todos from** Starred, Labels or Both; off by default). One todo per thread, only for what you star after turning it on; **Make todos of N from before** takes the older ones. Ticking one off in Forgor takes the star or label off in Gmail, taking it off in Gmail ticks off the todo, and starring it again brings the same todo back. While the todo exists, the mail's own item stays off the Overview. In the todo's panel, link the sender's domain (say @acme.nl) to a folder and mail from there goes in it. Turning this on asks you to sign in to Google once more, to allow taking stars and labels off; that is the only change Forgor makes in Gmail (it never sends, archives or deletes). (Gmail Forgor 1.1.0)
- Todos a plugin made from something of its own (a Slack message, a mail) show where they came from: the plugin's icon and a tag on the row, and a **From** line with **Open** in the todo's panel.
- Overview: a todo's open subtasks show under it, indented. A ticket, mail or message a todo was made from no longer shows a second time next to it.
- Plugin API: todos can carry a `source` (which plugin made it, from what, with a link; `api.data.todos.findBySource`), plugins hear when a todo is ticked off, unticked or deleted (`todo-completed`, `todo-reopened`, `todo-deleted`, with who did it), and can add a section to a todo's panel (`todoSection`). On the Overview, a plugin can add a section at the top (`overviewTop`) and its own priority (`overviewPriority`: a label on the rows and a sort choice next to Due); without such a plugin the Overview looks as before.
- Plugin API: `api.ui.useWindow()` gives the window a plugin's component is drawn in, so its drags, click-outside checks and keys also work in Forgor's extra windows. Items can carry a `branch`, and Bitbucket's give a pull request's source branch.

### Fixed
- Plugin API docs: what came with the work log and the Overview (`useWorkSubject`, `useOverviewActions`, `api.workLog`, items' `priority`, `useSidebarCollapsed`) said "Since 1.10.0"; it's 2.0.0.
- Pull requests with merge conflicts now say so, like in Bitbucket: "This pull request can't be merged" with the files to resolve, and Merge is off until they are. A merge that Bitbucket finishes in the background is followed until it's done, so a failure shows instead of nothing happening. (Bitbucket 1.7.0)
- Jira board: several quick drags each stay where you dropped them. They're sent one after another, a refresh no longer shows a move undone while the next one is on its way, and one that fails no longer undoes the others. (Jira 1.8.0)
- Slack: adding a workspace (or signing in to another one) opened Slack in a separate window, and the workspace never showed up in the Slack tab. It now loads in the tab. (Slack Forgor 1.2.0)
- Hubspot: **Local** opens the dev server when it's already running, also when you started it yourself in a terminal, instead of starting a second one. When another project's dev server is on hslocal.net:3000, it asks to stop that one first. (Hubspot 1.2.0)
- A window sometimes couldn't be clicked at all after a tab was dragged out into a window of its own, until another tab was moved.
- A tab dragged to another window only landed when dropped right between two tabs; dropping it anywhere in the tab bar works now.
- In a window of its own, a tooltip could stay open after the pointer left its button, and on macOS a HubSpot, Slack, Gmail or T3 tab under it then stayed a frozen picture that couldn't be clicked.
- Hubspot: looking up an account's domains or a page's details for an account the global HubSpot CLI doesn't know (only a project's own config does) could get the default account's answer instead.
- Clicking **Update to …** in the sidebar opens Settings on the General tab, where the update is.

## 2.0.1 (2026-12-07)

### Fixed
- macOS: dragging a tab out into a window of its own crashed Forgor, and so did every start after it (the window is reopened at start). Slack's pop-out windows (adding a workspace, huddles) crashed it the same way.
- T3 Code: **Update** downloaded the new version but Forgor kept starting the old one, so the button never went away. Forgor now runs the newest version `t3 update` installed when it's newer than the one in T3's app. (T3 Code 1.3.1)
- Gmail: clicks were slow with **Match Forgor's theme** on. Gmail loads styles as you open things, and each time Forgor recolored all of Gmail's styles again; now only the new ones, and the page no longer re-reads one huge stylesheet (about 380 ms → 25 ms per load in a test at Gmail's size). (Gmail Forgor 1.0.2)

## 2.0.0 (2026-12-06)

### New
- **Work log**: Forgor now keeps track of what you work on and when, on this computer only. While a Forgor window is in front and you're at the computer (10 minutes without any input anywhere counts as away), it notes the tab you're in: a note, a Jira ticket, a pull request, a Hubspot project, Slack, Gmail, T3 Code… with the folder (client) it belongs to where Forgor knows it (a ticket's board, a PR's repository, a Hubspot project's link; in T3 Code, the open thread's project, found like the agent runs below). Recorded meetings are in it, and work that ran by itself is listed apart without counting as your time: T3 Code agent runs (in the folder its Hubspot project is linked to when it's the same project, else the folder named in the project's name) and Hubspot scripts like watch, upload and deploy. **Work log**, the third switch on the Overview, shows a day: time per folder, the total per thing you worked on (each with its icon: the plugin, a note, a meeting), and the same for what ran by itself (for the picked client, when one is). Glances under 10 seconds aren't kept. (T3 Code 1.3.0, Hubspot 1.1.0, Jira 1.7.0, Bitbucket 1.6.0)
- **Overview**, a new page in the sidebar: all your open work in one list, from todos and every enabled plugin (Jira tickets, pull requests, Slack and Gmail waiting on you). Switch between **All work**, **Waiting on you** and **Work log** (todos due today or earlier or linking to a Slack message, review requests, mentions); rows show the priority and estimate; the sidebar shows how many wait on you. Search, pick one or more sources (each with its icon; the picked ones show as chips you can remove), group by client (each client's work by type: todos, tickets, pull requests, messages) or by source with one click, and show what you finished in the last week. What waits on you is on top, then by due date. Pick a client (a top-level folder) on the left for its own view: its open work, hours today and this week and its recent notes; the Work log switch then shows that client's day, what's running for it now and what you worked on for it this week. Tick todos off right in the list. Plugins add buttons there: **Jira board** opens the client's board, **Hubspot** opens its project on the Hubspot page (Jira 1.7.0, Hubspot 1.1.0).
- **Exact** proposes hours from the work log: Claude now gets your day as blocks per client with what you worked on and for how long, instead of piecing it together from your calendar, mail and Slack. (Exact 1.1.0)
- **Exact** comes with the hours skill: no more importing the file a colleague sent. It's in English now and built around the work log. **Edit skill** (on the Exact page and in its settings) opens it in an editor, where you can change it or **Reset to default**. Bikkelhart's Exact IDs come with Forgor. Your details and rules stay in the settings, and they still win over the skill. (Exact 1.1.0)
- **Underline** in notes: ⌘U (Ctrl+U), or the new button in the selection toolbar. It's saved as `<u>text</u>`, which GitHub, Obsidian and most Markdown viewers show underlined too.
- **The caret shows how you're about to type**: slanted for italic, thicker for bold, with a short line under it for underline and through it for strikethrough. It changes as soon as you press ⌘I, ⌘B or ⌘U, before you type anything.
- **Search works like Spotlight**: ⌘⇧F (Ctrl+Shift+F) opens search as a popup over whatever you're doing. Besides notes, folders and todos it finds your sidebar pages (type "hub" and Enter to be in Hubspot; plugins' pages by their plugin's name too) and what your plugins bring in (Jira tickets, pull requests, Gmail, Slack), matched on title, key and status. The best match is highlighted and completed in grey behind what you typed; Enter opens it, ↑/↓ pick another. Filters are one click each, click again to turn one off: Notes, Todos and one per plugin (pick several), a folder (with its subfolders) and **Open only** to leave out finished work. It also opens from inside the Slack, Gmail, T3 Code and Hubspot tabs (in T3 Code it takes over T3's own search shortcut).
- **Hide sidebar pages you don't use**: hold the mouse on a sidebar page for a second. Each page gets an eye; click it to hide or show that page, then **Done** (or Esc). Hidden pages come back (dimmed) the next time you hold one, so you can show them again.
- **Settings → Shortcuts lists every shortcut**: also the note editor's own (bold, italic, strikethrough, inline code, headings, lists, quote, code block). **Underline** (⌘U) can be changed there like Highlight, and **Work log** (the Overview's work log) can get a shortcut of its own.

### Changed
- macOS: no more empty title bar. The tabs sit at the top of the window, next to the window buttons, like in Chrome; drag the window by the empty space in the tab bar or the sidebar's top row (double-click to zoom).
- macOS: swipe left or right with two fingers on the trackpad to go back or forward, like in Chrome: a round arrow slides in from the side while you swipe, its ring filling up, and fills with your highlight color once letting go will go. Also over T3 Code and Slack; in Gmail and the Hubspot tab it goes back and forward through their own pages (from an open email back to the inbox).
- Hiding the sidebar (⌘B) now keeps a slim strip of icons: your sidebar pages in your order, Plugins, Settings and notifications. A dot shows a page has something (hover for the count; amber when something needs you).
- **A new look**, calmer and more compact (inspired by Linear): neutral greys instead of tinted highlights, Inter as the font (now built in, so it's the same on every computer), the work area and side panels floating as rounded cards on the sidebar's color, quiet pill-shaped tabs, segmented controls with a raised white option, grey group headers and slightly rounder corners. Your highlight color is still used for buttons, focus and links; selections are grey now. Light, dark and the soft themes all got new colors.

### Removed
- **The Today page.** The Overview has everything it showed: what's due today or overdue (under **Waiting on you**), Jira tickets and pull requests that need you, and now you can tick todos off right in its list. Forgor opens on the Overview, open Today tabs become Overview tabs, and the Today shortcut (⌘⇧D, or yours) opens the Overview.
- **The quick menu** (the global ⌘⇧Space / Ctrl+Alt+Space popup with New note, New todo and Search): Forgor no longer takes that shortcut from other apps. Search is ⌘⇧F inside Forgor, and recordings start and stop from the tray menu or ⌘⇧R. (Meeting recordings 1.0.3)
- **The Search page**, replaced by the search popup (⌘⇧F, also ⌘P): its sidebar item is gone and open Search tabs close. If you had changed the Search page's shortcut, yours now opens the popup.

### Plugin API
- **The new look and plugins.** The app's components in `api.ui` (Button, Input, Select, Dialog, Tooltip, NavItem, PageHeader, Section…) have it already. `theme.css` (since 2.0.0): the corners are a little rounder (`rounded` 6px, `rounded-sm` 4px, `rounded-lg` 8px; were 4 / 2 / 4), `font-sans` starts with `"Inter Variable"` (the Inter Forgor now ships), and there are shadows: `shadow-raised`, `shadow-panel`, `shadow-float`. A plugin's CSS picks this up when it's built again with the new `theme.css` (copy it into `forgor/`); nothing breaks either way. Right-hand panels are put in a rounded card by Forgor, so older panels fit in without changes (their left border and background are dropped there). The plugin guide's Styling section has recipes for panels, segmented controls, tabs and rows.
- `api.ui.useSidebarCollapsed()` (since 2.0.0): hiding the sidebar now keeps a column of icons. `NavItem` handles it by itself (icon only, label as tooltip, `count` and `badge` as a dot); a `sidebar` that draws something else can check this and draw an icon.
- Two-finger sideways swipes go back / forward on a Mac (since 2.0.0), except over something that scrolls sideways; mark a part that uses sideways wheel itself (a canvas, a timeline) with `data-no-swipe`.
- **Removed (breaking): `today`, `api.ui.TodayCard`, `api.ui.TodayList`, `useQuickMenu` and `QuickMenuItem`**, since there's no Today page and no quick menu any more. A plugin that still has `today` or `useQuickMenu` loads, without that part (its card says so); one that uses `api.ui.TodayCard` or `TodayList` crashes where it draws them and is switched off, so leave them out. Show what's due or waiting as `items` with `needsMe` (it appears on the Overview), and buttons per client with `useOverviewActions`. `View` no longer has `"today"` (opening it shows the Overview) nor `"search"`: the Search page is the search popup now, and opening `{ kind: "search" }` opens the popup. These went without a release of notice in between: 2.0 is the major release that cleans up.
- `api.workLog` (since 2.0.0): read the work log (`list`, `useEntries`, `useNow`) and add your own entries (`record` for something finished, `begin` → `{ update, end }` for work that goes on; `attended: false` for work that runs by itself). Pages can tell it what they're about with `useWorkSubject(param)` (a hook returning `{ folderId?, ref?, title?, kind? }`), so time on them counts for the right folder. `useOverviewActions` (since 2.0.0): buttons on the Overview page for the client the user picked (a hook given `{ folder, folderIds }`, returning `{ label, title?, icon?, run }[]`), for opening that client's project, board or dashboard in your plugin. Items have `priority` (Forgor's scale, 1 urgent … 4 none) and `priorityLabel` (the source's name for it, "Highest") since 2.0.0; Jira's tickets carry theirs. `View` has a new kind, `"overview"` (the Overview page, the work log is on it).

## 1.9.1 (2026-12-05)

### Fixed
- Hubspot: tooltips of the project bar and the buttons around the page show over the page in the tab instead of behind it (macOS), and a narrow window no longer pushes the page sideways: the bar folds Debug, Developer mode, Load past the cache and Open in the browser into a ⋯ menu, and scrolls within itself when it still doesn't fit. (Hubspot 1.0.1)

## 1.9.0 (2026-12-05)

### New
- **HubSpot development in Forgor** with the new built-in plugin **Hubspot**. Pick the folder your projects are in (in its settings) and it finds your HubSpot projects, CMS React (hsproject.json) and HubL themes alike; link one to a Forgor folder in that folder's panel and it shows on the Hubspot page, with its git branch. Every project has three environments, **Sandbox**, **Accept** and **Prod**: the sandbox is one account for all projects (in the plugin's settings), Accept and Prod are guessed from the account names and can be changed in the project's settings (right-click it in the page's project bar). Picking one in the bar switches the HubSpot CLI to that account (the project's own CLI for HubL, the global one for React) and takes the tab there; picking a project while the CLI is on another client's account asks which environment to switch to. **Watch**, **Upload** and **Deploy** run the project's own npm script for it (Accept and Prod ask first, a deploy names the branch); **Dev server** (React) and the other scripts are there too, under **More**. They run in real terminals below the page: colors and progress as in your own terminal, and you can type in them (answer a script's questions, Ctrl+C). Above, HubSpot itself and the sites open in a tab with an address bar. On any HubSpot page, **Edit**, **Preview** and **Live** switch between the page in HubSpot's editor, its draft preview and the published page (Live only once it's published). **Local** opens your dev server's start page (React projects, hslocal.net:3000; started for you when it isn't running) and **Site** the environment's site (its domain comes from HubSpot, no typing). ⌘F finds text on the page. **Desktop | Tablet | Phone** narrows the tab to 776 or 375 px (Bikkelhart's tablet and mobile widths) to check a page on smaller screens, and the inspector button opens the Web Inspector (elements, console, network) for the page in the tab. A row of buttons opens HubSpot's Website Pages, Design Manager, Blog, Files, HubDB and Development for the account you're in; + adds others (landing pages, staging, redirects, projects…) and right-click moves or removes them. Also: **Debug** (hsDebug), **Developer mode** in the editor, and loading past HubSpot's cache. Dev servers and watches stop when Forgor quits. (Hubspot 1.0.0)

- **Tabs in windows of their own**, for a second monitor: drag a tab out of Forgor and let go anywhere outside its windows, or right-click a tab → **Move to new window**. A window like that has its own split views (drag tabs between windows, split them, resize) and its own right-hand panel (a todo or folder opened there shows next to it); the sidebar stays in the main window. New tabs open in the window you last worked in; opening something that's already open in another window brings that window to the front. Closing the window puts its tabs back in the main window, and windows come back where they were when Forgor starts. Slack, Gmail, T3 Code and Hubspot tabs move along too. Keyboard shortcuts **Move tab to a new window** / **to the main window** can be set under Settings → Shortcuts. (Jira 1.6.1, Bitbucket 1.5.1, Chat 1.0.2, T3 Code 1.2.2, Slack Forgor 1.1.1, Gmail Forgor 1.0.1)

### Improved
- **Folder icons from a website**: next to uploading an image, "Icon from a website…" (the folder's Icon button or its right-click menu) takes a website's own icon, the one it shows in a browser tab. Type the address, check the preview, use it.
- **Menus over Slack, Gmail, T3 Code and Hubspot no longer blank the page** (macOS): while a menu or dialog covers it, a still picture of the page stays behind it instead of an empty area.
- The **+** next to "Hide sidebar" is gone: add todos with the todo button in the Notes header (or the keyboard shortcut), which goes into the open folder like before.

### Plugin API
- Tabs can now be in a window of their own, and a plugin's page, panel or popover then runs there while `window` and `document` are still the main window's. Use the element's own `el.ownerDocument` (and its `defaultView`) for listeners, `requestAnimationFrame`, sizes, the selection and `getElementById`, and `api.ui`'s Popover, menus, Tooltip and Dialog for anything that floats: a `createPortal(…, document.body)` of your own shows up in the main window. Nothing in the API changed; existing plugins keep working in the main window.

## 1.8.0 (2026-12-04)

### New
- **Gmail in Forgor** with the new built-in plugin **Gmail Forgor**: Gmail itself in a tab (sign in as you would in a browser), in Forgor's colors. Connect your Google account under **Plugins → Gmail Forgor** (company Google Workspace accounts only) and every new email in your **Primary inbox** gives you a Forgor notification and becomes an item. Archive it, delete it or move it to another tab, in Gmail here or anywhere else, and the item and its notification are gone; reading it keeps them. Several Google accounts work side by side. Forgor only reads new mail's sender, subject and preview (read-only access), never the rest of your mail. (Gmail Forgor 1.0.0)
- **A new theme picker** (Settings → Appearance): every theme is a card with a small preview in its own colors, marked light, dark or both, with a filter for light or dark themes; light/dark/system is a switch next to it. **Forgor Soft** is a theme of its own now (soft light and soft dark), so it also follows the system.
- **Make your own theme**: **New theme** opens an editor with a preview of Forgor: click any part of it (the sidebar, a button, a menu, a priority flag…) and pick its color, for light and dark separately, or make a light-only or dark-only theme. Text colors show how readable they are on their background. **Copy as plugin theme** gives you the theme in a plugin's format to share. Themes from plugins keep working as before.
- **Slack in Forgor's colors**: the Slack tab now takes Forgor's theme (light or dark, your theme preset or highlight color) and follows along when you change it. Only inside Forgor: Slack on your phone or other computers keeps its own theme. Turn it off under **Plugins → Slack Forgor → Match Forgor's theme**. (Slack Forgor 1.1.0)

### Fixed
- **⌘W closes the tab** (macOS), in notes, pages, the Slack tab and the T3 Code tab alike (in T3's terminal it still closes the terminal). Before, it hid Forgor's whole window: the menu bar's Close Window took it first. Close the window with its close button. While you're in Slack, switching tabs with the keyboard (⌃Tab, ⌥⌘←/→, ⌃1–9) and splitting (⌘\\) now work too. (Slack Forgor 1.1.0, T3 Code 1.2.1)

## 1.7.0 (2026-12-03)

### New
- **Hours for Exact** with the new built-in plugin **Exact** (for Bikkelhart): Claude Code runs your hours skill in the background and makes a **day proposal** or **week proposal** from your calendar, Slack, mail and Jira (through the connectors you use on claude.ai), plus what Forgor knows: recorded meetings and how long they really took, completed todos, edited notes, finished tickets and pull requests, your T3 Code agents, and which folder belongs to which client. You answer Claude's questions on the **Exact** page, then **Save as draft** puts a day (or week) in Exact as draft lines and **Submit up to** submits the drafts through the date you pick (so the end of a month in the middle of a week works too), each after you confirm (and with a warning while a day isn't over yet). Nothing is written to Exact before that, and Claude can't send messages, change tickets or create events. Needs Claude Code on your computer, signed in with your company account, the hours skill a colleague sent you (**Import skill…**), and these connectors on claude.ai (**Customize → Connectors**): Bikkelhart Finance Power (not Staging), Google Calendar, Slack, Gmail, Google Drive and Atlassian.

### Fixed
- **Slack notifications leave the bell's list once you've read the message**, wherever you read it (the Slack tab, clicking the notification, your phone). Before, every one stayed. (Slack Forgor 1.0.1)

## 1.6.0 (2026-12-03)

### New
- **Slack in Forgor** with the new built-in plugin **Slack Forgor**: Slack itself (the same as slack.com in your browser) in a tab, so you don't need a separate Slack app. Turn it on under **Plugins** and sign in as you would in a browser (Google sign-in works too). It keeps running in the background while the plugin is on:
  - **Notifications**: what Slack would notify you about (your own Slack notification settings decide) shows as a Forgor notification and in the bell's list; clicking it there opens the conversation. You hear Slack's own sound, not Forgor's, so you know it's Slack.
  - **Unread count** next to **Slack** in the sidebar: the conversations with unread messages, without muted channels and Slackbot. An orange **!** means a mention or an unread DM is waiting.
  - **Huddles** open in a window of their own, with sound, camera and your own devices, and close when you hang up. The first time, macOS asks whether Forgor may use the microphone and camera.
  - **For other plugins**: conversations waiting for you (unread DMs and group DMs, channels that mention you, mentions in threads) are items, so plugins that list your work (like All work) can show them; clicking one opens it in the Slack tab.
  - Files you download go to your **Downloads** folder. If Slack ever gets stuck, right-click its tab → **Reload Slack**.

  Not the store's "Slack" plugin, which shows messages waiting on your answer through Slack's API: the two can be on together.
- **Jira boards in Forgor** (Jira 1.6.0). The Jira page has a column of your projects on the left: every folder with a linked Jira board, shown with the folder's icon (or its first two letters) and how many of your tickets are open there. Click one to see only its tickets (click again for all); double-click it, or click **Board**, to open the board in the same tab (right-click for more: open the board in a new tab, show the folder):
  - **Backlog**: everyone's work items, not only yours, grouped like Jira's: the active sprint, the next sprints (with their dates) and the backlog.
  - **Active sprint**: the board's own columns (your custom ones too) with a card per work item.
  - Kanban boards have no sprints: there the tabs are **List** (every work item on the board) and **Board**.

  - **Change it right there**, like in Jira: drag a card to another column to change its status (columns its workflow can't go to are greyed out), up or down to change its rank, and in the backlog between sprints and the backlog. ⌘/Ctrl-click or Shift-click to select several and drag them together. Right-click a work item to change its status, move it to a sprint, the backlog, the top or bottom, or assign it to yourself; click its avatar to assign someone else. **+ Create** at the bottom of a column, sprint or the backlog adds a work item there.
  - The columns use the page's height and each scrolls on its own.

  People show with their profile pictures (also on ticket and pull request pages).
- **Bitbucket** (Bitbucket 1.5.0) has the same column of projects: one per folder (or repository) with open pull requests; click to see only those, right-click to show the folder or open the repository in Bitbucket.

- **Plugin icons: Forgor style or the original logos.** Settings → Appearance → **Plugin icons** switches every plugin between Forgor's own line icons and the services' own logos: Jira, Bitbucket, Slack and T3 Code. It applies to the sidebar, the tabs, the page headers and the Plugins page. The logos are the default.

### Changed
- **Pull requests is now called Bitbucket** in the sidebar and on its page and tabs.
- **A tab keeps its icon**: a plugin's tab shows that plugin's icon whatever page it shows, instead of changing from page to page (a board, a ticket…).
- **Tickets and pull requests open in the same tab** when you click them on the Jira, board or Bitbucket pages, instead of a new tab each time; the arrow at the top left takes you back. A middle click still opens a tab of its own.
- The bar at the top of a Jira ticket or pull request (its key, **Refresh**, **Open in Jira/Bitbucket**) stays in view while you scroll.
- **Jira descriptions and comments are edited as rich text**, like in Jira itself, instead of Markdown in a plain text box. Images, panels and tables show as they look in the ticket instead of as `<!-- jira:… -->` code, and line breaks no longer show up as `\`. There's a toolbar (text style, bold, italic, lists, action items, links, quotes, code), the usual keys (⌘B, ⌘I, ⌘K…), and Jira's typing shortcuts: `# ` for a heading, `- ` or `1. ` for a list, `[] ` for an action item, `**bold**`, `` `code` ``. Images and other Jira content you can't edit here are kept as they are; you can still move or delete them.
- **Pull request descriptions are edited as formatted text** too: headings, lists, bold and code show as they look, with a small toolbar, instead of as Markdown signs. Bitbucket still gets Markdown.

### Fixed
- **Images in Jira tickets show at the size Jira shows them** (the width and alignment set in Jira), instead of as large as the image file itself.
- **Refresh** on a Jira ticket or pull request also brings in new comments (and everything else on the page), not only the fields at the top.

### Plugin API
- Plugins can ship the service's own logo as `favicon.svg` / `favicon.png`: Forgor shows it instead of the plugin's icon when the user picks **Original logos**. `api.ui.PluginIcon` is the plugin's icon as Forgor draws it (follows that choice); use it for your sidebar entry. A page tab's icon is now always the plugin's icon, so `useTab`'s `icon` is no longer drawn.

## 1.5.0 (2026-12-02)

### Fixed
- **Far fewer "allow access" questions on macOS.** Every update used to make macOS ask again for the keychain (once per saved token) and for folders and the microphone, because each version looked like a new app to macOS. Forgor is now signed with its own certificate, so macOS recognizes each new version as the same app and remembers your answers, and all of Forgor's saved tokens are kept together, so the keychain asks once instead of once per token. After installing this update macOS asks one last time: choose **Always Allow**.

- **"Forgor was prevented from modifying apps" while using T3 Code.** macOS counted T3 Code's server (which Forgor starts) and the coding agents it runs as Forgor, so T3 Code updating files in its own app showed that notice, and agents reading your files asked for access in Forgor's name. They now count as T3 Code. You may be asked once whether T3 Code may access a folder; Forgor's own access (your notes, the microphone) doesn't change. Takes effect the next time Forgor starts T3 Code's server.
- **Shortcuts in the explorer.** While the explorer had focus, it took some keys for itself: ⇧⌘A selected every folder and note instead of adding a todo, and ⌃Tab moved within the explorer instead of switching tabs. Forgor's shortcuts now come first; arrows, Enter and Delete still work in the explorer.

### New
- **Split views**: put tabs next to each other or above each other, like in VS Code. Drag a tab onto the edge of the page to split it there, onto the middle of another split to move it in, or into another split's tab bar; or right-click a tab → **Split right** / **Split down**. Drag the line between them to resize (double-click makes them equal). New tabs open in the split you last clicked in, and a split closes with its last tab. Your splits are kept between restarts.
- **Every page gets its own tab**: Today, Todos, Search, Settings, Plugins and plugin pages no longer replace each other in one shared tab, so you can keep as many open as you like. Opening one that's already open shows it where it is.
- **Your own order in the explorer**: drag folders and notes up and down to put them in the order you want, also notes between folders. A folder you never rearrange stays sorted by name, folders first; in one you did, new items go at the end. Dragging used to do nothing unless you dropped onto another folder.
- **VS Code's keyboard shortcuts.** Forgor now uses the same keys as VS Code, so you don't have to remember two sets. Changed (macOS; Windows in brackets):
  - Show or hide the sidebar: **⌘B** (Ctrl+B), was ⌘\\. In a note, ⌘B is still bold.
  - Go to tab 1–9: **⌃1–⌃9** (Alt+1–9), was ⌘1–⌘9. **⌃0** (Alt+0) goes to the last tab.
  - Go to split view 1–8: **⌘1–⌘8** (Ctrl+1–8).
  - Split right: **⌘\\** (Ctrl+\\).
  - Next/previous tab: **⌥⌘→ / ⌥⌘←** (Ctrl+PageDown / Ctrl+PageUp). ⌃Tab / ⌃⇧Tab still work.
  - Move the tab to the next/previous split view: **⌃⌘→ / ⌃⌘←** (Ctrl+Alt+→ / ←), making a new split past the last one.
  - Search page: **⇧⌘F** (Ctrl+Shift+F), was ⌘K. Quick open stays ⌘P / ⌘O.
  - Back / forward on macOS: **⌃- / ⌃⇧-**, was ⌥← / ⌥→ (those move the cursor by a word while typing). Windows keeps Alt+← / Alt+→.

  Keys you changed yourself in **Settings → Shortcuts** stay as you set them, and win over a new default that uses the same keys. Split down, focus the next/previous split view and close all tabs in a split view have no keys yet (VS Code uses two-step keys for them): give them any keys in Settings → Shortcuts. In T3 Code's page, ⌘B, ⌘1–⌘8 and back/forward stay T3 Code's own.
- **Preview tabs**, like in VS Code: one click on a note (in the explorer, search, a list) or a ticket or pull request opens it in a preview tab, in italics, which the next one-click open replaces, so browsing doesn't leave a trail of tabs. Double-click it (the tab or what you clicked), start typing in it or drag it to keep it open; middle-click opens a tab of its own straight away. Switch it off under **Settings → Appearance → Preview tabs**.
- **Jira tickets and pull requests open as tabs** instead of in the panel on the right: keep several open, put one next to your notes in a split view, or reopen a closed one with ⇧⌘T. The folder's panel stays open when you open a ticket from it.
- **Work on Jira tickets in Forgor.** A ticket's page is laid out like Jira's: click the title to rename it, **Edit** the description (markdown), change the status (the ticket's own workflow steps), assignee (or **Assign to me**), priority and sprint, and comment, with **@** to mention someone and **Reply** on each comment.
- **Review pull requests in Forgor.** A pull request's page now works like Bitbucket's: **Approve** or **Request changes**, **Merge** (pick the strategy, keep or delete the branch) or decline, and add or remove reviewers. **Overview** shows the description and the activity (who opened, reviewed, changed reviewers, and every comment thread, newest first); comment with **@** mentions, reply, edit your own and resolve threads. **Files changed** has the file tree and every diff, with comments under their line; hover a line and click **+** to comment on it. **Commits** lists the commits and how far the branch is behind its target. On your own pull requests you can also edit the title and description. These need a Bitbucket token with the extra scope **write:pullrequest:bitbucket**: make a new token with it and connect again (without it everything still shows, but changes are refused).
- **Notifications in the side panel.** The bell now opens a full-height list on the right instead of a small menu: grouped by where they came from (Jira, Bitbucket, your plugins), each group collapsible with its own **Mark as read**, **Clear** and on/off switches for its kinds; several notifications about the same thing (three comments on one ticket) are one row. **Latest** shows them all newest first. Opening the list clears the bell's dot; a notification stays highlighted until you click it. The 50 newest are kept per plugin, so a busy one no longer pushes the others out.
- **AI activity in the side panel** too: the button above Settings opens the list of everything running and waiting on the right, with room for long names.
- **T3 Code in Forgor's colors**: the T3 Code page now takes Forgor's theme (your theme preset or highlight color, soft colors, light or dark) and changes along when you change it in Forgor. On by default; switch it off under Plugins → T3 Code → **Match Forgor's theme** to get T3 Code's own theme back.

### Plugin API
- `api.app.openPage` opens a page in its own tab (in the split view the user last clicked in) instead of the one shared page tab, or shows it where it's already open. `useUI`'s `tabs` lists the tabs of all split views and `view` is what the focused one shows. Several pages can be on screen at once: keep window-wide listeners to the one in front.
- `api.ui.noteLinkProps(noteId)` opens the note in a preview tab on a click (double-click keeps it, middle-click opens a tab of its own); before, every click opened a tab.
- Notifications: a target with a `page` opens it in a preview tab, and notifications with the same `open` show as one row in the history. The bell's list is now a right-hand panel, one of the things the panel shows one at a time (like a todo or your `panels`).
- The app's default keys changed to VS Code's (see above). A plugin shortcut whose default is now taken by the app (⌘B, ⌃/Alt + digit, ⇧⌘F…) loses that default, as before for any taken key; the user can still give it keys.

## 1.4.2 (2026-12-01)

### Fixed
- After quitting the T3 Code app, the T3 Code page lost its connection and needed pairing again. Forgor now notices, starts T3 Code itself and reconnects, pairing again by itself when needed.

## 1.4.1 (2026-12-01)

### Fixed
- The T3 Code page stayed on "Still connecting" in the installed app on macOS: macOS blocked its connection to T3 Code on your own computer. Forgor now allows connections to this computer (and only those).

## 1.4.0 (2026-12-01)

### New
- **T3 Code**: your coding agents inside Forgor. Turn on the T3 Code plugin and click **T3 Code** in the sidebar to get T3 Code (a free app for Claude Code, Codex and other agents) in Forgor's main window: chats, approvals and diffs for your projects, next to your notes. Install T3 Code and open it once; after that Forgor starts it in the background when needed and connects to it by itself, and the page offers T3 Code's updates, so you never have to open T3 Code itself. Ctrl+Tab, ⌘\\ (sidebar) and ⌘, (settings) keep working while you type in T3 Code; its other shortcuts stay its own. The plugin's card shows **Needs: T3 Code**, and switching it on without T3 Code installed offers to get it. Use T3 Code through Forgor only: when T3 Code's own app is running too (it keeps going in the background after you close its window), the page says so and can quit it for you.
- **See what your agents are doing**: coding agents working in T3 Code show in the activity spinner above the bell, with how long they've been at it. One that waits for your approval or an answer shows as **needs you**, and clicking an agent opens its chat. The T3 Code item in the sidebar counts working agents and pulses an amber **!** when one needs you.

### Plugin projects
- New plugin projects start at version **0.1.0**, and `npm run zip` gives every change its own zip: when the last zip is different from the new build, it raises the version by itself (0.1.0 → 0.1.1) and names the zip after it, and when nothing changed it makes no new zip. Raise the version yourself for new features (0.2.0). The plugin guide (AGENTS.md) says so too.

## 1.3.2 (2026-11-30)

### New
- **Note covers**: hover over a note's title and click **Add cover** (or use the note's ⋯ menu) to put an image across the top. It's saved in the note's `_attachments` folder and as `cover:` in its front matter, so other apps and plugins see it too.
- **Several Jira and Bitbucket accounts**: add another account in the plugin's settings (another Jira site, or another email). Your tickets and pull requests from all of them show together, and a folder can link boards and repositories from any of them. Jira 1.4.0, Bitbucket 1.3.0.
- **AI activity**: while the local AI is busy, a spinner above Settings says what it's doing. Click it to see everything that's running or waiting, stop a task, or move a waiting one up or down. The language model does one thing at a time, first come first served: writing tools, chat answers and plugins take turns.
- **Links in plain text open**: web addresses in a todo's description, in Jira tickets and pull request descriptions, and in your chat messages are clickable now.
- **Sidebar order**: drag the pages at the top of the sidebar (Today, Todos, Jira, Pull requests, plugins' pages, Search) into the order you like. Settings → Appearance resets it.
- A todo title that's cut off shows in full when you hover it.
- **Plugins can use the local language model** (`api.models`): `available("language")` and `language.complete(prompt, { maxTokens, choices, signal })` for short answers, where `choices` holds the answer to one of a list (`["yes", "no"]`). A plugin lists the model in its manifest's `models`, and its calls show in the AI activity list (with a `label`). `priority: "interactive"` puts a call the user is waiting on ahead of waiting background calls; a stopped call rejects with an AbortError.
- **Plugin API**: code block previews can change their block's code (`setCode`, one undo step), their language shows in the code block's language picker, and `api.ui` (tooltips and all) works inside them. `api.data.notes.attachmentUrl(noteId, rel)` gives an image in the notes folder as an address to show; `noteHeader.top` puts a plugin's part across the note above its title; `api.ui.NoteEditor` takes `autoFocus`; `api.auth` providers take `tokenPath` (Slack's user tokens are in `authed_user`) and a sign-in service's own refusal (`"ok": false`) is shown; `api.ui.LinkText` and `api.ui.TruncatedText`; `api.app.openPanel(name, param)` opens a plugin's own panel and `api.app.chooseCover(noteId)` opens Forgor's cover picker; a code block renderer given as `{ component, collapsed: true }` starts with its code folded under the preview. Removing or replacing a cover also removes the old cover's `cover_…` keys.

### Fixed
- A plugin's code block preview crashed when it used `api.ui.Tooltip` (it rendered outside the app).

## 1.3.1 (2026-11-26)

### New
- **Items from plugins say more** (`api.app.useItems()`): `role` (assignee, reviewer or author), `needsMe` (it waits for you: a review you're asked for, a ticket assigned to you) and `doneAt`. Jira (1.3.0) and Bitbucket (1.2.0) also keep what was finished in the last 7 days, marked `done`, so an overview can tell finished work from work that was handed to someone else.

## 1.3.0 (2026-11-26)

### New
- **Highlight**: select text and press **⇧⌘H** (or the new toolbar button), or type `==text==`. Saved as `==text==`, like Obsidian and Typora; shown in your highlight color.
- **Toggles**: a line that folds its content away (**/toggle**). Saved as `<details>`, which GitHub and Obsidian show the same way. Notes open with their toggles closed.
- **Turn into**: click the drag handle left of a block to change it into text, a heading, a list, a todo, a toggle, a quote or code. Content that doesn't fit is kept below it, and ⌘Z undoes it in one step. Turning a todo line into something else asks whether to keep the todo or move it to the Trash.
- **Notion-style typing** (Settings → Shortcuts → Typing): `"` + space makes a quote and `>` + space a toggle. Off by default, so `>` keeps making a quote as in markdown.
- **Lists in columns**: long lists of short items fill the width of a wide note in columns (Settings → Appearance to turn it off). The note itself doesn't change.
- **Plugins can add to the editor** (`editor`): previews under code blocks (a diagram for a ```mermaid block, say), items in the "/" menu and in a block's menu.
- **Plugins can sign in to web services** (`api.auth`): OAuth in your browser (Gmail, Outlook, GitHub…). The long-lived token stays in the system keychain, where plugins can't read it; they only get short-lived access tokens.
- **Folder pages from plugins**: a plugin can show a folder as a page of its own (`folderView`), with the folder's own text in a folder note `Acme/Acme.md` (`folderNotes`, Obsidian's convention), edited on the page (`api.ui.NoteEditor`). While such a plugin is on, the folder note is hidden from the explorer, renamed with its folder, and opening it shows the folder's page; switched off, it's an ordinary note again.
- **Plugins can share their items**: Jira (1.2.0) and Bitbucket (1.1.0) offer my open tickets and pull requests as a structured list (status, dates, estimate, folder, link), and other plugins read every plugin's items with `api.app.useItems()`, so an overview of everything is possible as a plugin. A plugin can add its own with `items`. Jira tickets now also come with their estimated time.
- **Color themes from plugins**: a plugin can add color themes (`themes`), picked under **Settings → Appearance → Colors**. A theme with its own highlight color switches the highlight color picker off while it's used, and a theme that only comes in dark (or light) always uses that.
- **Plugin API**: `api.data.notes.writeNoteData(id, patch)` changes a note's front matter without touching its text (`null` removes a key; `id` and `created` stay Forgor's). `saveAttachment` (save a file next to a note) and `setFolderIcon` (any image, scaled like an uploaded icon) are now part of the public API.

### Changed
- **Today** also shows todos without a date (after the ones due today), so they don't get forgotten.
- The **Pull requests** count in the sidebar is now all your open pull requests, like Jira's ticket count (it was only the review requests still waiting for you).
- The keychain commands the app's page can call now only reach the plugin store's publish keys.

### Fixed
- **Notifications** came only when you switched back to Forgor: macOS paused the app's page while its window was hidden or covered. It keeps running now (macOS 14 and later).

## 1.2.1 (2026-10-27)

### Changed
- **Notifications** stay unread until you click them (opening the bell no longer marks them all read), and hovering one shows a button to delete just that notification. Settings' test notification now shows up in the bell too.

### Fixed
- The AI chat's typing bar no longer shows scrollbars.

## 1.2.0 (2026-10-22)

### New
- **Keyboard shortcuts** for nearly everything, and you can change them all in **Settings → Shortcuts**: click one and press the new keys, add a second one, remove it, or reset it. Keys that are already taken (or that copy/paste and your system need) are refused, with what uses them. Press **⌘/** (Ctrl+/) to see them all. New: **⌘N** new note, **⇧⌘N** new folder, **⌘P / ⌘O** quick open, **⇧⌘D** Today, **⇧⌘L** Todos, **⌘,** Settings, **⌘1–⌘9** go to a tab, **⇧⌘T** reopen a closed tab, **⌘\\** hide or show the sidebar, **F2** rename the open note, **⇧⌘E** show it in the explorer. Meeting recordings adds **⇧⌘R** to start or stop a recording. On Windows, ⌘ is Ctrl.
- **Plugins can add keyboard shortcuts** (`shortcuts`), listed under the plugin's name in Settings → Shortcuts.
- **Settings has tabs**: General, Appearance, Todos, Notifications, AI models and Shortcuts.
- **AI chat plugin** (Plugins → AI chat): ask about your own notes and todos ("what did we decide about the hosting again?", "do I have todos for Fietsdepot this week?") and get a short answer with numbered links to the notes, todos, tickets and pull requests it used. It finds things by meaning, so other words or another language work too ("cloud" finds "hosting goes to AWS"), and when sources disagree the newest wins. Type **@** to attach a note, todo, ticket or pull request to your question. Follow-up questions work; **New chat** starts over. Open it with **⌘J** (Ctrl+J). It needs the language model and a new, small **search model** (334 MB), and runs entirely on your computer. With Jira and Bitbucket on, your tickets and pull requests are included (plugins can add their own with `chat`).

### Changed
- **Today is now an overview of your day**: numbers on top for your todos (due today, and overdue ones in red), and with the Jira and Bitbucket plugins your open tickets, your open pull requests and the reviews waiting for you. Click one to go to its page. Below them: review requests waiting for you, your pull requests with a failed build, and your tickets that are in progress or due. Then today's todos as before. Plugins can add their own numbers and lists (`today`, `api.ui.TodayCard` / `api.ui.TodayList`).
- **A plugin that causes a problem is switched off at once and labelled.** If a community plugin crashes what it shows, throws an error nobody catches, keeps failing, or can't load, Forgor switches it off, tells you why, and gives its card an **Error** label with the message. It isn't loaded again until you switch it on yourself (which also clears the label), so one broken plugin can no longer take the whole app down or keep it from starting. If Forgor didn't start properly twice in a row, all community plugins are switched off so it opens again. What a plugin declares is checked when it loads: parts with the wrong shape are ignored, with a warning on its card.
- **Plugins made for a newer Forgor** are no longer refused: they install and load with a warning, and every plugin shows the Forgor version it was made for.
- **"All tasks" is now simply "Todos"**, and the app says todo instead of task everywhere. The Today card for todos also shows how many open todos there are in total.
- **Inbox is gone**: todos without a folder are in Todos (sort by Folder to see them together under "No folder"), and Today shows how many there are. An open Inbox tab becomes Todos.
- **Archive is gone**: completed todos now move to the **Trash** after a while (7 days unless you change it: Settings → "Move completed todos to the Trash after"). Until then they stay where they are and you can untick them; after that, restore them from the Trash (they then stay another few days before moving again). Todos that were in the Archive are in the Trash now. An open Archive tab becomes the Trash.
- The sidebar no longer shows a count next to Today.
- **Next/previous tab** is now **⌃Tab / ⌃⇧Tab** on macOS (⌘Tab is the system's app switcher, so it never reached Forgor). Ctrl+Tab on Windows as before.
- **Bitbucket**: pull requests you already approved no longer show in the lists (the overview, a folder's page and panel), since there's nothing left for you to do.
- **Jira**: comment notifications can be limited to **comments that mention you** (Plugins → Jira, under the comment switch). A mention is shown as "… mentioned you on WEB-12".
- Plugin API: `{ kind: "inbox" }` and `{ kind: "archive" }` are no longer pages, and todos no longer have `archivedAt`.

## 1.1.0 (2026-10-22)

### New
- **Bitbucket plugin** (Plugins → Bitbucket): see your open pull requests and the ones waiting for your review under **Pull requests** in the sidebar. Review requests stand out (an accent bar and where your review stands); your own show how many reviewers approved. Filter on All / Review requested / Mine. Link repositories to a folder in its panel, like Jira boards: the folder shows their pull requests, and they get the folder's icon. Click one for the details: branches, reviewers and their status, comments, files changed, the description, the Jira ticket, and **Open in Bitbucket**. Read-only: Forgor never changes anything in Bitbucket. It needs an Atlassian API token with Bitbucket read scopes (the plugin's settings explain how).
- **Build status** on pull requests (pipelines or other CI that reports to Bitbucket): ✓ passed, ✗ failed or a spinner while it runs, and each build in the detail panel.
- **Desktop notifications**: a new review request, a ticket assigned to you, or someone else's comment on one of your tickets shows a notification (checked every 5 minutes while Forgor runs, also in the tray). Choose which in the Jira and Bitbucket plugins' panels, or turn them all off in Settings → Notifications, where you also pick the sound (Chime, Ping, Pop or none, with ▶ to hear it) and can send a test. Plugins can send them too, and can now show a count in the sidebar from data they fetch (`api.app.useQuery`). The **bell** next to Settings keeps a history (a dot while there are unread ones): click one to open the ticket or pull request it's about.
- **Counts in the sidebar**: Jira shows how many open tickets are assigned to you, Pull requests how many review requests are still waiting for you.

## 1.0.0 (2026-10-19)

### New
- **Plugins** (bottom of the sidebar): Meeting recordings, Writing tools and Jira are now plugins you switch on and off, shown as cards with what they do, who made them, their version and what they need (other plugins, AI models). Click a card for its details and settings. Disabling a plugin hides it everywhere but keeps all its data (recordings, voices, linked Jira boards, your Jira account), for when you enable it again. What you had turned on before stays on.
- **Community plugins**: install a plugin from a zip file (Plugins → Install from zip). Plugins can add pages, sidebar items, panels, settings and more; a plugin that fails shows why instead of breaking the app. Uninstalling keeps what it stored. A guide for writing one is in `packages/plugin-api/README.md`.
- **Create plugin project** (Plugins → Installed): choose a name and a place, and Forgor writes a ready-to-build plugin project: a working example, the build, `npm run zip` to make the zip, and an `AGENTS.md` that explains everything about writing a plugin (also for AI assistants). Installed plugins can be updated from a zip in their panel.
- **Plugin store** (Plugins → Store): browse everyone's plugins and install one with a click. Updates are offered on the plugin's card. Share your own from its panel: **Publish to store** (no account needed) or **Export as zip**, and **Install from zip** on the Installed tab. Plugins can be reported, and a plugin that is taken out of the store is turned off. Before installing a plugin that doesn't have the check mark (and any plugin from a zip), Forgor asks first and explains what plugins can do.

### Changed
- **Soft themes** (Settings → Theme): **Light (soft)** is less bright and **Dark (soft)** less dark, for less contrast. The theme is now only set in Settings; the theme button in the sidebar is gone.
- **Safer by design**: Forgor (and any plugin) can now only reach your notes folder and its own plugin files, not the rest of your computer. It no longer opens programs or scripts from your notes (other attachments open as before), and its window refuses scripts that aren't part of the app. Your notes folder keeps working after the update. If Forgor ever can't confirm a notes folder, it asks you to choose it again.
- The settings of Meeting recordings and Jira moved from Settings to their plugin's panel.
- **AI models** have their own place in Settings: download or delete each model once, whichever features use it. Meeting recordings and Writing tools show which models they need, with a download button for what's missing. The language model (Gemma) is stored once and shared by meeting summaries and the writing tools; an already downloaded model is kept and moved automatically.

## 0.5.1 (2026-10-13)

### New
- A folder can link **more than one Jira board** (Add board in the folder's panel). The folder shows your tickets from all of them together, and View all opens them on one page. Each board can be unlinked on its own.
- In the **Jira** overview, tickets from a board that's linked to a folder with an icon show that icon, so you can tell the projects apart at a glance.

### Fixed
- Linking another Jira board to a folder closed the board list right away, so no board could be picked.
- The board search only found boards by their own name and only looked at the first 50. It now searches all your boards, by board name, project name or key (a project's board is often called something like "Sprint board"). × or Esc closes it.

## 0.5.0 (2026-10-13)

### New
- **Jira** (turn on in Settings → Jira): connect your Jira Cloud account with your email and an API token (stored in your computer's keychain). Link a Jira board to a folder in its panel, and the tickets assigned to you on that board show below the notes, with **View all** for the full list. **Jira** in the sidebar lists every ticket assigned to you, with search, filters (status, project, priority) and sorting. Click a ticket to see its details, description and comments on the right, or open it in Jira. Read-only: Forgor never changes anything in Jira.

- **Folder icons**: upload any image as a folder's icon (Icon in the folder's panel, or right-click → Icon in the explorer). It replaces the folder symbol everywhere the folder appears; remove it the same way.

### Removed
- The **Calendar** view. Due dates, times and repeating todos are unchanged and still show under Today and All tasks.

## 0.4.0 (2026-10-12)

### New
- **Writing tools** (turn on in Settings → Writing tools): select text and click the ✨ button in the toolbar, or use **AI** above a note for the whole note, and type what you want: shorter, more formal, fix the spelling, translate, turn it into a list… The answer appears in the note as a change to review (Accept all / Reject all / Retry; ⌘/Ctrl+Enter accepts, Esc rejects) and nothing is saved until you accept. Runs on your computer with the same model as the meeting summaries. Images, links, files, code and todos are kept out of the AI's reach, you're warned when its version would leave one out, the text from before every request is kept in the version history, and Ctrl/⌘+Z undoes an accepted change.

## 0.3.0 (2026-10-01)

### New
- **Meeting recordings** (turn on in Settings → Meeting recordings): record a meeting and get a transcript and summary (summary, key points, action items) in a note. Records your microphone and everything the computer plays, so the other people in a call are included, and labels who spoke ("Ik"/"Anderen", "Me"/"Others"). Dutch and English are both recognized, also mixed. Everything runs on your computer after a one-time model download (about 5.3 GB), which you can delete again in Settings. Start and stop from **Meetings** in the sidebar, the quick menu or the tray icon, which turns red while recording (the Dock/taskbar icon gets a badge too). After stopping, Forgor asks for a name and folder. Recordings without a folder only show under Meetings; assign one there and the note appears in that folder. The audio is deleted once the note is written; a recording cut off by a crash is processed on the next start.
- **Zoom**: Ctrl/⌘ + and Ctrl/⌘ − make the whole app bigger or smaller, like in a browser; Ctrl/⌘ 0 resets it. The level is remembered, and can also be set in Settings → Zoom.

- **Who said what in meetings**: with the optional speaker separation (34 MB, Settings → Meeting recordings) the other participants become "Spreker 1, 2, 3…" instead of one "Anderen". Name them with the Speakers button (a quote per speaker helps you recognize them); the transcript and summary use the names, and giving two numbers the same name merges them. Named voices are recognized in later meetings; the voice fingerprints stay on your computer and can be forgotten per person under Known voices.
- Meeting summaries have a **Besluiten / Decisions** section, and list every task people say they'll do (also in stand-ups); a request to someone else ("kun jij…") is that person's action item.
- Better meeting transcripts: short replies stay Dutch, fewer skipped words, and the other side's voice (heard through your speakers) is cut out of your own lines.
- While recording, the quick menu and the Meetings page show level meters for your microphone and the computer's sound, and warn when the mic gives no sound at all (muted or no permission), when only the mic can be recorded, and after 10 minutes without any sound (with a notification: "Still recording?").
- **Storage** in Settings: how much Forgor uses and where (notes, attachments, trash, database, models, recordings, cache), with a button to show each in Finder / Explorer.

### Fixed
- The explorer could show scrollbars (and cut off the last item) when a note or folder had a long name. Long names are now shortened with “…”.

## 0.2.0 (2026-09-29)

### New
- **Tabs**: every note opens in its own tab (Today, Calendar and the other pages share one). Middle-click a note anywhere (explorer, links, search, folder panel) to open it in a tab. Drag tabs to reorder, middle-click or × to close, right-click for the same menu as in the explorer plus Close others / Close all. Ctrl/⌘+W closes a tab, Ctrl+Tab switches. You can close every tab. Open tabs are remembered.
- **@ links**: type @ to link a note, todo or folder; the @ disappears and a link is left. It only starts at the beginning of a word (so e-mail addresses are safe); Esc or a space right after @ dismisses it. Links follow renames and moves. Click a link for Open / Show entire note / Remove link; Ctrl/⌘+click opens it directly. "Show entire note" shows the whole note inline; "Show as link" turns it back. /note does the same as @, for notes only. [[wiki links]] are no longer supported (they show as plain text).
- **/document**: attach any file. It shows as a link; clicking it opens the file in its default app.
- **/video** and **/audio**: attach a video or audio file, with a player in the app's style (play/pause, seek, volume, speed, full screen). Drag a video's corner to resize it; the size is saved. Audio has a vertical volume slider when you hover the speaker.
- Images sit on the left and resize from their bottom-right corner, like videos.
- /document, /image, /video and /audio first show the matching files already in the note's folder, with an "Upload file" button (the file dialog opens straight away when there are none).
- **Find in note** (Ctrl/⌘+F): highlights matches; Enter / Shift+Enter for next / previous.
- **Floating search** (Ctrl/⌘+Shift+F): search notes, folders and todos over whatever is open. Esc or a click outside closes it.
- **Folder details** open in a panel on the right (like a todo) instead of a separate page, with its attachments (open them, or move them to the trash). You can rename the folder there. Only one detail panel (folder or todo) is open at a time; the explorer marks the folder that is open.
- **Reveal in explorer**: the target button above the explorer (also in the note's ⋯ menu and on tabs) expands the tree to the open note.
- **Custom colors**: the + at the end of every color picker opens a color wheel with hex and RGB. Added colors appear in every color picker, including the highlight color.
- Resizable sidebar and right-hand panel: drag their edge; double-click to reset.
- Explorer: Ctrl/⌘+click and Shift+click select several items; Delete moves the selection to the trash (after confirming), Enter opens it (all selected notes in tabs, the topmost folder in the panel), F2 renames; right-click the empty space to create a note, folder or todo at the top level; clicking the empty space closes the detail panel. The New note / New folder / New todo buttons create at the top level unless a folder panel is open.
- Slash-menu shorthands: /h1–/h6, /ul, /ol, /todo, /q, /hr, /code, /img, /tbl and more.

### Improved
- Deleting a todo asks for confirmation first (notes and folders already did).
- The dropdown arrow in the folder picker sits at the far right.
- Search also finds folders.

### Fixed
- The app could fail to start with "duplicate column name: color" after an update.
- Notes with an image on its own line (without a title) could not be opened.
- The folder list in "New todo" couldn't be scrolled with the mouse wheel.

## 0.1.3 (2026-09-29)

### New
- **All tasks** replaces Upcoming: every todo in one list, sorted by due date, priority, folder, newest or title, with an option to show completed ones.
- **Folder colors**: right-click a folder → Color, or use the Color button on its page. Subfolders use their parent's color unless they have their own. The color shows in the explorer, on todos, in folder pickers, breadcrumbs and as a dot on calendar events.
- New date picker (with week numbers and Today / Tomorrow / Next Monday / No date) and time picker (pick from the list or type e.g. "930" or "2pm"). They work the same on Windows and macOS.
- "No date" option when adding a todo.

### Fixed
- The date picker didn't close when clicking outside it (macOS).
- The time picker didn't work (macOS).

### Improved
- Long subtask titles wrap instead of being cut off.

## 0.1.2 (2026-09-25)

### Fixed
- Move to trash still did nothing on macOS: the app wasn't allowed to write to the hidden `.trash` folder there.
- Clicking a date or time field highlights the whole field instead of just the day, month or year part.
- Typing a date with the keyboard in a todo could save a wrong year while you were still typing.

### Improved
- If an action fails, a short error message now appears instead of nothing happening.
- Hidden folders in your notes folder (like `.git` or `.obsidian`) are skipped, which makes syncing faster.

## 0.1.1 (2026-09-24)

### New
- Version history with a changelog per version (Settings → Updates → Version history).
- Back and forward buttons at the top left; the mouse side buttons and Alt+←/→ work too.
- Settings → Highlight color: 14 colors, each with light and dark mode shades.
- Week numbers in the calendar.
- New notes and folders open straight into rename mode; Enter confirms.
- Drag notes and folders onto the "Notes" header or the empty space below the tree to move them to the top level.

### Improved
- Hand cursor on everything clickable.
- Calendar days and time slots highlight on hover.
- The todo circle has its own hover state and is vertically centred.
- Clicking anywhere in a date or time field opens the picker.
- Stronger contrast for icons, bullets, checkboxes and block handles in the editor; the handles also appear when hovering the left margin.
- P2 is now yellow, so it's easy to tell apart from P1.
- Checklists are merged into subtasks. Existing checklist items became subtasks.
- Clicking a folder name opens its overview without collapsing it; use the arrow or folder icon to expand/collapse.
- Native date pickers and dropdowns follow dark mode.

### Fixed
- Move to trash (and other confirmations) did nothing on macOS.
- Typing a task list could create duplicate todos and an empty "<br />" todo.
- The cursor could jump to the top of a note while typing.
- Dragging blocks in the editor and dragging files in the explorer didn't work.
- Right-click → Rename closed immediately.

## 0.1.0 (2026-09-24)

### New
- First release of Forgor: markdown notes in real folders, todos with dates, priorities, subtasks and recurrence, linked many-to-many with notes.
- Today, Upcoming, Inbox, calendar, search, archive, trash and note version history.
- Global shortcut quick menu (Ctrl+Alt+Space / Cmd+Shift+Space).
- In-app updates.
