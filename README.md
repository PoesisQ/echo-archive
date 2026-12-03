# 回声档案 · Echo Archive

公开版可以直接分享 [回声档案](https://poesisq.github.io/echo-archive/)，访问者无需安装。三个站点分别是 [专辑 Top 10](https://poesisq.github.io/echo-archive/albums/)、[音乐人 Top 10](https://poesisq.github.io/echo-archive/artists/) 和 [作品推荐指数](https://poesisq.github.io/echo-archive/works/)。每个浏览器使用自己的档案，榜单和评分不会上传到 GitHub。

## 本地运行

准备 Node.js 22 或更新版本，在项目目录运行 `npm start`。项目使用 Node.js 标准库，无需安装 npm 依赖。

| 站点 | 本地地址 | 功能 |
| --- | --- | --- |
| 专辑 Top 10 | [打开专辑榜单](http://127.0.0.1:4173/albums/) | 搜索并保存专辑、创作者、流派、日期、高清封面和笔记。支持拖动及键盘按钮调整顺序。 |
| 音乐人 Top 10 | [打开音乐人榜](http://127.0.0.1:4173/artists/) | 搜索并保存音乐人或乐队、地区、流派、照片和笔记。可切换人物画像、编辑榜单。 |
| 作品推荐指数 | [打开作品指数](http://127.0.0.1:4173/works/) | 搜索作品、记录 0–10 分和评分理由、查看历史与日 K 线。按当前评分自动进入梯队，两部作品可交换评分并保留历史。 |

## 本地存取

每个站点有独立的示例数据。打开「本地档案」可以移除示例条目或导出当前榜单 JSON。公开版使用浏览器的 IndexedDB 保存档案。清除该站点的浏览器数据会清除档案，清除前可导出 JSON。

本地服务版首次修改会在项目下创建 `data` 文件夹，其中有各站点的 JSON 和 `artwork` 图片缓存。整体备份或迁移时，复制整个 `data` 文件夹到另一份项目。服务只监听本机地址，两台电脑各自保存。可以用环境变量 `PORT` 调整服务端口，或用 `ECHO_DATA_DIR` 指定数据目录。

本地服务版的档案、示例图片、已下载和手动上传的图片可离线使用。搜索和打开来源页需要联网。外部图片无法缓存时，会保留原链接。也可以上传 JPG、PNG、WebP、GIF 或 AVIF，单张最多 10 MB。

## 资料来源

- 公开版可查询 Apple Music、MusicBrainz 和 Bangumi。网易云音乐、QQ 音乐和 Rate Your Music 提供原站入口，查询时可选用其他目录的候选结果，也可以手动录入。
- 本地服务版也支持网易云音乐关键词和公开详情链接。部分网易云详情页会触发验证。
- 作品支持 Bangumi 关键词、条目 ID 和条目链接。官方接口访问失败时可使用 AniBT 的公共镜像，条目的来源链接仍指向 Bangumi。有大图时会优先使用大图。
- 示例音乐图片来自对应的 Bandcamp 或 Apple Music 页面，示例作品封面来自 Bangumi。每个条目都有原站链接。

## 评分 K 线

按浏览器本地日期汇总评分。开盘为前一个有记录的日期的收盘，首日使用首条评分。最高和最低覆盖当日评分及开盘值，收盘为当天最新评分。近 30 日和 90 日以最后一个评分日为止。聚焦图表后，可用左右方向键逐日查看。

S 为 9–10，A 为 8 至低于 9，B 为 7 至低于 8，C 为 5 至低于 7，D 为 0 至低于 5。未评分作品单独显示。

## 发布更新

GitHub Pages 从 `gh-pages` 分支根目录发布。提交源码到 `main` 后，可用 `git subtree push --prefix=public origin gh-pages` 发布 `public` 目录。公开分支包含网站资源和示例数据。

## 视觉参考

专辑页借鉴青葉市子音乐页的唱片陈列和留白。音乐人页采用日式编辑排版和冷色大图。作品页借鉴早期个人网站的暗色边框、灰粉色和等宽数据排版。 [青葉市子 Music](https://ichikoaoba.com/ja/music/) · [きみが死ぬまで恋をしたい](https://www.kimishinu-anime.com/) · [Wired Sound for Wired People](https://fauux.neocities.org/)

`public/media/night-tide.png` 通过内置 ImageGen 生成，使用了以下提示词。

> Use case: photorealistic-natural. Asset: landscape atmospheric photographic background for an independent music collection site's featured record, horizontal approximately 3:1 crop. An original analogue film photograph of the sea from directly overhead just before dawn, with one finely foaming scalloped wave crossing diagonally from bottom left to upper center, viewed far above. Inky deep petrol blue water, pale cool celadon foam and a very subtle cool silver film grain. Rich real detail and moody soft natural lighting, vintage Japanese coastal photography feeling. The wave should only occupy the left half and the right half should steadily turn into very dark empty navy water with only fine texture, so white HTML text will be legible there. No faces, no human-made objects, no sun, no letters, no writing, no text, no logos, no frames. Realistic ocean photography, understated editorial design, avoid pink and bright cyan.
