# 素材来源与许可

「南科大校园漫游」是独立制作的南方科技大学校园三维重建项目。下列许可各自适用于对应素材，不构成对整个模型、网页代码或学校标识的统一授权。

This is an independent 3D reconstruction of the Southern University of Science and Technology (SUSTech) campus. Each license covers only the material it names. None grants a blanket license for the model, the website code or the university’s marks.

## 原创内容 · Original work

© 2026 SUSTech Campus Walk contributors

本仓库原创的网页代码、脚本和测试采用 [Apache License 2.0](LICENSE)。原创校园模型及其分块、纹理、美术作品、截图和文档采用 [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/legalcode.zh-hans)。非商业分享和改编时，请署名、附上许可链接并注明修改。若将网页代码用于商业项目，请逐项确认所用素材的商业使用权限。

The original viewer code, scripts and tests in this repository are licensed under the [Apache License 2.0](LICENSE). The original campus models and their tiles, textures, artwork, screenshots and documentation are licensed under [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/legalcode.en). When sharing or adapting this material for noncommercial purposes, give credit, link the license and indicate any changes. Commercial projects that reuse the viewer code need separate rights to any restricted assets they include.

建议署名 · Suggested credit

> [SUSTech Campus Walk · 南科大校园漫游](https://github.com/sustech-campus/sustech-campus-walk) © 2026 SUSTech Campus Walk contributors · [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/)

请按下文保留适用的第三方署名。
Retain the applicable third-party credits below.

## 地图与地形 · Maps and terrain

地图数据 © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)。项目使用[校园及周边地图](https://www.openstreetmap.org/#map=16/22.6030/113.9975)和 [Geofabrik 广东数据](https://download.geofabrik.de/asia/china/guangdong.html)，提取建筑轮廓、道路、轨道、水体和用地后，投影到局部米制坐标系。OSM 提取数据、派生地理数据库及据此生成的校外补建地物网格沿用 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)。

校内地形结合 [Copernicus DEM GLO-30](https://registry.opendata.aws/copernicus-dem/) 和 [Mapzen Terrain Tiles](https://registry.opendata.aws/terrain-tiles/)，经重采样、平滑和地坪调整生成。周边山体采用 Mapzen 的 N22E113、N22E114 瓦片。校园相对高差另参考[全景位置记录](https://mirrors.sustech.edu.cn/site/sustech-pano/202204/pano.xml)和[校方场地标高资料](https://gao.sustech.edu.cn/uploads/202202/15103704_32883.pdf#page=5)。模型中的高度与距离仅供场景展示。

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). The project uses the campus map and Geofabrik’s Guangdong extract to place building footprints, roads, railways, water and land use areas in a local coordinate system in metres. The OSM extracts, derived database and additional off-campus meshes generated from these data remain under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).

Campus terrain combines Copernicus DEM GLO-30 and Mapzen Terrain Tiles, resampled and smoothed to adjust ground levels. The surrounding hills use tiles N22E113 and N22E114. Panorama coordinates and university site elevations helped establish relative heights. Distances and elevations are for visualization only.

按 [Copernicus 署名要求](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM)与 [Terrain Tiles 来源说明](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)保留以下声明。

> produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.
>
> Terrain Tiles was accessed on 2026-12-13 from [AWS Registry of Open Data](https://registry.opendata.aws/terrain-tiles/). Mapzen. Global ETOPO1 terrain data U.S. National Oceanic and Atmospheric Administration. United States 3DEP (formerly NED) and global GMTED2010 and SRTM terrain data courtesy of the U.S. Geological Survey.

## 材质、植被与人物 · Materials, vegetation and people

Blender 模型内嵌的天空环境和下列材质来自 [Poly Haven](https://polyhaven.com/license)，使用 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)。

- 天空环境包括 [Kloofendal](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky)、[Qwantani 午后](https://polyhaven.com/a/qwantani_late_afternoon_puresky)、[工业区日落](https://polyhaven.com/a/industrial_sunset_02_puresky)和 [Qwantani 暮色](https://polyhaven.com/a/qwantani_dusk_2_puresky)。
- 建筑和地面采用[花岗岩](https://polyhaven.com/a/granite_tile_02)、[灰泥](https://polyhaven.com/a/grey_plaster)、[混凝土墙](https://polyhaven.com/a/concrete_wall_004)、[混凝土铺装](https://polyhaven.com/a/concrete_pavement)、[沥青](https://polyhaven.com/a/clean_asphalt)及[木材](https://polyhaven.com/a/wood_table_001)。
- 植被使用[草地](https://polyhaven.com/a/grass_ground)与[柳树皮](https://polyhaven.com/a/bark_willow)材质。

项目通过程序生成树木、草簇、车辆和虚构行人，以及立面、窗灯、草地过渡和街道遮罩。建筑外观参考[学校导览](https://www.sustech.edu.cn/vr.html)、[校园全景](https://mirrors.sustech.edu.cn/site/sustech-pano/202204/)、设计资料和实景照片。模型未将这些参考照片用作贴图。

[Poly Haven](https://polyhaven.com/license) supplies the listed skies and materials under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). The project generates trees, grass tufts, vehicles, fictional pedestrians, façades, lit windows, grass transitions and street masks procedurally. The university’s visitor guide, panoramas and site photos informed the geometry. The model uses no reference photos as textures.

## 校园标识与文字 · University marks and lettering

校门、校名石和校巴上可见的校名书法、火炬等标识取自[南方科技大学视觉识别系统](https://www.sustech.edu.cn/zh/school_logo.html)。校巴涂装参考[交通类图样](https://www.sustech.edu.cn/uploads/files/2022/11/11141704_45992.pdf#page=157)。部分楼宇和设施标牌使用 [Noto Sans CJK](https://github.com/notofonts/noto-cjk/blob/main/Sans/LICENSE)、[Noto Serif CJK](https://github.com/notofonts/noto-cjk/blob/main/Serif/LICENSE) 和 [DejaVu Sans](https://dejavu-fonts.github.io/License.html) 生成文字轮廓，模型未嵌入字体文件。

学校标识及其他第三方作品的权利归相应权利人所有。本项目不授予单独使用校方标识的权利。公开分发含这些标识的可编辑模型前，需核实授权范围。请勿以本项目名义暗示校方认可或背书。

The campus gate, stone monument and shuttle buses use calligraphy and the torch emblem from the university’s visual identity system. The buses follow its vehicle graphics guidelines. Some signs use outlines from Noto Sans CJK, Noto Serif CJK and DejaVu Sans. The model embeds no font files.

The respective owners retain the rights to university marks and other third-party works. This project grants no right to use the marks separately. Verify permissions before publicly distributing an editable model containing them. Please do not imply university endorsement.

## 网页与地理附件 · Website and geographic data

无人机飞行场景使用 [Three.js r180](https://github.com/mrdoob/three.js/tree/r180)，随站点提供 [MIT 许可全文](public/vendor/three-LICENSE.txt)。机位与飞行画面均由浏览器实时绘制，缩略图来自同一场景。地理附件 `GeoData.zip` 与建模源文件单独保存，含地图源数据、模型差异和使用说明。网页运行不需要下载该附件。

The browser renders all viewpoints in a single real-time scene using Three.js r180. The site includes the [MIT license](public/vendor/three-LICENSE.txt). The separately stored `GeoData.zip` archive includes source map data, notes on changes and usage instructions. It is not needed to run the website.

## 分区参考资料 · Site references

以下资料用于复核空间关系和外观。参考照片、视频、卫星切片和参考模型原件均未随网站分发。

The references below helped check the layout and appearance of individual sites. The website does not distribute the source images, videos, satellite tiles or reference model.

### 体育场外梯与老校区步行环线

路口复核参考[南科大图书馆宣传片](https://media.lib.sustech.edu.cn/index.php?a=show&c=index&catid=36&id=18&m=content)、[校内全景](https://mirrors.sustech.edu.cn/site/sustech-pano/202204/#node155,270,0,90,0)、[校方招标附件](https://biddingoffice.sustech.edu.cn/search/news/id/3122/pid)、[松禾体育场建成照片](https://newshub.sustech.edu.cn/html/202608/47831.html)以及 2020 年的参考模型。

润杨体育馆西看台和分段外梯参考 [URBANUS 项目图集](https://www.gooood.cn/gymnasium-of-south-university-of-science-and-technology-urbanus.htm)。综合训练馆参考校方[运动会影像](https://www.sustech.edu.cn/uploads/files/2026/12/03171357_61530.mp4)和[场边照片](https://www.sustech.edu.cn/uploads/images/2026/12/14105223_78342.jpg)。另参考[行政楼项目图集](https://www.gooood.cn/sustc-by-zhubo-zhongqiao.htm)与南科大校园全景。

### 琳恩图书馆北入口及前广场

建筑几何参考 URBANUS 都市实践的[项目介绍](https://www.gooood.cn/library-of-south-by-urbanus.htm)和 [ArchDaily 建成图集](https://www.archdaily.com/511087/library-of-south-university-of-science-and-technology-of-china-urbanus)。广场位置参考[南科大镜像站校园全景](https://mirrors.sustech.edu.cn/site/sustech-pano/202204/#node151,270,0,90,0)、[校园导览](https://720yun.com/t/e7vkOhpy5fy?scene_id=88047872)、[校方照片](https://sir.sustech.edu.cn/file/upload/2024-10/21/202410211030376313.png)和参考模型。

### 宿舍街面与连廊

使用[钢梯招标资料](https://biddingoffice.sustech.edu.cn/search/news/id/1116/pid)、[湖畔四栋改造资料](https://biddingoffice.sustech.edu.cn/search/news/id/3993/pid)、[二期生活区航拍](https://newshub.sustech.edu.cn/uploads/full/2022/11/251669345652274792.jpg)、[校园导览](https://720yun.com/t/e7vkOhpy5fy?scene_id=57354090)、[镜像站全景](https://mirrors.sustech.edu.cn/site/sustech-pano/202204/)与[欣园宿舍布局](https://mirrors.sustech.edu.cn/site/sustech-online/documents/dormitory-floor-plan/joy-highland-dorm-floor-plan.pdf)核对外梯、楼牌及院落。

另参考[湖畔书院改造附件](https://biddingoffice.sustech.edu.cn/search/news/id/3705/pid)、[湖畔四栋改造资料](https://biddingoffice.sustech.edu.cn/search/news/id/3993/pid)、[二期建设介绍](https://newshub.sustech.edu.cn/html/201703/6374.html)、[总务办公室航拍](https://gao.sustech.edu.cn/uploads/202009/24152949_94772.jpg)、[校方导览](https://www.sustech.edu.cn/vr.html)和[全景镜像](https://mirrors.sustech.edu.cn/site/sustech-pano/202204/#node586,0,0,90,0)。用 2020 年参考模型的分层切片校对院口、桥板和梁下空间。北区参考 Esri World Imagery 和校园航片，树影遮挡处的铺装材质含推估。

参考校方[湖畔改造资料](https://biddingoffice.sustech.edu.cn/search/news/id/3993/pid)、[总务服务手册](https://gao.sustech.edu.cn/uploads/202402/23102308_96430.pdf#page=18)、[新生手册](https://welcome.sustech.edu.cn/uploads/file/HtDPJCNfvXa7i79jBE6j.pdf#page=26)、[二期建设介绍](https://newshub.sustech.edu.cn/html/201909/24817.html)、[官网全景](https://720yun.com/t/e7vkOhpy5fy?scene_id=57354092)和[北区航拍](https://mirrors.sustech.edu.cn/site/sustech-online/img/facility/buildings/liyuan-huiyuann-xinyuan.jpg)。另参考校内全景镜像、参考模型和 Esri World Imagery 判断遮挡关系、步道去向与绿地范围。
