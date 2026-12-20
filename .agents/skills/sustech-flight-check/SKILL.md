---
name: sustech-flight-check
description: Test drone motion, keyboard and touch controls, viewpoint links and the flight HUD in SUSTech Campus Walk. Use when changing flight physics, camera composition, labels or the responsive control layout.
---

# Check the campus flight controls

Start at the viewer root. Run the [motion check](../../../tests/flight.test.mjs) with Node 22.7 or newer and serve the site locally.

```sh
node --test tests/flight.test.mjs
python3 -m http.server 4173 --bind 127.0.0.1 --directory public
```

For the automated WebGL pass, follow [the Chromium setup](../../../RELEASING.md) and run `python3 tests/browser_smoke.py`. It serves its own clean local preview. For manual checks, reuse a running preview if it serves this checkout. Use a WebGL 2 browser. Start at [the panorama](http://127.0.0.1:4173/?lang=en&time=afternoon#sky). Let the notice count down while visible. Check that the scene cannot take input before acceptance.

## Flight and camera

- [drone.js](../../../public/js/drone.js) uses metres in east, altitude, south order. [views.json](../../../public/assets/views.json) uses east, north, elevation. Use `viewPose` and `viewFov` for portraits and the full `#fly` fragment for a shared pose. A named view sets the initial pose once.
- Check steady flight over open space before testing walls. The meter shows actual displacement, including floor corrections. Compare W, W+D+E and a fully deflected right stick. Check Shift press and release, switching speeds and stopping on blur. A partial stick should still give fine control.
- Fly from a high view down to a building, turn quickly, cross into another area and return. Look for missing tiles, delayed controls and visible seams. Use the browser network panel to distinguish canceled offscreen requests from broken URLs.
- Check that selecting a landmark, moving away, folding the strip and reopening it does not snap the camera back. Share the resulting pose and open the link in another tab.

## HUD and screenshots

Check both English and Simplified Chinese. Try a laptop, a 320 px wide phone and a short landscape touch viewport. Verify that the chevron stays on the instrument row and accessible in both states, the sticks are unobstructed and labels avoid all visible controls. [landmarks.js](../../../public/js/landmarks.js) uses individual control bounds to place labels.

For README captures use the running site with the HUD and strip visible. Wait for the preview to give way to detailed geometry. The current desktop covers use a 1680 × 945 afternoon panorama with labels toggled off. The Banyan Tree image uses labels on, and the night image uses labels off. Capture both gallery images at 1680 × 945 and keep the two table columns equal. Save the matching language under `media/`. Keep the in-app thumbnails separate.
