// "Get the app" (get-app.mjs): each system gets its own installer from the desktop release; any other, the release page.
import assert from "node:assert/strict";
import test from "node:test";
import { appLink, DESKTOP, nextStep, RELEASE_PAGE } from "../get-app.mjs";

const file = (name) => `https://github.com/Hologram-Technologies/holospace/releases/download/${DESKTOP.tag}/${name}`;

test("each desktop system gets its installer; a phone or a Chromebook the release page", () => {
  assert.equal(appLink({ platform: "Windows", arch: "x86" }).href, file("Hologram-0.1.0-win-x64.exe"));
  assert.equal(appLink({ platform: "Windows", arch: "arm" }).href, file("Hologram-0.1.0-win-arm64.exe"));
  assert.equal(appLink({ platform: "macOS", arch: "arm" }).href, file("Hologram-0.1.0-mac-universal.dmg"));
  assert.equal(appLink({ ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" }).href, file("Hologram-0.1.0-mac-universal.dmg"));
  assert.equal(appLink({ platform: "Linux x86_64", ua: "X11; Linux x86_64" }).href, file("Hologram-0.1.0-linux-x86_64.AppImage"));
  assert.equal(appLink({ ua: "X11; Linux aarch64" }).href, file("Hologram-0.1.0-linux-arm64.AppImage"));
  assert.equal(appLink({ platform: "Android", ua: "Linux; Android 14" }).href, RELEASE_PAGE);
  assert.equal(appLink({ ua: "iPhone; CPU iPhone OS 18_0" }).href, RELEASE_PAGE);
  assert.equal(appLink({ ua: "X11; CrOS x86_64" }).href, RELEASE_PAGE);
  assert.equal(appLink({}).href, RELEASE_PAGE);
});

test("what to do next is said for the file it was made for", () => {
  assert.match(nextStep(file("Hologram-0.1.0-win-x64.exe")), /installs and opens by itself/);
  assert.match(nextStep(file("Hologram-0.1.0-mac-universal.dmg")), /drag Hologram into Applications/);
  assert.match(nextStep(file("Hologram-0.1.0-linux-x86_64.AppImage")), /executable/);
  assert.match(nextStep(RELEASE_PAGE), /release page/);
});
