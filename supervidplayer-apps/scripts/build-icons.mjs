// Launcher icons and the TV banner from the web client's logo:  node supervidplayer-apps/scripts/build-icons.mjs
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
const apps = path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), site = path.join(apps, "..");
const sharp = createRequire(path.join(site, "package.json"))("sharp");
const logo = path.join(site, "supervidplayer/assets/supervidplayer-logo.png");
const glow = (w, h) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="a" x2="1" y2="1"><stop stop-color="#2a0b45"/><stop offset="1" stop-color="#4a0b3a"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#a)"/></svg>`);
const res = (...parts) => path.join(apps, "android/app/src", ...parts);
const save = async (file, image) => { await mkdir(path.dirname(file), { recursive: true }); await image.png().toFile(file); };
const on = async (w, h, size, extra = []) => sharp(glow(w, h)).composite([{ input: await sharp(logo).resize(size, size).toBuffer(), left: extra.length ? Math.round(h * 0.14) : Math.round((w - size) / 2), top: Math.round((h - size) / 2) }, ...extra]);
for (const [name, scale] of Object.entries({ mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 })) {
  await save(res("main/res/mipmap-" + name, "ic_launcher.png"), await on(48 * scale, 48 * scale, Math.round(38 * scale)));
  const side = 108 * scale, mark = Math.round(58 * scale), gap = Math.round((side - mark) / 2);
  await save(res("main/res/drawable-" + name, "ic_foreground.png"), sharp(await sharp(logo).resize(mark, mark).toBuffer()).extend({ top: gap, left: gap, bottom: side - mark - gap, right: side - mark - gap, background: "#0000" }));
}
await mkdir(res("main/res/mipmap-anydpi-v26"), { recursive: true });
await writeFile(res("main/res/mipmap-anydpi-v26/ic_launcher.xml"), `<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android"><background android:drawable="@color/icon_background" /><foreground android:drawable="@drawable/ic_foreground" /></adaptive-icon>\n`);
const text = await sharp({ text: { text: '<span foreground="#fff3fb">SuperVidPlayer</span>', font: "Munetios UI v4 Font", fontfile: path.join(site, "fonts/google-sans-flex/munetios-ui-v4-font.ttf"), rgba: true, height: 60 } }).resize({ width: 370 }).png().toBuffer({ resolveWithObject: true });
await save(res("tv/res/drawable-xhdpi/banner.png"), await on(640, 360, 150, [{ input: text.data, left: 225, top: Math.round((360 - text.info.height) / 2) }]));
const icon = path.join(apps, "ios/SuperVidPlayer/Assets.xcassets/AppIcon.appiconset");
await save(path.join(icon, "icon.png"), (await on(1024, 1024, 760)).flatten({ background: "#2a0b45" }).removeAlpha());
await writeFile(path.join(icon, "Contents.json"), JSON.stringify({ images: [{ filename: "icon.png", idiom: "universal", platform: "ios", size: "1024x1024" }], info: { author: "xcode", version: 1 } }, null, 2));
await writeFile(path.join(apps, "ios/SuperVidPlayer/Assets.xcassets/Contents.json"), JSON.stringify({ info: { author: "xcode", version: 1 } }, null, 2));
console.log("icons ready");
