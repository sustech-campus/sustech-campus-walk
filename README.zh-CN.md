<p align="center">
  <img src="public/icon.svg" width="88" height="88" alt="">
</p>

<h1 align="center">南科大校园漫游</h1>

<p align="center">在浏览器中驾驶一架虚拟无人机，探索深圳的南方科技大学。</p>

<p align="center">
  <a href="https://sustech-campus.online/?lang=zh"><img src="https://img.shields.io/badge/%E5%9C%A8%E7%BA%BF%E6%BC%AB%E6%B8%B8-087F72?style=flat-square" alt="在线漫游"></a>
  <a href="https://www.modelscope.cn/datasets/hanxudong159/sustech-campus"><img src="https://img.shields.io/badge/ModelScope-Blender_%E6%A8%A1%E5%9E%8B-2563EB?style=flat-square&amp;logo=blender&amp;logoColor=white" alt="在魔搭下载 Blender 校园模型"></a>
  <a href="https://github.com/sustech-campus/sustech-campus-studio"><img src="https://img.shields.io/badge/GitHub-Campus_Studio-27384D?style=flat-square&amp;logo=github&amp;logoColor=white" alt="在 GitHub 查看 Campus Studio 导出工具"></a>
  <br>
  <a href="https://github.com/mrdoob/three.js/tree/r180"><img src="https://img.shields.io/badge/three.js-r180-252B36?style=flat-square&amp;logo=threedotjs" alt="Three.js r180"></a>
  <a href="https://get.webgl.org/webgl2/"><img src="https://img.shields.io/badge/WebGL-2.0-9C2E39?style=flat-square&amp;logo=webgl" alt="WebGL 2.0"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/%E4%BB%A3%E7%A0%81-Apache_2.0-4A667B?style=flat-square" alt="代码采用 Apache 2.0 许可"></a>
  <a href="LICENSES/CC-BY-NC-4.0.txt"><img src="https://img.shields.io/badge/%E7%B4%A0%E6%9D%90%E4%B8%8E%E6%96%87%E6%A1%A3-CC_BY--NC_4.0-92572A?style=flat-square" alt="原创素材与文档采用 CC BY-NC 4.0 许可"></a>
</p>

<p align="center"><a href="README.md">English</a> &nbsp;·&nbsp; <strong>简体中文</strong></p>

[![校园全景，画面中可见小地图、飞行仪表和机位栏](media/campus-zh.jpg)](https://sustech-campus.online/?lang=zh)

## 探索校园

从 **40 个机位**中选一个起点，沿屋顶飞过教学楼，再降到树荫下。停在同一个位置，切换清晨、上午、中午、下午和夜晚，看看光线如何穿过连廊。分享链接会保留你的位置、朝向、视野和时段。

<table>
  <tr>
    <th width="50%">树下近景</th>
    <th width="50%">夜间航拍</th>
  </tr>
  <tr>
    <td width="50%"><img src="media/banyan-zh.jpg" alt="大榕树下的近景，保留地标和飞行界面" width="100%"></td>
    <td width="50%"><img src="media/night-zh.jpg" alt="夜幕下的楼宇灯光与飞行界面" width="100%"></td>
  </tr>
</table>

| 操作 | 键盘与鼠标 | 触屏 |
| --- | --- | --- |
| 前后左右移动 | W A S D | 右摇杆 |
| 上升 / 下降 | E / Q | 左摇杆上下推 |
| 环顾四周 | 拖动画面 | 拖动画面，左摇杆左右转向 |
| 缩放 | 滚轮 | 双指捏合或张开 |

点击仪表盘图标可切换 **4、12 和 32 m/s** 三档速度。默认航速为 12 m/s，按住 Shift 可临时加速。点击飞行仪表同一行的箭头可收起机位栏。

## 本地运行

仓库已包含浏览器依赖和模型分块。用 Python 3 启动静态服务器即可预览。

```sh
git clone https://github.com/sustech-campus/sustech-campus-walk.git
cd sustech-campus-walk
python3 -m http.server 4173 --bind 127.0.0.1 --directory public
```

在支持 WebGL 2 和 gzip 流解压的浏览器中打开[本地漫游](http://127.0.0.1:4173/?lang=zh)。阅读须知时，模型会在后台加载。10 秒后可点击同意进入。

## 用 Blender 编辑校园

在[魔搭 ModelScope](https://www.modelscope.cn/datasets/hanxudong159/sustech-campus) 下载 **`SUSTech-Campus.blend`**，用 Blender 4.0 打开即可编辑校园室外场景。贴图已内嵌，场景中 1 个单位代表 1 米。编辑后，可用 [SUSTech Campus Studio](https://github.com/sustech-campus/sustech-campus-studio) 导出网页模型分块，再在浏览器中检查效果。

## 渲染与加载

[渲染器](public/js/airspace.js)先绘制全校预览。[资源调度模块](public/js/stream.js)根据飞行方向和距离选择可见分区，在[设备可用的内存预算](public/js/quality.js)内逐步补充近景细节。电脑和手机共用一套场景，[机位配置](public/assets/views.json)可以为竖屏单独取景。

## 开发与测试

日常开发在 `main` 分支进行。只有手动运行 [Release](https://github.com/sustech-campus/sustech-campus-walk/actions/workflows/release.yml) 才会更新 `production`。Cloudflare Pages 验签通过后发布 `public/`。

使用 Node.js 24 和 Python 3.11 或以上版本运行本地检查。

```sh
node --test tests/flight.test.mjs
python3 -m unittest discover -s tests
python3 scripts/check-site.py
```

[网页 CI](.github/workflows/ci.yml) 会检查面向 `main` 的合并请求和推送。Chromium 测试、版本选择和回滚步骤见[发布指南](RELEASING.md)。

## 参与项目

[反馈网页问题](https://github.com/sustech-campus/sustech-campus-walk/issues/new?template=viewer.yml) · [纠正校园模型](https://github.com/sustech-campus/sustech-campus-studio/issues/new?template=campus.yml) · [贡献指南](https://github.com/sustech-campus/.github/blob/main/CONTRIBUTING.zh-CN.md)

点击漫游里的**分享**按钮，可以复制包含机位和时段的链接。如果网页打不开，写下操作步骤和遇到的现象即可。

## 来源与许可

这是非官方复刻。模型由 GPT-6.3 Astra 依据 OpenStreetMap 和公开高程数据构建，并参考校园全景、照片和视频。建筑尺寸与地形高差含估算，仅供可视化展示。

| 内容 | 许可 |
| --- | --- |
| 本项目原创的网页代码、脚本和测试 | [Apache License 2.0](LICENSE)，允许依照许可条款进行商业使用。 |
| 原创校园模型、场景分块、纹理、美术作品、截图和文档 | [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/deed.zh-hans)，允许非商业分享和改编，请署名、附上许可链接并注明修改。 |
| 第三方软件、地理数据和素材 | 遵循[各自的许可](THIRD_PARTY_NOTICES.md)。校方标识的权利归相应权利人所有。 |

[素材来源与署名](ATTRIBUTION.md) · [第三方声明](THIRD_PARTY_NOTICES.md)
