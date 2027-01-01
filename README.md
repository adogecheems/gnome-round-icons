# Round Icons

**简体中文** / [English](README.en.md)　[下载最新版](https://github.com/adogecheems/gnome-round-icons/releases/latest)　[反馈问题](https://github.com/adogecheems/gnome-round-icons/issues)

将 GNOME 应用网格和 Dock 里的方形、不规则图标变成圆形。Round Icons 根据当前图标主题调整圆形大小，默认保留已经是圆形的图标。只需安装这一个扩展，无需更换主题。

![微信、QQ、腾讯会议、网易云音乐、VS Code、ChatGPT 和 Chrome 的原图与智能处理效果](docs/images/preview.png)

微信的绿色背景延展到圆边，QQ 的企鹅和 VS Code 的标志完整放进圆底。Chrome 本来就是圆形，保持原样。

## 安装

[从旧版升级](docs/upgrade.md)

扩展声明兼容 GNOME Shell 45 至 51，已在 51.2 实测。设置页支持简体中文和英文。

从[发布页](https://github.com/adogecheems/gnome-round-icons/releases/latest)下载 `round-icons@gnome.mmoe.work.shell-extension.zip`，在下载目录运行以下命令。

```sh
gnome-extensions install --force round-icons@gnome.mmoe.work.shell-extension.zip
```

注销并重新登录，在「扩展」中启用 Round Icons，点击齿轮打开设置。也可以运行以下命令。

```sh
gnome-extensions enable round-icons@gnome.mmoe.work
gnome-extensions prefs round-icons@gnome.mmoe.work
```

## 适用位置

应用网格、文件夹预览、Dock、应用搜索、窗口预览、切换器和拖动中的应用图标都可以使用圆形化。扩展保留 GNOME 的原生布局和动画，跳过系统符号图标与其他程序写入的图片数据。第三方界面如果自行绘制图标，效果可能不同。

## 调整形状和大小

设置页会用当前图标主题中的常见应用实时预览效果。调整直径、处理方式或示例应用的单独规则，预览会随之更新。

「非圆形图标」决定默认处理方式。如果只有一个图标的文字或角标被裁掉，在「单独设置应用」中搜索它，选择「完整放入」。选「跟随默认」即可取消单独设置。

| 选项 | 效果 |
| --- | --- |
| 智能处理 | 根据图案轮廓和边缘颜色选择裁切、延展底色或加圆底 |
| 完整放入 | 缩小图案，让文字、角标和不规则边缘都留在圆内 |
| 居中裁圆 | 适合照片，图案铺满圆形，边角可能被裁掉 |
| 保留原图 | 跳过指定应用，仅在单独设置时可选 |

「跟随图标主题」会在所有样本返回或超时后统一估算直径。样本不足时，直径默认为画布宽度的 85%。关闭该选项后，可以自行设置 70% 至 100% 的直径。

## 不同图标主题下的效果

以下三行均由 Round Icons 以智能模式渲染。从左到右依次是计算器、设置、时钟、文件、日历、文本编辑器和系统监视器。

![Tela-circle 原有圆形图标与 Papirus、Adwaita 的圆形化效果](docs/images/themes.png)

切换图标主题或调整显示缩放后，扩展会重新取样。实际图案取决于主题版本和可用的后备图标。停用扩展即可撤销 GNOME Shell 中的圆形化，不会改写主题文件。

如果用过下方桌面工具，请先还原快捷方式，再运行 `gnome-extensions uninstall round-icons@gnome.mmoe.work` 卸载扩展。

## 可选的桌面快捷方式工具

仅 Round Icons 的 GitHub 安装包附带这个独立工具。它处理桌面目录的 `.desktop` 文件，需要 GTK 4、GJS、GVfs 和支持 `metadata::custom-icon` 的桌面图标管理器及文件系统。

```sh
tool="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/round-icons@gnome.mmoe.work/desktop.js"
gjs -m "$tool" --preview
```

预览不会写入文件。将 `--preview` 换成 `--apply` 可应用转换，并跳过已有的第三方自定义图标。生成的 PNG 保存在用户数据目录的 `round-icons@gnome.mmoe.work/desktop/` 下。换主题后需要重新运行。停用扩展不会撤销文件元数据，运行 `gjs -m "$tool" --restore` 可还原。

## 渲染与可靠性

扩展在最长边为 80 像素的分析图上测量轮廓，用原始分辨率合成输出。对边缘颜色变化规律的图标，扩展会估计渐变方向并延展底色。复杂背景仍可能需要手动选择“完整放入”。

相同图标和规则共用一个任务，最多同时加载两项。PNG 编码在后台完成。主题或缩放变化会取消过期任务，单个任务超过 4 秒时保留原图。应用更新图标时会重新判断轮廓，停用时还原最新原图。

- **应用网格**会在空闲时为前 48 个应用准备尚未创建的图标，文件夹不占名额。扩展会记住哪些图标应保留原样。来源和设置相同时，其他位置也能复用这一判断。
- **窗口预览**在进入概览时直接复用匹配的纹理。如果没有可复用的结果，GNOME 可能会先显示原图，等进入动画结束再处理。提前关闭预览会取消尚未开始的任务。
- **显示**沿用 GNOME 的原生图标控件。在支持的 Shell 版本上，扩展额外缓存最多 256 份纹理，像素数据预算为 16 MiB。保留原图或已有对应尺寸和缩放比例纹理时，标准应用图标可原地缩放。如果控件仍报告旧尺寸，GNOME 会按新尺寸重建图标。更换图标主题或停用扩展会清空纹理缓存。
- **内存缓存**最多保留 256 个处理结果，PNG 数据上限为 12 MiB。切换处理方式或直径时可复用最近解码的 128 张原图，像素数据上限为 16 MiB。
- **磁盘缓存**保存主题和系统图标目录里的转换结果、保留原图标记及直径样本。重新登录后会核对原图内容、输出尺寸、处理方式、直径与算法版本。主题通过符号链接引用图标时，也会监视链接目标。普通本地文件只在内存中处理。
- **清理缓存**时先停用扩展，再删除 `~/.cache/round-icons@gnome.mmoe.work/`。若设置了 `XDG_CACHE_HOME`，缓存位于该目录下。最多保存 512 条记录，文件内容合计不超过 24 MiB。桌面快捷方式工具生成的 PNG 单独保存，请用该工具还原。

## 运行测试

在仓库根目录运行以下命令。前六组测试需要 GJS 和 GdkPixbuf。最后一项使用无头 GNOME Shell、Bash、D-Bus 和 unzip，在独立会话中验证安装包、网格尺寸、拖放动画、图标换源、规则切换和停用恢复。

```sh
gjs -m tests/regression.js
gjs -m tests/render-edge.js
gjs -m tests/queue.js
gjs -m tests/bindings.js
gjs -m tests/cache.js
gjs -m tests/sources.js
tests/shell/run.sh
```

## 从源码打包

安装 GNOME Shell 命令行工具、GLib 工具和 GNU gettext，在仓库根目录运行 `./build.sh`。运行 `./build.sh ego` 可生成不含桌面工具的 GNOME Extensions 提交包。安装时只需使用仓库根目录下的 `round-icons@gnome.mmoe.work.shell-extension.zip`。构建会覆盖同名文件。

[维护说明](docs/maintenance.md)涵盖图标处理流程、缓存失效、停用清理和提交前的维护责任。

代码采用 [GPL-2.0-or-later](COPYING) 许可。示例中的应用图标与商标归各自权利人所有。
