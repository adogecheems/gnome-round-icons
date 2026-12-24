# Round Icons & Accent Icons

**简体中文** / [English](README.en.md)　 [下载最新版](https://github.com/adogecheems/gnome-round-icons/releases/latest)　 [反馈问题](https://github.com/adogecheems/gnome-round-icons/issues)

**Round Icons** 负责形状，**Accent Icons** 负责配色。两个安装包都能独立使用。一起启用时，每个图标只加载一次，先处理形状，再配色。

![原图、仅圆形化、仅配色和同时启用](docs/images/split.png)

| 安装包 | 功能 |
| --- | --- |
| Round Icons v11 | 自动裁圆、延展底色或完整放入圆底。默认保留已有圆形图标。 |
| [Accent Icons v1](https://github.com/adogecheems/gnome-accent-icons/releases/tag/v1) | 保留图标轮廓，让配色跟随系统强调色。可以按应用保留原色。 |

两个扩展声明支持 GNOME Shell 45 至 51，已在 51.2 联合测试。桌面未提供系统强调色时，Accent Icons 保持图标原样。两个设置页均支持简体中文和英文。

**从 v10 升级**时，Round Icons 沿用原标识、直径、模式和应用规则。要继续配色，请另行安装并启用 Accent Icons。它的两个开关默认开启，使用独立设置，不读取旧版混合比例。请勿同时启用旧版 v10 和 Accent Icons。

## 转换前后

| 状态 | 同一组应用，智能模式，关闭强调色 |
| --- | --- |
| 原图 | ![转换前的微信、QQ、腾讯会议、网易云音乐、VS Code、ChatGPT 和 Chrome 图标](docs/images/before.png) |
| 启用后 | ![转换后，微信、腾讯会议、网易云音乐和 ChatGPT 裁圆，QQ 和 VS Code 完整放进圆底，Chrome 保持原样](docs/images/after.png) |

从左到右依次为微信、QQ、腾讯会议、网易云音乐、VS Code、ChatGPT 和 Chrome。QQ 的企鹅和 VS Code 的图案完整保留，Chrome 原本就是圆形，因此保持不变。

## Accent Icons 配色设置

在 GNOME「设置 → 外观」中选择强调色。第一个开关控制非圆形图标，包括由 Round Icons 新生成的圆形图标。第二个开关控制原本就是圆形的图标。主题提供示例图标时，开关旁会实时显示效果。打开“保留应用原色”下的应用开关可跳过配色，不影响圆形化。简洁的白色标志可以改用浅底和强调色，复杂的多色标志可能保留原配色。

![四套主题的原图与粉色强调色效果](docs/images/layered-native.png)

[查看深色模式下的蓝色强调色效果](docs/images/layered-native-dark.png)

## 不同主题下的效果

每行使用相同的七个应用。切换图标主题或调整显示缩放后，扩展会重新取样并渲染，无需修改主题文件。

| 图标主题 | 计算器、设置、时钟、文件、日历、文本编辑器、系统监视器 |
| --- | --- |
| Tela-circle | ![Tela-circle 圆形图标](docs/images/Tela-circle.png) |
| Adwaita | ![Adwaita 图标转换效果](docs/images/Adwaita.png) |
| Papirus | ![Papirus 图标转换效果](docs/images/Papirus.png) |

以上图片由扩展的渲染代码生成。实际图案取决于本机应用、主题版本和后备图标。

## 安装

在安装包所在目录执行所需扩展对应的命令。也可以在源码目录运行 `./build.sh` 生成两个安装包。

```sh
gnome-extensions install --force round-icons@gnome.mmoe.work.shell-extension.zip
gnome-extensions install --force accent-icons@gnome.mmoe.work.shell-extension.zip
```

注销并重新登录，再启用已安装的扩展。可从“扩展”应用中分别打开两个设置页。

```sh
gnome-extensions enable round-icons@gnome.mmoe.work
gnome-extensions enable accent-icons@gnome.mmoe.work
```

## Round Icons 形状设置

在设置页搜索应用名称，即可覆盖默认模式。若图标边缘的文字被裁掉，先试试“完整放入”。选“跟随默认”可取消单独设置。

| 模式 | 适用情况 |
| --- | --- |
| 智能处理 | 根据图案轮廓、底色和边角细节自动决定处理方式 |
| 完整放入 | 让文字、角标和不规则图案完整显示在圆内 |
| 居中裁圆 | 让照片铺满圆形，边角可能被裁掉 |
| 保留原图 | 在 Round Icons 启用时，跳过该应用的形状和配色处理 |

开启“跟随图标主题”时，扩展从常用应用中估算直径。样本不足时使用画布宽度的 85%。关闭后可手动选择 70% 至 100%。自动识别可能误判复杂图案。

关闭任一扩展不会关闭另一个。关闭两者即可恢复 Shell 原图。需要卸载时，先还原下方工具写入的快捷方式图标，再运行 `gnome-extensions uninstall round-icons@gnome.mmoe.work`。

## 可选的桌面快捷方式工具

此工具只处理形状。Accent Icons 仅在 GNOME Shell 内处理配色。

仅 Round Icons 的 GitHub 安装包附带这个独立工具。它处理桌面目录的 `.desktop` 文件，需要 GTK 4、GJS、GVfs 和支持 `metadata::custom-icon` 的桌面图标管理器及文件系统。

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

安装 GNOME Shell 命令行工具、GLib 工具和 GNU gettext，在仓库根目录运行 `./build.sh`。运行 `./build.sh ego` 可生成不含桌面工具的 GNOME Extensions 提交包。每次构建都会生成两个独立的 ZIP 文件，覆盖上次构建的同名文件。

代码采用 [GPL-2.0-or-later](COPYING) 许可。示例中的应用图标与商标归各自权利人所有。
