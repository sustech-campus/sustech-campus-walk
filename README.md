<p align="center">
  <img src="public/icon.svg" width="88" height="88" alt="">
</p>

<h1 align="center">SUSTech Campus Walk</h1>

<p align="center">Fly a virtual drone over Southern University of Science and Technology in Shenzhen, right in your browser.</p>

<p align="center">
  <a href="https://sustech-campus.online/?lang=en"><img src="https://img.shields.io/badge/Live_demo-087F72?style=flat-square" alt="Live demo"></a>
  <a href="https://www.modelscope.cn/datasets/hanxudong159/sustech-campus"><img src="https://img.shields.io/badge/ModelScope-Blender_scene-2563EB?style=flat-square&amp;logo=blender&amp;logoColor=white" alt="Download the Blender scene on ModelScope"></a>
  <a href="https://github.com/sustech-campus/sustech-campus-studio"><img src="https://img.shields.io/badge/GitHub-Campus_Studio-27384D?style=flat-square&amp;logo=github&amp;logoColor=white" alt="Campus Studio export tools on GitHub"></a>
  <br>
  <a href="https://github.com/mrdoob/three.js/tree/r180"><img src="https://img.shields.io/badge/three.js-r180-252B36?style=flat-square&amp;logo=threedotjs" alt="Three.js r180"></a>
  <a href="https://get.webgl.org/webgl2/"><img src="https://img.shields.io/badge/WebGL-2.0-9C2E39?style=flat-square&amp;logo=webgl" alt="WebGL 2.0"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/Code-Apache_2.0-4A667B?style=flat-square" alt="Code under Apache 2.0"></a>
  <a href="LICENSES/CC-BY-NC-4.0.txt"><img src="https://img.shields.io/badge/Assets_%26_docs-CC_BY--NC_4.0-92572A?style=flat-square" alt="Original assets and documentation under CC BY-NC 4.0"></a>
</p>

<p align="center"><strong>English</strong> &nbsp;·&nbsp; <a href="README.zh-CN.md">简体中文</a></p>

[![Aerial view of campus with the minimap, flight instruments and viewpoint strip](media/campus-en.jpg)](https://sustech-campus.online/?lang=en)

## Explore the campus

Choose one of **40 viewpoints** and take the controls. Fly from the rooftops down to a courtyard, switch from afternoon to night, then share a link that opens at the same position, angle, zoom and time of day.

<table>
  <tr>
    <th width="50%">At ground level</th>
    <th width="50%">After dark</th>
  </tr>
  <tr>
    <td width="50%"><img src="media/banyan-en.jpg" alt="Banyan canopy and flight controls at ground level" width="100%"></td>
    <td width="50%"><img src="media/night-en.jpg" alt="Illuminated campus buildings with the nighttime flight interface" width="100%"></td>
  </tr>
</table>

| Control | Keyboard and mouse | Touch |
| --- | --- | --- |
| Move | W A S D | Right stick |
| Ascend / descend | E / Q | Left stick up / down |
| Look around | Drag | Drag to look, left stick to turn |
| Zoom | Scroll | Pinch |

The speed gauge cycles through **4, 12 and 32 m/s**. The default is 12 m/s. Hold Shift for a temporary boost. The chevron beside the instruments hides the viewpoint strip.

## Run locally

Serve the viewer with Python 3. The checkout includes the browser dependencies and model tiles.

```sh
git clone https://github.com/sustech-campus/sustech-campus-walk.git
cd sustech-campus-walk
python3 -m http.server 4173 --bind 127.0.0.1 --directory public
```

Open [localhost:4173](http://127.0.0.1:4173/?lang=en) in a browser with WebGL 2 and gzip stream support. The model loads while you read the notice. The entry button unlocks after 10 seconds.

## Edit the campus in Blender

Download **`SUSTech-Campus.blend`** from [ModelScope](https://www.modelscope.cn/datasets/hanxudong159/sustech-campus) to edit the outdoor scene. Open it in Blender 4.0 with the textures already packed. One scene unit represents one metre. Use [SUSTech Campus Studio](https://github.com/sustech-campus/sustech-campus-studio) to export your edits as web tiles and check them in the viewer.

## How it works

The [renderer](public/js/airspace.js) first draws a campus preview. As you fly, the [streaming code](public/js/stream.js) selects visible regions and loads nearby detail within a [device-specific memory budget](public/js/quality.js). Desktop and mobile use the same scene. The [camera presets](public/assets/views.json) can frame a building differently in portrait orientation.

## Development

Develop on `main`. Only the manual [Release workflow](https://github.com/sustech-campus/sustech-campus-walk/actions/workflows/release.yml) updates `production`. Cloudflare Pages verifies the signed files and serves `public/`.

Run the local checks with Node.js 24 and Python 3.11 or later.

```sh
node --test tests/flight.test.mjs
python3 -m unittest discover -s tests
python3 scripts/check-site.py
```

[Viewer CI](.github/workflows/ci.yml) checks changes on pull requests and pushes to `main`. See [browser testing and releases](RELEASING.md) for Chromium setup, version selection and rollback.

## Contribute

[Report a viewer bug](https://github.com/sustech-campus/sustech-campus-walk/issues/new?template=viewer.yml) · [Suggest a campus correction](https://github.com/sustech-campus/sustech-campus-studio/issues/new?template=campus.yml) · [Contribution guide](https://github.com/sustech-campus/.github/blob/main/CONTRIBUTING.md)

Use **Share** in the viewer to include your exact viewpoint and time of day. If the viewer won't open, describe what you tried and what happened.

## Attribution and license

This is an unofficial reconstruction by GPT-6.3 Astra based on OpenStreetMap, elevation data, panoramas, photos and videos. Dimensions and heights are approximate. Use it for visualization only.

| Material | License |
| --- | --- |
| Original viewer code, scripts and tests | [Apache License 2.0](LICENSE) permits commercial reuse of the software. |
| Original campus models, scene tiles, textures, artwork, screenshots and documentation | [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/) allows noncommercial sharing and adaptation with credit, a license link and an indication of changes. |
| Third-party software, geographic data and artwork | Each source keeps its [own terms](THIRD_PARTY_NOTICES.md). University marks remain under their owners’ control. |

[Sources and credits](ATTRIBUTION.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)
