# Giza Nosh: Meadows Courier

A bicycle food-delivery game set on the real streets around the Meadows in Edinburgh: Marchmont, Bruntsfield, Tollcross, Sciennes, George Square and Clerk Street. The ground, building heights, roofs, road widths and tree sizes are measured from the Scottish Government's LiDAR survey. It runs in the browser on desktop and phone. There is no install and no server code.

## How to play

1. Press **Start shift**. An order appears on your phone within a few seconds.
2. Accept it, follow the orange line to the restaurant and stop inside the ring to collect.
3. Follow the teal line to the customer and stop in the ring to hand over the food.
4. Each delivery pays you and adds time to the shift clock. The shift ends when the clock reaches zero, or if your rating drops below 4.3 (deactivated).
5. Spend your cash on bike upgrades from the pause menu (**Esc**, then **Upgrades**).

Your score is the total you earn in one shift. The best score is saved in your browser.

**What affects your rating and tips**

- **Speed.** Arriving after the ETA costs stars. Arriving early adds extra time to the clock.
- **Food condition.** Crashes, kerb strikes, heavy landings, hard braking and riding fast over grass damage the food. A suspension fork and an insulated bag reduce the damage.
- **Heat.** Food cools while you carry it.
- **Complaints.** Knocking into a pedestrian gets reported.
- **Tips.** Five stars earns a tip. Night orders (after 21:00) and busy-area orders pay more.

## Controls

| Action | Keyboard | Phone | Gamepad |
|---|---|---|---|
| Pedal | W / ↑ | Stick up | RT |
| Brake, then reverse | S / ↓ | Stick down | LT |
| Lean and steer | A / D or ← / → | Stick left / right | Left stick |
| Sprint (uses stamina) | Shift | SPRINT | X |
| Bunny-hop a kerb | Space | HOP | A |
| Bell (moves people aside) | H | BELL | B |
| Accept / decline an order | E / X | ACCEPT / phone card | Y |
| Camera (chase / helmet) | C | Settings | RB |
| Map / pause | M / Esc | ❚❚ | Back / Start |

## Put it on GitHub Pages

The game is four files: `index.html`, `three.min.js`, `city-data.js` and `game.js`. Keep them together in the same folder. The `source` folder and this README are optional.

**Option A: upload in the browser (no command line)**

1. Go to github.com and choose **New repository**. Name it `giza-nosh`, set it to **Public**, then choose **Create repository**.
2. Choose **uploading an existing file**. Drag in the four game files, then choose **Commit changes**.
3. Open **Settings → Pages**. Under **Build and deployment**, set **Source** to *Deploy from a branch*, choose **main** and **/ (root)**, then choose **Save**.
4. After about a minute the game is live at `https://findlay-currie.github.io/giza-nosh/`.

**Option B: Command Prompt (needs Git installed)**

```
cd %USERPROFILE%\Downloads\giza-nosh
git init
git add index.html three.min.js city-data.js game.js README.md
git commit -m "Giza Nosh game"
git branch -M main
git remote add origin https://github.com/findlay-currie/giza-nosh.git
git push -u origin main
```

Then do step 3 from Option A.

You can also double-click `index.html` to play locally. It needs an internet connection only for the display font. Without one, it falls back to Arial Narrow.

## Graphics quality

The game picks **Low** on phones and **Medium** on computers. It also lowers the resolution by itself if the frame rate drops. You can change the quality in **Settings**. The change applies after a page reload.

## What is real and what is made up

| Feature | Source | Tag |
|---|---|---|
| Ground levels (hills and slopes) | Scottish Government LiDAR Phase 5 bare-earth model, 0.5 m, captured 2020–21, used on a 4 m grid. The bike slows uphill and speeds up downhill. | measured |
| Street layout, one-way streets, footpaths, building footprints | OpenStreetMap | measured (mapped) |
| Building eave and ridge heights | LiDAR surface model, for 2,197 of 2,431 buildings. The rest use OSM height tags or a 15.5 m default. | measured; default estimated |
| Roof shape | Gabled or hipped from OSM `roof:shape` where mapped (409 buildings). Otherwise chosen from the footprint's proportions. Pitch comes from the measured eave and ridge. | shape estimated; heights measured |
| Chimney stacks | Placed along ridges and at gables by rule | estimated |
| Spires and towers | OSM heights where mapped (e.g. Barclay Viewforth spire, 76 m). Others found as tall peaks in the LiDAR. Shapes are simplified. | heights measured |
| Kerb-to-kerb road widths | Measured from the kerb step in the LiDAR for 250 of 598 streets. The rest use defaults by road type. | measured; default estimated |
| Cobbles (setts) and paved streets | OSM `surface` tags (95 streets) | measured (mapped) |
| Cycle lanes and bus lanes | OSM `cycleway` tags | measured (mapped) |
| Give-way lines, stop lines, yellow lines, parking-bay lines | Placed by rule from junctions, signals and parking sides | estimated |
| Which sides of a street have parked cars | OSM parking tags (9 streets). Otherwise decided from street type and measured width. | estimated |
| Shop and restaurant names (signs and the app) | OpenStreetMap names (672). Names are invented only where the map has none. The game is not connected with any of these businesses. | measured (mapped) |
| Railings and fences | OSM (244). All are drawn as black iron railings. | positions mapped; style estimated |
| Tree heights and crown sizes | LiDAR canopy, for 3,447 of 3,628 trees | measured |
| Tree, lamp post, bench, bin, bus stop, post box, phone box, bollard and cabinet positions | OpenStreetMap | measured (mapped) |
| Traffic-signal and zebra-crossing positions | OpenStreetMap | measured (mapped) |
| Garden walls and hedges | OpenStreetMap; gaps are opened wherever a path or street crosses them | measured, with gaps estimated |
| Tollcross clock, Masons' Pillars, Meadows sundial | Positions from OSM. Shapes and heights are simplified. | estimated |
| Restaurant and café positions and cuisines (about 300) | OpenStreetMap | measured (mapped) |
| Customer addresses (house number and street) | OpenStreetMap address points | measured (mapped) |
| Customer names and orders | Invented | invented |
| Parked cars | Placed by rule | invented |
| Traffic-light timings (40 s cycle) and traffic behaviour | Rule of thumb | invented |
| Bus colours | Generic madder and white, no logos | invented |
| Arthur's Seat and the Castle on the skyline | Stylised shapes at their real compass bearings | estimated |
| Sun path and dusk timing | A late-April evening, as in the Meadows 3D model | estimated |
| Bike physics | Pedal power, air drag, rolling resistance by surface, tyre grip, leaning into turns, and gravity on slopes. Rider power is set higher than a typical commuter's, to make it fun. | estimated |
| E-bike assist cut-off at 15.5 mph | UK electrically assisted pedal cycle limit | stated in UK rules |
| Giza Nosh brand | Invented | invented |

**Not modelled yet:**

- Bay windows, dormers and individual facade details. The map data and LiDAR don't record them, so they would need street photos.
- The Jawbone arch. It isn't in the map data and I haven't checked whether it is currently standing.

The pause menu follows the general layout of a modern open-world game's pause screen: a map-first view, tabs along the top and a status card. It uses no logos, artwork or fonts from any real game.

## Testing

**Tested in headless Chromium with software graphics, desktop (1280×720) and phone landscape (844×390, touch):**

- loading
- title screen
- receiving and accepting an order
- collecting and delivering an order
- food damage from a crash
- pay, tip and rating
- night lighting
- every pause-menu tab
- the game-over screen
- riding up Bruntsfield Place: the bike reads the measured slope (about 2.5–3.5%) and gravity acts against it
- no script errors

**Not tested:**

- frame rate on a real graphics card or a real phone
- Safari / iPhone
- sound, which is generated in the browser and cannot be heard in a headless test
- gamepad

## Rebuilding from source

The `source` folder holds the parts the game is built from:

- `src/*.js`: game code, in load order
- `build.sh`: joins `src/*.js` into `game.js`
- `game_extract.py`: makes `city-data.js` from an OpenStreetMap export, merging the LiDAR results
- `lidar_extract.py`: reads only the needed parts of the Scottish LiDAR Phase 5 tiles (NT27SW and NT27SE) from the open bucket `srsp-open-data` (no account needed)
- `kerbs_lib.py`: finds kerb lines in the 0.5 m ground model to measure road widths

## Credits

- Map data © OpenStreetMap contributors, available under the Open Database Licence (ODbL). The credit stays on screen at all times.
- Height data: LiDAR for Scotland Phase 5 (DTM and DSM). Crown copyright Scottish Government and Fugro (2021), Open Government Licence v3.0.
- 3D engine: three.js r149 (MIT licence).
- All sound is synthesised in the browser. No audio files are used.
