# 音乐收藏与作品指数

公开音乐站默认打开 [专辑海报版 B](https://poesisq.github.io/echo-archive/b/albums/)。音乐人也有 [海报版 B](https://poesisq.github.io/echo-archive/b/artists/)，原目录版分别位于 [专辑 A](https://poesisq.github.io/echo-archive/albums/) 和 [音乐人 A](https://poesisq.github.io/echo-archive/artists/)。顶栏可切换 Top 10、15、20 或 30，同一浏览器中的不同上限和版式共用收藏。海报版等宽展示、没有名次，可以横滑、拖动，或用方向键和鼠标滚轮浏览。点击海报展开同色双卡详情，可以用 Esc 或点击外部关闭。

[作品指数](https://poesisq.github.io/recommendation-index/) 由独立 GitHub Pages 项目发布。曾用公开音乐站旧入口保存过作品的访客，在同一浏览器首次访问新站时会复制旧档案。收藏和评分保存在各自浏览器里。

## 本地运行

准备 Node.js 22 或更新版本，在项目目录运行 `npm start`。项目使用 Node.js 标准库，无需安装 npm 依赖。

| 站点 | 本地地址 | 功能 |
| --- | --- | --- |
| 专辑 Top 10 | [海报版](http://127.0.0.1:4173/b/albums/) · [目录版](http://127.0.0.1:4173/albums/) | 搜索并保存专辑、创作者、流派、日期、封面和笔记。 |
| 音乐人 Top 10 | [海报版](http://127.0.0.1:4173/b/artists/) · [目录版](http://127.0.0.1:4173/artists/) | 搜索并保存音乐人或乐队、地区、流派、照片和笔记。 |
| 作品推荐指数 | [打开作品指数](http://127.0.0.1:4173/works/) | 搜索作品、记录 0–10 分和评分理由、查看历史与日 K 线。按当前评分自动进入梯队，两部作品可交换评分并保留历史。 |

## 本地存取

每个站点有独立的示例数据。音乐页上的「从空收藏开始」会一次移除示例，然后打开添加窗口。已自行添加的条目会保留。「本地档案」可导出 JSON，公开版使用 IndexedDB 保存档案。

音乐页上的「分享收藏」可以复制当前视图的展示短链接，也可以生成带二维码的朋友圈长图。短链接和二维码指向分享时的同一份只读收藏，后续修改需要重新分享。生成时会通过 Spoo.me 保存展示地址。朋友可从展示页开始制作自己的收藏。展示页使用可公开读取的封面，本地上传的图片可用长图分享。分享内容省略个人笔记。

本地服务版首次修改会在项目下创建 `data` 文件夹，其中有各站点的 JSON 和 `artwork` 图片缓存。整体备份或迁移时，复制整个 `data` 文件夹到另一份项目。服务只监听本机地址，两台电脑各自保存。可以用环境变量 `PORT` 调整服务端口，或用 `ECHO_DATA_DIR` 指定数据目录。

本地服务版的档案、示例图片、已下载和手动上传的图片可离线使用。搜索和打开来源页需要联网。外部图片无法缓存时，会保留原链接。也可以上传 JPG、PNG、WebP、GIF 或 AVIF，单张最多 10 MB。

## 资料来源

- 公开音乐站支持酷狗音乐、Apple Music、MusicBrainz、TheAudioDB 和 Audius。「所有来源」会合并匹配的资料。可以搜专辑名、音乐人别名，或输入「歌手 - 歌名」查找收录专辑。粘贴 RYM 的专辑或音乐人链接也可以用名称匹配。
- 音乐人搜索使用 Wikidata 的多语言别名和音乐库 ID 辅助匹配。页面和长图会从已关联的 Bandcamp 与官网资料页寻找缺失的头像。找到的图片链接会缓存，读不到资料页时会尝试其他音乐库。
- 本地服务版也支持网易云音乐关键词和公开详情链接，以及 QQ 音乐详情链接。部分网易云详情页会触发验证。
- 作品支持 Bangumi 关键词、条目 ID 和条目链接。官方接口访问失败时可使用 AniBT 的公共镜像，条目的来源链接仍指向 Bangumi。有大图时会优先使用大图。
- 示例音乐图片来自对应的 Bandcamp 或 Apple Music 页面，示例作品封面来自 Bangumi。每个条目都有原站链接。

## 评分 K 线

按浏览器本地日期汇总评分。开盘为前一个有记录的日期的收盘，首日使用首条评分。最高和最低覆盖当日评分及开盘值，收盘为当天最新评分。近 30 日和 90 日以最后一个评分日为止。聚焦图表后，可用左右方向键逐日查看。

S 为 9–10，A 为 8 至低于 9，B 为 7 至低于 8，C 为 5 至低于 7，D 为 0 至低于 5。未评分作品单独显示。

## 海报颜色与发布更新

从封面或头像采样，在 OKLab 色彩空间内比较色相覆盖率和色度。低彩度图片用明度分布确定灰阶，文字颜色按对比度选择。图片源限制跨域像素读取时，海报保留中性底色，本地上传的图片可以参与取色。

音乐项目从 `gh-pages` 分支根目录发布。提交源码到 `main` 后，可用 `git subtree push --prefix=public origin gh-pages` 发布 `public` 目录。要更新作品站，将 [作品指数发布仓库](https://github.com/PoesisQ/recommendation-index) 克隆到独立目录，在本项目运行 `node scripts/stage-works.mjs <发布仓库目录>`，然后在发布仓库提交并推送 `gh-pages`。

## 视觉参考

专辑页借鉴青葉市子音乐页的唱片陈列和留白。音乐人页采用日式编辑排版和冷色大图。作品页借鉴早期个人网站的暗色边框、灰粉色和等宽数据排版。 [青葉市子 Music](https://ichikoaoba.com/ja/music/) · [きみが死ぬまで恋をしたい](https://www.kimishinu-anime.com/) · [Wired Sound for Wired People](https://fauux.neocities.org/)

`public/media/night-tide.png` 通过内置 ImageGen 生成，使用了以下提示词。

> Use case: photorealistic-natural. Asset: landscape atmospheric photographic background for an independent music collection site's featured record, horizontal approximately 3:1 crop. An original analogue film photograph of the sea from directly overhead just before dawn, with one finely foaming scalloped wave crossing diagonally from bottom left to upper center, viewed far above. Inky deep petrol blue water, pale cool celadon foam and a very subtle cool silver film grain. Rich real detail and moody soft natural lighting, vintage Japanese coastal photography feeling. The wave should only occupy the left half and the right half should steadily turn into very dark empty navy water with only fine texture, so white HTML text will be legible there. No faces, no human-made objects, no sun, no letters, no writing, no text, no logos, no frames. Realistic ocean photography, understated editorial design, avoid pink and bright cyan.
