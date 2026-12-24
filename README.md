# Round Icons | 圆形应用图标

**简体中文** / [English](README.en.md)　 [下载最新版](https://github.com/adogecheems/gnome-round-icons/releases/latest)　 [反馈问题](https://github.com/adogecheems/gnome-round-icons/issues)

让 GNOME 应用网格和 Dock 里的图标呈现统一的圆形轮廓。扩展默认保留已有圆形图标的原色，根据其余图标的边缘颜色和透明区域选择裁切、延展底色或完整放入圆底。

声明支持 **GNOME Shell 45 至 51**。已在 51.2 实测，45 至 50 已核对相关源码接口，尚未逐版运行测试。支持 Dash to Dock。设置界面和桌面工具会跟随系统语言显示简体中文或英文。

## 转换前后

| 状态 | 同一组应用，智能模式，关闭强调色 |
| --- | --- |
| 原图 | ![转换前的微信、QQ、腾讯会议、网易云音乐、VS Code、ChatGPT 和 Chrome 图标](docs/images/before.png) |
| 启用后 | ![转换后，微信、腾讯会议、网易云音乐和 ChatGPT 裁圆，QQ 和 VS Code 完整放进圆底，Chrome 保持原样](docs/images/after.png) |

从左到右依次为微信、QQ、腾讯会议、网易云音乐、VS Code、ChatGPT 和 Chrome。QQ 的企鹅和 VS Code 的图案完整保留，Chrome 原本就是圆形，因此保持不变。

## 跟随系统强调色

在 GNOME「设置 → 外观」更换强调色，应用网格和 Dock 会自动更新。扩展设置里有两个独立开关，可以只开其中一个。

**已有圆形图标跟随系统强调色** 默认关闭。开启后，扩展会从圆周内侧取样，识别底色和前景。底色一致时，优先为背景着色，保留文字、标志和渐变明暗。遇到 Chrome 这样的多色图案，颜色差异越大，混色越轻。图标的尺寸、透明边缘和轮廓保持不变。

![Chrome、Steam、Discord、GitHub、Spotify、Telegram 和 WhatsApp 的原图及粉、蓝、绿三种强调色效果](docs/images/circles.png)

从上到下依次为原图、粉色、蓝色和绿色。若某个图标的细节难以辨认，给该应用选择「保留原图」即可跳过两个开关。

**新生成的圆底跟随系统强调色** 默认开启。扩展对比图案边缘各处的明暗，结合系统深浅模式选择圆底颜色。沿用原有方形底色或渐变的图标保持原色。想给这类图标加圆底，可单独选择「完整放入」。

![QQ 和 VS Code 在九种系统强调色下的圆底](docs/images/accents.png)

从左到右依次为蓝、青、绿、黄、橙、红、粉、紫和灰。系统未提供强调色时，已有圆形图标保持原样，新圆底取色自图标。独立桌面工具按运行时的颜色生成文件，更换颜色后需重新执行 `--apply`。

### 调整混合强度

开启对应的配色开关后，拖动「新圆底混合强度」或「已有圆形图标混合强度」。每个滑块都按 1% 调整，关闭开关后会记住上次的数值。如果主题中有可用的示例图标，滑块旁会实时预览效果。

![粉色强调色下 Discord、Chrome 和 VS Code 在五档混合强度下的效果](docs/images/strength.png)

从左到右依次为 **0%、25%、50%、75%、100%**。前两行是已有圆形图标，最后一行是新生成的圆底。0% 恢复原图或圆底原本的配色。默认 100% 沿用 v8 的智能配色，仍会保护前景和多色图案。想多保留一些品牌色，可以从 50% 开始试。

## 不同主题下的效果

每行使用相同的七个应用。切换图标主题或调整显示缩放后，扩展会重新取样并渲染，无需修改主题文件。

| 图标主题 | 计算器、设置、时钟、文件、日历、文本编辑器、系统监视器 |
| --- | --- |
| Tela-circle | ![Tela-circle 圆形图标](docs/images/Tela-circle.png) |
| Adwaita | ![Adwaita 图标转换效果](docs/images/Adwaita.png) |
| Papirus | ![Papirus 图标转换效果](docs/images/Papirus.png) |

以上图片由扩展的渲染代码生成。实际图案取决于本机应用、主题版本和后备图标。

## 安装

在 [GitHub Releases](https://github.com/adogecheems/gnome-round-icons/releases/latest) 下载 `round-icons@gnome.mmoe.work.shell-extension.zip`，在下载目录执行

```sh
gnome-extensions install --force round-icons@gnome.mmoe.work.shell-extension.zip
```

注销并重新登录，然后启用扩展并打开设置。

```sh
gnome-extensions enable round-icons@gnome.mmoe.work
gnome-extensions prefs round-icons@gnome.mmoe.work
```

## 调整效果

在设置页搜索应用名称，即可覆盖默认模式。若图标边缘的文字被裁掉，先试试“完整放入”。选“跟随默认”可取消单独设置。

| 模式 | 适用情况 |
| --- | --- |
| 智能处理 | 根据图案轮廓、底色和边角细节自动决定处理方式 |
| 完整放入 | 让文字、角标和不规则图案完整显示在圆内 |
| 居中裁圆 | 让照片铺满圆形，边角可能被裁掉 |
| 保留原图 | 对单个应用跳过处理 |

开启“跟随图标主题”时，扩展从常用应用中估算直径。样本不足时使用画布宽度的 85%。关闭后可手动选择 70% 至 100%。自动识别可能误判复杂图案。

运行 `gnome-extensions disable round-icons@gnome.mmoe.work` 可恢复 Shell 图标。需要卸载时，先还原下方工具写入的快捷方式图标，再运行 `gnome-extensions uninstall round-icons@gnome.mmoe.work`。

## 可选的桌面快捷方式工具

仅 GitHub 安装包附带这个独立工具。它处理桌面目录的 `.desktop` 文件，需要 GTK 4、GJS、GVfs 和支持 `metadata::custom-icon` 的桌面图标管理器及文件系统。

```sh
tool="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/round-icons@gnome.mmoe.work/desktop.js"
gjs -m "$tool" --preview
```

预览不会写入文件。将 `--preview` 换成 `--apply` 可应用转换，并跳过已有的第三方自定义图标。生成的 PNG 保存在用户数据目录的 `round-icons@gnome.mmoe.work/desktop/` 下。换主题后需要重新运行。停用扩展不会撤销文件元数据，运行 `gjs -m "$tool" --restore` 可还原。

## 渲染与可靠性

扩展在最长边为 80 像素的分析图上测量轮廓，用原始分辨率合成输出。对边缘颜色变化规律的图标，扩展会估计渐变方向并延展底色。复杂背景仍可能需要手动选择“完整放入”。

相同图标的并发请求共用一次加载。缩放或主题变化会取消旧请求。单个图标异步加载超过 4 秒时，保留原图并继续处理队列。缓存最多保留 256 个结果，缓存中的 PNG 数据上限为 12 MiB。这个上限不包括桌面正在显示的图标或解码时的临时内存。

安装 GJS 和 GdkPixbuf 后，在仓库根目录运行 `gjs -m tests/regression.js`，无需图形会话。测试覆盖两个配色开关的四种组合、九种强调色、小尺寸轮廓、角标、渐变、半透明、裁切、缓存淘汰、超时、迟到的回调和停用清理。

## 从源码打包

安装 GNOME Shell 命令行工具、GLib 工具和 GNU gettext，在仓库根目录运行 `./build.sh`。运行 `./build.sh ego` 可生成不含桌面工具的 GNOME Extensions 提交包。两条命令使用同一个输出文件名。

代码采用 [GPL-2.0-or-later](COPYING) 许可。示例中的应用图标与商标归各自权利人所有。
