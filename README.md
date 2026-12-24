# Round Icons

**简体中文** / [English](README.en.md)　[下载最新版](https://github.com/adogecheems/gnome-round-icons/releases/latest)　[反馈问题](https://github.com/adogecheems/gnome-round-icons/issues)

将 GNOME 应用网格和 Dock 里的方形、不规则图标变成圆形。Round Icons 根据当前图标主题调整圆形大小，默认保留已经是圆形的图标。只需安装这一个扩展，无需更换主题。

![微信、QQ、腾讯会议、网易云音乐、VS Code、ChatGPT 和 Chrome 的原图与智能处理效果](docs/images/preview.png)

微信的绿色背景延展到圆边，QQ 的企鹅和 VS Code 的标志完整放进圆底。Chrome 本来就是圆形，保持原样。

## 安装

[从 Round Icons v10 升级](docs/upgrade.md)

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

## 调整形状和大小

「非圆形图标」决定默认处理方式。如果只有一个图标的文字或角标被裁掉，在「单独设置应用」中搜索它，选择「完整放入」。选「跟随默认」即可取消单独设置。

| 选项 | 效果 |
| --- | --- |
| 智能处理 | 根据图案轮廓和边缘颜色选择裁切、延展底色或加圆底 |
| 完整放入 | 缩小图案，让文字、角标和不规则边缘都留在圆内 |
| 居中裁圆 | 适合照片，图案铺满圆形，边角可能被裁掉 |
| 保留原图 | 跳过指定应用，仅在单独设置时可选 |

「跟随图标主题」会从常用应用中估算直径。样本不足时，直径默认为画布宽度的 85%。关闭该选项后，可以自行设置 70% 至 100% 的直径。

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

相同图标的并发请求共用一次加载。缩放或主题变化会取消旧请求。单个图标异步加载超过 4 秒时，保留原图并继续处理队列。缓存最多保留 256 个结果，缓存中的 PNG 数据上限为 12 MiB。这个上限不包括桌面正在显示的图标或解码时的临时内存。

安装 GJS 和 GdkPixbuf 后，在仓库根目录运行 `gjs -m tests/regression.js`，无需图形会话。测试覆盖小尺寸轮廓、角标、渐变、半透明、裁切、缓存淘汰、超时、迟到的回调和停用清理。

## 从源码打包

安装 GNOME Shell 命令行工具、GLib 工具和 GNU gettext，在仓库根目录运行 `./build.sh`。运行 `./build.sh ego` 可生成不含桌面工具的 GNOME Extensions 提交包。安装时只需使用仓库根目录下的 `round-icons@gnome.mmoe.work.shell-extension.zip`。构建会覆盖同名文件。

代码采用 [GPL-2.0-or-later](COPYING) 许可。示例中的应用图标与商标归各自权利人所有。
