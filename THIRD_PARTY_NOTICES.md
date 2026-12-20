# Third-party notices · SUSTech Campus Walk

Third-party software, data and artwork retain their own terms. The [Apache License 2.0](LICENSE) covers the original viewer code, scripts and tests. The project's original models, scene tiles, textures, artwork, screenshots and documentation use [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/legalcode.en). See [Sources and attribution](ATTRIBUTION.md) for credit instructions, underlying datasets, individual site references and modeling methods.

## Browser software

[Three.js r180](https://github.com/mrdoob/three.js/tree/r180) (0.180.0) · Copyright © 2010-2025 three.js authors · MIT

The site serves a custom ES module built from Three.js. Keep the [full copyright and MIT license](public/vendor/three-LICENSE.txt) with [the bundled module](public/vendor/three.js) when copying or redistributing the site.

## Map and elevation data

**Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)** under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Sources include the [campus boundary](https://www.openstreetmap.org/way/456349157) and [Geofabrik’s Guangdong extract](https://download.geofabrik.de/asia/china/guangdong.html). The scene uses projected, clipped and edited features. The [flight boundary](public/js/boundary.js) extends beyond the mapped campus.

The OSM extracts, derivative geographic database and OSM-derived off-campus meshes retain their ODbL terms. The project’s restrictions on original content do not override those terms. When publicly using a derivative database or a work produced from it, see sections 4.3–4.6 of the ODbL for attribution, sharing and access requirements. The separately maintained geographic archive is named `GeoData.zip`.

The terrain combines resampled [Copernicus DEM GLO-30](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM) and [Mapzen Terrain Tiles](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) with local height adjustments.

> produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.
>
> Terrain Tiles was accessed on 2026-12-13 from [AWS Registry of Open Data](https://registry.opendata.aws/terrain-tiles/). Mapzen. Global ETOPO1 terrain data U.S. National Oceanic and Atmospheric Administration. United States 3DEP (formerly NED) and global GMTED2010 and SRTM terrain data courtesy of the U.S. Geological Survey.

## Skies and materials

The model uses the following [Poly Haven assets](https://polyhaven.com/license) under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). The web exports contain processed skies and material maps.

| Source assets | Artists |
| --- | --- |
| [Kloofendal 48d Partly Cloudy](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky), [Qwantani Late Afternoon](https://polyhaven.com/a/qwantani_late_afternoon_puresky), [Qwantani Dusk 2](https://polyhaven.com/a/qwantani_dusk_2_puresky) | Greg Zaal, Jarod Guest |
| [Industrial Sunset 02](https://polyhaven.com/a/industrial_sunset_02_puresky) | Sergej Majboroda, Jarod Guest |
| [Granite Tile 02](https://polyhaven.com/a/granite_tile_02), [Concrete Pavement](https://polyhaven.com/a/concrete_pavement), [Grass Ground](https://polyhaven.com/a/grass_ground) | Charlotte Baglioni |
| [Grey Plaster](https://polyhaven.com/a/grey_plaster) | Rob Tuytel |
| [Concrete Wall 004](https://polyhaven.com/a/concrete_wall_004) | Charlotte Baglioni, Dario Barresi |
| [Clean Asphalt](https://polyhaven.com/a/clean_asphalt) | Dimitrios Savva |
| [Wood Table 001](https://polyhaven.com/a/wood_table_001) | Dimitrios Savva, Rico Cilliers |
| [Bark Willow](https://polyhaven.com/a/bark_willow) | Dimitrios Savva, Dario Barresi |

The display lookup table in `public/assets/agx.bin` was sampled from Blender’s color-managed output. [Blender’s configuration](https://github.com/blender/blender/blob/v4.0.0/release/datafiles/colormanagement/config.ocio) credits [AgX](https://github.com/sobotka/AgX) to Troy Sobotka, with further development by Zijun Eary Zhou, Mark Faderbauer and Sakari Kapanen.

## Signage and university marks

- The signs use lettering generated from [Noto Sans CJK](https://github.com/notofonts/noto-cjk/blob/main/Sans/LICENSE) (© 2014–2021 Adobe) and [Noto Serif CJK](https://github.com/notofonts/noto-cjk/blob/main/Serif/LICENSE) (© 2017–2023 Adobe), both under the SIL Open Font License 1.1. [DejaVu Sans](https://dejavu-fonts.github.io/License.html) incorporates Bitstream Vera (© 2003 Bitstream, Inc.) and Arev (© 2006 Tavmjong Bah). DejaVu changes are in the public domain. The site ships sign geometry and uses system fonts for its interface. It includes no font files.
- The gate, stone monument and shuttle buses feature elements of [Southern University of Science and Technology’s visual identity](https://www.sustech.edu.cn/zh/school_logo.html). The university and other rights holders retain their rights to those marks. This independent project grants no permission to reuse them or imply university endorsement.
