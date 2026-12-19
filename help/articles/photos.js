// Munetios Help Center: Munetios Photos.
window.MunetiosHelp.add("photos", [
  { s: "photos-get-started", t: "Get started with Munetios Photos", p: true, k: "photos videos library backup encrypted",
    d: "A private photo and video library with encrypted backup.",
    b: `## How it works
Photos and videos are encrypted on your device, back up to Munetios Cloud in encrypted pieces, and stay organized the same way on every device. Photos works offline as an installable app.
## Library sections
Photos, Memories, Favorites, Videos, Screenshots, Albums, Archive, Locked folder, and Recently deleted.`,
    r: ["photos-backup", "photos-albums", "photos-edit"] },
  { s: "photos-backup", t: "Back up photos to Munetios Cloud", p: true, k: "backup upload cloud sync chunks slow connection",
    d: "Encrypted, resumable uploads that wait while you're offline.",
    b: `## Backup
Sign in and turn on backup in Settings. Uploads are split into encrypted 4 MiB chunks that resume where they stopped, retry with backoff, and wait while you're offline.
## Upload quality
Choose Original, High, Medium, or Low in Settings.`,
    r: ["photos-storage", "troubleshooting-uploads"] },
  { s: "photos-albums", t: "Create and share albums", k: "albums shared album editor viewer",
    d: "Organize albums and share them as Editor or Viewer.",
    b: `## Albums
Create albums with covers, descriptions, and sorting.
## Share an album
Share by Munetios account email as Editor (add and remove photos) or Viewer (view photos). Album members can download only the photos in that album. The owner can remove any photo; others can remove only what they added. Stopping sharing deletes the shared album and its key from the server, and your photos stay in your library.`,
    r: ["photos-get-started", "privacy-sharing"] },
  { s: "photos-edit", t: "Edit photos", k: "edit adjust filters crop rotate brush",
    d: "Adjust, filter, crop, and draw on photos.",
    b: `## Editing tools
- Adjust: brightness, contrast, saturation, warmth, sepia, blur, vignette, sharpen, grain, fade, hue, and tint.
- Filters: Vivid, Mono, Cool, Warm, Dramatic, Noir, Golden, Teal and orange, Duotone, and Color pop.
- Crop and rotate with aspect ratios and flipping.
- Paint with a brush, pen, or marker.
Hold to compare with the original, undo and redo, and save as a copy.`,
    r: ["photos-ai-eraser"] },
  { s: "photos-ai-eraser", t: "Remove objects with the AI eraser", k: "ai eraser remove object on device",
    d: "Erase things from photos with on-device AI.",
    b: `## Use the eraser
1. Open a photo and choose the AI eraser.
2. Paint over what you want to remove.
3. Choose Erase.
The model downloads once (about 28 MB) after you agree, then runs on your device. Your photos never leave it.`,
    r: ["photos-edit", "privacy-ai"] },
  { s: "photos-locked-folder", t: "Use the Locked folder", k: "locked folder pin private hidden",
    d: "Hide items behind a PIN that never leaves your device.",
    b: `## Locked folder
Items in the Locked folder are protected by a 4–12 digit PIN that never leaves your device. They're hidden from the library, albums, and Munetios Cloud.`,
    r: ["photos-get-started"] },
  { s: "photos-search", t: "Search and filter photos", k: "search filter color captions tags rating",
    d: "Find photos by color, date, caption, and more.",
    b: `## Filters
Filter by photos, videos, favorites, edited, rated, large files, in Munetios Cloud, or only on this device.
## Search
Search by color with one tap, or search photos, dates, and captions. Add captions, star ratings, and tags to find things later.`,
    r: ["photos-get-started"] },
  { s: "photos-memories", t: "Memories and Year in review", k: "memories on this day year in review slideshow",
    d: "Look back at past years.",
    b: `## Memories
Memories show this day in past years and favorites by month, with slideshows. Turn memories on or off in Settings.
## Year in review
See photos and videos so far, the busiest month, and highlights.`,
    r: ["photos-get-started"] },
  { s: "photos-duplicates", t: "Find duplicates", k: "duplicates identical",
    d: "Keep one copy of identical files.",
    b: `## Duplicates
Identical files are matched by content. Keep one, and the others go to Recently deleted.`,
    r: ["photos-storage"] },
  { s: "photos-storage", t: "Manage Photos storage", p: true, k: "storage free up space large items full",
    d: "See what's backed up and free up space on this device.",
    b: `## Storage
Open Storage to see what's backed up, back up everything, free up space on this device, and find large items. When your Munetios Cloud storage is full, new uploads wait and Photos tells you.`,
    r: ["photos-duplicates", "troubleshooting-storage"] },
  { s: "photos-collage-compare", t: "Make a collage or compare photos", k: "collage compare side by side",
    d: "Combine photos or compare two side by side.",
    b: `## Tools
- Collage: combine two or more photos in a grid, row, or column.
- Compare: two photos side by side or with a slider.`,
    r: ["photos-edit"] },
  { s: "photos-camera", t: "Take photos and record your screen", k: "camera record screen",
    d: "Capture right in the app.",
    b: `## Capture
Use Camera and Record screen in Photos to add new items directly to your library.`,
    r: ["photos-get-started"] },
  { s: "photos-download", t: "Download and import ZIP files", k: "download zip import remove location",
    d: "Download photos and remove location details.",
    b: `## Download
Download items as a ZIP. You can remove location and camera details when you download.
## Import
Use Import ZIP to bring photos in.`,
    r: ["privacy-photo-location"] },
  { s: "photos-deleted", t: "Restore deleted photos", k: "recently deleted restore",
    d: "Bring back items from Recently deleted.",
    b: `## Recently deleted
Deleted items stay in Recently deleted for the number of days you choose in Settings. Restore them before then.`,
    r: ["photos-storage"] },
  { s: "photos-archive", t: "Archive photos", k: "archive hide",
    d: "Hide items from the main library without deleting them.",
    b: `## Archive
Archive items to hide them from the main library. Find them in Archive.`,
    r: ["photos-locked-folder"] },
]);
