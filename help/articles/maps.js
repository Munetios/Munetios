// Munetios Help Center: Munetios Maps.
window.MunetiosHelp.add("maps", [
  { s: "maps-search-directions", t: "Search places and get directions", p: true, k: "directions route search places voice turn by turn",
    d: "Find places by name or voice and get turn-by-turn directions.",
    b: `## Search
Search places by name, or by voice.
## Directions
Get directions with turn-by-turn steps. Turn sound on or off, and export a route as a GPX file. Near Me and History show places you looked up.`,
    r: ["maps-home", "maps-traffic"] },
  { s: "maps-home", t: "Set your home address", k: "home casa address directions",
    d: "Add your home for one-tap directions.",
    b: `## Home
Add your home address (Casa in Spanish) for one-tap directions. It's saved to your Munetios account with end-to-end encryption, or on this device when you're signed out.`,
    r: ["maps-search-directions", "maps-privacy"] },
  { s: "maps-markers", t: "Drop and manage markers", k: "markers pins rename import export nearest",
    d: "Save places with markers and sort them by distance.",
    b: `## Markers
Drop markers, rename them, and search them. Sort by newest, name, or nearest to you (with distance and direction). Import and export markers as files.
## Saved views
Saved views remember places you framed so you can return to them.`,
    r: ["maps-share-view"] },
  { s: "maps-measure", t: "Measure distance and area", k: "measure distance area perimeter",
    d: "Tap points to measure, or draw a shape.",
    b: `## Measure
Tap points to measure a distance, or draw a shape to see its area and perimeter.`,
    r: ["maps-coordinates"] },
  { s: "maps-coordinates", t: "Go to coordinates or a Plus Code", k: "coordinates latitude longitude plus code dms decimal",
    d: "Jump to decimal degrees, degrees-minutes-seconds, or a Plus Code.",
    b: `## Go to coordinates
Enter decimal degrees (40.7128, -74.0060), degrees-minutes-seconds, or a Plus Code (87G7PX7V+4H). Use the coordinate grid and formats tool to change how coordinates are shown.`,
    r: ["maps-measure"] },
  { s: "maps-traffic", t: "See live traffic", p: true, k: "traffic live roads congestion",
    d: "Roads colored from fast to slow, built from anonymous reports.",
    b: `## Live traffic
Live traffic colors roads from fast to slow using anonymous speed reports that people choose to share while navigating. A road segment needs at least two reports before it appears. When there are no live reports, Maps shows typical traffic for the time.
## Why traffic is missing
Traffic appears after enough people share anonymous speeds in an area. Zoom in to see it.`,
    r: ["maps-share-speeds", "maps-privacy"] },
  { s: "maps-share-speeds", t: "Share anonymous speeds", k: "share speeds traffic reports opt in",
    d: "Help build live traffic without revealing who you are.",
    b: `## Share speeds
Speed sharing is off until you turn on Share speeds.
## What's shared
- Reports carry no account, device, or trip identifier.
- The first and last 500 m of every trip are never sent.
- Reports are kept for 15 minutes. Only each road cell's long-run free-flow speed is saved.`,
    r: ["maps-traffic", "maps-privacy"] },
  { s: "maps-layers", t: "Satellite imagery and night lights", k: "satellite layer night city lights imagery",
    d: "Switch between the map and satellite imagery.",
    b: `## Layers
Switch between the map and satellite imagery, and turn on night on satellite to see city lights. Imagery includes Sentinel-2 cloudless (CC BY 4.0), NASA Blue Marble, and NASA Black Marble city lights.`,
    r: ["maps-day-night"] },
  { s: "maps-day-night", t: "Day and night, sunrise and sunset", k: "sunrise sunset day night dark map",
    d: "See the sun's position and shade the night side of Earth.",
    b: `## Sun tools
- Sunrise and sunset: times at the map center, day length, and where the sun is right now.
- Day and night: shades the night side of Earth for the current time.
- Auto dark map: the map turns dark after sunset.`,
    r: ["maps-layers"] },
  { s: "maps-share-view", t: "Share a view or save a map image", k: "share link png image save",
    d: "Copy a link to what you see or download a picture.",
    b: `## Share
Share this view copies a link to exactly what you see. Save map image downloads the view as a PNG.`,
    r: ["maps-markers"] },
  { s: "maps-3d", t: "3D view, rotate, and full screen", k: "3d tilt rotate north full screen",
    d: "Tilt and rotate the map.",
    b: `## 3D and orientation
Use 3D view to tilt and rotate the map. Reset to north to straighten it, and use full screen for more space.`,
    r: ["maps-layers"] },
  { s: "maps-space", t: "Visit the Moon, planets, and beyond", k: "moon planets solar system galaxy space",
    d: "Explore the Moon and zoom out to the universe.",
    b: `## Space
Visit the Moon with NASA LRO imagery and see its current phase. Zoom out to explore the solar system from Mercury to Pluto, then nearby stars, the Milky Way, the Local Group, the Andromeda and Triangulum galaxies, and the observable universe. Time controls speed up or pause the planets.`,
    r: ["maps-layers"] },
  { s: "maps-privacy", t: "Maps and your privacy", k: "privacy encryption location traffic data",
    d: "What Maps stores and what it shares.",
    b: `## Your data
Your home address and markers sync with end-to-end encryption when you're signed in, or stay on your device when you're not. Live traffic uses only anonymous reports you choose to share.`,
    r: ["maps-share-speeds", "privacy-encryption"] },
  { s: "maps-offline", t: "Use Maps with a weak connection", k: "offline saved views markers device",
    d: "What's available on this device when you're offline.",
    b: `## Offline
Saved views and markers are kept on this device. Map tiles need a connection to load.`,
    r: ["troubleshooting-offline"] },
  { s: "maps-gpx", t: "Export a route as GPX", k: "gpx export route file",
    d: "Save directions to use in other apps.",
    b: `## Export
After you get directions, export the route as a GPX file to use in another app or device.`,
    r: ["maps-search-directions"] },
]);
