# GNOME Round Icons · 圆形应用图标

在 GNOME Shell 的应用网格和 Dock 中统一应用图标的轮廓。扩展会从当前图标主题中取样，估算圆形直径。切换主题或调整显示缩放后，会自动重新渲染。

支持 GNOME Shell 51，已在 51.2 测试。可搭配 Dash to Dock 使用。

## 安装

从 [最新版本](https://github.com/adogecheems/gnome-round-icons/releases/latest) 下载 `round-icons@local.shell-extension.zip`，在下载目录运行

```sh
gnome-extensions install --force round-icons@local.shell-extension.zip
```

注销并重新登录，再启用扩展。

```sh
gnome-extensions enable round-icons@local
```

## 调整图标

运行 `gnome-extensions prefs round-icons@local` 打开设置。默认保留已识别的圆形图标。关闭“跟随图标主题”后，可将圆形直径设为画布的 70% 至 100%。

| 模式 | 适用情况 |
| --- | --- |
| 智能处理 | 根据透明轮廓、边缘颜色和角落细节自动选择处理方式 |
| 完整放入 | 文字、角标或不规则图案需要留在圆内 |
| 居中裁圆 | 照片或铺满画布的图标，可接受裁掉边角 |
| 保留原图 | 单独跳过某个应用 |

可在设置中搜索应用并单独指定模式。自动识别偶尔会误判复杂图案。主题样本不足时，默认直径为画布的 85%。扩展不会修改图标主题文件。运行 `gnome-extensions disable round-icons@local` 可恢复 Shell 原有图标。

## 可选的桌面快捷方式工具

桌面目录中的 `.desktop` 文件由桌面图标管理器显示。需要 GTK 4、GJS、GVfs 以及支持 `metadata::custom-icon` 的文件系统和管理器。先预览要转换的快捷方式。

```sh
tool="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/round-icons@local/desktop.js"
gjs -m "$tool" --preview
```

用 `--apply` 替换 `--preview` 可写入自定义图标元数据，已有的第三方自定义图标会跳过。生成的 PNG 存放在用户数据目录下的 `round-icons@local/desktop/`。更换主题后需要重新执行。此工具独立于 Shell 扩展，停用扩展不会撤销元数据。卸载前可运行 `gjs -m "$tool" --restore` 还原。

## 从源码打包

在仓库根目录运行以下命令，生成的 ZIP 可按上面的步骤安装。

```sh
glib-compile-schemas --strict --dry-run schemas
gnome-extensions pack --force --extra-source=render.js --extra-source=options.js \
  --extra-source=desktop.js --schema=schemas/org.gnome.shell.extensions.round-icons.gschema.xml .
```
